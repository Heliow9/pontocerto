import {request} from "node:https";
import {setTimeout as delay} from "node:timers/promises";
import {DOMParser} from "@xmldom/xmldom";
import type {PoolConnection} from "mysql2/promise";
import type {Pool} from "mysql2/promise";
const database=async()=> (await import("../db/pool.js")).pool;
import {openA1,problem,type A1} from "./nfse-a1.js";
import {call,parseFiscal,ns,keyPattern} from "./nfse-national.js";

type Db=PoolConnection|Pool;
type Note={key:string;number:string;issued:string;competence:string;document:string;name:string;description:string;amount:string;xml:string};
type RecordItem={ChaveAcesso:string;TipoDocumento:string;ArquivoXml:string;NSU:number};
const production="https://adn.nfse.gov.br/contribuintes";
const failure="Consulta nacional indisponível. Confira o A1 e tente sincronizar novamente.";


export function noteFromXml(xml:string,issuer:string){
  if(!xml||Buffer.byteLength(xml)>2_000_000||/<!DOCTYPE|<!ENTITY/i.test(xml))
    throw problem("Selecione um XML de NFS-e Nacional válido.");
  const root=new DOMParser({onError:()=>{throw problem("XML inválido.")}}).parseFromString(xml,"application/xml").documentElement!;
  const info=root.getElementsByTagNameNS(ns,"infNFSe")[0];
  const key=String(info?.getAttribute("Id")||"").replace(/^NFS/,"");
  if(root.namespaceURI!==ns||root.localName!=="NFSe"||!keyPattern.test(key)||!info)
    throw problem("Selecione o XML autorizado da NFS-e Nacional.");
  const read=(node:typeof info,tag:string)=>node?.getElementsByTagNameNS(ns,tag)[0]?.textContent?.trim()||"";
  const emit=info.getElementsByTagNameNS(ns,"emit")[0];
  const dps=info.getElementsByTagNameNS(ns,"infDPS")[0];
  const payer=dps?.getElementsByTagNameNS(ns,"toma")[0];
  if(read(dps,"tpAmb")!=="1"||!["100","107"].includes(read(info,"cStat")))throw problem("Use uma nota autorizada em produção.");
  if(key.slice(9,23)!==issuer||read(emit,"CNPJ")!==issuer)throw problem("Nota de outro emitente.");
  const number=read(info,"nNFSe"),issued=read(info,"dhProc").slice(0,10),competence=read(dps,"dCompet");
  const document=read(payer,"CNPJ")||read(payer,"CPF");
  const amount=read(dps,"vServ");
  if(!/^\d{1,20}$/.test(number)||!(/^\d{4}-\d{2}-\d{2}$/).test(competence)||!/^\d{4}-\d{2}-\d{2}$/.test(issued)||
    !/^\d{1,14}(\.\d{1,2})?$/.test(amount)||document.length>14)throw problem("Dados da NFS-e incompletos.");
  return {key,number,issued,competence,document,name:read(payer,"xNome").slice(0,175),amount,description:read(dps,"xDescServ"),xml};
}

// Somente a chave é extraída do upload. Os valores e o XML armazenados vêm da consulta autenticada.
export async function verifyImport(a1:A1,issuer:string,file:Buffer){
  let key:string;
  try{key=noteFromXml(file.toString("utf8"),issuer).key}
  catch{throw problem("Confira se o arquivo é o XML de uma NFS-e Nacional de produção deste emitente.")}
  const r=await call(a1,"/nfse/"+key,undefined,1).catch(()=>null);
  if(!r||r.status!==200||r.data?.tipoAmbiente!==1||r.data.chaveAcesso!==key)
    throw problem("A SEFIN não confirmou a chave do XML. Confira o documento e tente novamente.",409);
  const note=noteFromXml(parseFiscal(r.data.nfseXmlGZipB64).xml,issuer);
  if(note.key!==key)throw problem("O XML autorizado diverge da chave consultada.",409);
  return note;
}

