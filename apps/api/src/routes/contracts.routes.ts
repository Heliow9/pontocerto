import {Router} from "express";
import {z} from "zod";
import {createHash} from "node:crypto";
import multer from "multer";
import {pool} from "../db/pool.js";
import {safe,directLicenses,licenseStatus} from "./saas-commercial.routes.js";
import {assertSmtpReady,buildPublicBaseUrl,createTrackingToken,sendCommercialEmail,trackingHash} from "../services/commercial-email.service.js";
import {contractStatus,readJson} from "../services/commercial-rules.js";
import {contractDocx,contractPdf} from "../services/contract-documents.service.js";
import {ensureContractRendered} from "../services/commercial-product-document.service.js";
import {provisionSignedContract} from "../services/product-provisioning.service.js";
import {writeAudit} from "../utils/audit.js";

export const contractsRouter=Router();
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:10*1024*1024},fileFilter:(_req,file,cb)=>cb(null,file.mimetype==="application/pdf")});
const idOf=(v:unknown)=>z.coerce.number().int().positive().parse(v);
const emailSchema=z.object({to:z.string().email().max(190),subject:z.string().trim().min(1).max(255),message:z.string().trim().min(1).max(10000)});
const fields=z.object({contractDate:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),startDate:z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),termMonths:z.number().int().positive().nullable(),dueDay:z.number().int().min(1).max(31).nullable(),paymentMethod:z.string().max(80).nullable(),adjustmentRule:z.string().max(255).nullable(),notes:z.string().max(6000).nullable(),forum:z.string().max(190).nullable(),clientRepresentative:z.string().max(190).nullable(),pontoCertoRepresentative:z.string().max(190).nullable()});
const select=`SELECT c.*,p.proposal_number,
 cp.code AS product_code,cp.name AS product_name,cp.description AS product_description,
 cp.default_provider,cp.default_payment_method,cp.default_grace_days,cp.default_auto_block,
 cpp.code AS product_plan_code,cpp.name AS product_plan_name
 FROM commercial_contracts c
 JOIN commercial_proposals p ON p.id=c.proposal_id
 LEFT JOIN commercial_products cp ON cp.id=c.product_id
 LEFT JOIN commercial_product_plans cpp ON cpp.id=c.product_plan_id`;
async function get(id:number){const [rows]=await pool.query<any[]>(`${select} WHERE c.id=?`,[id]);if(!rows[0])throw Object.assign(new Error("Contrato não encontrado."),{status:404});return rows[0];}

contractsRouter.get("/",safe(async(req,res)=>{
  const includeLicenses=req.query.includeLicenses==="1";
  const filter=String(req.query.status||"");
  const licenseOnly=includeLicenses&&["ACTIVE","TRIAL","PAST_DUE","SUSPENDED"].includes(filter);
  const status=filter&&!licenseOnly?contractStatus(filter):null,q=String(req.query.q||"").trim(),productCode=String(req.query.productCode||"").trim(),where:string[]=[],args:any[]=[];
  if(status){where.push("c.status=?");args.push(status);}if(productCode){where.push("cp.code=?");args.push(productCode);}if(q){where.push("(c.contract_number LIKE ? OR c.company_name LIKE ? OR c.cnpj LIKE ?)");args.push(`%${q}%`,`%${q}%`,`%${q}%`);}
  const [rows]=licenseOnly?[[]]:await pool.query<any[]>(`${select} ${where.length?"WHERE "+where.join(" AND "):""} ORDER BY c.id DESC LIMIT 500`,args);
  const contracts=rows.map(r=>({...r,features:readJson(r.features_json,{})}));
  if(!includeLicenses||(productCode&&productCode!=="PONTO_CERTO")||(status&&status!=="CANCELED"))return res.json(contracts);

  const conditions:string[]=[],values:string[]=[];
  if(filter){conditions.push(`(${licenseStatus})=?`);values.push(filter);}
  if(q){
    const document=q.replace(/[.\/\s-]/g,"");
    conditions.push("(t.name LIKE ? OR bp.billing_legal_name LIKE ? OR bp.billing_document LIKE ? OR CAST(t.id AS CHAR)=?)");
    values.push(`%${q}%`,`%${q}%`,`%${document||q}%`,q);
  }
  const [licenses]=await pool.query<any[]>(`SELECT 'LICENSE' AS origin,t.id AS tenant_id,t.name AS company_name,
    (SELECT ld.id FROM license_documents ld WHERE ld.tenant_id=t.id ORDER BY ld.id DESC LIMIT 1) AS document_id,
    bp.billing_document AS cnpj,p.name AS plan_name_snapshot,COALESCE(tc.price_monthly,p.price_monthly) AS price_monthly,
    ${licenseStatus} AS status, 'Ponto Certo' AS product_name
    ${directLicenses}
    ${conditions.map(condition=>"AND "+condition).join(" ")} ORDER BY t.name LIMIT 500`,values);
  res.json([...contracts,...licenses]);
}));

