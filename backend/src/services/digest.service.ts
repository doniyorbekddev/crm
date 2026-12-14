import { prisma } from '../config/database.js';
import { env } from '../config/env.js';
import { PERMISSIONS } from '../config/permissions.js';
import type { AlertSeverity, TransactionType } from '../generated/prisma/client.js';
import { addDays, businessDateString, startOfBusinessDay } from '../utils/dates.js';
import { getAlertSettings } from './alert.service.js';
import { OPERATING_LEDGER_WHERE } from './ledger.js';
import { dueDebtTotals } from './billingLedger.service.js';
import { billingService } from './billing.service.js';
import { collectionSummaryFor } from './collection.service.js';
import { notificationService } from './notification.service.js';

/**
 * Rahbar uchun kunlik xulosa: kechagi tushum, xarajat, yangi o‘quvchilar, davomat, sotuv,
 * qarzdorlik va muhim ogohlantirishlar.
 *
 * Yetkazish kanallari `DigestChannel` interfeysi orqali ulanadi. Hozir tizim ichidagi
 * bildirishnoma ishlaydi; email yoki Telegram kanali shu interfeysni amalga oshirib,
 * `sendDaily` ga uzatiladi — xulosani hisoblash kodi o‘zgarmaydi.
 */

export interface DailyDigestDto {
  /** Xulosa qaysi kun uchun (o‘quv markaz sanasi) */
  date: string;
  revenue: number;
  expenses: number;
  netProfit: number;
  newStudents: number;
  newLeads: number;
  wonLeads: number;
  /** Davomat belgilanmagan bo‘lsa null */
  attendanceRate: number | null;
  attendanceMarks: number;
  totalDebt: number;
  debtors: number;
  openAlerts: number;
  criticalAlerts: number;
  importantAlerts: Array<{ id: string; title: string; severity: AlertSeverity }>;
  /**
   * Pul (CRM 5.0, 1-bosqich): joriy oy majburiyatidan yig'ilgani (oy davomida o'sadi), bugungi va buzilgan va'dalar,
   * kecha yozilgan qarz bo'yicha aloqalar.
   */
  money: {
    period: string;
    monthAccrued: number;
    monthCollected: number;
    /** Hisoblangan bo'lmasa null */
    monthCollectionRate: number | null;
    promisedToday: { students: number; amount: number };
    brokenPromises: number;
    contactsYesterday: number;
  };
  /** Jamoa (ORG §3.6, §15): ishga kelganlar, muddati o'tgan vazifalar, ochiq murojaatlar, rahbar qarorini kutayotganlar */
  team: { checkedIn: number; overdueTasks: number; openComplaints: number; criticalComplaints: number; pendingApprovals: number };
}

export interface DigestMessage {
  title: string;
  message: string;
}

export interface DigestChannel {
  readonly name: string;
  /** true — yetkazildi; false — allaqachon yuborilgan yoki yetkazib bo‘lmadi */
  deliver(userId: string, digest: DailyDigestDto, message: DigestMessage): Promise<boolean>;
}

export interface DigestSendResultDto {
  date: string | null;
  sent: number;
  /** disabled — sozlamada o‘chirilgan; too-early — belgilangan soat hali kelmagan */
  skipped: 'disabled' | 'too-early' | null;
}

/**
 * Tizim ichidagi bildirishnoma — kuniga har bir xodimga bitta (dedupeKey). Xodim Telegram'ni ulagan bo'lsa (va
 * sozlamada o'chirmagan bo'lsa), xulosa Telegram'ga ham boradi — rahbar CRM'ni ochmasdan ko'radi.
 */
export const inAppDigestChannel: DigestChannel = {
  name: 'in-app',
  async deliver(userId, digest, message) {
    const dedupeKey = `digest:${digest.date}:${userId}`;
    if (await prisma.notification.findFirst({ where: { dedupeKey }, select: { id: true } })) return false;
    await prisma.$transaction((tx) =>
      notificationService.createManyInTransaction(tx, [
        { userId, type: 'DAILY_DIGEST', title: message.title, message: message.message, entityType: 'digest', entityId: digest.date, dedupeKey },
      ]),
    );
    return Boolean(await prisma.notification.findFirst({ where: { dedupeKey }, select: { id: true } }));
  },
};

