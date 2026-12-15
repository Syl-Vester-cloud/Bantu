ALTER TABLE "Order"
  ADD COLUMN "shippingAddressLine1" VARCHAR(180),
  ADD COLUMN "shippingAddressLine2" VARCHAR(180),
  ADD COLUMN "shippingCity" VARCHAR(100),
  ADD COLUMN "shippingRegion" VARCHAR(100),
  ADD COLUMN "shippingPostalCode" VARCHAR(30),
  ADD COLUMN "shippingCountryCode" VARCHAR(10);
