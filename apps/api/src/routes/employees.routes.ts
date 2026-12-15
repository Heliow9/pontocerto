import { checkEmployeeCapacity } from "../services/entitlements.service.js";
import { employeeEmailSuggestions, employeeEmailTaken } from "../services/employee-email.service.js";
import { employeeImportRouter } from "./employee-import.routes.js";
import { Router, type Request } from "express";
import { enqueueControlIdEmployeeRemoval, enqueueControlIdEmployeeSync } from "../services/control-id-sync.service.js";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { pool } from "../db/pool.js";
import { authMiddleware } from "../middlewares/auth.js";
import { requireRole } from "../middlewares/require-role.js";
import { BRASILIA_NOW_SQL } from "../utils/db-time.js";
import { writeAudit } from "../utils/audit.js";
import { sensitivePermissionAllowed } from "../services/commercial-rules.js";

export const employeesRouter = Router();
employeesRouter.use(authMiddleware, requireRole("SUPER_ADMIN", "TENANT_ADMIN", "RH", "GESTOR", "SUPERVISOR"));

employeesRouter.use("/import", employeeImportRouter);

function canManagePrivateEmployeeData(req: Request) {
  const role = req.auth!.role;
  return role === "TENANT_ADMIN" || role === "RH" ||
    (role === "SUPERVISOR" && req.supervisorAccess?.permissions.employees === "write" &&
      sensitivePermissionAllowed(req.supervisorAccess.sensitive, "employees.privateData"));
}

function privateEmployeeColumns(req: Request) {
  if (!canManagePrivateEmployeeData(req)) return { sql: "", params: [] };
  const companyId = req.auth!.role === "SUPERVISOR" ? req.auth!.companyId : null;
  return companyId
    ? { sql: "IF(e.company_id=?, e.base_salary, NULL) AS base_salary, IF(e.company_id=?, e.birth_date, NULL) AS birth_date,", params: [companyId, companyId] }
    : { sql: "e.base_salary, e.birth_date,", params: [] };
}

function canWritePrivateEmployeeData(req: Request, ...companyIds: number[]) {
  const companyId = req.auth!.companyId;
  return canManagePrivateEmployeeData(req) &&
    (req.auth!.role !== "SUPERVISOR" || !companyId || companyIds.every(id => id === companyId));
}

const listSql = (privateColumns: string) => `SELECT e.id, e.company_id, e.name, e.cpf, e.pis, e.registration_number,
                        e.admission_date, e.ctps, e.position_name, e.department_name,
                        ${privateColumns}
                         e.group_id, g.name AS group_name, e.work_schedule_id, e.biometric_exempt, e.auto_deduct_scheduled_break, e.active,
                        c.legal_name AS company_name,
                        s.name AS schedule_name,
                        u.id AS user_id, u.email AS access_email,
                        (SELECT COUNT(*) FROM devices d WHERE d.tenant_id=e.tenant_id AND d.employee_id=e.id AND d.active=1) AS device_count,
                        (SELECT MAX(d.last_seen_at) FROM devices d WHERE d.tenant_id=e.tenant_id AND d.employee_id=e.id AND d.active=1) AS last_device_seen_at,
                        (SELECT GROUP_CONCAT(wl.name ORDER BY wl.name SEPARATOR ', ')
                           FROM employee_locations el
                           JOIN work_locations wl ON wl.id=el.work_location_id AND wl.tenant_id=el.tenant_id
                          WHERE el.employee_id=e.id AND el.tenant_id=e.tenant_id AND wl.active=1) AS location_names
                   FROM employees e
                   JOIN companies c ON c.id=e.company_id AND c.tenant_id=e.tenant_id
                   LEFT JOIN employee_groups g ON g.id=e.group_id AND g.tenant_id=e.tenant_id AND g.company_id=e.company_id
                   LEFT JOIN work_schedules s ON s.id=e.work_schedule_id AND s.tenant_id=e.tenant_id
                   LEFT JOIN users u ON u.employee_id=e.id AND u.tenant_id=e.tenant_id
                  WHERE e.tenant_id=?`;

