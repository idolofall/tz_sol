import {
  Field,
  GraphQLISODateTime,
  Int,
  ObjectType,
  registerEnumType,
} from '@nestjs/graphql';
import { DecimalScalar } from './decimal.scalar.js';

export enum TransactionDirection {
  IN = 'IN',
  OUT = 'OUT',
}

export enum TransactionStatus {
  HELD = 'HELD',
  COMPLETED = 'COMPLETED',
  FAILED = 'FAILED',
}

registerEnumType(TransactionDirection, { name: 'TransactionDirection' });
registerEnumType(TransactionStatus, { name: 'TransactionStatus' });

@ObjectType()
export class TransactionModel {
  @Field(() => Int)
  id!: number;

  @Field(() => DecimalScalar)
  amount!: unknown;

  @Field(() => GraphQLISODateTime)
  createdAt!: Date;

  @Field(() => TransactionDirection)
  direction!: TransactionDirection;

  @Field(() => TransactionStatus)
  status!: TransactionStatus;
}

@ObjectType()
export class AccountModel {
  @Field(() => Int)
  id!: number;

  @Field()
  currency!: string;
}

@ObjectType()
export class MonthlyStatModel {
  @Field()
  month!: string;

  @Field()
  currency!: string;

  @Field(() => DecimalScalar)
  income!: unknown;

  @Field(() => DecimalScalar)
  expense!: unknown;

  @Field(() => Int)
  count!: number;
}

@ObjectType()
export class UserModel {
  @Field(() => Int)
  id!: number;

  @Field()
  name!: string;
}

@ObjectType()
export class TransferPayload {
  @Field(() => AccountModel)
  from!: AccountModel;

  @Field(() => AccountModel)
  to!: AccountModel;
}
