-- AlterTable
ALTER TABLE "Post" ADD COLUMN     "allowResharingToSell" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "allowSocialSharing" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "originalPostId" TEXT;

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "shortDescription" VARCHAR(500);

-- AlterTable
ALTER TABLE "ResellerListing" ADD COLUMN     "description" TEXT;

-- AddForeignKey
ALTER TABLE "Post" ADD CONSTRAINT "Post_originalPostId_fkey" FOREIGN KEY ("originalPostId") REFERENCES "Post"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
