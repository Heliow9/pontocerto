import assert from "node:assert/strict";
import {test} from "node:test";
import {generateKeyPairSync,randomBytes} from "node:crypto";
import {gzipSync,gunzipSync} from "node:zlib";
import {writeFileSync} from "node:fs";
import forge from "node-forge";
import {SignedXml} from "xml-crypto";
import {DOMParser} from "@xmldom/xmldom";
import {seal,openA1,readA1} from "../src/services/nfse-a1.js";
import {buildCancellation,cancellationSchema,cancelNote,productionSchema,endpointFor,buildDps,encodeDps,chargeProduct,invoiceSchema,settingsSchema,submitDps} from "../src/services/nfse-national.js";

const config=settingsSchema.parse({cnpj:"11222333000181",city:"2609600",series:"00001",taxCode:"010101",nbs:"115021000"});
const row={amount:129.5,status:"PAID",payer_document:"11.444.777/0001-61",payer_name:"A & B <teste>",tenant_id:3};
const form=invoiceSchema.parse({amount:row.amount,name:row.payer_name,document:row.payer_document,address:{ibge:"2609600",zip:"53020350",street:"Rua & Exemplo",number:"15",district:"Bairro"},start:"2026-11-22",end:"2026-12-22",competence:"2026-12-21",description:"Exemplo & teste <A>",confirmed:true,version:1,product:"PONTO_CERTO"});
function fixture(){
  const {privateKey,publicKey}=generateKeyPairSync("rsa",{modulusLength:2048});
  const key=forge.pki.privateKeyFromPem(privateKey.export({format:"pem",type:"pkcs1"}).toString());
  const cert=forge.pki.createCertificate();
  cert.publicKey=forge.pki.publicKeyFromPem(publicKey.export({format:"pem",type:"spki"}).toString());
  cert.serialNumber="01";
  cert.validity.notBefore=new Date(Date.now()-86400000);
  cert.validity.notAfter=new Date(Date.now()+86400000);
  cert.setSubject([{name:"commonName",value:"A1 ficticio"}]);
  cert.setIssuer(cert.subject.attributes);
  const {create,Class,Type,toDer,oidToDer}=forge.asn1;
  const alt=create(Class.UNIVERSAL,Type.SEQUENCE,true,[create(Class.CONTEXT_SPECIFIC,0,true,[
    create(Class.UNIVERSAL,Type.OID,false,oidToDer("2.16.76.1.3.3").getBytes()),
    create(Class.CONTEXT_SPECIFIC,0,true,[create(Class.UNIVERSAL,Type.OCTETSTRING,false,config.cnpj)])
  ])]);
  cert.setExtensions([{name:"subjectAltName",value:toDer(alt).getBytes()}]);
  cert.sign(key,forge.md.sha256.create());
  return Buffer.from(toDer(forge.pkcs12.toPkcs12Asn1(key,[cert],"exemplo",{algorithm:"3des"})).getBytes(),"binary");
}
const pfx=fixture();
test("A1: senha, titular, arquivo, proteção em repouso e chave incorreta",()=>{
  process.env.NFSE_ENCRYPTION_KEY=randomBytes(32).toString("hex");
  assert.throws(()=>readA1(pfx,"outra",config.cnpj),/senha/);
  assert.throws(()=>readA1(pfx,"exemplo","11444777000161"),/CNPJ/);
  assert.throws(()=>readA1(Buffer.from("erro"),"exemplo",config.cnpj),/senha/);
  const stored=seal(pfx,"exemplo",config.cnpj);
  assert.ok(openA1(stored,config.cnpj).expires);
  assert.ok(!stored.includes("exemplo"));
  process.env.NFSE_ENCRYPTION_KEY=randomBytes(32).toString("hex");
  assert.throws(()=>openA1(stored,config.cnpj));
});
test("DPS de homologação assinada, por assinatura e tomador",()=>{
  const a1=readA1(pfx,"exemplo",config.cnpj);
  const now=new Date("2026-12-21T13:00:00Z");
  assert.equal(chargeProduct(row),"PONTO_CERTO");
  for(const product of ["PONTO_CERTO","MOVYO","PAYHUB"] as const){
    const charge={...row,subscription_code:product};
    const {id,xml}=buildDps(config,charge,{...form,product,description:"Mensalidade de utilização · Exemplo & teste <A>"},1,a1,now);
    const bytes=gunzipSync(Buffer.from(JSON.parse(encodeDps(xml)).dpsXmlGZipB64,"base64"));
    const transmitted=new TextDecoder("utf-8",{fatal:true}).decode(bytes);
    assert.ok(transmitted.startsWith('<?xml version="1.0" encoding="UTF-8"?><DPS '));
    assert.equal(transmitted,xml);
    const doc=new DOMParser().parseFromString(transmitted,"application/xml");
    assert.equal(doc.documentElement?.getAttribute("versao"),"1.02");
    assert.match(xml,/Mensalidade de utilização ·/);
    assert.equal(id.length,45);
    assert.ok(xml.includes("<xLgr>Rua &amp; Exemplo</xLgr>"));
    assert.match(xml,/<tpAmb>2<\/tpAmb>/);
    assert.match(xml,/<vServ>129.50<\/vServ>/);
    assert.match(xml,/Exemplo &amp; teste &lt;A&gt;/);
    assert.ok(!xml.includes("PRIVATE KEY"));
    const verifier=new SignedXml({publicCert:a1.cert});
    verifier.loadSignature(doc.getElementsByTagName("Signature")[0] as any);
    assert.ok(verifier.checkSignature(transmitted));
    if(process.env.NFSE_TEST_XML)writeFileSync(process.env.NFSE_TEST_XML,bytes);
  }
  assert.throws(()=>buildDps(config,{...row,status:"CANCELED"},form,1,a1,now));
  assert.throws(()=>buildDps(config,{...row,subscription_code:"MOVYO"},form,1,a1,now));
  assert.throws(()=>buildDps(config,row,{...form,competence:"2026-12-22"},1,a1,now));
  assert.equal(settingsSchema.safeParse({...config,series:"70000"}).success,false);
});
test("Consulta usa a mesma DPS e exige retorno correspondente em teste",async()=>{
  const a1=readA1(pfx,"exemplo",config.cnpj);
  const id="DPS"+"2".repeat(42),chaveAcesso="3".repeat(50);
  const result=(amb:string,chaveAcesso="3".repeat(50))=>({status:201,data:{tipoAmbiente:2,chaveAcesso,nfseXmlGZipB64:gzipSync(
    '<NFSe xmlns="http://www.sped.fazenda.gov.br/nfse"><infNFSe Id="NFS'+chaveAcesso+'"><cStat>107</cStat><nNFSe>34</nNFSe><DPS><infDPS Id="'+id+'"><tpAmb>'+amb+'</tpAmb></infDPS></DPS></infNFSe></NFSe>'
  ).toString("base64")}});
  assert.equal((await submitDps(a1,id,"<tpAmb>2</tpAmb>",async()=>result("1"))).status,"UNKNOWN");
  assert.equal((await submitDps(a1,id,"<tpAmb>2</tpAmb>",async()=>{throw Error()})).status,"UNKNOWN");
  assert.equal((await submitDps(a1,id,"<tpAmb>2</tpAmb>",async()=>({status:400,data:{tipoAmbiente:2,erros:[{codigo:"E0010",descricao:"Série inválida"}]}}))).status,"REJECTED");
  for(const key of [chaveAcesso,"3".repeat(45)+"V2G73","3".repeat(9)+"A"+"3".repeat(40)]){
    const paths:string[]=[];
    const note=await submitDps(a1,id,undefined,async(_,path,body)=>{
      paths.push(path);
      assert.equal(body,undefined);
      if(paths.length===1)return {status:200,data:{tipoAmbiente:2,idDps:id.slice(3),chaveAcesso:key}};
      return result("2",key);
    });
    assert.equal(note.status,"ISSUED");
    assert.deepEqual(paths,["/dps/"+id.slice(3),"/nfse/"+key]);
  }
  const paths:string[]=[];
  const duplicate=await submitDps(a1,id,"<tpAmb>2</tpAmb>",async(_,path)=>{
    paths.push(path);
    if(paths.length===1)return {status:400,data:{tipoAmbiente:2,erros:[{codigo:"E0014"}]}};
    if(paths.length===2)return {status:200,data:{tipoAmbiente:2,chaveAcesso}};
    return result("2");
  });
  assert.equal(duplicate.status,"ISSUED");
  assert.deepEqual(paths,["/nfse","/dps/"+id.slice(3),"/nfse/"+chaveAcesso]);
  for(const key of ["4".repeat(50),"3".repeat(45)+"/1234"]){
    let calls=0;
    const note=await submitDps(a1,id,undefined,async()=>{
      calls++;
      return calls===1?{status:200,data:{tipoAmbiente:2,chaveAcesso:key}}:result("2");
    });
    assert.equal(note.status,"UNKNOWN");
    assert.equal(calls,key.includes("/")?1:2);
  }
});

