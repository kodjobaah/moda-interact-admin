import { Queue, type JobType } from "bullmq";
import Redis from "ioredis";

import {
  BILLING_SUBSCRIPTION_RECONCILE_JOB_NAME,
  BILLING_SUBSCRIPTION_RECONCILE_QUEUE_NAME,
} from "@modainteract/moda-interact-shared/billing";
import {
  MERCHANT_COMMUNICATIONS_JOB_NAMES,
  MERCHANT_COMMUNICATIONS_QUEUE_NAME,
} from "@modainteract/moda-interact-shared/merchant-communications";
import {
  MERCHANT_KNOWLEDGE_PROCESS_JOB_NAME,
  MERCHANT_KNOWLEDGE_QUEUE_NAME,
} from "@modainteract/moda-interact-shared/merchant-knowledge";
import { SHOPIFY_WEBHOOK_QUEUE_CONTRACTS } from "@modainteract/moda-interact-shared/shopify";
import {
  readWooCheckoutObservation,
  type WooCheckoutObservation,
  type WooCheckoutReference,
} from "./woo-checkout-observation.ts";

const QUEUE_OPERATION_TIMEOUT_MS = 2_500;

// These queue names are currently owned by moda-interact-background and are not
// yet published as Shared runtime contracts. Keep them centralized here so the
// Admin operational registry has one bounded source for every platform queue.
const PENDING_RECOVERY_CANDIDATE_QUEUE = "pending-recovery-candidates";
const EVALUATE_PENDING_RECOVERY_JOB = "evaluate-pending-recovery";
const RECOVERY_CAPACITY_RESUME_QUEUE = "recovery-capacity-resume";
const RESUME_CAPACITY_BLOCKED_RECOVERIES_JOB =
  "resume-capacity-blocked-recoveries";
const RECOVERY_OUTREACH_FOLLOW_UP_QUEUE = "recovery-outreach-follow-up";
const RECOVERY_OUTREACH_FOLLOW_UP_JOB = "recovery-outreach-follow-up";
const WOO_CHECKOUT_CAPTURE_QUEUE = "woo-checkout-capture-v1";
const WOO_CHECKOUT_CAPTURE_JOB = "checkout-updated";
const WOO_ORDER_CAPTURE_QUEUE = "woo-order-capture-v1";
const WOO_COUPON_SYNC_QUEUE = "woo-coupon-sync";
const WOO_INITIAL_DISPATCH_JOB = "woo-recovery-initial-v1";
const WHATSAPP_QUEUE_NAME = "whatsapp-events";
const WHATSAPP_JOB_NAMES = [
  "message-received",
  "message-status",
  "process-conversation-turn",
  "meta-template-status-update",
  "continue-recovery-delivery",
] as const;
const EXTRA_COMMUNICATION_JOB_NAMES = [
  "store-category-translation-batch-submit",
  "store-category-translation-batch-poll",
  "store-category-translation-batch-results",
  "merchant-pricing-translation-batch-submit",
  "merchant-pricing-translation-batch-poll",
  "merchant-pricing-translation-batch-results",
  "whatsapp-template-translation-submit",
  "whatsapp-template-translation-poll",
  "whatsapp-template-translation-results",
] as const;

export type QueueMonitorCounts = {
  waiting: number;
  active: number;
  delayed: number;
  failed: number;
  workers: number;
};

export type QueueMonitorActivity = {
  event: string;
  observedAt: string;
};

export type QueueMonitorQueue = {
  queueName: string;
  jobNames: string[];
  counts: QueueMonitorCounts;
  lastActivity: QueueMonitorActivity | null;
};

export type QueueMonitorSnapshot = {
  observedAt: string;
  queues: QueueMonitorQueue[];
};

export type FailedJobSort = "failedAt" | "attemptsMade" | "name" | "id";
export type FailedJobDirection = "asc" | "desc";

export type FailedJobSummary = {
  id: string;
  queueName: string;
  name: string;
  attemptsMade: number;
  failedAt: string | null;
  failedReason: string;
};

export type FailedJobSnapshot = {
  queueName: string;
  page: number;
  limit: number;
  sort: FailedJobSort;
  direction: FailedJobDirection;
  jobs: FailedJobSummary[];
};

export type FailedJobDetail = {
  id: string;
  queueName: string;
  name: string;
  state: string;
  attemptsMade: number;
  timestamp: string | null;
  processedOn: string | null;
  finishedOn: string | null;
  failedReason: string;
  stacktrace: string[];
  data: unknown;
};

export type QueueJobDetail = {
  id: string;
  queueName: string;
  name: string;
  status: QueueJobStatus;
  shop: string | null;
  shopDomain: string | null;
  attribution: QueueJobAttribution;
  attemptsMade: number;
  timestamp: string | null;
  processedOn: string | null;
  finishedOn: string | null;
  failedReason: string;
  stacktrace: string[];
  data: unknown;
  wooCheckoutObservation?: WooCheckoutObservation;
};

export type QueueJobStatus =
  "failed" | "active" | "waiting" | "delayed" | "completed" | "prioritized";
export type QueueJobDirection = "asc" | "desc";

export type QueueJobSummary = {
  id: string;
  queueName: string;
  name: string;
  status: QueueJobStatus;
  shop: string | null;
  shopDomain: string | null;
  attribution: QueueJobAttribution;
  attemptsMade: number;
  eventAt: string | null;
  failedReason: string;
};

