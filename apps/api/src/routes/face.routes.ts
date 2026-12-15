import { Router } from "express";
import type { PoolConnection } from "mysql2/promise";
import multer from "multer";
import { pool } from "../db/pool.js";
import { authMiddleware } from "../middlewares/auth.js";
import { requireRole } from "../middlewares/require-role.js";
import {
  assertSingleFace,
  validateFaceImage,
  faceError,
} from "../services/face.service.js";
import { BRASILIA_NOW_SQL } from "../utils/db-time.js";
import { writeAudit } from "../utils/audit.js";
import { indexEmployeeFace, removeEmployeeFaceIndex } from "../services/face-collection.service.js";
import { enqueueControlIdEmployeeRemoval, enqueueControlIdEmployeeSync } from "../services/control-id-sync.service.js";

export const faceRouter = Router();
faceRouter.use(authMiddleware, requireRole("TENANT_ADMIN", "RH"));
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
}).single("photo");
async function employee(req: any) {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1)
    throw faceError("Funcionário inválido.", "EMPLOYEE_NOT_FOUND", 404);
  const supervisorCompanyId = req.auth.role === "SUPERVISOR"
    ? Number(req.auth.companyId || 0)
    : null;
  if (req.auth.role === "SUPERVISOR" && !supervisorCompanyId)
    throw faceError("Funcionário não encontrado.", "EMPLOYEE_NOT_FOUND", 404);
  const [rows] = await pool.query<any[]>(
    `SELECT id,company_id FROM employees WHERE id=? AND tenant_id=?${
      supervisorCompanyId ? " AND company_id=?" : ""
    } LIMIT 1`,
    supervisorCompanyId
      ? [id, req.auth.tenantId, supervisorCompanyId]
      : [id, req.auth.tenantId],
  );
  if (!rows[0])
    throw faceError("Funcionário não encontrado.", "EMPLOYEE_NOT_FOUND", 404);
  return rows[0];
}
async function withPhotoLock<T>(
  tenantId: number,
  employeeId: number,
  operation: (db: PoolConnection) => Promise<T>,
) {
  const db = await pool.getConnection();
  const key = "pc:punch:" + tenantId + ":" + employeeId;
  let locked = false;
  try {
    const [rows]: any = await db.query("SELECT GET_LOCK(?,5) AS acquired", [
      key,
    ]);
    locked = Number(rows[0]?.acquired) === 1;
    if (!locked)
      throw faceError(
        "Uma marcação ou alteração de foto está em andamento. Tente novamente.",
        "FACE_BUSY",
        409,
      );
    return await operation(db);
  } finally {
    if (locked) await db.query("SELECT RELEASE_LOCK(?)", [key]).catch(() => {});
    db.release();
  }
}
faceRouter.get("/employee/:id/status", async (req, res) => {
  const e = await employee(req);
  const [rows] = await pool.query<any[]>(
    "SELECT updated_at FROM employee_face_images WHERE tenant_id=? AND employee_id=?",
    [req.auth!.tenantId, e.id],
  );
  res.setHeader("Cache-Control", "no-store");
  res.json({
    enrolled: Boolean(rows[0]),
    updatedAt: rows[0]?.updated_at || null,
  });
});
faceRouter.get("/employee/:id/photo", async (req, res) => {
  const e = await employee(req);
  const [rows] = await pool.query<any[]>(
    "SELECT image,mime_type FROM employee_face_images WHERE tenant_id=? AND employee_id=?",
    [req.auth!.tenantId, e.id],
  );
  if (!rows[0])
    return res.status(404).json({ message: "Foto não cadastrada." });
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.type(rows[0].mime_type).send(rows[0].image);
});

faceRouter.get("/employee/:id/idface/photo", async (req, res) => {
  const e = await employee(req);
  const [rows] = await pool.query<any[]>(
    `SELECT IF(d.employee_id IS NULL,f.image,d.image) AS image,
            IF(d.employee_id IS NULL,f.mime_type,d.mime_type) AS mime_type
       FROM employees e
       LEFT JOIN employee_face_images f ON f.tenant_id=e.tenant_id AND f.employee_id=e.id
       LEFT JOIN control_id_face_images d ON d.tenant_id=e.tenant_id AND d.employee_id=e.id
      WHERE e.tenant_id=? AND e.id=?`,
    [req.auth!.tenantId, e.id],
  );
  if (!rows[0]?.image) return res.status(404).json({ message: "Foto do iDFace não cadastrada." });
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.type(rows[0].mime_type).send(rows[0].image);
});

