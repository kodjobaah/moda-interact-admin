# Admin queue management — pre-launch operator notes

The queue monitor displays declared, source-verified BullMQ queues and jobs. An empty
queue with zero workers is not evidence of a deployment failure: a worker may be
in another process or not yet deployed. The inventory is intentionally an explicit
allowlist; it does not scan shared Redis keys or discover arbitrary queues.

## Remove one queue job

1. Open **Platform Queues** and select the appropriate queue.
2. Select a Failed, Waiting, Delayed, Prioritized or Completed job.
3. As a non-bypassed **SUPER_ADMIN**, enter the exact job ID in the confirmation field.
4. Select **Remove queue job**. The server checks queue name, job name, ID,
   and current state. Active, locked, repeat and parent-linked jobs are refused.
5. Verify the counts and list after refresh. Logs record the admin and a
   hash of the deleted job identity without logging its payload or Redis URL.

Removal does not undo provider sends, billing, database records, or Redis
indexes. Pending work may be lost or recreated by upstream events. Removal
never cascades to child jobs. Queue drain, forced active-job deletion and
Redis-wide deletion remain unsupported. Admin mutation requires authenticated
SUPER_ADMIN and a same-origin POST; developer auth bypass is refused.

## Verification

```bash
node --test tests/security/admin-queue-monitor.test.mjs \
  tests/security/admin-queue-jobs.test.mjs \
  tests/security/admin-queue-job-detail.test.mjs \
  tests/security/admin-queue-job-removal.test.mjs
npx tsc --noEmit
npm run lint
```

The registry covers the Shopify, WooCommerce, pending recovery, WhatsApp,
merchant communications, billing, knowledge, and recovery-follow-up queues
verified from Background and Shared. Job names on shared queues are listed
under their **one physical queue** rather than counted as separate queues.