contractsRouter.get("/licenses/:tenantId/documents/:documentId",safe(async(req,res)=>{
  const tenantId=idOf(req.params.tenantId),documentId=idOf(req.params.documentId);
  const [rows]=await pool.query<any[]>(
    "SELECT content,sha256 FROM license_documents WHERE tenant_id=? AND id=?",[tenantId,documentId]
  );
  const file=rows[0];
  if(!file)return res.sendStatus(404);
  if(createHash("sha256").update(file.content).digest("hex")!==file.sha256){
    return res.status(500).json({message:"Falha ao conferir a integridade do contrato."});
  }
  const download=req.query.download==="1";
  await writeAudit(req,download?"DOWNLOAD":"VIEW","license_document",documentId,undefined,{tenantId,documentId});
  res.set({
    "Cache-Control":"private, no-store",
    "Content-Disposition":`${download?"attachment":"inline"}; filename="contrato-licenca-${tenantId}.pdf"`
  }).type("application/pdf").send(file.content);
}));

contractsRouter.post("/from-proposal/:proposalId(\\d+)",safe(async(req,res)=>{
  const proposalId=idOf(req.params.proposalId),d=fields.parse(req.body),conn=await pool.getConnection();let id=0;
  try{
    await conn.beginTransaction();
    const [existing]=await conn.query<any[]>("SELECT id FROM commercial_contracts WHERE proposal_id=? FOR UPDATE",[proposalId]);if(existing[0]){await conn.commit();return res.json({id:Number(existing[0].id),alreadyExists:true});}
    const [rows]=await conn.query<any[]>(`SELECT p.*,COALESCE(p.plan_name_snapshot,cpp.name,pl.name) plan_name,cp.code AS product_code
      FROM commercial_proposals p LEFT JOIN plans pl ON pl.id=p.plan_id LEFT JOIN commercial_products cp ON cp.id=p.product_id LEFT JOIN commercial_product_plans cpp ON cpp.id=p.product_plan_id
      WHERE p.id=? FOR UPDATE`,[proposalId]);
    const p=rows[0];if(!p)throw Object.assign(new Error("Proposta não encontrada."),{status:404});if(p.status!=="APPROVED")throw Object.assign(new Error("A proposta precisa estar aprovada para gerar contrato."),{status:409});
    const sql=`INSERT INTO commercial_contracts(commercial_customer_id,product_id,product_plan_id,contract_number,proposal_id,company_name,cnpj,responsible_name,email,phone,plan_id,plan_name_snapshot,max_employees,price_monthly,max_branches,features_json,implementation_fee,contract_date,start_date,term_months,due_day,payment_method,adjustment_rule,notes,forum,client_representative,ponto_certo_representative,status,created_by,updated_by,created_at,updated_at)
      VALUES(?,?,?,CONCAT('TMP-',UUID()),?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'DRAFT',?,?,NOW(),NOW())`;
    const args=[p.commercial_customer_id||null,p.product_id||null,p.product_plan_id||null,proposalId,p.company_name,p.cnpj,p.responsible_name,p.email,p.phone,p.plan_id||null,p.plan_name,p.max_employees||null,p.price_monthly,p.max_branches??null,p.features_json||"{}",p.implementation_fee,d.contractDate,d.startDate,d.termMonths,d.dueDay,d.paymentMethod,d.adjustmentRule,d.notes,d.forum,d.clientRepresentative,d.pontoCertoRepresentative,req.auth!.userId,req.auth!.userId];
    const [r]=await conn.query<any>(sql,args);id=Number(r.insertId);
    const number=(p.product_code||"PONTO_CERTO")==="MOVYO"?`MV-CT-${new Date().getFullYear()}-${String(id).padStart(5,"0")}`:`CT-${new Date().getFullYear()}-${String(id).padStart(5,"0")}`;
    await conn.query("UPDATE commercial_contracts SET contract_number=? WHERE id=?",[number,id]);await conn.commit();
  }catch(e){await conn.rollback();throw e;}finally{conn.release();}
  await writeAudit(req,"CREATE","contract",id,undefined,{proposalId});res.status(201).json({id});
}));

