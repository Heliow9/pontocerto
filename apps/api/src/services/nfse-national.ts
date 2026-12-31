import { request } from "node:https";
import { gzipSync, gunzipSync } from "node:zlib";
import { SignedXml } from "xml-crypto";
import { DOMParser } from "@xmldom/xmldom";
import { z } from "zod";
import { isValidBrazilDocument, isValidCnpj, brazilDocumentDigits } from "../utils/brazil-document.js";
import { problem, type A1 } from "./nfse-a1.js";

export type Environment=1|2;
export function endpointFor(env:Environment){
  if(env===1)return "https://sefin.nfse.gov.br/v2";
  if(env===2)return "https://sefin.producaorestrita.nfse.gov.br/API/SefinNacional";
  throw problem("Ambiente fiscal inválido.");
}
export const ns="http://www.sped.fazenda.gov.br/nfse";
const digits=(n:number)=>z.string().regex(new RegExp("^[0-9]{"+n+"}$"));
export const settingsSchema=z.object({
  cnpj:digits(14).refine(isValidCnpj), city:digits(7), series:digits(5).refine(s=>+s>=1&&+s<=49999),
  taxCode:digits(6), nbs:digits(9)
});
const day=z.string().date();
export const addressSchema=z.object({
  ibge:digits(7),zip:digits(8),street:z.string().trim().min(1).max(255),
  number:z.string().trim().min(1).max(60),district:z.string().trim().min(1).max(60)
}).strict();
export const invoiceProduct=z.enum(["MOVYO","PONTO_CERTO","PAYHUB","SERVICE"]);
export const invoiceSchema=z.object({
  service:settingsSchema.pick({taxCode:true,nbs:true}).strict().optional(),
  product:invoiceProduct, description:z.string().trim().min(1).max(2000),
  amount:z.number().positive(),document:z.string(),name:z.string(),address:addressSchema.optional(), competence:day, start:day, end:day, confirmed:z.literal(true), version:z.number().int().positive()
}).strict().refine(x=>x.start<=x.end)
  .refine(x=>(x.product==="SERVICE")===!!x.service);
export const productionSchema=z.object({
  environment:z.literal("PRODUCTION"),
  chargeId:z.number().int().positive(),
  confirmFiscalIssue:z.literal(true),
  portalReview:z.object({revision:z.number().int().nonnegative(),reason:z.string().trim().max(350).optional()}).strict(),
  invoice:invoiceSchema
}).strict();

