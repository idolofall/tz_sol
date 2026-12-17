import {
  Args,
  Context,
  Int,
  Mutation,
  Parent,
  Query,
  ResolveField,
  Resolver,
} from '@nestjs/graphql';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { DecimalScalar } from './decimal.scalar.js';
import { LedgerService } from './ledger.service.js';
import { WalletLoaders } from './loaders.js';
import {
  AccountModel,
  MonthlyStatModel,
  TransactionModel,
  TransferPayload,
  UserModel,
} from './models.js';

type GraphqlContext = {
  loaders: WalletLoaders;
};

@Resolver(() => UserModel)
export class UserResolver {
  constructor(private readonly prisma: PrismaService) {}

  @Query(() => UserModel, { nullable: true })
  user(@Args('name') name: string): Promise<UserModel | null> {
    return this.prisma.user.findUnique({ where: { name } });
  }

  @ResolveField(() => [AccountModel])
  async accounts(@Parent() user: UserModel): Promise<AccountModel[]> {
    const rows = await this.prisma.account.findMany({
      where: { userId: user.id },
      orderBy: { id: 'asc' },
    });
    return rows.map((row) => ({
      id: row.id,
      currency: row.currency.trim(),
    }));
  }

  @ResolveField(() => [MonthlyStatModel])
  monthlyStats(
    @Parent() user: UserModel,
    @Context() context: GraphqlContext,
  ): Promise<MonthlyStatModel[]> {
    return context.loaders.monthlyStats(user.id);
  }
}

@Resolver(() => AccountModel)
export class AccountResolver {
  @ResolveField(() => DecimalScalar)
  async balance(
    @Parent() account: AccountModel,
    @Context() context: GraphqlContext,
  ): Promise<Prisma.Decimal> {
    const row = await context.loaders.balance(account.id);
    return row.balance;
  }

  @ResolveField(() => DecimalScalar)
  async available(
    @Parent() account: AccountModel,
    @Context() context: GraphqlContext,
  ): Promise<Prisma.Decimal> {
    const row = await context.loaders.balance(account.id);
    return row.available;
  }

  @ResolveField(() => [TransactionModel])
  transactions(
    @Parent() account: AccountModel,
    @Context() context: GraphqlContext,
  ): Promise<TransactionModel[]> {
    return context.loaders.transactions(account.id);
  }
}

@Resolver()
export class LedgerResolver {
  constructor(private readonly ledger: LedgerService) {}

  @Mutation(() => AccountModel)
  deposit(
    @Args('accountId', { type: () => Int }) accountId: number,
    @Args('amount', { type: () => DecimalScalar }) amount: Prisma.Decimal,
    @Args('idempotencyKey') idempotencyKey: string,
  ): Promise<AccountModel> {
    return this.ledger.deposit(accountId, amount, idempotencyKey);
  }

  @Mutation(() => AccountModel)
  withdraw(
    @Args('accountId', { type: () => Int }) accountId: number,
    @Args('amount', { type: () => DecimalScalar }) amount: Prisma.Decimal,
    @Args('idempotencyKey') idempotencyKey: string,
  ): Promise<AccountModel> {
    return this.ledger.withdraw(accountId, amount, idempotencyKey);
  }

  @Mutation(() => TransferPayload)
  transfer(
    @Args('fromAccountId', { type: () => Int }) fromAccountId: number,
    @Args('toAccountId', { type: () => Int }) toAccountId: number,
    @Args('amount', { type: () => DecimalScalar }) amount: Prisma.Decimal,
    @Args('idempotencyKey') idempotencyKey: string,
  ): Promise<TransferPayload> {
    return this.ledger.transfer(
      fromAccountId,
      toAccountId,
      amount,
      idempotencyKey,
    );
  }
}
