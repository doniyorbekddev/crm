import { prisma } from '../config/database.js';
import { isAttended } from '../utils/attendance.js';
import { PERMISSIONS } from '../config/permissions.js';
import { formatSalaryPeriod } from '../config/salaryLabels.js';
import type { AlertSeverity, AlertType, Prisma } from '../generated/prisma/client.js';
import type { AuthUser } from '../types/auth.js';
import { AppError } from '../utils/AppError.js';
import { addDays, businessDateString, businessMonthRange, currentBusinessMonth, startOfBusinessDay, startOfBusinessMonth } from '../utils/dates.js';
import { toSkipTake } from '../utils/pagination.js';
import type { ClientInfo } from '../utils/requestContext.js';
import { ALERT_TYPES } from '../validators/alert.validator.js';
import type { AlertListQuery, AlertSettingsInput, ResolveAlertInput } from '../validators/alert.validator.js';
import { auditService } from './audit.service.js';
import { financeService } from './finance.service.js';
import { computeTargetProgress } from './target.service.js';
import { scheduleDueStats } from './paymentSchedule.service.js';
import { moneyUz } from '../utils/money.js';
import { getBranchAccess } from './branchAccess.js';
import { droppedBetween } from './history.service.js';

/**
 * Avtomatik ogohlantirishlar.
 *
 * Har bir qoida hozirgi holatdan "nomzod" alertlar ro‘yxatini tuzadi. `dedupeKey` bir
 * obyektga bitta alert bo‘lishini ta’minlaydi:
 * - nomzod yangi bo‘lsa — alert yaratiladi (kritik bo‘lsa xodimlarga bildirishnoma);
 * - ochiq alert bo‘lsa — matni yangilanadi; daraja oshsa qayta "o‘qilmagan" bo‘ladi;
 * - holat to‘g‘rilangan (yoki qoida o‘chirilgan) bo‘lsa — alert avtomatik yopiladi va kaliti
 *   arxivlanadi, shunda muammo keyinroq qaytsa yangi alert ochiladi;
 * - xodim qo‘lda yopgan alert muammo davom etayotgan paytda qayta ochilmaydi.
 *
 * Chegaralar `settings` jadvalida (`alerts.settings`) saqlanadi va rahbar tomonidan o‘zgartiriladi.
 */

export const ALERT_SETTINGS_KEY = 'alerts.settings';

/** Konversiya solishtirilishi uchun har davrda kamida shuncha yopilgan lead bo‘lsin */
const MIN_CLOSED_LEADS = 5;
const DAY_MS = 86_400_000;

export interface AlertSettings {
  rules: Record<AlertType, boolean>;
  debtSharePercent: number;
  debtGraceDays: number;
  dropoutAbsences: number;
  attendanceWarning: number;
  attendanceCritical: number;
  followUpWarning: number;
  followUpCritical: number;
  salaryGraceDays: number;
  capacityPercent: number;
  conversionDropPoints: number;
  dropoutIncreasePercent: number;
  dropoutIncreaseMin: number;
  expenseApprovalDays: number;
  /** Shartnoma/pasport muddati tugashidan necha kun oldin ogohlantirish */
  documentExpiryDays: number;
  /** To‘lov jadvaldagi muddatidan shuncha kun kechiksa ogohlantirish */
  paymentOverdueDays: number;
  digestEnabled: boolean;
  digestHour: number;
  /** Har tur uchun egasi (CRM 5.0, 5-bosqich): yangi signal shu xodimga biriktiriladi va faqat unga xabar boradi */
  owners: Partial<Record<AlertType, string>>;
}

export interface AlertSettingsDto extends AlertSettings {
  updatedAt: string | null;
}

type NumericSetting = Exclude<keyof AlertSettings, 'rules' | 'digestEnabled' | 'owners'>;

export const DEFAULT_ALERT_SETTINGS: AlertSettings = {
  rules: Object.fromEntries(ALERT_TYPES.map((type) => [type, true])) as Record<AlertType, boolean>,
  debtSharePercent: 50,
  debtGraceDays: 30,
  dropoutAbsences: 3,
  attendanceWarning: 70,
  attendanceCritical: 60,
  followUpWarning: 5,
  followUpCritical: 15,
  salaryGraceDays: 10,
  capacityPercent: 50,
  conversionDropPoints: 15,
  dropoutIncreasePercent: 50,
  dropoutIncreaseMin: 3,
  expenseApprovalDays: 3,
  documentExpiryDays: 30,
  paymentOverdueDays: 3,
  digestEnabled: true,
  digestHour: 8,
  owners: {},
};

/** Egasi biriktirilgan signalni hal qilish muddati (soat) — o'tsa rahbarga ko'tariladi */
export const ALERT_DUE_HOURS: Record<AlertSeverity, number> = { CRITICAL: 24, WARNING: 72, INFO: 168, SUCCESS: 168 };

export function alertDueAt(severity: AlertSeverity, from: Date): Date {
  return new Date(from.getTime() + ALERT_DUE_HOURS[severity] * 3_600_000);
}

const NUMERIC_SETTINGS = Object.keys(DEFAULT_ALERT_SETTINGS).filter(
  (key) => key !== 'rules' && key !== 'digestEnabled' && key !== 'owners',
) as NumericSetting[];

/** Holatga bog‘liq alertlar (holat to‘g‘rilansa avtomatik yopiladi) */
const CONDITION_TYPES: readonly AlertType[] = [
  'HIGH_DEBT',
  'LOW_ATTENDANCE',
  'HIGH_DROPOUT',
  'OVERDUE_FOLLOWUPS',
  'UNPAID_SALARY',
  'BUDGET_EXCEEDED',
  'LOW_GROUP_CAPACITY',
  'CONVERSION_DROP',
  'DROPOUT_INCREASE',
  'CASH_SHORTAGE',
  'PENDING_EXPENSE_APPROVAL',
  'DOCUMENT_EXPIRING',
  'PAYMENT_OVERDUE',
];

interface AlertCandidate {
  type: AlertType;
  severity: AlertSeverity;
  title: string;
  message: string;
  entityType: string;
  entityId: string | null;
  dedupeKey: string;
  metadata?: Prisma.InputJsonValue;
  /** Yangi alert haqida shaxsan xabar beriladigan xodim (masalan, rejasini bajargan manager) */
  notifyUserId?: string;
}

export type AlertPriority = 'HIGH' | 'MEDIUM' | 'LOW';

export interface AlertDto {
  id: string;
  type: AlertType;
  severity: AlertSeverity;
  /** Muhimlik: kritik — yuqori, ogohlantirish — o‘rta, ma’lumot va yutuq — past */
  priority: AlertPriority;
  title: string;
  message: string;
  entityType: string | null;
  entityId: string | null;
  /** Muammoni hal qilish uchun sahifa */
  link: string | null;
  metadata: Prisma.JsonValue | null;
  createdAt: string;
  readAt: string | null;
  readBy: { id: string; firstName: string; lastName: string } | null;
  resolvedAt: string | null;
  resolvedBy: { id: string; firstName: string; lastName: string } | null;
  /** Mas'ul xodim (biriktirilgan bo'lsa) */
  assignee: { id: string; firstName: string; lastName: string } | null;
  /** Shu vaqtgacha faol ro'yxatda ko'rinmaydi */
  snoozedUntil: string | null;
  /** Hal qilish muddati (egasi biriktirilganda) */
  dueAt: string | null;
  /** Ochiq va muddati o'tgan */
  overdue: boolean;
  /** Shu ogohlantirishdan yaratilgan ochiq vazifalar soni */
  openTasks: number;
}