employeesRouter.get("/", async (req, res) => {
  const includeInactive = req.query.includeInactive === "1";
  const companyId = req.query.companyId ? Number(req.query.companyId) : null;
  const search = String(req.query.search || "").trim();
  const clauses: string[] = [];
  const privateColumns = privateEmployeeColumns(req);
  const params: any[] = [...privateColumns.params, req.auth!.tenantId];
  if (!includeInactive) clauses.push("e.active=1");
  if (companyId) { clauses.push("e.company_id=?"); params.push(companyId); }
  if (search) {
    clauses.push("(e.name LIKE ? OR e.cpf LIKE ? OR e.registration_number LIKE ?)");
    params.push(`%${search}%`, `%${search}%`, `%${search}%`);
  }
  const [rows] = await pool.query<any[]>(
    `${listSql(privateColumns.sql)} ${clauses.length ? "AND " + clauses.join(" AND ") : ""} ORDER BY e.name`,
    params
  );
  res.json(rows);
});

employeesRouter.get("/email-suggestions", requireRole("TENANT_ADMIN", "RH"), async (req, res) => {
  const parsed = z.object({ companyId: z.coerce.number().int().positive(), name: z.string().trim().min(3).max(190) }).safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ message: "Informe empresa e nome completo." });
  res.json({ suggestions: await employeeEmailSuggestions(req.auth!.tenantId, parsed.data.companyId, parsed.data.name) });
});

employeesRouter.get("/options", async (req, res) => {
  const tenantId = req.auth!.tenantId;
  const companyId = req.auth!.companyId ? Number(req.auth!.companyId) : null;
  const scope = companyId ? " AND company_id=?" : "";
  const params = companyId ? [tenantId, companyId] : [tenantId];
  const [companies, schedules, locations, groups] = await Promise.all([
    pool.query<any[]>(
      `SELECT id,legal_name,trade_name,active FROM companies WHERE tenant_id=?${companyId ? " AND id=?" : ""} ORDER BY active DESC,legal_name`,
      params,
    ),
    pool.query<any[]>(
      `SELECT id,company_id,name,active FROM work_schedules WHERE tenant_id=?${scope} ORDER BY active DESC,name`,
      params,
    ),
    pool.query<any[]>(
      `SELECT id,company_id,name,address,geo_mode,radius_meters,active FROM work_locations WHERE tenant_id=?${scope} ORDER BY active DESC,name`,
      params,
    ),
    pool.query<any[]>(
      `SELECT id,company_id,name FROM employee_groups WHERE tenant_id=?${scope} ORDER BY name`,
      params,
    ),
  ]);
  res.json({
    companies: companies[0],
    schedules: schedules[0],
    locations: locations[0],
    groups: groups[0],
  });
});

employeesRouter.get("/:id/locations", async (req, res) => {
  const employeeId = Number(req.params.id);
  if (!Number.isSafeInteger(employeeId) || employeeId < 1)
    return res.status(400).json({ message: "Funcionário inválido." });
  const [rows] = await pool.query<any[]>(
    `SELECT wl.id,wl.name,wl.company_id,wl.address,wl.geo_mode,wl.radius_meters
       FROM employee_locations el
       JOIN work_locations wl ON wl.id=el.work_location_id AND wl.tenant_id=el.tenant_id
      WHERE el.tenant_id=? AND el.employee_id=? AND wl.active=1
      ORDER BY wl.name`,
    [req.auth!.tenantId, employeeId],
  );
  res.json(rows);
});

employeesRouter.get("/:id", async (req, res) => {
  const id = Number(req.params.id);
  const privateColumns = privateEmployeeColumns(req);
  const [rows] = await pool.query<any[]>(
    `${listSql(privateColumns.sql)} AND e.id=? LIMIT 1`,
    [...privateColumns.params, req.auth!.tenantId, id],
  );
  if (!rows[0]) return res.status(404).json({ message: "Funcionário não encontrado." });
  res.json(rows[0]);
});

const employeeSchema = z.object({
  companyId: z.number().int().positive(),
  groupId: z.number().int().positive().optional().nullable(),
  name: z.string().min(3),
  cpf: z.string().optional().nullable(),
  pis: z.string().optional().nullable(),
  registrationNumber: z.string().optional().nullable(),
  admissionDate: z.string().optional().nullable(),
  birthDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
    const date = new Date(`${value}T12:00:00Z`);
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
    return value >= "1000-01-01" && value <= today && Number.isFinite(date.getTime())
      && date.toISOString().slice(0, 10) === value;
  }, "Informe uma data de nascimento válida até hoje.").nullable().optional(),
  ctps: z.string().optional().nullable(),
  positionName: z.string().optional().nullable(),
  baseSalary: z.number().min(0).max(9999999999.99)
    .refine(value => Number(value.toFixed(2)) === value, "Use até duas casas decimais.")
    .nullable().optional(),
  departmentName: z.string().optional().nullable(),
  workScheduleId: z.number().int().positive().optional().nullable(),
  biometricExempt: z.boolean().optional().default(false),
  autoDeductScheduledBreak: z.boolean().optional(),
  workLocationIds: z.array(z.number().int().positive()).optional().default([]),
  active: z.boolean().optional().default(true),
  accessEmail: z.string().trim().toLowerCase().max(190).email().or(z.literal("")).optional().nullable(),
  accessPassword: z.string().min(6).optional().nullable().or(z.literal(""))
});

