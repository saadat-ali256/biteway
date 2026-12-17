# Phase 3.1 Financial Ledger and Delivery Confirmation Proposal

**Status: approval required. No financial calculations, ledger models, payouts, or delivery-confirmation endpoint are implemented by this proposal. Financial-policy approval was deferred; no implementation is authorized.**

## Existing implementation facts

- `Restaurant.commissionRate` is a per-restaurant setting with a schema default of 5 percent. Orders do not snapshot the rate or a commission amount, so applying the current setting to historical orders would not be auditable.
- Order creation currently stores an item subtotal and a delivery fee; the checkout service currently sets the delivery fee to zero. Orders do not snapshot coupon discounts, taxes, or commission terms.
- `PaymentHistory` is append-only and records payment events in USD cents. It is not a double-entry marketplace settlement ledger.
- Rider cash collection records track COD collected by riders. `RiderCashReturn` tracks pending, confirmed, or rejected returns and allocates those returns to collection events. This does not calculate rider wages or restaurant payouts.
- No commission ledger, restaurant payout ledger, rider earnings ledger, or settlement-record model was found.

## Proposed ledger invariants

1. Derive every posting from persisted, server-validated order/payment/delivery data; never accept an amount calculated by the frontend.
2. Store integer USD cents, the source order/payment/refund/delivery reference, the effective policy version, actor, and timestamps.
3. Make posted entries immutable and idempotent by a unique source-event key. Correct mistakes with linked reversing/adjusting entries, never by editing or deleting a posted entry.
4. Group related debit and credit entries under one transaction reference and require the group to balance before committing.
5. Keep customer payments, restaurant liabilities, rider liabilities, rider COD cash-in-transit, platform revenue, refunds, and settlements as distinct account categories. A cash return is not rider wage or a payout.
6. Do not recompute historical earnings from a mutable restaurant setting. Freeze approved terms when their effective date begins and capture the applicable terms on each eligible order.

## Decisions requiring approval

| Area | Proposed approach | Approval/value needed |
|---|---|---|
| Commission rate | Use each restaurant's configured rate for eligible orders, frozen on the order/ledger transaction. | Confirm whether the existing configured value is authoritative, what the default should be for new restaurants, and the effective date. |
| Commission base | Record item subtotal, discounts, delivery fee, and tax as separate inputs; calculate commission only from the approved eligible base. | Specify whether commission applies to pre-discount or post-discount food value, delivery fee, and tax. Coupons and tax are not currently represented in the order snapshot. |
| Restaurant net earnings | Eligible gross less platform commission and approved refund adjustments; payout is a separate settlement. | Confirm included order components, refund treatment, and whether other deductions exist. |
| Refund adjustment | Append a reversal/adjustment tied to the provider refund and original commission posting. | Specify proportional versus item/line-based adjustment, and how partial refunds, cancellation, and post-settlement refunds affect the restaurant balance. |
| Rider delivery earnings | Post a rider payable only for a qualifying completed delivery, with a stable source delivery ID. | Provide the rate/formula, currency, rounding, distance source (if any), and treatment of failed/cancelled deliveries. No rider rate is configured today. |
| Rider bonuses/tips | Post separately from base earnings and link to an approved campaign or customer tip. | Confirm whether either exists, eligibility, amounts, and funding responsibility. |
| Rider COD | Keep customer cash collected and cash returned as a separate reconciliation balance, linked to the existing collection/return references. | Confirm whether COD is always remitted gross, whether confirmed rider earnings may offset it, and which party approves reconciliation. |
| Platform revenue | Recognize only approved platform fees/commissions after the relevant earning event; track refunds and processor charges separately. | Confirm whether revenue includes delivery/customer fees and how Stripe processing fees are allocated. |
| Payouts/settlements | Create an immutable settlement request and append provider/manual settlement events; retries use provider idempotency references. | Specify payout cadence, minimums, payment methods, fees, approval roles, holds, and failed/returned payout handling for restaurants and riders. |
| Currency | Keep ledger amounts in USD cents, matching current payment records. | Confirm USD is the only supported settlement currency. |

## Proposed customer delivery confirmation

The current rider workflow marks a delivery `DELIVERED`, writes delivery history, and updates the order to `DELIVERED`. It does not record a customer confirmation.

Proposed mechanism:

- Add a customer-only, CSRF-protected `POST /api/orders/:orderId/confirm-delivery` endpoint.
- Resolve the order by both `orderId` and the authenticated customer ID. Accept confirmation only for a delivery order whose linked delivery is already `DELIVERED`; never accept a rider-supplied customer confirmation.
- Atomically record a server timestamp and authenticated customer actor in an append-only confirmation/audit record. Repeated requests from the same owner return the existing result; other users receive not-found/forbidden behavior.
- Do not accept client-supplied completion timestamps, GPS, or proof fields. A customer confirmation records the customer's assertion; it is not independent proof of physical delivery.
- Do not auto-confirm after a timeout. Until a timeout/dispute policy is approved, an unconfirmed rider-reported delivery remains `DELIVERED`; cancellation/refund eligibility remains governed by the existing workflow.

Approval is also needed on whether customer confirmation should only add an audit marker or transition the order from `DELIVERED` to `COMPLETED`, and on any timeout/dispute handling. No schema or route changes should be made for this feature until that lifecycle decision is approved.

## Security requirements for any future confirmation endpoint

- Require a server-authenticated `CUSTOMER` identity and verify that the order belongs to that exact user. Do not accept `customerId`, actor role, or order ownership from the request body.
- Apply the existing CSRF protection to cookie-authenticated state-changing requests; reject missing/invalid CSRF tokens and disallowed origins.
- Confirm only a delivery order whose linked delivery is already `DELIVERED`. Reject pickup orders, unrelated deliveries, cancelled orders, and orders in any earlier state. The rider may report delivery, but cannot create the customer's confirmation.
- Use an atomic conditional update or transaction so concurrent retries cannot create multiple confirmations or change the order twice. Add a unique order-level confirmation constraint and return the existing confirmation for an idempotent retry by its owner.
- Generate the confirmation timestamp on the server and persist the authenticated customer ID. Do not trust caller-supplied timestamps, GPS coordinates, photographs, or other proof claims.
- Return a non-enumerating not-found response for orders the caller does not own. Do not disclose whether another customer's order exists.
- Append an immutable audit record; do not overwrite rider delivery history. Emit any resulting notification only after the database write succeeds and only to recipients authorized for that order.
- Rate-limit attempts and avoid logging credentials, tokens, contact details, or customer-supplied proof data.
- Until policy is explicitly approved, confirmation must not trigger payouts, earnings, refunds, delivery reassignment, or a `DELIVERED` → `COMPLETED` transition. Do not auto-confirm after a timeout.

Required security tests before enabling the endpoint: unauthenticated and non-customer denial; cross-customer access denial without order enumeration; CSRF rejection; pickup/not-delivered/cancelled state rejection; rider cannot confirm; spoofed actor/time/location fields are rejected; concurrent/replayed owner requests create one record; and confirmation has no unapproved financial or order-state side effects.

## Separate financial-policy review

The configured 5% restaurant commission default is an existing schema value, not approval of a commercial policy. There is still no approved commission base, refund allocation, rider pay formula, COD offset rule, payout schedule, fee allocation, or settlement-currency decision. Preserve the existing `PaymentHistory` and rider cash-return workflows; do not add calculations, ledger entries, or payout behavior until the user supplies explicit rules and approves them.
