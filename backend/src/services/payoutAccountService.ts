import mongoose from "mongoose";
import { PayoutAccount } from "../models/PayoutAccount";
import { Restaurant } from "../models/Restaurant";
import { RestaurantPayoutRequest } from "../models/RestaurantPayoutRequest";
import { RiderPayoutRequest } from "../models/RiderPayoutRequest";
import { RiderProfile } from "../models/RiderProfile";
import { User } from "../models/User";
import { encryptSensitiveValue, maskAccountNumber } from "../utils/payoutCrypto";
import { RiderError } from "../utils/riderErrors";
import { AuthError } from "../utils/authErrors";

export type PayoutMethodType = "BANK_IBAN" | "EASYPAISA" | "JAZZCASH";
export type PayoutAccountType = "SAVINGS" | "CURRENT" | "MOBILE_WALLET";

const ACTIVE_PAYOUT_STATUSES = ["PENDING", "APPROVED", "PROCESSING"] as const;

function normalizeMobileWallet(raw: string): string {
  const cleaned = raw.replace(/[\s\-()]/g, "");
  if (!/^(?:\+?92|0)?3\d{9}$/.test(cleaned)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Enter a valid Pakistani mobile number (e.g. 03001234567 or +923001234567).", ["accountNumber"]);
  }
  return cleaned;
}

function normalizeBankIban(raw: string): string {
  const cleaned = raw.replace(/\s+/g, "").toUpperCase();
  if (cleaned.length < 8 || cleaned.length > 34 || !/^[A-Z0-9]+$/.test(cleaned)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Enter a valid Bank Account Number or IBAN (8–34 alphanumeric characters).", ["accountNumber"]);
  }
  return cleaned;
}

function serializeAccount(doc: any) {
  return {
    id: doc._id.toString(),
    ownerRole: doc.ownerRole as "RESTAURANT_OWNER" | "RIDER",
    methodType: doc.methodType as PayoutMethodType,
    accountType: doc.accountType as PayoutAccountType,
    accountHolderName: doc.accountHolderName as string,
    bankName: (doc.bankName ?? "") as string,
    maskedAccountNumber: doc.maskedAccountNumber as string,
    isDefault: Boolean(doc.isDefault),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt
  };
}

async function resolveOwnerContext(userId: string, expectedRole: "RESTAURANT_OWNER" | "RIDER") {
  if (!mongoose.Types.ObjectId.isValid(userId)) {
    throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
  }
  const user = await User.findById(userId).select("role status emailVerified").lean();
  if (!user || user.status !== "ACTIVE" || !user.emailVerified) {
    throw new RiderError(403, "FORBIDDEN", "An active, verified account is required.");
  }
  if (expectedRole === "RESTAURANT_OWNER") {
    if (!["RESTAURANT_OWNER", "RESTAURANT"].includes(user.role)) {
      throw new RiderError(403, "FORBIDDEN", "Restaurant owner access is required.");
    }
    const restaurant = await Restaurant.findOne({ ownerId: user._id }).select("_id status").lean();
    if (!restaurant) throw new RiderError(404, "NOT_FOUND", "Restaurant was not found.");
    return { user, restaurantId: restaurant._id, riderId: null };
  }
  if (user.role !== "RIDER") {
    throw new RiderError(403, "FORBIDDEN", "Rider access is required.");
  }
  const rider = await RiderProfile.findOne({ userId: user._id }).select("_id status").lean();
  if (!rider || rider.status !== "APPROVED") {
    throw new RiderError(403, "FORBIDDEN", "An approved rider profile is required.");
  }
  return { user, restaurantId: null, riderId: rider._id };
}

