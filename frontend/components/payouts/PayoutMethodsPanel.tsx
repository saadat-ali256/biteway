"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  createPayoutAccount,
  deletePayoutAccount,
  listPayoutAccounts,
  setDefaultPayoutAccount,
  type PayoutAccountRecord,
  type PayoutAccountType,
  type PayoutMethodType
} from "@/services/payoutService";
import "./payout-ui.css";

const METHOD_LABELS: Record<PayoutMethodType, string> = {
  BANK_IBAN: "Bank Account / IBAN",
  EASYPAISA: "Easypaisa",
  JAZZCASH: "JazzCash"
};

export function PayoutMethodsPanel({
  scope,
  onAccountsChange
}: {
  scope: "restaurant" | "rider";
  onAccountsChange?: (accounts: PayoutAccountRecord[]) => void;
}) {
  const [accounts, setAccounts] = useState<PayoutAccountRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [showForm, setShowForm] = useState(false);

  const [methodType, setMethodType] = useState<PayoutMethodType>("BANK_IBAN");
  const [accountType, setAccountType] = useState<PayoutAccountType>("CURRENT");
  const [accountHolderName, setAccountHolderName] = useState("");
  const [bankName, setBankName] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [isDefault, setIsDefault] = useState(true);
  const onAccountsChangeRef = useRef(onAccountsChange);
  useEffect(() => {
    onAccountsChangeRef.current = onAccountsChange;
  }, [onAccountsChange]);

  const loadAccounts = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    try {
      const list = await listPayoutAccounts(scope, signal);
      setAccounts(list);
      onAccountsChangeRef.current?.(list);
      setError("");
    } catch (err) {
      if (!(err instanceof Error && err.name === "AbortError")) {
        setError(err instanceof Error ? err.message : "Unable to load payment methods.");
      }
    } finally {
      setLoading(false);
    }
  }, [scope]);

  useEffect(() => {
    const controller = new AbortController();
    void loadAccounts(controller.signal);
    return () => controller.abort();
  }, [loadAccounts]);

  async function handleAdd(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await createPayoutAccount(scope, {
        methodType,
        accountType: methodType === "BANK_IBAN" ? accountType : "MOBILE_WALLET",
        accountHolderName: accountHolderName.trim(),
        ...(methodType === "BANK_IBAN" ? { bankName: bankName.trim() } : {}),
        accountNumber: accountNumber.trim(),
        isDefault
      });
      setAccountHolderName("");
      setBankName("");
      setAccountNumber("");
      setShowForm(false);
      setNotice("Payment method saved securely.");
      await loadAccounts();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save payment method.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSetDefault(id: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await setDefaultPayoutAccount(scope, id);
      setNotice("Default payout method updated.");
      await loadAccounts();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update default method.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(id: string) {
    if (busy || !window.confirm("Remove this payment method?")) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await deletePayoutAccount(scope, id);
      setNotice("Payment method removed.");
      await loadAccounts();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to remove payment method.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="payout-panel" aria-label="Payment methods">
      <div className="payout-panel-head">
        <div>
          <span className="payout-eyebrow">PAYOUT DESTINATION</span>
          <h3>Payment Methods</h3>
          <p>Add your Bank / IBAN, Easypaisa, or JazzCash account. Account numbers are encrypted and masked.</p>
        </div>
        <button type="button" className="payout-btn-primary" onClick={() => setShowForm((v) => !v)}>
          {showForm ? "Cancel" : "+ Add payment method"}
        </button>
      </div>

      {error && <p className="payout-msg-error" role="alert">{error}</p>}
      {notice && <p className="payout-msg-success" role="status">{notice}</p>}

      {showForm && (
        <form className="payout-form-grid" onSubmit={(e) => void handleAdd(e)}>
          <label>
            Method type
            <select value={methodType} onChange={(e) => setMethodType(e.target.value as PayoutMethodType)}>
              <option value="BANK_IBAN">Bank Account / IBAN</option>
              <option value="EASYPAISA">Easypaisa</option>
              <option value="JAZZCASH">JazzCash</option>
            </select>
          </label>
          <label>
            Account holder name
            <input
              required
              minLength={2}
              maxLength={120}
              placeholder="Full name on account"
              value={accountHolderName}
              onChange={(e) => setAccountHolderName(e.target.value)}
            />
          </label>
          {methodType === "BANK_IBAN" && (
            <>
              <label>
                Bank name
                <input
                  required
                  minLength={2}
                  maxLength={120}
                  placeholder="e.g. Meezan Bank, HBL, UBL"
                  value={bankName}
                  onChange={(e) => setBankName(e.target.value)}
                />
              </label>
              <label>
                Account type
                <select value={accountType} onChange={(e) => setAccountType(e.target.value as PayoutAccountType)}>
                  <option value="CURRENT">Current</option>
                  <option value="SAVINGS">Savings</option>
                </select>
              </label>
            </>
          )}
          <label className="csp-inline-d7ae553bc555">
            {methodType === "BANK_IBAN" ? "Account Number / IBAN" : `${METHOD_LABELS[methodType]} Mobile Number`}
            <input
              required
              placeholder={methodType === "BANK_IBAN" ? "PK36MEZN0002..." : "03001234567"}
              value={accountNumber}
              onChange={(e) => setAccountNumber(e.target.value)}
            />
          </label>
          <label className="csp-inline-5de987c4f2ed">
            <input
              type="checkbox"
              checked={isDefault}
              onChange={(e) => setIsDefault(e.target.checked)}
              className="csp-inline-2c6888ba5d89"
            />
            <span>Set as preferred default payout method</span>
          </label>
          <div className="csp-inline-d7ae553bc555">
            <button type="submit" className="payout-btn-primary" disabled={busy}>
              {busy ? "Saving…" : "Save payment method"}
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <p className="csp-inline-e7bbc1ed139d">Loading saved payment methods…</p>
      ) : accounts.length === 0 ? (
        <p className="csp-inline-e7bbc1ed139d">No payment methods added yet.</p>
      ) : (
        <div className="payout-accounts-list">
          {accounts.map((acc) => (
            <div key={acc.id} className={`payout-account-row${acc.isDefault ? " default" : ""}`}>
              <div className="payout-account-meta">
                <strong>
                  {METHOD_LABELS[acc.methodType]} {acc.bankName ? `· ${acc.bankName}` : ""}{" "}
                  {acc.isDefault && <span className="payout-status-badge paid">Default</span>}
                </strong>
                <small>
                  {acc.accountHolderName} · {acc.maskedAccountNumber} · {acc.accountType.replace("_", " ")}
                </small>
              </div>
              <div className="payout-account-actions">
                {!acc.isDefault && (
                  <button type="button" className="payout-btn-secondary" disabled={busy} onClick={() => void handleSetDefault(acc.id)}>
                    Set default
                  </button>
                )}
                <button type="button" className="payout-btn-danger" disabled={busy} onClick={() => void handleDelete(acc.id)}>
                  Remove
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
