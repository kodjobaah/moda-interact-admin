# Admin delivery diagnostics (5d.3)

Open an existing checkout recovery from the tenant directory and select **Delivery** in the recovery drawer. The tab is read-only. It shows separate initial and follow-up logical slots, validated physical attempt history, recorded retry assessment and retry budget, the persisted not-before time and the stored runtime configuration. The dates use exact UTC timestamps for correlation with service logs. No existing merchant or Admin retry command is introduced. Use the existing Delivery Retry Resolutions page for the already-authorized repair/review workflow.

## Recorded evidence, not authorization

The tab performs a separate platform-admin-authenticated, shop- and recovery-scoped repeatable-read transaction only when selected. Missing, foreign or inconsistent ownership and histories exceeding 100 attempts fail closed. A database error is logged with the original exception; only a generic unavailable state is rendered. Other tabs do not execute the new delivery reader. No writes, queues, Redis calls, external provider calls or recipient-wide lookups occur.

The attempt/credit projection mirrors the 5d.1 merchant reader's validated lineage and exact billing attribution (relative TypeScript imports follow Admin conventions, and the BigInt expression uses the constructor for Admin's ES2017 target). Credit restoration requires the actual owned reservation, committed debit and matching correction; historical/refund/ambiguous outcomes are distinguished. In a conflicting slot, detailed attribution is withheld and the credit outcome is unknown. The Admin-specific evidence contains the attributed reservation status, expiry and ledger IDs, normalized failure codes, internal and provider message identifiers, historical sender identity, permit timestamp, recorded intent and generation, and manual/automatic repair audit. Receipt correlation requires the exact historical provider account, phone number and root provider message ID. At most the newest 300 matching receipts across the recovery are shown; the tab explicitly identifies truncation. Separate multipart child receipts and expired/unmatched receipts are not reconstructed. Audit evidence is limited to one manual record and the latest three automatic records, with total count. Internal recipient and dispatch keys are not returned, nor message contents, raw webhook/provider payloads, access tokens or configuration secrets. The normalized message and receipt tables do not persist original provider error text: use their identifiers to correlate the redacted structured service logs.

Recorded dates and policy assessments are lower bounds and observations, not a live scheduling prediction. The UI does not establish current consent, worker enablement, available credits, recipient-wide clearance or repair validity. A committed reservation with a historical expiry is not itself proof of a current funding blocker. Background retains exclusive authority to revalidate and execute. Both Shopify and WooCommerce use the same Admin projection.

## Verification

Requires the approved 4c.2c-or-later database pin and generated Prisma client, and the 4c.3 Admin baseline. No new migration or Shared release is required.

```sh
node --experimental-strip-types --test tests/unit/recovery-delivery-projection.test.ts
node --test tests/security/admin-recovery-delivery.test.mjs tests/security/admin-recovery-retry-resolutions.test.mjs
node --experimental-strip-types --test tests/unit/recovery-retry-repair-resolution.test.ts tests/unit/recovery-retry-resolution-form.test.ts
npx tsc --noEmit
node scripts/test-recovery-retry-resolutions-postgres.mjs
```

The existing disposable PostgreSQL suite now includes a real diagnostic read for each platform, checking receipt sender isolation, exact compensation lineage, audit evidence after repair and preservation of financial records. Verify the Delivery tab, collapse/expand history, exact UTC timestamps, resolution link and empty/unavailable states in the live Admin application. Admin uses its existing English catalogue. No architecture decision index changes.

Deferred outreach funding replacement/cleanup (5e.1), historical marketing restriction lifecycle/clearance (5e.2) and full cross-platform system testing (6) remain separate production-release requirements.
