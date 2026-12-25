/* eslint-disable no-console -- CLI: xatolar stderr'ga chiqariladi */
/**
 * Kunlik ish hisobotini PDF qilib stdout'ga yozadi (scripts/backup-db.sh uni Telegram kanaliga yuboradi). Bazaga yozmaydi.
 *   Production: node dist/cli/dailyReport.js [--date=YYYY-MM-DD] > hisobot.pdf
 *   Dev:        npm run report:daily -w @crm/backend --silent -- [--date=...] > hisobot.pdf
 */
import { prisma } from '../config/database.js';
import { collectDailyReport, defaultReportDate } from '../services/dailyReport.service.js';
import { renderDailyReportPdf } from '../utils/dailyReportPdf.js';

const args = process.argv.slice(2);
const date = args.find((arg) => arg.startsWith('--date='))?.slice('--date='.length) ?? defaultReportDate();
if (args.some((arg) => !arg.startsWith('--date=')) || !/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) {
  console.error('Ishlatish: dailyReport [--date=YYYY-MM-DD]');
  process.exit(1);
}

try {
  const pdf = await renderDailyReportPdf(await collectDailyReport(date));
  await new Promise<void>((resolve, reject) => process.stdout.write(pdf, (error) => (error ? reject(error) : resolve())));
} catch (error) {
  console.error('Hisobot tuzilmadi:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
