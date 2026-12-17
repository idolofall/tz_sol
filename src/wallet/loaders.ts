import { PrismaService } from '../prisma/prisma.service.js';
import {
  BalanceRow,
  MonthlyStatView,
  TransactionView,
  loadBalances,
  loadMonthlyStats,
  loadTransactions,
} from './balance.js';

export type WalletLoaders = {
  balance: (accountId: number) => Promise<BalanceRow>;
  transactions: (accountId: number) => Promise<TransactionView[]>;
  monthlyStats: (userId: number) => Promise<MonthlyStatView[]>;
};

export function createLoaders(prisma: PrismaService): WalletLoaders {
  const balances = batch((ids: number[]) => loadBalances(prisma, ids));
  const transactions = batch((ids: number[]) => loadTransactions(prisma, ids));
  return {
    balance: (accountId) => balances.load(accountId),
    transactions: (accountId) => transactions.load(accountId),
    monthlyStats: (userId) => loadMonthlyStats(prisma, userId),
  };
}

function batch<V>(load: (keys: number[]) => Promise<Map<number, V>>) {
  let queue: number[] = [];
  let pending: Promise<Map<number, V>> | null = null;
  return {
    load(key: number): Promise<V> {
      queue.push(key);
      if (!pending) {
        pending = Promise.resolve().then(() => {
          const keys = queue;
          queue = [];
          pending = null;
          return load([...new Set(keys)]);
        });
      }
      const ticket = pending;
      return ticket.then((map) => {
        const value = map.get(key);
        if (value === undefined) {
          throw new Error(`Missing batched value for ${key}`);
        }
        return value;
      });
    },
  };
}
