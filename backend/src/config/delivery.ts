import "dotenv/config";

function configuredPositiveInteger(name: string, fallback: number): number {
  const configured = process.env[name];
  if (configured === undefined || configured.trim() === "") return fallback;
  if (!/^\d+$/.test(configured)) throw new Error(`${name} must be a positive whole number.`);
  const value = Number(configured);
  if (!Number.isSafeInteger(value) || value < 1) throw new Error(`${name} must be a positive whole number.`);
  return value;
}

export const ASSIGNMENT_ACCEPTANCE_TIMEOUT_SECONDS =
  configuredPositiveInteger("DELIVERY_ASSIGNMENT_TIMEOUT_SECONDS", 60);
export const MAX_AUTOMATIC_ASSIGNMENT_ATTEMPTS =
  configuredPositiveInteger("DELIVERY_MAX_ASSIGNMENT_ATTEMPTS", 3);
