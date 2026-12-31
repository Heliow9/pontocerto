import { useEffect, useState, type FormEvent } from "react";
import { api } from "../api";
import { apiMessage } from "../utils";
import { Modal } from "../components/Modal";
import { download, money } from "./CommercialUi";
import "./nfse.css";

const base = "/saas/finance/nfse";
const products: Record<string,string> = {SERVICE:"Serviço avulso",PONTO_CERTO:"Ponto Certo", MOVYO:"MV Sistemas", PAYHUB:"PayHub"};
type Settings = {cnpj:string; city:string; version?:number; series:string; taxCode:string; nbs:string; expires?:string; ready?:boolean};
type Result = {cancelStatus?:"PENDING"|"DENIED"|"CANCELLED";cancelMessage?:string;reason?:string;details?:string;status:"ISSUED"|"REJECTED"|"UNKNOWN"|"SENDING"; message:string; accessKey?:string; number?:string; id:number};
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
function notice(live=false){
  if(preview)return <div className="nf-alert">Prévia local · Dados fictícios</div>;
  return live?<div className="nf-alert nf-live"><strong>Produção · Com valor fiscal</strong>
    <span>Antes de emitir, confira se esta cobrança já foi faturada pelo Portal Nacional.</span></div>:
    <div className="nf-alert"><strong>Homologação · Sem valor fiscal</strong><span>Use este ambiente para simular uma emissão.</span></div>;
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
      <div className="nf-alert">O certificado e os dados do MEI são compartilhados entre produção e homologação.</div>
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
        {saved&&<p role="status">Configuração salva. Abra uma cobrança para escolher o ambiente.</p>}
      </>}
      {error&&<p role="alert">{error}</p>}
      <div className="form-actions">
        {form.expires&&<button type="button" className="danger" disabled={busy||preview} onClick={async()=>{
          if(!confirm("Remover o A1 e a senha dos três produtos? O histórico dos dois ambientes será mantido."))return;
          setBusy(true);try{await api.delete(base+"/settings",{params:{version:form.version}});onClose()}catch(e){setError(apiMessage(e))}finally{setBusy(false)}
        }}>Remover A1</button>}
        <button type="button" className="ghost" disabled={busy} onClick={onClose}>Fechar</button>
        <button className="primary" disabled={!form.ready||busy||loading||preview||!window.isSecureContext}>{busy?"Validando…":"Salvar configuração"}</button>
      </div>
    </form>
  </Modal>
}

type PortalNote={accessKey:string;number:string;issued:string;competence:string;payer:string;document:string;amount:number;description:string;
  cancelled?:string|number;linked?:number;internal?:number;possible?:boolean;canLink?:boolean;sameDocument?:boolean;sameMonth?:boolean;sameAmount?:boolean};
type PortalState={revision:number;warning:string;matches:number;entries:PortalNote[];checkedAt?:string};
const national=base+"/production/portal";
const validNote=(n:PortalNote)=>!n.cancelled&&!n.internal&&!n.linked;
const matchesText=(n:PortalNote,q:string)=>[n.number,n.payer,n.accessKey,n.document,n.competence,n.description,n.amount].join(" ").toLowerCase().includes(q.trim().toLowerCase());
const noteDate=(s:string)=>s.slice(0,10).split("-").reverse().join("/");
function PortalControls({data,reload,busy,setBusy}:{data?:PortalState;reload:()=>void;busy:boolean;setBusy:(v:boolean)=>void}){
  const [message,setMessage]=useState("");
  const [error,setError]=useState("");
  async function run(file?:File){
    if(busy||preview)return;
    setBusy(true);setError("");setMessage("");
    try{
      const body=new FormData();
      if(file)body.append("xml",file);
      const r=await api.post(national+(file?"/import":"/sync"),file?body:{},{timeout:120000});
      setMessage(file?"Nota nº "+r.data.number+" conferida na SEFIN. O vínculo é manual.":"Consulta concluída.");
      reload();
    }catch(e){setError(apiMessage(e));reload()}finally{setBusy(false)}
  }
  return <div className="nf-tools">
    <div><strong>Portal Nacional</strong><small>{data?.checkedAt?"Última consulta em "+data.checkedAt+" (Brasília)":"Sem consulta concluída"}</small></div>
    <button type="button" className="secondary" disabled={busy||preview} onClick={()=>run()}>{busy?"Aguarde…":"Sincronizar notas"}</button>
    <label className="nf-import">Importar XML<input type="file" disabled={busy||preview} accept=".xml,application/xml,text/xml" onChange={e=>{
      const file=e.target.files?.[0];e.target.value="";if(file)void run(file)
    }}/></label>
    {data?.warning&&<p role="alert">{data.warning}</p>}
    {error?<p role="alert">{error}</p>:message&&<p role="status">{message}</p>}
  </div>
}

