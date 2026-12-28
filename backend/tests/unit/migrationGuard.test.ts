import { readdirSync, readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkMigrations, inspectSql, sha256, type GuardConfig } from '../../prisma/migrationGuard.js';

const rules = (sql: string) => inspectSql(sql).map((item) => `${item.severity}:${item.rule}`);

describe('Migratsiya himoyasi: taqiqlangan amallar', () => {
  it.each([
    ['DROP TABLE "leads";', 'drop-object'],
    ['drop table if exists public.leads cascade;', 'drop-object'],
    ['DROP TYPE "LeadStatus";', 'drop-object'],
    ['DROP SCHEMA public CASCADE;', 'drop-object'],
    ['ALTER TABLE "leads" DROP COLUMN "notes";', 'drop-column'],
    ['ALTER TABLE "leads" DROP "notes";', 'drop-column'],
    ['ALTER TABLE "leads" ADD COLUMN "a" TEXT, DROP COLUMN IF EXISTS "notes";', 'drop-column'],
    ['TRUNCATE "calls";', 'truncate'],
    ['DELETE FROM "follow_ups" WHERE "status" = \'DONE\';', 'delete'],
    ['WITH gone AS (DELETE FROM "calls" RETURNING *) SELECT count(*) FROM gone;', 'delete'],
    ['DELETE /* izoh */ FROM "calls";', 'delete'],
    ['UPDATE "leads" SET "id" = gen_random_uuid();', 'change-id'],
    ['UPDATE "leads" SET "notes" = NULL, "id" = \'x\';', 'change-id'],
    ['ALTER TABLE "leads" DISABLE TRIGGER ALL;', 'disable-fk'],
    ["SET session_replication_role = 'replica';", 'disable-fk'],
    ['COMMIT;', 'transaction'],
    ['DO $$ BEGIN DELETE FROM "leads"; END $$;', 'procedural-destructive'],
    ['DO $body$ BEGIN DROP TABLE "leads"; END $body$;', 'procedural-destructive'],
  ])('%s', (sql, rule) => {
    expect(rules(sql)).toContain(`BLOCK:${rule}`);
  });
});

describe('Migratsiya himoyasi: yozma tasdiq kerak bo‘lgan amallar', () => {
  it.each([
    ['UPDATE "leads" SET "status" = \'LOST\' WHERE "status" = \'WON\';', 'update'],
    ['INSERT INTO "sources" ("id") VALUES (1) ON CONFLICT ("id") DO UPDATE SET "name" = \'x\';', 'update'],
    ['ALTER TABLE "payments" ALTER COLUMN "amount" SET DATA TYPE INTEGER;', 'column-type'],
    ['ALTER TABLE "leads" ALTER COLUMN "phone" SET NOT NULL;', 'set-not-null'],
    ['ALTER TABLE "leads" ADD COLUMN "x" DECIMAL(14,2) NOT NULL;', 'required-column'],
    ['ALTER TABLE "calls" DROP CONSTRAINT "calls_leadId_fkey";', 'drop-constraint'],
    ['ALTER TABLE "leads" RENAME COLUMN "notes" TO "note";', 'rename'],
    ['CREATE UNIQUE INDEX "leads_phone_key" ON "leads"("phone");', 'unique-index'],
    ['ALTER TYPE "LeadStatus" RENAME VALUE \'WON\' TO \'SOLD\';', 'alter-type'],
    ['DROP INDEX "leads_status_idx";', 'drop-other'],
    ['DO $$ BEGIN PERFORM 1; END $$;', 'procedural'],
    ['ALTER TABLE "trials" ADD CONSTRAINT "f" FOREIGN KEY ("leadId") REFERENCES "leads"("id") ON DELETE CASCADE;', 'cascade'],
    ['VACUUM FULL;', 'unknown'],
  ])('%s', (sql, rule) => {
    expect(rules(sql)).toContain(`REVIEW:${rule}`);
    expect(rules(sql).filter((item) => item.startsWith('BLOCK'))).toEqual([]);
  });
});

