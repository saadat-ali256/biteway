"use client";

import { useCallback, useEffect, useState } from "react";
import { PayoutMethodsPanel } from "@/components/payouts/PayoutMethodsPanel";
import {
  getRiderWallet,
  submitRiderCashout,
  type PayoutAccountRecord,
  type RiderWalletData
} from "@/services/payoutService";
import { createClientUuid } from "@/utils/uuid";
import "@/components/payouts/payout-ui.css";

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const formatMoney = (cents: number) => money.format(cents / 100);

export function RiderPayoutsPanel() {
  const [walletData, setWalletData] = useState<RiderWalletData | null>(null);
  const [accounts, setAccounts] = useState<PayoutAccountRecord[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadWallet = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    try {
      const data = await getRiderWallet(page, signal);
      setWalletData(data);
      setError("");
    } catch (err) {
      if (!(err instanceof Error && err.name === "AbortError")) {
        setError(err instanceof Error ? err.message : "Unable to load rider wallet.");
      }
    } finally {
      setLoading(false);
    }
  }, [page]);

  useEffect(() => {
    const controller = new AbortController();
    void loadWallet(controller.signal);
    return () => controller.abort();
  }, [loadWallet]);

  useEffect(() => {
    if (accounts.length === 0) {
      setSelectedAccountId("");
      return;
    }
    if (!selectedAccountId || !accounts.some((a) => a.id === selectedAccountId)) {
      const def = accounts.find((a) => a.isDefault) ?? accounts[0];
      setSelectedAccountId(def.id);
    }
  }, [accounts, selectedAccountId]);

  async function handleWithdraw() {
    if (!walletData || busy) return;
    setError("");
    setNotice("");
    if (!selectedAccountId) {
      setError("Please add and select a payout payment method first.");
      return;
    }
    const trimmed = amount.trim();
    const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(trimmed);
    const cents = match ? Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0") || 0) : NaN;
    if (!Number.isSafeInteger(cents) || cents < walletData.wallet.minCashoutCents) {
      setError(`Minimum withdrawal amount is ${formatMoney(walletData.wallet.minCashoutCents)}.`);
      return;
    }
    if (cents > walletData.wallet.availableBalanceCents) {
      setError("Withdrawal amount exceeds your available balance.");
      return;
    }
    setBusy(true);
    try {
      await submitRiderCashout({
        amountCents: cents,
        payoutAccountId: selectedAccountId,
        note: note.trim() || undefined,
        requestId: createClientUuid()
      });
      setAmount("");
      setNote("");
      setNotice("Cashout request submitted and reserved. Pending Super Admin processing.");
      await loadWallet();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to submit cashout request.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: "grid", gap: 16, marginTop: 16 }}>
      <PayoutMethodsPanel scope="rider" onAccountsChange={setAccounts} />

      <section className="payout-panel" aria-label="Rider earnings wallet">
        <div className="payout-panel-head">
          <div>
            <span className="payout-eyebrow">EARNINGS WALLET & CASHOUT</span>
            <h3>Rider Payouts</h3>
            <p>Withdraw completed delivery earnings after COD cash reconciliation.</p>
          </div>
        </div>

        {error && <p className="payout-msg-error" role="alert">{error}</p>}
        {notice && <p className="payout-msg-success" role="status">{notice}</p>}

        {loading && !walletData ? (
          <p style={{ margin: 0, color: "#5c7572", fontSize: 13 }}>Loading rider wallet…</p>
        ) : walletData ? (
          <>
            <div className="payout-wallet-grid">
              <article className="payout-wallet-card">
                <span>Total Earnings</span>
                <strong>{formatMoney(walletData.wallet.totalEarningsCents)}</strong>
                <small>{walletData.wallet.deliveredCount} completed deliveries</small>
              </article>
              <article className="payout-wallet-card">
                <span>Available Balance</span>
                <strong>{formatMoney(walletData.wallet.availableBalanceCents)}</strong>
                <small>Withdrawable now</small>
              </article>
              <article className="payout-wallet-card">
                <span>Pending Balance</span>
                <strong>{formatMoney(walletData.wallet.pendingBalanceCents)}</strong>
                <small>Pending / approved</small>
              </article>
              <article className="payout-wallet-card">
                <span>Processing Cashouts</span>
                <strong>{formatMoney(walletData.wallet.processingCashoutsCents)}</strong>
                <small>Transfer in progress</small>
              </article>
              <article className="payout-wallet-card">
                <span>Total Paid</span>
                <strong>{formatMoney(walletData.wallet.totalPaidCents)}</strong>
                <small>Settled payouts</small>
              </article>
              <article className="payout-wallet-card">
                <span>Unreconciled COD</span>
                <strong>{formatMoney(walletData.wallet.codSummary.unreconciledCodHeldCents)}</strong>
                <small>Deducted until cash return confirmed</small>
              </article>
            </div>

            <div className="payout-form-grid">
              <label>
                Select payment method
                <select value={selectedAccountId} onChange={(e) => setSelectedAccountId(e.target.value)} disabled={accounts.length === 0}>
                  {accounts.length === 0 ? (
                    <option value="">Add a payment method above first</option>
                  ) : (
                    accounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.methodType} {acc.bankName ? `(${acc.bankName})` : ""} · {acc.maskedAccountNumber}
                      </option>
                    ))
                  )}
                </select>
              </label>
              <label>
                Withdrawal amount (USD)
                <input
                  type="number"
                  min={(walletData.wallet.minCashoutCents / 100).toFixed(2)}
                  step="0.01"
                  max={(walletData.wallet.availableBalanceCents / 100).toFixed(2)}
                  placeholder="Min $5.00"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </label>
              <label style={{ gridColumn: "1 / -1" }}>
                Note (optional)
                <input type="text" maxLength={500} placeholder="Optional payout note" value={note} onChange={(e) => setNote(e.target.value)} />
              </label>
              <div style={{ gridColumn: "1 / -1" }}>
                <button
                  type="button"
                  className="payout-btn-primary"
                  disabled={busy || accounts.length === 0 || walletData.wallet.availableBalanceCents < walletData.wallet.minCashoutCents}
                  onClick={() => void handleWithdraw()}
                >
                  {busy ? "Submitting…" : "Withdraw / Cashout"}
                </button>
              </div>
            </div>

            {walletData.requests.length > 0 && (
              <div className="payout-accounts-list">
                <strong style={{ fontSize: 14, color: "#0f2927" }}>Cashout history</strong>
                {walletData.requests.map((req) => (
                  <div key={req.id} className="payout-account-row">
                    <div className="payout-account-meta">
                      <strong>
                        {formatMoney(req.amountCents)}{" "}
                        {req.payoutAccountSnapshot ? `→ ${req.payoutAccountSnapshot.methodType} (${req.payoutAccountSnapshot.maskedAccountNumber})` : ""}
                      </strong>
                      <small>
                        Requested {new Date(req.requestedAt).toLocaleString()}
                        {req.payoutReference ? ` · Ref: ${req.payoutReference}` : ""}
                        {req.reviewReason ? ` · ${req.reviewReason}` : ""}
                      </small>
                    </div>
                    <span className={`payout-status-badge ${req.status.toLowerCase()}`}>{req.status}</span>
                  </div>
                ))}
                {walletData.pagination.totalPages > 1 && (
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12 }}>
                    <button type="button" className="payout-btn-secondary" disabled={!walletData.pagination.hasPreviousPage} onClick={() => setPage((p) => p - 1)}>
                      Previous
                    </button>
                    <span>Page {page} of {walletData.pagination.totalPages}</span>
                    <button type="button" className="payout-btn-secondary" disabled={!walletData.pagination.hasNextPage} onClick={() => setPage((p) => p + 1)}>
                      Next
                    </button>
                  </div>
                )}
              </div>
            )}
          </>
        ) : null}
      </section>
    </div>
  );
}
