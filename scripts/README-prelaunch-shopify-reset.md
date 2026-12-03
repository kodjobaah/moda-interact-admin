# Pre-launch production Shopify test-data reset (temporary)

This procedure is ONLY for the pre-launch testing period. Remove the
`--prelaunch-production-reset` exception before real merchants are admitted.

Run from `moda-interact-admin` with an explicit `DATABASE_URL`. Never commit the
URL, backup, `.sha256` file, rehearsal manifest, or terminal output containing production data.

## Scope

- Deletes the exact Shopify merchant selected with `--shop <domain>` (or all listed Shopify merchants when omitted) from Moda's database using
  the existing _per-shop_ deletion utility (Shop, installations, sessions,
  customers, billing history, recoveries, conversations, consent evidence,
  merchant settings, and dependent rows). Database foreign keys remain enabled.
- Preserves WooCommerce shops, global pricing catalogues, Admin configuration,
  shared settings, Prisma migrations and database infrastructure.
- **Does not** cancel Shopify subscriptions/uninstall apps, revoke Meta resources,
  clean Redis/BullMQ jobs, or delete R2 assets. Review these separately before
  deletion; R2 assets with known database references still require per-shop
  acknowledgement. Do not indiscriminately flush shared Redis.
- The prelaunch inventory includes exact delivery and funding history counts,
  including attempts, intents, repair evidence, allowance blocks, deferred
  reservations, funding replacements, sender assignments and marketing clearances.
  The script verifies those historical row IDs are gone, checks the legacy
  inventory, and compares selected shared and non-target records within each
  deletion transaction. This is not an exhaustive inventory of every model.
- Unresolved local marketing restrictions (including an elapsed but uncleared
  `131049` episode), opt-outs, active suppressions, ambiguous dispatches and
  cross-merchant evidence block ordinary live deletion. The explicit selected
  **prelaunch test-only** mode `--purge-test-marketing-history` allows deletion
  of only that merchant's local marketing failure history. It never archives
  that history, claims Meta clearance, or waives any other live blocker.
- Root receipts without a deletion FK are removed only if their full provider
  message/account/sender identity matches this merchant and no other merchant
  references the evidence. Unmatched receipts remain with the retention worker.

## Before running

1. Confirm no real customers or live merchant data exists. This mode must be
   removed before launch.
2. Reconcile or cancel active Shopify test subscriptions and uninstall/reinstall
   the test app as appropriate for a genuinely fresh Shopify-side lifecycle.
3. Pause API/Shopify/Admin/Background/Commerce writers and all queue processors.
   Block incoming webhook processing during the reset window.
4. Identify and clean only shop-owned delayed Redis jobs and R2 objects using
   their established ownership mappings; do **not** flush shared queues/buckets.
5. Ensure local Colima is running, `docker info` succeeds, and `pg_dump`,
   `pg_restore`, `psql`, `shasum`, `npm`, `node` are installed.
6. Ensure local disk can hold a full database backup and Docker image
   `pgvector/pgvector:pg<production-major>` is available. The script uses a
   disposable restore container with a randomly assigned **loopback-only**
   published port and random PostgreSQL password. This allows the same local
   Prisma deletion CLI to connect; it is not a network-none container. Use a
   trusted local Docker engine; do not share the restored database. Extensions,
   version differences or missing privileges may cause rehearsal to fail.

## Preview first

```bash
./delete_shopify_merchants.sh --prelaunch-preview
```

This is read-only and works specifically with the production database named
`moda_interact_postgres_production`. Review the full list of Shopify shops.

For an exact single test-merchant fresh install, use the following explicit
scope and test-only option in all three modes:

```bash
bash delete_shopify_merchants.sh --prelaunch-preview \
  --shop demo-strore-plus-scale.myshopify.com --purge-test-marketing-history
```

The option removes the test merchant's local `131049` history. Meta's restriction
is not reset by database deletion. Do not use the reset to bypass any provider
restriction; use the disposable provider emulator for deterministic failure
and cooldown tests. Do not use this option with genuine customer data.

## Rehearse against an actual disposable copy (no production deletion)

