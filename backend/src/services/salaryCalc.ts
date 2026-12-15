/** Maosh hisobi: oy chegarasi, yuklama va qismlar — `salary.service.ts` dan ajratilgan (CRM 5.0, 5-bosqich: texnik qarz) */
import type { Prisma } from '../generated/prisma/client.js';
import type { SalaryType } from '../generated/prisma/client.js';
import { businessMonthRange } from '../utils/dates.js';
import { activeStudentsInGroupsAt } from './history.service.js';
import { ruleSelect, type RuleRecord } from './salaryDto.js';

/** (2026, 9) → [2026-09-01, 2026-10-01) — UTC, @db.Date bilan mos */
export function monthRange(year: number, month: number): { start: Date; end: Date } {
  return {
    start: new Date(Date.UTC(year, month - 1, 1)),
    end: new Date(Date.UTC(year, month, 1)),
  };
}

/** Oyga tegishli maosh modeli: shu oyda kuchda bo‘lgan eng oxirgi qoida */
export async function findRuleForMonth(
  tx: Prisma.TransactionClient,
  teacherProfileId: string,
  year: number,
  month: number,
): Promise<RuleRecord | null> {
  const { start, end } = monthRange(year, month);
  return tx.teacherSalaryRule.findFirst({
    where: {
      teacherProfileId,
      effectiveFrom: { lt: end },
      OR: [{ effectiveTo: null }, { effectiveTo: { gte: start } }],
    },
    orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
    select: ruleSelect,
  });
}

export interface WorkloadDto {
  lessonsCount: number;
  studentsCount: number;
  groupRevenue: number;
  /** Oy foiz yozuvlari yig‘indisi (teskari yozuvlar bilan). Berilmasa — tushum × foiz */
  commissionAmount?: number;
}

/**
 * O‘qituvchining oylik yuklamasi:
 * - o‘tkazilgan darslar (HELD seanslar — seansda o‘qituvchi ko‘rsatilmagan bo‘lsa guruh o‘qituvchisi hisobga olinadi)
 * - guruhlaridagi faol o‘quvchilar soni (o‘tgan oy uchun — oy oxiridagi holat)
 * - guruhlari o‘quvchilaridan shu oyda tushgan to‘lovlar (ulush uchun)
 */
export async function loadWorkload(
  tx: Prisma.TransactionClient,
  teacherUserId: string,
  year: number,
  month: number,
): Promise<WorkloadDto> {
  const { start, end } = monthRange(year, month);

  const lessonsCount = await tx.attendanceSession.count({
    where: {
      status: 'HELD',
      date: { gte: start, lt: end },
      OR: [{ teacherId: teacherUserId }, { teacherId: null, group: { teacherId: teacherUserId } }],
    },
  });

  // O'tgan oy — o'sha oy oxiridagi holat va guruh bo'yicha (tarixiy ma'lumot, qaror 2); joriy oy — hozirgi holat.
  // Tasdiqlangan (qulflangan) maosh bu yerga umuman kelmaydi.
  const monthEnd = businessMonthRange(year, month).end;
  const studentsCount =
    monthEnd.getTime() <= Date.now()
      ? await activeStudentsInGroupsAt(monthEnd, (await tx.group.findMany({ where: { teacherId: teacherUserId }, select: { id: true } })).map((group) => group.id))
      : await tx.student.count({ where: { deletedAt: null, status: 'ACTIVE', group: { teacherId: teacherUserId } } });

  // Tushum to'lov paytida yozilgan o'qituvchi bo'yicha (o'quvchining hozirgi guruhi emas).
  // PMT: boshqa o'qituvchiga qotirilgan ulush ayriladi, shu o'qituvchiga berilgan ulush qo'shiladi
  const paymentRange = businessMonthRange(year, month);
  const monthPayments = { deletedAt: null, paidAt: { gte: paymentRange.start, lt: paymentRange.end } };
  const [revenue, sharedOut, sharedIn] = await Promise.all([
    tx.payment.aggregate({ where: { teacherId: teacherUserId, ...monthPayments }, _sum: { amount: true } }),
    tx.paymentTeacherShare.aggregate({ where: { payment: { teacherId: teacherUserId, ...monthPayments } }, _sum: { baseAmount: true } }),
    tx.paymentTeacherShare.aggregate({ where: { teacherId: teacherUserId, payment: monthPayments }, _sum: { baseAmount: true } }),
  ]);
  const groupRevenue = (revenue._sum.amount?.toNumber() ?? 0) - (sharedOut._sum.baseAmount?.toNumber() ?? 0) + (sharedIn._sum.baseAmount?.toNumber() ?? 0);

  return { lessonsCount, studentsCount, groupRevenue };
}

export interface SalaryParts {
  baseAmount: number;
  lessonAmount: number;
  studentAmount: number;
  percentageAmount: number;
}

/** Maosh modelining stavkalari (Decimal'dan sonlarga o‘girilgan holda) */
export interface SalaryRates {
  type: SalaryType;
  baseSalary: number;
  perLessonRate: number;
  perStudentRate: number;
  percentage: number;
}

export function toSalaryRates(rule: {
  type: SalaryType;
  baseSalary: Prisma.Decimal;
  perLessonRate: Prisma.Decimal;
  perStudentRate: Prisma.Decimal;
  percentage: Prisma.Decimal;
}): SalaryRates {
  return {
    type: rule.type,
    baseSalary: rule.baseSalary.toNumber(),
    perLessonRate: rule.perLessonRate.toNumber(),
    perStudentRate: rule.perStudentRate.toNumber(),
    percentage: rule.percentage.toNumber(),
  };
}

/**
 * Maosh tarkibi modelga qarab hisoblanadi. MIXED — barcha tarkibiy qismlar birga,
 * qolgan modellarda faqat o‘ziga tegishli qism. Summalar butun so‘mga yaxlitlanadi.
 */
export function computeSalaryParts(rates: SalaryRates, workload: WorkloadDto): SalaryParts {
  const mixed = rates.type === 'MIXED';
  const round = (value: number) => Math.round(value);

  return {
    baseAmount: mixed || rates.type === 'FIXED' ? round(rates.baseSalary) : 0,
    lessonAmount: mixed || rates.type === 'PER_LESSON' ? round(rates.perLessonRate * workload.lessonsCount) : 0,
    studentAmount: mixed || rates.type === 'PER_STUDENT' ? round(rates.perStudentRate * workload.studentsCount) : 0,
    percentageAmount:
      workload.commissionAmount ?? (mixed || rates.type === 'PERCENTAGE' ? round((workload.groupRevenue * rates.percentage) / 100) : 0),
  };
}
