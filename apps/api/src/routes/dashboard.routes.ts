import { Router } from "express";
import { pool } from "../db/pool.js";
import { authMiddleware } from "../middlewares/auth.js";
import { requireRole } from "../middlewares/require-role.js";
import { BRASILIA_DATE_SQL, BRASILIA_NOW_SQL } from "../utils/db-time.js";

export const dashboardRouter = Router();
dashboardRouter.use(authMiddleware, requireRole("SUPER_ADMIN", "TENANT_ADMIN", "RH", "GESTOR", "SUPERVISOR"));

dashboardRouter.get("/", async (req, res) => {
  const tenantId = req.auth!.tenantId;
  const supervisor = req.auth!.role === "SUPERVISOR";
  const companyFilter = supervisor ? "AND company_id=?" : "";
  const scopedParams = supervisor ? [tenantId, req.auth!.companyId || 0] : [tenantId];
  const [[employees]] = await pool.query<any[]>(
    `SELECT COUNT(*) AS total FROM employees WHERE tenant_id=? AND active=1 ${companyFilter}`,
    scopedParams
  );
  const [[working]] = await pool.query<any[]>(
    `SELECT COUNT(*) AS total FROM (
       SELECT employee_id
         FROM time_entries
        WHERE tenant_id=? AND DATE(registered_at)=${BRASILIA_DATE_SQL} ${companyFilter}
        GROUP BY employee_id
       HAVING MOD(COUNT(*), 2)=1
     ) x`,
    scopedParams
  );
  const [[late]] = await pool.query<any[]>(
    `SELECT COUNT(*) AS total FROM daily_time_calculations
      WHERE tenant_id=? AND work_date=${BRASILIA_DATE_SQL} AND late_minutes>0 ${companyFilter}`,
    scopedParams
  );
  const [[pending]] = await pool.query<any[]>(
    `SELECT COUNT(*) AS total FROM time_adjustments a
      JOIN employees e ON e.id=a.employee_id AND e.tenant_id=a.tenant_id
      WHERE a.tenant_id=? AND a.status='PENDING' ${supervisor ? "AND e.company_id=?" : ""}`,
    scopedParams
  );
  const [[entries]] = await pool.query<any[]>(
    `SELECT COUNT(*) AS total FROM time_entries WHERE tenant_id=? AND DATE(registered_at)=${BRASILIA_DATE_SQL} ${companyFilter}`,
    scopedParams
  );
  const [recent] = await pool.query<any[]>(
    `SELECT te.id, te.registered_at, te.entry_type, te.source, te.manually_adjusted,
            e.name AS employee_name, e.registration_number
       FROM time_entries te
       JOIN employees e ON e.id=te.employee_id AND e.tenant_id=te.tenant_id
      WHERE te.tenant_id=? ${supervisor ? "AND te.company_id=?" : ""}
      ORDER BY te.registered_at DESC LIMIT 8`,
    scopedParams
  );
  const [missingPunches] = await pool.query<any[]>(
    `SELECT e.id, e.name, e.registration_number, c.legal_name AS company_name,
            TIME_FORMAT(d.entry_1, '%H:%i') AS expected_entry
       FROM employees e
       JOIN companies c ON c.id=e.company_id AND c.tenant_id=e.tenant_id
       JOIN work_schedules s ON s.id=e.work_schedule_id AND s.tenant_id=e.tenant_id AND s.active=1
       JOIN work_schedule_days d ON d.work_schedule_id=s.id
            AND d.tenant_id=e.tenant_id AND d.weekday=DAYOFWEEK(${BRASILIA_DATE_SQL})-1
      WHERE e.tenant_id=? AND e.active=1 AND c.active=1
        ${supervisor ? "AND e.company_id=?" : ""}
        AND (e.admission_date IS NULL OR e.admission_date<=${BRASILIA_DATE_SQL})
        AND d.is_day_off=0 AND d.expected_minutes>0 AND d.entry_1<=TIME(${BRASILIA_NOW_SQL})
        AND NOT EXISTS (
          SELECT 1 FROM holidays h WHERE h.tenant_id=e.tenant_id
            AND h.holiday_date=${BRASILIA_DATE_SQL}
            AND (h.company_id IS NULL OR h.company_id=e.company_id)
        )
        AND NOT EXISTS (
          SELECT 1 FROM absences a WHERE a.tenant_id=e.tenant_id AND a.employee_id=e.id
            AND a.status='APPROVED' AND a.type<>'DECLARACAO'
            AND ${BRASILIA_DATE_SQL} BETWEEN a.start_date AND a.end_date
        )
        AND NOT EXISTS (
          SELECT 1 FROM time_entries p WHERE p.tenant_id=e.tenant_id AND p.employee_id=e.id
            AND (p.scheduled_work_date=${BRASILIA_DATE_SQL}
              OR (p.scheduled_work_date IS NULL AND p.registered_at>=${BRASILIA_DATE_SQL}
                AND p.registered_at<DATE_ADD(${BRASILIA_DATE_SQL}, INTERVAL 1 DAY)))
        )
      ORDER BY d.entry_1,e.name,e.id`,
    scopedParams,
  );

  res.json({
    employees: Number(employees.total || 0),
    workingNow: Number(working.total || 0),
    lateToday: Number(late.total || 0),
    pendingAdjustments: Number(pending.total || 0),
    entriesToday: Number(entries.total || 0),
    missingPunches,
    recentEntries: recent
  });
});
