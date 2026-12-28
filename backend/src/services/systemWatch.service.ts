import { readdir, readFile, stat, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import { prisma } from '../config/database.js';
import { env } from '../config/env.js';
import { PERMISSIONS } from '../config/permissions.js';
import { businessDateString } from '../utils/dates.js';
import { logger } from '../utils/logger.js';
import { notificationService } from './notification.service.js';
import type { NotificationInput } from './notification.service.js';

/**
 * Tizim kuzatuvi (yo'l xaritasi, 1-bosqich): server ishlab turganda o'zi aniqlay oladigan xavflar —
 * rahbarga (`settings.manage`) ilova va Telegram orqali xabar. Har holat kuniga bir marta (`dedupeKey`).
 *
 *  - CRM to'xtab qolgan: shu vazifaning oldingi yurishi bilan hozirgisi orasidagi bo'shliq (server o'chgan, VM
 *    to'xtatilgan, backend qulagan). Xabar server qaytgandan keyin keladi — to'xtash paytidagi xabar tashqi
 *    kuzatuvchidan (`.github/workflows/uptime.yml`).
 *  - Baza nusxasi eski: `BACKUP_DIR` dagi eng yangi `crm-*.sql.gz` `BACKUP_MAX_AGE_HOURS` dan eski yoki umuman yo'q.
 *  - Tashqi nusxa (Telegram/rsync) yuborilmagan: `scripts/backup-offsite.sh` yozgan holat faylidan.
 *  - Disk to'lmoqda: nusxalar turgan disk `DISK_ALERT_PERCENT` foizdan ko'p band.
 *  - Fon vazifasi xato bermoqda: oxirgi soatda xato bo'lgan va undan keyin muvaffaqiyatli yurmagan vazifa.
 */

export const SYSTEM_WATCH_JOB = 'systemWatch';
/** Shu daqiqadan uzun bo'shliq — to'xtash deb hisoblanadi (yangilash 1–2 daqiqa to'xtatadi) */
export const DOWNTIME_MINUTES = 20;
const JOB_FAILURE_WINDOW_MS = 60 * 60_000;

export interface SystemFinding {
  /** Takrorlanmaslik kaliti (sana yoki hodisa bilan) */
  key: string;
  title: string;
  message: string;
}

/** Toshkent vaqti: "2026-11-18 03:00" */
function localTime(value: Date): string {
  return new Date(value.getTime() + env.APP_UTC_OFFSET_MINUTES * 60_000).toISOString().slice(0, 16).replace('T', ' ');
}

function durationUz(minutes: number): string {
  if (minutes < 60) return `${minutes} daqiqa`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} soat${minutes % 60 > 0 ? ` ${minutes % 60} daqiqa` : ''}`;
  return `${Math.floor(hours / 24)} kun ${hours % 24} soat`;
}

/** Oldingi yurish (`previousRunAt`) bilan hozir orasidagi bo'shliq to'xtash bo'lsa — topilma */
export function detectDowntime(previousRunAt: Date | null, now: Date): SystemFinding | null {
  if (!previousRunAt) return null;
  const minutes = Math.floor((now.getTime() - previousRunAt.getTime()) / 60_000);
  if (minutes < DOWNTIME_MINUTES) return null;
  return {
    key: `down:${previousRunAt.toISOString()}`,
    title: 'CRM ishlamay qolgan edi',
    message: `CRM taxminan ${durationUz(minutes)} ishlamadi: ${localTime(previousRunAt)} dan ${localTime(now)} gacha. Hozir ishlayapti. Shu oraliqda tungi zaxira nusxa va eslatmalar o‘tkazib yuborilgan bo‘lishi mumkin.`,
  };
}

/** Eng yangi baza nusxasi (`crm-*.sql.gz`) yoshi */
export async function checkBackups(dir: string, now: Date, maxAgeHours: number): Promise<SystemFinding | null> {
  const day = businessDateString(now);
  let newest: Date | null = null;
  for (const name of await readdir(dir)) {
    if (!name.startsWith('crm-') || !name.endsWith('.sql.gz')) continue;
    const info = await stat(join(dir, name));
    if (info.size > 0 && (!newest || info.mtime > newest)) newest = info.mtime;
  }
  if (!newest) {
    return { key: `backup:${day}`, title: 'Baza zaxira nusxasi topilmadi', message: 'Serverda birorta ham baza zaxira nusxasi yo‘q. Tungi nusxa ishlamayapti — darhol tekshiring.' };
  }
  const hours = Math.floor((now.getTime() - newest.getTime()) / 3_600_000);
  if (hours < maxAgeHours) return null;
  return {
    key: `backup:${day}`,
    title: 'Baza zaxira nusxasi eskirgan',
    message: `Oxirgi baza zaxira nusxasi ${localTime(newest)} da olingan (${durationUz(hours * 60)} oldin). Tungi nusxa ishlamagan — tekshiring.`,
  };
}

/** Lokal nusxa bor, lekin tashqi (Telegram/rsync) nusxa yuborilmagan — `backup-offsite.sh` holat fayli */
export async function checkOffsiteBackup(dir: string, now: Date): Promise<SystemFinding | null> {
  const content = await readFile(join(dir, 'tashqi-nusxa.status'), 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!content?.startsWith('XATO')) return null;
  return {
    key: `backup-offsite:${businessDateString(now)}`,
    title: 'Tashqi zaxira nusxa yuborilmadi',
    message: 'Baza nusxasi serverda olingan, lekin Telegram kanaliga (yoki tashqi serverga) yuborilmadi. Keyingi zaxirada qayta uriniladi; takrorlansa backups/backup.log ni tekshiring.',
  };
}

/** Nusxalar turgan disk qanchalik band */
export async function checkDisk(dir: string, now: Date, alertPercent: number): Promise<SystemFinding | null> {
  const info = await statfs(dir);
  const total = info.blocks * info.bsize;
  if (total <= 0) return null;
  const free = info.bavail * info.bsize;
  const usedPercent = Math.round(((total - free) / total) * 100);
  if (usedPercent < alertPercent) return null;
  const freeGb = (free / 1024 ** 3).toFixed(1);
  return {
    key: `disk:${businessDateString(now)}`,
    title: 'Server diski to‘lmoqda',
    message: `Server diski ${usedPercent}% band, ${freeGb} GB bo‘sh joy qoldi. To‘lib qolsa baza va zaxira nusxa yozilmaydi — eski fayllarni tozalang yoki diskni kengaytiring.`,
  };
}

/** Oxirgi soatda xato bergan va undan keyin muvaffaqiyatli yurmagan fon vazifalari */
export function checkJobs(health: Array<{ job: string; lastSuccessAt: string | null; lastFailureAt: string | null }>, now: Date): SystemFinding[] {
  const day = businessDateString(now);
  return health
    .filter((row) => row.job !== SYSTEM_WATCH_JOB && row.lastFailureAt !== null)
    .filter((row) => now.getTime() - Date.parse(row.lastFailureAt!) <= JOB_FAILURE_WINDOW_MS)
    .filter((row) => row.lastSuccessAt === null || Date.parse(row.lastSuccessAt) < Date.parse(row.lastFailureAt!))
    .map((row) => ({
      key: `job:${row.job}:${day}`,
      title: `Fon vazifasi ishlamayapti: ${row.job}`,
      message: `"${row.job}" fon vazifasi ${localTime(new Date(row.lastFailureAt!))} da xato bilan tugadi va shundan beri muvaffaqiyatli ishlamadi. Server jurnalini tekshiring.`,
    }));
}

/** Topilmalarni `settings.manage` ruxsati bor faol xodimlarga yuboradi; yangi yaratilganlar soni */
export async function notifyAdmins(findings: SystemFinding[]): Promise<number> {
  if (findings.length === 0) return 0;
  const users = await prisma.user.findMany({
    where: { status: 'ACTIVE', deletedAt: null, role: { permissions: { some: { permission: { key: PERMISSIONS.SETTINGS_MANAGE } } } } },
    select: { id: true },
  });
  if (users.length === 0) return 0;
  const inputs: NotificationInput[] = findings.flatMap((finding) =>
    users.map((user) => ({ userId: user.id, type: 'SYSTEM' as const, title: finding.title, message: finding.message, dedupeKey: `system:${finding.key}:${user.id}` })),
  );
  const keys = inputs.map((input) => input.dedupeKey!);
  const before = await prisma.notification.count({ where: { dedupeKey: { in: keys } } });
  await prisma.$transaction((tx) => notificationService.createManyInTransaction(tx, inputs));
  const after = await prisma.notification.count({ where: { dedupeKey: { in: keys } } });
  return after - before;
}

/** Bitta yurish: barcha tekshiruvlar (biri yiqilsa qolganlari baribir ishlaydi) */
export async function collectFindings(options: {
  now: Date;
  previousRunAt: Date | null;
  backupDir: string | undefined;
  jobs: Array<{ job: string; lastSuccessAt: string | null; lastFailureAt: string | null }>;
}): Promise<SystemFinding[]> {
  const findings: SystemFinding[] = [];
  const down = detectDowntime(options.previousRunAt, options.now);
  if (down) findings.push(down);
  if (options.backupDir) {
    for (const check of [
      () => checkBackups(options.backupDir!, options.now, env.BACKUP_MAX_AGE_HOURS),
      () => checkOffsiteBackup(options.backupDir!, options.now),
      () => checkDisk(options.backupDir!, options.now, env.DISK_ALERT_PERCENT),
    ]) {
      try {
        const finding = await check();
        if (finding) findings.push(finding);
      } catch (error) {
        logger.warn({ err: error, dir: options.backupDir }, 'Zaxira papkasini tekshirib bo‘lmadi');
        findings.push({
          key: `backup-dir:${businessDateString(options.now)}`,
          title: 'Zaxira papkasini o‘qib bo‘lmadi',
          message: `CRM zaxira nusxalar papkasini (${options.backupDir}) o‘qiy olmadi, nusxalar kuzatilmayapti. Server sozlamasini tekshiring.`,
        });
      }
    }
  }
  findings.push(...checkJobs(options.jobs, options.now));
  // Bir yurishda bir kalit bir marta
  return [...new Map(findings.map((finding) => [finding.key, finding])).values()];
}

/** Shu vazifaning oldingi yurish vaqti (`job_leases.startedAt`) — ijara yangilanishidan OLDIN o'qiladi */
export async function previousRunAt(): Promise<Date | null> {
  const row = await prisma.jobLease.findUnique({ where: { name: SYSTEM_WATCH_JOB }, select: { startedAt: true } });
  return row?.startedAt ?? null;
}