function parseAccountInput(input: unknown, isUpdate = false) {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }
  const body = input as Record<string, unknown>;
  const allowed = ["methodType", "accountType", "accountHolderName", "bankName", "accountNumber", "isDefault"];
  const unsupported = Object.keys(body).filter((k) => !allowed.includes(k));
  if (unsupported.length) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request contains unsupported fields.", unsupported);
  }

  const methodType = body.methodType as PayoutMethodType | undefined;
  if (!isUpdate || methodType !== undefined) {
    if (!["BANK_IBAN", "EASYPAISA", "JAZZCASH"].includes(String(methodType))) {
      throw new RiderError(400, "VALIDATION_ERROR", "methodType must be BANK_IBAN, EASYPAISA, or JAZZCASH.", ["methodType"]);
    }
  }

  const accountHolderName = typeof body.accountHolderName === "string" ? body.accountHolderName.trim() : undefined;
  if (!isUpdate || accountHolderName !== undefined) {
    if (!accountHolderName || accountHolderName.length < 2 || accountHolderName.length > 120) {
      throw new RiderError(400, "VALIDATION_ERROR", "Account holder name must be 2–120 characters.", ["accountHolderName"]);
    }
  }

  const bankName = typeof body.bankName === "string" ? body.bankName.trim() : undefined;
  if (methodType === "BANK_IBAN" && (!bankName || bankName.length < 2 || bankName.length > 120)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Bank name is required for bank / IBAN accounts.", ["bankName"]);
  }

  const rawNumber = typeof body.accountNumber === "string" ? body.accountNumber.trim() : undefined;
  if (!isUpdate && !rawNumber) {
    throw new RiderError(400, "VALIDATION_ERROR", "Account number / IBAN / mobile number is required.", ["accountNumber"]);
  }

  let normalizedNumber: string | undefined;
  if (rawNumber) {
    const resolvedMethod = methodType ?? "BANK_IBAN";
    normalizedNumber = resolvedMethod === "BANK_IBAN" ? normalizeBankIban(rawNumber) : normalizeMobileWallet(rawNumber);
  }

  let accountType: PayoutAccountType | undefined;
  if (body.accountType !== undefined) {
    if (!["SAVINGS", "CURRENT", "MOBILE_WALLET"].includes(String(body.accountType))) {
      throw new RiderError(400, "VALIDATION_ERROR", "accountType is invalid.", ["accountType"]);
    }
    accountType = body.accountType as PayoutAccountType;
  } else if (!isUpdate) {
    accountType = methodType === "BANK_IBAN" ? "CURRENT" : "MOBILE_WALLET";
  }

  return {
    methodType,
    accountType,
    accountHolderName,
    bankName: methodType && methodType !== "BANK_IBAN" ? (methodType === "EASYPAISA" ? "Easypaisa" : "JazzCash") : bankName,
    normalizedNumber,
    isDefault: body.isDefault === undefined ? undefined : Boolean(body.isDefault)
  };
}

async function assertNoPendingPayoutUsingAccount(accountId: mongoose.Types.ObjectId, ownerRole: "RESTAURANT_OWNER" | "RIDER") {
  const inUse = ownerRole === "RESTAURANT_OWNER"
    ? await RestaurantPayoutRequest.exists({ payoutAccountId: accountId, status: { $in: ACTIVE_PAYOUT_STATUSES } })
    : await RiderPayoutRequest.exists({ payoutAccountId: accountId, status: { $in: ACTIVE_PAYOUT_STATUSES } });
  if (inUse) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Cannot modify or remove a payment method linked to an active pending/processing payout.");
  }
}

export async function listPayoutAccounts(userId: string, ownerRole: "RESTAURANT_OWNER" | "RIDER") {
  await resolveOwnerContext(userId, ownerRole);
  const accounts = await PayoutAccount.find({ ownerUserId: userId, ownerRole, isActive: true })
    .sort({ isDefault: -1, createdAt: -1 })
    .lean();
  return accounts.map(serializeAccount);
}

export async function createPayoutAccount(userId: string, ownerRole: "RESTAURANT_OWNER" | "RIDER", input: unknown) {
  const { user, restaurantId, riderId } = await resolveOwnerContext(userId, ownerRole);
  const parsed = parseAccountInput(input, false);
  const existingCount = await PayoutAccount.countDocuments({ ownerUserId: user._id, ownerRole, isActive: true });
  const shouldBeDefault = existingCount === 0 || parsed.isDefault === true;

  if (shouldBeDefault) {
    await PayoutAccount.updateMany({ ownerUserId: user._id, ownerRole, isActive: true }, { $set: { isDefault: false } });
  }

  const created = await PayoutAccount.create({
    ownerUserId: user._id,
    ownerRole,
    restaurantId,
    riderId,
    methodType: parsed.methodType!,
    accountType: parsed.accountType!,
    accountHolderName: parsed.accountHolderName!,
    bankName: parsed.bankName ?? "",
    accountNumberEncrypted: encryptSensitiveValue(parsed.normalizedNumber!),
    maskedAccountNumber: maskAccountNumber(parsed.normalizedNumber!),
    isDefault: shouldBeDefault,
    isActive: true
  });
  return serializeAccount(created.toObject());
}