faceRouter.post(
  "/employee/:id/idface/photo",
  (req, res, next) => upload(req, res, (error) =>
    error ? res.status(400).json({ message: "Envie uma única foto JPG ou PNG de até 5 MB." }) : next()),
  async (req, res) => {
    const e = await employee(req);
    const image = req.file?.buffer;
    if (!image) return res.status(400).json({ message: "Selecione a foto do funcionário." });
    const mime = validateFaceImage(image);
    const { tenantId, userId } = req.auth!;
    const controlId = await withPhotoLock(tenantId, e.id, async (db) => {
      await db.beginTransaction();
      try {
        await db.query(
        `INSERT INTO control_id_face_images (tenant_id,employee_id,image,mime_type,updated_by,updated_at)
         VALUES (?,?,?,?,?,${BRASILIA_NOW_SQL})
         ON DUPLICATE KEY UPDATE image=VALUES(image),mime_type=VALUES(mime_type),updated_by=VALUES(updated_by),updated_at=VALUES(updated_at)`,
        [tenantId, e.id, image, mime, userId],
        );
        const sync = await enqueueControlIdEmployeeSync({ tenantId, companyId: Number(e.company_id), employeeId: e.id }, db);
        await db.commit();
        return sync;
      } catch (error) {
        await db.rollback();
        throw error;
      }
    });
    await writeAudit(req, "FACE_PHOTO_SAVE", "employee", e.id, undefined, { enrolled: true, destination: "iDFace" });
    res.json({ ok: true, enrolled: true, controlId });
  },
);

faceRouter.delete("/employee/:id/idface/photo", async (req, res) => {
  const e = await employee(req);
  const { tenantId, userId } = req.auth!;
  const controlId = await withPhotoLock(tenantId, e.id, async (db) => {
    await db.beginTransaction();
    try {
      await db.query(
      `INSERT INTO control_id_face_images (tenant_id,employee_id,image,mime_type,updated_by,updated_at)
       VALUES (?,?,NULL,NULL,?,${BRASILIA_NOW_SQL})
       ON DUPLICATE KEY UPDATE image=NULL,mime_type=NULL,updated_by=VALUES(updated_by),updated_at=VALUES(updated_at)`,
      [tenantId, e.id, userId],
      );
      const sync = await enqueueControlIdEmployeeRemoval({ tenantId, employeeId: e.id, faceOnly: true }, db);
      await db.commit();
      return sync;
    } catch (error) {
      await db.rollback();
      throw error;
    }
  });
  await writeAudit(req, "FACE_PHOTO_REMOVE", "employee", e.id, undefined, { enrolled: false, destination: "iDFace" });
  res.json({ ok: true, enrolled: false, controlId });
});
faceRouter.post(
  "/employee/:id/photo",
  (req, res, next) =>
    upload(req, res, (error) =>
      error
        ? res
            .status(400)
            .json({ message: "Envie uma única foto JPG ou PNG de até 5 MB." })
        : next(),
    ),
  async (req, res) => {
    const e = await employee(req);
    if (!req.file)
      return res
        .status(400)
        .json({ message: "Selecione ou capture a foto do funcionário." });
    const mime = validateFaceImage(req.file.buffer);
    await assertSingleFace(req.file.buffer);
    await withPhotoLock(req.auth!.tenantId, e.id, async (db) => {
      await indexEmployeeFace({
        tenantId: req.auth!.tenantId,
        companyId: Number(e.company_id),
        employeeId: Number(e.id),
        image: req.file!.buffer,
        db,
      });
      await db.query(
        "INSERT INTO employee_face_images(tenant_id,employee_id,image,mime_type,updated_by,updated_at) VALUES(?,?,?,?,?," +
          BRASILIA_NOW_SQL +
          ") ON DUPLICATE KEY UPDATE image=VALUES(image),mime_type=VALUES(mime_type),updated_by=VALUES(updated_by),updated_at=VALUES(updated_at)",
        [req.auth!.tenantId, e.id, req.file!.buffer, mime, req.auth!.userId],
      );
    });
    await writeAudit(req, "FACE_PHOTO_SAVE", "employee", e.id, undefined, {
      enrolled: true,
    });
    const controlId = await enqueueControlIdEmployeeSync({
      tenantId: req.auth!.tenantId,
      companyId: Number(e.company_id),
      employeeId: Number(e.id),
    });
    res.json({
      ok: true,
      enrolled: true,
      controlId,
      message:
        "Foto salva. As próximas marcações serão comparadas com esta imagem.",
    });
  },
);
faceRouter.delete("/employee/:id/photo", async (req, res) => {
  const e = await employee(req);
  const controlId = await withPhotoLock(req.auth!.tenantId, e.id, async (db) => {
    await removeEmployeeFaceIndex({
      tenantId: req.auth!.tenantId,
      companyId: Number(e.company_id),
      employeeId: Number(e.id),
      db,
    });
    await db.beginTransaction();
    try {
      await db.query(
        "DELETE FROM employee_face_images WHERE tenant_id=? AND employee_id=?",
        [req.auth!.tenantId, e.id],
      );
      const [devicePhotos] = await db.query<any[]>(
        "SELECT 1 FROM control_id_face_images WHERE tenant_id=? AND employee_id=? AND image IS NOT NULL",
        [req.auth!.tenantId, e.id],
      );
      const sync = devicePhotos.length ? null : await enqueueControlIdEmployeeRemoval({
        tenantId: req.auth!.tenantId, employeeId: Number(e.id), faceOnly: true,
      }, db);
      await db.commit();
      return sync;
    } catch (error) {
      await db.rollback();
      throw error;
    }
  });
  await writeAudit(req, "FACE_PHOTO_REMOVE", "employee", e.id, undefined, {
    enrolled: false,
  });
  res.json({
    ok: true,
    enrolled: false,
    controlId,
    message:
      "Foto removida. O funcionário volta ao fluxo de ponto sem comparação facial.",
  });
});
