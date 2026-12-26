import { prisma } from '../config/database.js';
import { env } from '../config/env.js';
import { LEAD_STATUS_ORDER, formatLeadNumber } from '../config/leadLabels.js';
import { PERMISSIONS } from '../config/permissions.js';
import type { LeadStatus, Prisma, TransactionType } from '../generated/prisma/client.js';
import type { AuthUser } from '../types/auth.js';
import { addDays, businessDateString, startOfBusinessDay, startOfBusinessMonth } from '../utils/dates.js';
import type { ChartPeriod, ChartQuery, ManagerStatsQuery } from '../validators/dashboard.validator.js';
import { attendanceAnalyticsService } from './attendanceAnalytics.service.js';
import { dueDebtTotals } from './billingLedger.service.js';
import { ALL_BRANCHES, type BranchScope, branchScopeOf, inBranch, viaStudent, viaUser } from './branchScope.js';
import { activeHeadcountNow } from './history.service.js';
import { getLeadAccess, leadScopeCondition } from './leadAccess.js';
import { OPERATING_LEDGER_WHERE } from './ledger.js';
import { permissionService } from './permission.service.js';
import { refundTotal, refundsBy } from './revenue.js';
import { isRosterLimited } from './teachingAccess.js';

/** Sotuv jarayonidagi "ishlanayotgan" statuslar (yopilmagan leadlar) */
const OPEN_LEAD_STATUSES: readonly LeadStatus[] = LEAD_STATUS_ORDER.filter(
  (status) => status !== 'WON' && status !== 'LOST',
);

export interface DashboardLeadsBlock {
  todayNew: number;
  monthNew: number;
  /** O‘tgan oyning shu kunigacha bo‘lgan yangi leadlarga nisbatan o‘sish (%) */
  monthNewGrowth: number;
  open: number;
  monthWon: number;
  monthLost: number;
  /** Oylik konversiya: yopilgan leadlarning necha foizi sotilgan */
  conversionRate: number;
}

export interface DashboardStudentsBlock {
  active: number;
  /** Haqiqiy odamlar: ikki kursda o'qiydigan o'quvchi (ikkita karta) bitta sanaladi */
  activePeople: number;
  monthNew: number;
  /** O‘tgan oyning shu kunigacha qo‘shilgan o‘quvchilarga nisbatan o‘sish (%) */
  monthNewGrowth: number;
  frozen: number;
}

export interface DashboardFinanceBlock {
  todayRevenue: number;
  monthRevenue: number;
  prevMonthRevenue: number;
  /** O‘tgan oyning shu kunigacha bo‘lgan tushumiga nisbatan o‘sish (%) */
  monthGrowth: number;
}

export interface DashboardDebtBlock {
  /** Shartnoma qoldig'i (kelgusi oylar ham) */
  totalRemaining: number;
  debtors: number;
  /** Muddati kelgan, to'lanmagan oy majburiyatlari — "qarz" */
  dueTotal: number;
  dueDebtors: number;
}

export interface DashboardTasksBlock {
  todayFollowUps: number;
  overdueFollowUps: number;
  todayCalls: number;
}

/** O‘qituvchi uchun: o‘z guruhlari, bugungi darslar, davomat va baholash navbati */
export interface DashboardTeachingBlock {
  groups: number;
  students: number;
  todayLessons: number;
  markedLessons: number;
  todayAbsent: number;
  monthAttendanceRate: number;
  /** Topshirilgan, lekin hali ball qo‘yilmagan uy vazifalari */
  pendingGrading: number;
  /** Keyingi 7 kundagi rejalashtirilgan imtihonlar */
  upcomingExams: number;
}

/** Buxgalter/moliya uchun: oylik natija, kassalar va maosh navbati */
export interface DashboardMoneyBlock {
  monthIncome: number;
  monthExpense: number;
  monthNetProfit: number;
  cashBalance: number;
  /** salary.view ruxsati bo‘lmasa null */
  salaryDue: number | null;
  salaryAwaitingApproval: number | null;
}

