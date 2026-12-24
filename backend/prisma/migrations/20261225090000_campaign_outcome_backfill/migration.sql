-- Lid kartasidan yozilgan qo'ng'iroq natijalari endi kampaniyada ham hisoblanadi (leadOutcome.service).
-- Bir martalik to'ldirish: faol kampaniyadagi, hali natijasi yo'q lidlarga kampaniya ochilgandan keyin
-- jurnalga yozilgan natijalar ko'chiriladi. Kampaniya oynasidan yozilgan natijalarga tegilmaydi.
WITH outcomes AS (
  SELECT
    m."id" AS member_id,
    m."leadId" AS lead_id,
    a."createdAt" AS at,
    a."metadata"->>'outcome' AS outcome,
    a."metadata"->>'nextAt' AS next_at,
    ROW_NUMBER() OVER (PARTITION BY m."id" ORDER BY a."createdAt" DESC, a."id" DESC) AS position,
    COUNT(*) OVER (PARTITION BY m."id") AS attempts
  FROM "campaign_members" m
  JOIN "campaigns" c ON c."id" = m."campaignId" AND c."status" = 'ACTIVE'
  JOIN "audit_logs" a
    ON a."entityType" = 'lead'
   AND a."entityId" = m."leadId"
   AND a."action" = 'lead.outcome_recorded'
   AND a."createdAt" >= c."createdAt"
  WHERE m."result" IS NULL
    AND a."metadata"->>'outcome' IN ('NO_ANSWER', 'CALLBACK', 'INTERESTED', 'TRIAL_BOOKED', 'LOST')
)
UPDATE "campaign_members" m
SET
  "result" = (CASE o.outcome
    WHEN 'NO_ANSWER' THEN 'NO_ANSWER'
    WHEN 'CALLBACK' THEN 'LATER'
    WHEN 'LOST' THEN 'DECLINED'
    ELSE 'INTERESTED'
  END)::"CampaignResult",
  "attempts" = o.attempts,
  "lastContactAt" = o.at,
  "nextContactAt" = CASE WHEN o.outcome = 'LOST' THEN NULL ELSE (o.next_at::timestamptz AT TIME ZONE 'Asia/Tashkent')::date END,
  "note" = (
    SELECT LEFT(k."notes", 500) FROM "calls" k
    WHERE k."leadId" = o.lead_id AND k."createdAt" <= o.at
      AND k."createdAt" > o.at - INTERVAL '1 minute'
    ORDER BY k."createdAt" DESC LIMIT 1
  ),
  "updatedAt" = NOW()
FROM outcomes o
WHERE o.member_id = m."id" AND o.position = 1;
