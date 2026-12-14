import { digestService } from '../services/digest.service.js';
import { sendMonthCloseReminders } from '../services/monthCloseReminder.service.js';
import { logger } from '../utils/logger.js';
import { reportJobFailure, reportJobSuccess } from '../services/observability.js';
import { withJobLease } from './jobLease.js';

/** Har 30 daqiqada tekshiriladi; belgilangan soatdan keyin kuniga bir marta yuboriladi (dedupeKey) */
const INTERVAL_MS = 30 * 60_000;

let running = false;

async function runOnce(): Promise<void> {
  if (running) return;
  running = true;
  try {
    // Boshqa backend nusxasi shu vazifani bajarayotgan bo'lsa — bu yurish o'tkazib yuboriladi
    await withJobLease('dailyDigest', async () => {
      const result = await digestService.sendDaily(new Date());
      if (result.sent > 0) {
        logger.info(result, 'Kunlik xulosa yuborildi');
      }
      // 5-sanadan keyin o'tgan oy yopilmagan bo'lsa — moliyani yopuvchilarga kunlik eslatma
      const reminder = await sendMonthCloseReminders(new Date());
      if (reminder.notified > 0) logger.info(reminder, 'Oyni yopish eslatmasi yuborildi');
    });
    reportJobSuccess('dailyDigest');
  } catch (error) {
    reportJobFailure('dailyDigest', error, 'Kunlik xulosa jobida xatolik');
  } finally {
    running = false;
  }
}

export function startDailyDigestJob(): () => void {
  const timer = setInterval(() => {
    void runOnce();
  }, INTERVAL_MS);
  timer.unref();
  void runOnce();
  return () => clearInterval(timer);
}
