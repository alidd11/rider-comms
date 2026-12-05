/** Sandbox-only ingress. Signature verification is supplied by the server's
 * Stripe SDK (constructEvent on exact bytes, with its endpoint signing secret).
 * Never trust an HTTP body or JSON parser as a verifier. No entitlement writes. */
export const MAX_STRIPE_WEBHOOK_BYTES = 512 * 1024;

const RESOURCE_TYPES = {
  'checkout.session.completed': 'checkout.session',
  'checkout.session.async_payment_succeeded': 'checkout.session',
  'checkout.session.async_payment_failed': 'checkout.session',
  'customer.subscription.created': 'subscription',
  'customer.subscription.updated': 'subscription',
  'customer.subscription.deleted': 'subscription',
  'invoice.paid': 'invoice',
  'invoice.payment_failed': 'invoice',
  'charge.refunded': 'charge',
  'charge.dispute.created': 'dispute',
  'radar.early_fraud_warning.created': 'radar.early_fraud_warning',
} as const;
export type StripeWebhookType = keyof typeof RESOURCE_TYPES;
export type StripeWebhookReceipt = {
  accountId: string; eventId: string; eventType: StripeWebhookType; resourceId: string;
};

type VerifiedEvent = { id?: unknown; type?: unknown; livemode?: unknown; account?: unknown; context?: unknown; data?: { object?: { id?: unknown; object?: unknown } } };
export interface SandboxWebhookDependencies {
  /** Validated platform account and dedicated sandbox endpoint, not caller input. */
  accountId: string;
  verify(raw: Buffer, signature: string): unknown | Promise<unknown>;
  /** Resolve only after durable commit; duplicates must be idempotent. */
  enqueue(receipt: StripeWebhookReceipt): Promise<void>;
}
export type WebhookResult = { status: 200; outcome: 'queued' | 'ignored' } | { status: 400 | 413 | 503; outcome: 'invalid' | 'too_large' | 'retry' };

/** Preserve exact bytes and cap retained data. The HTTP server must also
 * enforce its request timeout; never log or retain the full payload. */
export async function readStripeWebhookBody(chunks: AsyncIterable<Buffer>): Promise<Buffer | null> {
  const retained: Buffer[] = [];
  let size = 0;
  for await (const chunk of chunks) {
    if (!Buffer.isBuffer(chunk)) throw new Error('Webhook request must be raw bytes');
    size += chunk.length;
    if (size > MAX_STRIPE_WEBHOOK_BYTES) return null;
    retained.push(chunk);
  }
  return Buffer.concat(retained, size);
}

export async function receiveSandboxStripeWebhook(deps: SandboxWebhookDependencies, raw: Buffer, signature: unknown): Promise<WebhookResult> {
  if (raw.length > MAX_STRIPE_WEBHOOK_BYTES) return { status: 413, outcome: 'too_large' };
  if (!raw.length || typeof signature !== 'string' || !signature.trim() || signature.length > 8192) return { status: 400, outcome: 'invalid' };
  if (!/^acct_[A-Za-z0-9]+$/.test(deps.accountId)) return { status: 503, outcome: 'retry' };
  let event: VerifiedEvent;
  try {
    const value = await deps.verify(raw, signature);
    if (!value || typeof value !== 'object') return { status: 400, outcome: 'invalid' };
    event = value as VerifiedEvent;
  } catch { return { status: 400, outcome: 'invalid' }; }
  // Platform events may omit account; the dedicated endpoint secret establishes
  // their origin. Never accept another Connect account or organisation context.
  if (event.livemode !== false || (event.account != null && event.account !== deps.accountId) || event.context != null || typeof event.id !== 'string' || !/^evt_[A-Za-z0-9]{1,251}$/.test(event.id) || typeof event.type !== 'string') return { status: 400, outcome: 'invalid' };
  if (!Object.prototype.hasOwnProperty.call(RESOURCE_TYPES, event.type)) return { status: 200, outcome: 'ignored' };
  const eventType = event.type as StripeWebhookType;
  const resource = event.data?.object;
  if (resource?.object !== RESOURCE_TYPES[eventType] || typeof resource.id !== 'string' || !/^[a-z][a-z0-9_]*_[A-Za-z0-9]+$/.test(resource.id) || resource.id.length > 255) return { status: 400, outcome: 'invalid' };
  try {
    await deps.enqueue({ accountId: deps.accountId, eventId: event.id, eventType, resourceId: resource.id });
  } catch { return { status: 503, outcome: 'retry' }; }
  return { status: 200, outcome: 'queued' };
}

/** Register in the ordered migration runner after migration coordination.
 * Only resource identifiers are stored, never raw webhook payloads or PII.
 * A future worker must re-fetch authoritative provider state; arrival order
 * is not subscription order. Mark processed in the same transaction as writes. */
export const STRIPE_WEBHOOK_INBOX_SQL = `
  CREATE TABLE IF NOT EXISTS stripe_sandbox_webhook_inbox (
    account_id TEXT NOT NULL,
    event_id TEXT NOT NULL,
    event_type TEXT NOT NULL,
    resource_id TEXT NOT NULL,
    received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    processed_at TIMESTAMPTZ,
    PRIMARY KEY (account_id, event_id)
  );
  CREATE INDEX IF NOT EXISTS stripe_sandbox_webhook_pending_idx
    ON stripe_sandbox_webhook_inbox (received_at, account_id, event_id)
    WHERE processed_at IS NULL;
`;

/** Use a sandbox-only database client. Conflicting receipts are refused;
 * identical retry deliveries preserve original received/processed timestamps. */
export async function enqueueSandboxStripeWebhook(client: { query(sql: string, params: string[]): Promise<{ rowCount: number | null }> }, receipt: StripeWebhookReceipt): Promise<void> {
  const result = await client.query(
    `INSERT INTO stripe_sandbox_webhook_inbox (account_id, event_id, event_type, resource_id)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (account_id, event_id) DO UPDATE SET event_id = EXCLUDED.event_id
     WHERE stripe_sandbox_webhook_inbox.event_type = EXCLUDED.event_type
       AND stripe_sandbox_webhook_inbox.resource_id = EXCLUDED.resource_id
     RETURNING event_id`,
    [receipt.accountId, receipt.eventId, receipt.eventType, receipt.resourceId],
  );
  if (result.rowCount !== 1) throw new Error('Stripe webhook receipt conflict');
}
