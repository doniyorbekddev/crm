# syntax=docker/dockerfile:1
# =====================================================================
# Sales CRM — backend (Express + Prisma)
#
# Bosqichlar:
#   build    — barcha bog‘liqliklar, Prisma client generatsiyasi va TypeScript kompilyatsiyasi
#   migrator — migratsiyalarni qo‘llash uchun (Prisma CLI shu yerda qoladi)
#   runtime  — yakuniy image: faqat production paketlari va `dist/`
#
# npm workspaces paketlarni ildizdagi node_modules ga yig‘adi, shuning uchun
# barcha nusxalar /app/node_modules bilan ishlaydi.
# =====================================================================

FROM node:24-alpine AS build
WORKDIR /app

# postinstall `prisma generate` ni chaqiradi — sxema va config oldindan kerak
COPY package.json package-lock.json ./
COPY backend/package.json ./backend/
COPY backend/prisma ./backend/prisma
COPY backend/prisma.config.ts ./backend/
RUN npm ci --workspace @crm/backend --include-workspace-root

COPY backend ./backend
# tsc standart heap chegarasiga (~1 GB) sig'maydi (2026-11-26 deploy "heap out of memory" bilan yiqildi).
# Faqat build uchun; server 2 GB RAM + 2 GB swap. Ishlab turgan ilovaga ta'sir qilmaydi.
RUN NODE_OPTIONS=--max-old-space-size=1536 npm run build --workspace @crm/backend

# ---------------------------------------------------------------------
# Migratsiyalar uchun (compose’dagi `migrate` servisi shu bosqichni ishlatadi)
# ---------------------------------------------------------------------
FROM build AS migrator
WORKDIR /app/backend
# Migratsiya — jadval tuzilmasi; ruxsatlar esa ma'lumot (`permissions` jadvalidagi yozuvlar).
# Yangi modul qo'shilganda uning ruxsati bazada bo'lmasa, sahifa hech kimda ochilmaydi —
# shuning uchun har deployda ikkalasi birga bajariladi. Skript idempotent: demo ma'lumot
# yaratmaydi va qo'lda o'zgartirilgan rol ruxsatlariga tegmaydi.
#
# Himoya (--require-gate): bazada ma'lumot bo'lsa, bu buyruq ikki holatda to'xtaydi:
#   1) serverda yangi deploy himoyasi hali o'rnatilmagan (deploy/.protection-active yo'q) — ESKI deploy.sh shu yerda
#      yiqiladi va ilova eski versiyada qoladi (birinchi o'rnatish: deploy/bootstrap.sh);
#   2) qo'llanmagan migratsiya bor — u faqat deploy.sh → safe-migrate.sh (zaxira, sinov, solishtirish) orqali o'tadi.
# Bo'sh bazaga birinchi o'rnatish avvalgidek ishlaydi.
CMD ["sh", "-c", "npx tsx prisma/checkMigrations.ts --require-gate && npx prisma migrate deploy && npm run db:sync-permissions"]

# ---------------------------------------------------------------------
# Yakuniy image
# ---------------------------------------------------------------------
FROM node:24-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production

# dumb-init — SIGTERM to‘g‘ri uzatilishi va zombi jarayonlar qolmasligi uchun
RUN apk add --no-cache dumb-init

COPY package.json package-lock.json ./
COPY backend/package.json ./backend/
# Prisma client build bosqichida generatsiya qilingan va `dist` ichiga kompilyatsiya qilingan,
# shuning uchun bu yerda `prisma generate` (postinstall) kerak emas.
RUN npm ci --omit=dev --ignore-scripts --workspace @crm/backend --include-workspace-root \
  && npm cache clean --force

COPY --from=build /app/backend/dist ./backend/dist

# Root emas, `node` foydalanuvchisi ostida ishlaydi
RUN chown -R node:node /app
# Hujjatlar papkasi (docker volume) ilova foydalanuvchisiga yozish uchun ochiq
RUN mkdir -p /app/uploads && chown -R node:node /app/uploads
USER node

WORKDIR /app/backend
EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# Qaysi commit ishlayotgani /api/health da ko'rinadi (deploy.sh beradi; qo'lda build'da — unknown).
# Ataylab oxirida: qiymat har deployda o'zgaradi, yuqoridagi qatlamlar (npm ci) keshdan olinadi.
ARG APP_VERSION=unknown
ARG APP_BUILT_AT=
ENV APP_VERSION=$APP_VERSION
ENV APP_BUILT_AT=$APP_BUILT_AT

ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "dist/server.js"]
