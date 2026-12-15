import type { Permissions, SensitivePermissions } from "../services/commercial-rules.js";

declare global {
  namespace Express {
    interface Request {
      supervisorAccess?: { permissions: Permissions; sensitive: SensitivePermissions };
      auth?: {
        userId: number;
        tenantId: number;
        companyId: number | null;
        employeeId: number | null;
        role: string;
        name: string;
        email: string;
      };
    }
  }
}
export {};
