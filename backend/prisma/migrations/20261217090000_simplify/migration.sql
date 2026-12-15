-- CRM 5.0, 5-bosqich (soddalashtirish): rol bosh sahifasi va menyusi, ogohlantirish muddati. Faqat qo'shimcha ustunlar.

-- AlterTable
ALTER TABLE "roles" ADD COLUMN     "hiddenNav" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "homePage" VARCHAR(30);

-- AlterTable
ALTER TABLE "alerts" ADD COLUMN     "dueAt" TIMESTAMP(3);
