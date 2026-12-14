import { createApp } from './app.js';
import { disconnectDatabase } from './config/database.js';
import { env } from './config/env.js';
import { startAlertsJob } from './jobs/alerts.job.js';
import { startLeadScoreJob } from './jobs/leadScore.job.js';
import { startAutomationJob } from './jobs/automation.job.js';
import { startAuditCleanupJob } from './jobs/auditCleanup.job.js';
import { startNotificationDeliveryJob } from './jobs/notificationDelivery.job.js';
import { startStudentRiskJob } from './jobs/studentRisk.job.js';
import { startDailyDigestJob } from './jobs/dailyDigest.job.js';
import { startWeeklyReportJob } from './jobs/weeklyReport.job.js';
import { startStudentRetentionJob } from './jobs/studentRetention.job.js';
import { startHomeworkReminderJob } from './jobs/homeworkReminder.job.js';
import { startExamAttemptJob } from './jobs/examAttempt.job.js';
import { startProgressJob } from './jobs/progress.job.js';
import { startDebtReminderJob } from './jobs/debtReminder.job.js';
import { startFollowUpReminderJob } from './jobs/followUpReminder.job.js';
import { startRecurringExpensesJob } from './jobs/recurringExpenses.job.js';
import { startRecurringHomeworkJob } from './jobs/recurringHomework.job.js';
import { startCodeRunJob } from './jobs/codeRun.job.js';
import { startOrphanUploadsJob } from './jobs/orphanUploads.job.js';
import { startRetentionJob } from './jobs/retention.job.js';
import { startEscalationJob } from './jobs/escalation.job.js';
import { startStaffAttendanceJob } from './jobs/staffAttendance.job.js';
import { startOrgJob } from './jobs/org.job.js';
import { startMonthSnapshotJob } from './jobs/monthSnapshot.job.js';
import { startSystemWatchJob } from './jobs/systemWatch.job.js';
import { telegramService } from './services/telegram.service.js';
import { BOT_COMMAND_MENU } from './services/telegramCommand.service.js';
import { startTelegramPolling } from './telegram/polling.js';
import { logger } from './utils/logger.js';
import { captureException } from './utils/errorTracker.js';

const SHUTDOWN_TIMEOUT_MS = 10_000;

const app = createApp();

// Follow-up eslatmalari va kechikish ogohlantirishlari (har daqiqada tekshiriladi)
const stopFollowUpReminders = startFollowUpReminderJob();
const stopDebtReminders = startDebtReminderJob();
// Avtomatik ogohlantirishlar (har 30 daqiqada)
const stopAlerts = startAlertsJob();
const stopStudentRisk = startStudentRiskJob();
const stopDelivery = startNotificationDeliveryJob();
const stopLeadScore = startLeadScoreJob();
const stopAutomation = startAutomationJob();
const stopAuditCleanup = startAuditCleanupJob();
const stopRecurringExpenses = startRecurringExpensesJob();
// Takrorlanuvchi uy vazifalari (har 15 daqiqada, bugungi e'lon vaqti kelganlari)
const stopRecurringHomework = startRecurringHomeworkJob();
// Kod sandbox navbati (runner sozlangan bo'lsa)
const stopCodeRuns = startCodeRunJob();
// Bog'lanmay qolgan yuklamalarni tozalash (har 6 soatda, 24 soatdan eskilari)
const stopOrphanUploads = startOrphanUploadsJob();
// Xizmat jadvallarini saqlash muddati bo'yicha tozalash (kuniga bir marta)
const stopRetention = startRetentionJob();
// Muddati o'tgan vazifa va hal qilinmagan ogohlantirishlarni rahbarga ko'tarish (soatiga)
const stopEscalation = startEscalationJob();
// Xodim davomati: chiqish belgilanmagan va kelmagan xodimlar haqida (har 5 daqiqada)
const stopStaffAttendance = startStaffAttendanceJob();
// ORG tizimi: sinov muddati tugashi va boshqa HR eslatmalari (soatiga)
const stopOrg = startOrgJob();
// Oy oxiri snapshoti: o'tgan oy hisobotlari keyingi o'zgarishlardan qotib qolsin (soatiga tekshiradi)
const stopMonthSnapshot = startMonthSnapshotJob();
// Tizim kuzatuvi: to'xtash, zaxira nusxa, disk, fon vazifalari xatosi — rahbarga xabar (har 5 daqiqada)
const stopSystemWatch = startSystemWatchJob();
// Rahbar uchun kunlik xulosa (belgilangan soatdan keyin, kuniga bir marta)
const stopDailyDigest = startDailyDigestJob();
// Haftalik hisobot o'quvchi va ota-onaga (yakshanba kechqurun)
const stopWeeklyReport = startWeeklyReportJob();
// O'quvchini saqlash: qaytish kuni vazifasi, haftalik xavf ro'yxati, ota-onaga oylik hisobot
const stopStudentRetention = startStudentRetentionJob();
// Uy vazifasi muddati eslatmasi va "topshirmadi" holati
const stopHomeworkReminder = startHomeworkReminderJob();
// Onlayn imtihon vaqti tugaganda avtomatik topshirish
const stopExamAttempts = startExamAttemptJob();
// Tungi: mavzu o'zlashtirishini qayta hisoblash va oylik progress snapshoti
const stopProgress = startProgressJob();
// Sinov rejimi: webhook o'rniga botning o'zi Telegramdan so'rab turadi (ishlab chiqishda)
const stopTelegramPolling = env.TELEGRAM_POLLING ? startTelegramPolling() : () => undefined;

