import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Modal } from "./Modal";

const companySteps = [
  { page: "dashboard", title: "Veja quem ainda não bateu ponto", description: "Na Visão geral, abra Sem batida hoje para ver quem já deveria ter iniciado a jornada e ainda não registrou ponto.", href: "#dashboard" },
  { page: "employees", title: "Cadastre a data de nascimento", description: "Em Funcionários, abra um cadastro novo ou edite um existente. Preencha Data de nascimento e salve. O campo é opcional.", href: "#employees" },
  { page: "occurrences", title: "Registre uma justificativa", description: "Em Ocorrências, atestados e férias usam dias completos. Declarações usam uma data e um intervalo de horas. Informe uma observação para auditoria.", href: "#occurrences" },
  { page: "reports", title: "Confira o espelho mensal", description: "Em Relatórios, escolha o funcionário e o período. A coluna Abonadas mostra o tempo justificado. Quem tem acesso de alteração pode usar Reprocessar período.", href: "#reports" },
  { page: "audit", title: "Acompanhe as alterações", description: "Em Auditoria de Usuários, veja quem fez a ação, quem foi afetado e os valores de antes e depois.", href: "#audit" },
];

const saasSteps = [
  { page: "finance-charges", title: "Acompanhe as cobranças", description: "Em Cobranças, use Dar baixa no boleto para registrar um recebimento confirmado por outro meio. Informe a data e a justificativa. O sistema consulta o banco e cancela o boleto antes da baixa.", href: "#saas/finance-charges" },
  { page: "audit", title: "Consulte a auditoria", description: "Em Auditoria SaaS, filtre pelo período, cliente ou ação e abra os detalhes para conferir o registro.", href: "#saas/audit" },
];

export function FirstAccessGuide({ userId, role, allowedPages }: {
  userId: number;
  role: string;
  allowedPages?: string[];
}) {
  const key = `pc_first_access_2026_12_v2:${userId}`;
  const steps = role === "SUPER_ADMIN"
    ? saasSteps
    : companySteps.filter(step => allowedPages?.includes(step.page)
      && (step.page !== "employees" || ["TENANT_ADMIN", "RH"].includes(role)));
  const [index, setIndex] = useState<number | null>(null);
  const hasSteps = steps.length > 0;

  useEffect(() => {
    if (!hasSteps) return;
    try {
      if (!localStorage.getItem(key)) setIndex(0);
    } catch {
      // O guia permanece disponível pelo botão quando o navegador bloqueia o armazenamento.
    }
  }, [hasSteps, key]);

  function close() {
    setIndex(null);
    try { localStorage.setItem(key, "seen"); } catch { /* armazenamento indisponível */ }
  }

  if (!hasSteps) return null;
  const current = index === null ? null : Math.min(index, steps.length - 1);
  const step = current === null ? null : steps[current];
  return <>
    <button type="button" className="ghost" onClick={() => setIndex(0)}>Novidades</button>
    {step && current !== null && createPortal(<Modal title="Novidades do PontoCerto" onClose={close} protectChanges={false}>
      <div className="page-guide">
        <div aria-live="polite">
          <p className="muted">Passo {current + 1} de {steps.length}</p>
          <progress aria-label="Progresso do guia" value={current + 1} max={steps.length} />
          <h3>{step.title}</h3>
          <p>{step.description}</p>
        </div>
        <a className="secondary" href={step.href} onClick={close}>Abrir {step.page === "employees" ? "Funcionários" : "esta tela"}</a>
        <div className="form-actions">
          <button type="button" className="ghost" onClick={close}>Fechar guia</button>
          {current > 0 && <button type="button" className="secondary" onClick={() => setIndex(current - 1)}>Voltar</button>}
          <button type="button" className="primary" onClick={() => current + 1 === steps.length ? close() : setIndex(current + 1)}>
            {current + 1 === steps.length ? "Concluir" : "Próximo"}
          </button>
        </div>
      </div>
    </Modal>, document.body)}
  </>;
}
