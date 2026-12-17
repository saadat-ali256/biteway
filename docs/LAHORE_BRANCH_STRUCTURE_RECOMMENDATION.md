# Lahore Branch Structure Recommendation

**Scope:** Database-model analysis only. No database or code changes are made here.

## Existing model assessment

The existing `Restaurant` model can represent separate branches only if each branch is a distinct restaurant record with:

- A distinct `name` or branch-qualified display name
- A distinct `slug`
- A distinct `importKey`
- A separate exact `address`
- A separate optional `area`
- A separate optional map location
- A separate `ownerId`
- The same existing 5% commission default
- Separate approval and verification metadata

The model also has `sourceUrl`, `sourceUrls`, `menuSourceUrl`, `verificationStatus`, `verificationDate`, `verificationNotes`, `approvalStatus`, and `importKey`. These additions support branch evidence and safe reruns without duplicating brand identities, because branch identity remains a property of the restaurant record rather than a shared brand account.

## Safe branch representation

Recommended representation:

- Brand or trading name in `name`: e.g., `Papa Johns MM Alam Road`
- Stable branch-qualified slug: e.g., `papa-johns-mm-alam-road`
- Stable source-based import key: e.g., `lahore-papa-johns-mm-alam-road`
- Exact address in `address`
- Lahore locality in `area`
- Source URL(s) in `sourceUrl` and `sourceUrls`
- Menu source in `menuSourceUrl`
- Coordinates only after independent verification
- A real, existing restaurant owner account in `ownerId`
- `PENDING` or `UNVERIFIED` until exact evidence and owner authorization are complete

Do not create a brand-level owner user and attach every branch to it. The owner registration workflow creates a user and pending restaurant through `registerRestaurantOwner`; it requires the owner to participate and verify an email.

## Branch groups

| Brand | Recommended branch records | Existing evidence status |
|---|---|---|
| Papa John's | 14 branch-qualified records | All still pending official branch/authorization confirmation |
| NY212 | 8 branch-qualified records | All partially verified through third-party directory |
| Pizza Online | 5 branch-qualified records | All partially verified through third-party directory |
| Other repeated/single branch candidates | Separate individual records | Status varies; no partner or authorization claim |

## Duplicate prevention

Before any future implementation or import:

1. Normalize and compare brand name plus exact address.
2. Require a unique `slug` and `importKey`.
3. Prevent duplicate name/address combinations.
4. Keep two branches of the same brand as separate records only when their exact addresses differ.
5. Do not merge branches solely because they share a brand name.
6. Do not create an owner account for a brand or branch.
7. Keep records `PENDING` until a real owner completes registration and an administrator independently completes review.

## Missing schema-level work

The current model is mostly branch-capable, but direct authorization should not be inferred from `approvedBy` or `APPROVED` status. Before import/approval:

- Add explicit authorization evidence fields or a controlled document/reference.
- Add explicit branch verification date and source evidence.
- Do not set `isAvailable = true` merely for a verified address.
- Require direct owner authorization before publishing and before any ordering is enabled.
- Confirm coordinates, opening schedule, delivery area and phone for each branch.

## Audit conclusion

Multiple branches can be represented safely as separate `Restaurant` records in the existing model. This is not an approval or recommendation to create those records now.
