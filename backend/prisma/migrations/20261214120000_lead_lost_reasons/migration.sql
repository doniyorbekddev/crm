-- Sotuv (CRM 5.0, 2-bosqich): yo'qotilish sababi ro'yxatdan, "bahorda qayta aloqa" sanasi.
-- Faqat qo'shuvchi: yangi enum va ikki ustun. Mavjud "lostReason" matni o'zgarmaydi — yangi ustunlar
-- shu matndan kalit so'zlar bo'yicha to'ldiriladi (faqat LOST lidlar).

-- CreateEnum
CREATE TYPE "LeadLostReason" AS ENUM ('SEASON', 'DISTANCE', 'MONEY', 'PARENT', 'OTHER_CENTER', 'BUSY', 'NO_CONTACT', 'NOT_INTERESTED', 'MOVED', 'OTHER');

-- AlterTable
ALTER TABLE "leads" ADD COLUMN "lostReasonCode" "LeadLostReason",
ADD COLUMN "recontactAt" DATE;

-- CreateIndex
CREATE INDEX "leads_status_recontactAt_idx" ON "leads"("status", "recontactAt");

-- Backfill: matn apostroflarsiz, kichik harfda; birinchi mos kelgan guruh olinadi (mavsum eng ustun —
-- "dadasi unamadi, qishda sovuq, bahorda boradi" bahorda qayta aloqa ro'yxatiga tushishi kerak).
UPDATE "leads" AS l
SET "lostReasonCode" = c.code::"LeadLostReason"
FROM (
  SELECT id, CASE
    WHEN r ~ '(bahor|\mqish|sovuq|kun qisqa|kunlar qisqa|issiq|yozda|yozgi|keyinroq|keyinchalik|kelasi yil|sentabr|qorongu)' THEN 'SEASON'
    WHEN r ~ '(uzoq|obor|opke|olib bor|olib kel|transport|yolkira|yol kira)' THEN 'DISTANCE'
    WHEN r ~ '(pul|narx|qimmat|qimat|sharoit|tolov|moliya)' THEN 'MONEY'
    WHEN r ~ '(boshqa joy|boshqa oquv|boshqa markaz|boshqa kurs|boshqa ustoz|maktabida|maktabda org|maktabda oq|mahalla|repetitor|asher)' THEN 'OTHER_CENTER'
    WHEN r ~ '(vaqti yo|vaqt yo|\mband|boshqa fan|ulgur|ulgim|iloji yo)' THEN 'BUSY'
    WHEN r ~ '(kochib|kochdi|kochish|toshken|chet el|davlat|armiya|harbiy)' THEN 'MOVED'
    WHEN r ~ '(dada|otasi|onasi|ota-ona|ota ona|ruxsat|unama|rozi emas|rozi bolma)' THEN 'PARENT'
    WHEN r ~ '(aloqa|nomer|raqam|telni|telefon|kotarma|javob berma|ochirilgan|ochiq emas)' THEN 'NO_CONTACT'
    WHEN r ~ '(qiziq|kerakmas|keremas|kerak emas|\mkeme|oqimiman|oqimayman|oqitmi|bormiman|bormayman|ochirvor|xohlama|istama|fikridan)' THEN 'NOT_INTERESTED'
    ELSE 'OTHER'
  END AS code
  FROM (
    SELECT id, lower(translate(coalesce("lostReason", ''), '‘’ʻʼ`''', '')) AS r
    FROM "leads"
    WHERE "status" = 'LOST' AND "lostReasonCode" IS NULL
  ) AS n
) AS c
WHERE l.id = c.id;

-- Mavsumiy sabab bilan yo'qotilgan lidlar keyingi bahorda (15-fevral) qayta aloqa ro'yxatiga tushadi
UPDATE "leads"
SET "recontactAt" = make_date(
  EXTRACT(YEAR FROM (now() AT TIME ZONE 'Asia/Tashkent'))::int + CASE WHEN EXTRACT(MONTH FROM (now() AT TIME ZONE 'Asia/Tashkent')) >= 2 THEN 1 ELSE 0 END,
  2, 15)
WHERE "status" = 'LOST' AND "lostReasonCode" = 'SEASON' AND "recontactAt" IS NULL AND "deletedAt" IS NULL;
