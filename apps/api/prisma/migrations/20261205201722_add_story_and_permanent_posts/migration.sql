-- CreateEnum
CREATE TYPE "PostType" AS ENUM ('POST', 'STORY');

-- AlterTable
ALTER TABLE "Post" ADD COLUMN     "expiresAt" TIMESTAMP(3),
ADD COLUMN     "productId" TEXT,
ADD COLUMN     "resellerListingId" TEXT,
ADD COLUMN     "type" "PostType" NOT NULL DEFAULT 'POST';

-- CreateIndex
CREATE INDEX "Post_status_expiresAt_idx" ON "Post"("status", "expiresAt");

-- CreateIndex
CREATE INDEX "Post_productId_idx" ON "Post"("productId");

-- CreateIndex
CREATE INDEX "Post_resellerListingId_idx" ON "Post"("resellerListingId");

-- AddForeignKey
ALTER TABLE "Post" ADD CONSTRAINT "Post_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Post" ADD CONSTRAINT "Post_resellerListingId_fkey" FOREIGN KEY ("resellerListingId") REFERENCES "ResellerListing"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