export type QueueJobAttribution =
  "known" | "identified" | "unresolved" | "orphan";

export type QueueJobFacets = {
  shops: Array<{ value: string; label: string }>;
  hasOrphans: boolean;
  hasUnresolved: boolean;
  scanTruncated: boolean;
};

export type QueueJobSnapshot = {
  queueName: string;
  status: QueueJobStatus;
  shop: string;
  page: number;
  limit: number;
  direction: QueueJobDirection;
  jobs: QueueJobSummary[];
  facets: QueueJobFacets;
  hasPrevious: boolean;
  hasNext: boolean;
  knownTotal: number | null;
  scanTruncated: boolean;
};

export type QueueMonitorDefinition = {
  queueName: string;
  jobNames: string[];
  supportedJobNames?: string[];
};

export type QueueOverviewDefinition = {
  queueName: string;
  labelKey: string;
};

export type QueueOverviewQueue = QueueOverviewDefinition & {
  active: number;
};

export type QueueOverviewSnapshot = {
  observedAt: string;
  queues: QueueOverviewQueue[];
};

export class QueueMonitorUnavailableError extends Error {
  constructor() {
    super("Queue monitor unavailable");
    this.name = "QueueMonitorUnavailableError";
  }
}

export class InvalidFailedJobQueryError extends Error {
  constructor() {
    super("Invalid failed job query");
    this.name = "InvalidFailedJobQueryError";
  }
}

export class FailedJobNotFoundError extends Error {
  constructor() {
    super("Failed job not found");
    this.name = "FailedJobNotFoundError";
  }
}

export class QueueJobNotFoundError extends Error {
  constructor() {
    super("Queue job not found");
    this.name = "QueueJobNotFoundError";
  }
}

export class InvalidQueueJobQueryError extends Error {
  constructor() {
    super("Invalid queue job query");
    this.name = "InvalidQueueJobQueryError";
  }
}

const MAX_FAILED_JOB_SCAN = 1_000;
const MAX_FAILED_JOB_PAGE = 20;
const MAX_FAILED_JOB_LIMIT = 50;
const DEFAULT_FAILED_JOB_LIMIT = 25;
const MAX_QUEUE_JOB_SCAN = 1_000;
const MAX_QUEUE_JOB_PAGE = 100;
const MAX_QUEUE_JOB_LIMIT = 50;
const DEFAULT_QUEUE_JOB_LIMIT = 10;

type QueueReader = {
  toKey: (type: string) => string;
  waitUntilReady: () => Promise<unknown>;
  getJobCounts: (...types: JobType[]) => Promise<Record<string, number>>;
  getWorkersCount: () => Promise<number>;
  getJobs: (
    types: JobType | JobType[],
    start?: number,
    end?: number,
    asc?: boolean,
  ) => Promise<QueueJob[]>;
  getJob: (jobId: string) => Promise<QueueJob | undefined>;
  getJobState: (jobId: string) => Promise<string>;
};

type QueueJob = {
  id?: string;
  name: string;
  attemptsMade: number;
  data?: unknown;
  timestamp?: number;
  delay?: number;
  processedOn?: number;
  finishedOn?: number;
  failedReason?: string;
  stacktrace?: string[] | null;
};

type RedisReader = {
  waitUntilReady: () => Promise<unknown>;
  get?: (key: string) => Promise<string | null>;
  xrevrange: (
    key: string,
    end: string,
    start: string,
    countToken: "COUNT",
    count: string,
  ) => Promise<unknown>;
};

type QueueMonitorOptions = {
  redisUrl?: string;
  now?: () => Date;
  queueFactory?: (queueName: string, redisUrl: string) => QueueReader;
  redisFactory?: (redisUrl: string) => RedisReader;
};

