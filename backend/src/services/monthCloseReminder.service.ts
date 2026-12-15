import { prisma } from '../config/database.js';
import { env } from '../config/env.js';
import { PERMISSIONS } from '../config/permissions.js';
import { formatSalaryPeriod } from '../config/salaryLabels.js';
import { businessDateString } from '../utils/dates.js';
import { BILLING_START_MONTH } from '../utils/paymentSchedule.js';
import { notificationService } from './notification.service.js';
import { expenseCoverage } from './unitEconomics.service.js';

/** Shu sanadan boshlab o'tgan oy yopilmagan bo'lsa eslatiladi */
export const MONTH_CLOSE_DAY = 5;
/** O'quv markaz vaqti bilan shu soatdan keyin */
const REMIND_HOUR = 10;

/**
 * Oyni yopish tartibi (CRM 5.0, 1-bosqich): har oyning 5-sanasidan boshlab o'tgan oy (va undan oldingi, oylik
 * hisob boshlangandan beri yopilmagan oylar) yopilguncha `finance.close` ruxsati bor xodimlarga kuniga bitta eslatma.
 * Yopilgan oyda to'lov va xarajatni o'zgartirib bo'lmaydi — hisobot va maosh shu oy uchun qotadi.
 */
export async function sendMonthCloseReminders(now: Date = new Date()): Promise<{ openMonths: string[]; notified: number }> {
  const local = new Date(now.getTime() + env.APP_UTC_OFFSET_MINUTES * 60_000);
  if (local.getUTCDate() < MONTH_CLOSE_DAY || local.getUTCHours() < REMIND_HOUR) return { openMonths: [], notified: 0 };

  const today = businessDateString(now);
  const previous = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() - 1, 1));
  const lastKey = previous.toISOString().slice(0, 7);
  const months: Array<{ key: string; year: number; month: number }> = [];
  for (let cursor = new Date(`${BILLING_START_MONTH}-01T00:00:00.000Z`); cursor.toISOString().slice(0, 7) <= lastKey; cursor.setUTCMonth(cursor.getUTCMonth() + 1)) {
    months.push({ key: cursor.toISOString().slice(0, 7), year: cursor.getUTCFullYear(), month: cursor.getUTCMonth() + 1 });
  }
  if (months.length === 0) return { openMonths: [], notified: 0 };

  const closed = await prisma.financialPeriod.findMany({
    where: { status: { not: 'OPEN' }, OR: months.map(({ year, month }) => ({ year, month })) },
    select: { year: true, month: true },
  });
  const closedKeys = new Set(closed.map((row) => `${row.year}-${String(row.month).padStart(2, '0')}`));
  const open = months.filter((item) => !closedKeys.has(item.key));
  if (open.length === 0) return { openMonths: [], notified: 0 };

  const users = await prisma.user.findMany({
    where: { status: 'ACTIVE', deletedAt: null, role: { permissions: { some: { permission: { key: PERMISSIONS.FINANCE_CLOSE } } } } },
    select: { id: true },
  });
  if (users.length === 0) return { openMonths: open.map((item) => item.key), notified: 0 };

  const labels = open.map((item) => formatSalaryPeriod(item.year, item.month)).join(', ');
  // 4-bosqich: yopiladigan oxirgi oyda CRM'da yozilmagan doimiy xarajatlar (ijara, kommunal, maosh to'lovi...)
  const coverage = await expenseCoverage(open.at(-1)!.key, undefined, now);
  const missing = [
    ...coverage.items.filter((item) => item.status === 'missing').map((item) => item.name),
    ...(coverage.salary.status === 'unpaid' || coverage.salary.status === 'partial' ? ['maosh to‘lovi'] : []),
  ];
  const missingNote = missing.length > 0 ? ` ${coverage.label} uchun CRM’da yozilmagan: ${missing.join(', ')}.` : '';
  const before = await prisma.notification.count({ where: { dedupeKey: { startsWith: `month-close:${today}:` } } });
  await prisma.$transaction((tx) =>
    notificationService.createManyInTransaction(
      tx,
      users.map((user) => ({
        userId: user.id,
        type: 'SYSTEM' as const,
        title: open.length === 1 ? 'Oyni yopish vaqti keldi' : 'Yopilmagan moliyaviy oylar',
        message: `Yopilmagan: ${labels}. Har oyning ${MONTH_CLOSE_DAY}-sanasida o‘tgan oy yopiladi — to‘lovlar, xarajatlar va maosh kiritilganini tekshirib, Moliya → “Oylarni yopish” bo‘limida yoping.${missingNote}`,
        entityType: 'financial_period',
        entityId: open.at(-1)!.key,
        actionUrl: '/finance',
        dedupeKey: `month-close:${today}:${user.id}`,
      })),
    ),
  );
  const after = await prisma.notification.count({ where: { dedupeKey: { startsWith: `month-close:${today}:` } } });
  return { openMonths: open.map((item) => item.key), notified: after - before };
}