contractsRouter.get("/:id(\\d+)",safe(async(req,res)=>{
  const c=await get(idOf(req.params.id));
  const [documents]=await pool.query<any[]>("SELECT id,revision,format,filename,sha256,created_at FROM contract_documents WHERE contract_id=? ORDER BY id DESC",[c.id]);
  const [signed]=await pool.query<any[]>("SELECT id,filename,sha256,uploaded_at FROM contract_signed_files WHERE contract_id=? ORDER BY id DESC",[c.id]);
  const [deliveries]=await pool.query<any[]>("SELECT id,document_id,revision,recipient_email,subject,read_receipt_requested,sent_at,first_opened_at,last_opened_at,open_count FROM commercial_email_deliveries WHERE entity_type='contract' AND entity_id=? AND sent_at IS NOT NULL ORDER BY id DESC",[c.id]);
  const [history]=await pool.query<any[]>("SELECT id,action,result,executor_name,executor_email,created_at,details FROM audit_logs WHERE entity_type='contract' AND entity_id=? ORDER BY id DESC LIMIT 200",[c.id]);
  res.json({...c,features:readJson(c.features_json,{}),documents,signed,deliveries,history});
}));

contractsRouter.put("/:id(\\d+)",safe(async(req,res)=>{
  const id=idOf(req.params.id),d=fields.parse(req.body),revision=z.number().int().positive().parse(req.body.revision);
  const [r]=await pool.query<any>(`UPDATE commercial_contracts SET contract_date=?,start_date=?,term_months=?,due_day=?,payment_method=?,adjustment_rule=?,notes=?,forum=?,client_representative=?,ponto_certo_representative=?,template_id=NULL,template_version=NULL,seller_snapshot_json=NULL,customer_snapshot_json=NULL,product_snapshot_json=NULL,plan_snapshot_json=NULL,pricing_snapshot_json=NULL,billing_snapshot_json=NULL,rendered_content=NULL,updated_by=?,revision=revision+1,status='DRAFT',updated_at=NOW() WHERE id=? AND revision=? AND status IN ('DRAFT','GENERATED')`,[d.contractDate,d.startDate,d.termMonths,d.dueDay,d.paymentMethod,d.adjustmentRule,d.notes,d.forum,d.clientRepresentative,d.pontoCertoRepresentative,req.auth!.userId,id,revision]);
  if(!r.affectedRows)return res.status(409).json({message:"Contrato alterado ou bloqueado por status. Atualize a tela."});await writeAudit(req,"UPDATE","contract",id,undefined,d);res.json({ok:true});
}));

contractsRouter.patch("/:id(\\d+)/status",safe(async(req,res)=>{
  const id=idOf(req.params.id),status=contractStatus(z.string().parse(req.body.status)),allowed:Record<string,string[]>={DRAFT:["GENERATED","CANCELED"],GENERATED:["SENT","DRAFT","CANCELED"],SENT:["SIGNED","CANCELED"],SIGNED:["CANCELED"],CANCELED:[]},c=await get(id);
  if(!allowed[c.status]?.includes(status))return res.status(409).json({message:`Transição ${c.status} → ${status} não permitida.`});
  await pool.query("UPDATE commercial_contracts SET status=?,revision=revision+1,updated_by=?,updated_at=NOW() WHERE id=?",[status,req.auth!.userId,id]);await writeAudit(req,status,"contract",id,{status:c.status},{status});res.json({ok:true});
}));

contractsRouter.post("/:id(\\d+)/documents/:format",safe(async(req,res)=>{
  const id=idOf(req.params.id),format=z.enum(["docx","pdf"]).parse(req.params.format);let c=await get(id);c=await ensureContractRendered(c,req.auth!.userId);
  const docx=await contractDocx(c),buffer=format==="pdf"?await contractPdf(docx):docx,filename=`contrato-${c.contract_number}-v${c.revision}.${format}`;
  const [r]=await pool.query<any>("INSERT INTO contract_documents(contract_id,revision,format,filename,sha256,content,created_by,created_at) VALUES(?,?,?,?,?,?,?,NOW())",[id,c.revision,format,filename,createHash("sha256").update(buffer).digest("hex"),buffer,req.auth!.userId]);if(c.status==="DRAFT")await pool.query("UPDATE commercial_contracts SET status='GENERATED',updated_at=NOW() WHERE id=?",[id]);await writeAudit(req,`GENERATE_${format.toUpperCase()}`,"contract",id,undefined,{documentId:r.insertId});res.status(201).json({id:r.insertId,filename});
}));

contractsRouter.get("/documents/:documentId(\\d+)/download",safe(async(req,res)=>{const [rows]=await pool.query<any[]>("SELECT * FROM contract_documents WHERE id=?",[idOf(req.params.documentId)]);const d=rows[0];if(!d)return res.sendStatus(404);await writeAudit(req,"DOWNLOAD","contract",d.contract_id,undefined,{documentId:d.id});res.setHeader("Cache-Control","no-store");res.setHeader("Content-Disposition",`attachment; filename="${d.filename}"`);res.type(d.format==="pdf"?"application/pdf":"application/vnd.openxmlformats-officedocument.wordprocessingml.document").send(d.content);}));