async function fetchAdn(a1:A1,path:string){
  for(let attempt=0;attempt<3;attempt++){
    try{
      const response=await new Promise<{status:number;body:any}>((resolve,reject)=>{
        const req=request(production+path,{...a1.tls,agent:false,minVersion:"TLSv1.2",rejectUnauthorized:true,
          headers:{Accept:"application/json"},signal:AbortSignal.timeout(16000)},res=>{
          const chunks:Buffer[]=[];
          let length=0;
          res.on("data",(part:Buffer)=>{
            length+=part.length;
            if(length>24_000_000)res.destroy(Error("Lote excedeu o limite."));
            else chunks.push(part);
          });
          res.on("error",reject);
          res.on("end",()=>{
            try{resolve({status:res.statusCode||0,body:JSON.parse(Buffer.concat(chunks).toString("utf8"))})}
            catch{reject(Error("Resposta inválida do ADN."))}
          });
        });
        req.on("error",reject);
        req.end();
      });
      if(response.status>=500)throw Error("ADN indisponível");
      return response;
    }catch(e:any){
      if(!["ECONNRESET","ETIMEDOUT","EAI_AGAIN","ABORT_ERR","ECONNREFUSED"].includes(e.code)&&e.message!=="ADN indisponível")
        throw problem(failure,503);
      if(attempt===2)throw problem("A conexão com o ADN falhou após três tentativas. O histórico foi preservado. Tente novamente.",503);
      await delay(550*(attempt+1));
    }
  }
  throw problem(failure,503);
}

export function readBatch(status:number,data:any){
  if(data?.TipoAmbiente!=="PRODUCAO")throw problem(failure,503);
  if([200,404].includes(status)&&data.StatusProcessamento==="NENHUM_DOCUMENTO_LOCALIZADO"&&!data.LoteDFe?.length&&
     (!data.Erros?.length||data.Erros.every((e:any)=>e.Codigo==="E2220")))
    return [] as RecordItem[];
  if(status!==200||data.StatusProcessamento!=="DOCUMENTOS_LOCALIZADOS"||!Array.isArray(data.LoteDFe)||!data.LoteDFe.length)
    throw problem("O ADN recusou a consulta (HTTP "+status+"). Confira o CNPJ e a autorização do A1.",503);
  return data.LoteDFe as RecordItem[];
}

function documentOf(item:RecordItem,issuer:string){
  const key=item.ChaveAcesso;
  if(!keyPattern.test(key))throw problem("Chave inválida no lote do ADN.");
  if(key.slice(9,23)!==issuer)return null;
  const {root,xml}=parseFiscal(item.ArquivoXml);
  if(item.TipoDocumento==="NFSE"){
    const note=noteFromXml(xml,issuer);
    if(note.key!==key)throw problem("Chave divergente no lote do ADN.");
    return {note};
  }
  if(item.TipoDocumento!=="EVENTO")return null;
  if(root.localName!=="evento"||root.namespaceURI!==ns||root.getElementsByTagNameNS(ns,"chNFSe")[0]?.textContent!==key||
    root.getElementsByTagNameNS(ns,"tpAmb")[0]?.textContent!=="1")throw problem("Evento fiscal divergente.");
  const code=["101101","105102","105104","305101"].find(k=>root.getElementsByTagNameNS(ns,"e"+k).length);
  return code?{code,key,xml}:null;
}

async function saveNote(db:Db,issuer:string,note:Note,source:"XML"|"ADN"){
  await db.query<any>(`INSERT INTO financial_nfse_portal
    (access_key,issuer,number,issued_on,competence,document,payer,amount,description,authorized_xml,source,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,UTC_TIMESTAMP())
    ON DUPLICATE KEY UPDATE access_key=VALUES(access_key)`,
    [note.key,issuer,note.number,note.issued,note.competence,note.document||null,note.name||null,note.amount,note.description,note.xml,source]);

}
async function store(db:Db,issuer:string,items:RecordItem[],source:"ADN"|"XML"){
  for(const item of items){
    const value=documentOf(item,issuer);
    if(value?.note)await saveNote(db,issuer,value.note,source);
    if(value?.code)await db.query(`INSERT INTO financial_nfse_portal_voids(access_key,issuer,event_code,event_xml,created_at)
      VALUES(?,?,?,?,UTC_TIMESTAMP()) ON DUPLICATE KEY UPDATE access_key=VALUES(access_key)`,[value.key,issuer,value.code,value.xml]);
  }
}

async function byKey(a1:A1,cnpj:string,key:string){
  if(!keyPattern.test(key)||key.slice(9,23)!==cnpj)throw problem("Confira a chave e o emitente da NFS-e.");
  const {status,body}=await fetchAdn(a1,"/NFSe/"+key+"/Eventos");
  const items=readBatch(status,body);
  if(!items.some(item=>item.TipoDocumento==="NFSE")||items.some(item=>item.ChaveAcesso!==key))throw problem("O ADN não confirmou a situação desta nota.",409);
  return items;
}
async function account(){
  const [rows]=await (await database()).query<any[]>("SELECT cnpj,credential FROM saas_nfse_settings WHERE id=1");
  if(!rows[0]?.credential)throw problem("Cadastre o certificado A1 do emitente.",409);
  return {issuer:rows[0].cnpj as string,a1:openA1(rows[0].credential,rows[0].cnpj)};
}