export interface DashboardSummaryDto {
  /** Hisob-kitob qilingan sana (o‘quv markaz vaqt mintaqasi bo‘yicha) */
  date: string;
  leads: DashboardLeadsBlock | null;
  students: DashboardStudentsBlock | null;
  finance: DashboardFinanceBlock | null;
  debts: DashboardDebtBlock | null;
  tasks: DashboardTasksBlock | null;
  teaching: DashboardTeachingBlock | null;
  money: DashboardMoneyBlock | null;
}

export interface ChartPointDto {
  /** Bucket boshlanishi: "2026-09-12" */
  date: string;
  label: string;
  leads: number;
  won: number;
  revenue: number;
  /** Shu bo‘lakda qo‘shilgan o‘quvchilar (o‘sish); `student.view` bo‘lmasa 0 */
  students: number;
  /** Davomat foizi (kelmaganlardan boshqa hammasi); belgilangan dars bo‘lmasa yoki ruxsat bo‘lmasa `null` */
  attendanceRate: number | null;
}

export interface FunnelStageDto {
  status: LeadStatus;
  count: number;
  /** Barcha leadlarga nisbatan ulush (yo‘qotilganlar ham hisobga olinadi) */
  percent: number;
  /** Shu bosqichga o‘tishga o‘rtacha necha kun ketgan; `null` — ma'lumot yetarli emas */
  avgDaysToReach: number | null;
}

export interface ManagerStatsDto {
  id: string;
  firstName: string;
  lastName: string;
  roleName: string;
  leads: number;
  won: number;
  conversionRate: number;
  revenue: number;
}

export interface DashboardFollowUpDto {
  id: string;
  dueAt: string;
  title: string;
  notes: string | null;
  overdue: boolean;
  lead: { id: string; code: string; firstName: string; lastName: string | null; phone: string | null };
}

interface DashboardAccess {
  userId: string;
  canViewLeads: boolean;
  canViewAllLeads: boolean;
  canViewStudents: boolean;
  canViewPayments: boolean;
  canViewDebts: boolean;
  canViewFollowUps: boolean;
  canViewAttendance: boolean;
  canViewReports: boolean;
  /** Dars beradigan xodim (guruhlarni boshqaruvchi admin emas) */
  canTeach: boolean;
  canGradeHomework: boolean;
  canViewFinance: boolean;
  canViewSalary: boolean;
}

async function getDashboardAccess(actor: AuthUser): Promise<DashboardAccess> {
  const permissions = await permissionService.getRolePermissions(actor.roleId);
  return {
    userId: actor.id,
    canViewLeads: permissions.has(PERMISSIONS.LEAD_VIEW),
    canViewAllLeads: permissions.has(PERMISSIONS.LEAD_VIEW_ALL),
    canViewStudents: permissions.has(PERMISSIONS.STUDENT_VIEW),
    canViewPayments: permissions.has(PERMISSIONS.PAYMENT_VIEW),
    canViewDebts: permissions.has(PERMISSIONS.DEBT_VIEW),
    canViewFollowUps: permissions.has(PERMISSIONS.FOLLOWUP_VIEW),
    canViewAttendance: permissions.has(PERMISSIONS.ATTENDANCE_VIEW),
    canViewReports: permissions.has(PERMISSIONS.REPORT_VIEW),
    canTeach: isRosterLimited(permissions, PERMISSIONS.GROUP_MANAGE),
    canGradeHomework: permissions.has(PERMISSIONS.HOMEWORK_GRADE),
    canViewFinance: permissions.has(PERMISSIONS.FINANCE_VIEW),
    canViewSalary: permissions.has(PERMISSIONS.SALARY_VIEW),
  };
}

