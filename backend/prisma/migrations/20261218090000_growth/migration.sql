-- CRM 5.0, 6-bosqich (o'sish): maktablar (hudud va hamkorlik), qayta aloqa kampaniyalari. Faqat qo'shish.
-- CreateEnum
CREATE TYPE "SchoolZone" AS ENUM ('NEAR', 'MEDIUM', 'FAR');

-- CreateEnum
CREATE TYPE "SchoolPartnerStatus" AS ENUM ('NONE', 'CONTACTED', 'AGREED', 'ACTIVE', 'DECLINED');

-- CreateEnum
CREATE TYPE "CampaignStatus" AS ENUM ('ACTIVE', 'CLOSED');

-- CreateEnum
CREATE TYPE "CampaignResult" AS ENUM ('NO_ANSWER', 'INTERESTED', 'LATER', 'DECLINED');

-- AlterTable
ALTER TABLE "leads" ADD COLUMN     "schoolId" TEXT;

-- AlterTable
ALTER TABLE "students" ADD COLUMN     "schoolId" TEXT;

-- CreateTable
CREATE TABLE "schools" (
    "id" TEXT NOT NULL,
    "number" SMALLINT,
    "name" VARCHAR(120) NOT NULL,
    "area" VARCHAR(120),
    "zone" "SchoolZone",
    "partnerStatus" "SchoolPartnerStatus" NOT NULL DEFAULT 'NONE',
    "contactName" VARCHAR(120),
    "contactPhone" VARCHAR(32),
    "nextStep" VARCHAR(255),
    "nextStepAt" DATE,
    "notes" VARCHAR(1000),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "branchId" TEXT NOT NULL DEFAULT 'branch_main',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "schools_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campaigns" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "segments" TEXT[],
    "status" "CampaignStatus" NOT NULL DEFAULT 'ACTIVE',
    "startsOn" DATE NOT NULL,
    "endsOn" DATE,
    "branchId" TEXT NOT NULL DEFAULT 'branch_main',
    "createdById" TEXT,
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campaign_members" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "segment" VARCHAR(30) NOT NULL,
    "leadId" TEXT,
    "studentId" TEXT,
    "assigneeId" TEXT,
    "result" "CampaignResult",
    "attempts" SMALLINT NOT NULL DEFAULT 0,
    "lastContactAt" TIMESTAMP(3),
    "nextContactAt" DATE,
    "note" VARCHAR(500),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "campaign_members_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "schools_branchId_number_idx" ON "schools"("branchId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "schools_branchId_name_key" ON "schools"("branchId", "name");

-- CreateIndex
CREATE INDEX "campaigns_branchId_status_idx" ON "campaigns"("branchId", "status");

-- CreateIndex
CREATE INDEX "campaign_members_assigneeId_result_idx" ON "campaign_members"("assigneeId", "result");

-- CreateIndex
CREATE INDEX "campaign_members_leadId_idx" ON "campaign_members"("leadId");

-- CreateIndex
CREATE INDEX "campaign_members_studentId_idx" ON "campaign_members"("studentId");

-- CreateIndex
CREATE UNIQUE INDEX "campaign_members_campaignId_leadId_key" ON "campaign_members"("campaignId", "leadId");

-- CreateIndex
CREATE UNIQUE INDEX "campaign_members_campaignId_studentId_key" ON "campaign_members"("campaignId", "studentId");

-- CreateIndex
CREATE INDEX "leads_schoolId_idx" ON "leads"("schoolId");

-- CreateIndex
CREATE INDEX "students_schoolId_idx" ON "students"("schoolId");

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "schools"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "students" ADD CONSTRAINT "students_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "schools"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schools" ADD CONSTRAINT "schools_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_members" ADD CONSTRAINT "campaign_members_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_members" ADD CONSTRAINT "campaign_members_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "leads"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_members" ADD CONSTRAINT "campaign_members_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_members" ADD CONSTRAINT "campaign_members_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Kampaniya kontakti aynan bitta: lid yoki o'quvchi
ALTER TABLE "campaign_members" ADD CONSTRAINT "campaign_members_one_target_check" CHECK (num_nonnulls("leadId", "studentId") = 1);
