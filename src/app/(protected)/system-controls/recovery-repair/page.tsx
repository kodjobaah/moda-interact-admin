import Link from "next/link";
import { notFound } from "next/navigation";
import { PlatformAdminRole } from "@prisma/client";
import { requirePlatformAdminPage } from "@/lib/auth/platform-admin";
import { prisma } from "@/lib/prisma";
import { requestRecoveryRepair } from "@/app/actions/recovery-repair";
import {
  readRecoveryRepairCandidate,
  recoveryRepairPath,
} from "@/lib/admin/recovery-repair";

const outcomes: Record<string, string> = {
  REQUESTED: "Repair requested",
  AWAITING_APPROVAL: "Waiting for the merchant to approve the first message.",
  REPAIRED: "Reservation repaired. Waiting to queue the retry.",
  QUEUED: "Retry queued. Waiting for the delivery outcome.",
  DELIVERED: "WhatsApp confirmed delivery.",
  NOT_SENT: "The retry ended without delivery.",
  HELD: "The repair needs further review.",
};

export default async function RecoveryRepairPage({
  searchParams,
}: {
  searchParams: Promise<{ recoveryId?: string; result?: string }>;
}) {
  const admin = await requirePlatformAdminPage();
  if (admin.role !== PlatformAdminRole.SUPER_ADMIN) notFound();
  const { recoveryId, result } = await searchParams;
  if (
    typeof recoveryId !== "string" ||
    !/^[A-Za-z0-9_-]{1,128}$/.test(recoveryId)
  )
    notFound();
  const recovery = await prisma.checkoutRecovery.findUnique({
    where: { id: recoveryId },
    select: { status: true, totalPrice: true, currency: true },
  });
  if (!recovery) notFound();
  const [existing] = await prisma.$queryRaw<
    {
      state: string;
      reason: string;
      platformAdminId: string;
      canResubmit: boolean;
    }[]
  >`
    SELECT state, reason, "platformAdminId",
           (state = 'HELD' AND "repairedAt" IS NULL AND "queuedAt" IS NULL) AS "canResubmit"
    FROM billing."AdminRecoveryRepair"
    WHERE "recoveryId" = ${recoveryId}
  `;
  const target =
    existing && !existing.canResubmit
      ? null
      : await readRecoveryRepairCandidate(prisma, recoveryId);
  return (
    <main className="space-y-5 rounded-lg border border-gray-200 bg-white p-6">
      <h1 className="text-2xl font-semibold">Reconcile and retry</h1>
      <p>
        Recovery {recoveryId} · {recovery.status} · {recovery.currency}{" "}
        {recovery.totalPrice?.toFixed(2)}
      </p>
      {result === "unavailable" && (
        <p role="status">
          The evidence changed. Review the recovery before trying again.
        </p>
      )}
      {existing && (
        <section className="space-y-2">
          <p role="status">{outcomes[existing.state]}</p>
          <p>Requested by {existing.platformAdminId}</p>
          <p>{existing.reason}</p>
          <Link
            href={
              recoveryRepairPath + "?" + new URLSearchParams({ recoveryId })
            }
          >
            Refresh status
          </Link>
        </section>
      )}
      {target ? (
        <form action={requestRecoveryRepair} className="space-y-3">
          <p>
            The worker will recheck dispatch evidence, reconcile the original
            reservation, and retry the existing outreach if eligible. When
            automatic outreach is off, the merchant can approve the first
            message from Awaiting approval.
          </p>
          <input type="hidden" name="recoveryId" value={recoveryId} />
          <label className="block font-medium" htmlFor="repair-reason">
            Repair reason
          </label>
          <textarea
            id="repair-reason"
            name="reason"
            required
            minLength={10}
            maxLength={1000}
            className="block w-full rounded border p-2"
          />
          <button
            type="submit"
            className="rounded bg-[var(--brand-600)] px-4 py-2 text-white"
          >
            Reconcile and retry
          </button>
        </form>
      ) : (
        !existing && (
          <p>
            This recovery does not have a single pre-dispatch message with an
            ambiguous reservation eligible for repair.
          </p>
        )
      )}
    </main>
  );
}