async function validateRelations(tenantId: number, companyId: number, scheduleId?: number | null, groupId?: number | null) {
  const [companies] = await pool.query<any[]>(
    "SELECT id FROM companies WHERE id=? AND tenant_id=? AND active=1 LIMIT 1",
    [companyId, tenantId]
  );
  if (!companies[0]) return "Empresa não encontrada neste tenant.";
  if (scheduleId) {
    const [schedules] = await pool.query<any[]>(
      "SELECT id FROM work_schedules WHERE id=? AND tenant_id=? AND company_id=? AND active=1 LIMIT 1",
      [scheduleId, tenantId, companyId]
    );
    if (!schedules[0]) return "Jornada não pertence à empresa selecionada.";
  }
  if (groupId) {
    const [groups] = await pool.query<any[]>("SELECT id FROM employee_groups WHERE id=? AND tenant_id=? AND company_id=?", [groupId, tenantId, companyId]);
    if (!groups.length) return "Grupo não pertence à empresa selecionada.";
  }
  return null;
}

async function validateLocations(tenantId: number, companyId: number, locationIds: number[]) {
  if (!locationIds.length) return null;
  const placeholders = locationIds.map(() => "?").join(",");
  const [rows] = await pool.query<any[]>(
    `SELECT id FROM work_locations WHERE tenant_id=? AND company_id=? AND active=1 AND id IN (${placeholders})`,
    [tenantId, companyId, ...locationIds]
  );
  return rows.length === locationIds.length ? null : "Um ou mais locais de trabalho são inválidos para a empresa selecionada.";
}

employeesRouter.post(
  "/",
  requireRole("SUPER_ADMIN", "TENANT_ADMIN", "RH"),
  async (req, res) => {
    const parsed = employeeSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Dados inválidos.", issues: parsed.error.flatten() });
    const e = parsed.data;
    if ((e.baseSalary !== undefined || e.birthDate !== undefined) && !canWritePrivateEmployeeData(req, e.companyId))
      return res.status(403).json({ message: "Sem permissão para informar dados reservados do cadastro." });
    const relationError = await validateRelations(req.auth!.tenantId, e.companyId, e.workScheduleId, e.groupId);
    if (relationError) return res.status(400).json({ message: relationError });
    const locationError = await validateLocations(req.auth!.tenantId, e.companyId, e.workLocationIds);
    if (locationError) return res.status(400).json({ message: locationError });

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      await conn.query("SELECT id FROM tenants WHERE id=? FOR UPDATE",[req.auth!.tenantId]);
      if (e.active) await checkEmployeeCapacity(req.auth!.tenantId, 1, conn);
      if (e.accessEmail && await employeeEmailTaken(e.accessEmail, req.auth!.tenantId, undefined, conn))
        throw Object.assign(new Error("E-mail já cadastrado. Escolha uma das sugestões disponíveis."), { status: 409, emailConflict: true });
      const [result] = await conn.query<any>(
        `INSERT INTO employees
         (tenant_id, company_id, name, cpf, pis, registration_number, admission_date, ctps,
           position_name, department_name, group_id, work_schedule_id, biometric_exempt, auto_deduct_scheduled_break, active, base_salary, birth_date, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${BRASILIA_NOW_SQL}, ${BRASILIA_NOW_SQL})`,
        [
          req.auth!.tenantId, e.companyId, e.name, e.cpf || null, e.pis || null,
          e.registrationNumber || null, e.admissionDate || null, e.ctps || null,
          e.positionName || null, e.departmentName || null, e.groupId || null, e.workScheduleId || null, e.biometricExempt ? 1 : 0, e.autoDeductScheduledBreak ? 1 : 0, e.active ? 1 : 0, e.baseSalary ?? null, e.birthDate ?? null
        ]
      );
      const employeeId = Number(result.insertId);

      for (const locationId of e.workLocationIds) {
        await conn.query(
          "INSERT INTO employee_locations (tenant_id, employee_id, work_location_id) VALUES (?, ?, ?)",
          [req.auth!.tenantId, employeeId, locationId]
        );
      }

      if (e.accessEmail && e.accessPassword) {
        const hash = await bcrypt.hash(e.accessPassword, 10);
        await conn.query(
          `INSERT INTO users
           (tenant_id, company_id, employee_id, name, email, password_hash, role, active, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 'FUNCIONARIO', ?, ${BRASILIA_NOW_SQL}, ${BRASILIA_NOW_SQL})`,
          [req.auth!.tenantId, e.companyId, employeeId, e.name, e.accessEmail, hash, e.active ? 1 : 0]
        );
      }
      await conn.commit();
      await writeAudit(req, "CREATE", "employee", employeeId, undefined, { ...e, accessPassword: e.accessPassword ? "***" : null });
      res.status(201).json({ id: employeeId });
    } catch (error: any) {
      await conn.rollback();
      if (error.emailConflict || (error?.code === "ER_DUP_ENTRY" && e.accessEmail && await employeeEmailTaken(e.accessEmail, req.auth!.tenantId, undefined, conn))) {
        const suggestions = await employeeEmailSuggestions(req.auth!.tenantId, e.companyId, e.name, conn);
        return res.status(409).json({ message: "E-mail já cadastrado. Escolha uma sugestão disponível.", suggestions });
      }
      if (error?.code === "ER_DUP_ENTRY") return res.status(409).json({ message: "CPF, matrícula ou e-mail já cadastrado." });
      throw error;
    } finally {
      conn.release();
    }
  }
);

