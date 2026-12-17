import type { NextFunction, Request, Response } from "express";
import { getDevelopmentEmails } from "../services/developmentEmailMailbox";
import { validateEmail } from "../validation/authValidation";

function isLoopbackAddress(address: string | undefined): boolean {
  return address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
}

export function getDevelopmentMailbox(req: Request, res: Response, next: NextFunction): void {
  res.setHeader("Cache-Control", "no-store");
  if (!isLoopbackAddress(req.socket.remoteAddress)) {
    res.status(404).json({
      success: false,
      message: "API route not found.",
      data: null,
      error: { code: "NOT_FOUND" }
    });
    return;
  }

  try {
    if (Object.keys(req.query).some((key) => key !== "email")) {
      res.status(400).json({
        success: false,
        message: "Only an email query parameter is supported.",
        data: null,
        error: { code: "VALIDATION_ERROR" }
      });
      return;
    }
    const { email } = validateEmail({ email: req.query.email });
    res.json({
      success: true,
      message: "Development email messages retrieved.",
      data: { emails: getDevelopmentEmails(email) }
    });
  } catch (error) {
    next(error);
  }
}
