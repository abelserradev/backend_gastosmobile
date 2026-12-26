-- CreateTable
CREATE TABLE "ExpenseCreateIdempotency" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "expenseId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExpenseCreateIdempotency_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ExpenseCreateIdempotency_expenseId_key" ON "ExpenseCreateIdempotency"("expenseId");

-- CreateIndex
CREATE UNIQUE INDEX "ExpenseCreateIdempotency_userId_endpoint_idempotencyKey_key" ON "ExpenseCreateIdempotency"("userId", "endpoint", "idempotencyKey");

-- CreateIndex
CREATE INDEX "ExpenseCreateIdempotency_userId_idx" ON "ExpenseCreateIdempotency"("userId");

-- AddForeignKey
ALTER TABLE "ExpenseCreateIdempotency" ADD CONSTRAINT "ExpenseCreateIdempotency_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
-- Diferible: el claim se inserta antes del gasto en la misma transacción.
ALTER TABLE "ExpenseCreateIdempotency" ADD CONSTRAINT "ExpenseCreateIdempotency_expenseId_fkey" FOREIGN KEY ("expenseId") REFERENCES "Expense"("id") ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED;
