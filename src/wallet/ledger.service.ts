import { Injectable } from '@nestjs/common';
import { GraphQLError } from 'graphql';
import { IdempotencyStatus, Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { loadBalances } from './balance.js';
import { claimIdempotencyKey } from './idempotency.js';
import { AccountModel, TransactionStatus } from './models.js';

type LockedAccount = {
  id: number;
  currency: string;
};

type WalletCode =
  | 'NOT_FOUND'
  | 'INSUFFICIENT_FUNDS'
  | 'CURRENCY_MISMATCH'
  | 'SAME_ACCOUNT'
  | 'IDEMPOTENCY_CONFLICT'
  | 'BAD_IDEMPOTENCY_KEY';

type Performed<T> =
  | { kind: 'ok'; transactionId: number; value: T }
  | { kind: 'error'; code: WalletCode };

const MESSAGES: Record<WalletCode, string> = {
  NOT_FOUND: 'Account not found',
  INSUFFICIENT_FUNDS: 'Insufficient available balance',
  CURRENCY_MISMATCH: 'Accounts use different currencies',
  SAME_ACCOUNT: 'Transfer requires two different accounts',
  IDEMPOTENCY_CONFLICT:
    'Idempotency key was already used for a different operation',
  BAD_IDEMPOTENCY_KEY: 'Idempotency key must be 1 to 200 characters',
};

@Injectable()
export class LedgerService {
  constructor(private readonly prisma: PrismaService) {}

  deposit(
    accountId: number,
    amount: Prisma.Decimal,
    idempotencyKey: string,
  ): Promise<AccountModel> {
    return this.execute(
      idempotencyKey,
      'deposit',
      fingerprint('deposit', [accountId, amount.toFixed(2)]),
      async (tx) => {
        const account = await this.lockOne(tx, accountId);
        if (!account) {
          return { kind: 'error', code: 'NOT_FOUND' };
        }
        const created = await tx.transaction.create({
          data: {
            accountToId: account.id,
            amount,
            status: TransactionStatus.COMPLETED,
          },
        });
        return {
          kind: 'ok',
          transactionId: created.id,
          value: { id: account.id, currency: account.currency },
        };
      },
      (tx, transactionId) => this.replayAccount(tx, transactionId, 'to'),
    );
  }

  withdraw(
    accountId: number,
    amount: Prisma.Decimal,
    idempotencyKey: string,
  ): Promise<AccountModel> {
    return this.execute(
      idempotencyKey,
      'withdraw',
      fingerprint('withdraw', [accountId, amount.toFixed(2)]),
      async (tx) => {
        const account = await this.lockOne(tx, accountId);
        if (!account) {
          return { kind: 'error', code: 'NOT_FOUND' };
        }
        if (!(await this.hasAvailable(tx, account.id, amount))) {
          return { kind: 'error', code: 'INSUFFICIENT_FUNDS' };
        }
        const created = await tx.transaction.create({
          data: {
            accountFromId: account.id,
            amount,
            status: TransactionStatus.COMPLETED,
          },
        });
        return {
          kind: 'ok',
          transactionId: created.id,
          value: { id: account.id, currency: account.currency },
        };
      },
      (tx, transactionId) => this.replayAccount(tx, transactionId, 'from'),
    );
  }

  transfer(
    fromAccountId: number,
    toAccountId: number,
    amount: Prisma.Decimal,
    idempotencyKey: string,
  ): Promise<{ from: AccountModel; to: AccountModel }> {
    return this.execute(
      idempotencyKey,
      'transfer',
      fingerprint('transfer', [fromAccountId, toAccountId, amount.toFixed(2)]),
      async (tx) => {
        if (fromAccountId === toAccountId) {
          return { kind: 'error', code: 'SAME_ACCOUNT' };
        }
        const locked = await lockAccounts(tx, [fromAccountId, toAccountId]);
        const from = locked.find((account) => account.id === fromAccountId);
        const to = locked.find((account) => account.id === toAccountId);
        if (!from || !to) {
          return { kind: 'error', code: 'NOT_FOUND' };
        }
        if (from.currency !== to.currency) {
          return { kind: 'error', code: 'CURRENCY_MISMATCH' };
        }
        if (!(await this.hasAvailable(tx, from.id, amount))) {
          return { kind: 'error', code: 'INSUFFICIENT_FUNDS' };
        }
        const created = await tx.transaction.create({
          data: {
            accountFromId: from.id,
            accountToId: to.id,
            amount,
            status: TransactionStatus.COMPLETED,
          },
        });
        return {
          kind: 'ok',
          transactionId: created.id,
          value: {
            from: { id: from.id, currency: from.currency },
            to: { id: to.id, currency: to.currency },
          },
        };
      },
      async (tx, transactionId) => {
        const row = await tx.transaction.findUnique({
          where: { id: transactionId },
        });
        if (!row?.accountFromId || !row.accountToId) {
          throw new Error(
            `Completed transfer ${transactionId} is missing an account`,
          );
        }
        return {
          from: await this.loadAccount(tx, row.accountFromId),
          to: await this.loadAccount(tx, row.accountToId),
        };
      },
    );
  }

  private async execute<T>(
    rawKey: string,
    operation: string,
    requestHash: string,
    perform: (tx: Prisma.TransactionClient) => Promise<Performed<T>>,
    replay: (tx: Prisma.TransactionClient, transactionId: number) => Promise<T>,
  ): Promise<T> {
    const key = readKey(rawKey);
    const outcome = await this.prisma.$transaction(
      async (tx) => {
        const claim = await claimIdempotencyKey(tx, {
          key,
          operation,
          requestHash,
        });
        if (claim.kind === 'conflict') {
          return {
            kind: 'error' as const,
            code: 'IDEMPOTENCY_CONFLICT' as const,
          };
        }
        if (claim.kind === 'failed') {
          return {
            kind: 'error' as const,
            code: claim.errorCode as WalletCode,
          };
        }
        if (claim.kind === 'completed') {
          return {
            kind: 'value' as const,
            value: await replay(tx, claim.transactionId),
          };
        }
        const performed = await perform(tx);
        if (performed.kind === 'error') {
          await tx.idempotencyKey.update({
            where: { key },
            data: {
              status: IdempotencyStatus.FAILED,
              errorCode: performed.code,
            },
          });
          return { kind: 'error' as const, code: performed.code };
        }
        await tx.idempotencyKey.update({
          where: { key },
          data: {
            status: IdempotencyStatus.COMPLETED,
            transactionId: performed.transactionId,
          },
        });
        return { kind: 'value' as const, value: performed.value };
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
        timeout: 10_000,
      },
    );
    if (outcome.kind === 'error') {
      throw walletError(MESSAGES[outcome.code], outcome.code);
    }
    return outcome.value;
  }

  private async lockOne(
    tx: Prisma.TransactionClient,
    accountId: number,
  ): Promise<LockedAccount | undefined> {
    const [account] = await lockAccounts(tx, [accountId]);
    return account;
  }

  private async hasAvailable(
    tx: Prisma.TransactionClient,
    accountId: number,
    amount: Prisma.Decimal,
  ): Promise<boolean> {
    const balances = await loadBalances(tx, [accountId]);
    const available =
      balances.get(accountId)?.available ?? new Prisma.Decimal(0);
    return !available.lessThan(amount);
  }

  private async replayAccount(
    tx: Prisma.TransactionClient,
    transactionId: number,
    side: 'from' | 'to',
  ): Promise<AccountModel> {
    const row = await tx.transaction.findUnique({
      where: { id: transactionId },
    });
    const accountId = side === 'to' ? row?.accountToId : row?.accountFromId;
    if (!accountId) {
      throw new Error(
        `Completed idempotency key for transaction ${transactionId} has no account`,
      );
    }
    return this.loadAccount(tx, accountId);
  }

  private async loadAccount(
    tx: Prisma.TransactionClient,
    accountId: number,
  ): Promise<AccountModel> {
    const account = await tx.account.findUnique({ where: { id: accountId } });
    if (!account) {
      throw new Error(`Account ${accountId} is missing`);
    }
    return { id: account.id, currency: account.currency.trim() };
  }
}

async function lockAccounts(
  tx: Prisma.TransactionClient,
  ids: number[],
): Promise<LockedAccount[]> {
  const sorted = [...new Set(ids)].sort((left, right) => left - right);
  const rows = await tx.$queryRaw<Array<{ id: number; currency: string }>>`
    SELECT id, currency
    FROM accounts
    WHERE id IN (${Prisma.join(sorted)})
    ORDER BY id
    FOR UPDATE
  `;
  return rows.map((row) => ({
    id: Number(row.id),
    currency: row.currency.trim(),
  }));
}

function fingerprint(operation: string, parts: Array<string | number>): string {
  return [operation, ...parts].join('|');
}

function readKey(value: string): string {
  const key = value.trim();
  if (key.length === 0 || key.length > 200) {
    throw walletError(MESSAGES.BAD_IDEMPOTENCY_KEY, 'BAD_IDEMPOTENCY_KEY');
  }
  return key;
}

function walletError(message: string, code: string): GraphQLError {
  return new GraphQLError(message, { extensions: { code } });
}