const queueDefinitions: QueueMonitorDefinition[] = [
  {
    queueName: SHOPIFY_WEBHOOK_QUEUE_CONTRACTS.CHECKOUT_EVENTS.queueName,
    jobNames: [
      SHOPIFY_WEBHOOK_QUEUE_CONTRACTS.CHECKOUT_EVENTS.jobName,
      SHOPIFY_WEBHOOK_QUEUE_CONTRACTS.CHECKOUT_UPDATED_EVENTS.jobName,
      SHOPIFY_WEBHOOK_QUEUE_CONTRACTS.CART_ACTIVITY_EVENTS.jobName,
    ],
  },
  {
    queueName: SHOPIFY_WEBHOOK_QUEUE_CONTRACTS.ORDER_EVENTS.queueName,
    jobNames: [SHOPIFY_WEBHOOK_QUEUE_CONTRACTS.ORDER_EVENTS.jobName],
  },
  {
    queueName: PENDING_RECOVERY_CANDIDATE_QUEUE,
    jobNames: [EVALUATE_PENDING_RECOVERY_JOB, WOO_INITIAL_DISPATCH_JOB],
    supportedJobNames: [EVALUATE_PENDING_RECOVERY_JOB],
  },
  {
    queueName: RECOVERY_CAPACITY_RESUME_QUEUE,
    jobNames: [RESUME_CAPACITY_BLOCKED_RECOVERIES_JOB],
  },
  {
    queueName: RECOVERY_OUTREACH_FOLLOW_UP_QUEUE,
    jobNames: [RECOVERY_OUTREACH_FOLLOW_UP_JOB],
  },
  {
    queueName: SHOPIFY_WEBHOOK_QUEUE_CONTRACTS.SHOPIFY_DISCOUNT_SYNC.queueName,
    jobNames: [SHOPIFY_WEBHOOK_QUEUE_CONTRACTS.SHOPIFY_DISCOUNT_SYNC.jobName],
  },
  {
    queueName: BILLING_SUBSCRIPTION_RECONCILE_QUEUE_NAME,
    jobNames: [BILLING_SUBSCRIPTION_RECONCILE_JOB_NAME],
  },
  {
    queueName: WHATSAPP_QUEUE_NAME,
    jobNames: [...WHATSAPP_JOB_NAMES],
  },
  {
    queueName: MERCHANT_COMMUNICATIONS_QUEUE_NAME,
    jobNames: [
      ...Object.values(MERCHANT_COMMUNICATIONS_JOB_NAMES),
      ...EXTRA_COMMUNICATION_JOB_NAMES,
    ],
  },
  {
    queueName: WOO_CHECKOUT_CAPTURE_QUEUE,
    jobNames: [WOO_CHECKOUT_CAPTURE_JOB],
  },
  { queueName: WOO_ORDER_CAPTURE_QUEUE, jobNames: ["order-lifecycle"] },
  { queueName: WOO_COUPON_SYNC_QUEUE, jobNames: ["sync-woo-coupons"] },
  {
    queueName: MERCHANT_KNOWLEDGE_QUEUE_NAME,
    jobNames: [MERCHANT_KNOWLEDGE_PROCESS_JOB_NAME],
  },
];

const queueOverviewDefinitions: QueueOverviewDefinition[] = [
  {
    queueName: SHOPIFY_WEBHOOK_QUEUE_CONTRACTS.CHECKOUT_EVENTS.queueName,
    labelKey: "queue.checkoutEvents",
  },
  {
    queueName: SHOPIFY_WEBHOOK_QUEUE_CONTRACTS.ORDER_EVENTS.queueName,
    labelKey: "queue.orderEvents",
  },
  {
    queueName: PENDING_RECOVERY_CANDIDATE_QUEUE,
    labelKey: "queue.pendingRecoveries",
  },
  {
    queueName: RECOVERY_CAPACITY_RESUME_QUEUE,
    labelKey: "queue.recoveryCapacityResume",
  },
  {
    queueName: RECOVERY_OUTREACH_FOLLOW_UP_QUEUE,
    labelKey: "queue.recoveryOutreachFollowUp",
  },
  {
    queueName: SHOPIFY_WEBHOOK_QUEUE_CONTRACTS.SHOPIFY_DISCOUNT_SYNC.queueName,
    labelKey: "queue.shopifyDiscountSync",
  },
  {
    queueName: BILLING_SUBSCRIPTION_RECONCILE_QUEUE_NAME,
    labelKey: "queue.billingSubscriptionReconcile",
  },
  {
    queueName: WHATSAPP_QUEUE_NAME,
    labelKey: "queue.whatsappEvents",
  },
  {
    queueName: MERCHANT_COMMUNICATIONS_QUEUE_NAME,
    labelKey: "queue.merchantCommunications",
  },
  {
    queueName: WOO_CHECKOUT_CAPTURE_QUEUE,
    labelKey: "queue.wooCheckoutCapture",
  },
  { queueName: WOO_ORDER_CAPTURE_QUEUE, labelKey: "queue.wooOrderCapture" },
  { queueName: WOO_COUPON_SYNC_QUEUE, labelKey: "queue.wooCouponSync" },
  {
    queueName: MERCHANT_KNOWLEDGE_QUEUE_NAME,
    labelKey: "queue.merchantKnowledge",
  },
];

let cachedRedisUrl: string | undefined;
let cachedQueues: Map<string, QueueReader> | undefined;
let cachedRedis: RedisReader | undefined;
let cachedOverviewQueueUrl: string | undefined;
let cachedOverviewQueues: Map<string, QueueReader> | undefined;

export function getQueueMonitorDefinitions(): QueueMonitorDefinition[] {
  return queueDefinitions.map((definition) => ({
    queueName: definition.queueName,
    jobNames: [...definition.jobNames],
  }));
}

function getQueueDefinition(queueName: string) {
  return queueDefinitions.find(
    (definition) => definition.queueName === queueName,
  );
}

export function getQueueOverviewDefinitions(): QueueOverviewDefinition[] {
  return queueOverviewDefinitions.map((definition) => ({ ...definition }));
}

function createQueue(queueName: string, redisUrl: string): QueueReader {
  return new Queue(queueName, {
    connection: {
      url: redisUrl,
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      connectTimeout: QUEUE_OPERATION_TIMEOUT_MS,
      commandTimeout: QUEUE_OPERATION_TIMEOUT_MS,
    },
  });
}

