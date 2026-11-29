# Admin recovery delivery monitoring

The existing System Controls / Delivery Retry Resolutions route defaults to
`view=failures`. It reads confirmed failed physical outreach attempts, including
historical failures that never received a retry intent. `view=held` and
`view=all` retain the existing repair/review and all-intents audit interfaces.

The monitoring table is read-only. Each row's credit outcome belongs to that
physical failure, while the status and retry budget describe the latest recorded
state of its validated logical outreach chain. A subsequent confirmed delivery
or read on that chain is shown as successfully retried; HTTP acceptance alone
is not success. A missing intent is not backfilled. Contradictory ownership or
changed evidence is not presented as verified credit restoration or eligibility.

The reader scans at most 15 candidate failures per page, ordered by failure time
and attempt ID. It applies the derived-state filters after reading the verified
projection, advances the cursor over examined failures rather than matches,
and indicates when an empty filtered page has more history to examine. The
reader groups rows by recovery and limits concurrent repeatable-read snapshots
to three. It does not fetch raw receipt history for the list. The Delivery tab
retains the full diagnostic reader. No write or provider operation occurs in
monitoring, and existing administrative resolution authorization is unchanged.

A recorded retry date is a lower bound, not a promised send time. The table does
not establish current recipient-wide cooldown, funding, consent, worker
configuration or dispatch admission. Background retains those responsibilities.
