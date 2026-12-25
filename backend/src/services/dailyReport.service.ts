import { prisma } from '../config/database.js';
import { PAYMENT_METHOD_LABELS } from '../config/paymentLabels.js';
import type { WeekDay } from '../generated/prisma/client.js';
import { addDays, businessDateString, businessDayFromString } from '../utils/dates.js';
import { ACADEMY_SETTINGS_KEY } from './academySettings.service.js';
import { ACTIVE_MEMBERSHIP } from './groupMembership.js';

/**
 * Kunlik ish hisoboti (yopiq Telegram kanaliga PDF bo'lib boradi — `cli/dailyReport.ts`).
 *
 * PDF shifrlanmaydi, shuning uchun unda FAQAT yig'ma sonlar, guruh nomlari va xodimlar ismi bo'ladi:
 * o'quvchi, ota-ona va lid ismi, telefoni yoki bitta odamning to'lovi hech qachon qo'shilmaydi.
 */

const WEEK_DAYS: readonly WeekDay[] = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];

/** Audit jurnalidagi amallar → hisobotdagi ish turi. Kirish va ko'rishlar "qilingan ish" emas */
const WORK_LABELS: Record<string, string> = {
  'payment.created': 'To‘lov qabul qilindi',
  'attendance.marked': 'Davomat belgilandi (dars)',
  'lead.outcome_recorded': 'Lid natijasi yozildi',
  'lead.created': 'Yangi lid kiritildi',
  'student.converted_from_lead': 'Lid o‘quvchiga aylantirildi',
  'followup.completed': 'Follow-up bajarildi',
  'student.created': 'O‘quvchi qo‘shildi',
  'student.updated': 'O‘quvchi ma’lumoti yangilandi',
  'student.status_changed': 'O‘quvchi holati o‘zgartirildi',
  'student.group_changed': 'O‘quvchi guruhi almashtirildi',
  'student.deleted': 'O‘quvchi o‘chirildi',
  'telegram.parent_invite': 'Ota-onaga Telegram QR berildi',
  'campaign.member_result': 'Kampaniya natijasi yozildi',
  'homework.created': 'Uy vazifasi berildi',
  'homework.graded': 'Uy vazifasi baholandi',
  'expense.created': 'Xarajat kiritildi',
};

export interface DailyReport {
  /** YYYY-MM-DD, o'quv markaz vaqti */
  date: string;
  academyName: string;
  money: { income: number; payments: number; refunds: number; expenses: number; byMethod: Array<{ label: string; count: number; amount: number }> };
  students: { active: number; frozen: number; created: number; frozenToday: number; leftToday: number };
  lessons: {
    scheduled: number;
    marked: number;
    present: number;
    absent: number;
    byTeacher: Array<{ teacher: string; scheduled: number; marked: number; missing: string[] }>;
  };
  sales: { newLeads: number; calls: number; interested: number; trials: number; won: number; lost: number };
  work: Array<{ person: string; items: Array<{ label: string; count: number }> }>;
}

/** Hisobot kuni: tungi zaxira (03:00) kechagi kunni oladi, kunduzi qo'lda ishga tushirilsa — bugunni */
export function defaultReportDate(now: Date = new Date()): string {
  return businessDateString(new Date(now.getTime() - 6 * 3_600_000));
}

