import { pool } from "../src/db/pool.js";
import { processPeriod } from "../src/services/calculation.service.js";
import { BRASILIA_NOW_SQL } from "../src/utils/db-time.js";

const start = "2026-11-01";
const end = "2026-11-30";
const companyName = "BITTENCOURT PUERTO CERVANTES SPE LTDA";
const mode = process.argv[2] || "--preview";
if (!["--preview", "--apply"].includes(mode)) throw new Error("Use --preview ou --apply.");

const conn = await pool.getConnection();
try {
  await conn.beginTransaction();
  const [companies] = await conn.query<any[]>(
    "SELECT id, tenant_id FROM companies WHERE UPPER(TRIM(legal_name))=? AND active=1 FOR UPDATE",
    [companyName],
  );
  if (companies.length !== 1) throw new Error("A empresa Bittencourt precisa corresponder a um único cadastro ativo.");
  const { id: companyId, tenant_id: tenantId } = companies[0];
  const [employees] = await conn.query<any[]>(
    `SELECT e.id FROM employees e
      WHERE e.tenant_id=? AND e.company_id=?
        AND ((e.active=1 AND (e.admission_date IS NULL OR e.admission_date<=?))
          OR EXISTS (
            SELECT 1 FROM time_entries p WHERE p.tenant_id=e.tenant_id AND p.employee_id=e.id
              AND COALESCE(p.scheduled_work_date,DATE(p.registered_at)) BETWEEN ? AND ?
          ))
      ORDER BY e.id FOR UPDATE`,
    [tenantId, companyId, end, start, end],
  );
  const employeeIds = employees.map((employee) => Number(employee.id));
  if (employeeIds.length === 0) throw new Error("Nenhum funcionário da Bittencourt encontrado para novembro.");

  async function totals() {
    const [[row]] = await conn.query<any[]>(
      `SELECT COUNT(*) AS calculatedDays, COALESCE(SUM(overtime_minutes),0) AS overtimeMinutes,
              COALESCE(SUM(break_deducted_minutes),0) AS breakDeductedMinutes
         FROM daily_time_calculations WHERE tenant_id=? AND company_id=? AND work_date BETWEEN ? AND ?
           AND employee_id IN (?)`,
      [tenantId, companyId, start, end, employeeIds],
    );
    return row;
  }

  const before = await totals();
  const [settings] = await conn.query<any>(
    `UPDATE employees SET auto_deduct_scheduled_break=1,updated_at=${BRASILIA_NOW_SQL}
      WHERE tenant_id=? AND company_id=? AND id IN (?) AND auto_deduct_scheduled_break=0`,
    [tenantId, companyId, employeeIds],
  );
  const result = await processPeriod({ tenantId, start, end, employeeIds, historical: true }, conn);
  if (!result.processed) throw new Error("Nenhum dia reapurado.");
  const after = await totals();
  const summary = { companyName, companyId, start, end, ...result, settingsUpdated: settings.affectedRows, before, after };
  if (mode === "--apply") {
    if (Number(after.breakDeductedMinutes) === 0) {
      throw new Error("Nenhum intervalo foi descontado. Confira as jornadas e as marcações antes de aplicar.");
    }
    await conn.query(
      `INSERT INTO audit_logs
        (tenant_id,company_id,executor_name,module,action,entity_type,entity_id,result,before_data,after_data,details,created_at)
       VALUES (?,?,'Manutenção PontoCerto','/calculations','NOVEMBER_BREAK_REPROCESS','company',?,'SUCCESS',?,?,?,${BRASILIA_NOW_SQL})`,
      [tenantId, companyId, companyId, JSON.stringify(before), JSON.stringify(after),
        JSON.stringify({ start, end, employees: result.employees, processed: result.processed, settingsUpdated: settings.affectedRows })],
    );
    await conn.commit();
  } else {
    await conn.rollback();
  }
  console.log(JSON.stringify({ mode, ...summary }, null, 2));
} catch (error) {
  await conn.rollback();
  throw error;
} finally {
  conn.release();
  await pool.end();
}
