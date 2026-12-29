import {formatCurrencyBRL as brl} from '../utils/masks';

export const tiers = [
  {label:'Até R$ 100 mil', extra:7000},
  {label:'Acima de R$ 100 mil até R$ 500 mil', extra:10000},
  {label:'Acima de R$ 500 mil até R$ 1 milhão', extra:13901},
  {label:'Acima de R$ 1 milhão até R$ 3 milhões', extra:18000},
];

export function monthly(base:number, tier:number) {
  if (tier === -1) return Number(base);
  if (!tiers[tier]) return null;
  return (Math.round(Number(base)*100)+tiers[tier].extra)/100;
}

export function MvPricing({base,tier,change}:{base:number;tier:number;change:(tier:number,price:number|null)=>void}) {
  const total=monthly(base,tier);
  const select=(value:number)=>change(value,monthly(base,value));
  return <div className="mv-options span-2">
    <label className="checkbox-row"><input type="checkbox" checked={tier>=0} onChange={e=>select(e.target.checked?0:-1)}/> Incluir NFC-e</label>
    {tier>=0&&<label>Faturamento mensal<select value={tier} onChange={e=>select(Number(e.target.value))}>
      {tiers.map((t,i)=><option key={i} value={i}>{t.label}</option>)}<option value={tiers.length}>Acima de R$ 3 milhões · Sob consulta</option>
    </select></label>}
    <strong aria-live="polite">{total==null?'Sob consulta · informe o valor negociado':brl(total)+' / mês'}</strong>
  </div>;
}