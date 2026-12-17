# Decisions

Why this project is built the way it is, in the owner's own words.


## Money type

Chosen: `NUMERIC(18, 2)` amounts, returned as a GraphQL `Decimal` string (`prisma/schema.prisma`, `src/wallet/decimal.scalar.ts`).

Amounts are stored as `NUMERIC(18, 2)` and leave GraphQL as a string with two fraction digits. Alice's `balance` in the README is therefore `"5723.68"`, with no binary-fraction tail. The wallet skill's `number` plus `Math.round(x * 100) / 100` does not hold up here: `0.1 + 0.2` in a double keeps a tail, and the same amount in the response would look like `5723.680000000001`. Whole cents in the API would be a reason to change the type.


## Primary keys and seed data

Chosen: `SERIAL` ids, with sequences set to `MAX(id)` after the seed (`prisma/migrations/20261211150000_decimal_balances/migration.sql`).

The seed inserts explicit ids, and the sequence stays at 1 after those rows. The `decimal_balances` migration then runs `setval(..., MAX(id))` for `users`, `accounts` and `transactions`. The first insert after the seed gets `MAX + 1` and does not collide with the existing row at `id = 1`.


## Balance and available

Chosen: `balance` is completed inflows minus completed outflows; `available` subtracts the remainder of outgoing `HELD` rows (`src/wallet/balance.ts`).

`balance` is completed inflows minus completed outflows. `available` is that figure minus the remainder of outgoing `HELD` rows: the hold amount minus child `COMPLETED` and `FAILED` rows via `parent_id`. An incoming hold does not reduce available funds. On Alice's account `101`, the outgoing hold of `45.67` (transaction 4) stays out of the balance and reduces `available`; the hold of `25.00` (25) is closed by a child `FAILED` of the same amount (26), so the remainder is zero; the `FAILED` of `150.00` (17) moves neither balance nor available.


## Monthly stats

Chosen: UTC month plus currency; completed external movements only (`src/wallet/balance.ts`).

Months are cut in UTC: `date_trunc('month', created_at AT TIME ZONE 'UTC')`. `2026-01-31T23:59:59.999Z` falls in January, `2026-02-01T00:00:00Z` in February. Only `COMPLETED` external movements are summed: money in from outside, from another user, or from another currency is income, and money out the same way is expense. A transfer between the user's own accounts in the same currency stays out of those columns. There is no separate refund or chargeback type; they follow the direction of the completed external movement. Different currencies are separate `month` + `currency` rows.


## Mutations and concurrency

Chosen: one Postgres transaction and `SELECT … FOR UPDATE` on the account rows, locked in id order (`src/wallet/ledger.service.ts`). A separate idempotency key covers retries.

A withdrawal and a transfer each run in one Postgres transaction. Account rows are taken with `SELECT … FOR UPDATE` in id order, then `available` is read. The second replica waits on that lock and sees the balance already written, so two withdrawals at the same time cannot drive one account negative. An in-process promise chain, as in the wallet skill, does not close that race: nginx does not pin a client to one replica, and the other process cannot see that `Map`. `idempotencyKey` covers a retry of the same request. Two different withdrawals stay on the row lock.


## Nested data in GraphQL

Chosen: field resolvers; balance, available and monthly stats are SQL aggregates; transaction rows load only when requested (`src/wallet/wallet.resolver.ts`, `src/wallet/loaders.ts`).

Fields resolve on their own. `balance`, `available` and `monthlyStats` are SQL aggregates, and transaction rows are read only when the field is in the query. The README query without `transactions` hits the database four times: the user by name, their accounts, one balance batch for every account id, and one stats query. A single `include` of every transaction, as in the nestjs-graphql skill, would still read every row for that query, even though the client did not ask for them.


## Database initialization

Chosen: a one-shot `migrate` service in `docker-compose.yml` runs `prisma migrate deploy` before either app replica starts.

Migrations run in the `migrate` service: one `prisma migrate deploy`, with `restart: "no"`. Both `app` replicas start after `service_completed_successfully`, so the schema is already applied by then. `migrate deploy && node` on each replica, as in the docker skill, would start the migration twice at once when two containers come up.


## Dockerfile

Chosen: multi-stage image; the runtime stage contains production dependencies and `dist` (`Dockerfile`).

The final image is the `runtime` stage: `node:24-alpine`, production dependencies and `dist`, running `node dist/main.js` as user `node`. Startup does not carry the Prisma CLI or the sources; those stay in the `build` and `migrate` stages. I have not measured the image size or the time until `/health`; I would check `docker image ls` and the log up to `Listening on`. A single stage with the whole toolchain was needed while the migration lived in the application start command. After the separate `migrate` service, the CLI in the runtime image is leftover weight.


## Template conventions

Chosen: single Nest app on port 3000, decimal amounts, database row locks, field resolvers, one-shot migrations, multi-stage image (`Dockerfile`, `docker-compose.yml`, `src/wallet`).

There is one Nest application on port 3000. Amounts are `Decimal`, mutations lock account rows, nested fields load through resolvers, migrations are one service before the replicas start, and the runtime image has no CLI. Two containers behind nginx serve the README query with exact amounts, without a race on the balance and without a second migration. Splitting this into a gateway and a ledger, as in the architecture skill, adds processes for one API, while the balance is already computed in one place. A 30-second balance cache shows the old figure after a withdrawal on the other replica until the TTL expires. Port `3917` from the nestjs skill disagrees with the README and with `PORT` in compose: both are already 3000. Prisma and testing were kept as written: the client lives in `src/generated/prisma`, specs live in `tests/`.


## What I delegated

Chosen: grill-me for the open decisions, then an agent for the code; checked with `npm test` and the README query.

I ran the open decisions through the grill-me skill first: questions on each branch until nothing was left that I would have silently taken as given. The code was built with an agent. The money, locking and migration choices were checked against two replicas and the README query. The check was `npm test` and that query.


## Idempotency

Chosen: required `idempotencyKey` on deposit, withdraw and transfer, stored in `idempotency_keys` (`prisma/schema.prisma`, `src/wallet/idempotency.ts`).

The key is required on deposit, withdraw and transfer and is written to `idempotency_keys` in the same transaction as the ledger row. A retry with the same key and the same body returns the accounts already created and does not insert a second transaction. The same key on another operation or another amount returns `IDEMPOTENCY_CONFLICT`, and a retry after an error returns the same error. The table can go if the client does not retry mutations, or if the gateway already drops the duplicate.
