import {useState} from "react";
import {createPortal} from "react-dom";
import {Icon} from "../components/Icon";
import {Modal} from "../components/Modal";
import {Field,ResourceState,useResource,download} from "./CommercialUi";
import {apiMessage,brDateTime} from "../utils";
import {auditArea,auditChanges,auditExecutionDetails,auditLabel,auditObject,auditValue} from "../audit-display";

type AuditRow = {
  id: number;
  created_at: string;
  tenant_name?: string;
  company_name?: string;
  user_name?: string;
  user_email?: string;
  user_id?: number;
  executor_role?: string;
  affected_name?: string;
  entity_type: string;
  entity_id?: number;
  affected_registration?: string;
  action: string;
  module?: string;
  result: string;
  before_data: unknown;
  after_data: unknown;
  details: unknown;
  ip_address?: string;
  user_agent?: string;
};

function auditActor(row: AuditRow) {
  return row.user_name || row.user_email || (row.user_id ? `Usuário #${row.user_id}` : "Sem usuário registrado");
}

function auditTarget(row: AuditRow) {
  return `${auditLabel(row.entity_type)}${row.entity_id ? ` #${row.entity_id}` : ""}${row.affected_registration ? ` · Matrícula ${row.affected_registration}` : ""}`;
}

function auditResult(row: AuditRow) {
  return <span className={`commercial-status status-${row.result.toLowerCase()}`}>
    {row.result === "SUCCESS" ? "Sucesso" : "Erro / negado"}
  </span>;
}

function auditModule(row: AuditRow) {
  return row.module ? auditLabel(row.module) : auditArea(auditObject(row.details).path) ?? "—";
}