employeesRouter.put(
  "/:id",
  requireRole("SUPER_ADMIN", "TENANT_ADMIN", "RH"),
  async (req, res) => {
    const id = Number(req.params.id);
    const parsed = employeeSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Dados inválidos." });
    const e = parsed.data;
    const changesPrivateData = e.baseSalary !== undefined || e.birthDate !== undefined;
    if (changesPrivateData && !canWritePrivateEmployeeData(req, e.companyId))
      return res.status(403).json({ message: "Sem permissão para alterar dados reservados do cadastro." });
    const relationError = await validateRelations(req.auth!.tenantId, e.companyId, e.workScheduleId, e.groupId);
    if (relationError) return res.status(400).json({ message: relationError });
    const locationError = await validateLocations(req.auth!.tenantId, e.companyId, e.workLocationIds);
    if (locationError) return res.status(400).json({ message: locationError });

    const [beforeRows] = await pool.query<any[]>(
      "SELECT * FROM employees WHERE id=? AND tenant_id=? LIMIT 1",
      [id, req.auth!.tenantId]
    );
    if (!beforeRows[0]) return res.status(404).json({ message: "Funcionário não encontrado." });
    // Older clients do not send groupId; preserve its existing association within the same company.
    if (e.groupId === undefined) e.groupId = Number(beforeRows[0].company_id) === e.companyId ? beforeRows[0].group_id : null;

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      await conn.query("SELECT id FROM tenants WHERE id=? FOR UPDATE",[req.auth!.tenantId]);
      const [current] = await conn.query<any[]>("SELECT * FROM employees WHERE id=? AND tenant_id=? FOR UPDATE", [id, req.auth!.tenantId]);
      if (!current[0]) throw Object.assign(new Error("Funcionário não encontrado."), { status: 404 });
      const originalCompanyId = Number(current[0].company_id);
      const supervisorCompanyId = req.auth!.role === "SUPERVISOR" ? req.auth!.companyId : null;
      if (supervisorCompanyId && originalCompanyId !== e.companyId) {
        await conn.rollback();
        return res.status(403).json({ message: "A transferência entre empresas exige um perfil com acesso a ambas." });
      }
      if (changesPrivateData && !canWritePrivateEmployeeData(req, originalCompanyId, e.companyId)) {
        await conn.rollback();
        return res.status(403).json({ message: "Sem permissão para alterar dados reservados desta empresa." });
      }
      beforeRows[0] = current[0];
      const autoDeductScheduledBreak = e.autoDeductScheduledBreak === undefined
        ? Boolean(current[0].auto_deduct_scheduled_break)
        : e.autoDeductScheduledBreak;
      const baseSalary = e.baseSalary === undefined ? current[0].base_salary : e.baseSalary;
      const birthDate = e.birthDate === undefined ? current[0].birth_date : e.birthDate;
      if (e.active && !current[0].active) await checkEmployeeCapacity(req.auth!.tenantId, 1, conn);
      if (e.accessEmail && await employeeEmailTaken(e.accessEmail, req.auth!.tenantId, id, conn))
        throw Object.assign(new Error("E-mail já cadastrado. Escolha uma das sugestões disponíveis."), { status: 409, emailConflict: true });
      await conn.query(
        `UPDATE employees SET company_id=?, name=?, cpf=?, pis=?, registration_number=?, admission_date=?,
          ctps=?, position_name=?, department_name=?, group_id=?, work_schedule_id=?, biometric_exempt=?, auto_deduct_scheduled_break=?, active=?, base_salary=?, birth_date=?, updated_at=${BRASILIA_NOW_SQL}
          WHERE id=? AND tenant_id=?`,
        [
          e.companyId, e.name, e.cpf || null, e.pis || null, e.registrationNumber || null,
          e.admissionDate || null, e.ctps || null, e.positionName || null, e.departmentName || null, e.groupId || null,
          e.workScheduleId || null, e.biometricExempt ? 1 : 0, autoDeductScheduledBreak ? 1 : 0, e.active ? 1 : 0, baseSalary, birthDate, id, req.auth!.tenantId
        ]
      );

      const biometricPolicyChanged =
        Boolean(beforeRows[0].biometric_exempt) !== Boolean(e.biometricExempt);
      if (biometricPolicyChanged) {
        await conn.query(
          `UPDATE devices SET active=0,revoked_at=${BRASILIA_NOW_SQL}
            WHERE tenant_id=? AND employee_id=? AND active=1`,
          [req.auth!.tenantId, id]
        );
      }

      await conn.query("DELETE FROM employee_locations WHERE employee_id=? AND tenant_id=?", [id, req.auth!.tenantId]);
      for (const locationId of e.workLocationIds) {
        await conn.query(
          "INSERT INTO employee_locations (tenant_id, employee_id, work_location_id) VALUES (?, ?, ?)",
          [req.auth!.tenantId, id, locationId]
        );
      }

      const [users] = await conn.query<any[]>(
        "SELECT id FROM users WHERE employee_id=? AND tenant_id=? LIMIT 1",
        [id, req.auth!.tenantId]
      );
      if (users[0]) {
        if (e.accessEmail) {
          if (e.accessPassword) {
            const hash = await bcrypt.hash(e.accessPassword, 10);
            await conn.query(
              `UPDATE users SET company_id=?, name=?, email=?, password_hash=?, active=?, updated_at=${BRASILIA_NOW_SQL}
                WHERE id=? AND tenant_id=?`,
              [e.companyId, e.name, e.accessEmail, hash, e.active ? 1 : 0, users[0].id, req.auth!.tenantId]
            );
          } else {
            await conn.query(
              `UPDATE users SET company_id=?, name=?, email=?, active=?, updated_at=${BRASILIA_NOW_SQL}
                WHERE id=? AND tenant_id=?`,
              [e.companyId, e.name, e.accessEmail, e.active ? 1 : 0, users[0].id, req.auth!.tenantId]
            );
          }
        }
      } else if (e.accessEmail && e.accessPassword) {
        const hash = await bcrypt.hash(e.accessPassword, 10);
        await conn.query(
          `INSERT INTO users
           (tenant_id, company_id, employee_id, name, email, password_hash, role, active, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 'FUNCIONARIO', ?, ${BRASILIA_NOW_SQL}, ${BRASILIA_NOW_SQL})`,
          [req.auth!.tenantId, e.companyId, id, e.name, e.accessEmail, hash, e.active ? 1 : 0]
        );
      }
      await conn.commit();
      await writeAudit(req, "UPDATE", "employee", id, beforeRows[0], { ...e, accessPassword: e.accessPassword ? "***" : null });
      const companyChanged = Number(beforeRows[0].company_id) !== e.companyId;
      const identityChanged =
        String(beforeRows[0].name) !== e.name ||
        String(beforeRows[0].registration_number || "") !== String(e.registrationNumber || "");
      let controlIdRemoval = null;
      let controlIdSync = null;
      if (Boolean(beforeRows[0].active) && (!e.active || companyChanged))
        controlIdRemoval = await enqueueControlIdEmployeeRemoval({
          tenantId: req.auth!.tenantId,
          employeeId: id,
        }).catch(() => ({ queued: false, reason: "SYNC_ERROR" }));
      if (e.active && (companyChanged || identityChanged || !Boolean(beforeRows[0].active)))
        controlIdSync = await enqueueControlIdEmployeeSync({
          tenantId: req.auth!.tenantId,
          companyId: e.companyId,
          employeeId: id,
        }).catch(() => ({ queued: false, reason: "SYNC_ERROR" }));
      res.json({ ok: true, controlId: { removal: controlIdRemoval, sync: controlIdSync } });
    } catch (error: any) {
      await conn.rollback();
      if (error.emailConflict || (error?.code === "ER_DUP_ENTRY" && e.accessEmail && await employeeEmailTaken(e.accessEmail, req.auth!.tenantId, id, conn))) {
        const suggestions = await employeeEmailSuggestions(req.auth!.tenantId, e.companyId, e.name, conn);
        return res.status(409).json({ message: "E-mail já cadastrado. Escolha uma sugestão disponível.", suggestions });
      }
      if (error?.code === "ER_DUP_ENTRY") return res.status(409).json({ message: "CPF, matrícula ou e-mail já cadastrado." });
      throw error;
    } finally {
      conn.release();
    }
  }
);


