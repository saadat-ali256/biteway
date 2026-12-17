"use client";

import { useEffect, useState, type FormEvent } from "react";
import { ApiError } from "@/services/apiClient";
import {
  confirmRestaurantCashReturn,
  getRestaurantCashReturn,
  listRestaurantCashReturns,
  rejectRestaurantCashReturn,
  type RestaurantCashReturnDetails,
  type RestaurantCashReturnList
} from "@/services/restaurantCashReturnService";
import "./restaurant-cash-returns.css";

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const formatMoney = (cents: number) => money.format(cents / 100);
const readable = (value: string) => value.replaceAll("_", " ");

export function RestaurantCashReturnsPanel() {
  const [result, setResult] = useState<RestaurantCashReturnList | null>(null);
  const [details, setDetails] = useState<RestaurantCashReturnDetails | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [status, setStatus] = useState("");
  const [retry, setRetry] = useState(0);
  const [loading, setLoading] = useState(true);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [rejectionReason, setRejectionReason] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    listRestaurantCashReturns(
      {
        page,
        limit: 20,
        ...(appliedSearch ? { search: appliedSearch } : {}),
        ...(status ? { status } : {})
      },
      controller.signal
    )
      .then(setResult)
      .catch((requestError) => {
        if (requestError instanceof Error && requestError.name === "AbortError") return;
        setError(
          requestError instanceof ApiError || requestError instanceof Error
            ? requestError.message
            : "Unable to load rider cash submissions."
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [appliedSearch, page, retry, status]);

  useEffect(() => {
    if (!selectedId) return;
    const controller = new AbortController();
    setDetailsLoading(true);
    setDetails(null);
    getRestaurantCashReturn(selectedId, controller.signal)
      .then(setDetails)
      .catch((requestError) => {
        if (requestError instanceof Error && requestError.name === "AbortError") return;
        setError(
          requestError instanceof Error
            ? requestError.message
            : "Unable to load cash submission details."
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setDetailsLoading(false);
      });
    return () => controller.abort();
  }, [retry, selectedId]);

  function applySearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPage(1);
    setSelectedId("");
    setDetails(null);
    setAppliedSearch(search.trim());
  }

  async function confirmReceipt() {
    if (!details || details.status !== "PENDING" || busy) return;
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      await confirmRestaurantCashReturn(details.id);
      setSuccess(`${formatMoney(details.amount)} received from ${details.rider.name}.`);
      setConfirmOpen(false);
      setRetry((current) => current + 1);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to confirm cash receipt.");
    } finally {
      setBusy(false);
    }
  }

  async function rejectSubmission() {
    if (!details || details.status !== "PENDING" || busy || rejectionReason.trim().length < 5) return;
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      await rejectRestaurantCashReturn(details.id, rejectionReason.trim());
      setSuccess(`Submission from ${details.rider.name} was rejected.`);
      setRejectionReason("");
      setRetry((current) => current + 1);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to reject the submission.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="owner-cash-returns" aria-label="Rider cash reconciliation">
      {error && (
        <div className="owner-cash-error" role="alert">
          {error}
        </div>
      )}
      {success && (
        <p className="owner-cash-success" role="status">
          {success}
        </p>
      )}

      <div className="owner-cash-stats">
        {(["pending", "confirmed", "rejected"] as const).map((key) => (
          <article className="owner-cash-stat-card" key={key}>
            <span>{readable(key)} submissions</span>
            <strong>{result ? result.summary[key]?.count ?? 0 : "—"}</strong>
            <small>{result ? formatMoney(result.summary[key]?.amount ?? 0) : "—"} recorded</small>
          </article>
        ))}
      </div>

      <form className="owner-cash-filters" onSubmit={applySearch}>
        <label>
          Rider or order reference
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search rider, email, or order"
            maxLength={80}
          />
        </label>
        <label>
          Status
          <select
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              setPage(1);
              setSelectedId("");
              setDetails(null);
            }}
          >
            <option value="">All statuses</option>
            <option value="PENDING">Pending</option>
            <option value="CONFIRMED">Confirmed</option>
            <option value="REJECTED">Rejected</option>
          </select>
        </label>
        <button type="submit" className="owner-cash-primary-btn">
          Search
        </button>
      </form>

      <div className="owner-cash-layout">
        <div className="owner-cash-card">
          <div className="owner-cash-card-head">
            <span className="owner-cash-eyebrow">RIDER SUBMISSIONS</span>
            <h2>
              {result ? `${result.pagination.total} records` : loading ? "Loading records…" : "— records"}
            </h2>
          </div>

          {loading ? (
            <p className="owner-cash-empty" role="status">
              Loading cash submissions…
            </p>
          ) : result?.returns.length ? (
            result.returns.map((record) => (
              <button
                className={`owner-cash-row${selectedId === record.id ? " selected" : ""}`}
                type="button"
                key={record.id}
                onClick={() => {
                  setSelectedId(record.id);
                  setError("");
                }}
              >
                <span>
                  <strong>{record.riderName}</strong>
                  <small>
                    {record.riderEmail} · {new Date(record.submittedAt).toLocaleString()}
                  </small>
                  <small>Orders: {record.allocations.map((item) => `#${item.orderReference}`).join(", ")}</small>
                </span>
                <span>
                  <strong>{formatMoney(record.amount)}</strong>
                  <small className={`owner-cash-badge ${record.status.toLowerCase()}`}>
                    {readable(record.status)}
                  </small>
                </span>
              </button>
            ))
          ) : (
            <p className="owner-cash-empty">No rider cash submissions found for your restaurant orders.</p>
          )}

          {result && result.pagination.totalPages > 1 && (
            <nav className="owner-cash-pagination" aria-label="Cash return pages">
              <button
                type="button"
                disabled={!result.pagination.hasPreviousPage}
                onClick={() => {
                  setSelectedId("");
                  setDetails(null);
                  setPage((current) => current - 1);
                }}
              >
                Previous
              </button>
              <span>
                Page {page} of {result.pagination.totalPages}
              </span>
              <button
                type="button"
                disabled={!result.pagination.hasNextPage}
                onClick={() => {
                  setSelectedId("");
                  setDetails(null);
                  setPage((current) => current + 1);
                }}
              >
                Next
              </button>
            </nav>
          )}
        </div>

        <aside className="owner-cash-card">
          <div className="owner-cash-card-head">
            <span className="owner-cash-eyebrow">RECONCILIATION DETAIL</span>
            <h2>{details ? `${formatMoney(details.amount)} submission` : "Select a submission"}</h2>
          </div>

          {detailsLoading && (
            <p className="owner-cash-empty" role="status">
              Loading submission details…
            </p>
          )}

          {!detailsLoading && details && (
            <>
              <span className={`owner-cash-badge ${details.status.toLowerCase()}`}>
                {readable(details.status)}
              </span>

              <dl className="owner-cash-dl">
                <div>
                  <dt>Rider</dt>
                  <dd>{details.rider.name}</dd>
                </div>
                <div>
                  <dt>Email / phone</dt>
                  <dd>
                    {details.rider.email}
                    <br />
                    {details.rider.phone ?? "Phone unavailable"}
                  </dd>
                </div>
                <div>
                  <dt>Submitted</dt>
                  <dd>{new Date(details.submittedAt).toLocaleString()}</dd>
                </div>
                <div>
                  <dt>Submission amount</dt>
                  <dd>{formatMoney(details.amount)}</dd>
                </div>
                <div>
                  <dt>Total COD collected</dt>
                  <dd>{formatMoney(details.ledger.totalCollected)}</dd>
                </div>
                <div>
                  <dt>Confirmed returns</dt>
                  <dd>{formatMoney(details.ledger.confirmedReturns)}</dd>
                </div>
                <div>
                  <dt>Pending reservations</dt>
                  <dd>{formatMoney(details.ledger.pendingReturns)}</dd>
                </div>
                <div>
                  <dt>Available after reservations</dt>
                  <dd>{formatMoney(details.ledger.available)}</dd>
                </div>
              </dl>

              {details.note && (
                <p className="owner-cash-note">
                  <strong>Rider note:</strong> {details.note}
                </p>
              )}

              <section className="owner-cash-allocations">
                <h3>Collected delivery records</h3>
                {details.allocations.map((allocation) => (
                  <article key={allocation.collectionEventId}>
                    <strong>Order #{allocation.orderReference}</strong>
                    <span>
                      {allocation.restaurantName} · Order {readable(allocation.orderStatus ?? "UNAVAILABLE")} · Delivery{" "}
                      {readable(allocation.deliveryStatus ?? "UNAVAILABLE")}
                    </span>
                    <span>
                      Collected {formatMoney(allocation.collectedAmount)} · This return{" "}
                      {formatMoney(allocation.amount)}
                    </span>
                    <time>{new Date(allocation.collectedAt).toLocaleString()}</time>
                  </article>
                ))}
              </section>

              <section className="owner-cash-history">
                <h3>Audit history</h3>
                <ol>
                  {details.history.map((entry, index) => (
                    <li key={`${entry.status}-${entry.at}-${index}`}>
                      <strong>
                        {readable(entry.status)} · {entry.actorRole}
                      </strong>
                      <time>{new Date(entry.at).toLocaleString()}</time>
                      {entry.reason && <small>{entry.reason}</small>}
                    </li>
                  ))}
                </ol>
              </section>

              {details.status === "PENDING" && (
                <div className="owner-cash-actions">
                  <button
                    type="button"
                    className="owner-cash-primary-btn"
                    disabled={busy}
                    onClick={() => setConfirmOpen(true)}
                  >
                    Confirm cash physically received · {formatMoney(details.amount)}
                  </button>
                  <label>
                    Rejection reason
                    <textarea
                      value={rejectionReason}
                      onChange={(event) => setRejectionReason(event.target.value)}
                      minLength={5}
                      maxLength={1000}
                      rows={3}
                      placeholder="Explain why this submission is rejected."
                    />
                  </label>
                  <button
                    type="button"
                    className="owner-cash-reject-btn"
                    disabled={busy || rejectionReason.trim().length < 5}
                    onClick={() => void rejectSubmission()}
                  >
                    {busy ? "Updating…" : "Reject submission"}
                  </button>
                </div>
              )}

              {details.rejectionReason && (
                <p className="owner-cash-note">
                  <strong>Rejection reason:</strong> {details.rejectionReason}
                </p>
              )}
            </>
          )}

          {!detailsLoading && !details && (
            <p className="owner-cash-empty">
              Select a rider submission to verify its cash allocation and confirm receipt.
            </p>
          )}
        </aside>
      </div>

      {confirmOpen && details && (
        <div className="owner-cash-modal-backdrop" role="presentation">
          <section
            className="owner-cash-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="owner-cash-confirm-title"
          >
            <span className="owner-cash-eyebrow">FINAL RECEIPT CHECK</span>
            <h2 id="owner-cash-confirm-title">Confirm cash received?</h2>
            <p>
              Confirm that you physically received <strong>{formatMoney(details.amount)}</strong> from{" "}
              {details.rider.name}. This action is recorded in the immutable audit history.
            </p>
            <div className="owner-cash-modal-actions">
              <button type="button" disabled={busy} onClick={() => setConfirmOpen(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="owner-cash-primary-btn"
                disabled={busy}
                onClick={() => void confirmReceipt()}
              >
                {busy ? "Recording…" : "Yes, cash received"}
              </button>
            </div>
          </section>
        </div>
      )}
    </section>
  );
}
