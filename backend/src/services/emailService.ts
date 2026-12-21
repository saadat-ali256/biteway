import { AuthError } from "../utils/authErrors";
import { logger } from "../utils/logger";
import { captureDevelopmentEmail, isDevelopmentEmailMailboxEnabled } from "./developmentEmailMailbox";

interface OtpEmailOptions {
  email: string;
  name: string;
  code: string;
  purpose: "verification" | "password-reset";
}

type ResendFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

let resendFetchOverride: ResendFetch | null = null;

export function setResendFetchOverride(fetchImpl: ResendFetch | null): void {
  resendFetchOverride = fetchImpl;
}

const RESEND_API_URL = "https://api.resend.com/emails";
const RESEND_TIMEOUT_MS = 15_000;
const RESEND_FROM = "BiteWay <no-reply@globaljob11.com>";

function getResendApiKey(): string {
  const apiKey = process.env.RESEND_API_KEY?.trim() ?? "";
  if (!apiKey) {
    throw new AuthError(503, "EMAIL_DELIVERY_UNAVAILABLE", "Email delivery is not configured. Contact the administrator.");
  }
  if (!/^re_[A-Za-z0-9_-]+$/.test(apiKey)) {
    throw new AuthError(503, "EMAIL_DELIVERY_UNAVAILABLE", "Email delivery is not configured. Contact the administrator.");
  }
  return apiKey;
}

export function assertEmailDeliveryConfigured(): void {
  if (isDevelopmentEmailMailboxEnabled()) return;
  getResendApiKey();
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    "\"": "&quot;",
    "'": "&#39;"
  })[character]!);
}

function isTimeoutError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.name === "AbortError" ||
    error.name === "TimeoutError" ||
    error.name === "DOMException";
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

  if (process.env.NODE_ENV !== "production" && !resendFetchOverride) {
    throw new AuthError(503, "EMAIL_DELIVERY_UNAVAILABLE", "Email delivery is disabled outside production unless the development mailbox is enabled.");
  }

  const apiKey = getResendApiKey();
  const timeoutSignal = AbortSignal.timeout(RESEND_TIMEOUT_MS);
  const html = `<p>Hello ${safeName},</p><p>Your ${isVerification ? "email verification" : "password reset"} code is:</p><p style="font-size:28px;font-weight:bold;letter-spacing:6px">${options.code}</p><p>This code expires in 10 minutes. If you did not request it, you can ignore this message.</p>`;

  try {
    const fetchImpl = resendFetchOverride ?? fetch;
    const response = await fetchImpl(RESEND_API_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        from: RESEND_FROM,
        to: [options.email],
        subject,
        text,
        html
      }),
      signal: timeoutSignal
    });

    if (!response.ok) {
      let providerCode: string | null = null;
      try {
        const payload = await response.json() as { name?: unknown; code?: unknown };
        const candidate = typeof payload.name === "string" ? payload.name : typeof payload.code === "string" ? payload.code : null;
        providerCode = candidate && /^[A-Za-z0-9_.-]{1,64}$/.test(candidate) ? candidate : null;
      } catch {
        providerCode = null;
      }
      logger.error("email_delivery.resend_failed", {
        purpose: options.purpose,
        httpStatus: response.status,
        providerCode
      });
      throw new AuthError(503, "EMAIL_DELIVERY_UNAVAILABLE", "Unable to deliver the email. Please try again later.");
    }

    logger.info("email_delivery.accepted", {
      purpose: options.purpose,
      provider: "resend"
    });
  } catch (error) {
    if (error instanceof AuthError) throw error;
    logger.error("email_delivery.resend_failed", {
      purpose: options.purpose,
      httpStatus: null,
      providerCode: isTimeoutError(error) ? "TIMEOUT" : "REQUEST_FAILED"
    });
    throw new AuthError(503, "EMAIL_DELIVERY_UNAVAILABLE", "Unable to deliver the email. Please try again later.");
  }
}
