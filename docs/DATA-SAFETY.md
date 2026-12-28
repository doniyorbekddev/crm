# Ma'lumot xavfsizligi: migratsiya va deploy himoyasi

Qoida: **ma'lumot yo'qolmaydi, ruxsatsiz o'chirilmaydi, buzuvchi migratsiya o'tmaydi.**

## Himoya qatlamlari

| Qatlam | Qayerda | Nimani to'xtatadi |
|---|---|---|
| SQL himoyasi | `backend/prisma/migrationGuard.ts` (CI, deploy, migratsiya konteyneri) | Taqiqlangan va tasdiqlanmagan SQL |
| CI sharti | `scripts/lib/ci.sh` (`deploy.sh`, `pull-deploy.sh`, `bootstrap.sh`) | GitHub CI shu commit uchun yashil bo'lmasa yoki bilib bo'lmasa — butun deploy |
| Majburiy zaxira | `deploy/deploy.sh` → `backup-db.sh` → `verify-backup.sh` | Lokal zaxira olinmasa yoki vaqtinchalik bazaga tiklanmasa — butun deploy |
| Sinov nusxasi | `scripts/safe-migrate.sh` | Tiklanmaydigan zaxira; ma'lumotni o'zgartiradigan migratsiya |
| Oldin/keyin solishtirish | `scripts/data-snapshot.sh`, `scripts/data-compare.sh` | Yo'qolgan ID, o'zgargan qiymat, uzilgan bog'lanish |
| Konteyner himoyasi | `checkMigrations.ts --require-gate` | `docker compose up` orqali zaxirasiz migratsiya; himoyadan oldingi `deploy.sh` (belgi: `deploy/.protection-active`) |

## SQL qoidalari

