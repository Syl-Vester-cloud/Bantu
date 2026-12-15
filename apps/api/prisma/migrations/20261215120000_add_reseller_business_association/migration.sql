-- Associate new reseller listings with the reseller storefront business.
-- Nullable to preserve existing listings without guessing which business they belong to.
ALTER TABLE "ResellerListing" ADD COLUMN "businessId" TEXT;
CREATE INDEX "ResellerListing_businessId_status_idx" ON "ResellerListing"("businessId", "status");
ALTER TABLE "ResellerListing" ADD CONSTRAINT "ResellerListing_businessId_fkey"
  FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
