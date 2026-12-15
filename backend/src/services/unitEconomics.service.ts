import { prisma } from '../config/database.js';
import type { Prisma, StudentStatus, WeekDay } from '../generated/prisma/client.js';
import { addDays, businessDateString, businessDayFromString, businessMonthRange, currentBusinessMonth } from '../utils/dates.js';
import { ALL_BRANCHES, inBranch, type BranchScope } from './branchScope.js';
import { refundTotal } from './revenue.js';

/**
 * CRM 5.0, 4-bosqich — unit-iqtisod:
 *  - xona oylik narxini guruhlarga dars soatiga qarab taqsimlash (guruh rentabelligi uchun);
 *  - minimal guruh hajmi va kichik guruhlarni birlashtirish tavsiyasi;
 *  - oy xarajatlari to'liqligi: ijara, kommunal, internet, reklama va maosh to'lovi CRM'da yozilganmi;
 *  - keyingi 3 oy pul oqimi prognozi.
 */

const DAY_MS = 86_400_000;
const MONTH_NAMES = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun', 'Iyul', 'Avgust', 'Sentabr', 'Oktabr', 'Noyabr', 'Dekabr'];

/** Har oy CRM'da bo'lishi kerak bo'lgan doimiy xarajat moddalari (kategoriya o'chirilsa — tekshirilmaydi) */
export const COVERAGE_CATEGORY_KEYS = ['RENT', 'UTILITIES', 'INTERNET', 'ADVERTISEMENT'] as const;

/** Maosh qoldig'i hali to'lanishi kerak bo'lgan holatlar */
const PAYABLE_SALARY_STATUSES = ['CALCULATED', 'UNDER_REVIEW', 'APPROVED', 'PARTIALLY_PAID'] as const;

interface MonthKey {
  year: number;
  month: number;
}

