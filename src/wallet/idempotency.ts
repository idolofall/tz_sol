import { IdempotencyStatus, Prisma } from '../generated/prisma/client.js';

export type IdempotencyClaim =
  | { kind: 'owned' }
  | { kind: 'completed'; transactionId: number }
  | { kind: 'failed'; errorCode: string }
  | { kind: 'conflict' };

type StoredKey = {
  operation: string;
  requestHash: string;
  status: string;
  errorCode: string | null;
  transactionId: number | null;
};

export async function claimIdempotencyKey(
  tx: Prisma.TransactionClient,
  input: { key: string; operation: string; requestHash: string },
): Promise<IdempotencyClaim> {
  const inserted = await tx.$queryRaw<Array<{ id: number }>>`
    INSERT INTO idempotency_keys (idempotency_key, operation, request_hash, status)
    VALUES (${input.key}, ${input.operation}, ${input.requestHash}, ${IdempotencyStatus.STARTED}::"idempotency_status")
    ON CONFLICT (idempotency_key) DO NOTHING
    RETURNING id
  `;
  if (inserted.length > 0) {
    return { kind: 'owned' };
  }

  const [existing] = await tx.$queryRaw<StoredKey[]>`
    SELECT
      operation,
      request_hash AS "requestHash",
      status::text AS status,
      error_code AS "errorCode",
      transaction_id AS "transactionId"
    FROM idempotency_keys
    WHERE idempotency_key = ${input.key}
    FOR UPDATE
  `;
  if (!existing) {
    throw new Error(`Idempotency key ${input.key} disappeared`);
  }
  if (
    existing.operation !== input.operation ||
    existing.requestHash !== input.requestHash
  ) {
    return { kind: 'conflict' };
  }
  if (
    existing.status === IdempotencyStatus.COMPLETED &&
    existing.transactionId !== null
  ) {
    return { kind: 'completed', transactionId: existing.transactionId };
  }
  if (
    existing.status === IdempotencyStatus.FAILED &&
    existing.errorCode !== null
  ) {
    return { kind: 'failed', errorCode: existing.errorCode };
  }
  throw new Error(`Idempotency key ${input.key} is still in progress`);
}
