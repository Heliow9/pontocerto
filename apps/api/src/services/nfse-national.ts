import { request } from "node:https";
import { gzipSync, gunzipSync } from "node:zlib";
import { SignedXml } from "xml-crypto";
import { DOMParser } from "@xmldom/xmldom";
import { z } from "zod";
import { isValidBrazilDocument, isValidCnpj, brazilDocumentDigits } from "../utils/brazil-document.js";
import { problem, type A1 } from "./nfse-a1.js";

// Endpoint fixo do ambiente de homologação, sem redirecionamentos.
const endpoint="https://sefin.producaorestrita.nfse.gov.br/API/SefinNacional";
const ns="http://www.sped.fazenda.gov.br/nfse";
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
export const invoiceSchema=z.object({
  product:z.enum(["MOVYO","PONTO_CERTO","PAYHUB"]), description:z.string().trim().min(1).max(2000),
  amount:z.number().positive(),document:z.string(),name:z.string(),address:addressSchema.optional(), competence:day, start:day, end:day, confirmed:z.literal(true), version:z.number().int().positive()
}).strict().refine(x=>x.start<=x.end);
export type Settings=z.infer<typeof settingsSchema>;
export type Invoice=z.infer<typeof invoiceSchema>;
export function chargeProduct(c:any){
  return c.subscription_code||c.product_code||(c.tenant_id&&!c.product_subscription_id?"PONTO_CERTO":null);
}
function escapeXml(s:string){
  if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(s))throw problem("Remova caracteres de controle da descrição ou do nome.");
  return s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
}
export function buildDps(settings:Settings,c:any,input:Invoice,number:number,a1:A1,now=new Date()){
  const {city,cnpj,series,taxCode,nbs}=settings;
  const issued=new Date(now.valueOf()-3*3600000).toISOString().slice(0,19)+"-03:00";
  if(input.competence>issued.slice(0,10))throw problem("A competência não pode ser futura.");
  if(!Number.isSafeInteger(number)||number<1||number>999999999999999)throw problem("Número de DPS inválido.");
  if(!["OPEN","OVERDUE","PAID"].includes(c.status)||c.replaced_by_charge_id||!(c.amount>0))throw problem("Escolha uma cobrança em aberto, vencida ou paga, com valor positivo.");
  if((c.product_subscription_id&&!chargeProduct(c))||(chargeProduct(c)&&input.product!==chargeProduct(c)))throw problem("Produto diferente da assinatura. Atualize a cobrança.");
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
    '<tpAmb>2</tpAmb><dhEmi>'+issued+'</dhEmi><verAplic>PontoCerto_1</verAplic>',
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
  const canonicalizationAlgorithm="http://www.w3.org/TR/2001/REC-xml-c14n-20010315";
  const signature=new SignedXml({privateKey:a1.privateKey,publicCert:a1.cert,idAttribute:"Id",
    canonicalizationAlgorithm,signatureAlgorithm:"http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"});
  signature.addReference({xpath:"//*[local-name()='infDPS']",transforms:[
    "http://www.w3.org/2000/09/xmldsig#enveloped-signature",canonicalizationAlgorithm
  ],digestAlgorithm:"http://www.w3.org/2001/04/xmlenc#sha256"});
  signature.computeSignature(xml);
  // A declaração fica fora de infDPS, o elemento assinado. A SEFIN exige a codificação explícita.
  return {id,xml:'<?xml version="1.0" encoding="UTF-8"?>'+signature.getSignedXml()};
}
export type Outcome={status:"ISSUED"|"UNKNOWN"|"REJECTED";message:string;accessKey?:string;number?:string;xml?:string};
const pending:Outcome={status:"UNKNOWN",message:"Sem confirmação. Consulte a mesma declaração novamente."};
// TSChaveNFSe v1.02 admite letras no documento do emitente e no código aleatório.
const keyPattern=/^[0-9]{9}[0-9A-Z]{14}[0-9]{22}[0-9A-Z]{4}[0-9]$/;
function unpack(encoded:string){
  const xml=gunzipSync(Buffer.from(encoded,"base64"),{maxOutputLength:2_000_000}).toString("utf8");
  if(/<!DOCTYPE/i.test(xml))throw Error();
  const root=new DOMParser().parseFromString(xml,"application/xml").documentElement!;
  const info=root.getElementsByTagNameNS(ns,"infNFSe")[0];
  const dps=info.getElementsByTagNameNS(ns,"infDPS")[0];
  const field=(name:string)=>info.getElementsByTagNameNS(ns,name)[0]?.textContent;
  const accessKey=String(info.getAttribute("Id")).replace(/^NFS/,"");
  if(!["100","107"].includes(field("cStat")||"")||root.namespaceURI!==ns||root.localName!=="NFSe"||field("tpAmb")!=="2"||!keyPattern.test(accessKey)||!field("nNFSe"))throw Error();
  return {id:dps.getAttribute("Id"),number:field("nNFSe")!,xml,accessKey};
}
export function encodeDps(xml:string){
  return JSON.stringify({dpsXmlGZipB64:gzipSync(Buffer.from(xml,"utf8")).toString("base64")});
}
function call(a1:A1,path:string,xml?:string){
  const body=xml?encodeDps(xml):undefined;
  return new Promise<{status:number;data:any}>((resolve,reject)=>{
    const req=request(endpoint+path,{...a1.tls,agent:false,method:body?"POST":"GET",minVersion:"TLSv1.2",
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

export async function submitDps(a1:A1,id:string,xml?:string,transport=call):Promise<Outcome>{
  if(!/^DPS\d{42}$/.test(id))throw problem("Identificador da DPS inválido.");
  try{
    const numberId=id.slice(3);
    const queryPath="/dps/"+numberId;
    let response=await transport(a1,xml?"/nfse":queryPath,xml);
    if(xml&&response.status===400&&response.data.tipoAmbiente===2&&response.data.erros?.length){
      const messages=response.data.erros.map((e:any)=>[e.codigo??e.Codigo,e.descricao??e.Descricao,e.complemento??e.Complemento].filter(Boolean).join(" ")).join(" · ");
      if(messages&&!/E0014|duplic|(?:DPS|declaração).{0,100}já (?:foi |existe|informad|utilizad)/i.test(messages)){
        return {status:"REJECTED",message:messages.slice(0,950)||"Declaração rejeitada pela SEFIN."};
      }
      response=await transport(a1,queryPath);
    }
    if(response.data?.idDps&&![id,numberId].includes(response.data.idDps))return pending;
    const key=response.data?.chaveAcesso;
    if(response.status===200&&!response.data?.nfseXmlGZipB64){
      if(response.data?.tipoAmbiente!==2||typeof key!=="string"||!keyPattern.test(key))return pending;
      response=await transport(a1,"/nfse/"+key);
    }
    if([401,403].includes(response.status))return {...pending,message:"Verifique a habilitação do A1 e do emitente na SEFIN. Consulte a DPS novamente."};
    if(![200,201].includes(response.status)){
      if(!xml&&response.status===404)return {...pending,message:"A SEFIN ainda não encontrou esta DPS. Consulte novamente em alguns minutos."};
      return pending;
    }
    const note=unpack(response.data.nfseXmlGZipB64);
    if(response.data.tipoAmbiente!==2||note.id!==id||note.accessKey!==key||note.accessKey!==response.data.chaveAcesso)return pending;
    return {status:"ISSUED",message:"NFS-e autorizada em homologação.",accessKey:note.accessKey,number:note.number,xml:note.xml};
  }catch(e:any){
    if(/CERT|SSL|TLS|UNABLE_TO_VERIFY/i.test(e?.code||""))return {...pending,message:"Falha na conexão segura com a SEFIN. Confira a cadeia e a validade do A1 e consulte a DPS novamente."};
    return pending;
  }
}