function shiftMonth({ year, month }: MonthKey, by: number): MonthKey {
  const index = year * 12 + (month - 1) + by;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

const monthKey = ({ year, month }: MonthKey) => `${year}-${String(month).padStart(2, '0')}`;
const monthLabel = ({ year, month }: MonthKey) => `${MONTH_NAMES[month - 1] ?? month} ${year}`;

function monthOf(value: Date): MonthKey {
  const text = businessDateString(value);
  return { year: Number(text.slice(0, 4)), month: Number(text.slice(5, 7)) };
}

/** "2026-12" → { year, month }; noto'g'ri bo'lsa null */
export function parseMonthKey(value: string | undefined): MonthKey | null {
  const match = value ? /^(\d{4})-(0[1-9]|1[0-2])$/.exec(value) : null;
  return match ? { year: Number(match[1]), month: Number(match[2]) } : null;
}

/** `@db.Date` ustuni uchun oy boshlanishi (UTC yarim tun) */
function dateColumnOf({ year, month }: MonthKey): Date {
  return new Date(Date.UTC(year, month - 1, 1));
}

function minutesOf(time: string): number {
  const [hours = 0, minutes = 0] = time.split(':').map(Number);
  return hours * 60 + minutes;
}

/** Guruhning haftalik dars daqiqalari */
export function weeklyMinutes(group: { scheduleDays: readonly WeekDay[]; startTime: string; endTime: string }): number {
  return Math.max(0, minutesOf(group.endTime) - minutesOf(group.startTime)) * group.scheduleDays.length;
}

/** `@db.Date` qiymati → o'quv markaz vaqtida shu kunning boshlanishi */
function dateOnlyStart(value: Date): Date {
  return businessDayFromString(value.toISOString().slice(0, 10));
}

/** [start, end) oralig'ini oylarga bo'ladi: har bo'lak va u oyning qancha qismini qoplashi */
function monthSlices(start: Date, end: Date): Array<{ start: Date; end: Date; fraction: number }> {
  const slices: Array<{ start: Date; end: Date; fraction: number }> = [];
  for (let cursor = monthOf(start); slices.length < 60; cursor = shiftMonth(cursor, 1)) {
    const range = businessMonthRange(cursor.year, cursor.month);
    if (range.start >= end) break;
    const sliceStart = range.start > start ? range.start : start;
    const sliceEnd = range.end < end ? range.end : end;
    if (sliceEnd > sliceStart) {
      slices.push({
        start: sliceStart,
        end: sliceEnd,
        fraction: (sliceEnd.getTime() - sliceStart.getTime()) / (range.end.getTime() - range.start.getTime()),
      });
    }
  }
  return slices;
}

// ---------------------------------------------------------------------
// Xona narxini taqsimlash
// ---------------------------------------------------------------------

export interface RoomCostAllocation {
  /** Guruh → davrdagi xona xarajati ulushi */
  byGroup: Map<string, number>;
  groups: Map<string, { courseId: string; teacherId: string | null }>;
  /** Xonada birorta ham guruh dars qilmagan davr xarajati — hech qaysi guruhga tushmaydi */
  idle: number;
  total: number;
}

/**
 * Xonaning oylik narxi davrga (kunlar ulushida) olinadi va shu davrda xonada dars qilgan guruhlarga
 * haftalik dars daqiqasi × guruh faol bo'lgan kunlar ulushida bo'linadi. Narx hozirgi qiymat bo'yicha.
 */
export async function allocateRoomCosts(start: Date, end: Date, scope: BranchScope = ALL_BRANCHES): Promise<RoomCostAllocation> {
  const rooms = await prisma.room.findMany({
    where: { isActive: true, monthlyCost: { gt: 0 }, ...inBranch(scope) },
    select: {
      monthlyCost: true,
      groups: {
        where: { status: { in: ['ACTIVE', 'COMPLETED'] } },
        select: {
          id: true,
          courseId: true,
          teacherId: true,
          status: true,
          scheduleDays: true,
          startTime: true,
          endTime: true,
          startDate: true,
          endDate: true,
          updatedAt: true,
        },
      },
    },
  });

  const result: RoomCostAllocation = { byGroup: new Map(), groups: new Map(), idle: 0, total: 0 };
  const slices = monthSlices(start, end);
  for (const room of rooms) {
    const monthly = room.monthlyCost.toNumber();
    const windows = room.groups.map((group) => ({
      id: group.id,
      from: dateOnlyStart(group.startDate).getTime(),
      // Yakunlangan, lekin tugash sanasi yozilmagan guruh — holati oxirgi o'zgargan kungacha
      to: group.endDate ? addDays(dateOnlyStart(group.endDate), 1).getTime() : group.status === 'COMPLETED' ? group.updatedAt.getTime() : null,
      minutes: weeklyMinutes(group),
    }));
    for (const group of room.groups) result.groups.set(group.id, { courseId: group.courseId, teacherId: group.teacherId });

    for (const slice of slices) {
      const budget = monthly * slice.fraction;
      result.total += budget;
      const weights = windows.map((window) => {
        const from = Math.max(slice.start.getTime(), window.from);
        const to = Math.min(slice.end.getTime(), window.to ?? slice.end.getTime());
        return { id: window.id, weight: to > from ? ((to - from) / DAY_MS) * window.minutes : 0 };
      });
      const totalWeight = weights.reduce((sum, item) => sum + item.weight, 0);
      if (totalWeight === 0) {
        result.idle += budget;
        continue;
      }
      for (const item of weights) {
        if (item.weight > 0) result.byGroup.set(item.id, (result.byGroup.get(item.id) ?? 0) + (budget * item.weight) / totalWeight);
      }
    }
  }
  return result;
}

// ---------------------------------------------------------------------
// Minimal guruh hajmi va birlashtirish tavsiyasi
// ---------------------------------------------------------------------

export interface MergeGroupDto {
  id: string;
  name: string;
  courseId: string;
  courseName: string;
  teacherId: string | null;
  teacherName: string | null;
  roomName: string | null;
  scheduleDays: WeekDay[];
  startTime: string;
  endTime: string;
  activeStudents: number;
  /** Guruhdagi barcha o'quvchilar (muzlatilganlar ham) — joy hisobida */
  totalStudents: number;
  capacity: number;
  /** Guruh sig'imi va xona sig'imidan kichigi */
  seatLimit: number;
  minSize: number;
}

export interface MergeSuggestionDto {
  target: MergeGroupDto;
  /** Birlashgandan keyingi faol o'quvchilar */
  combinedActive: number;
  combinedTotal: number;
  sameDays: boolean;
  sharedDays: number;
  /** Boshlanish vaqtlari farqi (daqiqa) */
  timeDiffMinutes: number;
  sameTeacher: boolean;
  /** Birlashgan guruh minimal hajmga yetadi */
  reachesMin: boolean;
}

export interface SmallGroupDto {
  group: MergeGroupDto;
  /** Minimal hajmgacha yetmayotgan o'quvchilar */
  shortBy: number;
  suggestions: MergeSuggestionDto[];
}

export interface MergeSuggestionsDto {
  activeGroups: number;
  emptyGroups: number;
  smallGroups: SmallGroupDto[];
}

const MAX_SUGGESTIONS = 3;

/**
 * Faol o'quvchisi kursning minimal guruh hajmidan kam guruhlar va har biri uchun qo'shilishi mumkin bo'lgan
 * guruhlar: shu kurs va filial, joy yetadi (guruh va xona sig'imi), kichigi kattasiga qo'shiladi. Avval kunlari bir xil,
 * keyin umumiy kunlari ko'p, keyin vaqti yaqin guruhlar.
 */
export async function mergeSuggestions(scope: BranchScope = ALL_BRANCHES): Promise<MergeSuggestionsDto> {
  const groups = await prisma.group.findMany({
    where: { status: 'ACTIVE', ...inBranch(scope) },
    select: {
      id: true,
      name: true,
      courseId: true,
      branchId: true,
      capacity: true,
      scheduleDays: true,
      startTime: true,
      endTime: true,
      teacherId: true,
      course: { select: { name: true, minGroupSize: true } },
      teacher: { select: { firstName: true, lastName: true } },
      roomRef: { select: { name: true, capacity: true } },
      students: { where: { deletedAt: null }, select: { status: true } },
      memberships: { where: { leftAt: null, student: { deletedAt: null } }, select: { student: { select: { status: true } } } },
    },
    orderBy: { name: 'asc' },
  });

  const branchOf = new Map(groups.map((group) => [group.id, group.branchId]));
  const items: MergeGroupDto[] = groups.map((group) => {
    const statuses: StudentStatus[] = [...group.students.map((student) => student.status), ...group.memberships.map((member) => member.student.status)];
    return {
      id: group.id,
      name: group.name,
      courseId: group.courseId,
      courseName: group.course.name,
      teacherId: group.teacherId,
      teacherName: group.teacher ? `${group.teacher.firstName} ${group.teacher.lastName}` : null,
      roomName: group.roomRef?.name ?? null,
      scheduleDays: group.scheduleDays,
      startTime: group.startTime,
      endTime: group.endTime,
      activeStudents: statuses.filter((status) => status === 'ACTIVE').length,
      totalStudents: statuses.length,
      capacity: group.capacity,
      seatLimit: Math.min(group.capacity, group.roomRef?.capacity ?? group.capacity),
      minSize: group.course.minGroupSize,
    };
  });

  const smallGroups: SmallGroupDto[] = items
    .filter((group) => group.activeStudents < group.minSize)
    .map((group) => {
      const suggestions = items
        // Kichigi kattasiga qo'shiladi; teng bo'lsa — bir tomonlama (id bo'yicha), juftlik ikki marta chiqmasin
        .filter(
          (target) =>
            target.id !== group.id &&
            target.courseId === group.courseId &&
            // Boshqa filial guruhiga qo'shib bo'lmaydi (barcha filiallarni ko'radigan rahbar uchun ham)
            branchOf.get(target.id) === branchOf.get(group.id) &&
            (target.activeStudents > group.activeStudents || (target.activeStudents === group.activeStudents && target.id > group.id)) &&
            group.totalStudents + target.totalStudents <= target.seatLimit,
        )
        .map((target) => {
          const sharedDays = target.scheduleDays.filter((day) => group.scheduleDays.includes(day)).length;
          const combinedActive = group.activeStudents + target.activeStudents;
          return {
            target,
            combinedActive,
            combinedTotal: group.totalStudents + target.totalStudents,
            sameDays: sharedDays === group.scheduleDays.length && sharedDays === target.scheduleDays.length,
            sharedDays,
            timeDiffMinutes: Math.abs(minutesOf(target.startTime) - minutesOf(group.startTime)),
            sameTeacher: target.teacherId !== null && target.teacherId === group.teacherId,
            reachesMin: combinedActive >= target.minSize,
          };
        })
        .sort(
          (a, b) =>
            Number(b.sameDays) - Number(a.sameDays) ||
            b.sharedDays - a.sharedDays ||
            a.timeDiffMinutes - b.timeDiffMinutes ||
            Number(b.sameTeacher) - Number(a.sameTeacher) ||
            b.target.activeStudents - a.target.activeStudents,
        )
        .slice(0, MAX_SUGGESTIONS);
      return { group, shortBy: group.minSize - group.activeStudents, suggestions };
    })
    .sort((a, b) => a.group.activeStudents - b.group.activeStudents || a.group.name.localeCompare(b.group.name));

  return {
    activeGroups: items.length,
    emptyGroups: items.filter((group) => group.activeStudents === 0).length,
    smallGroups,
  };
}

// ---------------------------------------------------------------------
// Oy xarajatlari to'liqligi
// ---------------------------------------------------------------------

export type CoverageStatus = 'recorded' | 'planned' | 'missing';

export interface CoverageItemDto {
  key: string;
  categoryId: string;
  name: string;
  status: CoverageStatus;
  /** Oyda yozilgan (rad etilmagan) xarajat */
  amount: number;
  /** Shundan to'langani */
  paidAmount: number;
  count: number;
  /** Shu kategoriyada faol takroriy xarajat bor */
  recurring: boolean;
  /** Oldingi oyda to'langan — taxminiy summa uchun */
  previousAmount: number;
}

export type SalaryCoverageStatus = 'paid' | 'partial' | 'unpaid' | 'not_calculated';

export interface SalaryCoverageDto {
  status: SalaryCoverageStatus;
  calculated: number;
  paid: number;
  remaining: number;
  periods: number;
}

export interface ExpenseCoverageDto {
  month: string;
  label: string;
  /** Joriy (tugamagan) oy — yozilmagan moddalar "hali yozilmagan" */
  current: boolean;
  items: CoverageItemDto[];
  salary: SalaryCoverageDto;
  /** Yozilmagan moddalar soni (maosh: o'tgan oy uchun hisoblangan, lekin to'lanmagan) */
  missing: number;
  complete: boolean;
  /** Barcha oylar bo'yicha CRM'da to'lanmagan maosh qoldig'i */
  unpaidSalaryTotal: number;
}

/** Maosh oluvchi (o'qituvchi yoki xodim) filiali bo'yicha */
function salaryPeriodInBranch(scope: BranchScope): Prisma.TeacherSalaryPeriodWhereInput {
  return scope.branchId
    ? { OR: [{ teacherProfile: { user: { branchId: scope.branchId } } }, { employee: { branchId: scope.branchId } }] }
    : {};
}

async function unpaidSalaryTotal(scope: BranchScope): Promise<number> {
  const aggregate = await prisma.teacherSalaryPeriod.aggregate({
    where: { status: { in: [...PAYABLE_SALARY_STATUSES] }, remainingAmount: { gt: 0 }, ...salaryPeriodInBranch(scope) },
    _sum: { remainingAmount: true },
  });
  return aggregate._sum.remainingAmount?.toNumber() ?? 0;
}

export async function expenseCoverage(month: string | undefined, scope: BranchScope = ALL_BRANCHES, now: Date = new Date()): Promise<ExpenseCoverageDto> {
  const current = currentBusinessMonth(now);
  const target = parseMonthKey(month) ?? current;
  const { start, end } = businessMonthRange(target.year, target.month);
  const previous = shiftMonth(target, -1);
  const previousRange = businessMonthRange(previous.year, previous.month);

  const categories = await prisma.expenseCategory.findMany({
    where: { key: { in: [...COVERAGE_CATEGORY_KEYS] }, isActive: true },
    select: { id: true, key: true, name: true },
  });
  const categoryIds = categories.map((category) => category.id);
  const inMonth = await prisma.expense.groupBy({
    by: ['categoryId', 'status'],
    where: { categoryId: { in: categoryIds }, status: { not: 'REJECTED' }, spentAt: { gte: start, lt: end }, ...inBranch(scope) },
    _sum: { amount: true },
    _count: { _all: true },
  });
  const inPrevious = await prisma.expense.groupBy({
    by: ['categoryId'],
    where: { categoryId: { in: categoryIds }, status: 'PAID', spentAt: { gte: previousRange.start, lt: previousRange.end }, ...inBranch(scope) },
    _sum: { amount: true },
  });
  const recurring = await prisma.recurringExpense.findMany({
    where: {
      isActive: true,
      categoryId: { in: categoryIds },
      startDate: { lt: dateColumnOf(shiftMonth(target, 1)) },
      OR: [{ endDate: null }, { endDate: { gte: dateColumnOf(target) } }],
    },
    select: { categoryId: true },
  });
  const recurringIds = new Set(recurring.map((item) => item.categoryId));

  const order = new Map<string, number>(COVERAGE_CATEGORY_KEYS.map((key, index) => [key, index]));
  const items: CoverageItemDto[] = categories
    .sort((a, b) => (order.get(a.key) ?? 0) - (order.get(b.key) ?? 0))
    .map((category) => {
      const rows = inMonth.filter((row) => row.categoryId === category.id);
      const amount = rows.reduce((sum, row) => sum + (row._sum.amount?.toNumber() ?? 0), 0);
      const paidAmount = rows.filter((row) => row.status === 'PAID').reduce((sum, row) => sum + (row._sum.amount?.toNumber() ?? 0), 0);
      const count = rows.reduce((sum, row) => sum + row._count._all, 0);
      const isRecurring = recurringIds.has(category.id);
      const status: CoverageStatus = paidAmount > 0 ? 'recorded' : amount > 0 || isRecurring ? 'planned' : 'missing';
      return {
        key: category.key,
        categoryId: category.id,
        name: category.name,
        status,
        amount,
        paidAmount,
        count,
        recurring: isRecurring,
        previousAmount: inPrevious.find((row) => row.categoryId === category.id)?._sum.amount?.toNumber() ?? 0,
      };
    });

  const periods = await prisma.teacherSalaryPeriod.aggregate({
    where: { year: target.year, month: target.month, ...salaryPeriodInBranch(scope) },
    _sum: { totalAmount: true, paidAmount: true, remainingAmount: true },
    _count: { _all: true },
  });
  const calculated = periods._sum.totalAmount?.toNumber() ?? 0;
  const paid = periods._sum.paidAmount?.toNumber() ?? 0;
  const remaining = periods._sum.remainingAmount?.toNumber() ?? 0;
  const salaryStatus: SalaryCoverageStatus =
    periods._count._all === 0 || calculated === 0 ? 'not_calculated' : remaining <= 0 ? 'paid' : paid > 0 ? 'partial' : 'unpaid';

  const isCurrent = monthKey(target) === monthKey(current);
  const missing = items.filter((item) => item.status === 'missing').length + (salaryStatus === 'unpaid' || salaryStatus === 'partial' ? 1 : 0);
  return {
    month: monthKey(target),
    label: monthLabel(target),
    current: isCurrent,
    items,
    salary: { status: salaryStatus, calculated, paid, remaining, periods: periods._count._all },
    missing,
    complete: missing === 0,
    unpaidSalaryTotal: await unpaidSalaryTotal(scope),
  };
}

// ---------------------------------------------------------------------
// Keyingi 3 oy pul oqimi prognozi
// ---------------------------------------------------------------------

export interface ForecastMonthDto {
  key: string;
  label: string;
  /** Faol o'quvchilarning shu oyga to'lov jadvali */
  scheduled: number;
  /** Shu oy uchun oldindan to'langani */
  prepaid: number;
  /** (jadval − oldindan to'langan) × yig'ish foizi */
  expectedInflow: number;
  salaries: number;
  recurring: number;
  /** Rejalashtirilgan (kutilayotgan, tasdiq kutayotgan) bir martalik xarajatlar */
  planned: number;
  /** Boshqa xarajatlarning o'rtachasi */
  variable: number;
  outflow: number;
  net: number;
  /** Kassa qoldig'i + yig'ilib boruvchi sof oqim */
  balance: number;
}

export interface CashForecastDto {
  generatedFor: string;
  months: ForecastMonthDto[];
  /** So'nggi 3 oyda tushgan pul / shu oylar to'lov jadvali (%); jadval bo'lmasa null (100% deb olinadi) */
  collectionRate: number | null;
  collectionBasis: { charged: number; collected: number; months: number };
  salaryBasis: { average: number; months: number };
  variableBasis: { average: number; months: number };
  openingBalance: number;
  hasAccounts: boolean;
  /** CRM'da to'lanmagan deb turgan maosh — prognozga kirmaydi, alohida ogohlantirish */
  unpaidSalaries: number;
  totals: { expectedInflow: number; outflow: number; net: number };
}

const FORECAST_MONTHS = 3;
const HISTORY_MONTHS = 3;

export async function cashForecast(scope: BranchScope = ALL_BRANCHES, now: Date = new Date()): Promise<CashForecastDto> {
  const current = currentBusinessMonth(now);
  const history = Array.from({ length: HISTORY_MONTHS }, (_, index) => shiftMonth(current, index - HISTORY_MONTHS));
  const future = Array.from({ length: FORECAST_MONTHS }, (_, index) => shiftMonth(current, index + 1));
  const historyKeys = new Set(history.map(monthKey));
  const futureKeys = new Set(future.map(monthKey));

  // To'lov jadvali: tarix oylari (yig'ish foizi uchun) va kelgusi oylar
  const installments = await prisma.paymentInstallment.findMany({
    where: {
      cancelledAt: null,
      dueDate: { gte: dateColumnOf(history[0]!), lt: dateColumnOf(shiftMonth(future[future.length - 1]!, 1)) },
      student: { deletedAt: null, ...inBranch(scope) },
    },
    select: { dueDate: true, amount: true, student: { select: { status: true } } },
  });
  const charged = new Map<string, number>();
  const scheduled = new Map<string, number>();
  for (const row of installments) {
    const key = row.dueDate.toISOString().slice(0, 7);
    const amount = row.amount.toNumber();
    if (historyKeys.has(key)) charged.set(key, (charged.get(key) ?? 0) + amount);
    else if (futureKeys.has(key) && row.student.status === 'ACTIVE') scheduled.set(key, (scheduled.get(key) ?? 0) + amount);
  }

  // Yig'ish foizi: faqat jadvali bo'lgan tarix oylari
  let basisCharged = 0;
  let basisCollected = 0;
  let basisMonths = 0;
  for (const month of history) {
    const monthCharged = charged.get(monthKey(month)) ?? 0;
    if (monthCharged <= 0) continue;
    const { start, end } = businessMonthRange(month.year, month.month);
    const payments = await prisma.payment.aggregate({ where: { deletedAt: null, paidAt: { gte: start, lt: end }, ...inBranch(scope) }, _sum: { amount: true } });
    const refunds = await refundTotal({ gte: start, lt: end }, inBranch(scope));
    basisCharged += monthCharged;
    basisCollected += (payments._sum.amount?.toNumber() ?? 0) - refunds;
    basisMonths += 1;
  }
  const rate = basisCharged > 0 ? Math.min(1, Math.max(0, basisCollected / basisCharged)) : null;

  // Kelgusi oylar uchun oldindan to'langan (taqsimlangan) summa
  const allocations = await prisma.paymentAllocation.groupBy({
    by: ['periodYear', 'periodMonth'],
    where: {
      voidedAt: null,
      OR: future.map((month) => ({ periodYear: month.year, periodMonth: month.month })),
      student: { deletedAt: null, status: 'ACTIVE', ...inBranch(scope) },
    },
    _sum: { amount: true },
  });
  const prepaidOf = (month: MonthKey) =>
    allocations.find((row) => row.periodYear === month.year && row.periodMonth === month.month)?._sum.amount?.toNumber() ?? 0;

  // Maosh: so'nggi oylarda hisoblangan maoshlarning o'rtachasi
  const salaryRows = await prisma.teacherSalaryPeriod.groupBy({
    by: ['year', 'month'],
    where: { OR: history.map((month) => ({ year: month.year, month: month.month })), ...salaryPeriodInBranch(scope) },
    _sum: { totalAmount: true },
  });
  const salaryMonths = salaryRows.filter((row) => (row._sum.totalAmount?.toNumber() ?? 0) > 0);
  const salaryAverage = salaryMonths.length === 0 ? 0 : salaryMonths.reduce((sum, row) => sum + (row._sum.totalAmount?.toNumber() ?? 0), 0) / salaryMonths.length;

  // Takroriy xarajatlar (ijara, kommunal...) — har oy o'z summasi bilan
  const recurring = await prisma.recurringExpense.findMany({
    where: { isActive: true, startDate: { lt: dateColumnOf(shiftMonth(future[future.length - 1]!, 1)) } },
    select: { amount: true, categoryId: true, startDate: true, endDate: true },
  });
  const recurringCategoryIds = [...new Set(recurring.map((item) => item.categoryId))];
  const recurringOf = (month: MonthKey) => {
    const first = dateColumnOf(month);
    const next = dateColumnOf(shiftMonth(month, 1));
    return recurring
      .filter((item) => item.startDate < next && (item.endDate === null || item.endDate >= first))
      .reduce((sum, item) => sum + item.amount.toNumber(), 0);
  };

  // Rejalashtirilgan bir martalik xarajatlar (takroriy xarajatdan yaratilganlari — yuqorida hisoblangan)
  const futureStart = businessMonthRange(future[0]!.year, future[0]!.month).start;
  const futureEnd = businessMonthRange(future[future.length - 1]!.year, future[future.length - 1]!.month).end;
  const plannedRows = await prisma.expense.findMany({
    where: {
      status: { in: ['UPCOMING', 'PENDING', 'APPROVED'] },
      recurringExpenseId: null,
      spentAt: { gte: futureStart, lt: futureEnd },
      ...inBranch(scope),
    },
    select: { amount: true, spentAt: true },
  });
  const planned = new Map<string, number>();
  for (const row of plannedRows) {
    const key = monthKey(monthOf(row.spentAt));
    planned.set(key, (planned.get(key) ?? 0) + row.amount.toNumber());
  }

  // Boshqa xarajatlar: tarix oylaridagi to'langan xarajatlar o'rtachasi (maosh, takroriy va takroriy kategoriyalarsiz),
  // birinchi xarajat yozilgan oydan boshlab — CRM'dan oldingi bo'sh oylar o'rtachani tushirmasin
  const historyStart = businessMonthRange(history[0]!.year, history[0]!.month).start;
  const historyEnd = businessMonthRange(current.year, current.month).start;
  const variableRows = await prisma.expense.findMany({
    where: {
      status: 'PAID',
      recurringExpenseId: null,
      salaryPaymentId: null,
      ...(recurringCategoryIds.length > 0 ? { categoryId: { notIn: recurringCategoryIds } } : {}),
      spentAt: { gte: historyStart, lt: historyEnd },
      ...inBranch(scope),
    },
    select: { amount: true, spentAt: true },
  });
  const variableByMonth = new Map<string, number>();
  for (const row of variableRows) {
    const key = monthKey(monthOf(row.spentAt));
    variableByMonth.set(key, (variableByMonth.get(key) ?? 0) + row.amount.toNumber());
  }
  const firstVariable = history.findIndex((month) => (variableByMonth.get(monthKey(month)) ?? 0) > 0);
  const variableMonths = firstVariable === -1 ? 0 : history.length - firstVariable;
  const variableAverage = variableMonths === 0 ? 0 : [...variableByMonth.values()].reduce((sum, value) => sum + value, 0) / variableMonths;

  const accounts = await prisma.financialAccount.findMany({ where: { isActive: true, ...inBranch(scope) }, select: { balance: true } });
  const openingBalance = accounts.reduce((sum, account) => sum + account.balance.toNumber(), 0);

  let balance = openingBalance;
  const months: ForecastMonthDto[] = future.map((month) => {
    const key = monthKey(month);
    const monthScheduled = Math.round(scheduled.get(key) ?? 0);
    const prepaid = Math.round(prepaidOf(month));
    const expectedInflow = Math.round(Math.max(0, monthScheduled - prepaid) * (rate ?? 1));
    const salaries = Math.round(salaryAverage);
    const monthRecurring = Math.round(recurringOf(month));
    const monthPlanned = Math.round(planned.get(key) ?? 0);
    const variable = Math.round(variableAverage);
    const outflow = salaries + monthRecurring + monthPlanned + variable;
    const net = expectedInflow - outflow;
    balance += net;
    return {
      key,
      label: monthLabel(month),
      scheduled: monthScheduled,
      prepaid,
      expectedInflow,
      salaries,
      recurring: monthRecurring,
      planned: monthPlanned,
      variable,
      outflow,
      net,
      balance,
    };
  });

  return {
    generatedFor: monthKey(current),
    months,
    collectionRate: rate === null ? null : Math.round(rate * 100),
    collectionBasis: { charged: Math.round(basisCharged), collected: Math.round(basisCollected), months: basisMonths },
    salaryBasis: { average: Math.round(salaryAverage), months: salaryMonths.length },
    variableBasis: { average: Math.round(variableAverage), months: variableMonths },
    openingBalance,
    hasAccounts: accounts.length > 0,
    unpaidSalaries: await unpaidSalaryTotal(scope),
    totals: {
      expectedInflow: months.reduce((sum, month) => sum + month.expectedInflow, 0),
      outflow: months.reduce((sum, month) => sum + month.outflow, 0),
      net: months.reduce((sum, month) => sum + month.net, 0),
    },
  };
}