test("Produção exige autorização explícita para uma cobrança e mantém o perfil MEI",()=>{
  const approval={environment:"PRODUCTION",chargeId:26,confirmFiscalIssue:true,portalReview:{revision:2},invoice:form};
  assert.ok(productionSchema.safeParse(approval).success);
  assert.equal(productionSchema.safeParse({...approval,portalReview:undefined}).success,false);
  for(const input of [form,{...approval,confirmFiscalIssue:false},{...approval,environment:"TEST"},
    {...approval,invoice:{...form,confirmed:false}},{...approval,chargeId:0}]){
    assert.equal(productionSchema.safeParse(input).success,false);
  }
  assert.equal(endpointFor(1),"https://sefin.nfse.gov.br/v2");
  assert.match(endpointFor(2),/restrita/);
  const a1=readA1(pfx,"exemplo",config.cnpj);
  const {xml}=buildDps(config,row,form,1,a1,new Date("2026-12-22T15:00:00Z"),1);
  assert.ok(xml.includes("<tpAmb>1</tpAmb>"));
  assert.ok(xml.includes("<opSimpNac>2</opSimpNac>"));
  assert.ok(xml.includes("<nDPS>1</nDPS>"));
});

test("Produção bloqueia DPS de teste, consulta sem reemitir e valida ambiente do XML",async()=>{
  const a1=readA1(pfx,"exemplo",config.cnpj);
  const {id,xml}=buildDps(config,row,form,1,a1,new Date("2026-12-22T15:00:00Z"),1);
  const chaveAcesso="3".repeat(45)+"A1Z23";
  let calls=0;
  const fake=async(_:typeof a1,path:string,body?:string,env?:number)=>{
    calls++;
    assert.equal(env,1);
    if(path==="/nfse"){assert.equal(body,xml);return {status:201,data:{tipoAmbiente:1,chaveAcesso,nfseXmlGZipB64:pack("1")}}}
    assert.equal(body,undefined);
    if(path==="/dps/"+id.slice(3))return {status:200,data:{tipoAmbiente:1,chaveAcesso}};
    assert.equal(path,"/nfse/"+chaveAcesso);
    return {status:200,data:{tipoAmbiente:1,chaveAcesso,nfseXmlGZipB64:pack("1")}};
  };
  function pack(amb:string){
    return gzipSync('<NFSe xmlns="http://www.sped.fazenda.gov.br/nfse"><infNFSe Id="NFS'+chaveAcesso+'"><cStat>107</cStat><nNFSe>34</nNFSe><DPS><infDPS Id="'+id+'"><tpAmb>'+amb+'</tpAmb></infDPS></DPS></infNFSe></NFSe>').toString("base64");
  }
  await assert.rejects(submitDps(a1,id,"<tpAmb>2</tpAmb>",fake,1));
  assert.equal(calls,0);
  assert.equal((await submitDps(a1,id,xml,fake,1)).status,"ISSUED");
  assert.equal((await submitDps(a1,id,undefined,fake,1)).status,"ISSUED");
  assert.equal(calls,3);
  assert.equal((await submitDps(a1,id,xml,async()=>({status:201,data:{tipoAmbiente:1,chaveAcesso,nfseXmlGZipB64:pack("2")}}),1)).status,"UNKNOWN");
});

