import { mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/config/database.js';
import {
  DOWNTIME_MINUTES,
  SYSTEM_WATCH_JOB,
  checkBackups,
  checkDisk,
  checkJobs,
  checkOffsiteBackup,
  collectFindings,
  detectDowntime,
  notifyAdmins,
  previousRunAt,
} from '../src/services/systemWatch.service.js';
import { createTestUser, hasTestDatabase, resetDatabase, seedRolesAndPermissions } from './helpers/db.js';

const NOW = new Date('2026-11-18T06:00:00.000Z'); // Toshkent 11:00
const HOUR = 3_600_000;

describe('Tizim kuzatuvi: tekshiruvlar', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'crm-backups-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('to‘xtash: 20 daqiqadan qisqa bo‘shliq — normal; uzun — oraliq Toshkent vaqtida', () => {
    expect(detectDowntime(null, NOW)).toBeNull();
    expect(detectDowntime(new Date(NOW.getTime() - (DOWNTIME_MINUTES - 1) * 60_000), NOW)).toBeNull();
    const finding = detectDowntime(new Date('2026-11-14T18:47:00.000Z'), NOW);
    expect(finding).toMatchObject({ key: 'down:2026-11-14T18:47:00.000Z', title: 'CRM ishlamay qolgan edi' });
    expect(finding!.message).toContain('3 kun 11 soat');
    expect(finding!.message).toContain('2026-11-14 23:47 dan 2026-11-18 11:00 gacha');
  });

  it('zaxira: nusxa yo‘q — ogohlantirish; yangi nusxa — jim; eskirgan — qachon olingani bilan; boshqa fayllar hisobga kirmaydi', async () => {
    expect(await checkBackups(dir, NOW, 26)).toMatchObject({ key: 'backup:2026-11-18', title: 'Baza zaxira nusxasi topilmadi' });

    const old = join(dir, 'crm-2026-11-16_22-00-01.sql.gz');
    await writeFile(old, 'x');
    const oldTime = new Date(NOW.getTime() - 32 * HOUR);
    await utimes(old, oldTime, oldTime);
    // Yangi, lekin baza nusxasi emas (fayllar arxivi va bo'sh fayl) — hisobga kirmaydi
    await writeFile(join(dir, 'uploads-2026-11-18_05-00.tar.gz'), 'x');
    await writeFile(join(dir, 'crm-2026-11-18_05-00.sql.gz'), '');
    const stale = await checkBackups(dir, NOW, 26);
    expect(stale).toMatchObject({ title: 'Baza zaxira nusxasi eskirgan' });
    expect(stale!.message).toContain('2026-11-17 03:00');
    expect(stale!.message).toContain('32 soat');

    const fresh = join(dir, 'crm-2026-11-17_22-00-01.sql.gz');
    await writeFile(fresh, 'x');
    const freshTime = new Date(NOW.getTime() - 8 * HOUR);
    await utimes(fresh, freshTime, freshTime);
    expect(await checkBackups(dir, NOW, 26)).toBeNull();
  });

  it('tashqi nusxa: fayl yo‘q yoki OK — jim; XATO — ogohlantirish', async () => {
    const file = join(dir, 'tashqi-nusxa.status');
    expect(await checkOffsiteBackup(dir, NOW)).toBeNull();
    await writeFile(file, 'OK\t2026-11-18T05:00:00Z\tcrm-x.sql.gz\n');
    expect(await checkOffsiteBackup(dir, NOW)).toBeNull();
    await writeFile(file, 'XATO\t2026-11-18T05:00:00Z\tTelegram kanaliga yuborilmadi\n');
    expect(await checkOffsiteBackup(dir, NOW)).toMatchObject({ key: 'backup-offsite:2026-11-18', title: 'Tashqi zaxira nusxa yuborilmadi' });
  });

  it('disk: chegaradan past — jim; chegaradan yuqori — foiz va bo‘sh joy bilan', async () => {
    expect(await checkDisk(dir, NOW, 100)).toBeNull();
    const full = await checkDisk(dir, NOW, 0);
    expect(full).toMatchObject({ key: 'disk:2026-11-18', title: 'Server diski to‘lmoqda' });
    expect(full!.message).toMatch(/\d+% band, [\d.]+ GB bo‘sh joy qoldi/);
  });

  it('fon vazifasi: oxirgi soatda xato bergan va keyin tiklanmaganlar; o‘zi va eski xatolar emas', () => {
    const at = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
    const findings = checkJobs(
      [
        { job: 'alerts', lastSuccessAt: at(2 * HOUR), lastFailureAt: at(10 * 60_000) },
        { job: 'debtReminder', lastSuccessAt: at(60_000), lastFailureAt: at(10 * 60_000) },
        { job: 'progress', lastSuccessAt: null, lastFailureAt: at(3 * HOUR) },
        { job: 'monthSnapshot', lastSuccessAt: null, lastFailureAt: at(5 * 60_000) },
        { job: SYSTEM_WATCH_JOB, lastSuccessAt: null, lastFailureAt: at(60_000) },
      ],
      NOW,
    );
    expect(findings.map((item) => item.key)).toEqual(['job:alerts:2026-11-18', 'job:monthSnapshot:2026-11-18']);
  });

  it('yig‘ish: papka o‘qilmasa ham qolgan tekshiruvlar ishlaydi; papka berilmasa — tekshirilmaydi', async () => {
    const missing = join(dir, 'yoq');
    const findings = await collectFindings({ now: NOW, previousRunAt: new Date(NOW.getTime() - 2 * HOUR), backupDir: missing, jobs: [] });
    expect(findings.map((item) => item.title)).toEqual(['CRM ishlamay qolgan edi', 'Zaxira papkasini o‘qib bo‘lmadi']);
    expect(await collectFindings({ now: NOW, previousRunAt: null, backupDir: undefined, jobs: [] })).toEqual([]);
  });
});

describe.skipIf(!hasTestDatabase)('Tizim kuzatuvi: xabar (integratsion)', () => {
  beforeEach(async () => {
    await resetDatabase();
    await seedRolesAndPermissions();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('faqat settings.manage ruxsati bor faol xodimga, holat bo‘yicha bir marta; oldingi yurish vaqti ijaradan o‘qiladi', async () => {
    const admin = await createTestUser({ role: 'SUPER_ADMIN' });
    await createTestUser({ role: 'SUPER_ADMIN', status: 'BLOCKED' });
    const teacher = await createTestUser({ role: 'TEACHER' });
    const finding = { key: 'backup:2026-11-18', title: 'Baza zaxira nusxasi eskirgan', message: 'Sinov' };

    expect(await notifyAdmins([finding])).toBe(1);
    expect(await notifyAdmins([finding])).toBe(0);
    const rows = await prisma.notification.findMany({ where: { type: 'SYSTEM' } });
    expect(rows.map((row) => [row.userId, row.title])).toEqual([[admin.id, 'Baza zaxira nusxasi eskirgan']]);
    expect(rows.some((row) => row.userId === teacher.id)).toBe(false);

    expect(await previousRunAt()).toBeNull();
    const startedAt = new Date('2026-11-18T05:55:00.000Z');
    await prisma.jobLease.create({ data: { name: SYSTEM_WATCH_JOB, owner: 'test', lockedUntil: startedAt, startedAt } });
    expect(await previousRunAt()).toEqual(startedAt);
  });
});