function createRedis(redisUrl: string): RedisReader {
  const redis = new Redis(redisUrl, {
    lazyConnect: true,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: QUEUE_OPERATION_TIMEOUT_MS,
    commandTimeout: QUEUE_OPERATION_TIMEOUT_MS,
  });

  return {
    waitUntilReady: async () => {
      if (redis.status === "ready") return;
      if (redis.status === "wait" || redis.status === "end") {
        await redis.connect();
        return;
      }

      await new Promise<void>((resolve, reject) => {
        const onReady = () => {
          cleanup();
          resolve();
        };
        const onError = (error: Error) => {
          cleanup();
          reject(error);
        };
        const cleanup = () => {
          redis.off("ready", onReady);
          redis.off("error", onError);
        };

        redis.once("ready", onReady);
        redis.once("error", onError);
      });
    },
    get: (key) => redis.get(key),
    xrevrange: (...args) => redis.xrevrange(...args),
  };
}

function getQueueReaders(redisUrl: string, options: QueueMonitorOptions) {
  if (cachedQueues && cachedRedis && cachedRedisUrl === redisUrl) {
    return { queues: cachedQueues, redis: cachedRedis };
  }

  cachedQueues = new Map(
    queueDefinitions.map((definition) => [
      definition.queueName,
      options.queueFactory?.(definition.queueName, redisUrl) ??
        createQueue(definition.queueName, redisUrl),
    ]),
  );
  cachedRedis = options.redisFactory?.(redisUrl) ?? createRedis(redisUrl);
  cachedRedisUrl = redisUrl;
  return { queues: cachedQueues, redis: cachedRedis };
}

function clearQueueReaders(redisUrl: string) {
  if (cachedRedisUrl !== redisUrl) return;
  cachedQueues = undefined;
  cachedRedis = undefined;
  cachedRedisUrl = undefined;
}

function getOverviewQueueReaders(
  redisUrl: string,
  options: QueueMonitorOptions,
) {
  if (cachedOverviewQueues && cachedOverviewQueueUrl === redisUrl) {
    return { queues: cachedOverviewQueues };
  }

  cachedOverviewQueues = new Map(
    queueOverviewDefinitions.map((definition) => [
      definition.queueName,
      options.queueFactory?.(definition.queueName, redisUrl) ??
        createQueue(definition.queueName, redisUrl),
    ]),
  );
  cachedOverviewQueueUrl = redisUrl;
  return { queues: cachedOverviewQueues };
}

function withTimeout<T>(operation: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new QueueMonitorUnavailableError()),
      QUEUE_OPERATION_TIMEOUT_MS,
    );
    operation.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function parseLatestActivity(result: unknown): QueueMonitorActivity | null {
  if (
    !Array.isArray(result) ||
    result.length === 0 ||
    !Array.isArray(result[0])
  )
    return null;
  const entry = result[0] as [unknown, unknown];
  const id = typeof entry[0] === "string" ? entry[0] : "";
  const fields = Array.isArray(entry[1]) ? entry[1] : [];
  const eventIndex = fields.findIndex((field) => field === "event");
  const event =
    eventIndex >= 0 && typeof fields[eventIndex + 1] === "string"
      ? fields[eventIndex + 1]
      : null;
  const timestamp = Number(id.split("-")[0]);

  if (!event || !Number.isFinite(timestamp)) return null;
  return { event, observedAt: new Date(timestamp).toISOString() };
}

async function readLatestActivity(queue: QueueReader, redis: RedisReader) {
  const result = await withTimeout(
    redis.xrevrange(queue.toKey("events"), "+", "-", "COUNT", "1"),
  );
  return parseLatestActivity(result);
}

async function readQueue(
  queue: QueueReader,
  definition: QueueMonitorDefinition,
  redis: RedisReader,
) {
  const [counts, workers, lastActivity] = await withTimeout(
    Promise.all([
      queue.getJobCounts("waiting", "active", "delayed", "failed"),
      queue.getWorkersCount(),
      readLatestActivity(queue, redis),
    ]),
  );

  return {
    queueName: definition.queueName,
    jobNames: [...definition.jobNames],
    counts: {
      waiting: counts.waiting ?? 0,
      active: counts.active ?? 0,
      delayed: counts.delayed ?? 0,
      failed: counts.failed ?? 0,
      workers,
    },
    lastActivity,
  };
}

function parsePositiveInteger(
  value: string | undefined,
  fallback: number,
  maximum: number,
) {
  if (value === undefined) return fallback;
  if (!/^\d+$/.test(value)) throw new InvalidFailedJobQueryError();
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > maximum) {
    throw new InvalidFailedJobQueryError();
  }
  return parsed;
}

function normalizeTimestamp(value: number | undefined) {
  return typeof value === "number" && Number.isFinite(value)
    ? new Date(value).toISOString()
    : null;
}

function normalizeShopValue(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  if (normalized.length === 0 || normalized.length > 253) return null;
  const labels = normalized.split(".");
  if (
    labels.length < 2 ||
    labels.some((label) => !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label))
  ) {
    return null;
  }
  return normalized;
}

function normalizeShopId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  if (normalized.length === 0 || normalized.length > 128) return null;
  if (/[^\x21-\x7e]/.test(normalized)) return null;
  return normalized;
}

