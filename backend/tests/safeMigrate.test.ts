import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sha256, type Approval, type GuardConfig } from '../prisma/migrationGuard.js';
import { hasTestDatabase } from './helpers/db.js';

/**
 * scripts/safe-migrate.sh haqiqiy PostgreSQL va haqiqiy `prisma migrate deploy` bilan: ma'lumotni yo'qotishga ataylab
 * urinib ko'riladi. Testlar bazasiga (crm_test) tegilmaydi — alohida vaqtinchalik bazalar yaratiladi va o'chiriladi.
 */
const repoRoot = path.resolve(import.meta.dirname, '../..');
const TEMPLATE = `crm_safety_tpl_${process.pid}`;
const DATABASE = `crm_safety_${process.pid}`;
const MIGRATION = '20990101000000_test';
let base = '';
let sandbox = '';
let dump = '';
/** Shablon bazaning zaxirasi va boshlang'ich surati — bir marta olinadi, har testga nusxalanadi */
let shared = '';

async function admin(sql: string): Promise<void> {
  const client = new Client({ connectionString: `${base}/postgres` });
  await client.connect();
  try {
    await client.query(sql);
  } finally {
    await client.end();
  }
}

async function query<T extends object>(sql: string, database = DATABASE): Promise<T[]> {
  const client = new Client({ connectionString: `${base}/${database}` });
  await client.connect();
  try {
    return (await client.query(sql)).rows as T[];
  } finally {
    await client.end();
  }
}

const run = (command: string, args: string[], env: Record<string, string> = {}, cwd = sandbox) => {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', env: { ...process.env, LOCAL_DB_BASE: base, LOCAL_DB_NAME: DATABASE, ...env } });
  return { code: result.status, output: `${result.stdout}${result.stderr}` };
};
const snapshot = (file: string, like?: string) => {
  const result = run('bash', ['scripts/data-snapshot.sh', file, ...(like ? ['--like', like] : [])]);
  expect(result.code, result.output).toBe(0);
};
const migrate = (file = dump, env: Record<string, string> = {}) => run('bash', ['scripts/safe-migrate.sh', file], env);

function addMigration(sql: string, approval?: Partial<Approval>): void {
  const dir = path.join(sandbox, 'backend/prisma/migrations', MIGRATION);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'migration.sql'), sql);
  if (!approval) return;
  const file = path.join(sandbox, 'backend/prisma/migration-guard.json');
  const config = JSON.parse(readFileSync(file, 'utf8')) as GuardConfig;
  config.approvals[MIGRATION] = { sha256: sha256(sql), approvedBy: 'Test', approvedAt: '2026-12-27', reason: 'Avtomatik test uchun tasdiq', rules: [], ...approval };
  writeFileSync(file, JSON.stringify(config));
}

/** Asosiy baza boshlang'ich holatdan bir bayt ham farq qilmasligi */
async function expectUntouched(): Promise<void> {
  snapshot('keyin-test.tsv', 'oldin-test.tsv');
  const result = run('bash', ['scripts/data-compare.sh', 'oldin-test.tsv', 'keyin-test.tsv']);
  expect(result.code, result.output).toBe(0);
  expect(await query(`SELECT 1 FROM _prisma_migrations WHERE migration_name = '${MIGRATION}'`)).toEqual([]);
}

const restore = (file: string) => {
  const result = run('bash', ['scripts/restore-db.sh', file]);
  return { ...result, database: /TEKSHIRILDI: (\S+)\./.exec(result.output)?.[1] ?? '' };
};
/** Ilovani tiklangan bazaga o'tkazish — alohida buyruq va aniq ibora */
const swap = (database: string, answer = `ALMASHTIRISH ${database}`) => {
  const result = spawnSync('bash', ['scripts/restore-swap.sh', database], { cwd: sandbox, encoding: 'utf8', input: `${answer}\n`, env: { ...process.env, LOCAL_DB_BASE: base, LOCAL_DB_NAME: DATABASE } });
  return { code: result.status, output: `${result.stdout}${result.stderr}` };
};
const removeMigration = () => rmSync(path.join(sandbox, 'backend/prisma/migrations', MIGRATION), { recursive: true });

