# Usage Overview manual test data

This guide covers the fixture used to exercise the merchant **Usage overview** page and the pages reached from it.

Run commands from:

```bash
cd /Users/kwadwoadomafriyie/project/moda-interact-workspace/moda-interact-admin
```

The script is:

```text
scripts/seed-usage-overview-test-data.mjs
```

The npm command is:

```bash
npm run admin:seed-usage-overview -- ...
```

## Safety

Mutating commands require:

```text
--confirm-test-data
```

The fixture is shop-scoped and uses deterministic IDs beginning with:

```text
manual-usage-overview-
```

It does not create or alter the platform subscription. The target Shopify or WooCommerce shop must already have an active Moda `Subscription` and `BillingPlan`.

## Check current fixture state

```bash
npm run admin:seed-usage-overview -- \
  status \
  --shop eugene-bdx7mzhn.myshopify.com
```

The `--shop` value may be either the Shopify domain or Moda's internal `Shop.id`.

## Seed PostgreSQL test data

```bash
npm run admin:seed-usage-overview -- \
  seed \
  --shop eugene-bdx7mzhn.myshopify.com \
  --confirm-test-data
```

This creates:

- 11 named test customers;
- one guest customer grouping;
- 13 checkout recoveries;
- a synthetic saved basket line on each recovery for the recovery-detail view;
- all six recovery statuses: `COMPLETED`, `ENGAGED`, `MESSAGE_SENT`, `DETECTED`, `EXPIRED`, and `CANCELLED`;
- recovery conversations;
- messages covering `DELIVERED`, `SENT`, and `FAILED` display states;
- linked recovery usage events;
- 27 current-period usage events;
- three closed billing periods containing 16, 11, and 7 usage events respectively;
- enough customer groups to exercise Recovery breakdown pagination;
- enough current usage rows to exercise Billable usage pagination.
- customer names suffixed with the shop domain, for example `Ada--store.example`, so rendered rows identify the source shop;
- UsageEvents whose `provider` matches the selected Shop's `platform` (`SHOPIFY` or `WOOCOMMERCE`).

To compare platforms, seed one Shopify shop and one WooCommerce shop separately. In each shop's usage view, the linked customer names carry that shop's domain. The underlying UsageEvent rows should also show `provider=SHOPIFY` for a Shopify Shop and `provider=WOOCOMMERCE` for a WooCommerce Shop. The seeder reads `Shop.platform`; it does not guess platform from the domain or allow a caller-supplied override.

If the shop already has an OPEN billing period, the fixture places current usage in that real period. If there is no OPEN period, the script creates a fixture OPEN period for display testing but does not assign it to `Subscription.billingPeriodId`.

## Seed Pending Recoveries as well

Pending Recoveries is not read from PostgreSQL. The merchant page reads BullMQ state from Redis.

To exercise that section, run:

```bash
npm run admin:seed-usage-overview -- \
  seed \
  --shop eugene-bdx7mzhn.myshopify.com \
  --confirm-test-data \
  --with-pending
```

`REDIS_URL` must be configured.

This creates 12 fixture jobs on:

```text
pending-recovery-candidates
```

using the real job name:

```text
evaluate-pending-recovery
```

They are deliberately scheduled about seven days into the future, so the live recovery worker should leave them in BullMQ's `delayed` state during normal manual testing.

The merchant UI renders that state as **Scheduled**.

The 12 rows are enough to exercise:

- Pending Recoveries table rendering;
- Last activity;
- Recovery scheduled;
- Status badge;
- Last updated;
- Refresh;
- Previous / Next pagination;
- Page 1 / Page 2.

The fixture intentionally does **not** manufacture BullMQ `active` jobs. An `active` job is owned by a running worker, and forcing that state would risk causing test data to enter the real recovery workflow.

Free billing state is platform-specific: WooCommerce Free subscriptions must have no current BillingPeriod because their usage is lifetime-counter based, while Shopify Free subscriptions must already have a genuine subscription-linked `OPEN` Free BillingPeriod. Shopify Free fixture usage still uses the lifetime counter and remains periodless; the current Shopify period is validated but never fabricated or modified by this seeder.

