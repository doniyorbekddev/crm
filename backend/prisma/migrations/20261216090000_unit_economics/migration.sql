-- CRM 5.0, 4-bosqich (unit-iqtisod): xona oylik xarajati va kursning minimal guruh hajmi. Faqat qo'shimcha ustunlar.

-- AlterTable
ALTER TABLE "courses" ADD COLUMN     "minGroupSize" SMALLINT NOT NULL DEFAULT 6;

-- AlterTable
ALTER TABLE "rooms" ADD COLUMN     "monthlyCost" DECIMAL(14,2) NOT NULL DEFAULT 0;