export interface AlertSummaryDto {
  open: number;
  /** Ochiq va hali o‘qilmagan */
  unread: number;
  bySeverity: Record<AlertSeverity, number>;
  byType: Array<{ type: AlertType; count: number }>;
}

export interface EvaluateResultDto {
  created: number;
  updated: number;
  resolved: number;
  open: number;
}

const alertSelect = {
  id: true,
  type: true,
  severity: true,
  title: true,
  message: true,
  entityType: true,
  entityId: true,
  metadata: true,
  createdAt: true,
  readAt: true,
  readBy: { select: { id: true, firstName: true, lastName: true } },
  resolvedAt: true,
  resolvedBy: { select: { id: true, firstName: true, lastName: true } },
  assignee: { select: { id: true, firstName: true, lastName: true } },
  snoozedUntil: true,
  dueAt: true,
} satisfies Prisma.AlertSelect;

export type AlertRecord = Prisma.AlertGetPayload<{ select: typeof alertSelect }>;
export { alertSelect, alertDtoOf as toAlertDto, linkFor as alertLinkFor };

/** Kechiktirilmagan (yoki kechiktirish muddati o'tgan) ogohlantirishlar */
export function notSnoozed(now: Date = new Date()): Prisma.AlertWhereInput {
  return { OR: [{ snoozedUntil: null }, { snoozedUntil: { lte: now } }] };
}

const SEVERITY_RANK: Record<AlertSeverity, number> = { INFO: 0, SUCCESS: 0, WARNING: 1, CRITICAL: 2 };
const PRIORITY: Record<AlertSeverity, AlertPriority> = { CRITICAL: 'HIGH', WARNING: 'MEDIUM', INFO: 'LOW', SUCCESS: 'LOW' };

function linkFor(entityType: string | null, entityId: string | null): string | null {
  switch (entityType) {
    case 'student':
      return entityId ? `/students/${entityId}` : '/students';
    case 'students':
      return '/students';
    case 'debts':
      return '/debts';
    case 'retention':
      return '/retention';
    case 'groups':
      return '/groups';
    case 'group':
      return '/groups';
    case 'salaryPeriod':
      return '/salaries';
    case 'budget':
    case 'finance':
      return '/finance';
    case 'expenses':
      return '/expenses';
    case 'followUps':
      return '/follow-ups';
    case 'target':
      return '/targets';
    case 'analytics':
      return '/analytics';
    case 'teacher':
      return '/teachers';
    case 'employee':
      return '/employees';
    default:
      return null;
  }
}

/**
 * Ogohlantirishlardan yaratilgan ochiq vazifalar soni — faqat berilgan ID'lar uchun, `tasks(alertId)` indeksi orqali.
 * `select` ichidagi `_count` ishlatilmaydi: u har so'rovda butun `tasks` jadvalini guruhlab chiqardi (sabab —
 * `task.service.ts` dagi `commentCounts` izohida).
 */
async function openTaskCounts(alertIds: string[]): Promise<Map<string, number>> {
  if (alertIds.length === 0) return new Map();
  const rows = await prisma.task.groupBy({ by: ['alertId'], where: { alertId: { in: alertIds }, status: { in: ['OPEN', 'IN_PROGRESS', 'REVIEW'] } }, _count: { _all: true } });
  return new Map(rows.filter((row) => row.alertId !== null).map((row) => [row.alertId!, row._count._all]));
}

/** Bitta ogohlantirish uchun DTO (ochiq vazifalar soni bilan) */
async function alertDtoOf(alert: AlertRecord): Promise<AlertDto> {
  return toDto(alert, (await openTaskCounts([alert.id])).get(alert.id) ?? 0);
}

function toDto(alert: AlertRecord, openTasks: number): AlertDto {
  return {
    id: alert.id,
    type: alert.type,
    severity: alert.severity,
    priority: PRIORITY[alert.severity],
    title: alert.title,
    message: alert.message,
    entityType: alert.entityType,
    entityId: alert.entityId,
    link: linkFor(alert.entityType, alert.entityId),
    metadata: alert.metadata,
    createdAt: alert.createdAt.toISOString(),
    readAt: alert.readAt?.toISOString() ?? null,
    readBy: alert.readBy,
    resolvedAt: alert.resolvedAt?.toISOString() ?? null,
    resolvedBy: alert.resolvedBy,
    assignee: alert.assignee,
    snoozedUntil: alert.snoozedUntil?.toISOString() ?? null,
    dueAt: alert.dueAt?.toISOString() ?? null,
    overdue: alert.resolvedAt === null && alert.dueAt !== null && alert.dueAt.getTime() < Date.now(),
    openTasks,
  };
}