- **Taqiq (tasdiq bilan ham o'tmaydi):** `DROP TABLE/COLUMN/TYPE/SCHEMA/SEQUENCE`, `TRUNCATE`, `DELETE FROM`, `MERGE`, ID almashtirish, tashqi kalit tekshiruvini o'chirish, qo'lda `COMMIT`.
- **Yozma tasdiq kerak:** `UPDATE`, ustun turi, `SET NOT NULL`, standart qiymatsiz majburiy ustun, cheklov/indeks olib tashlash, mavjud jadvalga yangi `UNIQUE`/`CHECK`, `RENAME`, `ON DELETE CASCADE`, `DO`/funksiya/trigger, tanilmagan buyruq.
- **Erkin:** yangi jadval, ustun, indeks, enum qiymati.

Himoyadan oldingi migratsiyalar `migration-guard.json` → `baseline` da sha256 bilan muhrlangan: matnini o'zgartirib bo'lmaydi.

### Tasdiq yozish

Rahbar roziligidan keyin `backend/prisma/migration-guard.json` → `approvals`:

```json
"20270110090000_lead_lost_at": {
  "sha256": "npx tsx prisma/checkMigrations.ts --hash <nom> natijasi",
  "approvedBy": "Kim ruxsat berdi",
  "approvedAt": "2027-01-10",
  "reason": "Nima uchun kerak",
  "rules": ["update"],
  "mayChange": ["leads"]
}
```

`mayChange` — mavjud qatorlari o'zgarishi kutilgan jadvallar. Unda ko'rsatilmagan jadval o'zgarsa, sinov nusxasidayoq to'xtaydi. SQL matni o'zgarsa, tasdiq bekor bo'ladi.

## Migratsiya qanday o'tadi

1. SQL himoyasi. 2. Zaxira vaqtinchalik bazaga tiklanadi, migratsiya avval o'sha yerda yuriladi va solishtiriladi. 3. Backend qisqa to'xtaydi, yakuniy `*-premigration.sql.gz` olinadi (muddati bo'yicha o'chirilmaydi). 4. Asosiy baza: surat → migratsiya → surat → solishtirish. 5. Backend qayta yoqiladi. Hisobot: `backups/integrity/<vaqt>/hisobot.txt`.

Kutilayotgan migratsiya bo'lmasa, 2–5 bajarilmaydi va backend to'xtamaydi.

`safe-migrate.sh` kodlari: `0` yaxshi · `1` to'xtadi, bazaga tegilmagan · `2` migratsiya yiqildi · `3` farq bor, rahbar qarori kerak · `4` backend yoqilmadi. Baza hech qachon avtomatik tiklanmaydi.

Suratda shaxsiy ma'lumot yo'q: faqat ID, md5, son, summa va status.

## Zaxira: ikki mustaqil bosqich

1. **Lokal** (`scripts/backup-db.sh`): gzip butunligi, yakunlovchi satr, jadvallar soni bazadagi bilan teng. Tarmoqqa bog'liq emas. Oxirgi 7 nusxa va `-premigration` nusxalar yoshidan qat'i nazar o'chirilmaydi.
2. **Tashqi** (`scripts/backup-offsite.sh`): Telegram/rsync. Xatosi lokal nusxaga ta'sir qilmaydi (`backup-db.sh` kodi `3`, deploy ogohlantirish bilan davom etadi). Holat `backups/tashqi-nusxa.status` da; CRM rahbarga ilova ichida ham xabar beradi; yuborilmagan nusxa keyingi safar qayta yuboriladi.

## Zaxiradan tiklash: ikki alohida buyruq

1. `./scripts/restore-db.sh <nusxa>` — faqat yangi `<baza>_tiklash_<vaqt>` bazasini yaratadi va tekshiradi (jadvallar, har jadvaldagi qatorlar soni, tashqi kalitlar, migratsiyalar). Ishlab turgan baza va ilovaga tegmaydi.
2. `./scripts/restore-swap.sh <baza>_tiklash_<vaqt>` — ilovani o'tkazadi. **Faqat rahbar ruxsati bilan**: ikkala bazani solishtirib ko'rsatadi, `ALMASHTIRISH <baza nomi>` iborasini so'raydi, hozirgi bazadan zaxira oladi. Avvalgi baza `<baza>_oldin_<vaqt>` nomi bilan qoladi; xuddi shu buyruq bilan unga qaytiladi.

## Lokal sinov

```bash
LOCAL_DB_BASE=postgresql://user:parol@localhost:5432 LOCAL_DB_NAME=nusxa ./scripts/safe-migrate.sh zaxira.sql.gz
npx vitest run tests/safeMigrate.test.ts tests/unit/migrationGuard.test.ts tests/unit/deployBackupGate.test.ts tests/unit/backupOffsite.test.ts   # backend/
```

Lokal rejim faqat localhost bilan ishlaydi.

## Birinchi deploy: himoyani ishlab turgan serverga chiqarish

Serverdagi eski `deploy.sh` himoyani bilmaydi, shuning uchun u **ishlatilmaydi**. Yangi `deploy.sh` commitning o'zidan olinadi. Har qadam rahbar ruxsati bilan:

Deployni uch joy boshlay oladi. Uchalasi ham `main` ga merge qilishdan **oldin** to'xtatiladi:

| Kim boshlaydi | To'xtatish | Qayta yoqish |
|---|---|---|
| Serverdagi 5 daqiqalik timer | `touch .deploy/pull-disabled` (serverda) | `rm .deploy/pull-disabled` |
| GitHub `Deploy (production)` — `main` da CI yashil bo'lsa, SSH orqali | `gh workflow disable deploy-production.yml` | `gh workflow enable deploy-production.yml` |
| GitHub `Health watch` — sayt javob bermasa `main` ni qayta deploy qiladi | `gh workflow disable health-watch.yml` | `gh workflow enable health-watch.yml` |

`Uptime` yoqilgan qoladi: u deploy qilmaydi, faqat sayt yiqilsa Telegram'ga yozadi.

1. Uchala yo'l to'xtatiladi. GitHub'da ketayotgan deploy yo'qligi tekshiriladi: `gh run list --workflow deploy-production.yml -L 1`.
2. Kamida bitta yangi zaxira nusxa server tashqarisida borligi tekshiriladi (Mac yoki Telegram).
3. PR merge qilinadi, `main` dagi CI yashil bo'lishi kutiladi.
4. Serverda:
   ```bash
   git fetch origin && git show <sha>:deploy/bootstrap.sh > /tmp/crm-bootstrap.sh
   bash /tmp/crm-bootstrap.sh --check <sha>    # faqat tekshiradi; uchala yo'l to'xtatilganini ham
   bash /tmp/crm-bootstrap.sh <sha>            # o'rnatadi
   ```
5. CRM tekshiriladi: `/api/health` dagi versiya, kirish, lidlar va to'lovlar soni.
6. Uchala yo'l qayta yoqiladi.

Biror qadam yiqilsa: hech narsa qayta yoqilmaydi, CRM eski versiyada qoladi, sabab aniqlanadi.

1-qadam unutilsa ham ma'lumot xavfsiz: eski `deploy.sh` yangi `migrate` konteynerini ishga tushiradi, u `deploy/.protection-active` belgisini topmaydi va to'xtaydi. Kod oldingi commitga qaytadi, konteynerlar almashmaydi. Belgini qo'lda yaratmang.

Himoyasiz versiyaga `rollback.sh` bilan qaytilsa, belgi olib tashlanadi: himoyani qayta o'rnatish yana `bootstrap.sh` orqali.

## Bo'sh serverga o'rnatish

Zaxira olinadigan baza yo'q: `FIRST_DEPLOY=yes ./deploy/deploy.sh`. Serverda muvaffaqiyatli deploy bo'lgan bo'lsa (`.deploy/last-good`) bu sozlama hisobga olinmaydi.
