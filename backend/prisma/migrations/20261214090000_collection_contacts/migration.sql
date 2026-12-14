-- Kassa ishi (CRM 5.0, 1-bosqich): qarzdor bilan aloqa jurnali — natija, va'da sanasi, keyingi aloqa.
-- Faqat qo'shuvchi: yangi enumlar va jadval, mavjud jadvallarga tegilmaydi.

-- CreateEnum
CREATE TYPE "CollectionResult" AS ENUM ('PROMISED', 'NO_ANSWER', 'CALL_BACK', 'REFUSED', 'WRONG_NUMBER', 'CLAIMS_PAID', 'OTHER');

-- CreateEnum
CREATE TYPE "CollectionChannel" AS ENUM ('CALL', 'MESSAGE', 'IN_PERSON');

-- CreateTable
CREATE TABLE "collection_contacts" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "userId" TEXT,
    "channel" "CollectionChannel" NOT NULL DEFAULT 'CALL',
    "result" "CollectionResult" NOT NULL,
    "promisedDate" DATE,
    "promisedAmount" DECIMAL(14,2),
    "nextContactDate" DATE,
    "note" VARCHAR(500),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "collection_contacts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "collection_contacts_studentId_createdAt_idx" ON "collection_contacts"("studentId", "createdAt");

-- CreateIndex
CREATE INDEX "collection_contacts_createdAt_idx" ON "collection_contacts"("createdAt");

-- CreateIndex
CREATE INDEX "collection_contacts_promisedDate_idx" ON "collection_contacts"("promisedDate");

-- AddForeignKey
ALTER TABLE "collection_contacts" ADD CONSTRAINT "collection_contacts_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "collection_contacts" ADD CONSTRAINT "collection_contacts_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