export function AuditPage({global=false}:{global?:boolean}){
  const [page,setPage]=useState(1),[filters,setFilters]=useState<any>({range:"7d",start:"",end:"",userId:"",tenantId:"",companyId:"",module:"",action:"",result:"",entity:""}),[query,setQuery]=useState("&range=7d"),[error,setError]=useState("");
  const [selected, setSelected] = useState<AuditRow | null>(null);
  const url=global?"/saas/audit":"/audit";const r=useResource(`${url}?page=${page}${query}`);
  function apply(){setPage(1);setQuery("&"+new URLSearchParams(Object.fromEntries(Object.entries(filters).filter(([,v])=>v).map(([k,v])=>[k,String(v)]))).toString());}
  return <><div className="commercial-heading"><div><span className="commercial-kicker">Governança</span><h1>{global?"Auditoria SaaS":"Auditoria de Usuários"}</h1><p>Trilha administrativa separada dos Logs do Sistema. Retenção de 12 meses e exportação dos 10.000 registros mais recentes do filtro.</p></div></div>
    <form className="commercial-filters audit-filters" onSubmit={e=>{e.preventDefault();apply();}}>
      <Field label="Período rápido"><select value={filters.range} onChange={e=>setFilters({...filters,range:e.target.value,start:"",end:""})}><option value="">Personalizado</option><option value="24h">Últimas 24 horas</option><option value="7d">Últimos 7 dias</option><option value="30d">Últimos 30 dias</option><option value="90d">Últimos 90 dias</option></select></Field>
      <Field label="Data inicial"><input type="date" value={filters.start} onChange={e=>setFilters({...filters,start:e.target.value,range:""})}/></Field>
      <Field label="Data final"><input type="date" value={filters.end} onChange={e=>setFilters({...filters,end:e.target.value,range:""})}/></Field>
      <Field label="ID do usuário"><input type="number" min="1" value={filters.userId} onChange={e=>setFilters({...filters,userId:e.target.value})}/></Field>
      {global&&<Field label="ID do cliente"><input type="number" min="1" value={filters.tenantId} onChange={e=>setFilters({...filters,tenantId:e.target.value})}/></Field>}
      <Field label="ID da empresa"><input type="number" min="1" value={filters.companyId} onChange={e=>setFilters({...filters,companyId:e.target.value})}/></Field>
      <Field label="Módulo"><input value={filters.module} onChange={e=>setFilters({...filters,module:e.target.value})}/></Field>
      <Field label="Ação"><input value={filters.action} onChange={e=>setFilters({...filters,action:e.target.value})}/></Field>
      <Field label="Resultado"><select value={filters.result} onChange={e=>setFilters({...filters,result:e.target.value})}><option value="">Todos</option><option value="SUCCESS">Sucesso</option><option value="ERROR">Erro / negado</option></select></Field>
      <Field label="Entidade"><input value={filters.entity} onChange={e=>setFilters({...filters,entity:e.target.value})}/></Field>
      <button className="primary audit-filter-button"><Icon name="search" size={15}/>Filtrar</button>
    </form>
    <div className="commercial-toolbar"><div><strong>Exportar resultados</strong><span>Respeita os filtros aplicados acima</span></div><div>{[["csv","CSV"],["xlsx","XLSX"],["pdf","PDF"]].map(([format,label])=><button className="secondary" key={format} type="button" onClick={()=>download(`${url}?format=${format}${query}`,`auditoria.${format}`).catch(e=>setError(apiMessage(e)))}>Exportar {label}</button>)}</div></div>
    {error&&<p role="alert" className="error">{error}</p>}
    <ResourceState resource={r}>{r.data?.items.length ? (
      <section className="commercial-panel table-panel">
        <div className="table-scroll">
          <table className="audit-list">
            <thead><tr>{["Data e hora","Quem fez","Quem ou o que foi afetado","Ação","Resultado","Detalhes"].map(h=><th key={h}>{h}</th>)}</tr></thead>
            <tbody>{r.data.items.map((row: AuditRow) => (
              <tr key={row.id}>
                <td>{brDateTime(row.created_at)}<small>{[...new Set([row.tenant_name, row.company_name].filter(Boolean))].join(" · ")}</small></td>
                <td>
                  <strong>{auditActor(row)}</strong>
                  <small>{[row.user_email !== row.user_name && row.user_name && row.user_email, row.executor_role && auditLabel(row.executor_role)].filter(Boolean).join(" · ")}</small>
                </td>
                <td>
                  {row.affected_name && <strong>{row.affected_name}</strong>}
                  <small>{auditTarget(row)}</small>
                </td>
                <td><strong>{auditLabel(row.action)}</strong><small>{auditModule(row)}</small></td>
                <td>{auditResult(row)}</td>
                <td><button type="button" className="secondary" onClick={() => setSelected(row)}>Ver detalhes</button></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </section>
    ) : <div className="commercial-empty"><div className="commercial-empty-icon"><Icon name="audit" size={24}/></div><strong>Nenhum registro encontrado</strong><p>Não existem eventos administrativos para o período e filtros informados.</p></div>}
      <div className="commercial-pagination"><button className="secondary" disabled={page===1} onClick={()=>setPage(page-1)}>← Anterior</button><span>Página <strong>{page}</strong> de <strong>{r.data?.pages||1}</strong> · {r.data?.total||0} registros</span><button className="secondary" disabled={page>=r.data?.pages} onClick={()=>setPage(page+1)}>Próxima →</button></div>
    </ResourceState>
    {selected && createPortal(<AuditDetails row={selected} onClose={() => setSelected(null)} />, document.body)}
  </>;
}
function AuditDetails({row, onClose}: {row: AuditRow; onClose: () => void}) {
  const changes = auditChanges(row.before_data, row.after_data);
  const details = auditExecutionDetails(row.details);
  return <Modal title="Detalhes da auditoria" wide protectChanges={false} onClose={onClose}>
    <div className="audit-detail">
    <header className="audit-detail-header">
      <div>
        <h3>{auditLabel(row.action)}</h3>
        <p>{brDateTime(row.created_at)} · {auditModule(row)}</p>
      </div>
      {auditResult(row)}
    </header>
    <dl className="audit-detail-grid">
      <div><dt>Quem fez</dt><dd>{auditActor(row)}
        {row.user_email && row.user_email !== auditActor(row) && <small>{row.user_email}</small>}
        {row.executor_role && <small>{auditLabel(row.executor_role)}</small>}
      </dd></div>
      <div><dt>Quem ou o que foi afetado</dt><dd>{row.affected_name || auditTarget(row)}
        {row.affected_name && <small>{auditTarget(row)}</small>}
        {row.company_name && row.company_name !== row.affected_name && <small>{row.company_name}</small>}
      </dd></div>
    </dl>
    <section aria-label="O que mudou">
    <h3>O que mudou</h3>
    {changes.length ? (
      <div className="table-scroll">
      <table aria-label="Valores registrados antes e depois">
        <thead><tr><th>Campo</th><th>Antes</th><th>Depois</th></tr></thead>
        <tbody>{changes.map(change => (
          <tr key={change.key}><th scope="row">{change.label}</th>
            <td>{auditValue(change.before, change.key)}</td>
            <td>{auditValue(change.after, change.key)}</td>
          </tr>
        ))}</tbody>
      </table>
      </div>
    ) : <p>Nenhuma alteração de campo registrada.</p>}
    </section>
    {details.length > 0 && <section aria-label="Informações da execução">
      <h3>Informações da execução</h3>
      <dl className="audit-detail-grid">{details.map(({ key, label, value }) => (
        <div key={key}><dt>{label}</dt><dd>{value}</dd></div>
      ))}</dl>
    </section>}
    <details><summary>Dados técnicos</summary>
      <pre className="commercial-json">{JSON.stringify({
        antes: auditObject(row.before_data), depois: auditObject(row.after_data),
        detalhes: auditObject(row.details), ip: row.ip_address, navegador: row.user_agent,
      }, null, 2)}</pre>
    </details>
    <div className="form-actions"><button type="button" className="secondary" onClick={onClose}>Fechar</button></div>
    </div>
  </Modal>;
}
