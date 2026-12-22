ALTER TABLE "User" ADD COLUMN "citizenshipCountryCode" VARCHAR(2);
CREATE INDEX "User_citizenshipCountryCode_idx" ON "User"("citizenshipCountryCode");
