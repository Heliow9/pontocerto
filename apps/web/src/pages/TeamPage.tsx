import {useState} from "react";
import {api} from "../api";
import {Modal} from "../components/Modal";
import {Badge, Empty, PageHeader} from "../components/Ui";
import {DataTable} from "../components/DataTable";
import {Field,modules,SaveForm,ResourceState,useResource} from "./CommercialUi";
const sensitive:Record<string,string>={"whatsapp.manage":"Gerenciar WhatsApp","overtime.manage":"Gerenciar horas extras","reports.export":"Exportar relatórios","points.adjust":"Ajustar marcações","adjustments.approve":"Aprovar/rejeitar ajustes","audit.view":"Consultar auditoria","employees.privateData":"Editar salário-base e data de nascimento (requer Funcionários → Consultar e alterar)"};
export function TeamPage() {
  const r = useResource("/team");
  const [form, setForm] = useState<any>(null);
  const [search, setSearch] = useState("");
  const empty = () => ({
    name: "", email: "", password: "", active: true,
    permissions: Object.fromEntries(Object.keys(modules).map(key => [key, "none"])),
    sensitivePermissions: {},
  });
  const supervisors: any[] = r.data ?? [];
  const query = search.trim().toLocaleLowerCase("pt-BR");
  const visible = supervisors.filter(user => `${user.name} ${user.email}`.toLocaleLowerCase("pt-BR").includes(query));
  const active = supervisors.filter(user => user.active).length;

  return <>
    <PageHeader title="Supervisores"
      subtitle="Defina quais módulos e operações cada supervisor pode acessar."
      action={<button className="primary" onClick={() => setForm(empty())}>Novo supervisor</button>}
    />
    <ResourceState resource={r}>
      <section className="panel">
        <div className="panel-title">
          <div>
            <h2>Equipe de supervisão</h2>
            <p>{supervisors.length} cadastrados · {active} ativos · {supervisors.length - active} desativados</p>
          </div>
          <label>Buscar supervisor
            <input type="search" placeholder="Nome ou e-mail" value={search} onChange={event => setSearch(event.target.value)} />
          </label>
        </div>
        {visible.length === 0 ? (
          <Empty>{query ? "Nenhum supervisor corresponde à busca." : "Nenhum supervisor cadastrado."}</Empty>
        ) : (
          <div className="table-wrap">
            <DataTable>
              <thead><tr><th>Supervisor</th><th>Status</th><th>Permissões</th></tr></thead>
              <tbody>{visible.map(user => (
                <tr key={user.id}>
                  <td><strong>{user.name}</strong><div className="muted">{user.email}</div></td>
                  <td><Badge tone={user.active ? "success" : "neutral"}>{user.active ? "Ativo" : "Desativado"}</Badge></td>
                  <td><button className="secondary" onClick={() => setForm({
                    ...user, active: Boolean(user.active), password: "",
                    permissions: { ...empty().permissions, ...user.permissions },
                    sensitivePermissions: user.sensitivePermissions || {},
                  })}>Editar permissões</button></td>
                </tr>
              ))}</tbody>
            </DataTable>
          </div>
        )}
      </section>
    </ResourceState>
    {form&&<Modal title={form.id?"Editar supervisor":"Novo supervisor"} onClose={()=>setForm(null)} wide><SaveForm onSave={async()=>{const d={...form,password:form.password||undefined};if(form.id)await api.put(`/team/${form.id}`,d);else await api.post("/team",d);setForm(null);await r.reload();}}><div className="commercial-grid">{["name","email","password"].map(k=><Field key={k} label={k==="name"?"Nome":k==="email"?"E-mail":form.id?"Nova senha (vazio mantém a atual)":"Senha inicial"}><input type={k==="password"?"password":k==="email"?"email":"text"} required={k!=="password"||!form.id} minLength={k==="password"?8:undefined} value={form[k]} onChange={e=>setForm({...form,[k]:e.target.value})} autoComplete={k==="password"?"new-password":"off"}/></Field>)}</div><label><input type="checkbox" checked={form.active} onChange={e=>setForm({...form,active:e.target.checked})}/>Acesso ativo</label><h2>Permissões por módulo</h2><p>Sem configuração explícita, o Supervisor fica sem acesso.</p><div className="commercial-grid">{Object.entries(modules).map(([k,l])=><Field key={k} label={l}><select value={form.permissions[k]||"none"} onChange={e=>setForm({...form,permissions:{...form.permissions,[k]:e.target.value}})}><option value="none">Sem acesso</option><option value="read">Consultar</option><option value="write">Consultar e alterar</option></select></Field>)}</div><h2>Operações sensíveis</h2><div className="commercial-features">{Object.entries(sensitive).map(([k,l])=><label key={k}><input type="checkbox" checked={form.sensitivePermissions?.[k]===true} onChange={e=>setForm({...form,sensitivePermissions:{...(form.sensitivePermissions||{}),[k]:e.target.checked}})}/>{l}</label>)}</div></SaveForm></Modal>}
  </>;
}
