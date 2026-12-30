import forge from "node-forge";
import { createCipheriv, createDecipheriv, randomBytes, X509Certificate, createPrivateKey } from "node:crypto";
import { createSecureContext } from "node:tls";

export function problem(message:string,status=400){
  return Object.assign(new Error(message),{status});
}
export const ready=()=>/^[a-f0-9]{64}$/i.test(process.env.NFSE_ENCRYPTION_KEY||"");
function key(){
  if(!ready())throw problem("Configure a chave da NFS-e no servidor.",503);
  return Buffer.from(process.env.NFSE_ENCRYPTION_KEY!,"hex");
}
export function seal(pfx:Buffer,password:string,cnpj:string){
  const iv=randomBytes(12);
  const cipher=createCipheriv("aes-256-gcm",key(),iv);
  cipher.setAAD(Buffer.from("nfse-test:"+cnpj));
  const data=Buffer.concat([cipher.update(JSON.stringify({pfx:pfx.toString("base64"),password})),cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),data]).toString("base64");
}
export function openA1(value:string,cnpj:string){
  const keyBytes=key();
  try{
    const b=Buffer.from(value,"base64");
    const cipher=createDecipheriv("aes-256-gcm",keyBytes,b.subarray(0,12));
    cipher.setAAD(Buffer.from("nfse-test:"+cnpj));
    cipher.setAuthTag(b.subarray(12,28));
    const raw=JSON.parse(Buffer.concat([cipher.update(b.subarray(28)),cipher.final()]).toString());
    const pfx=Buffer.from(raw.pfx,"base64");
    try{return readA1(pfx,raw.password,cnpj)}finally{pfx.fill(0)}
  } catch(e:any){
    if(e instanceof Error&&"status" in e&&e.status===400)throw e;
    throw problem("Verifique a chave da NFS-e ou cadastre novamente o A1.",409);
  }
}

// ICP-Brasil: o e-CNPJ está no otherName do subjectAltName.
function holder(cert:forge.pki.Certificate){
  const alt=cert.getExtension("subjectAltName") as {value?:string}|undefined;
  if(!alt?.value)return;
  const entries=forge.asn1.fromDer(alt.value).value;
  if(typeof entries==="string")return;
  for(const entry of entries){
    if(entry.tagClass!==forge.asn1.Class.CONTEXT_SPECIFIC||entry.type!==0||!Array.isArray(entry.value))continue;
    const [oid,wrapper]=entry.value;
    if(oid?.type!==forge.asn1.Type.OID||typeof oid.value!=="string"||forge.asn1.derToOid(oid.value)!=="2.16.76.1.3.3")continue;
    if(Array.isArray(wrapper?.value))return wrapper.value[0]?.value;
  }
}

export function readA1(pfx:Buffer,password:string,cnpj:string) {
  try {
    const file=forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(pfx.toString("binary")),false,password);
    const bags=file.safeContents.flatMap(group=>group.safeBags);
    const keys=bags.flatMap(b=>b.key?[b.key]:[]);
    const certs=bags.flatMap(b=>b.cert?[b.cert]:[]);
    if(keys.length!==1)throw problem("Selecione um A1 com uma única chave privada.");
    const pem=forge.pki.privateKeyToPem(keys[0]);
    const privateKey=createPrivateKey(pem);
    const leaf=certs.find(cert=>new X509Certificate(forge.pki.certificateToPem(cert)).checkPrivateKey(privateKey));
    if(!leaf)throw problem("A chave do A1 não corresponde ao certificado.");
    const cert=forge.pki.certificateToPem(leaf);
    const x509=new X509Certificate(cert);
    if(x509.ca||holder(leaf)!==cnpj)throw problem("O e-CNPJ do arquivo A1 deve ser o mesmo do emitente.");
    if(Date.parse(x509.validFrom)>Date.now()||Date.parse(x509.validTo)<=Date.now())throw problem("O A1 está vencido ou ainda não entrou em vigor.");
    const chain=certs.filter(c=>c!==leaf&&c.subject.hash!==c.issuer.hash).map(c=>forge.pki.certificateToPem(c));
    const tls={cert:[cert,...chain].join("\n"),key:pem};
    createSecureContext(tls);
    return {tls,cert,privateKey,expires:new Date(x509.validTo).toISOString().slice(0,10)};
  }catch(e:any){
    if(e instanceof Error&&"status" in e&&e.status===400)throw e;
    throw problem("Confira o arquivo A1 (.pfx ou .p12) e a senha do certificado.");
  }
}
export type A1=ReturnType<typeof readA1>;
