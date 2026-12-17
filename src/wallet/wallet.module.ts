import { Module } from '@nestjs/common';
import { DecimalScalar } from './decimal.scalar.js';
import { LedgerService } from './ledger.service.js';
import {
  AccountResolver,
  LedgerResolver,
  UserResolver,
} from './wallet.resolver.js';

@Module({
  providers: [
    DecimalScalar,
    UserResolver,
    AccountResolver,
    LedgerResolver,
    LedgerService,
  ],
})
export class WalletModule {}
