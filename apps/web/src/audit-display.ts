import { brDate, brDateTime, minutesToHHMM } from "./utils";

const labels: Record<string, string> = {
  CREATE: "Cadastro", UPDATE: "Alteração", DELETE: "Exclusão",
  DEACTIVATE: "Desativação", ACCESS_DENIED: "Acesso negado", REVIEW: "Solicitação analisada",
  REQUEST_ERROR: "Falha ao processar a solicitação", request: "Solicitação",
  FACE_PHOTO_SAVE: "Foto facial salva", FACE_PHOTO_REMOVE: "Foto facial removida",
  OCCURRENCE_CREATE: "Ocorrência cadastrada", OCCURRENCE_DELETE: "Ocorrência excluída",
  OCCURRENCE_REPROCESS: "Ocorrência reprocessada",
  MANUAL_CREATE: "Marcação manual adicionada",
  OVERTIME_IGNORE: "Hora extra ignorada", OVERTIME_RESTORE: "Hora extra restaurada",
  NOVEMBER_BREAK_REPROCESS: "Reprocessamento de novembro",
  EXPORT: "Exportação", monthly_reports: "Espelhos de ponto", "/reports": "Relatórios",
  "/calculations": "Cálculos de jornada", calculations: "Cálculos de jornada",
  calculated_days: "Dias de jornada calculados", overtime_minutes: "Horas extras",
  break_deducted_minutes: "Intervalos descontados", start: "Data inicial", end: "Data final",
  calculatedDays: "Dias de jornada calculados", overtimeMinutes: "Horas extras",
  breakDeductedMinutes: "Intervalos descontados", settingsUpdated: "Cadastros ajustados",
  employees: "Funcionários no período", processed: "Dias processados",
  settings_updated: "Cadastros ajustados", employeeCount: "Funcionários selecionados",
  employee: "Funcionário", time_entry: "Marcação", employee_overtime: "Hora extra",
  absence: "Ocorrência", company: "Empresa", supervisor: "Supervisor", user: "Usuário",
  time_adjustment: "Solicitação de ajuste", note: "Justificativa",
  PENDING: "Pendente", APPROVED: "Aprovado", REJECTED: "Rejeitado",
  employeeId: "ID do funcionário", employee_id: "ID do funcionário",
  startDate: "Data inicial", endDate: "Data final", startTime: "Hora inicial",
  endTime: "Hora final", workDate: "Data de trabalho", reason: "Motivo",
  name: "Nome", status: "Situação", type: "Tipo", active: "Ativo",
  path: "Área do sistema", errorName: "Tipo de erro", errorCode: "Causa técnica",
  message: "O que aconteceu", requiredPermission: "Permissão necessária",
  method: "Operação", code: "Código", error: "Erro", success: "Sucesso",
  tenantId: "ID do cliente", companyId: "ID da empresa", userId: "ID do usuário",
  groupId: "ID do grupo", workScheduleId: "ID da jornada", workLocationIds: "Locais de trabalho",
  registrationNumber: "Matrícula", admissionDate: "Data de admissão",
  birthDate: "Data de nascimento", baseSalary: "Salário-base",
  positionName: "Cargo", departmentName: "Departamento", accessEmail: "E-mail de acesso",
  autoDeductScheduledBreak: "Descontar intervalo previsto", biometricExempt: "Dispensa de biometria",
  createdAt: "Data de criação", updatedAt: "Última atualização", createdByUserId: "ID de quem cadastrou",
  permissions: "Permissões por módulo", sensitivePermissions: "Operações sensíveis",
  enrolled: "Foto cadastrada", destination: "Destino",
  excusedMinutes: "Horas abonadas", originalErrorAuditId: "Registro do erro original",
  pointsText: "Marcações", expectedMinutes: "Carga prevista", workedMinutes: "Horas trabalhadas",
  normalMinutes: "Horas normais", lateMinutes: "Atrasos", absenceMinutes: "Faltas",
  timeBankMinutes: "Saldo do banco de horas",
  absences: "Ocorrências", dashboard: "Visão geral", companies: "Empresas",
  controlid: "Equipamentos Control iD", "control-id": "Equipamentos Control iD",
  points: "Marcações", "time-entries": "Marcações", occurrences: "Ocorrências",
  reports: "Relatórios", schedules: "Escalas e jornadas", locations: "Locais de trabalho",
  adjustments: "Solicitações de ajuste", settings: "Configurações", team: "Supervisores",
  face: "Validação facial", auth: "Acesso ao sistema", devices: "Dispositivos",
  audit: "Auditoria", logs: "Logs do sistema", automation: "Automações", groups: "Grupos",
  saas: "Administração SaaS", autopoint: "AutoPonto", work_schedule: "Jornada",
  work_location: "Local de trabalho", employee_group: "Grupo de funcionários",
  financial_charge: "Cobrança", tenant: "Cliente SaaS", proposal: "Proposta", contract: "Contrato",
  MANUAL_PAYMENT: "Baixa manual de boleto", CANCEL: "Cancelamento", REISSUE: "Reemissão",
  SEND_EMAIL: "Envio de e-mail", ACTIVATE: "Ativação", ARCHIVE: "Arquivamento",
  UPDATE_STATUS: "Alteração de situação", RESET_ADMIN_PASSWORD: "Redefinição da senha do administrador",
  SUPER_ADMIN: "Administrador SaaS", TENANT_ADMIN: "Master da empresa",
  RH: "RH", GESTOR: "Gestor", SUPERVISOR: "Supervisor", FUNCIONARIO: "Funcionário",
  SUCCESS: "Sucesso", ERROR: "Erro", ACTIVE: "Ativo", INACTIVE: "Inativo",
  ENABLED: "Habilitado", DISABLED: "Desabilitado", SUSPENDED: "Suspenso", CANCELED: "Cancelado",
  DECLARACAO: "Declaração", ATESTADO: "Atestado", FERIAS: "Férias", ABONO: "Abono",
  AFASTAMENTO: "Afastamento", LICENCA: "Licença", OUTRO: "Outro",
  CLOCK_IN: "Entrada", CLOCK_OUT: "Saída", BREAK_IN: "Retorno do intervalo", BREAK_OUT: "Saída para intervalo",
  "employees.privateData": "Editar salário-base e data de nascimento",
  "reports.export": "Exportar relatórios", "audit.view": "Consultar auditoria",
  "points.adjust": "Ajustar marcações", "adjustments.approve": "Aprovar ou rejeitar ajustes",
  "overtime.manage": "Gerenciar horas extras", "whatsapp.manage": "Gerenciar WhatsApp",
  SUPER_ADMIN_OPERATIONAL_BLOCK: "A operação exige acesso pelo painel da empresa",
  WARN_DATA_TRUNCATED: "Valor recusado pelo banco de dados",
  ER_DUP_ENTRY: "Registro duplicado", ER_LOCK_DEADLOCK: "Conflito entre operações simultâneas",
  ER_LOCK_WAIT_TIMEOUT: "Tempo de espera pelo banco excedido",
  ER_NO_REFERENCED_ROW_2: "Registro relacionado não encontrado",
  ER_ROW_IS_REFERENCED_2: "Registro vinculado a outra informação",
};

