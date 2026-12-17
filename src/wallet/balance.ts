import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TransactionDirection, TransactionStatus } from './models.js';
import { toDecimal } from './money.js';

type QueryClient = PrismaService | Prisma.TransactionClient;

export type BalanceRow = {
  balance: Prisma.Decimal;
  available: Prisma.Decimal;
};

export type TransactionView = {
  id: number;
  amount: Prisma.Decimal;
  createdAt: Date;
  direction: TransactionDirection;
  status: TransactionStatus;
};

export type MonthlyStatView = {
  month: string;
  currency: string;
  income: Prisma.Decimal;
  expense: Prisma.Decimal;
  count: number;
};

type SqlBalance = {
  account_id: number;
  balance: unknown;
  available: unknown;
};

type SqlStat = {
  month: string;
  currency: string;
  income: unknown;
  expense: unknown;
  count: number | bigint;
};

export async function loadBalances(
  db: QueryClient,
  accountIds: number[],
): Promise<Map<number, BalanceRow>> {
  const result = new Map<number, BalanceRow>();
  for (const id of accountIds) {
    result.set(id, {
      balance: new Prisma.Decimal(0),
      available: new Prisma.Decimal(0),
    });
  }
  if (accountIds.length === 0) {
    return result;
  }
  const rows = await db.$queryRaw<SqlBalance[]>`
    WITH completed AS (
      SELECT
        a.id AS account_id,
        COALESCE(SUM(CASE WHEN t.account_to = a.id THEN t.amount ELSE 0 END), 0)
          - COALESCE(SUM(CASE WHEN t.account_from = a.id THEN t.amount ELSE 0 END), 0) AS balance
      FROM accounts a
      LEFT JOIN transactions t
        ON t.status = 'COMPLETED'
       AND (t.account_from = a.id OR t.account_to = a.id)
      WHERE a.id IN (${Prisma.join(accountIds)})
      GROUP BY a.id
    ),
    holds AS (
      SELECT
        h.account_from AS account_id,
        COALESCE(SUM(GREATEST(0, h.amount - COALESCE(ch.released, 0))), 0) AS open_holds
      FROM transactions h
      LEFT JOIN (
        SELECT parent_id, SUM(amount) AS released
        FROM transactions
        WHERE status IN ('COMPLETED', 'FAILED')
          AND parent_id IS NOT NULL
        GROUP BY parent_id
      ) ch ON ch.parent_id = h.id
      WHERE h.status = 'HELD'
        AND h.account_from IN (${Prisma.join(accountIds)})
      GROUP BY h.account_from
    )
    SELECT
      c.account_id,
      c.balance,
      c.balance - COALESCE(h.open_holds, 0) AS available
    FROM completed c
    LEFT JOIN holds h ON h.account_id = c.account_id
  `;
  for (const row of rows) {
    result.set(Number(row.account_id), {
      balance: toDecimal(row.balance),
      available: toDecimal(row.available),
    });
  }
  return result;
}

export async function loadTransactions(
  db: QueryClient,
  accountIds: number[],
): Promise<Map<number, TransactionView[]>> {
  const grouped = new Map<number, TransactionView[]>(
    accountIds.map((id) => [id, []]),
  );
  if (accountIds.length === 0) {
    return grouped;
  }
  const rows = await db.transaction.findMany({
    where: {
      OR: [
        { accountFromId: { in: accountIds } },
        { accountToId: { in: accountIds } },
      ],
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  for (const row of rows) {
    for (const accountId of accountIds) {
      const incoming = row.accountToId === accountId;
      const outgoing = row.accountFromId === accountId;
      if (!incoming && !outgoing) {
        continue;
      }
      grouped.get(accountId)?.push({
        id: row.id,
        amount: toDecimal(row.amount),
        createdAt: row.createdAt,
        status: row.status as TransactionStatus,
        direction:
          incoming && !outgoing
            ? TransactionDirection.IN
            : TransactionDirection.OUT,
      });
    }
  }
  return grouped;
}

export async function loadMonthlyStats(
  db: QueryClient,
  userId: number,
): Promise<MonthlyStatView[]> {
  const rows = await db.$queryRaw<SqlStat[]>`
    WITH user_accounts AS (
      SELECT id, user_id, btrim(currency) AS currency
      FROM accounts
      WHERE user_id = ${userId}
    ),
    legs AS (
      SELECT
        to_char(date_trunc('month', t.created_at AT TIME ZONE 'UTC'), 'YYYY-MM') AS month,
        ua.currency AS currency,
        CASE
          WHEN t.account_to = ua.id
           AND (
             t.account_from IS NULL
             OR src.user_id IS DISTINCT FROM ua.user_id
             OR btrim(src.currency) IS DISTINCT FROM ua.currency
           )
          THEN t.amount ELSE 0
        END AS income,
        CASE
          WHEN t.account_from = ua.id
           AND (
             t.account_to IS NULL
             OR dst.user_id IS DISTINCT FROM ua.user_id
             OR btrim(dst.currency) IS DISTINCT FROM ua.currency
           )
          THEN t.amount ELSE 0
        END AS expense
      FROM transactions t
      JOIN user_accounts ua
        ON ua.id = t.account_from OR ua.id = t.account_to
      LEFT JOIN accounts src ON src.id = t.account_from
      LEFT JOIN accounts dst ON dst.id = t.account_to
      WHERE t.status = 'COMPLETED'
    )
    SELECT
      month,
      currency,
      SUM(income) AS income,
      SUM(expense) AS expense,
      COUNT(*)::int AS count
    FROM legs
    WHERE income > 0 OR expense > 0
    GROUP BY month, currency
    ORDER BY month ASC, currency ASC
  `;
  return rows.map((row) => ({
    month: row.month,
    currency: row.currency,
    income: toDecimal(row.income),
    expense: toDecimal(row.expense),
    count: Number(row.count),
  }));
}
