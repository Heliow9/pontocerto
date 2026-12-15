import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Modal } from "./Modal";

type GuideStep = {
  page: string;
  title: string;
  description?: string;
  instructions?: string[];
  href: string;
  linkLabel?: string;
  requiresReportExport?: boolean;
  requiresFaceEnrollment?: boolean;
  roles?: string[];
};

const companySteps: GuideStep[] = [
  { page: "dashboard", title: "Veja quem ainda não bateu ponto", description: "Na Visão geral, abra Sem batida hoje para ver quem já deveria ter iniciado a jornada e ainda não registrou ponto.", href: "#dashboard" },
  { page: "employees", title: "Cadastre a data de nascimento", description: "Em Funcionários, abra um cadastro novo ou edite um existente. Preencha Data de nascimento e salve. O campo é opcional.", href: "#employees", roles: ["TENANT_ADMIN", "RH"] },
  {
    page: "employees",
    title: "Cadastre uma foto para o iDFace",
    href: "#employees",
    requiresFaceEnrollment: true,
    instructions: [
      "Em Funcionários, abra Editar no cadastro da pessoa.",
      "Na seção Foto para o iDFace, clique em Tirar foto ou Selecionar imagem. Use uma foto frontal, em JPG ou PNG, de até 5 MB.",
      "Clique em Salvar foto. Com o iDFace configurado para a empresa, a imagem entra na fila e o próprio relógio faz o reconhecimento facial.",
      "Em Equipamentos Control iD, quem tem acesso ao módulo pode acompanhar a sincronização.",
    ],
  },
  {
    page: "team",
    title: "Libere salário-base e data de nascimento para um supervisor",
    href: "#team",
    linkLabel: "Abrir Supervisores",
    roles: ["TENANT_ADMIN"],
    instructions: [
      "Entre com o perfil Master da Empresa. Em Supervisores, clique em Editar permissões ao lado da pessoa.",
      "Em Permissões por módulo, defina Funcionários como Consultar e alterar.",
      "Em Operações sensíveis, marque Editar salário-base e data de nascimento e clique em Salvar.",
      "Peça ao supervisor para sair e entrar novamente. Os campos ficam disponíveis ao editar o cadastro de funcionários da empresa dele.",
    ],
  },
  { page: "occurrences", title: "Registre uma justificativa", description: "Em Ocorrências, atestados e férias usam dias completos. Declarações usam uma data e um intervalo de horas. Informe uma observação para auditoria.", href: "#occurrences" },
  { page: "reports", title: "Confira o espelho mensal", description: "Em Relatórios, escolha o funcionário e o período. A coluna Abonadas mostra o tempo justificado. Quem tem acesso de alteração pode usar Reprocessar período.", href: "#reports" },
  {
    page: "reports",
    title: "Baixe os espelhos em lote",
    href: "#reports",
    linkLabel: "Abrir Relatórios",
    requiresReportExport: true,
    instructions: [
      "Em Relatórios → Espelho mensal, informe o início e o fim do período.",
      "Clique em Baixar PDF em lote.",
      "Marque os funcionários que deseja incluir ou clique em Selecionar todos.",
      "Clique em Gerar e baixar PDF para receber todos os espelhos selecionados em um único arquivo.",
    ],
  },
  {
    page: "audit",
    title: "Consulte os detalhes da auditoria",
    href: "#audit",
    linkLabel: "Abrir Auditoria",
    instructions: auditInstructions("Auditoria de Usuários", "o período"),
  },
];

function auditInstructions(screen: string, filters: string) {
  return [
    `Em ${screen}, filtre por ${filters} para localizar o registro.`,
    "Clique em Ver detalhes na linha do registro.",
    "No modal, confira quem fez a ação, quem foi afetado, o resultado e os valores de antes e depois, quando disponíveis.",
  ];
}

const saasSteps: GuideStep[] = [
  { page: "finance-charges", title: "Acompanhe as cobranças", description: "Em Cobranças, use Dar baixa no boleto para registrar um recebimento confirmado por outro meio. Informe a data e a justificativa. O sistema consulta o banco e cancela o boleto antes da baixa.", href: "#saas/finance-charges" },
  {
    page: "audit",
    title: "Consulte os detalhes da auditoria",
    href: "#saas/audit",
    linkLabel: "Abrir Auditoria SaaS",
    instructions: auditInstructions("Auditoria SaaS", "período, cliente ou ação"),
  },
];

export function FirstAccessGuide({ userId, role, allowedPages, canExportReports, canEnrollFace }: {
  userId: number;
  role: string;
  allowedPages?: string[];
  canExportReports?: boolean;
  canEnrollFace?: boolean;
}) {
  const version = role === "SUPER_ADMIN" ? "v3" : "v4";
  const key = `pc_first_access_2026_12_${version}:${userId}`;
  const steps = role === "SUPER_ADMIN"
    ? saasSteps
    : companySteps.filter(step => allowedPages?.includes(step.page)
      && (!step.requiresReportExport || canExportReports)
      && (!step.requiresFaceEnrollment || canEnrollFace)
      && (!step.roles || step.roles.includes(role)));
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
          {step.description && <p>{step.description}</p>}
          {step.instructions && <ol role="list">
            {step.instructions.map((instruction, position) =>
              <li key={instruction}><span aria-hidden="true">{position + 1}</span><p>{instruction}</p></li>,
            )}
          </ol>}
        </div>
        <a className="secondary" href={step.href} onClick={close}>
          {step.linkLabel ?? (step.page === "employees" ? "Abrir Funcionários" : "Abrir esta tela")}
        </a>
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
