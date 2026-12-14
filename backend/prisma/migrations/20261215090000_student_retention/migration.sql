-- CreateEnum
CREATE TYPE "StudentLeaveReason" AS ENUM ('SEASON', 'STUDY_LOAD', 'TRAVEL', 'HEALTH', 'MONEY', 'DISTANCE', 'SCHEDULE', 'NOT_SATISFIED', 'OTHER_CENTER', 'PRACTICE', 'OTHER');

-- CreateEnum
CREATE TYPE "RetentionActionKind" AS ENUM ('CALLED_PARENT', 'TALKED_STUDENT', 'EXTRA_LESSON', 'GROUP_CHANGE', 'PAYMENT_PLAN', 'MEETING', 'OTHER');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "NotificationType" ADD VALUE 'MONTHLY_REPORT';
ALTER TYPE "NotificationType" ADD VALUE 'RETENTION_REVIEW';

-- AlterTable
ALTER TABLE "students" ADD COLUMN     "expectedReturnAt" DATE,
ADD COLUMN     "leaveReason" "StudentLeaveReason",
ADD COLUMN     "riskSignals" JSONB;

-- AlterTable
ALTER TABLE "student_status_changes" ADD COLUMN     "reasonCode" "StudentLeaveReason",
ADD COLUMN     "returnDate" DATE;

-- CreateTable
CREATE TABLE "retention_actions" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "userId" TEXT,
    "kind" "RetentionActionKind" NOT NULL,
    "note" VARCHAR(500),
    "riskLevel" "RiskLevel",
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "retention_actions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "retention_actions_studentId_createdAt_idx" ON "retention_actions"("studentId", "createdAt");

-- CreateIndex
CREATE INDEX "retention_actions_createdAt_idx" ON "retention_actions"("createdAt");

-- CreateIndex
CREATE INDEX "students_status_expectedReturnAt_idx" ON "students"("status", "expectedReturnAt");

-- AddForeignKey
ALTER TABLE "retention_actions" ADD CONSTRAINT "retention_actions_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "retention_actions" ADD CONSTRAINT "retention_actions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Backfill: mavjud muzlatish/ketish sabablari (erkin matn) ro'yxatdagi sababga ajratiladi.
-- Faqat yangi ustunlar to'ldiriladi; matnli "reason" o'zgarmaydi.
UPDATE "student_status_changes" AS c
SET "reasonCode" = (
  CASE
    WHEN t.txt ~ 'amal[iy]*yot|amaliyot|ishga kirdi|ishlayap' THEN 'PRACTICE'
    WHEN t.txt ~ '(boshqa|bowqa|boshqa) *(joy|markaz|kurs)|boshqa joyda|bowqa joyda' THEN 'OTHER_CENTER'
    WHEN t.txt ~ 'olimpiad|maktab|imtihon|ekzamen|dtm|abituriyent' THEN 'STUDY_LOAD'
    WHEN t.txt ~ 'bahor|\mqish|sovuq|issiq' THEN 'SEASON'
    WHEN t.txt ~ 'kasal|shifoxon|operats|sog.?li' THEN 'HEALTH'
    WHEN t.txt ~ '\mpul|tolov|narx|qimmat' THEN 'MONEY'
    WHEN t.txt ~ 'uzoq|olib bor|transport' THEN 'DISTANCE'
    WHEN t.txt ~ 'vaqt|smena|grafik' THEN 'SCHEDULE'
    WHEN t.txt ~ 'qirg|rossiya|chet|xorij|ko.?chib|ketgan|ketdi|safar' THEN 'TRAVEL'
    ELSE 'OTHER'
  END
)::"StudentLeaveReason"
FROM (
  SELECT "id", lower(translate(coalesce("reason", ''), '‘’ʻʼ`''', '')) AS txt
  FROM "student_status_changes"
  WHERE "toStatus" IN ('FROZEN', 'DROPPED') AND "reasonCode" IS NULL AND btrim(coalesce("reason", '')) <> ''
) AS t
WHERE c."id" = t."id";

-- Hozir muzlatilgan/ketgan o'quvchilarning joriy sababi — oxirgi shu holatga o'tishdagi sabab
UPDATE "students" AS s
SET "leaveReason" = latest."reasonCode"
FROM (
  SELECT DISTINCT ON (c."studentId") c."studentId", c."toStatus", c."reasonCode"
  FROM "student_status_changes" c
  ORDER BY c."studentId", c."changedAt" DESC
) AS latest
WHERE s."id" = latest."studentId"
  AND s."status" IN ('FROZEN', 'DROPPED')
  AND latest."toStatus" = s."status"
  AND latest."reasonCode" IS NOT NULL
  AND s."leaveReason" IS NULL;