/** Saqlab qolingan avvalgi (`oldin`) yoki tiklangan (`tiklash`) bazalar — faqat shu test bazasiniki */
async function oldDatabases(kind = 'oldin'): Promise<string[]> {
  return (await query<{ datname: string }>(`SELECT datname FROM pg_database WHERE datname LIKE '${DATABASE}_${kind}_%'`, 'postgres')).map((row) => row.datname);
}

async function leftovers(): Promise<string[]> {
  return (await query<{ datname: string }>(`SELECT datname FROM pg_database WHERE datname LIKE 'crm_rehearsal_%'`, 'postgres')).map((row) => row.datname);
}

// CI'da baza yoki pg_dump yo'qligi "o'tkazib yuborildi" bo'lib ko'rinmasin
it.runIf(process.env.CRM_SAFETY_REQUIRED === '1')('himoya testlari haqiqatan PostgreSQL 17 bilan ishlayapti', async () => {
  expect(hasTestDatabase).toBe(true);
  expect(execFileSync('pg_dump', ['--version'], { encoding: 'utf8' })).toContain(' 17.');
  const client = new Client({ connectionString: process.env.TEST_DATABASE_URL });
  await client.connect();
  const { rows } = await client.query<{ server_version: string }>('SHOW server_version').finally(() => client.end());
  expect(rows[0]!.server_version).toMatch(/^17\./);
});

