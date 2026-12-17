import type { Request, Response } from "express";

export function notFoundHandler(_req: Request, res: Response): void {
  res.status(404).json({
    success: false,
    message: "API route not found.",
    data: null,
    error: {
      code: "NOT_FOUND"
    }
  });
}
