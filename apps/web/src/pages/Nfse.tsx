import { useEffect, useState, type FormEvent } from "react";
import { api } from "../api";
import { apiMessage } from "../utils";
import { Modal } from "../components/Modal";
import { download, money } from "./CommercialUi";
import "./nfse.css";

const base = "/saas/finance/nfse";
const products: Record<string,string> = {PONTO_CERTO:"Ponto Certo", MOVYO:"MV Sistemas", PAYHUB:"PayHub"};
type Settings = {cnpj:string; city:string; version?:number; series:string; taxCode:string; nbs:string; expires?:string; ready?:boolean};
type Result = {status:"ISSUED"|"REJECTED"|"UNKNOWN"|"SENDING"; message:string; accessKey?:string; number?:string; id:number};
type Charge = {id:number; payer_name:string; payer_document:string; tenant_id?:number; product_subscription_id?:number; amount:number; product_code?:string; subscription_code?:string; competence?:string; due_date?:string; description:string; type:string; status:string; nfse_status?:string};
const defaults: Settings = {cnpj:"",city:"2609600",series:"00001",taxCode:"010101",nbs:"115021000"};
const format = (date:string)=>date.split("-").reverse().join("/");
const today = ()=>new Date().toLocaleDateString("sv-SE",{timeZone:"America/Sao_Paulo"});
const preview = import.meta.env.DEV && location.pathname === "/nfse-preview.html";
function period(c:Charge) {
  const month = c.competence?.slice(0,7) || c.due_date?.slice(0,7) || today().slice(0,7);
  const [year,m] = month.split("-").map(Number);
  return {start:month+"-01",end:month+"-"+new Date(year,m,0).getDate()};
}
function notice(){
  return <div className="nf-alert"><strong>{preview?"Prévia local · Dados fictícios":"Homologação · Sem valor fiscal"}</strong>
    <span>{preview?"Use apenas dados simulados. O envio de arquivos está bloqueado.":"A emissão usa exclusivamente o ambiente de testes da NFS-e Nacional."}</span></div>;
}

export function Certificate({onClose}:{onClose:()=>void}) {
  const [form,setForm]=useState(defaults);
  const [error,setError]=useState("");
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [saved,setSaved]=useState(false);
  const [filename,setFilename]=useState("");
  useEffect(()=>{api.get(base+"/settings").then(r=>setForm({...defaults,...r.data})).catch(e=>setError(apiMessage(e))).finally(()=>setLoading(false))},[]);
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(preview||busy)return;
    const node=e.currentTarget;
    const data=new FormData(node);
    setBusy(true);setError("");setSaved(false);
    try {
      if(!window.isSecureContext || (location.protocol!=="https:"&&!["localhost","127.0.0.1","[::1]"].includes(location.hostname)))throw Error("Acesse o painel por HTTPS para enviar o certificado.");
      const file=data.get("certificate");
      if(file instanceof File){
        if(file.size>256*1024)throw Error("O certificado A1 deve ter até 256 KB.");
        if(!file.name)data.delete("certificate");
      }
      data.set("version",String(form.version||0));
      const r=await api.put(base+"/settings",data,{timeout:45000});
      setForm(r.data);node.reset();setFilename("");setSaved(true);
    } catch(e){setError(apiMessage(e))}finally{setBusy(false);const password=node.elements.namedItem("password") as HTMLInputElement|null;if(password)password.value=""}
  }
  return <Modal title="Certificado A1 e emissão de NFS-e" onClose={onClose} wide>
    <form className="fiscal-form" onSubmit={submit} aria-busy={busy}>
      {notice()}
      {loading?<p>Consultando certificado…</p>:<>
        <section><h3>Certificado do emitente</h3>
          <p>Um único e-CNPJ A1 para Ponto Certo, MV Sistemas e PayHub.</p>
          {form.expires&&<p role="status"><b>{form.expires>=today()?"Cadastrado":"Vencido"}</b> · CNPJ {form.cnpj} · Validade até {format(form.expires)}</p>}
          <div className="nf-grid">
            <label className="nf-file">{form.expires?"Substituir certificado":"Arquivo A1"}<span>{preview?"Exemplo de cadastro":filename||"Selecionar arquivo"} <small>.pfx ou .p12 · até 256 KB</small></span>
              <input type="file" name="certificate" disabled={preview||!form.ready||busy||loading||!window.isSecureContext} accept=".pfx,.p12" required={!form.expires} onChange={e=>setFilename(e.target.files?.[0]?.name||"")}/>
            </label>
            <label>Senha do A1<input name="password" type="password" autoComplete="new-password" disabled={preview||!form.ready||busy||!filename||!window.isSecureContext} required={!!filename} placeholder={form.expires&&!filename?"Senha já cadastrada":"Senha do arquivo A1"}/></label>
          </div>
          <p>O servidor valida o arquivo e guarda o A1 e a senha criptografados. Só o administrador SaaS pode substituir ou remover o certificado.</p>
        </section>
        <section><h3>Dados fiscais compartilhados</h3><p>Perfil MEI · ISS sem retenção · Serviço prestado no município do emitente.</p>
          <div className="nf-grid">
            {([["cnpj","CNPJ do emitente",14],["city","Município do emitente (IBGE)",7],["series","Série da DPS (00001 a 49999)",5],["taxCode","Tributação nacional",6],["nbs","Código NBS",9]] as const).map(([k,label,n])=>
              <label key={k}>{label}<input name={k} inputMode="numeric" maxLength={n} required pattern={"[0-9]{"+n+"}"} value={form[k]} onChange={e=>setForm({...form,[k]:e.target.value.replace(/\D/g,"")})}/></label>)}
          </div>
          <p>Confira os códigos com a contabilidade. 010101 corresponde a análise e desenvolvimento de sistemas. A série é exclusiva da integração.</p>
        </section>
        {!form.ready&&<p role="alert">O servidor ainda precisa da chave de criptografia fiscal para liberar o cadastro.</p>}
        {saved&&<p role="status">Configuração salva. Abra uma cobrança para emitir em teste.</p>}
      </>}
      {error&&<p role="alert">{error}</p>}
      <div className="form-actions">
        {form.expires&&<button type="button" className="danger" disabled={busy||preview} onClick={async()=>{
          if(!confirm("Remover o A1 e a senha dos três produtos? As notas de teste serão mantidas."))return;
          setBusy(true);try{await api.delete(base+"/settings",{params:{version:form.version}});onClose()}catch(e){setError(apiMessage(e))}finally{setBusy(false)}
        }}>Remover A1</button>}
        <button type="button" className="ghost" disabled={busy} onClick={onClose}>Fechar</button>
        <button className="primary" disabled={!form.ready||busy||loading||preview||!window.isSecureContext}>{busy?"Validando…":"Salvar configuração"}</button>
      </div>
    </form>
  </Modal>
}