function formatSum(value: number): string {
  const sign = value < 0 ? '−' : '';
  return `${sign}${String(Math.round(Math.abs(value))).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} so‘m`;
}

function displayDate(value: string): string {
  return `${value.slice(8, 10)}.${value.slice(5, 7)}.${value.slice(0, 4)}`;
}

export const digestService = {
  /** Berilgan kun (standart — kecha) uchun xulosa */
  async build(date?: string, now: Date = new Date()): Promise<DailyDigestDto> {
    const day = date ?? businessDateString(addDays(startOfBusinessDay(now), -1));
    const start = startOfBusinessDay(new Date(`${day}T12:00:00.000Z`));
    const end = addDays(start, 1);
    const range = { gte: start, lt: end };

    const ledger = await prisma.transaction.groupBy({
      by: ['type'],
      where: { ...OPERATING_LEDGER_WHERE, occurredAt: range },
      _sum: { amount: true },
    });
    const sumOf = (type: TransactionType) => ledger.find((row) => row.type === type)?._sum.amount?.toNumber() ?? 0;
    const revenue = sumOf('INCOME') - sumOf('REFUND');
    const expenses = sumOf('EXPENSE');

    const newStudents = await prisma.student.count({ where: { deletedAt: null, createdAt: range } });
    const newLeads = await prisma.lead.count({ where: { deletedAt: null, createdAt: range } });
    const wonLeads = await prisma.lead.count({ where: { deletedAt: null, status: 'WON', convertedAt: range } });

    // Davomat sanasi @db.Date — kun UTC yarim tun bilan saqlanadi
    const marks = await prisma.attendance.groupBy({
      by: ['status'],
      where: { date: new Date(`${day}T00:00:00.000Z`) },
      _count: { _all: true },
    });
    const attendanceMarks = marks.reduce((sum, row) => sum + row._count._all, 0);
    const attended = marks.filter((row) => row.status === 'PRESENT' || row.status === 'LATE').reduce((sum, row) => sum + row._count._all, 0);

    // Qarz — hozirgi holat: to'lov kuni kelgan, to'lanmagan oylar (shartnomaning kelgusi oylari emas)
    const debt = await dueDebtTotals(businessDateString(now), null);

    const openAlerts = await prisma.alert.count({ where: { resolvedAt: null } });
    const criticalAlerts = await prisma.alert.count({ where: { resolvedAt: null, severity: 'CRITICAL' } });
    const [checkedIn, overdueTasks, openComplaints, criticalComplaints, pendingExpenses, pendingDiscounts, pendingReviews, pendingPromotions] = await Promise.all([
      prisma.staffAttendanceDay.count({ where: { date: new Date(`${day}T00:00:00.000Z`), checkInAt: { not: null } } }),
      prisma.task.count({ where: { status: { in: ['OPEN', 'IN_PROGRESS'] }, dueAt: { lt: now } } }),
      prisma.complaint.count({ where: { status: { in: ['NEW', 'UNDER_REVIEW'] } } }),
      prisma.complaint.count({ where: { status: { in: ['NEW', 'UNDER_REVIEW'] }, severity: 'CRITICAL' } }),
      prisma.expense.count({ where: { status: 'PENDING' } }),
      prisma.discountRequest.count({ where: { status: 'PENDING' } }),
      prisma.performanceReview.count({ where: { status: 'SUBMITTED' } }),
      prisma.promotionRecommendation.count({ where: { status: 'PENDING' } }),
    ]);
    // Pul: joriy oy majburiyati va yig'ilgani, va'dalar (butun markaz)
    const period = businessDateString(now).slice(0, 7);
    const month = (await billingService.report({ from: period, to: period }, {}, now)).months[0];
    const collection = await collectionSummaryFor({}, {}, now);
    const contactsYesterday = await prisma.collectionContact.count({ where: { createdAt: range } });
    const money: DailyDigestDto['money'] = {
      period,
      monthAccrued: month?.accrued ?? 0,
      monthCollected: month?.collectedForPeriod ?? 0,
      monthCollectionRate: month && month.accrued > 0 ? Math.round((month.collectedForPeriod / month.accrued) * 100) : null,
      promisedToday: { students: collection.promisedTodayStudents, amount: collection.promisedTodayAmount },
      brokenPromises: collection.buckets.broken.students,
      contactsYesterday,
    };

    const importantAlerts = await prisma.alert.findMany({
      where: { resolvedAt: null, severity: { in: ['CRITICAL', 'WARNING'] } },
      orderBy: [{ severity: 'desc' }, { createdAt: 'desc' }],
      take: 5,
      select: { id: true, title: true, severity: true },
    });

    return {
      date: day,
      revenue,
      expenses,
      netProfit: revenue - expenses,
      newStudents,
      newLeads,
      wonLeads,
      attendanceRate: attendanceMarks === 0 ? null : Math.round((attended / attendanceMarks) * 100),
      attendanceMarks,
      totalDebt: debt.total,
      debtors: debt.debtors,
      openAlerts,
      criticalAlerts,
      importantAlerts,
      money,
      team: { checkedIn, overdueTasks, openComplaints, criticalComplaints, pendingApprovals: pendingExpenses + pendingDiscounts + pendingReviews + pendingPromotions },
    };
  },

  /** Kanal uchun qisqa matn */
  format(digest: DailyDigestDto): DigestMessage {
    const parts = [
      `Tushum: ${formatSum(digest.revenue)}`,
      `Xarajat: ${formatSum(digest.expenses)}`,
      `Sof: ${formatSum(digest.netProfit)}`,
      `Yangi o‘quvchi: ${digest.newStudents}`,
      `Sotuv: ${digest.wonLeads} (${digest.newLeads} yangi lead)`,
      ...(digest.attendanceRate === null ? [] : [`Davomat: ${digest.attendanceRate}%`]),
      `Qarzdorlik: ${formatSum(digest.totalDebt)} (${digest.debtors} ta)`,
      ...(digest.money.monthCollectionRate === null
        ? []
        : [`Oy yig‘imi: ${digest.money.monthCollectionRate}% (${formatSum(digest.money.monthCollected)} / ${formatSum(digest.money.monthAccrued)})`]),
      `Bugun va’da: ${digest.money.promisedToday.students} ta (${formatSum(digest.money.promisedToday.amount)})`,
      `Buzilgan va’da: ${digest.money.brokenPromises}`,
      `Qarz bo‘yicha qo‘ng‘iroq: ${digest.money.contactsYesterday}`,
      `Kritik ogohlantirish: ${digest.criticalAlerts}`,
      `Jamoa: ${digest.team.checkedIn} xodim ishda, ${digest.team.overdueTasks} vazifa muddati o‘tgan, ${digest.team.openComplaints} ochiq murojaat${digest.team.criticalComplaints ? ` (${digest.team.criticalComplaints} jiddiy)` : ''}, ${digest.team.pendingApprovals} ta tasdiq kutmoqda`,
    ];
    const top = digest.importantAlerts.slice(0, 3).map((alert) => alert.title);
    return {
      title: `Kunlik xulosa: ${displayDate(digest.date)}`,
      message: `${parts.join(' · ')}${top.length > 0 ? `. Muhim: ${top.join('; ')}` : ''}`,
    };
  },

  /** Belgilangan soatdan keyin analytics.view ruxsati bor xodimlarga bir marta yuboradi */
  async sendDaily(now: Date = new Date(), channels: readonly DigestChannel[] = [inAppDigestChannel]): Promise<DigestSendResultDto> {
    const settings = await getAlertSettings();
    if (!settings.digestEnabled) return { date: null, sent: 0, skipped: 'disabled' };
    const hour = new Date(now.getTime() + env.APP_UTC_OFFSET_MINUTES * 60_000).getUTCHours();
    if (hour < settings.digestHour) return { date: null, sent: 0, skipped: 'too-early' };

    const digest = await this.build(undefined, now);
    const message = this.format(digest);
    const recipients = await prisma.user.findMany({
      where: {
        status: 'ACTIVE',
        deletedAt: null,
        role: { permissions: { some: { permission: { key: PERMISSIONS.ANALYTICS_VIEW } } } },
      },
      select: { id: true },
    });

    let sent = 0;
    for (const recipient of recipients) {
      for (const channel of channels) {
        if (await channel.deliver(recipient.id, digest, message)) sent += 1;
      }
    }
    return { date: digest.date, sent, skipped: null };
  },
};