function knownLabel(value: string) {
  return Object.prototype.hasOwnProperty.call(labels, value) ? labels[value] : undefined;
}

export function auditLabel(value: string | null | undefined): string {
  if (!value) return "—";
  const label = knownLabel(value) ?? knownLabel(value.replace(/^\//, ""))
    ?? knownLabel(value.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase()));
  if (label) return label;
  return value.replace(/^\//, "").replace(/[_-]/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2").toLocaleLowerCase("pt-BR")
    .replace(/^./, (letter) => letter.toLocaleUpperCase("pt-BR"));
}

export function auditObject(value: unknown): Record<string, unknown> {
  if (typeof value === "string") {
    try { value = JSON.parse(value); } catch { return { dados: value }; }
  }
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}

export function auditChanges(before: unknown, after: unknown) {
  const previous = auditObject(before);
  const current = auditObject(after);
  const keys = after == null ? Object.keys(previous) : Object.keys(current);
  return keys.filter((key) => JSON.stringify(previous[key]) !== JSON.stringify(current[key]))
    .map((key) => ({ key, label: auditLabel(key), before: previous[key], after: current[key] }));
}

export function auditValue(value: unknown, field?: string): string {
  if (value == null || value === "") return "—";
  if (typeof value === "boolean") return value ? "Sim" : "Não";
  if (Array.isArray(value)) return value.map((item) => auditValue(item, field)).join(", ") || "—";
  if (typeof value === "object") return Object.entries(value)
    .map(([key, item]) => `${auditLabel(key)} · ${auditValue(item, key)}`).join("\n") || "—";
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return brDate(value);
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(value)) return brDateTime(value);
  if (field && /minutes$/i.test(field) && /^-?\d+$/.test(String(value))) {
    return `${minutesToHHMM(Number(value))} h`;
  }
  if (typeof value === "number" && field &&
    /^(calculatedDays|calculated_days|employees|processed|settingsUpdated|settings_updated|employeeCount)$/.test(field)) {
    return value.toLocaleString("pt-BR");
  }
  if (typeof value === "string" && field) {
    if (["status", "type", "role", "result", "requiredPermission"].includes(field)) return knownLabel(value) ?? value;
    if (value === "[REDACTED]") return "Informação protegida";
    if (field === "reason" && value === "SUPER_ADMIN_OPERATIONAL_BLOCK") return labels[value];
    if (value === "none" || value === "read" || value === "write") {
      return { none: "Sem acesso", read: "Consultar", write: "Consultar e alterar" }[value];
    }
  }
  return String(value);
}

export function auditArea(path: unknown) {
  if (typeof path !== "string") return;
  const module = /^(?:\/api)?\/([^/?]+)/.exec(path)?.[1];
  return module ? knownLabel(module) : undefined;
}

export function auditExecutionDetails(data: unknown) {
  const details = auditObject(data);
  const { path, errorName, errorCode, message, ...other } = details;
  const entries = Object.entries(other).map(([key, value]) => ({
    key, label: key === "status" && typeof value === "number" ? "Código da resposta" : auditLabel(key),
    value: auditValue(value, key),
  }));
  const area = auditArea(path);
  if (area) entries.unshift({ key: "path", label: labels.path, value: area });
  if (errorCode != null || errorName != null || message != null) {
    let explanation = typeof message === "string" ? message : "A solicitação retornou uma falha.";
    if ((errorCode != null || errorName != null) && Number(other.status) >= 500) {
      explanation = "O sistema retornou uma falha ao processar a solicitação.";
    }
    if (typeof errorCode === "string" && errorCode.startsWith("ER_")) {
      explanation = knownLabel(errorCode) ?? "O banco de dados não conseguiu concluir a operação.";
    }
    if (errorCode === "WARN_DATA_TRUNCATED") {
      explanation = area === "Ocorrências" && typeof message === "string" && /column ['`"]status['`"]/.test(message)
        ? "O banco de dados recusou a situação usada no recálculo do espelho de ponto."
        : "O banco de dados recusou um valor durante o processamento.";
    } else if (typeof message === "string" && /^(Request failed with status code|Internal Server Error|Unexpected error|Network Error|Validation failed|Invalid input)/i.test(message)) {
      explanation = "O sistema retornou uma falha ao processar a solicitação.";
    }
    entries.push({ key: "message", label: labels.message, value: explanation });
  }
  return entries;
}