employeesRouter.patch(
  "/:id/biometric",
  requireRole("SUPER_ADMIN", "TENANT_ADMIN", "RH"),
  async (req, res) => {
    const id = Number(req.params.id);
    const parsed = z.object({ disabled: z.boolean() }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Informe disabled=true ou false." });

    const [rows] = await pool.query<any[]>(
      "SELECT id,name,biometric_exempt FROM employees WHERE id=? AND tenant_id=? LIMIT 1",
      [id, req.auth!.tenantId]
    );
    const employee = rows[0];
    if (!employee) return res.status(404).json({ message: "Funcionário não encontrado." });

    const disabled = parsed.data.disabled;
    const previous = Boolean(employee.biometric_exempt);

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      await conn.query(
        `UPDATE employees
            SET biometric_exempt=?, updated_at=${BRASILIA_NOW_SQL}
          WHERE id=? AND tenant_id=?`,
        [disabled ? 1 : 0, id, req.auth!.tenantId]
      );

      let revoked = 0;
      if (previous !== disabled) {
        const [result] = await conn.query<any>(
          `UPDATE devices
              SET active=0, revoked_at=${BRASILIA_NOW_SQL}
            WHERE tenant_id=? AND employee_id=? AND active=1`,
          [req.auth!.tenantId, id]
        );
        revoked = Number(result.affectedRows || 0);
      }

      await conn.commit();
      await writeAudit(
        req,
        disabled ? "BIOMETRIC_DISABLE" : "BIOMETRIC_ENABLE",
        "employee",
        id,
        { biometricExempt: previous },
        { biometricExempt: disabled, revokedDevices: revoked }
      );

      res.json({
        ok: true,
        biometricExempt: disabled,
        revokedDevices: revoked,
        message: disabled
          ? "Biometria desabilitada para o funcionário."
          : "Biometria habilitada para o funcionário."
      });
    } catch (error) {
      await conn.rollback();
      throw error;
    } finally {
      conn.release();
    }
  }
);

employeesRouter.delete(
  "/:id",
  requireRole("SUPER_ADMIN", "TENANT_ADMIN", "RH"),
  async (req, res) => {
    const id = Number(req.params.id);
    const [result] = await pool.query<any>(
      `UPDATE employees SET active=0, updated_at=${BRASILIA_NOW_SQL} WHERE id=? AND tenant_id=?`,
      [id, req.auth!.tenantId]
    );
    if (!result.affectedRows) return res.status(404).json({ message: "Funcionário não encontrado." });
    await pool.query(
      `UPDATE users SET active=0, updated_at=${BRASILIA_NOW_SQL} WHERE employee_id=? AND tenant_id=?`,
      [id, req.auth!.tenantId]
    );
    await writeAudit(req, "DEACTIVATE", "employee", id);
    const controlId = await enqueueControlIdEmployeeRemoval({ tenantId: req.auth!.tenantId, employeeId: id });
    res.json({ ok: true, controlId });
  }
);
