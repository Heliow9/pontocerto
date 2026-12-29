import {useEffect,useState} from 'react';
import {api} from '../api';
import {Modal} from '../components/Modal';
import {apiMessage} from '../utils';
import {CurrencyInput} from '../components/CurrencyInput';

export function LicenseManager({customer,close,refresh}:{customer:any;close:()=>void;refresh:()=>Promise<unknown>}){
  const url='/saas/commercial-customers/'+customer.id+'/licenses';
  const [info,setInfo]=useState<any>(null);
  const [mode,setMode]=useState('TEST');
  const [companies,setCompanies]=useState<any[]>([]);
  const [plans,setPlans]=useState<any[]>([]);
  const [price,setPrice]=useState<number|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [result,setResult]=useState<any>(null);
  const trial=mode==='TEST';
  const load=async()=>setInfo((await api.get(url)).data);
  useEffect(()=>{
    void load().catch(e=>setError(apiMessage(e)));
    void api.get('/saas/products').then(r=>setPlans(r.data.find((p:any)=>p.code==='PAYHUB')?.plans?.filter((p:any)=>p.active)||[])).catch(e=>setError(apiMessage(e)));
  },[]);
  useEffect(()=>{
    if(mode==='LINK')void api.get('/saas/commercial-customers/payhub-companies').then(r=>setCompanies(r.data)).catch(e=>setError(apiMessage(e)));
  },[mode]);
  async function save(event:React.FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(busy)return;
    const data=Object.fromEntries(new FormData(event.currentTarget));
    const body=trial?{mode,...data}:{mode,...data,planId:Number(data.planId)||null,price};
    setBusy(true);setError('');
    try{
      const {data}=await api.post(url,body);
      setResult(data);
      await Promise.all([load(),refresh()]);
    }catch(e){setError(apiMessage(e));}finally{setBusy(false);}
  }
  return <Modal title={'Licenças · '+customer.legal_name} onClose={()=>!busy&&close()} wide>
    {error&&<p role="alert" className="error">{error}</p>}
    {info&&<><h3>Produtos vinculados</h3>
      {!info.subscriptions.length&&<p>Este cliente ainda não tem licença.</p>}
      {info.subscriptions.map((s:any)=><div className="commercial-panel-head" key={s.id}>
        <strong>{s.product==='MOVYO'?'MV Sistemas':s.product==='PAYHUB'?'PayHub':'Ponto Certo'} · #{s.id}</strong>
        <span>{s.status==='TRIAL'?('Teste · '+s.segment+' até '+String(s.end).slice(0,10).split('-').reverse().join('/')):s.amount.toLocaleString('pt-BR',{style:'currency',currency:'BRL'})+' / mês'}</span>
        <a href={'#saas/product-subscriptions?product='+s.product}>Consultar assinatura</a>
      </div>)}
      {info.contracts.map((c:any)=><a key={c.id} href={'#saas/contracts?id='+c.id}>Abrir contrato {c.contract_number}{c.status==='DRAFT'?' · Rascunho':''}</a>)}
      {result?<div role="status" className="commercial-settings-intro"><h3>{result.trial?'Teste liberado':'Licença vinculada'} · #{result.id}</h3>{result.trial&&<p>Abra o MV Sistemas com o e-mail e a senha definidos neste cadastro. Confira o segmento no primeiro acesso. O teste expira em sete dias e não gera cobrança.</p>}</div>:
      <form key={mode} onSubmit={save} className="form-grid">
        <label className="span-2">O que deseja fazer?<select value={mode} disabled={busy} onChange={e=>{setMode(e.target.value);setPrice(null);setError('');}}>
          <option value="TEST">MV Sistemas · Teste de 7 dias sem cobrança</option>
          <option value="LINK">PayHub · Vincular empresa existente</option>
          <option value="PAYHUB">PayHub · Cadastrar nova empresa e administrador</option>
        </select></label>
        {trial&&<p className="span-2 muted">Cria uma conta MV com acesso por 7 dias. Sem boleto e sem renovação automática. Use um e-mail ainda não cadastrado no MV.</p>}
        {trial&&<label>Segmento<select name="segment" required><option value="restaurante">Restaurante</option><option value="varejo">Varejo</option></select></label>}
        {mode==='LINK'?<label>Empresa no PayHub<select required name="companyId"><option value="">Selecione a conta</option>{companies.map(c=><option value={c.id} key={c.id}>{c.name} · {c.slug}</option>)}</select></label>:<>
          <label>E-mail de acesso<input type="email" name="email" defaultValue={customer.email||''} required autoComplete="off"/></label>
          <label>Senha inicial (12 a 64 caracteres)<input name="password" type="password" required minLength={12} maxLength={64} autoComplete="new-password"/></label>
          {mode==='PAYHUB'&&<><label>Nome do administrador<input required name="master" minLength={2}/></label>
            <label>Identificador da empresa<input required name="slug" pattern="[a-z0-9-]{3,80}" placeholder="exemplo-ltda"/></label>
            <label>Código da empresa no Sage<input name="sage" required/></label></>}
        </>}
        {!trial&&<><label>Plano PayHub<select name="planId" onChange={e=>setPrice(plans.find(p=>p.id===Number(e.target.value))?.price_monthly??null)}><option value="">Personalizado</option>{plans.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          <label>Mensalidade<CurrencyInput required min={0.01} value={price} onChange={setPrice}/></label>
          <label>Primeiro vencimento<input required type="date" name="due"/></label>
          <div className="span-2 commercial-settings-intro">Responsável financeiro: {customer.legal_name}. A assinatura será cobrada mensalmente a partir do vencimento escolhido.</div></>}
        <div className="form-actions span-2"><button type="button" disabled={busy} onClick={close}>Fechar</button><button className="primary" disabled={busy||(!trial&&!price)}>{busy?'Processando…':trial?'Iniciar teste gratuito':'Vincular licença e mensalidade'}</button></div>
      </form>}
    </>}
  </Modal>;
}
