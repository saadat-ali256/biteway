import type { NextFunction, Request, Response } from "express";
import { getAdminPaymentDetails, listAdminPayments } from "../services/adminPaymentService";

export async function listPayments(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await listAdminPayments(req.query as Record<string, unknown>);
    res.json({ success: true, message: "Payment records retrieved successfully.", data: data.payments, pagination: data.pagination, summary: data.summary, restaurants: data.restaurants });
  } catch (error) { next(error); }
}

export async function getPaymentDetails(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await getAdminPaymentDetails(req.params.orderId);
    res.json({ success: true, message: "Payment details retrieved successfully.", data });
  } catch (error) { next(error); }
}