function isWhatsAppQueue(queueName: string) {
  return queueName === WHATSAPP_QUEUE_NAME;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function extractQueueJobShop(
  queueName: string,
  jobName: string,
  data: unknown,
): string | null {
  const isShopifyQueue =
    queueName === SHOPIFY_WEBHOOK_QUEUE_CONTRACTS.CHECKOUT_EVENTS.queueName ||
    queueName === SHOPIFY_WEBHOOK_QUEUE_CONTRACTS.ORDER_EVENTS.queueName;
  const isShopifyDiscountSyncQueue =
    queueName ===
    SHOPIFY_WEBHOOK_QUEUE_CONTRACTS.SHOPIFY_DISCOUNT_SYNC.queueName;
  if (!isRecord(data)) return null;

  const definition = getQueueDefinition(queueName);
  const supportedJobNames =
    definition?.supportedJobNames ?? definition?.jobNames ?? [];
  if (!supportedJobNames.includes(jobName)) return null;
  if (isShopifyQueue) {
    if (!isRecord(data.tenant)) return null;
    return normalizeShopValue(data.tenant.shopDomain);
  }
  if (isShopifyDiscountSyncQueue) {
    return normalizeShopValue(data.shopDomain);
  }
  if (queueName === PENDING_RECOVERY_CANDIDATE_QUEUE) {
    return normalizeShopValue(data.shopDomain);
  }
  return null;
}

export function extractQueueJobShopId(
  queueName: string,
  jobName: string,
  data: unknown,
): string | null {
  if (!isRecord(data)) return null;

  const definition = getQueueDefinition(queueName);
  const supportedJobNames =
    definition?.supportedJobNames ?? definition?.jobNames ?? [];
  if (!supportedJobNames.includes(jobName)) return null;

  if (
    queueName === SHOPIFY_WEBHOOK_QUEUE_CONTRACTS.CHECKOUT_EVENTS.queueName ||
    queueName === SHOPIFY_WEBHOOK_QUEUE_CONTRACTS.ORDER_EVENTS.queueName
  ) {
    if (!isRecord(data.tenant)) return null;
    return normalizeShopId(data.tenant.shopId);
  }

  if (
    queueName ===
      SHOPIFY_WEBHOOK_QUEUE_CONTRACTS.SHOPIFY_DISCOUNT_SYNC.queueName ||
    queueName === PENDING_RECOVERY_CANDIDATE_QUEUE ||
    queueName === RECOVERY_CAPACITY_RESUME_QUEUE ||
    queueName === BILLING_SUBSCRIPTION_RECONCILE_QUEUE_NAME ||
    queueName === MERCHANT_KNOWLEDGE_QUEUE_NAME ||
    queueName === WOO_CHECKOUT_CAPTURE_QUEUE ||
    queueName === WOO_ORDER_CAPTURE_QUEUE ||
    queueName === WOO_COUPON_SYNC_QUEUE
  ) {
    return normalizeShopId(data.shopId);
  }

  return null;
}

function classifyQueueJob(
  queueName: string,
  jobName: string,
  data: unknown,
): {
  shop: string | null;
  shopDomain: string | null;
  attribution: QueueJobAttribution;
} {
  const shop = extractQueueJobShop(queueName, jobName, data);
  if (shop) return { shop, shopDomain: shop, attribution: "known" };

  const shopId = extractQueueJobShopId(queueName, jobName, data);
  if (shopId)
    return { shop: shopId, shopDomain: null, attribution: "identified" };

  return {
    shop: null,
    shopDomain: null,
    attribution: isWhatsAppQueue(queueName) ? "unresolved" : "orphan",
  };
}

function wooCheckoutReference(
  queueName: string,
  job: QueueJob,
): WooCheckoutReference | null {
  const data = job.data;
  if (!isRecord(data)) return null;
  let checkoutKey: unknown;
  if (
    queueName === WOO_CHECKOUT_CAPTURE_QUEUE &&
    job.name === WOO_CHECKOUT_CAPTURE_JOB
  ) {
    checkoutKey = data.checkoutKey;
  } else if (
    queueName === PENDING_RECOVERY_CANDIDATE_QUEUE &&
    job.name === EVALUATE_PENDING_RECOVERY_JOB &&
    data.source === "woocommerce"
  ) {
    checkoutKey = data.checkoutToken;
  }
  const shopId = extractQueueJobShopId(queueName, job.name, data);
  if (
    !shopId ||
    typeof checkoutKey !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9._:~-]{0,127}$/.test(checkoutKey)
  ) {
    return null;
  }
  return { shopId, checkoutKey };
}

function parseFailedJobSort(value: string | undefined): FailedJobSort {
  if (!value) return "failedAt";
  if (
    value === "failedAt" ||
    value === "attemptsMade" ||
    value === "name" ||
    value === "id"
  )
    return value;
  throw new InvalidFailedJobQueryError();
}

function parseFailedJobDirection(
  value: string | undefined,
): FailedJobDirection {
  if (!value) return "desc";
  if (value === "asc" || value === "desc") return value;
  throw new InvalidFailedJobQueryError();
}

function parseQueueJobStatus(value: string | undefined): QueueJobStatus {
  if (value === undefined || value === "failed") return "failed";
  if (
    value === "active" ||
    value === "waiting" ||
    value === "delayed" ||
    value === "completed" ||
    value === "prioritized"
  )
    return value;
  throw new InvalidQueueJobQueryError();
}

function parseRequiredQueueJobStatus(
  value: string | undefined,
): QueueJobStatus {
  if (value === undefined) throw new InvalidQueueJobQueryError();
  return parseQueueJobStatus(value);
}

function parseQueueJobDirection(value: string | undefined): QueueJobDirection {
  if (value === undefined || value === "desc") return "desc";
  if (value === "asc") return "asc";
  throw new InvalidQueueJobQueryError();
}