export async function collectDailyReport(date: string): Promise<DailyReport> {
  const start = businessDayFromString(date);
  const during = { gte: start, lt: addDays(start, 1) };
  const day = new Date(`${date}T00:00:00Z`);
  const weekDay = WEEK_DAYS[day.getUTCDay()]!;
  const activeStudent = { deletedAt: null, status: 'ACTIVE' as const };

  const academy = await prisma.setting.findUnique({ where: { key: ACADEMY_SETTINGS_KEY }, select: { value: true } });
  const payments = await prisma.payment.groupBy({ by: ['method'], where: { deletedAt: null, paidAt: during }, _count: { _all: true }, _sum: { amount: true } });
  const refunds = await prisma.paymentRefund.aggregate({ where: { refundedAt: during }, _sum: { amount: true } });
  const expenses = await prisma.expense.aggregate({ where: { status: 'PAID', spentAt: during }, _sum: { amount: true } });
  const [active, frozen, created, statusChanges] = await Promise.all([
    prisma.student.count({ where: activeStudent }),
    prisma.student.count({ where: { deletedAt: null, status: 'FROZEN' } }),
    prisma.student.count({ where: { deletedAt: null, createdAt: during } }),
    prisma.studentStatusChange.groupBy({ by: ['toStatus'], where: { changedAt: during }, _count: { _all: true } }),
  ]);
  const changedTo = (status: string) => statusChanges.find((row) => row.toStatus === status)?._count._all ?? 0;

  const groups = await prisma.group.findMany({
    where: {
      status: 'ACTIVE',
      startDate: { lte: day },
      AND: [
        { OR: [{ scheduleDays: { has: weekDay } }, { attendances: { some: { date: day } } }] },
        { OR: [{ students: { some: activeStudent } }, { memberships: { some: { ...ACTIVE_MEMBERSHIP, student: activeStudent } } }] },
      ],
    },
    select: { name: true, teacher: { select: { firstName: true, lastName: true } }, _count: { select: { attendances: { where: { date: day } } } } },
    orderBy: { name: 'asc' },
  });
  const teachers = new Map<string, DailyReport['lessons']['byTeacher'][number]>();
  for (const group of groups) {
    const teacher = group.teacher ? `${group.teacher.firstName} ${group.teacher.lastName}` : 'O‘qituvchi biriktirilmagan';
    const row = teachers.get(teacher) ?? { teacher, scheduled: 0, marked: 0, missing: [] };
    row.scheduled += 1;
    if (group._count.attendances > 0) row.marked += 1;
    else row.missing.push(group.name);
    teachers.set(teacher, row);
  }
  const marks = await prisma.attendance.groupBy({ by: ['status'], where: { date: day }, _count: { _all: true } });
  const markCount = (...statuses: string[]) => marks.filter((row) => statuses.includes(row.status)).reduce((sum, row) => sum + row._count._all, 0);

  const newLeads = await prisma.lead.count({ where: { deletedAt: null, createdAt: during } });
  const calls = await prisma.call.count({ where: { calledAt: during } });
  const outcomes = await prisma.$queryRaw<Array<{ outcome: string | null; count: number }>>`
    SELECT "metadata"->>'outcome' AS "outcome", COUNT(DISTINCT "entityId")::int AS "count"
    FROM "audit_logs"
    WHERE "action" = 'lead.outcome_recorded' AND "createdAt" >= ${during.gte} AND "createdAt" < ${during.lt}
    GROUP BY 1
  `;
  const outcome = (key: string) => outcomes.find((row) => row.outcome === key)?.count ?? 0;

  const actions = await prisma.auditLog.groupBy({
    by: ['userId', 'action'],
    where: { createdAt: during, userId: { not: null }, action: { in: Object.keys(WORK_LABELS) } },
    _count: { _all: true },
  });
  const users = await prisma.user.findMany({
    where: { id: { in: [...new Set(actions.map((row) => row.userId!))] } },
    select: { id: true, firstName: true, lastName: true },
    orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
  });

  const byMethod = payments
    .map((row) => ({ label: PAYMENT_METHOD_LABELS[row.method], count: row._count._all, amount: row._sum.amount?.toNumber() ?? 0 }))
    .sort((a, b) => b.amount - a.amount);
  const byTeacher = [...teachers.values()].sort((a, b) => a.teacher.localeCompare(b.teacher));
  const name = (academy?.value as { name?: unknown } | null)?.name;
  return {
    date,
    academyName: typeof name === 'string' && name ? name : 'IT-Academy',
    money: {
      income: byMethod.reduce((sum, row) => sum + row.amount, 0),
      payments: byMethod.reduce((sum, row) => sum + row.count, 0),
      refunds: refunds._sum.amount?.toNumber() ?? 0,
      expenses: expenses._sum.amount?.toNumber() ?? 0,
      byMethod,
    },
    students: { active, frozen, created, frozenToday: changedTo('FROZEN'), leftToday: changedTo('DROPPED') },
    lessons: {
      scheduled: groups.length,
      marked: byTeacher.reduce((sum, row) => sum + row.marked, 0),
      present: markCount('PRESENT', 'LATE'),
      absent: markCount('ABSENT', 'EXCUSED'),
      byTeacher,
    },
    sales: { newLeads, calls, interested: outcome('INTERESTED'), trials: outcome('TRIAL_BOOKED'), won: await prisma.lead.count({ where: { student: { createdAt: during } } }), lost: outcome('LOST') },
    work: users.map((user) => ({
      person: `${user.firstName} ${user.lastName}`,
      items: actions
        .filter((row) => row.userId === user.id)
        .map((row) => ({ label: WORK_LABELS[row.action]!, count: row._count._all }))
        .sort((a, b) => b.count - a.count),
    })),
  };
}