contractsRouter.post("/:id(\\d+)/send-email",safe(async(req,res)=>{
  const id=idOf(req.params.id),d=emailSchema.parse(req.body);let c=await get(id);if(!["DRAFT","GENERATED","SENT"].includes(c.status))throw Object.assign(new Error("Este contrato não está em um status permitido para envio por e-mail."),{status:409});c=await ensureContractRendered(c,req.auth!.userId);await assertSmtpReady();
  const docx=await contractDocx(c),pdf=await contractPdf(docx),filename=`contrato-${c.contract_number}-v${c.revision}.pdf`;
  const [doc]=await pool.query<any>("INSERT INTO contract_documents(contract_id,revision,format,filename,sha256,content,created_by,created_at) VALUES(?,?,?,?,?,?,?,NOW())",[id,c.revision,"pdf",filename,createHash("sha256").update(pdf).digest("hex"),pdf,req.auth!.userId]);
  const token=createTrackingToken(),tokenHash=trackingHash(token),trackingUrl=`${buildPublicBaseUrl(req)}/mail/open/${token}.gif`;
  const [delivery]=await pool.query<any>("INSERT INTO commercial_email_deliveries(entity_type,entity_id,document_id,revision,recipient_email,subject,message_text,tracking_token_hash,read_receipt_requested,sent_by,created_at) VALUES('contract',?,?,?,?,?,?,?,?,?,NOW())",[id,doc.insertId,c.revision,d.to,d.subject,d.message,tokenHash,1,req.auth!.userId]);
  let sent;try{sent=await sendCommercialEmail({to:d.to,subject:d.subject,message:d.message,filename,pdf,trackingUrl,recipientName:c.responsible_name,documentLabel:`Contrato ${c.contract_number}`});}catch(error){await pool.query("DELETE FROM commercial_email_deliveries WHERE id=? AND sent_at IS NULL",[delivery.insertId]);await writeAudit(req,"EMAIL_CONTRACT_FAILED","contract",id,undefined,undefined,"ERROR",{recipient:d.to,revision:c.revision,message:error instanceof Error?error.message:"Falha no envio"});throw error;}
  await pool.query("UPDATE commercial_email_deliveries SET smtp_message_id=?,sent_at=NOW() WHERE id=?",[sent.messageId,delivery.insertId]);if(["DRAFT","GENERATED"].includes(c.status))await pool.query("UPDATE commercial_contracts SET status='SENT',updated_by=?,updated_at=NOW() WHERE id=? AND revision=? AND status IN ('DRAFT','GENERATED')",[req.auth!.userId,id,c.revision]);await writeAudit(req,"EMAIL_CONTRACT_SENT","contract",id,undefined,{deliveryId:delivery.insertId,documentId:doc.insertId,revision:c.revision,recipient:d.to,readReceiptRequested:true});res.status(201).json({ok:true,deliveryId:delivery.insertId,documentId:doc.insertId,filename,messageId:sent.messageId});
}));

contractsRouter.post("/:id(\\d+)/signed",upload.single("file"),safe(async(req,res)=>{const id=idOf(req.params.id);if(!req.file)return res.status(400).json({message:"Envie um PDF assinado."});await get(id);const sha=createHash("sha256").update(req.file.buffer).digest("hex");const [r]=await pool.query<any>("INSERT INTO contract_signed_files(contract_id,filename,sha256,content,uploaded_by,uploaded_at) VALUES(?,?,?,?,?,NOW())",[id,req.file.originalname.slice(0,190),sha,req.file.buffer,req.auth!.userId]);await writeAudit(req,"UPLOAD_SIGNED","contract",id,undefined,{fileId:r.insertId,sha256:sha});res.status(201).json({id:r.insertId});}));
contractsRouter.get("/signed/:fileId(\\d+)/download",safe(async(req,res)=>{const [rows]=await pool.query<any[]>("SELECT * FROM contract_signed_files WHERE id=?",[idOf(req.params.fileId)]);const d=rows[0];if(!d)return res.sendStatus(404);await writeAudit(req,"DOWNLOAD_SIGNED","contract",d.contract_id,undefined,{fileId:d.id});res.setHeader("Cache-Control","no-store");res.setHeader("Content-Disposition",`attachment; filename="${d.filename}"`);res.type("application/pdf").send(d.content);}));

contractsRouter.post("/:id(\\d+)/convert",safe(async(req,res)=>{
  const id=idOf(req.params.id),result=await provisionSignedContract(id,req.auth!.userId,req.body||{});
  await writeAudit(req,"CONVERT","contract",id,undefined,result);res.status(result.alreadyConverted?200:201).json(result);
}));
