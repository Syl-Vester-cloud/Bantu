-- CreateEnum
CREATE TYPE "RegistryStatus" AS ENUM ('PENDING', 'VERIFIED', 'REJECTED');

-- CreateEnum
CREATE TYPE "KingdomLeaderTitle" AS ENUM ('KING', 'QUEEN', 'CHIEF');

-- CreateEnum
CREATE TYPE "TribalIdentityVisibility" AS ENUM ('PRIVATE', 'CONNECTIONS', 'PUBLIC');

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "fatherTribeId" TEXT,
ADD COLUMN     "motherTribeId" TEXT,
ADD COLUMN     "showInKingdomDirectory" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "tribalIdentityVisibility" "TribalIdentityVisibility" NOT NULL DEFAULT 'PRIVATE';

-- CreateTable
CREATE TABLE "Tribe" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "slug" VARCHAR(120) NOT NULL,
    "description" TEXT,
    "countryCode" VARCHAR(2),
    "status" "RegistryStatus" NOT NULL DEFAULT 'PENDING',
    "kingdomId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Tribe_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Kingdom" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "slug" VARCHAR(140) NOT NULL,
    "description" TEXT,
    "imageUrl" TEXT,
    "countryCode" VARCHAR(2),
    "status" "RegistryStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Kingdom_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KingdomLeadership" (
    "id" TEXT NOT NULL,
    "kingdomId" TEXT NOT NULL,
    "title" "KingdomLeaderTitle" NOT NULL,
    "leaderName" VARCHAR(120) NOT NULL,
    "description" TEXT,
    "imageUrl" TEXT,
    "status" "RegistryStatus" NOT NULL DEFAULT 'PENDING',
    "verifiedAt" TIMESTAMP(3),
    "startDate" TIMESTAMP(3),
    "endDate" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "KingdomLeadership_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Tribe_slug_key" ON "Tribe"("slug");

-- CreateIndex
CREATE INDEX "Tribe_name_idx" ON "Tribe"("name");

-- CreateIndex
CREATE INDEX "Tribe_status_idx" ON "Tribe"("status");

-- CreateIndex
CREATE INDEX "Tribe_kingdomId_idx" ON "Tribe"("kingdomId");

-- CreateIndex
CREATE UNIQUE INDEX "Kingdom_slug_key" ON "Kingdom"("slug");

-- CreateIndex
CREATE INDEX "Kingdom_name_idx" ON "Kingdom"("name");

-- CreateIndex
CREATE INDEX "Kingdom_status_idx" ON "Kingdom"("status");

-- CreateIndex
CREATE INDEX "KingdomLeadership_kingdomId_status_idx" ON "KingdomLeadership"("kingdomId", "status");

-- CreateIndex
CREATE INDEX "KingdomLeadership_title_idx" ON "KingdomLeadership"("title");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_fatherTribeId_fkey" FOREIGN KEY ("fatherTribeId") REFERENCES "Tribe"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_motherTribeId_fkey" FOREIGN KEY ("motherTribeId") REFERENCES "Tribe"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Tribe" ADD CONSTRAINT "Tribe_kingdomId_fkey" FOREIGN KEY ("kingdomId") REFERENCES "Kingdom"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KingdomLeadership" ADD CONSTRAINT "KingdomLeadership_kingdomId_fkey" FOREIGN KEY ("kingdomId") REFERENCES "Kingdom"("id") ON DELETE CASCADE ON UPDATE CASCADE;
