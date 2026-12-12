-- CreateEnum
CREATE TYPE "PostAudience" AS ENUM ('PUBLIC', 'CONNECTIONS', 'SELECTED_PEOPLE', 'ONLY_ME');

-- AlterTable
ALTER TABLE "Post" ADD COLUMN     "audience" "PostAudience" NOT NULL DEFAULT 'CONNECTIONS';

-- CreateTable
CREATE TABLE "PostAudienceRecipient" (
    "id" TEXT NOT NULL,
    "postId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PostAudienceRecipient_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PostAudienceRecipient_userId_postId_idx" ON "PostAudienceRecipient"("userId", "postId");

-- CreateIndex
CREATE UNIQUE INDEX "PostAudienceRecipient_postId_userId_key" ON "PostAudienceRecipient"("postId", "userId");

-- AddForeignKey
ALTER TABLE "PostAudienceRecipient" ADD CONSTRAINT "PostAudienceRecipient_postId_fkey" FOREIGN KEY ("postId") REFERENCES "Post"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PostAudienceRecipient" ADD CONSTRAINT "PostAudienceRecipient_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