export type Settings=z.infer<typeof settingsSchema>;
export type Invoice=z.infer<typeof invoiceSchema>;
export function chargeProduct(c:any){
  if(c.type==="AD_HOC"&&!c.product_subscription_id&&!c.subscription_code&&!c.product_code)return null;
  return c.subscription_code||c.product_code||(c.tenant_id&&!c.product_subscription_id?"PONTO_CERTO":null);
}
export function matchesChargeProduct(c:any,product:Invoice["product"]){
  const fixed=chargeProduct(c);
  if(product==="SERVICE")return c.type==="AD_HOC"&&!c.product_subscription_id&&!fixed;
  return fixed?product===fixed:!c.product_subscription_id;
}
function escapeXml(s:string){
  if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(s))throw problem("Remova caracteres de controle da descrição ou do nome.");
  return s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
}
export function buildDps(settings:Settings,c:any,input:Invoice,number:number,a1:A1,now=new Date(),env:Environment=2){
  const {city,cnpj,series}=settings;
  const {taxCode,nbs}=input.service??settings;
  const issued=new Date(now.valueOf()-3*3600000).toISOString().slice(0,19)+"-03:00";
  if(input.competence>issued.slice(0,10))throw problem("A competência não pode ser futura.");
  if(!Number.isSafeInteger(number)||number<1||number>999999999999999)throw problem("Número de DPS inválido.");
  if(!["OPEN","OVERDUE","PAID"].includes(c.status)||c.replaced_by_charge_id||!(c.amount>0))throw problem("Escolha uma cobrança em aberto, vencida ou paga, com valor positivo.");
  if(!matchesChargeProduct(c,input.product))throw problem("Produto diferente da assinatura. Atualize a cobrança.");
  const document=brazilDocumentDigits(c.payer_document);
  const name=String(c.payer_name||"").trim().replace(/\s+/g," ");
  if(!isValidBrazilDocument(document)||document===cnpj||!name||name.length>150)throw problem("Confira o CPF/CNPJ e o nome do tomador da cobrança.");
  const address=input.address;
  if(document.length===14&&!address)throw problem("Para empresas, preencha o endereço do tomador.");
  const location=address?"<end><endNac><cMun>"+address.ibge+"</cMun><CEP>"+address.zip+"</CEP></endNac><xLgr>"+
    escapeXml(address.street)+"</xLgr><nro>"+escapeXml(address.number)+"</nro><xBairro>"+escapeXml(address.district)+"</xBairro></end>":"";
  const docType=document.length===14?"CNPJ":"CPF";
  // A série é exclusiva do aplicativo. O mesmo identificador é usado na consulta após timeout.
  const id="DPS"+city+"2"+cnpj+series+String(number).padStart(15,"0");
  const xml=[
    '<DPS xmlns="'+ns+'" versao="1.02"><infDPS Id="'+id+'">',
    '<tpAmb>'+env+'</tpAmb><dhEmi>'+issued+'</dhEmi><verAplic>PontoCerto_1</verAplic>',
    '<serie>'+series+'</serie><nDPS>'+number+'</nDPS><dCompet>'+input.competence+'</dCompet>',
    '<tpEmit>1</tpEmit><finNFSe>0</finNFSe><cLocEmi>'+city+'</cLocEmi>',
    '<prest><CNPJ>'+cnpj+'</CNPJ><regTrib><opSimpNac>2</opSimpNac><regEspTrib>0</regEspTrib></regTrib></prest>',
    '<toma><'+docType+'>'+document+'</'+docType+'><xNome>'+escapeXml(name)+'</xNome>'+location+'</toma><indDest>0</indDest>',
    '<serv><locPrest><cLocPrestacao>'+city+'</cLocPrestacao></locPrest><cServ>',
    '<cTribNac>'+taxCode+'</cTribNac><cNBS>'+nbs+'</cNBS><xDescServ>'+escapeXml(input.description)+'</xDescServ></cServ></serv>',
    '<valores><vServPrest><vServ>'+Number(c.amount).toFixed(2)+'</vServ></vServPrest>',
    '<trib><tribMun><tribISSQN>1</tribISSQN><tpRetISSQN>1</tpRetISSQN></tribMun>',
    '<totTrib><indTotTrib>0</indTotTrib></totTrib></trib></valores></infDPS></DPS>'
  ].join("");
  return {id,xml:signFiscal(xml,"infDPS",a1)};
}
function signFiscal(xml:string,element:"infDPS"|"infPedReg",a1:A1){
  const canonicalizationAlgorithm="http://www.w3.org/TR/2001/REC-xml-c14n-20010315";
  const signature=new SignedXml({privateKey:a1.privateKey,publicCert:a1.cert,idAttribute:"Id",
    canonicalizationAlgorithm,signatureAlgorithm:"http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"});
  signature.addReference({xpath:"//*[local-name()='"+element+"']",transforms:[
    "http://www.w3.org/2000/09/xmldsig#enveloped-signature",canonicalizationAlgorithm
  ],digestAlgorithm:"http://www.w3.org/2001/04/xmlenc#sha256"});
  signature.computeSignature(xml);
  return '<?xml version="1.0" encoding="UTF-8"?>'+signature.getSignedXml();
}
export type Outcome={status:"ISSUED"|"UNKNOWN"|"REJECTED";message:string;accessKey?:string;number?:string;xml?:string};
const pending:Outcome={status:"UNKNOWN",message:"Sem confirmação. Consulte a mesma declaração novamente."};
// TSChaveNFSe v1.02 admite letras no documento do emitente e no código aleatório.
export const keyPattern=/^[0-9]{9}[0-9A-Z]{14}[0-9]{22}[0-9A-Z]{4}[0-9]$/;
export function parseFiscal(encoded:string){
  const xml=gunzipSync(Buffer.from(encoded,"base64"),{maxOutputLength:2_000_000}).toString("utf8");
  if(/<!DOCTYPE/i.test(xml))throw Error();
  const root=new DOMParser().parseFromString(xml,"application/xml").documentElement!;
  return {root,xml};
}
function unpack(encoded:string,env:Environment){
  const {root,xml}=parseFiscal(encoded);
  const info=root.getElementsByTagNameNS(ns,"infNFSe")[0];
  const dps=info.getElementsByTagNameNS(ns,"infDPS")[0];
  const field=(name:string)=>info.getElementsByTagNameNS(ns,name)[0]?.textContent;
  const accessKey=String(info.getAttribute("Id")).replace(/^NFS/,"");
  if(!["100","107"].includes(field("cStat")||"")||root.namespaceURI!==ns||root.localName!=="NFSe"||field("tpAmb")!==String(env)||!keyPattern.test(accessKey)||!field("nNFSe"))throw Error();
  return {id:dps.getAttribute("Id"),number:field("nNFSe")!,xml,accessKey};
}
export function encodeDps(xml:string){
  return JSON.stringify({dpsXmlGZipB64:gzipSync(Buffer.from(xml,"utf8")).toString("base64")});
}
export function call(a1:A1,path:string,xml?:string,env:Environment=2){
  const body=!xml?undefined:path.endsWith("/eventos")
    ?JSON.stringify({pedidoRegistroEventoXmlGZipB64:gzipSync(Buffer.from(xml,"utf8")).toString("base64")})
    :encodeDps(xml);
  return new Promise<{status:number;data:any}>((resolve,reject)=>{
    const req=request(endpointFor(env)+path,{...a1.tls,agent:false,method:body?"POST":"GET",minVersion:"TLSv1.2",
      rejectUnauthorized:true,signal:AbortSignal.timeout(12500),headers:{"Content-Type":"application/json",Accept:"application/json"}},res=>{
      const chunks:Buffer[]=[];
      let length=0;
      res.on("data",(b:Buffer)=>{length+=b.length;if(length>3000000)res.destroy(new Error("Limite de resposta excedido"));else chunks.push(b)});
      res.on("error",reject);
      res.on("end",()=>{try{resolve({status:res.statusCode||0,data:JSON.parse(Buffer.concat(chunks).toString())})}catch{reject(new Error("Resposta inválida"))}});
    });
    req.on("error",reject);
    req.end(body);
  });
}