test("Cancelamento 101101: assinatura, motivo, ambiente, confirmação e consulta sem novo envio",async()=>{
  const a1=readA1(pfx,"exemplo",config.cnpj);
  const key="3".repeat(9)+config.cnpj+"3".repeat(27);
  const input=cancellationSchema.parse({invoiceId:3,accessKey:key,environment:"PRODUCTION",confirmCancellation:true,
    reason:"2",details:"Serviço não prestado & contrato encerrado."});
  for(const change of [{reason:"8"},{details:"curto"},{confirmCancellation:false},{invoiceId:0}])
    assert.equal(cancellationSchema.safeParse({...input,...change}).success,false);
  assert.throws(()=>buildCancellation(config.cnpj,input,a1,2));
  const xml=buildCancellation(config.cnpj,input,a1,1);
  if(process.env.NFSE_EVENT_XML)writeFileSync(process.env.NFSE_EVENT_XML,xml);
  const doc=new DOMParser().parseFromString(xml,"application/xml");
  const verifier=new SignedXml({publicCert:a1.cert});
  verifier.loadSignature(doc.getElementsByTagName("Signature")[0]);
  assert.ok(verifier.checkSignature(xml));
  const event=(access:string,amb=1)=>gzipSync('<evento xmlns="http://www.sped.fazenda.gov.br/nfse"><infEvento Id="EVT'+access+'101101001"><pedRegEvento><infPedReg><tpAmb>'+amb+'</tpAmb><chNFSe>'+access+'</chNFSe><e101101/></infPedReg></pedRegEvento></infEvento></evento>').toString("base64");
  const response=(access:string,amb=1)=>({status:200,data:{tipoAmbiente:1,eventoXmlGZipB64:event(access,amb)}});
  const routes:string[]=[];
  const fake=async(_:typeof a1,path:string,body?:string,env?:number)=>{
    routes.push(path);assert.equal(env,1);
    if(body){assert.equal(body,xml);throw Error("timeout")}
    return response(key);
  };
  assert.equal((await cancelNote(a1,key,1,xml,fake)).status,"PENDING");
  assert.equal((await cancelNote(a1,key,1,undefined,fake)).status,"CANCELLED");
  assert.deepEqual(routes,["/nfse/"+key+"/eventos","/nfse/"+key+"/eventos/101101/1"]);
  assert.equal((await cancelNote(a1,key,1,xml,async()=>response(key,2))).status,"PENDING");
  assert.equal((await cancelNote(a1,key,1,xml,async()=>response("0".repeat(50)))).status,"PENDING");
  assert.equal((await cancelNote(a1,key,1,xml,async()=>({status:400,data:{erro:{Codigo:"E100",Descricao:"Pedido recusado"}}}))).status,"DENIED");
});


