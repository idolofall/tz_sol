import { Prisma } from '../generated/prisma/client.js';

const AMOUNT_PATTERN = /^(?:0|[1-9]\d{0,15})(?:\.\d{1,2})?$/;

export class AmountError extends Error {
  readonly code = 'BAD_AMOUNT' as const;

  constructor() {
    super(
      'Amount must be a positive decimal string with at most 2 fraction digits',
    );
    this.name = 'AmountError';
  }
}

export function toDecimal(value: unknown): Prisma.Decimal {
  if (value instanceof Prisma.Decimal) {
    return value;
  }
  if (typeof value === 'string' || typeof value === 'number') {
    return new Prisma.Decimal(value);
  }
  throw new Error('Expected a decimal amount');
}

export function parseAmount(value: string): Prisma.Decimal {
  if (!AMOUNT_PATTERN.test(value)) {
    throw new AmountError();
  }
  const amount = new Prisma.Decimal(value);
  if (!amount.greaterThan(0)) {
    throw new AmountError();
  }
  return amount;
}