export async function submitDps(a1:A1,id:string,xml?:string,transport=call,env:Environment=2):Promise<Outcome>{
  if(!/^DPS\d{42}$/.test(id))throw problem("Identificador da DPS inválido.");
  if(xml&&!xml.includes("<tpAmb>"+env+"</tpAmb>"))throw problem("Ambiente da DPS incorreto.");
  try{
    const numberId=id.slice(3);
    const queryPath="/dps/"+numberId;
    let response=await transport(a1,xml?"/nfse":queryPath,xml,env);
    if(xml&&response.status===400&&response.data.tipoAmbiente===env&&response.data.erros?.length){
      const messages=response.data.erros.map((e:any)=>[e.codigo??e.Codigo,e.descricao??e.Descricao,e.complemento??e.Complemento].filter(Boolean).join(" ")).join(" · ");
      if(messages&&!/E0014|duplic|(?:DPS|declaração).{0,100}já (?:foi |existe|informad|utilizad)/i.test(messages)){
        return {status:"REJECTED",message:messages.slice(0,950)||"Declaração rejeitada pela SEFIN."};
      }
      response=await transport(a1,queryPath,undefined,env);
    }
    if(response.data?.idDps&&![id,numberId].includes(response.data.idDps))return pending;
    const key=response.data?.chaveAcesso;
    if(response.status===200&&!response.data?.nfseXmlGZipB64){
      if(response.data?.tipoAmbiente!==env||typeof key!=="string"||!keyPattern.test(key))return pending;
      response=await transport(a1,"/nfse/"+key,undefined,env);
    }
    if([401,403].includes(response.status))return {...pending,message:"Verifique a habilitação do A1 e do emitente na SEFIN. Consulte a DPS novamente."};
    if(![200,201].includes(response.status)){
      if(!xml&&response.status===404)return {...pending,message:"A SEFIN ainda não encontrou esta DPS. Consulte novamente em alguns minutos."};
      return pending;
    }
    const note=unpack(response.data.nfseXmlGZipB64,env);
    if(response.data.tipoAmbiente!==env||note.id!==id||note.accessKey!==key||note.accessKey!==response.data.chaveAcesso)return pending;
    return {status:"ISSUED",message:env===1?"NFS-e autorizada em produção.":"NFS-e autorizada em homologação.",accessKey:note.accessKey,number:note.number,xml:note.xml};
  }catch(e:any){
    if(/CERT|SSL|TLS|UNABLE_TO_VERIFY/i.test(e?.code||""))return {...pending,message:"Falha na conexão segura com a SEFIN. Confira a cadeia e a validade do A1 e consulte a DPS novamente."};
    return pending;
  }
}