import {portalMatch,requireReview,readBatch,noteFromXml} from "../src/services/nfse-portal.js";

test("Portal: coincidências sugerem, sem criar vínculo ou aceitar notas indisponíveis",()=>{
  const c={...row,competence:"2026-11"};
  const note={document:row.payer_document.replace(/\D/g,""),amount:String(c.amount),competence:"2026-11-27"};
  const m=portalMatch(note,c);
  assert.equal(m.canLink,true);
  assert.equal(m.sameMonth,true);
  assert.equal(m.possible,true);
  assert.equal(portalMatch({...note,competence:"2026-10-21"},c).sameMonth,false);
  for(const delta of [{cancelled:1},{internal:1},{linked:2},{amount:c.amount+0.01},{document:""},{document:"12345678900"}])
    assert.equal(portalMatch({...note,...delta},c).canLink,false);
  assert.equal(portalMatch({...note,document:""},c).possible,true);
  assert.equal(portalMatch({...note,amount:c.amount+1},c).possible,true);
});

test("Portal: histórico desatualizado, falha nacional ou duplicidade exigem uma nova revisão",()=>{
  const state={revision:5,matches:0,warning:""};
  const ok={revision:5};
  assert.throws(()=>requireReview(state));
  assert.throws(()=>requireReview(state,{revision:4}));
  assert.doesNotThrow(()=>requireReview(state,ok));
  for(const warning of [{warning:"ADN indisponível"},{matches:2}]){
    assert.throws(()=>requireReview({...state,...warning},ok));
    assert.throws(()=>requireReview({...state,...warning},{...ok,reason:"curto"}));
    assert.doesNotThrow(()=>requireReview({...state,...warning},{...ok,reason:"Período de serviço conferido no portal."}));
  }
});

