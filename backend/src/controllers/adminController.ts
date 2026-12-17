import type { NextFunction, Request, Response } from "express";
import { getDashboardSummary } from "../services/adminService";
import { getAdminAuditAndSecurityOverview } from "../services/adminSecurityService";

export async function getAdminDashboardSummary(_req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await getDashboardSummary();
    res.json({
      success: true,
      message: "Dashboard summary retrieved successfully.",
      data
    });
  } catch (error) {
    next(error);
  }
}

export async function getAdminAuditAndSecurity(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await getAdminAuditAndSecurityOverview({
      entityType: typeof req.query.entityType === "string" ? req.query.entityType : undefined,
      action: typeof req.query.action === "string" ? req.query.action : undefined,
      limit: typeof req.query.limit === "string" ? Number(req.query.limit) : undefined
    });
    res.json({
      success: true,
      message: "Audit logs and security overview retrieved successfully.",
      data
    });
  } catch (error) {
    next(error);
  }
}