```bash
bash delete_shopify_merchants.sh --prelaunch-rehearse
```

Review the selected test merchants and type the existing prelaunch and database
confirmations, `STOPPED`, and `REHEARSE-ONLY`. The utility takes a full backup,
restores it into `moda_reset_rehearsal_test`, and runs the actual per-shop
transaction only against that loopback database. The copy-only path permits
rehearsing the removal of unresolved safety history in the disposable copy,
never against the production database, and never generates a live deletion
manifest. A selected test-marketing-history purge applies the strict live
blockers in rehearsal too. A cross-merchant ownership mismatch still fails closed. The temporary
container is removed; the private backup is retained.

This is the recommended way to diagnose database constraints on the real test
merchant. Success demonstrates the deletion works on the restored copy, not
that a live reset is safe or that production credentials have identical privileges.

## Execute, after an independently reviewed preview

```bash
./delete_shopify_merchants.sh --prelaunch-execute
```

For the selected test merchant, run:

```bash
bash delete_shopify_merchants.sh --prelaunch-rehearse \
  --shop demo-strore-plus-scale.myshopify.com --purge-test-marketing-history
# Only after successful rehearsal and all external-state checks:
bash delete_shopify_merchants.sh --prelaunch-execute \
  --shop demo-strore-plus-scale.myshopify.com --purge-test-marketing-history
```

Interactive confirmations for this path also require `DELETE-SELECTED-SHOPIFY`
(on execution), `PURGE-TEST-MARKETING-HISTORY` and the exact selected domain.

Interactive confirmations include `PRELAUNCH-TEST-ONLY`, the database name,
`STOPPED`, `DELETE-ALL-SHOPIFY` (bulk mode), `EXTERNAL-STATE-REVIEWED`, and each exact shop
name. Immutable audit, prompt, consent, and R2 confirmations remain intact.

The command creates a timestamped **full database** custom-format backup in
`~/moda-backups/` with private permissions and a `.sha256` checksum, then
restores the backup into a disposable Docker/Colima PostgreSQL instance. Before
any live writes it runs the actual scoped deletion against that copy, verifies
no targeted Shopify shops remain and WooCommerce identities are unchanged,
rechecks the backup checksum, and records a private `.rehearsal.json` manifest
bound to the exact backup SHA-256, merchant IDs, and purge mode. The direct production CLI
requires that manifest and repeats the safety checks inside its transaction.
If any preflight, backup, restore or rehearsal check fails, **no live deletion
begins**. Each shop is then
removed in its own database transaction: a later failure can leave a **partial
reset** across merchants. Keep the verified backup so the database can be
restored if needed.

If Prisma reports `P2034` (write conflict/deadlock), the per-shop CLI retries the
entire transaction, at most five total attempts, with exponential backoff
(500 ms, 1 s, 2 s, 4 s plus up to 50% jitter). Each attempt re-reads the merchant
identity, inventory acknowledgements, safety scope and protected rows, and
repeats every deletion and postcondition. The original error is printed on
failure. Backup creation and rehearsal authorization are not repeated per
transaction attempt. Other errors stop immediately. Exhausted retries do not
bypass any safety guard; keep writers stopped, investigate concurrent activity,
and review the merchant's current status before retrying the reset.

Afterward verify selected Shopify merchants are absent from the Moda database, other Shopify and WooCommerce
shop identities are unchanged, and no merchant-owned activity or retries remain
in Redis, R2 and provider systems before restarting services.

A `pg_dump` backup does not contain PostgreSQL cluster-global roles, Redis,
R2 or Shopify provider data. Do not treat it as a full infrastructure backup.

## Local regression checks

```bash
node --test tests/security/admin-delete-merchant-data.test.mjs \
  tests/security/prelaunch-shopify-reset.test.mjs \
  tests/security/prelaunch-reset-delivery.test.mjs \
  tests/security/merchant-deletion-transaction.test.mjs
bash -n delete_shopify_merchants.sh
node scripts/test-prelaunch-reset-delivery-postgres.mjs
```

The PostgreSQL runner always provisions a disposable instance and uses the
latest standalone Database migrations from `../moda-interact-database`.