export async function updatePayoutAccount(
  userId: string,
  ownerRole: "RESTAURANT_OWNER" | "RIDER",
  accountId: string,
  input: unknown
) {
  await resolveOwnerContext(userId, ownerRole);
  if (!mongoose.Types.ObjectId.isValid(accountId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Payment account ID is invalid.", ["accountId"]);
  }
  const existing = await PayoutAccount.findOne({ _id: accountId, ownerUserId: userId, ownerRole, isActive: true }).lean();
  if (!existing) throw new RiderError(404, "NOT_FOUND", "Payment method was not found.");

  await assertNoPendingPayoutUsingAccount(existing._id, ownerRole);
  const parsed = parseAccountInput(input, true);

  if (parsed.isDefault === true) {
    await PayoutAccount.updateMany({ ownerUserId: userId, ownerRole, isActive: true }, { $set: { isDefault: false } });
  }

  const updateFields: Record<string, unknown> = {};
  if (parsed.methodType !== undefined) updateFields.methodType = parsed.methodType;
  if (parsed.accountType !== undefined) updateFields.accountType = parsed.accountType;
  if (parsed.accountHolderName !== undefined) updateFields.accountHolderName = parsed.accountHolderName;
  if (parsed.bankName !== undefined) updateFields.bankName = parsed.bankName;
  if (parsed.normalizedNumber !== undefined) {
    updateFields.accountNumberEncrypted = encryptSensitiveValue(parsed.normalizedNumber);
    updateFields.maskedAccountNumber = maskAccountNumber(parsed.normalizedNumber);
  }
  if (parsed.isDefault !== undefined) updateFields.isDefault = parsed.isDefault;

  const updated = await PayoutAccount.findByIdAndUpdate(existing._id, { $set: updateFields }, { new: true }).lean();
  return serializeAccount(updated);
}

export async function setDefaultPayoutAccount(userId: string, ownerRole: "RESTAURANT_OWNER" | "RIDER", accountId: string) {
  await resolveOwnerContext(userId, ownerRole);
  if (!mongoose.Types.ObjectId.isValid(accountId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Payment account ID is invalid.", ["accountId"]);
  }
  const existing = await PayoutAccount.findOne({ _id: accountId, ownerUserId: userId, ownerRole, isActive: true }).lean();
  if (!existing) throw new RiderError(404, "NOT_FOUND", "Payment method was not found.");
  await PayoutAccount.updateMany({ ownerUserId: userId, ownerRole, isActive: true }, { $set: { isDefault: false } });
  const updated = await PayoutAccount.findByIdAndUpdate(existing._id, { $set: { isDefault: true } }, { new: true }).lean();
  return serializeAccount(updated);
}

export async function deletePayoutAccount(userId: string, ownerRole: "RESTAURANT_OWNER" | "RIDER", accountId: string) {
  await resolveOwnerContext(userId, ownerRole);
  if (!mongoose.Types.ObjectId.isValid(accountId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Payment account ID is invalid.", ["accountId"]);
  }
  const existing = await PayoutAccount.findOne({ _id: accountId, ownerUserId: userId, ownerRole, isActive: true }).lean();
  if (!existing) throw new RiderError(404, "NOT_FOUND", "Payment method was not found.");
  await assertNoPendingPayoutUsingAccount(existing._id, ownerRole);

  await PayoutAccount.updateOne({ _id: existing._id }, { $set: { isActive: false, isDefault: false } });
  if (existing.isDefault) {
    const nextAccount = await PayoutAccount.findOne({ ownerUserId: userId, ownerRole, isActive: true }).sort({ createdAt: -1 }).lean();
    if (nextAccount) {
      await PayoutAccount.updateOne({ _id: nextAccount._id }, { $set: { isDefault: true } });
    }
  }
  return { deleted: true, id: accountId };
}
