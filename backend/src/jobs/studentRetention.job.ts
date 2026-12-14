import { isMonthlyReportTime, sendMonthlyReports } from '../services/monthlyReport.service.js';
import { reportJobFailure, reportJobSuccess } from '../services/observability.js';
import { studentRetentionService } from '../services/studentRetention.service.js';
import { logger } from '../utils/logger.js';
import { withJobLease } from './jobLease.js';

/**
 * O'quvchini saqlash (CRM 5.0, 3-bosqich), har 30 daqiqada:
 *  - qaytish kuni kelgan muzlatilgan/ketgan o'quvchilar — mas'ulga vazifa (09:00 dan keyin);
 *  - dushanba 09:00 dan keyin — o'qituvchi va adminlarga haftalik "xavfdagi o'quvchilar" ro'yxati;
 *  - oyning 1–3-kuni 10:00 dan keyin — ota-ona/o'quvchiga o'tgan oy hisoboti.
 * Hammasi `dedupeKey` bilan: qayta ishga tushish takror xabar bermaydi.
 */
const INTERVAL_MS = 30 * 60_000;

let running = false;

export async function runStudentRetention(now: Date = new Date()): Promise<{ returnTasks: number; review: { teachers: number; managers: number }; monthly: { students: number; notified: number } }> {
  const returnTasks = await studentRetentionService.createReturnTasks(now);
  const review = await studentRetentionService.sendWeeklyReview(now);
  const monthly = isMonthlyReportTime(now) ? await sendMonthlyReports(now) : { students: 0, notified: 0 };
  return { returnTasks, review, monthly };
}

async function runOnce(): Promise<void> {
  if (running) return;
  running = true;
  try {
    await withJobLease('studentRetention', async () => {
      const result = await runStudentRetention();
      if (result.returnTasks > 0 || result.review.teachers + result.review.managers > 0 || result.monthly.notified > 0) {
        logger.info(result, 'O‘quvchini saqlash: vazifalar va xabarlar');
      }
    });
    reportJobSuccess('studentRetention');
  } catch (error) {
    reportJobFailure('studentRetention', error, 'O‘quvchini saqlash jobida xatolik');
  } finally {
    running = false;
  }
}

export function startStudentRetentionJob(): () => void {
  const timer = setInterval(() => {
    void runOnce();
  }, INTERVAL_MS);
  timer.unref();
  void runOnce();
  return () => clearInterval(timer);
}
