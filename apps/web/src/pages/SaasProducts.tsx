import {useEffect,useState} from 'react';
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

function MvPlanEditor({productId, plan, available, close, saved}: {
  productId:number;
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

  return <Modal title={plan.id?'Editar plano do MV Sistemas':'Novo plano do MV Sistemas'} onClose={close}>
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
  const [editing,setEditing]=useState<{productId:number;plan:PlanDraft;available:typeof mvPlanLevels}|null>(null);
  const load=()=>api.get('/saas/products').then(r=>setRows(r.data));
  useEffect(()=>{void load().catch(err=>setError(apiMessage(err)));},[]);
  async function update(p:any,patch:any){setError('');try{await api.put(`/saas/products/${p.id}`,patch);await load();}catch(e){setError(apiMessage(e));}}
  return <><PageHeader title="Produtos" subtitle="Catálogo comercial independente: Ponto Certo, Movyo e produtos futuros."/>
    {error&&<div className="commercial-toast error">{error}</div>}
    {rows.length===0?<Empty>Nenhum produto cadastrado.</Empty>:rows.map(p=>{
      const plans:ProductPlan[]=p.plans||[];
      const isMv=p.code==='MOVYO';
      const available=mvPlanLevels.filter(level=>!plans.some(plan=>plan.code===level.code));
      return <section className="panel" key={p.id}>
      <div className="commercial-panel-head"><div><h2>{p.name}</h2><span className="muted">{p.code} · {p.description}</span>{p.code==='MOVYO'&&!p.default_provider&&!p.default_payment_method&&<div className="muted">Recomendado: Efí + BolePix (HYBRID). A configuração só é salva quando a Efí estiver habilitada e com credenciais válidas.</div>}</div><Badge tone={p.active?'success':'warning'}>{p.active?'ACTIVE':'INACTIVE'}</Badge></div>
      <div className="form-grid">
        <label>Provedor padrão<select value={p.default_provider||''} onChange={e=>{const provider=e.target.value||null;const method=provider?(p.default_payment_method||(provider==='MERCADO_PAGO'?'BOLETO':'HYBRID')):null;void update(p,{defaultProvider:provider,defaultMethod:method});}}><option value="">Usar padrão global</option><option value="EFI">Efí</option><option value="CORA">Cora</option><option value="MERCADO_PAGO">Mercado Pago</option></select></label>
        <label>Método padrão<select disabled={!p.default_provider} value={p.default_payment_method||''} onChange={e=>{const method=e.target.value||null;void update(p,{defaultProvider:method?p.default_provider:null,defaultMethod:method});}}><option value="">Usar padrão global</option><option value="HYBRID">BolePix / Híbrido</option><option value="BOLETO">Boleto</option><option value="PIX">Pix</option></select></label>
        <label>Tolerância (dias)<input type="number" min={0} max={365} value={Number(p.default_grace_days??3)} onChange={e=>void update(p,{defaultGraceDays:Number(e.target.value)})}/></label>
        <label className="checkbox-row"><input type="checkbox" checked={Boolean(p.default_auto_block)} onChange={e=>void update(p,{defaultAutoBlock:e.target.checked})}/> Bloqueio automático após tolerância</label>
      </div>
      {isMv&&available.length>0&&<button type="button" onClick={()=>setEditing({productId:p.id,available,plan:{...available[0],priceMonthly:null,active:true}})}>+ Novo plano</button>}
      <div className="table-wrap"><DataTable><thead><tr><th>Plano</th><th>Código</th><th>Mensalidade</th><th>Status</th>{isMv&&<th>Ações</th>}</tr></thead><tbody>{plans.map(plan=><tr key={plan.id}><td>{plan.name}</td><td>{plan.code}</td><td>{Number(plan.price_monthly).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})}</td><td><Badge tone={plan.active?'success':'warning'}>{plan.active?'Ativo':'Inativo'}</Badge></td>{isMv&&<td><button type="button" aria-label={`Editar plano ${plan.name}`} onClick={()=>setEditing({productId:p.id,available,plan:{id:plan.id,code:plan.code,name:plan.name,priceMonthly:Number(plan.price_monthly),active:plan.active}})}>Editar</button></td>}</tr>)}</tbody></DataTable></div>
    </section>})}
    {editing&&<MvPlanEditor {...editing} close={()=>setEditing(null)} saved={()=>{
      setEditing(null);
      setError('');
      void load().catch(err=>setError(apiMessage(err)));
    }}/>}
  </>;
}