function parseQueueJobShop(value: string | undefined): string {
  if (value === undefined || value === "*") return "*";
  if (value === "__orphan__" || value === "__unresolved__") return value;
  if (value.startsWith("id:")) {
    const shopId = normalizeShopId(value.slice(3));
    if (!shopId) throw new InvalidQueueJobQueryError();
    return `id:${shopId}`;
  }
  const normalized = normalizeShopValue(value);
  if (!normalized) throw new InvalidQueueJobQueryError();
  return normalized;
}

function parseQueueJobPositiveInteger(
  value: string | undefined,
  fallback: number,
  maximum: number,
) {
  if (value === undefined) return fallback;
  if (!/^\d+$/.test(value)) throw new InvalidQueueJobQueryError();
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > maximum) {
    throw new InvalidQueueJobQueryError();
  }
  return parsed;
}

function queueJobEventAt(job: QueueJob, status: QueueJobStatus) {
  if (status === "failed" || status === "completed") {
    return (
      normalizeTimestamp(job.finishedOn) ??
      normalizeTimestamp(job.processedOn) ??
      normalizeTimestamp(job.timestamp)
    );
  }
  if (status === "active") {
    return (
      normalizeTimestamp(job.processedOn) ?? normalizeTimestamp(job.timestamp)
    );
  }
  if (status === "delayed") {
    return normalizeTimestamp(
      (job.timestamp ?? 0) + Math.max(job.delay ?? 0, 0),
    );
  }
  return normalizeTimestamp(job.timestamp);
}

function toQueueJobSummary(
  queueName: string,
  status: QueueJobStatus,
  job: QueueJob,
): QueueJobSummary {
  const attribution = classifyQueueJob(queueName, job.name, job.data);
  return {
    id: job.id ?? "",
    queueName,
    name: job.name,
    status,
    ...attribution,
    attemptsMade: job.attemptsMade,
    eventAt: queueJobEventAt(job, status),
    failedReason: status === "failed" ? (job.failedReason ?? "") : "",
  };
}

function matchesQueueJobShop(job: QueueJobSummary, filter: string) {
  if (filter === "*") return true;
  if (filter === "__orphan__") return job.attribution === "orphan";
  if (filter === "__unresolved__") return job.attribution === "unresolved";
  if (filter.startsWith("id:")) {
    return job.attribution === "identified" && job.shop === filter.slice(3);
  }
  return job.attribution === "known" && job.shop === filter;
}

function compareQueueJobs(
  left: QueueJobSummary,
  right: QueueJobSummary,
  direction: QueueJobDirection,
) {
  const eventResult = (left.eventAt ?? "").localeCompare(right.eventAt ?? "");
  const result =
    eventResult === 0 ? left.id.localeCompare(right.id) : eventResult;
  return direction === "asc" ? result : result * -1;
}

function buildQueueJobFacets(
  summaries: QueueJobSummary[],
  scanTruncated: boolean,
): QueueJobFacets {
  const shops = summaries
    .flatMap((job) => {
      if (!job.shop) return [];
      if (job.attribution === "identified") {
        return [{ value: `id:${job.shop}`, label: `Shop ID · ${job.shop}` }];
      }
      if (job.attribution === "known") {
        return [{ value: job.shop, label: job.shop }];
      }
      return [];
    })
    .filter(
      (shop, index, items) =>
        items.findIndex((candidate) => candidate.value === shop.value) ===
        index,
    )
    .sort((left, right) => left.label.localeCompare(right.label));
  return {
    shops,
    hasOrphans: summaries.some((job) => job.attribution === "orphan"),
    hasUnresolved: summaries.some((job) => job.attribution === "unresolved"),
    scanTruncated,
  };
}

function compareFailedJobs(
  left: FailedJobSummary,
  right: FailedJobSummary,
  sort: FailedJobSort,
) {
  if (sort === "attemptsMade") return left.attemptsMade - right.attemptsMade;
  if (sort === "failedAt")
    return (left.failedAt ?? "").localeCompare(right.failedAt ?? "");
  return left[sort].localeCompare(right[sort]);
}

export async function readFailedJobSnapshot(
  options: QueueMonitorOptions & {
    queueName?: string;
    page?: string;
    limit?: string;
    sort?: string;
    direction?: string;
  } = {},
): Promise<FailedJobSnapshot> {
  const queueName = options.queueName;
  const definition = queueName ? getQueueDefinition(queueName) : undefined;
  if (!definition) throw new InvalidFailedJobQueryError();

  const page = parsePositiveInteger(options.page, 1, MAX_FAILED_JOB_PAGE);
  const limit = parsePositiveInteger(
    options.limit,
    DEFAULT_FAILED_JOB_LIMIT,
    MAX_FAILED_JOB_LIMIT,
  );
  const sort = parseFailedJobSort(options.sort);
  const direction = parseFailedJobDirection(options.direction);
  const redisUrl = options.redisUrl ?? process.env.REDIS_URL;
  if (!redisUrl) throw new QueueMonitorUnavailableError();

  try {
    const { queues } = getQueueReaders(redisUrl, options);
    const queue = queues.get(definition.queueName);
    if (!queue) throw new QueueMonitorUnavailableError();
    await withTimeout(queue.waitUntilReady());
    const jobs = await withTimeout(
      queue.getJobs("failed", 0, MAX_FAILED_JOB_SCAN - 1, false),
    );
    const summaries = jobs.map((job) => ({
      id: job.id ?? "",
      queueName: definition.queueName,
      name: job.name,
      attemptsMade: job.attemptsMade,
      failedAt:
        typeof job.finishedOn === "number"
          ? new Date(job.finishedOn).toISOString()
          : null,
      failedReason: job.failedReason ?? "",
    }));
    const multiplier = direction === "asc" ? 1 : -1;
    summaries.sort((left, right) => {
      const result = compareFailedJobs(left, right, sort);
      return result === 0
        ? left.id.localeCompare(right.id)
        : result * multiplier;
    });
    const start = (page - 1) * limit;
    return {
      queueName: definition.queueName,
      page,
      limit,
      sort,
      direction,
      jobs: summaries.slice(start, start + limit),
    };
  } catch (error) {
    if (error instanceof InvalidFailedJobQueryError) throw error;
    throw new QueueMonitorUnavailableError();
  }
}

