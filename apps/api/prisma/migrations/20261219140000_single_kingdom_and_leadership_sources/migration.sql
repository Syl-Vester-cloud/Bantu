ALTER TABLE "KingdomLeadership" ADD COLUMN IF NOT EXISTS "sourceUrl" VARCHAR(500);

-- Preserve an existing single parental kingdom as the member's one kingdom.
-- If the two parental kingdoms differ and no primary was chosen, leave it unset
-- rather than guessing which kingdom the member identifies with.
UPDATE "User"
SET "primaryKingdomName" = COALESCE(NULLIF(BTRIM("fatherKingdomName"), ''), NULLIF(BTRIM("motherKingdomName"), ''))
WHERE "primaryKingdomName" IS NULL
  AND (
    NULLIF(BTRIM("fatherKingdomName"), '') IS NULL
    OR NULLIF(BTRIM("motherKingdomName"), '') IS NULL
    OR LOWER(BTRIM("fatherKingdomName")) = LOWER(BTRIM("motherKingdomName"))
  );