## Manual test sequence

After seeding, open the merchant application at `/app`.

### Usage Overview

Verify:

- Current usage is non-zero and renders a chart/legend;
- Past paid usage is non-zero;
- the past-bill dropdown contains the three fixture closed periods;
- Pending Recoveries renders rows when `--with-pending` was used;
- Pending Recoveries Previous/Next works;
- Refresh completes and preserves the fixture jobs.

### View current bill

Click **View current bill**.

Verify the bill dashboard shows populated:

- Abandoned checkouts;
- Recovered checkouts;
- Recovery rate;
- Recovered revenue, including multiple currencies;
- Messages sent;
- Recovery breakdown chart;
- all recovery status legend entries;
- more than ten customer groups, so Previous/Next pagination can be exercised;
- a customer details dialog;
- multiple recoveries for at least one customer;
- conversation messages;
- linked billable actions.

Then click **View all usage for this bill**.

Verify:

- 27 current usage events exist;
- page size defaults to 10;
- Previous/Next works;
- page sizes 10, 25, 50, and 100 can be selected;
- Recovery and Customer columns are populated rather than all showing `Unlinked`;
- Quantity, idempotency key, and Recorded columns are populated.
- Recovery-linked customer names include `--<shop-domain>` so the source shop is visible in the row.

### Past monthly bills

Return to `/app` and select one of the seeded past bills from **View a past monthly bill**.

Then click **View all usage for this bill** and verify the selected closed period is used.

The three seeded periods contain different event counts:

```text
Past bill 1: 16 events
Past bill 2: 11 events
Past bill 3:  7 events
```

This lets you verify both paginated and non-paginated past bills.

On the Billable usage page, use **Select a past bill** to switch directly between closed periods and confirm the page resets to page 1.

## Delete the fixture

```bash
npm run admin:seed-usage-overview -- \
  delete \
  --shop eugene-bdx7mzhn.myshopify.com \
  --confirm-test-data
```

This removes only fixture-owned:

- UsageEvents;
- fixture BillingPeriods;
- ConversationMessages;
- Conversations;
- CheckoutRecoveries;
- Customers;
- Pending Recovery BullMQ jobs and their Redis indexes when `REDIS_URL` is available.

An existing merchant OPEN BillingPeriod that was merely reused is never deleted.

If HUMAN handover testing created durable send commands against these fixture conversations, the normal delete intentionally refuses to remove them. To reset the complete deterministic fixture, including those test-only HUMAN command records, use the explicit audit purge flag:

```bash
npm run admin:seed-usage-overview -- \
  delete \
  --shop eugene-bdx7mzhn.myshopify.com \
  --confirm-test-data \
  --purge-human-send-audit
```

This purges commands only when they belong to the seeder's `manual-usage-overview-<shop>-` conversations, inside the same transaction as the fixture cleanup. It never deletes HUMAN send commands from non-fixture conversations. The flag is required because durable HUMAN send commands are normally retained as audit history.

## Re-seeding

`seed` is deterministic. Before recreating the fixture, it removes the previous fixture data for that shop.

Therefore you can repeatedly run:

```bash
npm run admin:seed-usage-overview -- \
  seed \
  --shop eugene-bdx7mzhn.myshopify.com \
  --confirm-test-data \
  --with-pending
```

without accumulating duplicate fixture rows.

## Important implementation observation

In the current snapshot, choosing a current or past bill changes the selected `BillingPeriod` and the link used by **View all usage for this bill**. The Billable usage page correctly filters `UsageEvent` rows by that period.

However, the intermediate dashboard reached by **View current bill** / a past-bill selection currently builds its performance statistics and Recovery breakdown from all checkout recoveries for the shop rather than filtering those recoveries to the selected billing period.

The fixture therefore lets you observe that behaviour clearly. If the intended product behaviour is for the entire bill dashboard to be period-specific, that is an application change rather than a seed-data issue.
