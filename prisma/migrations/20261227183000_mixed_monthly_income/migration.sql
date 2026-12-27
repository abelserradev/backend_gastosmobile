-- CreateEnum
CREATE TYPE "IncomeMode" AS ENUM ('USD', 'BS', 'MIXED');

-- AlterTable
ALTER TABLE "UserPreference" ADD COLUMN "incomeMode" "IncomeMode" NOT NULL DEFAULT 'USD',
ADD COLUMN "monthlyIncomeUsd" DECIMAL(14,2);

-- Backfill: el modo de cobro de filas en bolívares no debe quedar como USD.
UPDATE "UserPreference" SET "incomeMode" = 'BS' WHERE "defaultCurrency" = 'BS';
