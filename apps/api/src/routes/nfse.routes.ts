import { Router, type Request } from "express";
import multer from "multer";
import { z } from "zod";
import { pool } from "../db/pool.js";
import { writeAudit } from "../utils/audit.js";
import { lookupPostalCode } from "../services/postal-code.service.js";
import { getCharge } from "../services/financial.service.js";
import { ready, readA1, openA1, seal, problem } from "../services/nfse-a1.js";
import { cancellationSchema, buildCancellation, cancelNote, productionSchema, type Environment, settingsSchema, invoiceSchema, chargeProduct, buildDps, submitDps, type Outcome } from "../services/nfse-national.js";
import type { PoolConnection } from "mysql2/promise";

export const nfseRouter=Router();
const upload=multer({storage:multer.memoryStorage(),limits:{files:1,fields:7,parts:10,fileSize:256*1024,fieldSize:512}}).single("certificate");
const id=(req:Request)=>z.coerce.number().int().positive().safe().parse(req.params.id);
const fields="cnpj,city,series,tax_code AS taxCode,nbs,expires,revision AS version";
async function settings(db:PoolConnection|typeof pool=pool,lock=false){
  const [rows]=await db.query<any[]>("SELECT "+fields+(lock?",credential":"")+" FROM saas_nfse_settings WHERE id=1"+(lock?" FOR UPDATE":""));
  return rows[0];
}
function publicSettings(row:any){
  if(!row)return {ready:ready()};
  const {cnpj,city,series,taxCode,nbs,expires,version}=row;
  return {cnpj,city,series,taxCode,nbs,expires,version,ready:ready()};
}
async function transaction<T>(run:(db:PoolConnection)=>Promise<T>){
  const db=await pool.getConnection();
  try{await db.beginTransaction();const result=await run(db);await db.commit();return result}
  catch(error){await db.rollback();throw error}
  finally{db.release()}
}
nfseRouter.use((_req,res,next)=>{res.set("Cache-Control","no-store");next()});
nfseRouter.get("/settings",async(_req,res)=>{res.json(publicSettings(await settings()))});
nfseRouter.put("/settings",(req,res,next)=>{
  if(!req.secure&&!(["127.0.0.1","::1","::ffff:127.0.0.1"].includes(req.socket.remoteAddress||"")&&(!req.get("x-forwarded-proto")||req.get("x-forwarded-proto")==="https")))return next(problem("Envie o A1 via HTTPS.",403));
  if(!req.is("multipart/form-data"))return next(problem("Envie o formulário de certificado."));
  upload(req,res,err=>{
    if(err){delete req.body?.password;req.file?.buffer.fill(0);return next(problem("Envie apenas um arquivo A1 de até 256 KB."));}
    next();
  });
},async(req,res)=>{
  const password=req.body?.password;
  delete req.body?.password;
  const parsed=settingsSchema.safeParse(req.body);
  try{
    if(!parsed.success)throw problem("Confira o CNPJ, o município, a série e os códigos fiscais.");
    const config=parsed.data;
    const {cnpj,city,series,taxCode,nbs}=config;
    if(!ready())throw problem("Defina a chave de criptografia fiscal no servidor.",503);
    let secret:string|undefined, expires:string|undefined;
    if(req.file){
      if(!/\.(pfx|p12)$/i.test(req.file.originalname)||typeof password!=="string"||!password)throw problem("Selecione o .pfx ou .p12 e informe sua senha.");
      expires=readA1(req.file.buffer,password,cnpj).expires;
      secret=seal(req.file.buffer,password,cnpj);
    }else if(password)throw problem("Selecione o A1 para alterar a senha.");
    const saved=await transaction(async db=>{
      const old=await settings(db,true);
      if(Number(req.body.version||0)!==Number(old?.version||0))throw problem("As configurações mudaram. Reabra o cadastro.",409);
      if(old?.credential&&old.cnpj!==cnpj)throw problem("Remova o certificado anterior antes de mudar o emitente.");
      if(!secret&&!old?.credential)throw problem("Selecione o arquivo A1.");
      if(!secret)openA1(old.credential,cnpj);
      await db.query(`INSERT INTO saas_nfse_settings (id,cnpj,city,series,tax_code,nbs,expires,credential,updated_by,updated_at)
        VALUES (1,?,?,?,?,?,?,?,?,UTC_TIMESTAMP()) ON DUPLICATE KEY UPDATE cnpj=VALUES(cnpj),city=VALUES(city),series=VALUES(series),
        tax_code=VALUES(tax_code),nbs=VALUES(nbs),expires=VALUES(expires),credential=VALUES(credential),revision=revision+1,
        updated_by=VALUES(updated_by),updated_at=UTC_TIMESTAMP()`,[cnpj,city,series,taxCode,nbs,expires||old.expires,secret||old.credential,req.auth!.userId]);
      const value=publicSettings(await settings(db));
      await writeAudit(req,"UPDATE","Certificado NFS-e",1,publicSettings(old),value,"SUCCESS",{substituido:!!secret},db);
      return value;
    });
    res.json(saved);
  }finally{req.file?.buffer.fill(0);delete req.file}
});
nfseRouter.delete("/settings",async(req,res)=>{
  await transaction(async db=>{
    const current=await settings(db,true);
    if(!current?.credential)throw problem("O certificado já foi removido.",409);
    if(Number(req.query.version)!==current.version)throw problem("O certificado mudou. Reabra o cadastro.",409);
    await db.query("UPDATE saas_nfse_settings SET credential=NULL,expires=NULL,revision=revision+1,updated_at=UTC_TIMESTAMP(),updated_by=? WHERE id=1",[req.auth!.userId]);
    await writeAudit(req,"DELETE","Certificado NFS-e",1,undefined,undefined,"SUCCESS",undefined,db);
  });
  res.json({ok:true});
});
// O ambiente acompanha a reserva, consulta, auditoria e download da mesma DPS.
function invoiceRoutes(env:Environment){
  const live=env===1;
  const table=live?"financial_nfse_production":"financial_nfse_tests";
  const entity=live?"NFS-e de produção":"NFS-e de teste";
  const router=Router();
  const enabled=()=>!live||process.env.NFSE_PRODUCTION_ENABLED==="true";
  async function latest(chargeId:number,db:PoolConnection|typeof pool=pool){
    const [rows]=await db.query<any[]>(`SELECT n.id,n.cnpj,n.dps_id,n.status,n.message,n.access_key AS accessKey,n.number,
      e.status AS cancelStatus,e.message AS cancelMessage,e.reason,e.details
      FROM ${table} n LEFT JOIN financial_nfse_cancellations e ON e.id=(
        SELECT MAX(x.id) FROM financial_nfse_cancellations x WHERE x.environment=? AND x.invoice_id=n.id
      ) WHERE n.charge_id=? ORDER BY n.id DESC LIMIT 1`,[env,chargeId]);
    return rows[0];
  }
  function summary(row:any){
    if(!row)return null;
    const {id,status,message,accessKey,number}=row;
    return {id,status,message,accessKey,number,environment:env,cancelStatus:row.cancelStatus,
      cancelMessage:row.cancelMessage,reason:row.reason,details:row.details};
  }
  router.get("/charges/:id",async(req,res)=>{
    const chargeId=id(req);
    const charge=await getCharge(chargeId);
    const zip=String(charge.payer_zip_code||"").replace(/\D/g,"");
    const address={zip,street:charge.payer_street||"",number:charge.payer_number||"",district:charge.payer_district||"",ibge:""};
    const result=summary(await latest(chargeId));
    if((!result||result.status==="REJECTED")&&zip.length===8&&String(charge.payer_document||"").replace(/\D/g,"").length===14){
      const found=await lookupPostalCode(zip).catch(()=>null);
      address.ibge=found?.ibge||"";
      address.street ||= found?.street||"";
      address.district ||= found?.district||"";
    }
    const test=live&&!result?await pool.query<any[]>("SELECT number FROM financial_nfse_tests WHERE charge_id=? AND status='ISSUED' LIMIT 1",[chargeId]):null;
    res.json({environment:env,enabled:enabled(),testNumber:test?.[0][0]?.number,address,settings:publicSettings(await settings()),product:chargeProduct(charge),result});
  });

  async function finish(req:Request,chargeId:number,rowId:number,result:Outcome){
    return transaction(async db=>{
      const [update]=await db.query<any>(`UPDATE ${table} SET status=?,message=?,access_key=?,number=?,authorized_xml=?,updated_at=UTC_TIMESTAMP()
        WHERE id=? AND status IN ('SENDING','UNKNOWN')`,[result.status,result.message,result.accessKey||null,result.number||null,result.xml||null,rowId]);
      const data=summary(await latest(chargeId,db));
      if(update.affectedRows&&data)await writeAudit(req,"UPDATE",entity,rowId,undefined,{chargeId,environment:env,status:data.status,number:data.number},data.status==="ISSUED"?"SUCCESS":"ERROR",undefined,db);
      return data;
    });
  }
  router.post("/charges/:id",async(req,res)=>{
    const chargeId=id(req);
    // A confirmação de homologação, inclusive de um painel antigo, nunca autoriza produção.
    if(!enabled())throw problem("Emissão fiscal desativada no servidor.",403);
    const approval=live?productionSchema.safeParse(req.body):null;
    if(approval&&(!approval.success||approval.data.chargeId!==chargeId))
      throw problem("Revise esta cobrança e confirme a emissão com valor fiscal.",409);
    const form=invoiceSchema.safeParse(approval?.success?approval.data.invoice:req.body);
    if(!form.success)throw problem("Confirme o produto, a descrição, a competência e as datas da vigência.");
    // A trava por cobrança protege a reserva da DPS. A chamada externa ocorre após o commit.
    const job=await transaction(async db=>{
      const [rows]=await db.query<any[]>("SELECT id FROM financial_charges WHERE id=? FOR UPDATE",[chargeId]);
      if(!rows.length)throw problem("Cobrança não encontrada.",404);
      const previous=await latest(chargeId,db);
      if(previous&&previous.status!=="REJECTED")throw problem("Esta cobrança já possui uma DPS. Consulte a situação.",409);
      const charge=await getCharge(chargeId,db);
      if(Number(charge.amount)!==form.data.amount||String(charge.payer_document)!==form.data.document||charge.payer_name!==form.data.name)
        throw problem("O tomador ou o valor mudou. Atualize as cobranças e confira os dados novamente.",409);
      const config=await settings(db,true);
      if(!config?.credential||config.version!==form.data.version)throw problem("Confira o A1 e reabra a cobrança para atualizar os dados fiscais.",409);
      const a1=openA1(config.credential,config.cnpj);
      const [insert]=await db.query<any>(`INSERT INTO ${table} (charge_id,product_code,cnpj,status,actor_id,created_at,updated_at)
        VALUES (?,?,?,'SENDING',?,UTC_TIMESTAMP(),UTC_TIMESTAMP())`,[chargeId,form.data.product,config.cnpj,req.auth!.userId]);
      const dps=buildDps(config,charge,form.data,Number(insert.insertId),a1,new Date(),env);
      await db.query(`UPDATE ${table} SET dps_id=? WHERE id=?`,[dps.id,insert.insertId]);
      await writeAudit(req,"CREATE",entity,insert.insertId,undefined,{chargeId,environment:env,dpsId:dps.id,confirmed:true,product:form.data.product,competence:form.data.competence,start:form.data.start,end:form.data.end,amount:charge.amount},"SUCCESS",undefined,db);
      return {dps,a1,id:insert.insertId};
    });
    const result=await submitDps(job.a1,job.dps.id,job.dps.xml,undefined,env);
    res.json(await finish(req,chargeId,job.id,result));
  });

  router.post("/charges/:id/consult",async(req,res)=>{
    const chargeId=id(req);
    const row=await latest(chargeId);
    if(!row)throw problem("Declaração não encontrada.",404);
    if(!["UNKNOWN","SENDING"].includes(row.status))return res.json(summary(row));
    const [rows]=await pool.query<any[]>("SELECT credential FROM saas_nfse_settings WHERE id=1 AND cnpj=?",[row.cnpj]);
    if(!rows[0]?.credential)throw problem("Cadastre o certificado do emitente desta declaração.");
    const outcome=await submitDps(openA1(rows[0].credential,row.cnpj),row.dps_id,undefined,undefined,env);
    res.json(await finish(req,chargeId,row.id,outcome));
  });

  router.post("/charges/:id/cancel",async(req,res)=>{
    const chargeId=id(req);
    if(!enabled())throw problem("Emissão fiscal desativada no servidor.",403);
    const parsed=cancellationSchema.safeParse(req.body);
    if(!parsed.success||parsed.data.environment!==(live?"PRODUCTION":"TEST"))
      throw problem("Confirme a nota, o motivo e uma justificativa de 15 a 255 caracteres.");
    const input=parsed.data;
    const job=await transaction(async db=>{
      await db.query("SELECT id FROM financial_charges WHERE id=? FOR UPDATE",[chargeId]);
      const row=await latest(chargeId,db);
      if(!row||row.status!=="ISSUED"||row.accessKey!==input.accessKey||row.id!==input.invoiceId)
        throw problem("A nota foi alterada. Reabra a cobrança.",409);
      if(row.cancelStatus&&row.cancelStatus!=="DENIED")throw problem("Já existe um pedido de cancelamento. Consulte a situação.",409);
      const config=await settings(db,true);
      if(!config?.credential||row.cnpj!==config.cnpj)throw problem("Confira o A1 do emitente da nota.");
      const a1=openA1(config.credential,config.cnpj);
      const xml=buildCancellation(row.cnpj,input,a1,env);
      const [insert]=await db.query<any>(`INSERT INTO financial_nfse_cancellations
        (environment,invoice_id,access_key,reason,details,actor_id,status,created_at,updated_at)
        VALUES (?,?,?,?,?,?,'PENDING',UTC_TIMESTAMP(),UTC_TIMESTAMP())`,
        [env,row.id,row.accessKey,input.reason,input.details,req.auth!.userId]);
      await writeAudit(req,"CREATE","Pedido de cancelamento de "+entity,insert.insertId,undefined,
        {chargeId,invoiceId:row.id,number:row.number,environment:env,reason:input.reason,details:input.details},"SUCCESS",undefined,db);
      return {a1,xml,key:row.accessKey,requestId:insert.insertId};
    });
    res.json(await finishCancel(req,chargeId,job.requestId,await cancelNote(job.a1,job.key,env,job.xml)));
  });

  async function finishCancel(req:Request,chargeId:number,requestId:number,result:Awaited<ReturnType<typeof cancelNote>>){
    return transaction(async db=>{
      const [update]=await db.query<any>(`UPDATE financial_nfse_cancellations SET status=?,message=?,event_xml=?,updated_at=UTC_TIMESTAMP()
        WHERE id=? AND environment=? AND status='PENDING'`,[result.status,result.message,result.xml||null,requestId,env]);
      const data=summary(await latest(chargeId,db));
      if(update.affectedRows&&data)await writeAudit(req,"UPDATE","Pedido de cancelamento de "+entity,requestId,undefined,
        {chargeId,environment:env,number:data.number,status:result.status,message:result.message},result.status==="DENIED"?"ERROR":"SUCCESS",undefined,db);
      return data;
    });
  }

  router.post("/charges/:id/cancel/consult",async(req,res)=>{
    const chargeId=id(req);
    const row=await latest(chargeId);
    if(!row||row.status!=="ISSUED")throw problem("Nota indisponível.",404);
    if(row.cancelStatus!=="PENDING")return res.json(summary(row));
    const [items]=await pool.query<any[]>(`SELECT e.id,s.credential FROM financial_nfse_cancellations e
      JOIN saas_nfse_settings s ON s.id=1 AND s.cnpj=? WHERE e.environment=? AND e.invoice_id=? AND e.status='PENDING'`,[row.cnpj,env,row.id]);
    if(!items[0]?.credential)throw problem("Confira o certificado e consulte novamente.");
    const outcome=await cancelNote(openA1(items[0].credential,row.cnpj),row.accessKey,env);
    res.json(await finishCancel(req,chargeId,items[0].id,outcome));
  });

  router.get("/charges/:id/cancel/xml",async(req,res)=>{
    const [rows]=await pool.query<any[]>(`SELECT e.event_xml FROM ${table} n JOIN financial_nfse_cancellations e
      ON e.invoice_id=n.id AND e.environment=? AND e.status='CANCELLED' WHERE n.charge_id=?`,[env,id(req)]);
    if(!rows[0]?.event_xml)throw problem("Cancelamento ainda sem confirmação.",404);
    res.set("X-Content-Type-Options","nosniff");
    res.attachment("cancelamento-"+(live?"fiscal-":"teste-")+id(req)+".xml").type("application/xml").send(rows[0].event_xml);
  });

  router.get("/charges/:id/xml",async(req,res)=>{
    const [rows]=await pool.query<any[]>(`SELECT authorized_xml FROM ${table} WHERE charge_id=? AND status='ISSUED'`,[id(req)]);
    if(!rows[0]?.authorized_xml)throw problem("XML ainda indisponível.",404);
    res.set("X-Content-Type-Options","nosniff");
    res.attachment("nfse-"+(live?"producao-":"teste-")+id(req)+".xml").type("application/xml").send(rows[0].authorized_xml);
  });
  return router;
}

nfseRouter.use("/production",invoiceRoutes(1));
nfseRouter.use(invoiceRoutes(2));
