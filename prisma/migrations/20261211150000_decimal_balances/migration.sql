-- AlterTable
ALTER TABLE "transactions"
ALTER COLUMN "amount" SET DATA TYPE DECIMAL(18,2)
USING ROUND(amount::numeric, 2);

-- AlterTable
ALTER TABLE "transactions" ALTER COLUMN "created_at" SET DEFAULT CURRENT_TIMESTAMP;

-- CreateIndex
CREATE UNIQUE INDEX "users_name_key" ON "users"("name");

-- CreateIndex
CREATE INDEX "accounts_user_id_idx" ON "accounts"("user_id");

-- CreateIndex
CREATE INDEX "transactions_account_from_id_idx" ON "transactions"("account_from");

-- CreateIndex
CREATE INDEX "transactions_account_to_id_idx" ON "transactions"("account_to");

-- CreateIndex
CREATE INDEX "transactions_parent_id_idx" ON "transactions"("parent_id");

-- The seed inserts explicit ids and leaves sequences at 1.
SELECT setval(pg_get_serial_sequence('users', 'id'), (SELECT MAX(id) FROM "users"));
SELECT setval(pg_get_serial_sequence('accounts', 'id'), (SELECT MAX(id) FROM "accounts"));
SELECT setval(pg_get_serial_sequence('transactions', 'id'), (SELECT MAX(id) FROM "transactions"));