async function atomic<T>(run:(db:PoolConnection)=>Promise<T>){
  const db=await (await database()).getConnection();
  try{await db.beginTransaction();const value=await run(db);await db.commit();return value}
  catch(e){await db.rollback();throw e}
  finally{db.release()}
}

export async function syncPortal(){
  const [rows]=await (await database()).query<any[]>("SELECT cnpj FROM saas_nfse_settings WHERE id=1");
  const issuer=rows[0]?.cnpj;
  if(!issuer)throw problem("Configure o emitente antes de sincronizar.");
  const lock=await (await database()).getConnection();
  const name="nfse:adn:"+issuer;
  try{
    const [[{ok}]]=await lock.query<any[]>("SELECT GET_LOCK(?,0) ok",[name]);
    if(!ok)throw problem("Já há uma sincronização em andamento. Aguarde e atualize.",409);
    await lock.query("INSERT IGNORE INTO financial_nfse_distribution (issuer) VALUES (?)",[issuer]);
    try{
      const {a1,issuer:current}=await account();
      if(current!==issuer)throw problem("O emitente mudou. Reabra o painel.");
      const [[state]]=await lock.query<any[]>("SELECT last_nsu FROM financial_nfse_distribution WHERE issuer=?",[issuer]);
      let cursor=Number(state.last_nsu);
      let complete=false;
      for(let i=0;i<4;i++){
        const {status,body}=await fetchAdn(a1,"/DFe/"+cursor+"?lote=true&cnpjConsulta="+issuer);
        const items=readBatch(status,body);
        if(!items.length){complete=true;break}
        const end=Number(items.at(-1)?.NSU);
        if(!Number.isSafeInteger(end)||items.some((item,pos)=>Number(item.NSU)!==cursor+pos+1))
          throw problem("A sequência de documentos veio incompleta. Tente sincronizar novamente.",503);
        await atomic(async db=>{
          await db.query("SELECT issuer FROM financial_nfse_distribution WHERE issuer=? FOR UPDATE",[issuer]);
          await store(db,issuer,items,"ADN");
          await db.query("UPDATE financial_nfse_distribution SET last_nsu=?,revision=revision+1,checked_at=NULL WHERE issuer=?",[end,issuer]);
        });
        cursor=end;
      }
      if(!complete)throw problem("Histórico parcial salvo. Sincronize novamente para continuar do último lote.",409);
      await lock.query("UPDATE financial_nfse_distribution SET checked_at=UTC_TIMESTAMP(),failure=NULL,revision=revision+1 WHERE issuer=?",[issuer]);
      return {cursor};
    }catch(e:any){
      const message=e.status?String(e.message).slice(0,400):failure;
      await lock.query("UPDATE financial_nfse_distribution SET failure=?,revision=revision+1 WHERE issuer=?",[message,issuer]);
      throw problem(message,503);
    }
  }finally{
    try{await lock.query("SELECT RELEASE_LOCK(?)",[name]);lock.release()}catch{lock.destroy()}
  }
}

export async function importPortal(file:Buffer){
  const {issuer,a1}=await account();
  const note=await verifyImport(a1,issuer,file);
  const events=await byKey(a1,issuer,note.key);
  await atomic(async db=>{
    await db.query("INSERT IGNORE INTO financial_nfse_distribution (issuer) VALUES (?)",[issuer]);
    await db.query("SELECT issuer FROM financial_nfse_distribution WHERE issuer=? FOR UPDATE",[issuer]);
    await saveNote(db,issuer,note,"XML");
    await store(db,issuer,events,"XML");
    await db.query("UPDATE financial_nfse_distribution SET revision=revision+1 WHERE issuer=?",[issuer]);
  });
  return {number:note.number,key:note.key};
}

export async function verifyLink(key:string){
  const {issuer,a1}=await account();
  const items=await byKey(a1,issuer,key);
  await atomic(async db=>{
    await db.query("SELECT issuer FROM financial_nfse_distribution WHERE issuer=? FOR UPDATE",[issuer]);
    await store(db,issuer,items,"ADN");
  });
  return issuer;
}

function monthOf(date:unknown){
  return (date instanceof Date?date.toISOString():String(date||"")).slice(0,7);
}