export async function readQueueJobSnapshot(
  options: QueueMonitorOptions & {
    queueName?: string;
    status?: string;
    shop?: string;
    page?: string;
    limit?: string;
    direction?: string;
  } = {},
): Promise<QueueJobSnapshot> {
  const queueName = options.queueName;
  const definition = queueName ? getQueueDefinition(queueName) : undefined;
  if (!definition) throw new InvalidQueueJobQueryError();

  const status = parseQueueJobStatus(options.status);
  const shop = parseQueueJobShop(options.shop);
  const page = parseQueueJobPositiveInteger(
    options.page,
    1,
    MAX_QUEUE_JOB_PAGE,
  );
  const limit = parseQueueJobPositiveInteger(
    options.limit,
    DEFAULT_QUEUE_JOB_LIMIT,
    MAX_QUEUE_JOB_LIMIT,
  );
  const direction = parseQueueJobDirection(options.direction);
  const redisUrl = options.redisUrl ?? process.env.REDIS_URL;
  if (!redisUrl) throw new QueueMonitorUnavailableError();

  try {
    const { queues } = getQueueReaders(redisUrl, options);
    const queue = queues.get(definition.queueName);
    if (!queue) throw new QueueMonitorUnavailableError();
    await withTimeout(queue.waitUntilReady());

    const otherStatuses = (
      [
        "failed",
        "active",
        "waiting",
        "delayed",
        "prioritized",
      ] as QueueJobStatus[]
    ).filter((candidate) => candidate !== status);
    const [selectedScan, ...facetScans] = await withTimeout(
      Promise.all([
        queue.getJobs(status, 0, MAX_QUEUE_JOB_SCAN - 1, false),
        ...otherStatuses.map((candidate) =>
          queue.getJobs(candidate, 0, MAX_QUEUE_JOB_SCAN - 1, false),
        ),
      ]),
    );
    const selectedSummaries = selectedScan.map((job) =>
      toQueueJobSummary(definition.queueName, status, job),
    );
    const facetSummaries = [
      ...selectedSummaries,
      ...facetScans.flatMap((jobs, index) =>
        jobs.map((job) =>
          toQueueJobSummary(definition.queueName, otherStatuses[index], job),
        ),
      ),
    ];
    const filtered = selectedSummaries
      .filter((job) => matchesQueueJobShop(job, shop))
      .sort((left, right) => compareQueueJobs(left, right, direction));
    const start = (page - 1) * limit;
    const end = start + limit;
    const listScanTruncated = selectedScan.length >= MAX_QUEUE_JOB_SCAN;

    return {
      queueName: definition.queueName,
      status,
      shop,
      page,
      limit,
      direction,
      jobs: filtered.slice(start, end),
      facets: buildQueueJobFacets(
        facetSummaries,
        selectedScan.length >= MAX_QUEUE_JOB_SCAN ||
          facetScans.some((jobs) => jobs.length >= MAX_QUEUE_JOB_SCAN),
      ),
      hasPrevious: page > 1,
      hasNext: listScanTruncated || end < filtered.length,
      knownTotal: listScanTruncated ? null : filtered.length,
      scanTruncated: listScanTruncated,
    };
  } catch (error) {
    if (error instanceof InvalidQueueJobQueryError) throw error;
    throw new QueueMonitorUnavailableError();
  }
}

