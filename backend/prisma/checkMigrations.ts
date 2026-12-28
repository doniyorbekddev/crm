/* eslint-disable no-console -- CLI skript: natija terminalga chiqariladi */
/**
 * Migratsiya himoyasi (CLI). Qoidalar: migrationGuard.ts
 *
 *   tsx prisma/checkMigrations.ts                        # fayllarni tekshirish (bazasiz; CI va lokal)
 *   tsx prisma/checkMigrations.ts --may-change <nom>...  # tasdiqda ko'rsatilgan jadvallar, har qatorda bittadan
 *   tsx prisma/checkMigrations.ts --require-gate         # + bazada ma'lumot bo'lsa, kutilayotgan migratsiyani faqat
 *                                                        #   scripts/safe-migrate.sh orqali o'tkazish (konteyner CMD)
 *                                                        #   va faqat yangi deploy himoyasi o'rnatilgan serverda
 *   tsx prisma/checkMigrations.ts --self-test            # himoyaning o'zi ishlayaptimi (deploy.sh shuni so'raydi)
 *   tsx prisma/checkMigrations.ts --hash <nom>           # tasdiq uchun sha256
 *
 * Chiqish kodi: 0 — o'tdi, 1 — to'xtatildi.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { config as loadEnv } from 'dotenv';
import { Client } from 'pg';
import { checkMigrations, inspectSql, sha256, type GuardConfig, type MigrationFile } from './migrationGuard.js';

const prismaDir = import.meta.dirname;
const migrationsDir = process.env.MIGRATIONS_DIR ?? path.join(prismaDir, 'migrations');
const configPath = process.env.MIGRATION_GUARD_CONFIG ?? path.join(prismaDir, 'migration-guard.json');

function loadMigrations(): MigrationFile[] {
  return readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(path.join(migrationsDir, entry.name, 'migration.sql')))
    .map((entry) => ({ name: entry.name, sql: readFileSync(path.join(migrationsDir, entry.name, 'migration.sql'), 'utf8') }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Bazada qo'llanmagan migratsiyalar; bo'sh (yangi o'rnatilayotgan) baza uchun `fresh: true` */
async function pendingMigrations(names: readonly string[]): Promise<{ fresh: boolean; pending: string[] }> {
  loadEnv({ quiet: true });
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL topilmadi');
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    const tables = await client.query<{ total: number; prisma: string | null }>(
      `SELECT count(*)::int AS total, to_regclass('public._prisma_migrations')::text AS prisma FROM pg_tables WHERE schemaname = 'public'`,
    );
    const row = tables.rows[0]!;
    if (row.total === 0) return { fresh: true, pending: [...names] };
    if (row.prisma === null) return { fresh: false, pending: [...names] };
    const applied = await client.query<{ name: string }>('SELECT migration_name AS name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL');
    const done = new Set(applied.rows.map((item) => item.name));
    return { fresh: false, pending: names.filter((name) => !done.has(name)) };
  } finally {
    await client.end();
  }
}

async function main(): Promise<void> {
  const [mode, ...args] = process.argv.slice(2);
  const files = loadMigrations();
  const config = JSON.parse(readFileSync(configPath, 'utf8')) as GuardConfig;

  if (mode === '--hash') {
    const file = files.find((item) => item.name === args[0]);
    if (!file) throw new Error(`Migratsiya topilmadi: ${args[0] ?? ''}`);
    console.log(sha256(file.sql));
    return;
  }

  if (mode === '--self-test') {
    const destructive = ['DROP TABLE "leads";', 'ALTER TABLE "leads" DROP COLUMN "notes";', 'TRUNCATE "payments";', 'DELETE FROM "calls";'];
    const missed = destructive.filter((sql) => !inspectSql(sql).some((finding) => finding.severity === 'BLOCK'));
    if (missed.length > 0 || inspectSql('ALTER TABLE "leads" ADD COLUMN "x" TEXT;').length > 0) throw new Error(`himoya ishlamayapti: ${missed.join(' ')}`);
    console.log('HIMOYA FAOL v1');
    return;
  }

  const problems = checkMigrations(files, config);
  if (problems.length > 0) {
    console.error('✖ MIGRATSIYA TO‘XTATILDI');
    for (const problem of problems) {
      const label = problem.severity === 'BLOCK' ? 'TAQIQLANGAN' : problem.severity === 'REVIEW' ? 'TASDIQ KERAK' : 'XATO';
      console.error(`  ${label}  ${problem.migration}: ${problem.message}${problem.statement ? `\n               ${problem.statement}` : ''}`);
    }
    process.exitCode = 1;
    return;
  }

  if (mode === '--may-change') {
    for (const table of new Set(args.flatMap((name) => config.approvals[name]?.mayChange ?? []))) console.log(table);
    return;
  }

  if (mode === '--require-gate') {
    const { fresh, pending } = await pendingMigrations(files.map((file) => file.name));
    const marker = process.env.CRM_PROTECTION_MARKER ?? '/deploy-state/.protection-active';
    if (!fresh && !existsSync(marker)) {
      console.error('✖ Yangi deploy himoyasi bu serverda o‘rnatilmagan — eski deploy usuli to‘xtatildi, bazaga tegilmadi.');
      console.error('  Birinchi o‘rnatish: deploy/bootstrap.sh (docs/DATA-SAFETY.md, "Birinchi deploy").');
      process.exitCode = 1;
      return;
    }
    if (!fresh && pending.length > 0 && process.env.CRM_MIGRATION_GATE !== 'passed') {
      console.error(`✖ ${pending.length} ta kutilayotgan migratsiya bor: ${pending.join(', ')}`);
      console.error('  Bazada ma’lumot bor — migratsiya faqat ./deploy/deploy.sh (zaxira, sinov va solishtirish bilan) orqali qo‘llanadi.');
      process.exitCode = 1;
      return;
    }
  }
  console.log(`✔ Migratsiya himoyasi: ${files.length} ta fayl tekshirildi`);
}

main().catch((error: unknown) => {
  console.error('✖ Migratsiya himoyasi ishlamadi:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