test("ADN: uma rejeição ou resposta incompleta nunca indica histórico vazio",()=>{
  const data={TipoAmbiente:"PRODUCAO",StatusProcessamento:"NENHUM_DOCUMENTO_LOCALIZADO",LoteDFe:[],Erros:[{Codigo:"E2220"}]};
  assert.deepEqual(readBatch(404,data),[]);
  assert.throws(()=>readBatch(400,{...data,StatusProcessamento:"REJEICAO"}));
  assert.throws(()=>readBatch(200,{...data,TipoAmbiente:"HOMOLOGACAO"}));
  assert.throws(()=>readBatch(200,{...data,StatusProcessamento:"DOCUMENTOS_LOCALIZADOS"}));
  assert.throws(()=>readBatch(404,{...data,Erros:[{Codigo:"E0999"}]}));
  const items=[{NSU:7,TipoDocumento:"NFSE"}];
  assert.deepEqual(readBatch(200,{...data,Erros:[],LoteDFe:items,StatusProcessamento:"DOCUMENTOS_LOCALIZADOS"}),items);
});

test("Portal: XML nacional de produção do emitente, dados de serviço e chave",()=>{
  const key="1".repeat(9)+config.cnpj+"0".repeat(27);
  const xml='<NFSe xmlns="http://www.sped.fazenda.gov.br/nfse"><infNFSe Id="NFS'+key+'">'+
    '<nNFSe>23</nNFSe><cStat>107</cStat><dhProc>2026-12-23T09:55:00-03:00</dhProc><emit><CNPJ>'+config.cnpj+'</CNPJ></emit>'+
    '<DPS><infDPS><tpAmb>1</tpAmb><dCompet>2026-12-20</dCompet><toma><CPF>12345678909</CPF><xNome>Exemplo</xNome></toma>'+
    '<xDescServ>Serviço &amp; teste</xDescServ><vServ>129.50</vServ></infDPS></DPS></infNFSe></NFSe>';
  const n=noteFromXml(xml,config.cnpj);
  assert.equal(n.number,"23");
  assert.equal(n.document,"12345678909");
  assert.equal(n.description,"Serviço & teste");
  assert.throws(()=>noteFromXml(xml.replace("<tpAmb>1","<tpAmb>2"),config.cnpj));
  assert.throws(()=>noteFromXml(xml,"1".repeat(14)));
  assert.throws(()=>noteFromXml("<!DOCTYPE NFSe>"+xml,config.cnpj));
});

test("Serviço avulso para cliente cadastrado ou externo, com códigos exclusivos da nota",()=>{
  const a1=readA1(pfx,"exemplo",config.cnpj);
  const now=new Date("2026-12-21T13:00:00Z");
  const charge={...row,type:"AD_HOC",status:"OPEN"};
  const service={taxCode:"010201",nbs:"115022000"};
  const data=invoiceSchema.parse({...form,product:"SERVICE",service,description:"Instalação & treinamento"});
  for(const tenant_id of [3,null]){
    assert.equal(chargeProduct({...charge,tenant_id}),null);
    const {xml}=buildDps(config,{...charge,tenant_id},data,1,a1,now);
    assert.ok(xml.includes("<cTribNac>010201</cTribNac><cNBS>115022000</cNBS><xDescServ>Instalação &amp; treinamento</xDescServ>"));
  }
  assert.equal(config.taxCode,"010101");
  assert.equal(invoiceSchema.safeParse({...form,service}).success,false);
  assert.equal(invoiceSchema.safeParse({...data,service:undefined}).success,false);
  assert.equal(invoiceSchema.safeParse({...data,service:{...service,nbs:"1"}}).success,false);
  assert.throws(()=>buildDps(config,{...row,type:"MONTHLY"},data,1,a1,now),/Produto/);
  assert.throws(()=>buildDps(config,{...charge,product_subscription_id:1,subscription_code:"MOVYO"},data,1,a1,now),/Produto/);
  assert.throws(()=>buildDps(config,{...charge,status:"CANCELED"},data,1,a1,now),/cobrança/);
});
