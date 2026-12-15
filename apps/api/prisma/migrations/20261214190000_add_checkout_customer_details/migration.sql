ALTER TABLE "Order"
  ADD COLUMN "customerName" VARCHAR(120),
  ADD COLUMN "customerPhone" VARCHAR(40),
  ADD COLUMN "customerEmail" VARCHAR(254),
  ADD COLUMN "customerNote" VARCHAR(1000),
  ADD COLUMN "checkoutKey" VARCHAR(180);

CREATE UNIQUE INDEX "Order_checkoutKey_key" ON "Order"("checkoutKey");

ALTER TABLE "OrderItem" ADD COLUMN "sourceCartItemId" VARCHAR(30);
ALTER TABLE "OrderItem" ADD COLUMN "backorderedQuantity" INTEGER NOT NULL DEFAULT 0;
