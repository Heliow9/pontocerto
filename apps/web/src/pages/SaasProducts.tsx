import {useEffect,useState} from 'react';
import {MvPricing,tiers,monthly} from './MvPricing';
import {formatCurrencyBRL as brl} from '../utils/masks';
import './catalog.css';
import type {FormEvent} from 'react';
import {api} from '../api';
import {PageHeader,Badge,Empty} from '../components/Ui';
import {DataTable} from '../components/DataTable';
import {CurrencyInput} from '../components/CurrencyInput';
import {Modal} from '../components/Modal';
import {apiMessage} from '../utils';

type ProductPlan = {id:number; code:string; name:string; price_monthly:number; active:boolean};
type PlanDraft = {id?:number; code:string; name:string; priceMonthly:number|null; active:boolean};

// The MV API uses these codes to decide which features the license grants.
const mvPlanLevels = [
  {code:'starter-mobile', name:'Start Mobile'},
  {code:'essencial', name:'Essencial'},
  {code:'professional', name:'Profissional'},
  {code:'premium', name:'Premium'},
];

function PlanEditor({productId, productName, plan, available, close, saved}: {
  productId:number;
  productName:string;
  plan:PlanDraft;
  available:typeof mvPlanLevels;
  close:()=>void;
  saved:()=>void;
}) {
  const [draft,setDraft]=useState(plan);
  const [error,setError]=useState('');
  const [saving,setSaving]=useState(false);

  async function save(event:FormEvent) {
    event.preventDefault();
    if (saving) return;
    const name = draft.name.trim();
    if (name.length < 2 || draft.priceMonthly === null) {
      setError('Informe o nome e o valor mensal do plano.');
      return;
    }
    setSaving(true);
    setError('');
    const payload = {name, priceMonthly:draft.priceMonthly, active:draft.active};
    const url = `/saas/products/${productId}/plans`;
    try {
      if (draft.id) await api.put(`${url}/${draft.id}`,payload);
      else await api.post(url,{...payload, code:draft.code});
      saved();
    } catch (err) {
      setError(apiMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return <Modal title={plan.id?'Editar plano · '+productName:'Novo plano do MV Sistemas'} onClose={close}>
    <form className="form-grid" onSubmit={save} aria-busy={saving}>
      {error&&<div className="error span-2" role="alert">{error}</div>}
      <label>Código da licença
        {plan.id?<input value={draft.code} readOnly/>:<select required value={draft.code} disabled={saving} onChange={event=>{
          const level=available.find(item=>item.code===event.target.value);
          if (level) setDraft(current=>({...current,...level}));
        }}>
          {available.map(level=><option key={level.code} value={level.code}>{level.name}</option>)}
        </select>}
      </label>
      <label>Nome comercial<input value={draft.name} required minLength={2} maxLength={160} disabled={saving} onChange={event=>setDraft({...draft,name:event.target.value})}/></label>
      <label>Mensalidade<CurrencyInput value={draft.priceMonthly} min={0} max={99999999.99} required disabled={saving} onChange={priceMonthly=>setDraft({...draft,priceMonthly})}/></label>
      <label className="checkbox-row"><input type="checkbox" checked={draft.active} disabled={saving} onChange={event=>setDraft({...draft,active:event.target.checked})}/> Disponível para novas propostas</label>
      <div className="form-actions span-2">
        <button type="button" disabled={saving} onClick={close}>Cancelar</button>
        <button type="submit" className="primary" disabled={saving}>{saving?'Salvando…':'Salvar plano'}</button>
      </div>
    </form>
  </Modal>;
}

export function SaasProducts(){
  const [rows,setRows]=useState<any[]>([]),[error,setError]=useState('');
  const [editing,setEditing]=useState<{productId:number;productName:string;plan:PlanDraft;available:typeof mvPlanLevels}|null>(null);
  const [tier,setTier]=useState(0);
  const [planId,setPlanId]=useState(0);
  const [selected,select]=useState(new URLSearchParams(location.hash.split('?')[1]).get('product')||'MOVYO');
  useEffect(()=>{
    const fromHash=()=>select(new URLSearchParams(location.hash.split('?')[1]).get('product')||'MOVYO');
    window.addEventListener('hashchange',fromHash);
    return ()=>window.removeEventListener('hashchange',fromHash);
  },[]);
  const load=()=>api.get('/saas/products').then(r=>{
    setRows(r.data);
    select(code=>r.data.some((p:any)=>p.code===code)?code:r.data[0]?.code||'');
  });
  useEffect(()=>{void load().catch(err=>setError(apiMessage(err)));},[]);
  async function update(p:any,patch:any){setError('');try{await api.put(`/saas/products/${p.id}`,patch);await load();}catch(e){setError(apiMessage(e));}}
  return <><PageHeader title="Produtos e planos" subtitle="Gerencie as mensalidades e as regras de cobrança de cada produto."/>
    {error&&<div className="commercial-toast error">{error}</div>}
    <nav className="catalog-tabs" aria-label="Produto">{rows.map(p=><button type="button" key={p.code} aria-pressed={selected===p.code} onClick={()=>select(p.code)}>{p.code==='MOVYO'?'MV Sistemas':p.name}</button>)}</nav>
    {rows.length===0?<Empty>Nenhum produto cadastrado.</Empty>:rows.filter(p=>p.code===selected).map(p=>{
      const plans:ProductPlan[]=p.plans||[];
      const paid=plans.filter(plan=>plan.active&&Number(plan.price_monthly)>0);
      const chosen=paid.find(plan=>plan.id===planId)||paid.find(plan=>plan.code==='professional')||paid[0];
      const isMv=p.code==='MOVYO';
      const canEdit=isMv||p.code==='PAYHUB';
      const productName=isMv?'MV Sistemas':p.name;
      const available=mvPlanLevels.filter(level=>!plans.some(plan=>plan.code===level.code));
      return <section className="panel" key={p.id}>
      <div className="commercial-panel-head"><div><h2>{productName}</h2><span className="muted">{isMv?'Restaurantes · Simule a mensalidade conforme o faturamento':p.description}</span></div><Badge tone={p.active?'success':'warning'}>{p.active?'Ativo':'Inativo'}</Badge></div>
      {isMv&&<div className="mv-rates">
        <div className="commercial-panel-head"><h3>Mensalidade com NFC-e</h3><span>Acima de R$ 3 milhões · Sob consulta</span></div>
        <div className="table-wrap"><table><thead><tr><th>Plano</th><th>Sem NFC-e</th><th>Até 100 mil</th><th>100 a 500 mil</th><th>500 mil a 1 mi</th><th>1 a 3 mi</th></tr></thead>
        <tbody>{paid.map(plan=><tr key={plan.id}><td>{plan.name}{plan.code==='professional'&&<small className="muted"> · Restaurante</small>}</td><td>{brl(plan.price_monthly)}</td>{tiers.map((t,i)=><td key={i} title={t.label}>{brl(monthly(plan.price_monthly,i))}</td>)}</tr>)}</tbody></table></div>
        {chosen&&<div className="catalog-quote"><label>Simular plano<select value={chosen.id} onChange={e=>setPlanId(Number(e.target.value))}>{paid.map(plan=><option key={plan.id} value={plan.id}>{plan.name}</option>)}</select></label>
        <MvPricing base={Number(chosen.price_monthly)} tier={tier} change={setTier}/></div>}
        <p>Use o faturamento mensal para escolher a faixa na proposta. Cada coluna mostra o preço final antes do desconto.</p>
      </div>}
      <details className="catalog-settings"><summary>Configurações de cobrança</summary>
      <div className="form-grid">
        <label>Provedor padrão<select value={p.default_provider||''} onChange={e=>{const provider=e.target.value||null;const method=provider?(p.default_payment_method||(provider==='MERCADO_PAGO'?'BOLETO':'HYBRID')):null;void update(p,{defaultProvider:provider,defaultMethod:method});}}><option value="">Usar padrão global</option><option value="EFI">Efí</option><option value="CORA">Cora</option><option value="MERCADO_PAGO">Mercado Pago</option></select></label>
        <label>Método padrão<select disabled={!p.default_provider} value={p.default_payment_method||''} onChange={e=>{const method=e.target.value||null;void update(p,{defaultProvider:method?p.default_provider:null,defaultMethod:method});}}><option value="">Usar padrão global</option><option value="HYBRID">BolePix / Híbrido</option><option value="BOLETO">Boleto</option><option value="PIX">Pix</option></select></label>
        <label>Tolerância (dias)<input type="number" min={0} max={365} value={Number(p.default_grace_days??3)} onChange={e=>void update(p,{defaultGraceDays:Number(e.target.value)})}/></label>
        <label className="checkbox-row"><input type="checkbox" checked={Boolean(p.default_auto_block)} onChange={e=>void update(p,{defaultAutoBlock:e.target.checked})}/> Bloqueio automático após tolerância</label>
      </div>
      </details>
      <div className="commercial-panel-head"><h3>Planos cadastrados</h3>
      {isMv&&available.length>0&&<button type="button" onClick={()=>setEditing({productId:p.id,productName,available,plan:{...available[0],priceMonthly:null,active:true}})}>+ Novo plano</button>}</div>
      <div className="table-wrap"><DataTable><thead><tr><th>Plano</th><th>Código</th><th>Mensalidade base</th><th>Status</th>{canEdit&&<th>Ações</th>}</tr></thead><tbody>{plans.map(plan=><tr key={plan.id}><td>{plan.name}</td><td>{plan.code}</td><td>{Number(plan.price_monthly).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})}</td><td><Badge tone={plan.active?'success':'warning'}>{plan.active?'Ativo':'Inativo'}</Badge></td>{canEdit&&<td><button type="button" aria-label={`Editar plano ${plan.name}`} onClick={()=>setEditing({productId:p.id,productName,available,plan:{id:plan.id,code:plan.code,name:plan.name,priceMonthly:Number(plan.price_monthly),active:plan.active}})}>Editar</button></td>}</tr>)}</tbody></DataTable></div>
    </section>})}
    {editing&&<PlanEditor {...editing} close={()=>setEditing(null)} saved={()=>{
      setEditing(null);
      setError('');
      void load().catch(err=>setError(apiMessage(err)));
    }}/>}
  </>;
}
