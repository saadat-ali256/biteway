import nodemailer from "nodemailer";
import { AuthError } from "../utils/authErrors";
import { logger } from "../utils/logger";
import { captureDevelopmentEmail, isDevelopmentEmailMailboxEnabled } from "./developmentEmailMailbox";

interface OtpEmailOptions {
  email: string;
  name: string;
  code: string;
  purpose: "verification" | "password-reset";
}

function getSmtpConfig() {
  const host = process.env.SMTP_HOST?.trim();
  const from = process.env.SMTP_FROM?.trim();
  const port = Number(process.env.SMTP_PORT ?? 0);
  if (!host || !from || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new AuthError(503, "EMAIL_DELIVERY_UNAVAILABLE", "Email delivery is not configured. Contact the administrator.");
  }
  const user = process.env.SMTP_USER?.trim();
  const password = process.env.SMTP_PASSWORD;
  if ((user && !password) || (!user && password)) {
    throw new AuthError(503, "EMAIL_DELIVERY_UNAVAILABLE", "Email delivery is not configured. Contact the administrator.");
  }
  const secureValue = process.env.SMTP_SECURE?.trim().toLowerCase();
  if (secureValue !== "true" && secureValue !== "false") {
    throw new AuthError(503, "EMAIL_DELIVERY_UNAVAILABLE", "Email delivery is not configured. Contact the administrator.");
  }
  const secure = secureValue === "true";
  const supportsStartTls = !secure && port === 587;
  if (process.env.NODE_ENV === "production" && !secure && !supportsStartTls) {
    throw new AuthError(503, "EMAIL_DELIVERY_UNAVAILABLE", "Email delivery is not configured. Contact the administrator.");
  }
  return {
    host,
    port,
    secure,
    requireTls: supportsStartTls,
    from,
    ...(user && password ? { auth: { user, pass: password } } : {})
  };
}

export function assertEmailDeliveryConfigured(): void {
  if (isDevelopmentEmailMailboxEnabled()) return;
  getSmtpConfig();
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;"
  })[character]!);
}

export async function sendOtpEmail(options: OtpEmailOptions): Promise<void> {
  const isVerification = options.purpose === "verification";
  const subject = isVerification ? "Verify your BiteWay email" : "Reset your BiteWay password";
  const safeName = escapeHtml(options.name);
  const text = `Hello ${options.name}, your ${isVerification ? "verification" : "password reset"} code is ${options.code}. It expires in 10 minutes.`;
  if (isDevelopmentEmailMailboxEnabled()) {
    captureDevelopmentEmail({ recipient: options.email, subject, text });
    return;
  }

  const config = getSmtpConfig();
  const transporter = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 15_000,
    ...(config.requireTls ? { requireTLS: true, tls: { rejectUnauthorized: true } } : {}),
    ...(config.auth ? { auth: config.auth } : {})
  });
  let info: { accepted?: unknown[]; rejected?: unknown[]; messageId?: unknown; response?: unknown } | undefined;
  try {
    info = (await transporter.sendMail({
      from: config.from,
      to: options.email,
      subject,
      text,
      html: `<p>Hello ${safeName},</p><p>Your ${isVerification ? "email verification" : "password reset"} code is:</p><p style="font-size:28px;font-weight:bold;letter-spacing:6px">${options.code}</p><p>This code expires in 10 minutes. If you did not request it, you can ignore this message.</p>`
    })) as typeof info;
  } catch (error) {
    const smtpError = error as { code?: unknown; responseCode?: unknown; command?: unknown };
    logger.error("email_delivery.smtp_failed", {
      purpose: options.purpose,
      errorCode: typeof smtpError?.code === "string" ? smtpError.code : null,
      responseCode: typeof smtpError?.responseCode === "number" ? smtpError.responseCode : null,
      command: typeof smtpError?.command === "string" ? smtpError.command : null
    });
    throw new AuthError(503, "EMAIL_DELIVERY_UNAVAILABLE", "Unable to deliver the email. Please try again later.");
  }

  const acceptedCount = Array.isArray(info?.accepted) ? info.accepted.length : 0;
  const rejectedCount = Array.isArray(info?.rejected) ? info.rejected.length : 0;
  if (acceptedCount === 0 || rejectedCount > 0) {
    logger.error("email_delivery.recipient_rejected", {
      purpose: options.purpose,
      messageId: typeof info?.messageId === "string" ? info.messageId : null,
      acceptedCount,
      rejectedCount,
      response: typeof info?.response === "string" ? info.response : null
    });
    throw new AuthError(503, "EMAIL_DELIVERY_UNAVAILABLE", "Unable to deliver the email. Please try again later.");
  }

  logger.info("email_delivery.accepted", {
    purpose: options.purpose,
    messageId: typeof info?.messageId === "string" ? info.messageId : null,
    acceptedCount
  });
}
