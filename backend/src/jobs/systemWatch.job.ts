import { env } from '../config/env.js';
import { jobHealth, reportJobFailure, reportJobSuccess } from '../services/observability.js';
import { SYSTEM_WATCH_JOB, collectFindings, notifyAdmins, previousRunAt } from '../services/systemWatch.service.js';
import { logger } from '../utils/logger.js';
import { withJobLease } from './jobLease.js';

/** Har 5 daqiqada: to'xtash, zaxira nusxa, disk va fon vazifalari (`systemWatch.service.ts`) */
const INTERVAL_MS = 5 * 60_000;

let running = false;

async function runOnce(): Promise<void> {
  if (running) return;
  running = true;
  try {
    // Oldingi yurish vaqti ijara yangilanishidan oldin o'qiladi — orasidagi bo'shliq to'xtashni ko'rsatadi
    const previous = await previousRunAt();
    await withJobLease(SYSTEM_WATCH_JOB, async () => {
      const findings = await collectFindings({ now: new Date(), previousRunAt: previous, backupDir: env.BACKUP_DIR, jobs: jobHealth() });
      const sent = await notifyAdmins(findings);
      if (findings.length > 0) logger.warn({ findings: findings.map((item) => item.key), sent }, 'Tizim kuzatuvi: muammo topildi');
    });
    reportJobSuccess(SYSTEM_WATCH_JOB);
  } catch (error) {
    reportJobFailure(SYSTEM_WATCH_JOB, error, 'Tizim kuzatuvi jobida xatolik');
  } finally {
    running = false;
  }
}

export function startSystemWatchJob(): () => void {
  const timer = setInterval(() => {
    void runOnce();
  }, INTERVAL_MS);
  timer.unref();
  void runOnce();
  return () => clearInterval(timer);
}