export const cancellationSchema=z.object({
  invoiceId:z.number().int().positive(),accessKey:z.string().regex(keyPattern),
  environment:z.enum(["PRODUCTION","TEST"]),confirmCancellation:z.literal(true),
  reason:z.enum(["1","2","9"]),details:z.string().trim().transform(s=>s.replace(/\s+/g," ")).pipe(z.string().min(15).max(255))
}).strict();
type Cancellation=z.infer<typeof cancellationSchema>;

export function buildCancellation(cnpj:string,input:Cancellation,a1:A1,env:Environment,now=new Date()){
  if(!keyPattern.test(input.accessKey)||!/^\d{14}$/.test(cnpj)||input.accessKey.slice(9,23)!==cnpj||
    input.environment!==(env===1?"PRODUCTION":"TEST"))throw problem("Confira a chave, o ambiente e o emitente da nota.");
  const timestamp=new Date(now.getTime()-10800000).toISOString().slice(0,19)+"-03:00";
  const xml=[
    '<pedRegEvento xmlns="'+ns+'" versao="1.02"><infPedReg Id="PRE'+input.accessKey+'101101">',
    '<tpAmb>'+env+'</tpAmb><verAplic>PontoCerto_1</verAplic><dhEvento>'+timestamp+'</dhEvento>',
    '<CNPJAutor>'+cnpj+'</CNPJAutor><chNFSe>'+input.accessKey+'</chNFSe>',
    '<e101101><xDesc>Cancelamento de NFS-e</xDesc><cMotivo>'+input.reason+'</cMotivo>',
    '<xMotivo>'+escapeXml(input.details)+'</xMotivo></e101101></infPedReg></pedRegEvento>'
  ].join("");
  return signFiscal(xml,"infPedReg",a1);
}

export type CancellationResult={status:"CANCELLED"|"PENDING"|"DENIED";message:string;xml?:string};
export async function cancelNote(a1:A1,key:string,env:Environment,xml?:string,transport=call):Promise<CancellationResult>{
  if(!keyPattern.test(key)||xml&&(!xml.includes("<tpAmb>"+env+"</tpAmb>")||!xml.includes("<chNFSe>"+key+"</chNFSe>")))
    throw problem("Confira a chave e o ambiente do cancelamento.");
  const path="/nfse/"+key+"/eventos";
  const waiting:CancellationResult={status:"PENDING",message:"Cancelamento sem confirmação. Consulte o evento antes de prosseguir."};
  try{
    let r=await transport(a1,xml?path:path+"/101101/1",xml,env);
    if(xml&&r.status===400){
      const err=r.data?.erro||r.data?.erros?.[0];
      const reason=[err?.codigo??err?.Codigo,err?.descricao??err?.Descricao,err?.complemento??err?.Complemento].filter(Boolean).join(" ");
      if(reason&&!/duplic|já|registrad[oa] anteriormente/i.test(reason))
        return {status:"DENIED",message:reason.slice(0,940)};
      r=await transport(a1,path+"/101101/1",undefined,env);
    }
    if(![200,201].includes(r.status)||r.data?.tipoAmbiente!==env)return waiting;
    const {root,xml:event}=parseFiscal(r.data.eventoXmlGZipB64);
    const info=root.getElementsByTagNameNS(ns,"infEvento")[0];
    const request=info.getElementsByTagNameNS(ns,"infPedReg")[0];
    const field=(name:string)=>request.getElementsByTagNameNS(ns,name)[0]?.textContent;
    if(root.namespaceURI!==ns||root.localName!=="evento"||info.getAttribute("Id")!=="EVT"+key+"101101001"||
      field("tpAmb")!==String(env)||field("chNFSe")!==key||!request.getElementsByTagNameNS(ns,"e101101").length)return waiting;
    return {status:"CANCELLED",message:"Cancelamento registrado pela SEFIN.",xml:event};
  }catch{return waiting}
}
