import { useEffect, useState } from "react";
import { api } from "../api";
import { apiMessage, brDate } from "../utils";
import { Modal } from "./Modal";

type BatchEmployee = {
  id: number;
  name: string;
  company_name: string;
  registration_number: string | null;
};

export function MonthlyReportBatchDialog({ start, end, onClose }: {
  start: string;
  end: string;
  onClose: () => void;
}) {
  const [employees, setEmployees] = useState<BatchEmployee[] | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    api.get<BatchEmployee[]>("/reports/monthly-batch/export-options", { signal: controller.signal })
      .then(({ data }) => setEmployees(data))
      .catch((err) => {
        if (!controller.signal.aborted) setError(apiMessage(err));
      });
    return () => controller.abort();
  }, [attempt]);

  const normalize = (value: string) => value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const term = normalize(query.trim());
  const visible = employees?.filter((employee) =>
    normalize([employee.name, employee.registration_number, employee.company_name].join(" ")).includes(term),
  ) ?? [];

  async function download() {
    if (!selected.size || busy) return;
    setBusy(true);
    setError("");
    try {
      const { data } = await api.post<Blob>("/reports/monthly-batch/export", {
        start,
        end,
        employeeIds: [...selected],
      }, { responseType: "blob", timeout: 120000 });
      const url = URL.createObjectURL(data);
      const link = document.createElement("a");
      link.href = url;
      link.download = `espelhos-ponto-${start}-${end}.pdf`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      onClose();
    } catch (err) {
      let response: { message?: string } | undefined;
      const body = (err as { response?: { data?: unknown } }).response?.data;
      if (body instanceof Blob && body.type.includes("json")) {
        response = await body.text().then(JSON.parse).catch(() => undefined);
      }
      setError(response?.message || "Não foi possível gerar o PDF em lote. Tente novamente.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Baixar espelhos em lote" onClose={onClose} protectChanges={false}>
      <div className="monthly-batch" aria-busy={busy}>
        <p>Marque quem deve entrar no PDF de {brDate(start)} a {brDate(end)}.</p>
        {error && <p role="alert" className="error">{error}</p>}
        {!employees && !error && <p role="status">Carregando funcionários…</p>}
        {!employees && error && (
          <button className="secondary" onClick={() => { setError(""); setAttempt(attempt + 1); }}>
            Tentar novamente
          </button>
        )}
        {employees?.length === 0 && <p>Nenhum funcionário ativo disponível.</p>}
        {!!employees?.length && (
          <>
            <label>
              Buscar por nome, matrícula ou empresa
              <input type="search" disabled={busy} value={query} onChange={(event) => setQuery(event.target.value)} />
            </label>
            <div className="monthly-batch-actions">
              <button className="secondary" disabled={busy || selected.size === employees.length}
                onClick={() => setSelected(new Set(employees.map(({ id }) => id)))}>
                Selecionar todos ({employees.length})
              </button>
              <button className="ghost" disabled={busy || !selected.size} onClick={() => setSelected(new Set())}>
                Limpar seleção
              </button>
            </div>
            <p role="status">{selected.size} de {employees.length} selecionados</p>
            <div className="monthly-batch-list" role="group" aria-label="Funcionários disponíveis">
              {!visible.length && <p>Nenhum funcionário encontrado.</p>}
              {visible.map((employee) => (
                <label key={employee.id}>
                  <input type="checkbox" checked={selected.has(employee.id)} disabled={busy}
                    onChange={(event) => {
                      const checked = event.target.checked;
                      setSelected((previous) => {
                        const next = new Set(previous);
                        if (checked) next.add(employee.id);
                        else next.delete(employee.id);
                        return next;
                      });
                    }} />
                  <span>
                    <strong>{employee.name}</strong>
                    <small>{employee.company_name}{employee.registration_number && ` · Matrícula ${employee.registration_number}`}</small>
                  </span>
                </label>
              ))}
            </div>
          </>
        )}
        <div className="form-actions">
          <button className="ghost" disabled={busy} onClick={onClose}>Cancelar</button>
          <button className="primary" disabled={busy || !selected.size} onClick={download}>
            {busy ? "Gerando PDF…" : "Gerar e baixar PDF"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