export async function readQueueJobDetail(
  options: QueueMonitorOptions & {
    queueName?: string;
    status?: string;
    jobId?: string;
  } = {},
): Promise<QueueJobDetail> {
  const queueName = options.queueName;
  const definition = queueName ? getQueueDefinition(queueName) : undefined;
  const jobId = options.jobId;
  if (!definition || !jobId || jobId.length > 256) {
    throw new InvalidQueueJobQueryError();
  }
  const status = parseRequiredQueueJobStatus(options.status);
  const redisUrl = options.redisUrl ?? process.env.REDIS_URL;
  if (!redisUrl) throw new QueueMonitorUnavailableError();

  try {
    const { queues, redis } = getQueueReaders(redisUrl, options);
    const queue = queues.get(definition.queueName);
    if (!queue) throw new QueueMonitorUnavailableError();
    await withTimeout(queue.waitUntilReady());
    const [job, state] = await withTimeout(
      Promise.all([queue.getJob(jobId), queue.getJobState(jobId)]),
    );
    if (!job || state !== status) throw new QueueJobNotFoundError();

    const attribution = classifyQueueJob(
      definition.queueName,
      job.name,
      job.data,
    );
    const checkout = wooCheckoutReference(definition.queueName, job);
    const wooCheckoutObservation = checkout
      ? await readWooCheckoutObservation(checkout, async (key) => {
          await withTimeout(redis.waitUntilReady());
          if (!redis.get) throw new QueueMonitorUnavailableError();
          return withTimeout(redis.get(key));
        })
      : undefined;
    return {
      id: job.id ?? jobId,
      queueName: definition.queueName,
      name: job.name,
      status,
      ...attribution,
      attemptsMade: job.attemptsMade,
      timestamp: normalizeTimestamp(job.timestamp),
      processedOn: normalizeTimestamp(job.processedOn),
      finishedOn: normalizeTimestamp(job.finishedOn),
      failedReason: status === "failed" ? (job.failedReason ?? "") : "",
      stacktrace: Array.isArray(job.stacktrace) ? [...job.stacktrace] : [],
      data: job.data ?? null,
      ...(wooCheckoutObservation ? { wooCheckoutObservation } : {}),
    };
  } catch (error) {
    if (
      error instanceof InvalidQueueJobQueryError ||
      error instanceof QueueJobNotFoundError
    ) {
      throw error;
    }
    throw new QueueMonitorUnavailableError();
  }
}

export async function readFailedJobDetail(
  options: QueueMonitorOptions & { queueName?: string; jobId?: string } = {},
): Promise<FailedJobDetail> {
  const queueName = options.queueName;
  const definition = queueName ? getQueueDefinition(queueName) : undefined;
  const jobId = options.jobId;
  if (!definition || !jobId || jobId.length > 256) {
    throw new InvalidFailedJobQueryError();
  }

  const redisUrl = options.redisUrl ?? process.env.REDIS_URL;
  if (!redisUrl) throw new QueueMonitorUnavailableError();

  try {
    const { queues } = getQueueReaders(redisUrl, options);
    const queue = queues.get(definition.queueName);
    if (!queue) throw new QueueMonitorUnavailableError();
    await withTimeout(queue.waitUntilReady());
    const [job, state] = await withTimeout(
      Promise.all([queue.getJob(jobId), queue.getJobState(jobId)]),
    );
    if (!job || state !== "failed") throw new FailedJobNotFoundError();

    return {
      id: job.id ?? jobId,
      queueName: definition.queueName,
      name: job.name,
      state,
      attemptsMade: job.attemptsMade,
      timestamp: normalizeTimestamp(job.timestamp),
      processedOn: normalizeTimestamp(job.processedOn),
      finishedOn: normalizeTimestamp(job.finishedOn),
      failedReason: job.failedReason ?? "",
      stacktrace: Array.isArray(job.stacktrace) ? [...job.stacktrace] : [],
      data: job.data ?? null,
    };
  } catch (error) {
    if (
      error instanceof InvalidFailedJobQueryError ||
      error instanceof FailedJobNotFoundError
    ) {
      throw error;
    }
    throw new QueueMonitorUnavailableError();
  }
}

export async function readQueueMonitorSnapshot(
  options: QueueMonitorOptions = {},
): Promise<QueueMonitorSnapshot> {
  const redisUrl = options.redisUrl ?? process.env.REDIS_URL;
  if (!redisUrl) throw new QueueMonitorUnavailableError();

  try {
    const { queues, redis } = getQueueReaders(redisUrl, options);
    await withTimeout(
      Promise.all([
        redis.waitUntilReady(),
        ...queueDefinitions.map((definition) => {
          const queue = queues.get(definition.queueName);
          if (!queue) throw new QueueMonitorUnavailableError();
          return queue.waitUntilReady();
        }),
      ]),
    );
    const queuesSnapshot = await Promise.all(
      queueDefinitions.map((definition) => {
        const queue = queues.get(definition.queueName);
        if (!queue) throw new QueueMonitorUnavailableError();
        return readQueue(queue, definition, redis);
      }),
    );
    return {
      observedAt: (options.now ?? (() => new Date()))().toISOString(),
      queues: queuesSnapshot,
    };
  } catch {
    clearQueueReaders(redisUrl);
    throw new QueueMonitorUnavailableError();
  }
}

export async function readQueueOverviewSnapshot(
  options: QueueMonitorOptions = {},
): Promise<QueueOverviewSnapshot> {
  const redisUrl = options.redisUrl ?? process.env.REDIS_URL;
  if (!redisUrl) throw new QueueMonitorUnavailableError();

  try {
    const { queues } = getOverviewQueueReaders(redisUrl, options);
    const overview = await withTimeout(
      Promise.all(
        queueOverviewDefinitions.map(async (definition) => {
          const queue = queues.get(definition.queueName);
          if (!queue) throw new QueueMonitorUnavailableError();
          await withTimeout(queue.waitUntilReady());
          const counts = await queue.getJobCounts("active");
          return {
            ...definition,
            active: counts.active ?? 0,
          };
        }),
      ),
    );

    return {
      observedAt: (options.now ?? (() => new Date()))().toISOString(),
      queues: overview,
    };
  } catch {
    throw new QueueMonitorUnavailableError();
  }
}
