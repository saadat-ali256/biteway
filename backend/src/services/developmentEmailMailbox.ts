export interface CapturedDevelopmentEmail {
  recipient: string;
  subject: string;
  text: string;
  capturedAt: string;
}

interface StoredDevelopmentEmail extends CapturedDevelopmentEmail {
  expiresAt: number;
}

const EMAIL_TTL_MS = 10 * 60 * 1000;
const MAX_STORED_EMAILS = 100;
let storedEmails: StoredDevelopmentEmail[] = [];

export function isDevelopmentEmailMailboxEnabled(): boolean {
  return process.env.NODE_ENV === "development" &&
    process.env.BITEWAY_DEV_EMAIL_MAILBOX === "true";
}

function pruneExpiredEmails(now = Date.now()): void {
  storedEmails = storedEmails.filter((email) => email.expiresAt > now);
}

export function captureDevelopmentEmail(email: Omit<CapturedDevelopmentEmail, "capturedAt">): void {
  const now = Date.now();
  pruneExpiredEmails(now);
  storedEmails.push({
    ...email,
    recipient: email.recipient.trim().toLowerCase(),
    capturedAt: new Date(now).toISOString(),
    expiresAt: now + EMAIL_TTL_MS
  });
  if (storedEmails.length > MAX_STORED_EMAILS) {
    storedEmails = storedEmails.slice(-MAX_STORED_EMAILS);
  }
}

export function getDevelopmentEmails(recipient: string): CapturedDevelopmentEmail[] {
  pruneExpiredEmails();
  const normalizedRecipient = recipient.trim().toLowerCase();
  return storedEmails
    .filter((email) => email.recipient === normalizedRecipient)
    .map(({ expiresAt: _expiresAt, ...email }) => ({ ...email }));
}

export function clearDevelopmentEmails(): void {
  storedEmails = [];
}
