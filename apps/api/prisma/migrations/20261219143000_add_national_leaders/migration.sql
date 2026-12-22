CREATE TABLE "NationalLeader" (
  "id" TEXT NOT NULL,
  "countryName" VARCHAR(120) NOT NULL,
  "countryCode" VARCHAR(2) NOT NULL,
  "leaderName" VARCHAR(140) NOT NULL,
  "officeTitle" VARCHAR(80) NOT NULL,
  "sourceUrl" VARCHAR(500) NOT NULL,
  "status" "RegistryStatus" NOT NULL DEFAULT 'PENDING',
  "verifiedAt" TIMESTAMP(3),
  "startDate" TIMESTAMP(3),
  "endDate" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "NationalLeader_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "NationalLeader_countryCode_key" ON "NationalLeader"("countryCode");
CREATE INDEX "NationalLeader_status_countryName_idx" ON "NationalLeader"("status", "countryName");