function PortalEntry({n,select}:{n:PortalNote;select?:()=>void}){
  const status=n.cancelled?"Cancelada":n.linked?"Vinculada à cobrança #"+n.linked:n.internal?"Emitida pelo SaaS · #"+n.internal:
    n.canLink?n.sameMonth?"Mesmo tomador, valor e mês":"Mesmo tomador e valor · confira a competência":
    !n.document?"Tomador sem documento":n.sameAmount?"Confira o tomador":n.sameDocument?"Valor diferente":"Disponível";
  return <article className="nf-entry">
    <header><b>NFS-e nº {n.number}</b><strong>{money(n.amount)}</strong></header>
    <div>{n.payer||"Tomador sem identificação"} {n.document&&" · "+n.document}</div>
    <div>Emissão {noteDate(n.issued)} · Competência {noteDate(n.competence)}</div>
    <div className={"nf-tag"+(n.cancelled?" void":"")}>{status}</div>
    <details><summary>Serviço e chave de acesso</summary><p>{n.description}</p><small>{n.accessKey}</small>
      <button type="button" className="ghost" onClick={()=>download(national+"/"+n.accessKey+"/xml","nfse-portal-"+n.number+".xml").catch(()=>alert("Falha ao baixar XML."))}>Baixar XML</button>
    </details>
    {select&&<button className="secondary" type="button" onClick={select}>Conferir vínculo</button>}
  </article>
}

