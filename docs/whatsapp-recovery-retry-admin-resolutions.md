# Delivery retry repair and review operations (4c.3)

## Operator workflow

Open **System Controls → Delivery Retry Resolutions**. The recovery details drawer also links to the same screen with an exact recovery ID filter. Select the repair/review candidate view or the all-intents view for history. Pages contain at most 25 intents and show provider code, historical sender identity, generation, recorded policy, earliest reconsideration, cancellation and resolution evidence. The audit display shows the manual attestation and the latest three automatic evidence records with the total count. It is not a live delivery-status or complete retry-attempt timeline.

A provisioned active ADMIN or SUPER_ADMIN may record an individual repair or classify an unknown provider error as temporary or terminal, using an independently verified incident/provider/repair reference and rationale. Development bypass cannot mutate. Never enter credentials, customer contact information or message contents. Known permanent failures, marketing holds, unknown outcomes without a code, changed recovery generations and positive delivery evidence are not release candidates.

For bulk release, select two to 25 visible error 190 repair intents with the **same historical provider account and phone number ID**. Bulk is deliberately limited to credential repairs, not template/permission errors or unknown-code review. This can cover Shopify and WooCommerce shops; the same operator attestation must apply to every selection. Larger sets can be processed page by page. No unbounded update or cross-sender release is allowed.

## Execution and evidence

The server action authenticates and validates the complete selection before invoking the existing per-intent adapter. Each item is independently transactional: persisted actor, policy, failure code, recovery identity, generation, eligibility and (for bulk) the original sender scope are checked; the displayed intent version is compared before a new resolution; identical replays remain idempotent. Update and audit insert are atomic. A bulk operation can partially succeed. Each result is reported separately as recorded, already recorded, stale/ineligible or not confirmed. Inspect audit records before repeating an unconfirmed operation. Raw database/provider errors remain in structured server logs, not in the browser response.

Recording an attestation does not prove a provider repair automatically and is not permission to send. No Admin action calls Meta, reserves credits, changes consent, modifies checkout state, bypasses recipient cooldowns or increments retry counts. Background continues to own final eligibility, funding and dispatch. A terminal classification never becomes temporary through this interface. Existing automatic evidence is historical, not a guarantee of current validity.

## Verification

After applying 4c.2c (including its database migration and generated Prisma client), run:

```sh
node --experimental-strip-types --test tests/unit/recovery-retry-repair-resolution.test.ts tests/unit/recovery-retry-resolution-form.test.ts
node --test tests/security/admin-recovery-retry-resolutions.test.mjs
npx tsc --noEmit
node scripts/test-recovery-retry-resolutions-postgres.mjs
```

The disposable PostgreSQL runner refuses an external database mode, requires the 4c.2c migration, creates a fresh pgvector/pg17 container, applies the pinned migrations and removes the container even on failure. Its three tests cover scoped cross-platform repair, replay and financial invariance, rollback and concurrent attestations, and terminal unknown-code review. Run the actual Admin application and verify navigation, filtering, selection, confirmation, result feedback and audit history under the provisioned roles. The normal Admin UI currently loads its English catalogue; new copy uses the existing i18n keys and required-key registration.

This patch does not address the separately identified expired prepared-message funding or historical marketing restriction clearance issues. It does not add a new database migration or background worker.