const server = app.listen(env.PORT, (error?: Error) => {
  if (error) {
    logger.fatal({ err: error }, `Serverni ${env.PORT}-portda ishga tushirib bo‘lmadi`);
    process.exit(1);
  }
  logger.info(`CRM API ishga tushdi: http://localhost:${env.PORT}/api (${env.NODE_ENV})`);
  // Bot menyusi kod bilan bir xil bo'lib tursin (token yo'q bo'lsa jimgina o'tadi)
  void telegramService.setMyCommands(BOT_COMMAND_MENU);
});

let shuttingDown = false;

function shutdown(signal: NodeJS.Signals): void {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'Server to‘xtatilmoqda...');
  stopFollowUpReminders();
  stopDebtReminders();
  stopAlerts();
  stopStudentRisk();
  stopDelivery();
  stopLeadScore();
  stopAutomation();
  stopAuditCleanup();
  stopRecurringExpenses();
  stopRecurringHomework();
  stopCodeRuns();
  stopOrphanUploads();
  stopRetention();
  stopEscalation();
  stopStaffAttendance();
  stopOrg();
  stopMonthSnapshot();
  stopSystemWatch();
  stopTelegramPolling();
  stopDailyDigest();
  stopWeeklyReport();
  stopStudentRetention();
  stopHomeworkReminder();
  stopExamAttempts();
  stopProgress();

  const forceExitTimer = setTimeout(() => {
    logger.error('Server belgilangan vaqtda to‘xtamadi, majburan yopilmoqda');
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS);
  forceExitTimer.unref();

  server.close((error) => {
    if (error) {
      logger.error({ err: error }, 'Serverni yopishda xatolik');
    }
    disconnectDatabase()
      .catch((disconnectError: unknown) => {
        logger.error({ err: disconnectError }, 'Ma’lumotlar bazasidan uzilishda xatolik');
      })
      .finally(() => {
        logger.info('Server to‘xtatildi');
        process.exit(error ? 1 : 0);
      });
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

process.on('unhandledRejection', (reason) => {
  logger.error({ err: reason }, 'Ushlanmagan promise rejection');
  captureException(reason, { tags: { source: 'unhandledRejection' } });
});

process.on('uncaughtException', (error) => {
  logger.fatal({ err: error }, 'Ushlanmagan xatolik — jarayon to‘xtatiladi');
  captureException(error, { tags: { source: 'uncaughtException' } });
  process.exit(1);
});