async function teachingBlock(actor: AuthUser, access: DashboardAccess, now: Date): Promise<DashboardTeachingBlock | null> {
  // Bugungi darslar va davomat — o'qituvchi panelidagi hisob bilan bir xil bo'lishi uchun o'sha servis
  const overview = await attendanceAnalyticsService.teacherOverview(actor);
  if (overview.groups.length === 0) return null;
  const groupIds = overview.groups.map((group) => group.id);
  const today = new Date(`${businessDateString(now)}T00:00:00.000Z`);

  const pendingGrading = access.canGradeHomework
    ? await prisma.homeworkSubmission.count({
        where: { status: { in: ['SUBMITTED', 'LATE'] }, score: null, homework: { groupId: { in: groupIds }, status: { not: 'DRAFT' } } },
      })
    : 0;
  const upcomingExams = await prisma.exam.count({
    where: { groupId: { in: groupIds }, status: 'PLANNED', date: { gte: today, lte: addDays(today, 7) } },
  });

  return {
    groups: overview.groups.length,
    students: overview.groups.reduce((sum, group) => sum + group.students, 0),
    todayLessons: overview.todayLessons,
    markedLessons: overview.markedLessons,
    todayAbsent: overview.todayAbsent.length,
    monthAttendanceRate: overview.monthRate,
    pendingGrading,
    upcomingExams,
  };
}

async function moneyBlock(access: DashboardAccess, now: Date, branch: BranchScope): Promise<DashboardMoneyBlock> {
  const rows = await prisma.transaction.groupBy({
    by: ['type'],
    where: { ...OPERATING_LEDGER_WHERE, ...inBranch(branch), occurredAt: { gte: startOfBusinessMonth(now) } },
    _sum: { amount: true },
  });
  const sumOf = (type: TransactionType) => rows.find((row) => row.type === type)?._sum.amount?.toNumber() ?? 0;
  const monthIncome = sumOf('INCOME');
  const monthExpense = sumOf('EXPENSE') + sumOf('REFUND');
  const balance = await prisma.financialAccount.aggregate({ where: { isActive: true, ...inBranch(branch) }, _sum: { balance: true } });

  let salaryDue: number | null = null;
  let salaryAwaitingApproval: number | null = null;
  if (access.canViewSalary) {
    // Maosh davri filialga o'qituvchi (User) yoki xodim (Employee) orqali bog'lanadi
    const salaryScope: Prisma.TeacherSalaryPeriodWhereInput = branch.branchId
      ? { OR: [{ teacherProfile: viaUser(branch) }, { employee: inBranch(branch) }] }
      : {};
    const due = await prisma.teacherSalaryPeriod.aggregate({
      where: { ...salaryScope, status: { in: ['CALCULATED', 'UNDER_REVIEW', 'APPROVED', 'PARTIALLY_PAID'] } },
      _sum: { remainingAmount: true },
    });
    salaryDue = due._sum.remainingAmount?.toNumber() ?? 0;
    salaryAwaitingApproval = await prisma.teacherSalaryPeriod.count({ where: { ...salaryScope, status: { in: ['CALCULATED', 'UNDER_REVIEW'] } } });
  }

  return {
    monthIncome,
    monthExpense,
    monthNetProfit: monthIncome - monthExpense,
    cashBalance: balance._sum.balance?.toNumber() ?? 0,
    salaryDue,
    salaryAwaitingApproval,
  };
}

function growthPercent(current: number, previous: number): number {
  if (previous <= 0) return current > 0 ? 100 : 0;
  return Math.round(((current - previous) / previous) * 100);
}

/** O'tgan oyning boshidan shu kungacha bo'lgan oraliq — taqqoslash adolatli bo'lishi uchun (to'liq oy emas) */
function previousMonthToDate(now: Date): { gte: Date; lt: Date } {
  const prevMonthStart = startOfBusinessMonth(now, 1);
  return { gte: prevMonthStart, lt: new Date(prevMonthStart.getTime() + (now.getTime() - startOfBusinessMonth(now).getTime())) };
}

