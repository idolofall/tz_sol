import { ApolloServerPluginLandingPageLocalDefault } from '@apollo/server/plugin/landingPage/default';
import { ApolloDriver, ApolloDriverConfig } from '@nestjs/apollo';
import { Module } from '@nestjs/common';
import { GraphQLModule } from '@nestjs/graphql';
import { GraphQLFormattedError } from 'graphql';
import { AppResolver } from './app.resolver.js';
import { HealthController } from './health/health.controller.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { PrismaService } from './prisma/prisma.service.js';
import { createLoaders } from './wallet/loaders.js';
import { WalletModule } from './wallet/wallet.module.js';

@Module({
  imports: [
    GraphQLModule.forRootAsync<ApolloDriverConfig>({
      driver: ApolloDriver,
      imports: [PrismaModule],
      inject: [PrismaService],
      useFactory: (prisma: PrismaService): ApolloDriverConfig => ({
        autoSchemaFile: true,
        playground: false,
        plugins: [ApolloServerPluginLandingPageLocalDefault()],
        context: () => ({ loaders: createLoaders(prisma) }),
        formatError: (formatted: GraphQLFormattedError) => {
          if (
            formatted.message.startsWith('Amount must be a positive decimal')
          ) {
            return {
              ...formatted,
              extensions: { ...formatted.extensions, code: 'BAD_AMOUNT' },
            };
          }
          return formatted;
        },
      }),
    }),
    PrismaModule,
    WalletModule,
  ],
  controllers: [HealthController],
  providers: [AppResolver],
})
export class AppModule {}
