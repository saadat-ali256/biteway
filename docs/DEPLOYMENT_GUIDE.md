# BiteWay local setup and deployment notes

## Local setup

Prerequisites: Node.js 20+, npm and a local MongoDB server.

1. Copy `backend/.env.example` to `backend/.env` and set `MONGODB_URI`, strong unique `JWT_SECRET` and `OTP_HASH_SECRET`.
2. For card payments, set Stripe test-mode `STRIPE_SECRET_KEY` and the corresponding `STRIPE_WEBHOOK_SECRET`. They must be present together. Configure SMTP/Clerk only if those integrations are needed.
3. Copy `frontend/.env.example` to `frontend/.env.local`; set the local API URL if it differs from `http://localhost:4000`.
4. In `backend/`, run `npm ci` then `npm run dev`.
5. In another terminal, in `frontend/`, run `npm ci` then `npm run dev`.
6. Open `http://localhost:3000`; check API readiness at `http://localhost:4000/api/health/ready`.

Do not overwrite an existing local environment file. Do not copy real keys into source-controlled files or send them in chat.

## Stripe sandbox

Use Stripe test keys and configure Stripe CLI to forward signed events to `http://localhost:4000/api/payments/stripe/webhook`. Put only the CLI-generated webhook secret in the backend environment. Verify checkout success and failure and that duplicate webhook delivery is harmless. Do not use real card/customer data in tests.

## Production requirements

- Build and deploy backend/frontend from reviewed artifacts; configure a dedicated production MongoDB, HTTPS and exact trusted origins.
- Store `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` in the deployment secret manager. Keep them out of the frontend and logs.
- Register the HTTPS webhook URL in Stripe for the four supported Checkout event types in `API_DOCUMENTATION.md`; verify signatures and monitor retries.
- Configure persistent encrypted private-document storage, restricted access, off-site encrypted backups and a tested restore procedure. Set `PRIVATE_DOCUMENT_STORAGE_ROOT` to the mounted absolute volume path and set `BACKUP_DATABASE` for the backup CLI.
- Explicitly configure production `CLIENT_ORIGIN`, `TRUST_PROXY_HOPS`, JWT/OTP secrets and any required SMTP/Clerk settings.
- Use test mode and staging before enabling live charges. Verify webhook delivery, cancellation/refund handling, payment reconciliation and owner visibility.
- Implemented customer refund requests and Super Admin refund review/provider processing must be reconciled before launch. Verify approvals, provider failures, webhook retries, refund ledgers and accounting procedures.
- No production deployment or production data migration was performed by this task.