async function leadsBlock(access: DashboardAccess, now: Date, branch: BranchScope): Promise<DashboardLeadsBlock> {
  const scope: Prisma.LeadWhereInput = access.canViewAllLeads
    ? {}
    : { OR: [{ assignedToId: access.userId }, { assignedToId: null }] };
  const base: Prisma.LeadWhereInput = { deletedAt: null, ...inBranch(branch), ...scope };
  const dayStart = startOfBusinessDay(now);
  const monthStart = startOfBusinessMonth(now);

  const todayNew = await prisma.lead.count({ where: { ...base, createdAt: { gte: dayStart } } });
  const monthNew = await prisma.lead.count({ where: { ...base, createdAt: { gte: monthStart } } });
  const prevMonthNew = await prisma.lead.count({ where: { ...base, createdAt: previousMonthToDate(now) } });
  const open = await prisma.lead.count({ where: { ...base, status: { in: [...OPEN_LEAD_STATUSES] } } });
  const monthWon = await prisma.lead.count({ where: { ...base, status: 'WON', convertedAt: { gte: monthStart } } });
  const monthLost = await prisma.lead.count({ where: { ...base, status: 'LOST', updatedAt: { gte: monthStart } } });

  const closed = monthWon + monthLost;
  return {
    todayNew,
    monthNew,
    monthNewGrowth: growthPercent(monthNew, prevMonthNew),
    open,
    monthWon,
    monthLost,
    conversionRate: closed === 0 ? 0 : Math.round((monthWon / closed) * 100),
  };
}

async function studentsBlock(now: Date, branch: BranchScope): Promise<DashboardStudentsBlock> {
  const monthStart = startOfBusinessMonth(now);
  const headcount = await activeHeadcountNow(branch);
  const frozen = await prisma.student.count({ where: { deletedAt: null, ...inBranch(branch), status: 'FROZEN' } });
  const monthNew = await prisma.student.count({ where: { deletedAt: null, ...inBranch(branch), createdAt: { gte: monthStart } } });
  const prevMonthNew = await prisma.student.count({ where: { deletedAt: null, ...inBranch(branch), createdAt: previousMonthToDate(now) } });
  return { active: headcount.students, activePeople: headcount.people, frozen, monthNew, monthNewGrowth: growthPercent(monthNew, prevMonthNew) };
}

async function financeBlock(now: Date, branch: BranchScope): Promise<DashboardFinanceBlock> {
  const dayStart = startOfBusinessDay(now);
  const monthStart = startOfBusinessMonth(now);
  const prevMonthStart = startOfBusinessMonth(now, 1);
  // O‘tgan oyning shu kunigacha — taqqoslash adolatli bo‘lishi uchun
  const prevMonthSamePoint = new Date(prevMonthStart.getTime() + (now.getTime() - monthStart.getTime()));

  const today = await prisma.payment.aggregate({
    where: { deletedAt: null, ...inBranch(branch), paidAt: { gte: dayStart } },
    _sum: { amount: true },
  });
  const month = await prisma.payment.aggregate({
    where: { deletedAt: null, ...inBranch(branch), paidAt: { gte: monthStart } },
    _sum: { amount: true },
  });
  const prevMonth = await prisma.payment.aggregate({
    where: { deletedAt: null, ...inBranch(branch), paidAt: { gte: prevMonthStart, lt: prevMonthSamePoint } },
    _sum: { amount: true },
  });

  // Sof tushum: qaytarilgan to'lovlar qaytarish sanasi bo'yicha ayriladi
  const monthRevenue = (month._sum.amount?.toNumber() ?? 0) - (await refundTotal({ gte: monthStart }, inBranch(branch)));
  const prevMonthRevenue =
    (prevMonth._sum.amount?.toNumber() ?? 0) - (await refundTotal({ gte: prevMonthStart, lt: prevMonthSamePoint }, inBranch(branch)));
  return {
    todayRevenue: (today._sum.amount?.toNumber() ?? 0) - (await refundTotal({ gte: dayStart }, inBranch(branch))),
    monthRevenue,
    prevMonthRevenue,
    monthGrowth: growthPercent(monthRevenue, prevMonthRevenue),
  };
}