/** JSONB kalitlar tartibini o'zgartiradi — solishtirish uchun kalitlar saralanadi */
function stableJson(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (typeof value === 'object') {
    return `{${Object.keys(value as Record<string, unknown>)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson((value as Record<string, unknown>)[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

function money(value: number): string {
  return `${moneyUz(value)}`;
}

// ---------------------------------------------------------------------
// Sozlamalar
// ---------------------------------------------------------------------

/** Saqlangan qiymatlar standart qiymatlar ustiga qo‘yiladi; noto‘g‘ri turdagi qiymat e’tiborga olinmaydi */
function mergeSettings(stored: unknown): AlertSettings {
  const value = stored && typeof stored === 'object' && !Array.isArray(stored) ? (stored as Record<string, unknown>) : {};
  const merged: AlertSettings = { ...DEFAULT_ALERT_SETTINGS, rules: { ...DEFAULT_ALERT_SETTINGS.rules } };
  for (const key of NUMERIC_SETTINGS) {
    if (typeof value[key] === 'number' && Number.isFinite(value[key])) merged[key] = value[key] as number;
  }
  if (typeof value.digestEnabled === 'boolean') merged.digestEnabled = value.digestEnabled;
  const owners = value.owners && typeof value.owners === 'object' ? (value.owners as Record<string, unknown>) : {};
  merged.owners = {};
  for (const type of ALERT_TYPES) {
    if (typeof owners[type] === 'string' && owners[type]) merged.owners[type] = owners[type] as string;
  }
  const rules = value.rules && typeof value.rules === 'object' ? (value.rules as Record<string, unknown>) : {};
  for (const type of ALERT_TYPES) {
    if (typeof rules[type] === 'boolean') merged.rules[type] = rules[type] as boolean;
  }
  return merged;
}

export async function getAlertSettings(): Promise<AlertSettings> {
  const setting = await prisma.setting.findUnique({ where: { key: ALERT_SETTINGS_KEY }, select: { value: true } });
  return mergeSettings(setting?.value);
}

// ---------------------------------------------------------------------
// Qoidalar
// ---------------------------------------------------------------------

type Rule = (now: Date, settings: AlertSettings) => Promise<AlertCandidate[]>;

/** Joriy oy bugungacha va o‘tgan oyning xuddi shu nuqtasigacha */
function monthToDateWindows(now: Date) {
  const start = startOfBusinessMonth(now);
  const end = addDays(startOfBusinessDay(now), 1);
  const previousStart = startOfBusinessMonth(now, 1);
  const previousEnd = new Date(Math.min(previousStart.getTime() + (end.getTime() - start.getTime()), start.getTime()));
  return { current: { gte: start, lt: end }, previous: { gte: previousStart, lt: previousEnd } };
}

const highDebtRule: Rule = async (now, settings) => {
  const share = settings.debtSharePercent / 100;
  const debts = await prisma.debt.findMany({
    where: {
      remainingAmount: { gt: 0 },
      student: { deletedAt: null, status: { in: ['ACTIVE', 'FROZEN'] }, startDate: { lte: addDays(now, -settings.debtGraceDays) } },
    },
    select: {
      totalAmount: true,
      remainingAmount: true,
      paidAmount: true,
      student: { select: { id: true, number: true, firstName: true, lastName: true } },
    },
  });

  // Qarz — to'lov kuni o'tgan, to'lanmagan oylar; ulush — o'tgan oylar summasiga nisbatan (kelgusi oylar qarz emas)
  const dueStats = await scheduleDueStats(now, debts.map((debt) => debt.student.id));
  const debtors = debts.flatMap((debt) => {
    const stats = dueStats.get(debt.student.id);
    const total = stats ? stats.chargedAmount : debt.totalAmount.toNumber();
    const remaining = stats ? stats.overdueAmount : debt.remainingAmount.toNumber();
    if (total <= 0 || remaining <= 0 || remaining / total < share) return [];
    return [{ name: `${debt.student.firstName} ${debt.student.lastName}`, remaining, nothingPaid: debt.paidAmount.toNumber() <= 0 }];
  });
  if (debtors.length === 0) return [];

  // CRM 5.0, 5-bosqich: o'quvchi boshiga alohida signal o'rniga bitta yig'ma — ish ro'yxati Qarzdorlik → Kassa ishida
  const total = debtors.reduce((sum, debtor) => sum + debtor.remaining, 0);
  const unpaid = debtors.filter((debtor) => debtor.nothingPaid).length;
  const top = [...debtors].sort((a, b) => b.remaining - a.remaining || a.name.localeCompare(b.name)).slice(0, TOP_NAMES);
  return [
    {
      type: 'HIGH_DEBT' as const,
      severity: unpaid > 0 ? ('CRITICAL' as const) : ('WARNING' as const),
      title: `Katta qarz: ${debtors.length} ta o‘quvchi`,
      message: `To‘lov kuni o‘tgan oylarning ${settings.debtSharePercent}% dan ko‘pi to‘lanmagan — jami ${money(total)}${unpaid > 0 ? `, ${unpaid} tasi hali bitta ham to‘lov qilmagan` : ''}. Eng kattalari: ${top.map((debtor) => `${debtor.name} (${money(debtor.remaining)})`).join(', ')}. Qarzdorlik → Kassa ishi bo‘limida qo‘ng‘iroq qiling.`,
      entityType: 'debts',
      entityId: null,
      dedupeKey: 'high-debt',
      metadata: { students: debtors.length, total, nothingPaid: unpaid },
    },
  ];
};

/** Yig'ma signal matnida nomi keltiriladigan yozuvlar */
const TOP_NAMES = 3;

function namesPreview(names: string[]): string {
  const shown = names.slice(0, TOP_NAMES).join(', ');
  return names.length > TOP_NAMES ? `${shown} va yana ${names.length - TOP_NAMES} ta` : shown;
}

const dropoutRule: Rule = async (now, settings) => {
  // Har bir faol o'quvchining oxirgi N ta belgisi — hammasi ABSENT bo'lsa xavf.
  // LATERAL: har o'quvchi uchun `(studentId, date)` indeksidan faqat oxirgi N qator o'qiladi. Avval 60 kunlik
  // barcha belgilar (10 000 o'quvchida ~120 000 qator) o'quvchi bo'yicha saralanib, keyin N tasi olinardi.
  const since = addDays(now, -60);
  const absences = settings.dropoutAbsences;
  const risky = await prisma.$queryRaw<Array<{ studentId: string }>>`
    SELECT s."id" AS "studentId"
    FROM "students" s
    CROSS JOIN LATERAL (
      SELECT a."status"
      FROM "attendances" a
      WHERE a."studentId" = s."id" AND a."date" >= ${since}
      ORDER BY a."date" DESC
      LIMIT ${absences}
    ) latest
    WHERE s."deletedAt" IS NULL AND s."status" = 'ACTIVE'
    GROUP BY s."id"
    HAVING COUNT(*) = ${absences} AND BOOL_AND(latest."status" = 'ABSENT')
  `;
  if (risky.length === 0) return [];

  const students = await prisma.student.findMany({
    where: { id: { in: risky.map((row) => row.studentId) } },
    select: { id: true, firstName: true, lastName: true, group: { select: { name: true } } },
    orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
  });

  // Bitta yig'ma signal — har o'quvchi bo'yicha chora "Xavfdagi o'quvchilar" sahifasida
  return [
    {
      type: 'HIGH_DROPOUT' as const,
      severity: 'CRITICAL' as const,
      title: `Chiqib ketish xavfi: ${students.length} ta o‘quvchi`,
      message: `Oxirgi ${absences} ta darsga sababsiz kelmadi: ${namesPreview(students.map((student) => `${student.firstName} ${student.lastName}${student.group ? ` (${student.group.name})` : ''}`))}. Xavfdagi o‘quvchilar sahifasida qo‘ng‘iroq qilib, chora yozing.`,
      entityType: 'retention',
      entityId: null,
      dedupeKey: 'dropout',
      metadata: { students: students.length },
    },
  ];
};

const ATTENDANCE_WINDOW_DAYS = 14;
const ATTENDANCE_MIN_MARKS = 5;

const lowAttendanceRule: Rule = async (now, settings) => {
  const grouped = await prisma.attendance.groupBy({
    by: ['groupId', 'status'],
    where: { date: { gte: addDays(now, -ATTENDANCE_WINDOW_DAYS) }, group: { status: 'ACTIVE' } },
    _count: { _all: true },
  });

  const stats = new Map<string, { total: number; attended: number }>();
  for (const row of grouped) {
    const current = stats.get(row.groupId) ?? { total: 0, attended: 0 };
    current.total += row._count._all;
    if (isAttended(row.status)) current.attended += row._count._all;
    stats.set(row.groupId, current);
  }

  const lowIds = [...stats.entries()]
    .filter(([, value]) => value.total >= ATTENDANCE_MIN_MARKS && (value.attended / value.total) * 100 < settings.attendanceWarning)
    .map(([groupId]) => groupId);
  if (lowIds.length === 0) return [];

  const groups = await prisma.group.findMany({ where: { id: { in: lowIds } }, select: { id: true, name: true } });
  return groups.map((group) => {
    const value = stats.get(group.id)!;
    const rate = Math.round((value.attended / value.total) * 100);
    return {
      type: 'LOW_ATTENDANCE' as const,
      severity: rate < settings.attendanceCritical ? ('CRITICAL' as const) : ('WARNING' as const),
      title: `Past davomat: ${group.name}`,
      message: `Oxirgi ${ATTENDANCE_WINDOW_DAYS} kunda davomat ${rate}% (${value.total} ta belgi), me’yor — ${settings.attendanceWarning}%.`,
      entityType: 'group',
      entityId: group.id,
      dedupeKey: `low-attendance:${group.id}`,
      metadata: { rate, marks: value.total },
    };
  });
};

const overdueFollowUpsRule: Rule = async (now, settings) => {
  const grouped = await prisma.followUp.groupBy({
    by: ['assignedToId'],
    where: { status: 'PENDING', dueAt: { lt: now }, assignedToId: { not: null } },
    _count: { _all: true },
  });
  const heavy = grouped.filter((row) => row.assignedToId && row._count._all >= settings.followUpWarning);
  if (heavy.length === 0) return [];

  const users = await prisma.user.findMany({
    where: { id: { in: heavy.map((row) => row.assignedToId!) }, deletedAt: null },
    select: { id: true, firstName: true, lastName: true },
  });
  return users.map((user) => {
    const count = heavy.find((row) => row.assignedToId === user.id)?._count._all ?? 0;
    return {
      type: 'OVERDUE_FOLLOWUPS' as const,
      severity: count >= settings.followUpCritical ? ('CRITICAL' as const) : ('WARNING' as const),
      title: `Kechikkan follow-up: ${user.firstName} ${user.lastName}`,
      message: `${count} ta follow-up muddati o‘tgan va bajarilmagan.`,
      entityType: 'followUps',
      entityId: user.id,
      dedupeKey: `overdue-followups:${user.id}`,
      metadata: { count },
    };
  });
};

const unpaidSalaryRule: Rule = async (now, settings) => {
  const periods = await prisma.teacherSalaryPeriod.findMany({
    where: { status: { in: ['APPROVED', 'PARTIALLY_PAID'] }, remainingAmount: { gt: 0 } },
    select: {
      id: true,
      year: true,
      month: true,
      remainingAmount: true,
      teacherProfile: { select: { user: { select: { firstName: true, lastName: true } } } },
      employee: { select: { firstName: true, lastName: true } },
    },
  });

  return periods.flatMap((period) => {
    const due = addDays(businessMonthRange(period.year, period.month).end, settings.salaryGraceDays);
    if (now < due) return [];
    const overdueDays = Math.floor((now.getTime() - due.getTime()) / DAY_MS);
    const person = period.teacherProfile?.user ?? period.employee;
    const name = person ? `${person.firstName} ${person.lastName}` : 'Noma’lum';
    return [
      {
        type: 'UNPAID_SALARY' as const,
        severity: overdueDays >= 20 ? ('CRITICAL' as const) : ('WARNING' as const),
        title: `To‘lanmagan maosh: ${name}`,
        message: `${formatSalaryPeriod(period.year, period.month)} maoshidan ${money(period.remainingAmount.toNumber())} to‘lanmagan.`,
        entityType: 'salaryPeriod',
        entityId: period.id,
        dedupeKey: `unpaid-salary:${period.id}`,
        metadata: { remaining: period.remainingAmount.toNumber() },
      },
    ];
  });
};

const budgetRule: Rule = async (now) => {
  const { year, month } = currentBusinessMonth(now);
  const lines = await prisma.budgetLine.findMany({
    where: { budget: { year, month }, plannedAmount: { gt: 0 } },
    select: { categoryId: true, plannedAmount: true, category: { select: { name: true } } },
  });
  if (lines.length === 0) return [];

  const { start, end } = businessMonthRange(year, month);
  const actuals = await prisma.expense.groupBy({
    by: ['categoryId'],
    where: { spentAt: { gte: start, lt: end }, transaction: { status: 'COMPLETED' }, categoryId: { in: lines.map((line) => line.categoryId) } },
    _sum: { amount: true },
  });

  return lines.flatMap((line) => {
    const planned = line.plannedAmount.toNumber();
    const actual = actuals.find((row) => row.categoryId === line.categoryId)?._sum.amount?.toNumber() ?? 0;
    if (actual <= planned) return [];
    const usage = Math.round((actual / planned) * 100);
    return [
      {
        type: 'BUDGET_EXCEEDED' as const,
        severity: usage >= 120 ? ('CRITICAL' as const) : ('WARNING' as const),
        title: `Budjetdan oshdi: ${line.category.name}`,
        message: `${formatSalaryPeriod(year, month)}: reja ${money(planned)}, sarflangan ${money(actual)} (${usage}%).`,
        entityType: 'budget',
        entityId: line.categoryId,
        dedupeKey: `budget-exceeded:${year}-${month}:${line.categoryId}`,
        metadata: { planned, actual, usage },
      },
    ];
  });
};

const CAPACITY_GRACE_DAYS = 14;

const lowCapacityRule: Rule = async (now, settings) => {
  const groups = await prisma.group.findMany({
    where: { status: 'ACTIVE', startDate: { lte: addDays(now, -CAPACITY_GRACE_DAYS) } },
    select: {
      id: true,
      name: true,
      capacity: true,
      _count: { select: { students: { where: { deletedAt: null, status: 'ACTIVE' } } } },
    },
  });

  const low = groups
    .filter((group) => group.capacity > 0 && (group._count.students / group.capacity) * 100 < settings.capacityPercent)
    .sort((a, b) => a._count.students / a.capacity - b._count.students / b.capacity || a.name.localeCompare(b.name));
  if (low.length === 0) return [];
  // Bitta yig'ma signal — guruhlar ro'yxati va birlashtirish tavsiyasi Guruhlar sahifasida
  return [
    {
      type: 'LOW_GROUP_CAPACITY' as const,
      severity: 'INFO' as const,
      title: `To‘lmagan guruhlar: ${low.length} ta`,
      message: `O‘rinlarning ${settings.capacityPercent}% dan kami band: ${namesPreview(low.map((group) => `${group.name} (${group._count.students}/${group.capacity})`))}. Sotuv bo‘limi shu guruhlarga yo‘naltirsin yoki Guruhlar → “Kichik guruhlar” orqali birlashtiring.`,
      entityType: 'groups',
      entityId: null,
      dedupeKey: 'low-capacity',
      metadata: { groups: low.length },
    },
  ];
};

const TARGET_TITLES = { LEADS: 'leadlar', SALES: 'sotuvlar', REVENUE: 'tushum' } as const;

const targetAchievedRule: Rule = async (now) => {
  const { year, month } = currentBusinessMonth(now);
  const rows = await computeTargetProgress(year, month);

  return rows.flatMap((row) =>
    (['LEADS', 'SALES', 'REVENUE'] as const).flatMap((type) => {
      const cell = row.targets[type];
      if (!cell.id || cell.target <= 0 || cell.progress < 100) return [];
      return [
        {
          type: 'SALES_TARGET_ACHIEVED' as const,
          severity: 'SUCCESS' as const,
          title: `Reja bajarildi: ${row.firstName} ${row.lastName}`,
          message: `${formatSalaryPeriod(year, month)} ${TARGET_TITLES[type]} rejasi ${cell.progress}% bajarildi.`,
          entityType: 'target',
          entityId: cell.id,
          dedupeKey: `target-achieved:${cell.id}`,
          metadata: { type, target: cell.target, actual: cell.actual },
          notifyUserId: row.userId,
        },
      ];
    }),
  );
};

/** Joriy oyda sotuv konversiyasi o‘tgan oyning shu davriga nisbatan tushib ketdi */
const conversionDropRule: Rule = async (now, settings) => {
  const { current, previous } = monthToDateWindows(now);
  const won = (range: { gte: Date; lt: Date }) => prisma.lead.count({ where: { deletedAt: null, status: 'WON', convertedAt: range } });
  const lost = (range: { gte: Date; lt: Date }) => prisma.lead.count({ where: { deletedAt: null, status: 'LOST', updatedAt: range } });
  const wonNow = await won(current);
  const lostNow = await lost(current);
  const wonBefore = await won(previous);
  const lostBefore = await lost(previous);
  const closedNow = wonNow + lostNow;
  const closedBefore = wonBefore + lostBefore;
  if (closedNow < MIN_CLOSED_LEADS || closedBefore < MIN_CLOSED_LEADS) return [];

  const rateNow = Math.round((wonNow / closedNow) * 100);
  const rateBefore = Math.round((wonBefore / closedBefore) * 100);
  const drop = rateBefore - rateNow;
  if (drop < settings.conversionDropPoints) return [];

  const { year, month } = currentBusinessMonth(now);
  return [
    {
      type: 'CONVERSION_DROP',
      severity: drop >= settings.conversionDropPoints * 2 ? 'CRITICAL' : 'WARNING',
      title: 'Sotuv konversiyasi tushdi',
      message: `Joriy oyda konversiya ${rateNow}% (${wonNow} / ${closedNow}), o‘tgan oyning shu davrida ${rateBefore}% edi — ${drop} punkt past.`,
      entityType: 'analytics',
      entityId: null,
      dedupeKey: `conversion-drop:${year}-${month}`,
      metadata: { rateNow, rateBefore, drop },
    },
  ];
};

/** Joriy oyda ketgan o‘quvchilar o‘tgan oyning shu davriga nisbatan ko‘paydi */
const dropoutIncreaseRule: Rule = async (now, settings) => {
  const { current, previous } = monthToDateWindows(now);
  // Ketish hodisasi bo'yicha (tarixiy ma'lumot D4): keyin qaytgan o'quvchi ham o'sha oyda ketgan hisoblanadi
  const dropped = (range: { gte: Date; lt: Date }) => droppedBetween(range.gte, range.lt, { branchId: null });
  const droppedNow = await dropped(current);
  const droppedBefore = await dropped(previous);
  if (droppedNow < settings.dropoutIncreaseMin || droppedNow <= droppedBefore) return [];

  const increase = droppedBefore === 0 ? null : Math.round(((droppedNow - droppedBefore) / droppedBefore) * 100);
  if (increase !== null && increase < settings.dropoutIncreasePercent) return [];

  const { year, month } = currentBusinessMonth(now);
  const critical = droppedNow >= settings.dropoutIncreaseMin * 2 && (increase === null || increase >= settings.dropoutIncreasePercent * 2);
  return [
    {
      type: 'DROPOUT_INCREASE',
      severity: critical ? 'CRITICAL' : 'WARNING',
      title: 'Ketgan o‘quvchilar ko‘paydi',
      message: `Joriy oyda ${droppedNow} ta o‘quvchi ketdi, o‘tgan oyning shu davrida ${droppedBefore} ta${increase === null ? '' : ` (+${increase}%)`}.`,
      entityType: 'students',
      entityId: null,
      dedupeKey: `dropout-increase:${year}-${month}`,
      metadata: { droppedNow, droppedBefore, increase },
    },
  ];
};

/** 30 kunlik prognozda majburiyatlarga mablag‘ yetmaydi */
const cashShortageRule: Rule = async () => {
  const accounts = await prisma.financialAccount.count({ where: { isActive: true } });
  if (accounts === 0) return [];
  const { forecast } = await financeService.cashFlowStatement({});
  if (forecast.projectedBalance >= 0) return [];

  const obligations = forecast.upcomingExpenses + forecast.unpaidSalaries;
  return [
    {
      type: 'CASH_SHORTAGE',
      severity: 'CRITICAL',
      title: 'Kassada mablag‘ yetishmasligi kutilmoqda',
      message: `Keyingi ${forecast.days} kunda to‘lanishi kerak: ${money(obligations)}, kassalarda ${money(forecast.currentBalance)} — ${money(-forecast.projectedBalance)} yetishmaydi.`,
      entityType: 'finance',
      entityId: null,
      dedupeKey: 'cash-shortage',
      metadata: { currentBalance: forecast.currentBalance, obligations, shortage: -forecast.projectedBalance },
    },
  ];
};

/** Tasdiq kutayotgan xarajatlar uzoq kutib qoldi */
const pendingApprovalRule: Rule = async (now, settings) => {
  const pending = await prisma.expense.findMany({
    where: { status: 'PENDING', createdAt: { lt: addDays(now, -settings.expenseApprovalDays) } },
    select: { amount: true, createdAt: true },
  });
  if (pending.length === 0) return [];

  const total = pending.reduce((sum, expense) => sum + expense.amount.toNumber(), 0);
  const oldest = Math.min(...pending.map((expense) => expense.createdAt.getTime()));
  const oldestDays = Math.floor((now.getTime() - oldest) / DAY_MS);
  return [
    {
      type: 'PENDING_EXPENSE_APPROVAL',
      severity: oldestDays >= settings.expenseApprovalDays * 3 ? 'CRITICAL' : 'WARNING',
      title: 'Tasdiq kutayotgan xarajatlar',
      message: `${pending.length} ta xarajat (${money(total)}) ${settings.expenseApprovalDays} kundan ortiq tasdiq kutmoqda, eng eskisi — ${oldestDays} kun.`,
      entityType: 'expenses',
      entityId: null,
      dedupeKey: 'pending-expense-approval',
      metadata: { count: pending.length, total, oldestDays },
    },
  ];
};

const DOCUMENT_CATEGORY_TITLES = { CONTRACT: 'Shartnoma', PASSPORT: 'Pasport', CERTIFICATE: 'Sertifikat', RECEIPT: 'Chek', OTHER: 'Hujjat' } as const;

/** O‘qituvchi yoki xodim hujjati (shartnoma, pasport) muddati tugayapti yoki o‘tib ketgan */
const documentExpiringRule: Rule = async (now, settings) => {
  const today = new Date(`${businessDateString(now)}T00:00:00.000Z`);
  const documents = await prisma.document.findMany({
    where: {
      deletedAt: null,
      expiresAt: { not: null, lte: addDays(today, settings.documentExpiryDays) },
      OR: [
        { teacherProfile: { employmentStatus: { not: 'RESIGNED' } } },
        { employee: { status: { not: 'RESIGNED' } } },
      ],
    },
    select: {
      id: true,
      category: true,
      title: true,
      originalName: true,
      expiresAt: true,
      teacherProfile: { select: { id: true, user: { select: { firstName: true, lastName: true } } } },
      employee: { select: { id: true, firstName: true, lastName: true } },
    },
  });

  return documents.flatMap((document) => {
    const person = document.teacherProfile?.user ?? document.employee;
    const ownerId = document.teacherProfile?.id ?? document.employee?.id;
    if (!person || !ownerId || !document.expiresAt) return [];
    const daysLeft = Math.round((document.expiresAt.getTime() - today.getTime()) / DAY_MS);
    const date = document.expiresAt.toISOString().slice(0, 10);
    const when = daysLeft < 0 ? `${-daysLeft} kun oldin tugagan` : daysLeft === 0 ? 'bugun tugaydi' : `${daysLeft} kundan keyin tugaydi`;
    const kind = DOCUMENT_CATEGORY_TITLES[document.category];
    return [
      {
        type: 'DOCUMENT_EXPIRING' as const,
        severity: daysLeft < 0 ? ('CRITICAL' as const) : ('WARNING' as const),
        title: `${kind} muddati ${daysLeft < 0 ? 'o‘tgan' : 'tugamoqda'}: ${person.firstName} ${person.lastName}`,
        message: `${document.title ?? document.originalName} — ${when} (${date.slice(8, 10)}.${date.slice(5, 7)}.${date.slice(0, 4)}).`,
        entityType: document.teacherProfile ? 'teacher' : 'employee',
        entityId: ownerId,
        dedupeKey: `document-expiring:${document.id}`,
        metadata: { document: document.id, daysLeft, expiresAt: date },
      },
    ];
  });
};

/** To‘lov jadvali bo‘yicha kechikkan o‘quvchilar — bitta umumiy alert (har o‘quvchiga alohida emas) */
const paymentOverdueRule: Rule = async (now, settings) => {
  const late = [...(await scheduleDueStats(now))].filter(([, item]) => item.overdueDays >= settings.paymentOverdueDays);
  if (late.length === 0) return [];
  const active = await prisma.student.findMany({
    where: { id: { in: late.map(([studentId]) => studentId) }, status: { in: ['ACTIVE', 'FROZEN'] } },
    select: { id: true },
  });
  const activeIds = new Set(active.map((student) => student.id));
  const rows = late.filter(([studentId]) => activeIds.has(studentId)).map(([, item]) => item);
  if (rows.length === 0) return [];

  const amount = rows.reduce((sum, item) => sum + item.overdueAmount, 0);
  const maxDays = rows.reduce((max, item) => Math.max(max, item.overdueDays), 0);
  return [
    {
      type: 'PAYMENT_OVERDUE' as const,
      severity: maxDays >= 30 ? ('CRITICAL' as const) : ('WARNING' as const),
      title: `Muddati o‘tgan to‘lovlar: ${rows.length} ta o‘quvchi`,
      message: `Jami ${money(amount)} to‘lov jadvaldagi muddatidan ${settings.paymentOverdueDays} kun va undan ko‘p kechikkan; eng uzoq kechikish — ${maxDays} kun.`,
      entityType: 'debt',
      entityId: null,
      dedupeKey: 'payment-overdue',
      metadata: { students: rows.length, amount, maxDays },
    },
  ];
};

const RULES: ReadonlyArray<[AlertType, Rule]> = [
  ['HIGH_DEBT', highDebtRule],
  ['HIGH_DROPOUT', dropoutRule],
  ['LOW_ATTENDANCE', lowAttendanceRule],
  ['OVERDUE_FOLLOWUPS', overdueFollowUpsRule],
  ['UNPAID_SALARY', unpaidSalaryRule],
  ['BUDGET_EXCEEDED', budgetRule],
  ['LOW_GROUP_CAPACITY', lowCapacityRule],
  ['SALES_TARGET_ACHIEVED', targetAchievedRule],
  ['CONVERSION_DROP', conversionDropRule],
  ['DROPOUT_INCREASE', dropoutIncreaseRule],
  ['CASH_SHORTAGE', cashShortageRule],
  ['PENDING_EXPENSE_APPROVAL', pendingApprovalRule],
  ['DOCUMENT_EXPIRING', documentExpiringRule],
  ['PAYMENT_OVERDUE', paymentOverdueRule],
];

/** Kritik alert — alert.view ruxsati bor xodimlarga; reja bajarilgani — managerning o‘ziga */
/** Sozlamadagi egalardan faqat faol xodimlar (ishdan ketgan yoki bloklangan egaga signal biriktirilmaydi) */
async function activeOwners(owners: AlertSettings['owners']): Promise<Map<AlertType, string>> {
  const ids = [...new Set(Object.values(owners).filter((id): id is string => Boolean(id)))];
  if (ids.length === 0) return new Map();
  const active = new Set(
    (await prisma.user.findMany({ where: { id: { in: ids }, status: 'ACTIVE', deletedAt: null }, select: { id: true } })).map((user) => user.id),
  );
  return new Map(
    (Object.entries(owners) as Array<[AlertType, string | undefined]>).filter((entry): entry is [AlertType, string] => Boolean(entry[1] && active.has(entry[1]))),
  );
}

async function notifyAlert(alertId: string, candidate: AlertCandidate, ownerId: string | null = null): Promise<void> {
  const recipients: string[] = [];
  // Egasi bor signal — faqat egasiga (5-bosqich); egasi yo'q kritik signal — avvalgidek barcha ko'ruvchilarga
  if (ownerId) {
    recipients.push(ownerId);
  } else if (candidate.severity === 'CRITICAL') {
    const users = await prisma.user.findMany({
      where: {
        status: 'ACTIVE',
        deletedAt: null,
        role: { permissions: { some: { permission: { key: PERMISSIONS.ALERT_VIEW } } } },
      },
      select: { id: true },
    });
    recipients.push(...users.map((user) => user.id));
  }
  if (candidate.notifyUserId) recipients.push(candidate.notifyUserId);
  if (recipients.length === 0) return;

  await prisma.notification.createMany({
    data: [...new Set(recipients)].map((userId) => ({
      userId,
      type: 'SYSTEM' as const,
      title: candidate.title,
      message: candidate.message,
      entityType: 'alert',
      entityId: alertId,
      dedupeKey: `alert:${alertId}:${userId}`,
    })),
    skipDuplicates: true,
  });
}

// ---------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------

export const alertService = {
  /** Yoqilgan qoidalarni tekshiradi (job har 30 daqiqada chaqiradi) */
  async evaluate(now: Date = new Date()): Promise<EvaluateResultDto> {
    const settings = await getAlertSettings();
    const owners = await activeOwners(settings.owners);
    const enabled = RULES.filter(([type]) => settings.rules[type]);
    const candidates = (await Promise.all(enabled.map(([, rule]) => rule(now, settings)))).flat();
    const byKey = new Map(candidates.map((candidate) => [candidate.dedupeKey, candidate]));

    const existing = await prisma.alert.findMany({
      where: { dedupeKey: { in: [...byKey.keys()] } },
      select: { id: true, dedupeKey: true, resolvedAt: true, severity: true, title: true, message: true, metadata: true },
    });
    const existingByKey = new Map(existing.map((alert) => [alert.dedupeKey, alert]));

    let created = 0;
    let updated = 0;
    for (const candidate of byKey.values()) {
      const current = existingByKey.get(candidate.dedupeKey);
      const content = {
        severity: candidate.severity,
        title: candidate.title,
        message: candidate.message,
        ...(candidate.metadata === undefined ? {} : { metadata: candidate.metadata }),
      };

      if (!current) {
        const ownerId = owners.get(candidate.type) ?? null;
        const alert = await prisma.alert.create({
          data: {
            type: candidate.type,
            entityType: candidate.entityType,
            entityId: candidate.entityId,
            dedupeKey: candidate.dedupeKey,
            ...(ownerId ? { assigneeId: ownerId, dueAt: alertDueAt(candidate.severity, now) } : {}),
            ...content,
          },
          select: { id: true },
        });
        created += 1;
        await notifyAlert(alert.id, candidate, ownerId);
      } else if (!current.resolvedAt) {
        // Matn yoki raqamlar o'zgarmagan bo'lsa — yozuv qilinmaydi (har 30 daqiqada yuzlab UPDATE bo'lmasin)
        const changed =
          current.severity !== content.severity ||
          current.title !== content.title ||
          current.message !== content.message ||
          stableJson(current.metadata) !== stableJson(candidate.metadata ?? null);
        if (changed) {
          // Daraja oshsa — qayta "o'qilmagan" va kritikka chiqqan bo'lsa xodimlarga xabar
          const escalated = SEVERITY_RANK[content.severity] > SEVERITY_RANK[current.severity];
          await prisma.alert.update({
            where: { id: current.id },
            data: { ...content, ...(escalated ? { readAt: null, readById: null } : {}) },
          });
          if (escalated) await notifyAlert(current.id, candidate, owners.get(candidate.type) ?? null);
          updated += 1;
        }
      }
      // Qo'lda yopilgan va muammo davom etayotgan alert — qayta ochilmaydi
    }

    // Holati to'g'rilangan yoki qoidasi o'chirilgan alertlar: ochiqlari yopiladi, kalitlar arxivlanadi
    const stale = await prisma.alert.findMany({
      where: { type: { in: [...CONDITION_TYPES] }, dedupeKey: { not: null }, NOT: { dedupeKey: { contains: '#' } } },
      select: { id: true, dedupeKey: true, resolvedAt: true },
    });
    let resolved = 0;
    for (const alert of stale) {
      if (!alert.dedupeKey || byKey.has(alert.dedupeKey)) continue;
      await prisma.alert.update({
        where: { id: alert.id },
        data: { dedupeKey: `${alert.dedupeKey}#${now.getTime()}`, ...(alert.resolvedAt ? {} : { resolvedAt: now }) },
      });
      if (!alert.resolvedAt) resolved += 1;
    }

    // Egasi keyin tanlangan turlar: ochiq, egasiz signallar egasiga biriktiriladi va muddat qo'yiladi
    for (const [type, ownerId] of owners) {
      const orphans = await prisma.alert.findMany({ where: { type, resolvedAt: null, assigneeId: null }, select: { id: true, severity: true } });
      for (const severity of new Set(orphans.map((alert) => alert.severity))) {
        await prisma.alert.updateMany({
          where: { id: { in: orphans.filter((alert) => alert.severity === severity).map((alert) => alert.id) } },
          data: { assigneeId: ownerId, dueAt: alertDueAt(severity, now), escalatedAt: null },
        });
      }
    }

    const open = await prisma.alert.count({ where: { resolvedAt: null } });
    return { created, updated, resolved, open };
  },

  /**
   * Filial doirasi: filialga biriktirilgan xodim markaz bo'yicha umumiy (branchId yo'q) va o'z
   * filiali ogohlantirishlarini ko'radi; barcha filial ruxsati bo'lsa — hammasi.
   */
  async scopeFor(actor: AuthUser): Promise<Prisma.AlertWhereInput> {
    const access = await getBranchAccess(actor);
    return access.canViewAll ? {} : { OR: [{ branchId: null }, { branchId: access.branchId }] };
  },

  async list(query: AlertListQuery, scope: Prisma.AlertWhereInput = {}): Promise<{ items: AlertDto[]; total: number }> {
    const now = new Date();
    // Kechiktirilganlar faol ro'yxatlarda ko'rinmaydi — ular uchun alohida `snoozed` holati
    const statusWhere: Prisma.AlertWhereInput =
      query.status === 'open'
        ? { resolvedAt: null }
        : query.status === 'unread'
          ? { resolvedAt: null, readAt: null }
          : query.status === 'snoozed'
            ? { resolvedAt: null, snoozedUntil: { gt: now } }
            : query.status === 'mine'
              ? { resolvedAt: null, assigneeId: query.assigneeId ?? '-' }
              : query.status === 'resolved'
                ? { resolvedAt: { not: null } }
                : {};
    const where: Prisma.AlertWhereInput = {
      AND: [scope, ...(query.status === 'open' || query.status === 'unread' || query.status === 'mine' ? [notSnoozed(now)] : [])],
      ...statusWhere,
      ...(query.type ? { type: query.type } : {}),
      ...(query.severity ? { severity: query.severity } : {}),
      ...(query.search
        ? {
            OR: [
              { title: { contains: query.search, mode: 'insensitive' } },
              { message: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const items = await prisma.alert.findMany({
      where,
      select: alertSelect,
      orderBy: [{ severity: 'desc' }, { createdAt: query.sortOrder }],
      ...toSkipTake(query.page, query.limit),
    });
    const total = await prisma.alert.count({ where });
    const openTasks = await openTaskCounts(items.map((item) => item.id));
    return { items: items.map((item) => toDto(item, openTasks.get(item.id) ?? 0)), total };
  },

  async summary(scope: Prisma.AlertWhereInput = {}): Promise<AlertSummaryDto> {
    const grouped = await prisma.alert.groupBy({
      by: ['severity', 'type'],
      where: { AND: [scope, { resolvedAt: null }, notSnoozed()] },
      _count: { _all: true },
    });
    const bySeverity: Record<AlertSeverity, number> = { INFO: 0, SUCCESS: 0, WARNING: 0, CRITICAL: 0 };
    const byType = new Map<AlertType, number>();
    for (const row of grouped) {
      bySeverity[row.severity] += row._count._all;
      byType.set(row.type, (byType.get(row.type) ?? 0) + row._count._all);
    }
    return {
      open: grouped.reduce((sum, row) => sum + row._count._all, 0),
      unread: await prisma.alert.count({ where: { AND: [scope, { resolvedAt: null, readAt: null }, notSnoozed()] } }),
      bySeverity,
      byType: [...byType.entries()].map(([type, count]) => ({ type, count })).sort((a, b) => b.count - a.count),
    };
  },

  /** "O‘qildi" — takroriy chaqiruv o‘zgartirmaydi */
  async markRead(actor: AuthUser, id: string): Promise<AlertDto> {
    const alert = await prisma.alert.findFirst({ where: { AND: [{ id }, await this.scopeFor(actor)] }, select: { readAt: true } });
    if (!alert) {
      throw AppError.notFound('Ogohlantirish topilmadi');
    }
    const record = alert.readAt
      ? await prisma.alert.findUniqueOrThrow({ where: { id }, select: alertSelect })
      : await prisma.alert.update({ where: { id }, data: { readAt: new Date(), readById: actor.id }, select: alertSelect });
    return alertDtoOf(record);
  },

  async markAllRead(actor: AuthUser): Promise<{ updated: number }> {
    const result = await prisma.alert.updateMany({
      where: { AND: [await this.scopeFor(actor), { resolvedAt: null, readAt: null }] },
      data: { readAt: new Date(), readById: actor.id },
    });
    return { updated: result.count };
  },

  /** Qo‘lda yopish (dismiss) — muammo davom etsa ham qayta ochilmaydi, to‘g‘rilangach arxivlanadi */
  async resolve(actor: AuthUser, id: string, input: ResolveAlertInput, client: ClientInfo): Promise<AlertDto> {
    const alert = await prisma.alert.findFirst({ where: { AND: [{ id }, await this.scopeFor(actor)] }, select: { id: true, title: true, resolvedAt: true, readAt: true, metadata: true } });
    if (!alert) {
      throw AppError.notFound('Ogohlantirish topilmadi');
    }
    if (alert.resolvedAt) {
      throw AppError.conflict('Bu ogohlantirish allaqachon yopilgan');
    }

    const metadata =
      alert.metadata && typeof alert.metadata === 'object' && !Array.isArray(alert.metadata) ? alert.metadata : {};
    const now = new Date();
    const updated = await prisma.alert.update({
      where: { id },
      data: {
        resolvedAt: now,
        resolvedById: actor.id,
        ...(alert.readAt ? {} : { readAt: now, readById: actor.id }),
        ...(input.note ? { metadata: { ...metadata, resolutionNote: input.note } } : {}),
      },
      select: alertSelect,
    });
    await auditService.record({
      userId: actor.id,
      action: 'alert.resolved',
      entityType: 'alert',
      entityId: id,
      metadata: { title: alert.title, note: input.note ?? null },
      ...client,
    });
    return alertDtoOf(updated);
  },

  async settings(): Promise<AlertSettingsDto> {
    const setting = await prisma.setting.findUnique({ where: { key: ALERT_SETTINGS_KEY }, select: { value: true, updatedAt: true } });
    return { ...mergeSettings(setting?.value), updatedAt: setting?.updatedAt.toISOString() ?? null };
  },

  async updateSettings(actor: AuthUser, input: AlertSettingsInput, client: ClientInfo): Promise<AlertSettingsDto> {
    const current = await getAlertSettings();
    const { rules, owners, ...values } = input;
    const nextOwners: AlertSettings['owners'] = { ...current.owners };
    for (const [type, ownerId] of Object.entries(owners ?? {}) as Array<[AlertType, string | null | undefined]>) {
      if (ownerId === undefined) continue;
      if (ownerId === null) delete nextOwners[type];
      else nextOwners[type] = ownerId;
    }
    const next: AlertSettings = {
      ...current,
      ...Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined)),
      rules: { ...current.rules, ...Object.fromEntries(Object.entries(rules ?? {}).filter(([, value]) => value !== undefined)) },
      owners: nextOwners,
    };

    const errors: Array<{ field: string; message: string }> = [];
    // Egasi faol xodim va ogohlantirishlarni ko'ra oladigan bo'lsin — aks holda signal hech kimga ko'rinmaydi
    const ownerIds = [...new Set(Object.values(nextOwners))].filter((id): id is string => Boolean(id));
    if (ownerIds.length > 0) {
      const valid = new Set(
        (
          await prisma.user.findMany({
            where: { id: { in: ownerIds }, status: 'ACTIVE', deletedAt: null, role: { permissions: { some: { permission: { key: PERMISSIONS.ALERT_VIEW } } } } },
            select: { id: true },
          })
        ).map((user) => user.id),
      );
      for (const [type, ownerId] of Object.entries(nextOwners)) {
        if (ownerId && !valid.has(ownerId) && ownerId !== current.owners[type as AlertType]) {
          errors.push({ field: `owners.${type}`, message: 'Xodim topilmadi yoki ogohlantirishlarni ko‘ra olmaydi' });
        }
      }
    }
    if (next.attendanceCritical >= next.attendanceWarning) {
      errors.push({ field: 'attendanceCritical', message: 'Kritik chegara past davomat chegarasidan kichik bo‘lsin' });
    }
    if (next.followUpCritical <= next.followUpWarning) {
      errors.push({ field: 'followUpCritical', message: 'Kritik chegara ogohlantirish chegarasidan katta bo‘lsin' });
    }
    if (errors.length > 0) {
      throw AppError.unprocessable('Kiritilgan ma’lumotlar noto‘g‘ri', errors);
    }

    const changed = [
      ...NUMERIC_SETTINGS.filter((key) => next[key] !== current[key]),
      ...(next.digestEnabled !== current.digestEnabled ? ['digestEnabled'] : []),
      ...ALERT_TYPES.filter((type) => next.rules[type] !== current.rules[type]).map((type) => `rules.${type}`),
      ...ALERT_TYPES.filter((type) => next.owners[type] !== current.owners[type]).map((type) => `owners.${type}`),
    ];

    await prisma.$transaction(async (tx) => {
      await tx.setting.upsert({
        where: { key: ALERT_SETTINGS_KEY },
        create: {
          key: ALERT_SETTINGS_KEY,
          value: next as unknown as Prisma.InputJsonValue,
          description: 'Ogohlantirish qoidalari, chegaralari va kunlik xulosa',
          updatedById: actor.id,
        },
        update: { value: next as unknown as Prisma.InputJsonValue, updatedById: actor.id },
      });
      await auditService.recordInTransaction(tx, {
        userId: actor.id,
        action: 'alert.settings_updated',
        entityType: 'setting',
        entityId: ALERT_SETTINGS_KEY,
        metadata: { changed },
        ...client,
      });
    });

    return this.settings();
  },
};
