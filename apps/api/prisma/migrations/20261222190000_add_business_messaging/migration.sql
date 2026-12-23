-- CreateEnum
CREATE TYPE "BusinessConnectionStatus" AS ENUM ('PENDING', 'ACCEPTED', 'DECLINED', 'BLOCKED');

-- AlterTable
ALTER TABLE "Conversation" ADD COLUMN     "initiatedByBusinessId" TEXT,
ADD COLUMN     "recipientBusinessId" TEXT;

-- AlterTable
ALTER TABLE "Message" ADD COLUMN     "senderBusinessId" TEXT;

-- CreateTable
CREATE TABLE "BusinessConnection" (
    "id" TEXT NOT NULL,
    "businessAId" TEXT NOT NULL,
    "businessBId" TEXT NOT NULL,
    "requestedByBusinessId" TEXT NOT NULL,
    "requestedById" TEXT NOT NULL,
    "status" "BusinessConnectionStatus" NOT NULL DEFAULT 'PENDING',
    "acceptedAt" TIMESTAMP(3),
    "declinedAt" TIMESTAMP(3),
    "blockedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BusinessConnection_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BusinessConnection_businessAId_status_idx" ON "BusinessConnection"("businessAId", "status");

-- CreateIndex
CREATE INDEX "BusinessConnection_businessBId_status_idx" ON "BusinessConnection"("businessBId", "status");

-- CreateIndex
CREATE INDEX "BusinessConnection_requestedById_createdAt_idx" ON "BusinessConnection"("requestedById", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "BusinessConnection_businessAId_businessBId_key" ON "BusinessConnection"("businessAId", "businessBId");

-- CreateIndex
CREATE INDEX "Conversation_initiatedByBusinessId_lastMessageAt_idx" ON "Conversation"("initiatedByBusinessId", "lastMessageAt");

-- CreateIndex
CREATE INDEX "Conversation_recipientBusinessId_lastMessageAt_idx" ON "Conversation"("recipientBusinessId", "lastMessageAt");

-- CreateIndex
CREATE INDEX "Message_senderBusinessId_createdAt_idx" ON "Message"("senderBusinessId", "createdAt");

-- AddForeignKey
ALTER TABLE "BusinessConnection" ADD CONSTRAINT "BusinessConnection_businessAId_fkey" FOREIGN KEY ("businessAId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BusinessConnection" ADD CONSTRAINT "BusinessConnection_businessBId_fkey" FOREIGN KEY ("businessBId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BusinessConnection" ADD CONSTRAINT "BusinessConnection_requestedByBusinessId_fkey" FOREIGN KEY ("requestedByBusinessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BusinessConnection" ADD CONSTRAINT "BusinessConnection_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_initiatedByBusinessId_fkey" FOREIGN KEY ("initiatedByBusinessId") REFERENCES "Business"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_recipientBusinessId_fkey" FOREIGN KEY ("recipientBusinessId") REFERENCES "Business"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Message" ADD CONSTRAINT "Message_senderBusinessId_fkey" FOREIGN KEY ("senderBusinessId") REFERENCES "Business"("id") ON DELETE SET NULL ON UPDATE CASCADE;

