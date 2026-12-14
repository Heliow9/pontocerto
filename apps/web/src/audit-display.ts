import { brDate, minutesToHHMM } from "./utils";

const labels: Record<string, string> = {
  CREATE: "Cadastro", UPDATE: "Alteração", DELETE: "Exclusão",
  DEACTIVATE: "Desativação", ACCESS_DENIED: "Acesso negado", REVIEW: "Solicitação analisada",
  FACE_PHOTO_SAVE: "Foto facial salva", FACE_PHOTO_REMOVE: "Foto facial removida",
  OCCURRENCE_CREATE: "Ocorrência cadastrada", OCCURRENCE_DELETE: "Ocorrência excluída",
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
};

export function auditLabel(value: string | null | undefined): string {
  if (!value) return "—";
  if (Object.prototype.hasOwnProperty.call(labels, value)) return labels[value];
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
  if (field && /minutes$/i.test(field) && /^-?\d+$/.test(String(value))) {
    return `${minutesToHHMM(Number(value))} h`;
  }
  if (typeof value === "number" && field &&
    /^(calculatedDays|calculated_days|employees|processed|settingsUpdated|settings_updated|employeeCount)$/.test(field)) {
    return value.toLocaleString("pt-BR");
  }
  return typeof value === "string" && /^(PENDING|APPROVED|REJECTED)$/.test(value)
    ? labels[value] : String(value);
}