export function PortalHistory({onClose}:{onClose:()=>void}){
  const [data,setData]=useState<PortalState>();
  const [query,setQuery]=useState("");
  const [filter,setFilter]=useState("all");
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  function refresh(){
    setError("");setBusy(true);
    api.get(national).then(r=>setData(r.data)).catch(e=>setError(apiMessage(e))).finally(()=>setBusy(false))
  }
  useEffect(refresh,[]);
  const entries=data?.entries||[];
  const rows=entries.filter(n=>matchesText(n,query)&&(filter==="all"||(
    filter==="void"?n.cancelled:filter==="free"?validNote(n):n.linked||n.internal)));
  return <Modal title="Notas do Portal Nacional" onClose={onClose} wide protectChanges={false}>
    <div className="fiscal-form">
      <PortalControls data={data} busy={busy} setBusy={setBusy} reload={refresh}/>
      <p>Para vincular, abra a cobrança e selecione <b>Preparar NFS-e → Produção</b>. Para uma nota ausente no histórico, importe o XML autorizado do portal.</p>
      <div className="nf-grid">
        <label>Pesquisar<input value={query} placeholder="Tomador, número ou serviço" onChange={e=>setQuery(e.target.value)}/></label>
        <label>Situação<select value={filter} onChange={e=>setFilter(e.target.value)}>
          <option value="all">Todas ({entries.length})</option>
          <option value="free">Disponíveis ({entries.filter(validNote).length})</option>
          <option value="linked">Com cobrança</option>
          <option value="void">Canceladas ({entries.filter(n=>n.cancelled).length})</option>
        </select></label>
      </div>
      {error&&<p role="alert">{error}</p>}
      {!busy&&data&&<strong>{rows.length} de {entries.length} notas</strong>}
      <div className="nf-list">{rows.map(n=><PortalEntry n={n} key={n.accessKey}/>)}</div>
      <div className="form-actions"><button type="button" className="ghost" onClick={onClose}>Fechar</button></div>
    </div>
  </Modal>
}
function LinkPanel({data,charge,product,label,disabled,onLink}:{data:PortalState;charge:Charge;product:string;label:string;disabled:boolean;onLink:(note:PortalNote)=>void}){
  const [all,setAll]=useState(false);
  const [search,setSearch]=useState("");
  const [choice,setChoice]=useState<PortalNote>();
  const [checked,setChecked]=useState(false);
  const list=data.entries.filter(n=>(all||n.possible||n.sameDocument)&&matchesText(n,search)).sort((a,b)=>
    Number(b.canLink)-Number(a.canLink)||Number(b.sameMonth)-Number(a.sameMonth)||Number(b.sameAmount)-Number(a.sameAmount));
  return <section className="nf-portal">
    <h3>{data.matches===1?"Uma nota para conferir":data.matches?data.matches+" notas para conferir":"Conferir notas já emitidas"}</h3>
    <p>Compare tomador, valor e serviço. Só é possível vincular uma nota ativa e livre com o mesmo CPF/CNPJ e valor. O mês de referência da cobrança é {String(charge.competence||charge.due_date||"").slice(0,7).split("-").reverse().join("/")||"indefinido"}.</p>
    {choice?<div className="nf-link">
      <PortalEntry n={choice}/>
      <p>{choice.description}</p>
      {!choice.sameMonth&&<p role="alert">A competência difere do mês da cobrança. Confira o período na descrição.</p>}
      <label className="nf-check"><input type="checkbox" disabled={disabled} checked={checked} onChange={e=>setChecked(e.target.checked)}/>
        Confirmo que a nota nº {choice.number} corresponde à cobrança #{charge.id} de {money(charge.amount)} · {label}.</label>
      <div className="form-actions">
        <button type="button" className="ghost" onClick={()=>{setChoice(undefined);setChecked(false)}} disabled={disabled}>Voltar</button>
        <button type="button" className="primary" disabled={!checked||!product||disabled} onClick={()=>onLink(choice)}>Confirmar vínculo</button>
      </div>
    </div>:<details open={data.matches>0}>
      <summary>Escolher nota do portal · {list.length}</summary>
      <div className="nf-grid">
        <label>Buscar nota<input placeholder="Número, competência ou serviço" value={search} onChange={e=>setSearch(e.target.value)}/></label>
        <label>Exibir<select value={all?"all":"similar"} onChange={e=>setAll(e.target.value==="all")}><option value="similar">Mesmo tomador ou possível duplicidade</option><option value="all">Todas as notas</option></select></label>
      </div>
      {!product&&<p>Selecione o produto no formulário para liberar o vínculo.</p>}
      <div className="nf-list">{!list.length&&<p>Nenhuma nota encontrada neste filtro.</p>}{list.map(n=><PortalEntry key={n.accessKey} n={n} select={n.canLink&&product&&!disabled?()=>{setChoice(n);setChecked(false)}:undefined}/>)}</div>
    </details>}
  </section>
}