describe('Migratsiya himoyasi: faqat qo‘shadigan migratsiya erkin o‘tadi', () => {
  it('yangi jadval, ustun, indeks, enum qiymati va cheklov (yangi jadvalda)', () => {
    expect(
      inspectSql(`
        -- DROP TABLE izohda — xato emas
        /* DELETE FROM /* ichki */ ham */
        CREATE TYPE "TrialResult" AS ENUM ('DELETE FROM x', 'ATTENDED');
        ALTER TYPE "LeadActivityType" ADD VALUE 'TRIAL';
        CREATE TABLE "trials" ("id" TEXT NOT NULL, "leadId" TEXT NOT NULL, "delete" TEXT, CONSTRAINT "trials_pkey" PRIMARY KEY ("id"));
        CREATE UNIQUE INDEX "trials_leadId_key" ON "trials"("leadId");
        ALTER TABLE "trials" ADD CONSTRAINT "c" CHECK ("id" <> '');
        ALTER TABLE "trials" ADD CONSTRAINT "f" FOREIGN KEY ("leadId") REFERENCES "leads"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
        ALTER TABLE "leads" ADD COLUMN "lostAt" TIMESTAMP(3), ADD COLUMN "n" INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE "leads" ALTER COLUMN "phone" DROP NOT NULL;
        CREATE INDEX "leads_lostAt_idx" ON "leads"("lostAt");
        COMMENT ON TABLE "trials" IS 'TRUNCATE; -- matn';
      `),
    ).toEqual([]);
  });
});

describe('Migratsiya himoyasi: tasdiq va eski migratsiyalar', () => {
  const sql = 'UPDATE "leads" SET "lostAt" = "updatedAt";';
  const file = { name: '20270101000000_x', sql };
  const approval = { sha256: sha256(sql), approvedBy: 'Direktor', approvedAt: '2027-01-01', reason: 'Yangi ustunni to‘ldirish', rules: ['update'] };
  const config = (patch: Partial<GuardConfig>): GuardConfig => ({ baseline: {}, approvals: {}, ...patch });

  it('tasdiqsiz to‘xtaydi, to‘g‘ri tasdiq bilan o‘tadi', () => {
    expect(checkMigrations([file], config({}))).toHaveLength(1);
    expect(checkMigrations([file], config({ approvals: { [file.name]: approval } }))).toEqual([]);
  });

  it('tasdiqdan keyin SQL o‘zgarsa yoki sabab yozilmasa, tasdiq ishlamaydi', () => {
    const changed = { ...file, sql: 'UPDATE "leads" SET "status" = \'LOST\';' };
    expect(checkMigrations([changed], config({ approvals: { [file.name]: approval } })).map((item) => item.severity)).toEqual(['CONFIG', 'REVIEW']);
    expect(checkMigrations([file], config({ approvals: { [file.name]: { ...approval, reason: 'ok' } } }))).toHaveLength(1);
  });

  it('taqiqlangan amalni tasdiq ham ochmaydi', () => {
    const drop = { name: file.name, sql: 'DROP TABLE "leads";' };
    const approvals = { [file.name]: { ...approval, sha256: sha256(drop.sql), rules: ['drop-object'] } };
    expect(checkMigrations([drop], config({ approvals }))).toMatchObject([{ severity: 'BLOCK' }]);
  });

  it('qo‘llangan migratsiya matnini o‘zgartirish yoki o‘chirish ushlanadi', () => {
    const baseline = { [file.name]: sha256(sql) };
    expect(checkMigrations([file], config({ baseline }))).toEqual([]);
    expect(checkMigrations([{ ...file, sql: `${sql} ` }], config({ baseline }))).toMatchObject([{ severity: 'CONFIG' }]);
    expect(checkMigrations([], config({ baseline }))).toMatchObject([{ severity: 'CONFIG' }]);
  });

  it('repodagi barcha migratsiyalar himoyadan o‘tadi (CI shu yerda xavfli migratsiyani to‘xtatadi)', () => {
    const prismaDir = path.resolve(import.meta.dirname, '../../prisma');
    const dir = path.join(prismaDir, 'migrations');
    const files = readdirSync(dir)
      .filter((name) => existsSync(path.join(dir, name, 'migration.sql')))
      .map((name) => ({ name, sql: readFileSync(path.join(dir, name, 'migration.sql'), 'utf8') }));
    const repoConfig = JSON.parse(readFileSync(path.join(prismaDir, 'migration-guard.json'), 'utf8')) as GuardConfig;
    expect(checkMigrations(files, repoConfig)).toEqual([]);
  });
});