describe.skipIf(!hasTestDatabase)('Xavfsiz migratsiya: eski ma’lumot saqlanadi', { timeout: 180_000 }, () => {
  beforeAll(async () => {
    const url = new URL(process.env.TEST_DATABASE_URL!);
    base = `postgresql://${url.username}${url.password ? `:${url.password}` : ''}@${url.host}`.replace('://@', '://');
    await admin(`DROP DATABASE IF EXISTS "${TEMPLATE}"`);
    await admin(`CREATE DATABASE "${TEMPLATE}"`);
    const env = { ...process.env, DATABASE_URL: `${base}/${TEMPLATE}?schema=public`, NODE_ENV: 'development' };
    execFileSync('npx', ['--no-install', 'prisma', 'migrate', 'deploy'], { cwd: path.join(repoRoot, 'backend'), env, stdio: 'pipe' });
    execFileSync('npx', ['--no-install', 'prisma', 'db', 'seed'], { cwd: path.join(repoRoot, 'backend'), env, stdio: 'pipe' });
    shared = mkdtempSync(path.join(os.tmpdir(), 'crm-safe-shared-'));
    execFileSync('bash', ['-c', 'set -o pipefail; pg_dump "$1" --clean --if-exists | gzip > "$2"', 'x', `${base}/${TEMPLATE}`, path.join(shared, 'zaxira.sql.gz')], { stdio: 'pipe' });
    execFileSync('bash', ['scripts/data-snapshot.sh', path.join(shared, 'oldin.tsv')], { cwd: repoRoot, env: { ...process.env, LOCAL_DB_BASE: base, LOCAL_DB_NAME: TEMPLATE }, stdio: 'pipe' });
    // Shablondan nusxa olish uchun unga hech kim ulanib turmasligi kerak
    await admin(`ALTER DATABASE "${TEMPLATE}" ALLOW_CONNECTIONS false`);
    await admin(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${TEMPLATE}'`);
  }, 240_000);

  beforeEach(async () => {
    sandbox = mkdtempSync(path.join(os.tmpdir(), 'crm-safe-'));
    cpSync(path.join(repoRoot, 'scripts'), path.join(sandbox, 'scripts'), { recursive: true });
    mkdirSync(path.join(sandbox, 'backend'));
    cpSync(path.join(repoRoot, 'backend/prisma'), path.join(sandbox, 'backend/prisma'), { recursive: true });
    for (const file of ['prisma.config.ts', 'package.json', 'tsconfig.json']) cpSync(path.join(repoRoot, 'backend', file), path.join(sandbox, 'backend', file));
    symlinkSync(path.join(repoRoot, 'node_modules'), path.join(sandbox, 'node_modules'));
    if (existsSync(path.join(repoRoot, 'backend/node_modules'))) symlinkSync(path.join(repoRoot, 'backend/node_modules'), path.join(sandbox, 'backend/node_modules'));
    await admin(`DROP DATABASE IF EXISTS "${DATABASE}"`);
    await admin(`CREATE DATABASE "${DATABASE}" TEMPLATE "${TEMPLATE}"`);
    dump = path.join(sandbox, 'zaxira.sql.gz');
    writeFileSync(dump, readFileSync(path.join(shared, 'zaxira.sql.gz')));
    cpSync(path.join(shared, 'oldin.tsv'), path.join(sandbox, 'oldin-test.tsv'));
  }, 120_000);

  afterEach(async () => {
    rmSync(sandbox, { recursive: true, force: true });
    for (const name of [...(await oldDatabases()), ...(await oldDatabases('tiklash'))]) await admin(`DROP DATABASE "${name}"`);
  });
  afterAll(async () => {
    if (!base) return;
    await admin(`DROP DATABASE IF EXISTS "${DATABASE}"`);
    await admin(`DROP DATABASE IF EXISTS "${TEMPLATE}"`);
    if (shared) rmSync(shared, { recursive: true, force: true });
  });

  it('sinov ma’lumoti bo‘sh emas: lid, qo‘ng‘iroq, follow-up, o‘quvchi, to‘lov', async () => {
    for (const table of ['leads', 'calls', 'follow_ups', 'students', 'payments', 'lead_activities', 'debts']) {
      const [row] = await query<{ n: number }>(`SELECT count(*)::int AS n FROM "${table}"`);
      expect(row!.n, table).toBeGreaterThan(0);
    }
  });

  it('faqat qo‘shadigan migratsiya o‘tadi; barcha eski yozuvlar saqlanadi; eski kod yangi baza bilan ishlaydi', async () => {
    addMigration(`
      ALTER TYPE "LeadActivityType" ADD VALUE 'TEST_TRIAL';
      ALTER TABLE "leads" ADD COLUMN "lostAtTest" TIMESTAMP(3), ADD COLUMN "testCount" INTEGER NOT NULL DEFAULT 0;
      CREATE TABLE "test_trials" ("id" TEXT NOT NULL, "leadId" TEXT NOT NULL, CONSTRAINT "test_trials_pkey" PRIMARY KEY ("id"));
      ALTER TABLE "test_trials" ADD CONSTRAINT "test_trials_lead" FOREIGN KEY ("leadId") REFERENCES "leads"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
    `);
    const result = migrate();
    expect(result.code, result.output).toBe(0);
    expect(result.output).toContain('SINOV o\'tdi');
    const reports = path.join(sandbox, 'backups/integrity', readdirSync(path.join(sandbox, 'backups/integrity'))[0]!);
    expect(readFileSync(path.join(reports, 'hisobot.txt'), 'utf8')).toContain('MALUMOT TOLIQ SAQLANGAN');
    expect(existsSync(path.join(reports, 'premigration.sql.gz'))).toBe(true);
    expect(await query(`SELECT 1 AS ok FROM information_schema.tables WHERE table_name = 'test_trials'`)).toHaveLength(1);

    // Rollback: eski kod (yangi migratsiyasi yo'q) xuddi shu baza bilan `migrate deploy` qiladi va xatosiz o'tadi
    const env = { DATABASE_URL: `${base}/${DATABASE}?schema=public` };
    const old = run('npx', ['--no-install', 'prisma', 'migrate', 'deploy'], env, path.join(repoRoot, 'backend'));
    expect(old.code, old.output).toBe(0);
    writeFileSync(path.join(sandbox, 'belgi'), 'x');
    const gate = run('npx', ['--no-install', 'tsx', 'prisma/checkMigrations.ts', '--require-gate'], { ...env, CRM_PROTECTION_MARKER: path.join(sandbox, 'belgi') }, path.join(repoRoot, 'backend'));
    expect(gate.code, gate.output).toBe(0);
    snapshot('rollback.tsv', 'oldin-test.tsv');
    expect(run('bash', ['scripts/data-compare.sh', 'oldin-test.tsv', 'rollback.tsv']).code).toBe(0);
    expect(await leftovers()).toEqual([]);
  });

  it('DROP COLUMN — SQL himoyasida to‘xtaydi, bazaga tegilmaydi', async () => {
    addMigration('ALTER TABLE "leads" DROP COLUMN "notes";', { rules: ['drop-column'] });
    const result = migrate();
    expect(result.code).toBe(1);
    expect(result.output).toContain('TAQIQLANGAN');
    await expectUntouched();
  });

  it('tasdiqlangan, lekin kutilmagan o‘zgarish qiladigan UPDATE — sinov nusxasida ushlanadi', async () => {
    addMigration(`UPDATE "leads" SET "status" = 'LOST' WHERE "status" = 'WON';`, { rules: ['update'] });
    const result = migrate();
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain('QIYMAT OZGARDI: leads');
    await expectUntouched();
    expect(await leftovers()).toEqual([]);
  });

  it('jadvali ham tasdiqlangan UPDATE o‘tadi va hisobotda ko‘rinadi', () => {
    addMigration(`UPDATE "leads" SET "notes" = 'x';`, { rules: ['update'], mayChange: ['leads'] });
    const result = migrate();
    expect(result.code, result.output).toBe(0);
    expect(result.output).toContain('Tasdiqlangan ozgarish: leads');
  });

  it('SQL xatosi — sinov nusxasida yiqiladi, asosiy bazada yarim migratsiya qolmaydi', async () => {
    addMigration('ALTER TABLE "leads" ADD COLUMN "yaxshi" TEXT; ALTER TABLE "yoq_jadval" ADD COLUMN "x" TEXT;');
    expect(migrate().code).toBe(1);
    await expectUntouched();
  });

  it('zaxira yo‘q, buzilgan, uzilgan yoki eskirgan bo‘lsa — boshlanmaydi', async () => {
    addMigration('ALTER TABLE "leads" ADD COLUMN "x" TEXT;');
    expect(migrate('').code).toBe(1);
    expect(migrate('yoq.sql.gz').code).toBe(1);

    const broken = path.join(sandbox, 'buzilgan.sql.gz');
    writeFileSync(broken, readFileSync(dump).subarray(0, 5_000));
    expect(migrate(broken).output).toContain('buzilgan');

    const cut = path.join(sandbox, 'uzilgan.sql.gz');
    execFileSync('bash', ['-c', 'gunzip -c "$1" | sed -n "1,400p" | gzip > "$2"', 'x', dump, cut]);
    expect(migrate(cut).code).toBe(1);

    const old = new Date(Date.now() - 5 * 3_600_000);
    utimesSync(dump, old, old);
    expect(migrate().output).toContain('eskirgan');
    await expectUntouched();
    expect(await leftovers()).toEqual([]);
  });

  it('faqat asosiy bazada yuz beradigan yo‘qotish ham ushlanadi (3-kod), yakuniy zaxiradan tiklanadi', async () => {
    addMigration(
      `DO $$ BEGIN IF current_database() NOT LIKE 'crm_rehearsal_%' THEN UPDATE "payments" SET "amount" = "amount" + 1; END IF; END $$;`,
      { rules: ['procedural'] },
    );
    const result = migrate();
    expect(result.code, result.output).toBe(3);
    expect(result.output).toContain('QIYMAT OZGARDI: payments');

    // Restore: migratsiyadan bir lahza oldingi nusxa bilan baza aynan qaytadi
    const reports = path.join(sandbox, 'backups/integrity', readdirSync(path.join(sandbox, 'backups/integrity'))[0]!);
    const restored = restore(path.join(reports, 'premigration.sql.gz'));
    expect(restored.code, restored.output).toBe(0);
    // Tiklangan bazada yangi migratsiya yo'q: kod qaytarilmaguncha almashtirish rad etiladi
    expect(swap(restored.database).output).toContain('1 ta migratsiya yo\'q');
    removeMigration();
    expect(swap(restored.database).code).toBe(0);
    await expectUntouched();
  });

  it('restore: yangi jadval mavjud jadvalga bog‘langan bo‘lsa ham tiklanadi, avvalgi baza o‘chirilmaydi', async () => {
    addMigration(`
      CREATE TABLE "test_trials" ("id" TEXT NOT NULL, "leadId" TEXT NOT NULL, CONSTRAINT "test_trials_pkey" PRIMARY KEY ("id"));
      ALTER TABLE "test_trials" ADD CONSTRAINT "test_trials_lead" FOREIGN KEY ("leadId") REFERENCES "leads"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
    `);
    expect(migrate().code).toBe(0);
    await query(`INSERT INTO "test_trials" SELECT 't1', "id" FROM "leads" LIMIT 1`);
    await query(`UPDATE "payments" SET "amount" = "amount" + 1`);

    // 1-bosqich: faqat yangi baza yaratiladi — ishlab turgan baza o'zgarmaydi
    const result = restore(dump);
    expect(result.code, result.output).toBe(0);
    expect(result.output).toContain('nusxadagi bilan bir xil');
    expect(await query(`SELECT 1 FROM "test_trials" WHERE "id" = 't1'`)).toHaveLength(1);
    expect(await oldDatabases()).toEqual([]);
    expect(await oldDatabases('tiklash')).toEqual([result.database]);

    // 2-bosqich: aniq iborasiz almashmaydi
    removeMigration();
    for (const answer of ['', 'ha', 'ALMASHTIRISH']) expect(swap(result.database, answer).code).toBe(1);
    expect(await query(`SELECT 1 FROM "test_trials" WHERE "id" = 't1'`)).toHaveLength(1);

    const swapped = swap(result.database);
    expect(swapped.code, swapped.output).toBe(0);
    expect(swapped.output).toMatch(/test_trials\s+1 → yo'q/);
    await expectUntouched();
    const kept = await oldDatabases();
    expect(kept).toHaveLength(1);
    // Nusxadan keyin kiritilgan yozuv yo'qolmagan — saqlangan bazada turibdi va unga qaytsa bo'ladi
    expect(await query(`SELECT 1 FROM "test_trials" WHERE "id" = 't1'`, kept[0]!)).toHaveLength(1);
    expect(swap(kept[0]!).code).toBe(0);
    expect(await query(`SELECT 1 FROM "test_trials" WHERE "id" = 't1'`)).toHaveLength(1);
  });

  it('restore: buzilgan, yarim yoki qatori kam nusxa qabul qilinmaydi, hozirgi baza o‘zgarmaydi', async () => {
    const variant = (name: string, script: string) => {
      const file = path.join(sandbox, `${name}.sql.gz`);
      execFileSync('bash', ['-c', `${script} | gzip > "$2"`, 'x', dump, file]);
      return file;
    };
    expect(restore(variant('uzilgan', 'gunzip -c "$1" | sed -n "1,4000p"')).code).toBe(1);
    // Oxiri "to'liq" ko'rinadi, lekin ichida xato SQL bor
    expect(restore(variant('xato', '{ gunzip -c "$1"; echo "SELECT yoq_funksiya();"; }')).code).toBe(2);
    // Tiklanish paytida yozuv yo'qolsa — qatorlar soni ushlaydi
    const fewer = restore(variant('kam', `{ gunzip -c "$1"; echo 'DELETE FROM public.calls;'; }`));
    expect(fewer.code, fewer.output).toBe(4);
    expect(fewer.output).toContain('qatorlar soni farq qiladi');
    // Bog'lanishi uzilgan yozuv: tashqi kalit tiklash paytida tekshiriladi
    expect(restore(variant('yetim', `gunzip -c "$1" | awk '/^COPY public.leads /{skip=1; print; next} skip && $0=="\\\\."{skip=0} !skip'`)).code).toBe(2);
    await expectUntouched();
    expect(await oldDatabases()).toEqual([]);
    expect(await oldDatabases('tiklash')).toEqual([]);
  });

  it('server yo‘qolgan holat: bo‘sh bazali yangi serverda (docker rejimi) nusxa tiklanadi va ilova unga o‘tkaziladi', async () => {
    const url = new URL(process.env.TEST_DATABASE_URL!);
    // `docker compose ... exec -T postgres <buyruq>` — buyruq shu PostgreSQL'da bajariladi; backend konteyneri hali yo'q
    const bin = path.join(sandbox, 'bin');
    mkdirSync(bin);
    writeFileSync(path.join(bin, 'docker'), '#!/usr/bin/env bash\nwhile [ $# -gt 0 ]; do case "$1" in ps) case "$*" in *postgres*) echo pg ;; esac; exit 0 ;; exec) shift 3; exec "$@" ;; esac; shift; done\n', { mode: 0o755 });
    writeFileSync(path.join(sandbox, '.env.production'), `POSTGRES_USER=${decodeURIComponent(url.username)}\nPOSTGRES_PASSWORD=x\nPOSTGRES_DB=${DATABASE}\n`);
    const env = { ...process.env, LOCAL_DB_BASE: '', LOCAL_DB_NAME: '', PATH: `${bin}:${process.env.PATH}`, PGHOST: url.hostname, PGPORT: url.port || '5432', PGPASSWORD: decodeURIComponent(url.password) };
    const docker = (script: string, args: string[], input = '') => {
      const result = spawnSync('bash', [script, ...args], { cwd: sandbox, encoding: 'utf8', input, env });
      return { code: result.status, output: `${result.stdout}${result.stderr}` };
    };
    await admin(`DROP DATABASE "${DATABASE}"`);
    await admin(`CREATE DATABASE "${DATABASE}"`);

    const restored = docker('scripts/restore-db.sh', [dump]);
    expect(restored.code, restored.output).toBe(0);
    const database = /TEKSHIRILDI: (\S+)\./.exec(restored.output)![1]!;
    const first = docker('scripts/restore-swap.sh', [database], `ALMASHTIRISH ${database}\n`);
    expect(first.code, first.output).toBe(0);
    expect(first.output).toContain('Hozirgi baza bo\'sh');
    await expectUntouched();

    // Endi baza bo'sh emas: keyingi almashtirishda hozirgi bazadan zaxira majburiy olinadi
    const again = /TEKSHIRILDI: (\S+)\./.exec(docker('scripts/restore-db.sh', [dump]).output)![1]!;
    const second = docker('scripts/restore-swap.sh', [again], `ALMASHTIRISH ${again}\n`);
    expect(second.code, second.output).toBe(0);
    expect(readdirSync(path.join(sandbox, 'backups')).filter((name) => name.endsWith('-almashtirish.sql.gz'))).toHaveLength(1);
  });

  it('almashtirish begona yoki mavjud bo‘lmagan bazani qabul qilmaydi', async () => {
    for (const name of ['', 'postgres', TEMPLATE, `${DATABASE}_oldin_20200101_000000`, `${DATABASE}_oldin_1"; DROP DATABASE x`]) expect(swap(name).code, name).toBe(1);
    await expectUntouched();
  });

  it('verify-backup.sh: butun nusxa o‘tadi, qatori kam nusxa o‘tmaydi', () => {
    const verify = (file: string) => run('bash', ['scripts/verify-backup.sh', file], { DATABASE_URL: `${base}/${DATABASE}`, ENV_FILE: 'yoq' });
    const good = verify(dump);
    expect(good.code, good.output).toBe(0);
    const bad = path.join(sandbox, 'kam.sql.gz');
    execFileSync('bash', ['-c', `{ gunzip -c "$1"; echo 'DELETE FROM public.calls;'; } | gzip > "$2"`, 'x', dump, bad]);
    expect(verify(bad).code).toBe(1);
  });

  it('kutilayotgan migratsiya bo‘lmasa zaxirasiz ham 0 bilan tugaydi', () => {
    const result = migrate('');
    expect(result.code, result.output).toBe(0);
    expect(result.output).toContain('Kutilayotgan migratsiya yo\'q');
  });

  it('konteyner himoyasi: ma’lumotli bazaga safe-migrate’siz migratsiya o‘tmaydi, bo‘sh bazaga o‘tadi', async () => {
    addMigration('ALTER TABLE "leads" ADD COLUMN "x" TEXT;');
    const check = (database: string, env: Record<string, string> = {}) =>
      run('npx', ['--no-install', 'tsx', 'prisma/checkMigrations.ts', '--require-gate'], { DATABASE_URL: `${base}/${database}?schema=public`, ...env }, path.join(sandbox, 'backend'));
    const on = { CRM_PROTECTION_MARKER: path.join(sandbox, 'belgi') };
    writeFileSync(on.CRM_PROTECTION_MARKER, 'x');
    expect(check(DATABASE, on).code).toBe(1);
    expect(check(DATABASE, { ...on, CRM_MIGRATION_GATE: 'passed' }).code).toBe(0);
    // Belgi yo'q (serverda eski deploy.sh): kutilayotgan migratsiya bo'lmasa ham to'xtaydi
    removeMigration();
    expect(check(DATABASE, on).code).toBe(0);
    const old = check(DATABASE);
    expect(old.code).toBe(1);
    expect(old.output).toContain('eski deploy usuli');
    await admin(`DROP DATABASE "${DATABASE}"`);
    await admin(`CREATE DATABASE "${DATABASE}"`);
    expect(check(DATABASE).code).toBe(0);
  });

  it.each([
    ['bitta follow-up o‘chsa', `DELETE FROM "follow_ups" WHERE "id" = (SELECT "id" FROM "follow_ups" LIMIT 1)`, 'YOZUV YOQOLDI: follow_ups — 1 ta'],
    ['bitta qo‘ng‘iroq o‘chsa', `DELETE FROM "calls" WHERE "id" = (SELECT "id" FROM "calls" LIMIT 1)`, 'YOZUV YOQOLDI: calls — 1 ta'],
    ['to‘lov summasi o‘zgarsa', `UPDATE "payments" SET "amount" = "amount" + 1 WHERE "id" = (SELECT "id" FROM "payments" LIMIT 1)`, 'QIYMAT OZGARDI: payments — 1 ta'],
    ['lid statusi o‘zgarsa', `UPDATE "leads" SET "status" = 'NEGOTIATION' WHERE "id" = (SELECT "id" FROM "leads" WHERE "status" <> 'NEGOTIATION' LIMIT 1)`, 'QIYMAT OZGARDI: leads — 1 ta'],
    ['ID almashsa (soni bir xil)', `UPDATE "sources" SET "id" = 'yangi-id' WHERE "id" = (SELECT "id" FROM "sources" LIMIT 1)`, 'YOZUV YOQOLDI: sources — 1 ta'],
    ['tashqi kalit olib tashlansa', `ALTER TABLE "calls" DROP CONSTRAINT "calls_leadId_fkey"`, 'TASHQI KALIT YOQOLDI: calls_leadId_fkey'],
    ['jadval yo‘qolsa', `DROP TABLE "lead_notes"`, 'JADVAL YOQOLDI: lead_notes'],
  ])('solishtirish ushlaydi: %s', async (_name, sql, message) => {
    await query(sql);
    snapshot('keyin.tsv', 'oldin-test.tsv');
    const result = run('bash', ['scripts/data-compare.sh', 'oldin-test.tsv', 'keyin.tsv']);
    expect(result.code).toBe(1);
    expect(result.output).toContain(message);
  });

  it('yangi yozuv qo‘shilishi xato emas; to‘liq olinmagan surat qabul qilinmaydi', async () => {
    await query(`INSERT INTO "sources" ("id", "key", "name", "updatedAt") VALUES ('s-new', 'S_NEW', 'Yangi', now())`);
    snapshot('keyin.tsv', 'oldin-test.tsv');
    expect(run('bash', ['scripts/data-compare.sh', 'oldin-test.tsv', 'keyin.tsv']).code).toBe(0);
    writeFileSync(path.join(sandbox, 'yarim.tsv'), readFileSync(path.join(sandbox, 'keyin.tsv'), 'utf8').slice(0, 2_000));
    expect(run('bash', ['scripts/data-compare.sh', 'oldin-test.tsv', 'yarim.tsv']).code).toBe(2);
  });

  it('lokal rejim localhost’dan boshqa manzilni rad etadi', () => {
    expect(migrate(dump, { LOCAL_DB_BASE: 'postgresql://u:p@185.0.0.1:5432' }).code).toBe(1);
  });
});