export function portalMatch(row:{document?:string|null;amount:number|string;competence:string|Date;cancelled?:unknown;linked?:unknown;internal?:unknown},
  charge:{payer_document?:string|null;amount:number|string;competence?:string|Date;due_date?:string|Date}){
  const doc=String(charge.payer_document||"").toUpperCase().replace(/[^0-9A-Z]/g,"");
  const month=monthOf(charge.competence||charge.due_date);
  const sameDocument=(doc.length===11||doc.length===14)&&doc===row.document;
  const sameAmount=Math.round(Number(charge.amount)*100)===Math.round(Number(row.amount)*100);
  const sameMonth=!!month&&month===monthOf(row.competence);
  const possible=(sameDocument&&(sameAmount||sameMonth))||(!row.document&&sameAmount);
  return {sameDocument,sameAmount,sameMonth,possible,canLink:sameDocument&&sameAmount&&!row.cancelled&&!row.linked&&!row.internal};
}

export async function portalState(issuer:string,charge?:Parameters<typeof portalMatch>[1],db?:Db,lock=false){
  db??=await database();
  const [[state]]=await db.query<any[]>("SELECT revision,last_nsu AS sequence,DATE_FORMAT(DATE_SUB(checked_at,INTERVAL 3 HOUR),'%d/%m/%Y %H:%i') AS checkedAt,failure,TIMESTAMPDIFF(SECOND,checked_at,UTC_TIMESTAMP()) AS age FROM financial_nfse_distribution WHERE issuer=?"+(lock?" FOR UPDATE":""),[issuer]);
  const [rows]=await db.query<any[]>(`SELECT p.access_key AS accessKey,p.number,p.issued_on AS issued,p.competence,p.document,p.payer,p.amount,
    LEFT(p.description,2000) AS description,p.source,p.charge_id AS linked,n.charge_id AS internal,(v.access_key IS NOT NULL) AS cancelled
    FROM financial_nfse_portal p LEFT JOIN financial_nfse_portal_voids v ON v.access_key=p.access_key
    LEFT JOIN financial_nfse_production n ON n.access_key=p.access_key
    WHERE p.issuer=? ORDER BY p.issued_on DESC,p.access_key DESC`,[issuer]);
  const entries=rows.map(row=>({...row,...(charge?portalMatch(row,charge):{})}));
  const matches=charge?entries.filter(n=>n.possible&&!n.cancelled&&((!n.linked&&!n.internal)||(n.sameAmount&&n.sameMonth))):[];
  return {revision:state?.revision||0,cursor:state?.sequence||0,checkedAt:state?.checkedAt,
    warning:state?.failure||(!state?.checkedAt?"Histórico ainda não sincronizado.":state.age>900?"Consulta há mais de 15 minutos. Atualize o histórico.":""),
    matches:matches.length,entries};
}

export function requireReview(state:{revision:number;matches:number;warning:string},review?:{revision:number;reason?:string}){
  if(review?.revision!==state.revision)throw problem("O histórico mudou. Reabra a cobrança e confira as notas do portal.",409);
  if((state.matches||state.warning)&&(!review.reason||review.reason.trim().length<15))
    throw problem("Sincronize as notas ou justifique por que vai emitir uma nova NFS-e.",409);
}

export async function linkedNote(chargeId:number,db?:Db){
  db??=await database();
  const [rows]=await db.query<any[]>(`SELECT p.number,p.access_key AS accessKey,p.amount,p.competence,p.issued_on AS issued,p.payer,
    p.source,p.linked_at AS linkedAt,v.event_code AS cancelled FROM financial_nfse_portal p
    LEFT JOIN financial_nfse_portal_voids v ON v.access_key=p.access_key WHERE p.charge_id=?`,[chargeId]);
  return rows[0]||null;
}
export async function lockNote(db:PoolConnection,issuer:string,key:string,charge:any){
  await db.query("SELECT issuer FROM financial_nfse_distribution WHERE issuer=? FOR UPDATE",[issuer]);
  const [rows]=await db.query<any[]>(`SELECT p.*,p.charge_id AS linked,v.access_key AS cancelled,n.charge_id AS internal
    FROM financial_nfse_portal p LEFT JOIN financial_nfse_portal_voids v ON v.access_key=p.access_key
    LEFT JOIN financial_nfse_production n ON n.access_key=p.access_key WHERE p.issuer=? AND p.access_key=? FOR UPDATE`,[issuer,key]);
  const note=rows[0];
  if(!note||!portalMatch(note,charge).canLink)throw problem("A nota precisa estar ativa, livre e ter o mesmo tomador e valor da cobrança.",409);
  return note;
}