export function Invoice({charge:c,onClose,onSetup}:{charge:Charge;onClose:()=>void;onSetup:()=>void}) {
  const [live,setLive]=useState(!preview);
  const [review,setReview]=useState(false);
  const [enabled,setEnabled]=useState(false);
  const [portal,setPortal]=useState<PortalState>();
  const [linked,setLinked]=useState<PortalNote|null>(null);
  const [explanation,setExplanation]=useState("");
  const [unlinking,setUnlinking]=useState(false);
  const [why,setWhy]=useState("");
  const [working,setWorking]=useState(false);
  const needsReason=live&&!!portal&&(!!portal.matches||!!portal.warning);
  async function attach(note:PortalNote,remove=false){
    if(busy||working||preview||!live)return;
    setBusy(true);setError("");
    try{
      const payload=remove?{accessKey:note.accessKey,confirmed:true,reason:why}:
        {chargeId:c.id,accessKey:note.accessKey,document:String(c.payer_document),amount:Number(c.amount),product,confirmed:true};
      await api.post(url+(remove?"/unlink":"/link"),payload,{timeout:65000});
      load();
    }catch(e){
      setError(apiMessage(e));
      try{const r=await api.get(url);setPortal(r.data.portal);setLinked(r.data.linked);setResult(r.data.result);setUnlinking(false)}
      catch{setSettings(undefined)}
    }
    finally{setBusy(false)}
  }
  const [testNumber,setTestNumber]=useState<string>();
  function changeEnvironment(production:boolean){
    if(production===live||busy||loading||working)return;
    setConfirmed(false);setLoading(true);setCustom(null);setTestNumber(undefined);setAddress({zip:"",ibge:"",street:"",number:"",district:""});
    setLive(production);setLinked(null);setPortal(undefined);setReview(false);setConfirmed(false);setExplanation("");
  }
  const url=base+(live?"/production":"")+"/charges/"+c.id;
  const [settings,setSettings]=useState<Settings>();
  const [result,setResult]=useState<Result>();
  const [cancelling,setCancelling]=useState(false);
  const [reason,setReason]=useState("");
  const [details,setDetails]=useState("");
  const [approved,setApproved]=useState(false);
  function resetCancellation(){
    setCancelling(false);setReason("");setDetails("");setApproved(false);
  }
  async function cancelInvoice(consultOnly:boolean){
    if(!result||busy||preview||result.status!=="ISSUED"||linked)return;
    if(consultOnly?result.cancelStatus!=="PENDING":!approved||!reason||!cancelling||!enabled)return;
    setBusy(true);setError("");
    try{
      const r=await api.post(url+(consultOnly?"/cancel/consult":"/cancel"),consultOnly?{}:{
        invoiceId:result.id,accessKey:result.accessKey,environment:live?"PRODUCTION":"TEST",
        confirmCancellation:true,reason,details
      },{timeout:45000});
      if(r.data.environment!==(live?1:2))throw Error("Ambiente divergente.");
      setResult(r.data);resetCancellation();
    }catch(e){
      setError(apiMessage(e));setApproved(false);
      try{const r=await api.get(url);setResult(r.data.result);setCancelling(false)}catch{setSettings(undefined);resetCancellation()}
    }finally{setBusy(false)}
  }
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const [loading,setLoading]=useState(true);
  const [dates,setDates]=useState({...period(c),competence:today()});
  const standalone=c.type==="AD_HOC"&&!c.product_subscription_id&&!c.subscription_code&&!c.product_code;
  const initialProduct=c.subscription_code||c.product_code||(standalone?"SERVICE":"");
  const [product,setProduct]=useState(initialProduct);
  const isService=product==="SERVICE";
  const [codes,setCodes]=useState<{taxCode:string;nbs:string}>();
  const service=codes??{taxCode:settings?.taxCode||"",nbs:settings?.nbs||""};
  const [address,setAddress]=useState({zip:"",ibge:"",street:"",number:"",district:""});
  const company=c.payer_document?.replace(/\D/g,"").length===14;
  const [custom,setCustom]=useState<string|null>(null);
  const [confirmed,setConfirmed]=useState(false);
  const label=products[product]||"produto selecionado";
  useEffect(()=>{setConfirmed(false);setReview(false)},[dates,address,product,codes,custom,c.id,c.amount,c.payer_document,c.payer_name]);
  const description=custom ?? (isService?c.description||"":(c.type==="MONTHLY"?"Mensalidade de utilização do sistema "+label:(c.description||"Prestação de serviço")+" · "+label)+
    " referente ao período de "+format(dates.start)+" a "+format(dates.end)+".");
  function load(){
    setPortal(undefined);setLinked(null);setExplanation("");setUnlinking(false);setWhy("");
    setError("");setLoading(true);setReview(false);resetCancellation();setResult(undefined);setConfirmed(false);setEnabled(false);setSettings(undefined);
    api.get(url,{timeout:18000}).then(({data})=>{if(data.environment!==(live?1:2))throw Error("Ambiente divergente. Atualize o painel.");
      setPortal(data.portal);setLinked(data.linked);setTestNumber(data.testNumber);setEnabled(data.enabled===true);setSettings(data.settings);if(data.address)setAddress(data.address);setResult(data.result);setProduct(data.product||initialProduct);setCodes(undefined)})
      .catch(e=>setError(apiMessage(e))).finally(()=>setLoading(false))
  }
  useEffect(load,[url]);
  async function send(e:FormEvent){
    e.preventDefault();if(busy||preview||loading||working||linked||!settings||result?.status==="ISSUED")return;setBusy(true);setError("");
    const consult=result&&result.status!=="REJECTED";
    if(live&&!consult&&(!portal||(review&&needsReason&&explanation.trim().length<15))){
      setError("Confira o histórico e a justificativa antes de emitir.");setBusy(false);return
    }
    if(live&&!consult&&!review){setReview(true);setConfirmed(false);setBusy(false);
      e.currentTarget.scrollIntoView({block:"start"});return}
    if(live&&!consult&&(!enabled||!confirmed)){setBusy(false);return}
    const invoice={...dates,...(isService?{service,start:dates.competence,end:dates.competence}:{}),amount:Number(c.amount),name:c.payer_name,document:c.payer_document,
      address:company?address:undefined,description,product,version:settings?.version,confirmed};
    try{
      const r=result&&result.status!=="REJECTED"?await api.post(url+"/consult",{}):
        await api.post(url,live?{environment:"PRODUCTION",chargeId:c.id,confirmFiscalIssue:true,portalReview:{revision:portal?.revision,reason:explanation.trim()||undefined},invoice}:invoice,{timeout:45000});
      if(r.data.environment!==(live?1:2))throw Error("Ambiente divergente.");
      setResult(r.data);setConfirmed(false);setReview(false)
    } catch(e){
      setError(apiMessage(e));setConfirmed(false);setReview(false);setExplanation("");
      // Reabrir a situação evita um segundo envio quando a resposta da API se perde.
      if(!result?.status||result.status==="REJECTED"){
        try{const r=await api.get(url);setPortal(r.data.portal);setLinked(r.data.linked);setResult(r.data.result)}catch{setSettings(undefined)}
      }
    }finally{setBusy(false)}
  }
  const check=result&&["UNKNOWN","SENDING"].includes(result.status);
  const editable=!linked&&(!result||result.status==="REJECTED");
  const canCancel=settings?.ready&&settings.expires&&settings.expires>=today()&&(!live||enabled);
  const canIssue=(!live||!!portal)&&canCancel;
  return <Modal title={(review?"Confirmar emissão fiscal":"NFS-e")+" · Cobrança #"+c.id} onClose={onClose} wide protectChanges={false}>
    <form className="fiscal-form" onSubmit={send} aria-busy={busy}>
      {!review&&!cancelling&&<div className="nf-mode" role="group" aria-label="Ambiente de emissão">
        <button type="button" disabled={busy||loading||working||preview} aria-pressed={live} onClick={()=>changeEnvironment(true)}>Produção</button>
        <button type="button" disabled={busy||loading||working} aria-pressed={!live} onClick={()=>changeEnvironment(false)}>Homologação</button>
      </div>}
      {linked||result?.status==="ISSUED"?<strong>{live?"Produção · Com valor fiscal":"Homologação · Sem valor fiscal"}</strong>:notice(live)}
      {live&&!linked&&testNumber&&!review&&<p>A nota nº {testNumber} foi emitida em teste. Confira se já emitiu uma nota fiscal pelo portal antes de prosseguir. Para baixar o XML de teste, abra Homologação.</p>}
      <div className="nf-summary"><div><small>Tomador do serviço</small><strong>{c.payer_name}</strong><span>{c.payer_document}</span></div>
        <div><small>Valor do serviço</small><strong>{money(c.amount)}</strong></div></div>
      {live&&!loading&&!review&&editable&&<PortalControls data={portal} busy={busy||working} setBusy={setWorking} reload={load}/>}
      {live&&!loading&&linked&&<section>
        <h3>Nota do Portal Nacional vinculada</h3>
        <PortalEntry n={linked}/>
        <p>A emissão de outra nota está bloqueada. A associação não altera o pagamento.</p>
        {unlinking?<div className="nf-link">
          <label>Motivo da correção (mínimo de 10 caracteres)<textarea value={why} maxLength={300} onChange={e=>setWhy(e.target.value)}/></label>
          <p>Remover o vínculo mantém a nota no Portal Nacional e volta a permitir a revisão de uma emissão.</p>
          <div className="form-actions"><button type="button" disabled={busy} className="ghost" onClick={()=>setUnlinking(false)}>Manter vínculo</button>
            <button type="button" className="danger" disabled={busy||why.trim().length<10} onClick={()=>attach(linked,true)}>Confirmar desvinculação</button></div>
        </div>:<button type="button" disabled={busy||working} className="ghost" onClick={()=>setUnlinking(true)}>Corrigir vínculo</button>}
      </section>}
      {live&&!loading&&!review&&editable&&portal&&<LinkPanel key={portal.revision+":"+product} data={portal} charge={c} label={label} product={product} disabled={busy||working} onLink={n=>attach(n)}/>}
      {linked?null:loading?<p>Consultando emissão…</p>:result?.status==="ISSUED"?<section><h3>NFS-e nº {result.number} {result.cancelStatus==="CANCELLED"?"cancelada":"autorizada"} {live?"em produção":"em teste"}</h3><p>Chave de acesso · {result.accessKey}</p>
        <button type="button" className="ghost" onClick={()=>download(url+"/xml",(live?"nfse-producao-":"nfse-teste-")+c.id+".xml").catch(()=>setError("Falha ao baixar XML."))}>Baixar XML {live?"fiscal":"de teste"}</button>
        {result.cancelStatus&&<p role={result.cancelStatus==="CANCELLED"?"status":"alert"}>
          {result.cancelStatus==="DENIED"?"Cancelamento recusado · ":""}{result.cancelMessage}
        </p>}
        {result.cancelStatus==="CANCELLED"?<>
          <p>Justificativa do pedido · {result.details}</p>
          <button type="button" className="ghost" onClick={()=>download(url+"/cancel/xml","cancelamento-"+(live?"fiscal-":"teste-")+c.id+".xml").catch(()=>setError("Falha ao baixar o evento."))}>Baixar XML de cancelamento</button>
        </>:result.cancelStatus==="PENDING"?
          <button type="button" className="primary" disabled={busy||preview} onClick={()=>cancelInvoice(true)}>Consultar cancelamento</button>:
          canCancel&&!cancelling?<button type="button" className="danger" disabled={busy||preview} onClick={()=>{setCancelling(true);setError("")}}>Cancelar NFS-e {live?"fiscal":"de teste"}</button>:
          cancelling?<section className="nf-cancel">
            <h3>Cancelar NFS-e nº {result.number}</h3>
            <p>A SEFIN precisa autorizar o pedido. A cobrança e o pagamento continuam registrados.</p>
            <label>Motivo<select required disabled={busy} value={reason} onChange={e=>{setReason(e.target.value);setApproved(false)}}>
              <option value="">Selecione o motivo</option><option value="1">Erro na emissão</option><option value="2">Serviço não prestado</option><option value="9">Outros</option>
            </select></label>
            <label>Justificativa para a SEFIN (15 a 255 caracteres)<textarea required rows={3} minLength={15} maxLength={255} disabled={busy} value={details} onChange={e=>{setDetails(e.target.value);setApproved(false)}}/></label>
            <label className="nf-check"><input type="checkbox" disabled={busy} checked={approved} onChange={e=>setApproved(e.target.checked)}/>
              Confirmo o pedido de cancelamento da NFS-e nº {result.number} {live?"com valor fiscal":"de teste"} de {money(c.amount)}.</label>
            <div className="form-actions">
              <button type="button" disabled={busy} className="ghost" onClick={resetCancellation}>Manter nota</button>
              <button type="button" className="danger" disabled={busy||preview||!reason||details.trim().replace(/\s+/g," ").length<15||!approved}
                onClick={()=>cancelInvoice(false)}>{busy?"Aguarde…":"Confirmar cancelamento"}</button>
            </div>
          </section>:<p>Para cancelar, confira a validade do A1 e a habilitação do ambiente.</p>}
        </section>:
        check?<p role="status">{result.message||"Aguardando confirmação da SEFIN. Consulte a mesma declaração antes de tentar novamente."}</p>:
        settings&&(!settings.ready||!settings.expires||settings.expires<today())?<section><h3>Cadastre um A1 válido para emitir</h3><button type="button" className="primary" onClick={onSetup}>Configurar certificado A1</button></section>:
        settings&&live&&!enabled?<p role="alert">Emissão em produção desativada no servidor.</p>:
        settings&&review?<section className="nf-review">
          <h3>Confira os dados da nota</h3>
          <dl>
            <div><dt>Produto ou serviço</dt><dd>{label}</dd></div>
            <div><dt>Competência</dt><dd>{format(dates.competence)}</dd></div>
            {!isService&&<div><dt>Vigência</dt><dd>{format(dates.start)} a {format(dates.end)}</dd></div>}
            <div><dt>Emitente MEI</dt><dd>{settings.cnpj} · Série {settings.series}</dd></div>
            <div><dt>Serviço</dt><dd>{isService?service.taxCode:settings.taxCode} · NBS {isService?service.nbs:settings.nbs} · ISS sem retenção</dd></div>
            <div><dt>Município de prestação (IBGE)</dt><dd>{settings.city}</dd></div>
          </dl>
          {company&&<p>Tomador · {address.street}, {address.number}, {address.district} · CEP {address.zip} · IBGE {address.ibge}</p>}
          <p>{description}</p>
          {needsReason&&<div className="nf-guard">
            <strong>{portal?.matches?"Possível duplicidade · "+portal.matches+" nota(s) para revisar":"Histórico nacional incompleto ou desatualizado"}</strong>
            {portal?.warning&&<p>{portal.warning}</p>}
            <p>Volte para conferir as notas do portal. Para emitir outra nota, registre o motivo da decisão.</p>
            <label>Justificativa para a auditoria (15 a 350 caracteres)<textarea required minLength={15} maxLength={350} value={explanation} disabled={busy} onChange={e=>{setExplanation(e.target.value);setConfirmed(false)}}/></label>
          </div>}
          <label className="nf-check"><input type="checkbox" required checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/>
            Conferi os dados e confirmo que ainda não emiti nota para este serviço. Autorizo a emissão com valor fiscal de {money(c.amount)}.</label>
        </section>:
        settings&&<>
          {result?.message&&<p role="alert">{result.message}</p>}
          <div className="nf-grid">
            <label>Produto ou serviço<select value={product} required disabled={!standalone&&!!(c.subscription_code||c.product_code||(c.tenant_id&&!c.product_subscription_id))} onChange={e=>{setProduct(e.target.value);setCustom(null)}}><option value="">Selecione</option>{Object.entries(products).filter(([key])=>standalone||key!=="SERVICE").map(([key,name])=><option key={key} value={key}>{name}</option>)}</select></label>
            <label>Competência<input type="date" required max={today()} value={dates.competence} onChange={e=>setDates({...dates,competence:e.target.value})}/></label>
            {isService?<><label>Código de tributação nacional<input required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={service.taxCode} onChange={e=>setCodes({...service,taxCode:e.target.value.replace(/\D/g,"")})}/></label>
            <label>NBS<input required inputMode="numeric" pattern="[0-9]{9}" maxLength={9} value={service.nbs} onChange={e=>setCodes({...service,nbs:e.target.value.replace(/\D/g,"")})}/></label></>:<>
            <label>Início da vigência<input type="date" required value={dates.start} onChange={e=>{setCustom(null);setDates({...dates,start:e.target.value})}}/></label>
            <label>Fim da vigência<input type="date" required min={dates.start} value={dates.end} onChange={e=>{setCustom(null);setDates({...dates,end:e.target.value})}}/></label></>}
          </div>
          {isService&&<p>Confira se os códigos do emitente correspondem ao serviço prestado. Alterações valem só para esta nota.</p>}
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
          {custom!==null&&<button type="button" className="ghost" onClick={()=>setCustom(null)}>{isService?"Usar descrição da cobrança":"Usar descrição do período"}</button>}
          <p>Emitente {settings.cnpj} · MEI · Serviço {isService?service.taxCode:settings.taxCode} · NBS {isService?service.nbs:settings.nbs} · Série {settings.series}</p>
          {!live&&<label className="nf-check"><input type="checkbox" required checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>Conferi o tomador, o serviço e os dados fiscais para este teste.</label>}
        </>}
      {error&&<p role="alert">{error}</p>}
      <div className="form-actions"><button type="button" disabled={busy} className="ghost" onClick={onClose}>Fechar</button>
        {review&&<button type="button" className="ghost" disabled={busy} onClick={()=>{setReview(false);setConfirmed(false)}}>Voltar e editar</button>}
        {!settings&&!loading?<button type="button" onClick={load}>Tentar novamente</button>:!loading&&!linked&&(check||editable&&canIssue)&&
          <button key={review?"confirm":"prepare"} className="primary" disabled={preview||busy||working||!!(review&&needsReason&&explanation.trim().length<15)||(!check&&(((!live||review)&&!confirmed)||!product||!description.trim()))}>
            {busy?"Aguarde…":check?"Consultar declaração":!live?"Emitir NFS-e de teste":review?"Confirmar e emitir NFS-e":"Revisar NFS-e"}
          </button>}
      </div>
    </form>
  </Modal>
}