export function Invoice({charge:c,onClose,onSetup}:{charge:Charge;onClose:()=>void;onSetup:()=>void}) {
  const url=base+"/charges/"+c.id;
  const [settings,setSettings]=useState<Settings>();
  const [result,setResult]=useState<Result>();
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const [loading,setLoading]=useState(true);
  const [dates,setDates]=useState({...period(c),competence:today()});
  const [product,setProduct]=useState(c.subscription_code||c.product_code||"");
  const [address,setAddress]=useState({zip:"",ibge:"",street:"",number:"",district:""});
  const company=c.payer_document?.replace(/\D/g,"").length===14;
  const [custom,setCustom]=useState<string|null>(null);
  const [confirmed,setConfirmed]=useState(false);
  const label=products[product]||"produto selecionado";
  useEffect(()=>setConfirmed(false),[dates,address,product,custom]);
  const description=custom ?? (c.type==="MONTHLY"?"Mensalidade de utilização do sistema "+label:(c.description||"Prestação de serviço")+" · "+label)+
    " referente ao período de "+format(dates.start)+" a "+format(dates.end)+".";
  function load(){
    setError("");setLoading(true);setConfirmed(false);setSettings(undefined);
    api.get(url,{timeout:18000}).then(({data})=>{setSettings(data.settings);if(data.address)setAddress(data.address);setResult(data.result);setProduct(data.product||"")})
      .catch(e=>setError(apiMessage(e))).finally(()=>setLoading(false))
  }
  useEffect(load,[url]);
  async function send(e:FormEvent){
    e.preventDefault();if(busy||preview)return;setBusy(true);setError("");
    try{
      const r=result&&result.status!=="REJECTED"?await api.post(url+"/consult",{}):
        await api.post(url,{...dates,amount:Number(c.amount),name:c.payer_name,document:c.payer_document,address:company?address:undefined,description,product,version:settings?.version,confirmed},{timeout:45000});
      setResult(r.data);setConfirmed(false)
    } catch(e){
      setError(apiMessage(e));setConfirmed(false);
      // Reabrir a situação evita um segundo envio quando a resposta da API se perde.
      if(!result?.status||result.status==="REJECTED"){
        try{const r=await api.get(url);setResult(r.data.result)}catch{}
      }
    }finally{setBusy(false)}
  }
  const check=result&&["UNKNOWN","SENDING"].includes(result.status);
  return <Modal title={"NFS-e de teste · Cobrança #"+c.id} onClose={onClose} wide protectChanges={false}>
    <form className="fiscal-form" onSubmit={send} aria-busy={busy}>
      {notice()}
      <div className="nf-summary"><div><small>Tomador do serviço</small><strong>{c.payer_name}</strong><span>{c.payer_document}</span></div>
        <div><small>Valor do serviço</small><strong>{money(c.amount)}</strong></div></div>
      {loading?<p>Consultando emissão…</p>:result?.status==="ISSUED"?<section><h3>NFS-e nº {result.number} autorizada em teste</h3><p>Chave de acesso · {result.accessKey}</p>
        <button type="button" className="ghost" onClick={()=>download(url+"/xml","nfse-teste-"+c.id+".xml").catch(()=>setError("Falha ao baixar XML."))}>Baixar XML de teste</button></section>:
        check?<p role="status">{result.message||"Aguardando confirmação da SEFIN. Consulte a mesma declaração antes de tentar novamente."}</p>:
        settings&&(!settings.ready||!settings.expires||settings.expires<today())?<section><h3>Cadastre um A1 válido para emitir</h3><button type="button" className="primary" onClick={onSetup}>Configurar certificado A1</button></section>:
        settings&&<>
          {result?.message&&<p role="alert">{result.message}</p>}
          <div className="nf-grid">
            <label>Produto<select value={product} required disabled={!!(c.subscription_code||c.product_code||(c.tenant_id&&!c.product_subscription_id))} onChange={e=>{setProduct(e.target.value);setCustom(null)}}><option value="">Selecione</option>{Object.entries(products).map(([key,name])=><option key={key} value={key}>{name}</option>)}</select></label>
            <label>Competência<input type="date" required max={today()} value={dates.competence} onChange={e=>setDates({...dates,competence:e.target.value})}/></label>
            <label>Início da vigência<input type="date" required value={dates.start} onChange={e=>{setCustom(null);setDates({...dates,start:e.target.value})}}/></label>
            <label>Fim da vigência<input type="date" required min={dates.start} value={dates.end} onChange={e=>{setCustom(null);setDates({...dates,end:e.target.value})}}/></label>
          </div>
          {company&&<section><h3>Endereço do tomador</h3>
            <p>Confira o endereço da cobrança e o código IBGE do município do cliente.</p>
            <div className="nf-grid">
              {([["zip","CEP",8],["ibge","Município (IBGE)",7],["street","Logradouro",255],["number","Número",60],["district","Bairro",60]] as const).map(([k,name,size])=>{
                const numeric=k==="zip"||k==="ibge";
                return <label key={k}>{name}<input required maxLength={size} inputMode={numeric?"numeric":"text"} pattern={numeric?"[0-9]{"+size+"}":undefined}
                  value={address[k]} onChange={e=>setAddress({...address,[k]:numeric?e.target.value.replace(/\D/g,""):e.target.value,...(k==="zip"?{ibge:""}:{})})}/></label>
              })}
            </div></section>}
          <label>Descrição do serviço<textarea rows={3} required maxLength={2000} value={description} onChange={e=>setCustom(e.target.value)}/></label>
          {custom!==null&&<button type="button" className="ghost" onClick={()=>setCustom(null)}>Usar descrição do período</button>}
          <p>Emitente {settings.cnpj} · MEI · Serviço {settings.taxCode} · NBS {settings.nbs} · Série {settings.series}</p>
          <label className="nf-check"><input type="checkbox" required checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>Conferi o tomador, o serviço e os dados fiscais para este teste.</label>
        </>}
      {error&&<p role="alert">{error}</p>}
      <div className="form-actions"><button type="button" disabled={busy} className="ghost" onClick={onClose}>Fechar</button>
        {!settings&&!loading?<button type="button" onClick={load}>Tentar novamente</button>:result?.status!=="ISSUED"&&!loading&&(check||settings?.ready&&settings.expires&&settings.expires>=today())&&
         <button className="primary" disabled={preview||busy||(!check&&(!confirmed||!product||!description.trim()))}>{busy?"Aguarde…":check?"Consultar declaração":"Emitir NFS-e de teste"}</button>}
      </div>
    </form>
  </Modal>
}