async function debtsBlock(branch: BranchScope): Promise<DashboardDebtBlock> {
  const aggregate = await prisma.debt.aggregate({
    where: { student: { deletedAt: null, ...inBranch(branch) }, remainingAmount: { gt: 0 } },
    _sum: { remainingAmount: true },
    _count: { _all: true },
  });
  const due = await dueDebtTotals(businessDateString(new Date()), branch.branchId);
  return {
    totalRemaining: aggregate._sum.remainingAmount?.toNumber() ?? 0,
    debtors: aggregate._count._all,
    dueTotal: due.total,
    dueDebtors: due.debtors,
  };
}

async function tasksBlock(access: DashboardAccess, now: Date, branch: BranchScope): Promise<DashboardTasksBlock> {
  const dayStart = startOfBusinessDay(now);
  const mine: Prisma.FollowUpWhereInput = access.canViewAllLeads ? {} : { assignedToId: access.userId };
  const leadBranch = branch.branchId ? { lead: { branchId: branch.branchId } } : {};

  const todayFollowUps = await prisma.followUp.count({
    where: { ...mine, ...leadBranch, status: 'PENDING', dueAt: { gte: dayStart, lt: addDays(dayStart, 1) } },
  });
  const overdueFollowUps = await prisma.followUp.count({
    where: { ...mine, ...leadBranch, status: 'PENDING', dueAt: { lt: now } },
  });
  const todayCalls = await prisma.call.count({
    where: {
      status: 'COMPLETED',
      calledAt: { gte: dayStart },
      ...leadBranch,
      ...(access.canViewAllLeads ? {} : { managerId: access.userId }),
    },
  });

  return { todayFollowUps, overdueFollowUps, todayCalls };
}

/** Grafik uchun bucketlar ro‘yxati (eng eskisidan bugungacha) */
function buildBuckets(period: ChartPeriod, now: Date): Array<{ start: Date; end: Date; date: string; label: string }> {
  const buckets: Array<{ start: Date; end: Date; date: string; label: string }> = [];
  const monthLabels = ['Yan', 'Fev', 'Mar', 'Apr', 'May', 'Iyn', 'Iyl', 'Avg', 'Sen', 'Okt', 'Noy', 'Dek'];

  if (period === 'month') {
    for (let index = 5; index >= 0; index -= 1) {
      const start = startOfBusinessMonth(now, index);
      const end = index === 0 ? addDays(startOfBusinessDay(now), 1) : startOfBusinessMonth(now, index - 1);
      const shifted = new Date(start.getTime() + env.APP_UTC_OFFSET_MINUTES * 60_000);
      buckets.push({ start, end, date: businessDateString(start), label: monthLabels[shifted.getUTCMonth()] ?? '' });
    }
    return buckets;
  }

  const dayStart = startOfBusinessDay(now);
  if (period === 'week') {
    for (let index = 7; index >= 0; index -= 1) {
      const start = addDays(dayStart, -7 * index - 6);
      const end = index === 0 ? addDays(dayStart, 1) : addDays(dayStart, -7 * index + 1);
      buckets.push({ start, end, date: businessDateString(start), label: businessDateString(start).slice(5) });
    }
    return buckets;
  }

  for (let index = 13; index >= 0; index -= 1) {
    const start = addDays(dayStart, -index);
    const date = businessDateString(start);
    buckets.push({ start, end: addDays(start, 1), date, label: date.slice(5) });
  }
  return buckets;
}

/** Yozuvlarni vaqt bo‘laklariga taqsimlaydi (binar qidiruv bilan) */
function assignToBuckets<T>(
  buckets: Array<{ start: Date; end: Date }>,
  items: readonly T[],
  getDate: (item: T) => Date | null,
  apply: (index: number, item: T) => void,
): void {
  if (buckets.length === 0) return;
  for (const item of items) {
    const date = getDate(item);
    if (!date) continue;
    const time = date.getTime();
    let low = 0;
    let high = buckets.length - 1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      const bucket = buckets[mid]!;
      if (time < bucket.start.getTime()) high = mid - 1;
      else if (time >= bucket.end.getTime()) low = mid + 1;
      else {
        apply(mid, item);
        break;
      }
    }
  }
}

