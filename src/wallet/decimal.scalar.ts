import { CustomScalar, Scalar } from '@nestjs/graphql';
import { GraphQLError, Kind, ValueNode } from 'graphql';
import { Prisma } from '../generated/prisma/client.js';
import { AmountError, parseAmount, toDecimal } from './money.js';

@Scalar('Decimal')
export class DecimalScalar implements CustomScalar<string, Prisma.Decimal> {
  description =
    'Money amount. Output is a decimal string with two fraction digits. Input is a positive decimal string with at most two fraction digits.';

  serialize(value: unknown): string {
    return toDecimal(value).toFixed(2);
  }

  parseValue(value: unknown): Prisma.Decimal {
    if (typeof value !== 'string') {
      throw badAmount();
    }
    return readAmount(value);
  }

  parseLiteral(ast: ValueNode): Prisma.Decimal {
    if (ast.kind !== Kind.STRING) {
      throw badAmount();
    }
    return readAmount(ast.value);
  }
}

function readAmount(value: string): Prisma.Decimal {
  try {
    return parseAmount(value);
  } catch (error) {
    if (error instanceof AmountError) {
      throw badAmount();
    }
    throw error;
  }
}

function badAmount(): GraphQLError {
  return new GraphQLError(
    'Amount must be a positive decimal string with at most 2 fraction digits',
    { extensions: { code: 'BAD_AMOUNT' } },
  );
}