/**
 * Har bir bosqichga o'tishga o'rtacha necha kun ketganini hisoblaydi.
 *
 * Manba — `LeadActivity` dagi `STATUS_CHANGED` yozuvlari: leadning yaratilgan vaqtidan
 * shu bosqichga birinchi marta o'tgan vaqtigacha bo'lgan farq olinadi. Yozuv bo'lmasa
 * (eski leadlar) natija `null` bo'ladi — nol emas, chunki "ma'lumot yo'q" va "bir kunda"
 * bir xil narsa emas.
 */
async function averageStageDurations(scope: Prisma.LeadWhereInput | null): Promise<Map<LeadStatus, number>> {
  const activities = await prisma.leadActivity.findMany({
    where: { type: 'STATUS_CHANGED', lead: { deletedAt: null, ...(scope ? { AND: [scope] } : {}) } },
    select: { leadId: true, createdAt: true, metadata: true, lead: { select: { createdAt: true } } },
    orderBy: { createdAt: 'asc' },
  });

  const durations = new Map<LeadStatus, number[]>();
  const seen = new Set<string>();
  for (const activity of activities) {
    const metadata = activity.metadata as { to?: LeadStatus } | null;
    const to = metadata?.to;
    if (!to) continue;
    // Faqat birinchi marta o'tish hisobga olinadi (orqaga qaytish o'rtachani buzmasin)
    const key = `${activity.leadId}:${to}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const days = (activity.createdAt.getTime() - activity.lead.createdAt.getTime()) / 86_400_000;
    const list = durations.get(to) ?? [];
    list.push(Math.max(days, 0));
    durations.set(to, list);
  }

  return new Map(
    [...durations.entries()].map(([status, values]) => [
      status,
      Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 10) / 10,
    ]),
  );
}

export const dashboardService = {
  async summary(actor: AuthUser): Promise<DashboardSummaryDto> {
    const access = await getDashboardAccess(actor);
    const branch = await branchScopeOf(actor);
    const now = new Date();

    return {
      date: businessDateString(now),
      leads: access.canViewLeads ? await leadsBlock(access, now, branch) : null,
      students: access.canViewStudents ? await studentsBlock(now, branch) : null,
      finance: access.canViewPayments ? await financeBlock(now, branch) : null,
      debts: access.canViewDebts ? await debtsBlock(branch) : null,
      tasks: access.canViewFollowUps ? await tasksBlock(access, now, branch) : null,
      teaching: access.canTeach ? await teachingBlock(actor, access, now) : null,
      money: access.canViewFinance ? await moneyBlock(access, now, branch) : null,
    };
  },

  /**
   * Vaqt kesimidagi grafik: yangi leadlar, sotilganlar va tushum.
   * Bucketlar ketma-ket so‘raladi — lokal dev bazasi ko‘p parallel so‘rovni ko‘tarmaydi.
   */
  async charts(actor: AuthUser, query: ChartQuery): Promise<ChartPointDto[]> {
    const access = await getDashboardAccess(actor);
    const branch = await branchScopeOf(actor);
    const now = new Date();
    const buckets = buildBuckets(query.period, now);
    const rangeStart = buckets[0]?.start ?? startOfBusinessDay(now);
    const rangeEnd = buckets.at(-1)?.end ?? addDays(startOfBusinessDay(now), 1);
    const scope: Prisma.LeadWhereInput = access.canViewAllLeads
      ? {}
      : { OR: [{ assignedToId: access.userId }, { assignedToId: null }] };

    const points: ChartPointDto[] = buckets.map((bucket) => ({
      date: bucket.date,
      label: bucket.label,
      leads: 0,
      won: 0,
      revenue: 0,
      students: 0,
      attendanceRate: null,
    }));

    // Har bir ustun uchun alohida COUNT o‘rniga — davr bo‘yicha bitta so‘rov va JS’da guruhlash
    if (access.canViewLeads) {
      const created = await prisma.lead.findMany({
        where: { deletedAt: null, ...inBranch(branch), ...scope, createdAt: { gte: rangeStart, lt: rangeEnd } },
        select: { createdAt: true },
      });
      const won = await prisma.lead.findMany({
        where: { deletedAt: null, ...inBranch(branch), ...scope, status: 'WON', convertedAt: { gte: rangeStart, lt: rangeEnd } },
        select: { convertedAt: true },
      });
      assignToBuckets(buckets, created, (lead) => lead.createdAt, (index) => {
        points[index]!.leads += 1;
      });
      assignToBuckets(buckets, won, (lead) => lead.convertedAt, (index) => {
        points[index]!.won += 1;
      });
    }

    if (access.canViewPayments) {
      const payments = await prisma.payment.findMany({
        where: { deletedAt: null, ...inBranch(branch), paidAt: { gte: rangeStart, lt: rangeEnd } },
        select: { paidAt: true, amount: true },
      });
      assignToBuckets(buckets, payments, (payment) => payment.paidAt, (index, payment) => {
        points[index]!.revenue += payment.amount.toNumber();
      });
    }

    if (access.canViewStudents) {
      const students = await prisma.student.findMany({
        where: { deletedAt: null, ...inBranch(branch), createdAt: { gte: rangeStart, lt: rangeEnd } },
        select: { createdAt: true },
      });
      assignToBuckets(buckets, students, (student) => student.createdAt, (index) => {
        points[index]!.students += 1;
      });
    }

    // Davomat trendi butun markaz bo'yicha — faqat o'z guruhlari bilan cheklangan o'qituvchiga berilmaydi
    if (access.canViewAttendance && !access.canTeach) {
      // `date` — vaqtsiz sana (UTC yarim tun): oraliq ham kalendar sanalarida olinadi
      const firstDay = new Date(`${buckets[0]!.date}T00:00:00.000Z`);
      const lastDay = new Date(`${businessDateString(now)}T00:00:00.000Z`);
      const grouped = await prisma.attendance.groupBy({
        by: ['date', 'status'],
        where: { date: { gte: firstDay, lte: lastDay }, ...viaStudent(branch) },
        _count: { _all: true },
      });
      const totals = points.map(() => ({ attended: 0, total: 0 }));
      // Kalendar sanasi o'sha kunning ish kuni ichida yotadi (tush payti) — bo'lakni shu nuqta bo'yicha topamiz
      assignToBuckets(buckets, grouped, (row) => new Date(row.date.getTime() + 12 * 3_600_000 - env.APP_UTC_OFFSET_MINUTES * 60_000), (index, row) => {
        totals[index]!.total += row._count._all;
        // Sababli ham "qatnashgan" hisoblanadi — davomat statistikasidagi formula bilan bir xil
        if (row.status !== 'ABSENT') totals[index]!.attended += row._count._all;
      });
      totals.forEach((entry, index) => {
        if (entry.total > 0) points[index]!.attendanceRate = Math.round((entry.attended / entry.total) * 100);
      });
    }

    return points;
  },

  /** Sotuv voronkasi: har bir bosqichdagi leadlar soni (joriy holat bo‘yicha) */
  async funnel(actor: AuthUser): Promise<FunnelStageDto[]> {
    const leadAccess = await getLeadAccess(actor);
    const scope = leadScopeCondition(leadAccess);
    const grouped = await prisma.lead.groupBy({
      by: ['status'],
      where: { deletedAt: null, ...(scope ? { AND: [scope] } : {}) },
      _count: { _all: true },
    });

    const counts = new Map(grouped.map((row) => [row.status, row._count._all]));
    const total = LEAD_STATUS_ORDER.reduce((sum, status) => sum + (counts.get(status) ?? 0), 0);

    // Bosqichlararo o'rtacha o'tish vaqti: `LeadActivity` dagi status o'zgarishlari orasidagi farq
    const timings = await averageStageDurations(scope);

    return LEAD_STATUS_ORDER.filter((status) => status !== 'LOST').map((status) => {
      const count = counts.get(status) ?? 0;
      return {
        status,
        count,
        percent: total === 0 ? 0 : Math.round((count / total) * 100),
        /** Shu bosqichga o'tishga o'rtacha necha kun ketgan (`null` — ma'lumot yo'q) */
        avgDaysToReach: timings.get(status) ?? null,
      };
    });
  },

  /** Managerlar reytingi: biriktirilgan leadlar, sotuvlar va olib kelgan tushum */
  async managers(query: ManagerStatsQuery, scope: BranchScope = ALL_BRANCHES): Promise<ManagerStatsDto[]> {
    const now = new Date();
    const monthsAgo = query.period === 'year' ? 11 : query.period === 'quarter' ? 2 : 0;
    const periodStart = startOfBusinessMonth(now, monthsAgo);

    const users = await prisma.user.findMany({
      where: {
        status: 'ACTIVE',
        deletedAt: null,
        ...inBranch(scope),
        role: { permissions: { some: { permission: { key: PERMISSIONS.LEAD_VIEW } } } },
      },
      select: { id: true, firstName: true, lastName: true, role: { select: { name: true } } },
    });

    const ids = users.map((user) => user.id);
    const [leads, won, revenue] = await Promise.all([
      prisma.lead.groupBy({ by: ['assignedToId'], where: { deletedAt: null, ...inBranch(scope), assignedToId: { in: ids }, createdAt: { gte: periodStart } }, _count: { _all: true } }),
      prisma.lead.groupBy({
        by: ['assignedToId'],
        where: { deletedAt: null, ...inBranch(scope), assignedToId: { in: ids }, status: 'WON', convertedAt: { gte: periodStart } },
        _count: { _all: true },
      }),
      prisma.payment.groupBy({ by: ['managerId'], where: { deletedAt: null, ...inBranch(scope), managerId: { in: ids }, paidAt: { gte: periodStart } }, _sum: { amount: true } }),
    ]);

    const refunds = await refundsBy('managerId', { gte: periodStart }, { managerId: { in: ids }, ...inBranch(scope) });

    const stats: ManagerStatsDto[] = users.map((user) => {
      const leadCount = leads.find((row) => row.assignedToId === user.id)?._count._all ?? 0;
      const wonCount = won.find((row) => row.assignedToId === user.id)?._count._all ?? 0;
      return {
        id: user.id,
        firstName: user.firstName,
        lastName: user.lastName,
        roleName: user.role.name,
        leads: leadCount,
        won: wonCount,
        conversionRate: leadCount === 0 ? 0 : Math.round((wonCount / leadCount) * 100),
        revenue: (revenue.find((row) => row.managerId === user.id)?._sum.amount?.toNumber() ?? 0) - (refunds.get(user.id) ?? 0),
      };
    });

    return stats
      .filter((row) => row.leads > 0 || row.revenue > 0)
      .sort((a, b) => b.revenue - a.revenue || b.won - a.won)
      .slice(0, query.limit);
  },

  /** Bugungi va kechikkan follow-uplar (xodimning o‘z vazifalari) */
  async followUps(actor: AuthUser): Promise<DashboardFollowUpDto[]> {
    const access = await getDashboardAccess(actor);
    const branch = await branchScopeOf(actor);
    const now = new Date();
    const dayStart = startOfBusinessDay(now);

    const items = await prisma.followUp.findMany({
      where: {
        status: 'PENDING',
        dueAt: { lt: addDays(dayStart, 1) },
        ...(access.canViewAllLeads ? {} : { assignedToId: access.userId }),
        lead: { deletedAt: null, ...inBranch(branch) },
      },
      orderBy: { dueAt: 'asc' },
      take: 10,
      select: {
        id: true,
        dueAt: true,
        title: true,
        notes: true,
        lead: { select: { id: true, number: true, firstName: true, lastName: true, phone: true } },
      },
    });

    return items.map((item) => ({
      id: item.id,
      dueAt: item.dueAt.toISOString(),
      title: item.title,
      notes: item.notes,
      overdue: item.dueAt.getTime() < now.getTime(),
      lead: {
        id: item.lead.id,
        code: formatLeadNumber(item.lead.number),
        firstName: item.lead.firstName,
        lastName: item.lead.lastName,
        phone: item.lead.phone,
      },
    }));
  },
};
