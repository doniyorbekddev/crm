/** Maosh DTO'lari, select'lar va xaritalovchilar — `salary.service.ts` dan ajratilgan (CRM 5.0, 5-bosqich: texnik qarz) */
import { prisma } from '../config/database.js';
import type { Prisma } from '../generated/prisma/client.js';
import { formatSalaryPeriod } from '../config/salaryLabels.js';
import { EMPLOYEE_POSITION_LABELS } from '../config/employeeLabels.js';
import type {
  EmployeePosition,
  PaymentMethod,
  PayrollAdjustmentCategory,
  PayrollAdjustmentType,
  SalaryPaymentKind,
  SalaryPeriodStatus,
  SalaryType,
} from '../generated/prisma/client.js';
import { AppError } from '../utils/AppError.js';
import { type KpiEvaluationDto } from './kpi.service.js';

// ---------------------------------------------------------------------
// DTO'lar
// ---------------------------------------------------------------------

export interface SalaryRuleDto {
  id: string;
  type: SalaryType;
  baseSalary: number;
  perLessonRate: number;
  perStudentRate: number;
  percentage: number;
  bonus: number;
  effectiveFrom: string;
  effectiveTo: string | null;
  isActive: boolean;
  note: string | null;
  createdAt: string;
  createdBy: { id: string; firstName: string; lastName: string } | null;
}

type PersonRefDto = { id: string; firstName: string; lastName: string };

export interface PayeeRefDto {
  type: 'TEACHER' | 'EMPLOYEE';
  /** teacherProfileId yoki employeeId */
  id: string;
  userId: string | null;
  firstName: string;
  lastName: string;
  subtitle: string | null;
}

export interface PayrollAdjustmentDto {
  id: string;
  type: PayrollAdjustmentType;
  category: PayrollAdjustmentCategory;
  amount: number;
  reason: string;
  /** "2026-09-15" */
  date: string;
  createdAt: string;
  createdBy: PersonRefDto | null;
  /** Kiritgan xodimda tasdiqlash ruxsati bo‘lsa darhol, aks holda maosh tasdiqlanganda */
  approvedBy: PersonRefDto | null;
  approvedAt: string | null;
  voidedAt: string | null;
  voidReason: string | null;
  voidedBy: PersonRefDto | null;
}

export interface SalaryPaymentDto {
  id: string;
  kind: SalaryPaymentKind;
  amount: number;
  method: PaymentMethod;
  paidAt: string;
  note: string | null;
  account: { id: string; name: string } | null;
  createdBy: { id: string; firstName: string; lastName: string } | null;
}

export interface SalaryPeriodDto {
  id: string;
  year: number;
  month: number;
  /** "2026-yil sentabr" */
  label: string;
  /** To‘lov oluvchi — o‘qituvchi yoki xodim (subtitle: mutaxassislik yoki lavozim) */
  payee: PayeeRefDto;
  teacher: {
    profileId: string;
    userId: string;
    firstName: string;
    lastName: string;
    specialization: string | null;
  } | null;
  employee: { id: string; firstName: string; lastName: string; position: EmployeePosition; department: string | null; branchId: string } | null;
  salaryType: SalaryType;
  lessonsCount: number;
  studentsCount: number;
  groupRevenue: number;
  baseAmount: number;
  lessonAmount: number;
  studentAmount: number;
  percentageAmount: number;
  /** Hisoblashda qo‘llangan foiz */
  commissionRate: number;
  /** Maosh modelidagi bonus; bonus = modelBonus + faol bonus yozuvlari */
  modelBonus: number;
  bonus: number;
  penalty: number;
  totalAmount: number;
  paidAmount: number;
  remainingAmount: number;
  status: SalaryPeriodStatus;
  note: string | null;
  calculatedAt: string | null;
  approvedAt: string | null;
  approvedBy: { id: string; firstName: string; lastName: string } | null;
  lockedAt: string | null;
  unlockedAt: string | null;
  unlockedBy: PersonRefDto | null;
  unlockReason: string | null;
  /** Xodim KPI bonusi va vaznli bajarilish (o'qituvchida 0 / null) */
  kpiBonus: number;
  kpiAchievement: number | null;
  /** Hisoblash paytidagi KPI natijalari nusxasi */
  kpiDetails: KpiEvaluationDto | null;
  /** Ko'rib chiqishda e'tibor berilishi kerak bo'lgan holatlar */
  warnings: string[];
  submittedAt: string | null;
  submittedBy: PersonRefDto | null;
  rejectedAt: string | null;
  rejectedBy: PersonRefDto | null;
  rejectReason: string | null;
  adjustments: PayrollAdjustmentDto[];
  payments: SalaryPaymentDto[];
}

export interface SalarySummaryDto {
  year: number;
  month: number;
  label: string;
  /** Hisoblangan davrlar soni */
  periods: number;
  awaitingApproval: number;
  accrued: number;
  paid: number;
  remaining: number;
  byStatus: Array<{ status: SalaryPeriodStatus; count: number; total: number }>;
  /** Tasdiqlashga yuborilgan (direktor qarorini kutayotgan) */
  underReview: number;
  kpiBonus: number;
  /** O'qituvchilar va xodimlar lavozimi bo'yicha jami */
  byGroup: Array<{ key: string; label: string; count: number; total: number }>;
  /** Maosh xarajat moddalari bo'yicha oy byudjeti (belgilanmagan bo'lsa null) */
  budget: number | null;
}

export interface CalculateResultDto {
  year: number;
  month: number;
  calculated: number;
  /** Maosh modeli yo‘q yoki tasdiqlangani uchun o‘tkazib yuborilganlar */
  skipped: Array<{
    payeeType: 'TEACHER' | 'EMPLOYEE';
    teacherProfileId: string | null;
    employeeId: string | null;
    firstName: string;
    lastName: string;
    reason: string;
  }>;
  total: number;
}

// ---------------------------------------------------------------------
// Yordamchilar
// ---------------------------------------------------------------------

export const periodSelect = {
  id: true,
  year: true,
  month: true,
  salaryType: true,
  lessonsCount: true,
  studentsCount: true,
  groupRevenue: true,
  baseAmount: true,
  lessonAmount: true,
  studentAmount: true,
  percentageAmount: true,
  commissionRate: true,
  modelBonus: true,
  bonus: true,
  penalty: true,
  totalAmount: true,
  paidAmount: true,
  remainingAmount: true,
  status: true,
  note: true,
  calculatedAt: true,
  approvedAt: true,
  lockedAt: true,
  unlockedAt: true,
  unlockReason: true,
  kpiBonus: true,
  kpiAchievement: true,
  kpiDetails: true,
  warnings: true,
  submittedAt: true,
  rejectedAt: true,
  rejectReason: true,
  approvedBy: { select: { id: true, firstName: true, lastName: true } },
  unlockedBy: { select: { id: true, firstName: true, lastName: true } },
  submittedBy: { select: { id: true, firstName: true, lastName: true } },
  rejectedBy: { select: { id: true, firstName: true, lastName: true } },
  employee: { select: { id: true, firstName: true, lastName: true, position: true, userId: true, department: true, branchId: true } },
  adjustments: {
    orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
    select: {
      id: true,
      type: true,
      category: true,
      amount: true,
      reason: true,
      date: true,
      createdAt: true,
      approvedAt: true,
      voidedAt: true,
      voidReason: true,
      createdBy: { select: { id: true, firstName: true, lastName: true } },
      approvedBy: { select: { id: true, firstName: true, lastName: true } },
      voidedBy: { select: { id: true, firstName: true, lastName: true } },
    },
  },
  teacherProfile: {
    select: {
      id: true,
      specialization: true,
      user: { select: { id: true, firstName: true, lastName: true } },
    },
  },
  payments: {
    orderBy: { paidAt: 'desc' },
    select: {
      id: true,
      kind: true,
      amount: true,
      method: true,
      paidAt: true,
      note: true,
      account: { select: { id: true, name: true } },
      createdBy: { select: { id: true, firstName: true, lastName: true } },
    },
  },
} satisfies Prisma.TeacherSalaryPeriodSelect;

export type PeriodRecord = Prisma.TeacherSalaryPeriodGetPayload<{ select: typeof periodSelect }>;

export function payeeOf(period: Pick<PeriodRecord, 'teacherProfile' | 'employee'>): PayeeRefDto {
  if (period.teacherProfile) {
    return {
      type: 'TEACHER',
      id: period.teacherProfile.id,
      userId: period.teacherProfile.user.id,
      firstName: period.teacherProfile.user.firstName,
      lastName: period.teacherProfile.user.lastName,
      subtitle: period.teacherProfile.specialization,
    };
  }
  if (period.employee) {
    return {
      type: 'EMPLOYEE',
      id: period.employee.id,
      userId: period.employee.userId,
      firstName: period.employee.firstName,
      lastName: period.employee.lastName,
      subtitle: EMPLOYEE_POSITION_LABELS[period.employee.position],
    };
  }
  throw new Error('Maosh davrida to‘lov oluvchi yo‘q');
}

export function payeeName(period: Pick<PeriodRecord, 'teacherProfile' | 'employee'>): string {
  const payee = payeeOf(period);
  return `${payee.firstName} ${payee.lastName}`;
}

/** Bonus/jarima yoki hisoblash so‘ralgan to‘lov oluvchi */
export async function resolvePayee(input: {
  teacherProfileId?: string | null;
  employeeId?: string | null;
}): Promise<{ type: 'TEACHER' | 'EMPLOYEE'; id: string; userId: string | null; name: string }> {
  if (input.teacherProfileId) {
    const profile = await prisma.teacherProfile.findUnique({
      where: { id: input.teacherProfileId },
      select: { id: true, user: { select: { id: true, firstName: true, lastName: true } } },
    });
    if (!profile) {
      throw AppError.notFound('O‘qituvchi topilmadi');
    }
    return { type: 'TEACHER', id: profile.id, userId: profile.user.id, name: `${profile.user.firstName} ${profile.user.lastName}` };
  }
  const employee = input.employeeId
    ? await prisma.employee.findUnique({ where: { id: input.employeeId }, select: { id: true, userId: true, firstName: true, lastName: true } })
    : null;
  if (!employee) {
    throw AppError.notFound('Xodim topilmadi');
  }
  return { type: 'EMPLOYEE', id: employee.id, userId: employee.userId, name: `${employee.firstName} ${employee.lastName}` };
}

export const ruleSelect = {
  id: true,
  type: true,
  baseSalary: true,
  perLessonRate: true,
  perStudentRate: true,
  percentage: true,
  bonus: true,
  effectiveFrom: true,
  effectiveTo: true,
  isActive: true,
  note: true,
  createdAt: true,
  createdBy: { select: { id: true, firstName: true, lastName: true } },
} satisfies Prisma.TeacherSalaryRuleSelect;

export type RuleRecord = Prisma.TeacherSalaryRuleGetPayload<{ select: typeof ruleSelect }>;

export function toDateOnly(value: Date): string {
  return value.toISOString().slice(0, 10);
}

export function toSalaryRuleDto(rule: RuleRecord): SalaryRuleDto {
  return {
    id: rule.id,
    type: rule.type,
    baseSalary: rule.baseSalary.toNumber(),
    perLessonRate: rule.perLessonRate.toNumber(),
    perStudentRate: rule.perStudentRate.toNumber(),
    percentage: rule.percentage.toNumber(),
    bonus: rule.bonus.toNumber(),
    effectiveFrom: toDateOnly(rule.effectiveFrom),
    effectiveTo: rule.effectiveTo ? toDateOnly(rule.effectiveTo) : null,
    isActive: rule.isActive,
    note: rule.note,
    createdAt: rule.createdAt.toISOString(),
    createdBy: rule.createdBy,
  };
}

export function toSalaryPeriodDto(period: PeriodRecord): SalaryPeriodDto {
  return {
    id: period.id,
    year: period.year,
    month: period.month,
    label: formatSalaryPeriod(period.year, period.month),
    payee: payeeOf(period),
    teacher: period.teacherProfile
      ? {
          profileId: period.teacherProfile.id,
          userId: period.teacherProfile.user.id,
          firstName: period.teacherProfile.user.firstName,
          lastName: period.teacherProfile.user.lastName,
          specialization: period.teacherProfile.specialization,
        }
      : null,
    employee: period.employee
      ? {
          id: period.employee.id,
          firstName: period.employee.firstName,
          lastName: period.employee.lastName,
          position: period.employee.position,
          department: period.employee.department,
          branchId: period.employee.branchId,
        }
      : null,
    salaryType: period.salaryType,
    lessonsCount: period.lessonsCount,
    studentsCount: period.studentsCount,
    groupRevenue: period.groupRevenue.toNumber(),
    baseAmount: period.baseAmount.toNumber(),
    lessonAmount: period.lessonAmount.toNumber(),
    studentAmount: period.studentAmount.toNumber(),
    percentageAmount: period.percentageAmount.toNumber(),
    commissionRate: period.commissionRate.toNumber(),
    modelBonus: period.modelBonus.toNumber(),
    bonus: period.bonus.toNumber(),
    penalty: period.penalty.toNumber(),
    totalAmount: period.totalAmount.toNumber(),
    paidAmount: period.paidAmount.toNumber(),
    remainingAmount: period.remainingAmount.toNumber(),
    status: period.status,
    note: period.note,
    calculatedAt: period.calculatedAt?.toISOString() ?? null,
    approvedAt: period.approvedAt?.toISOString() ?? null,
    approvedBy: period.approvedBy,
    lockedAt: period.lockedAt?.toISOString() ?? null,
    unlockedAt: period.unlockedAt?.toISOString() ?? null,
    unlockedBy: period.unlockedBy,
    unlockReason: period.unlockReason,
    kpiBonus: period.kpiBonus.toNumber(),
    kpiAchievement: period.kpiAchievement?.toNumber() ?? null,
    kpiDetails: (period.kpiDetails as KpiEvaluationDto | null) ?? null,
    warnings: Array.isArray(period.warnings) ? (period.warnings as string[]) : [],
    submittedAt: period.submittedAt?.toISOString() ?? null,
    submittedBy: period.submittedBy,
    rejectedAt: period.rejectedAt?.toISOString() ?? null,
    rejectedBy: period.rejectedBy,
    rejectReason: period.rejectReason,
    adjustments: period.adjustments.map((adjustment) => ({
      id: adjustment.id,
      type: adjustment.type,
      category: adjustment.category,
      amount: adjustment.amount.toNumber(),
      reason: adjustment.reason,
      date: toDateOnly(adjustment.date),
      createdAt: adjustment.createdAt.toISOString(),
      createdBy: adjustment.createdBy,
      approvedBy: adjustment.approvedBy,
      approvedAt: adjustment.approvedAt?.toISOString() ?? null,
      voidedAt: adjustment.voidedAt?.toISOString() ?? null,
      voidReason: adjustment.voidReason,
      voidedBy: adjustment.voidedBy,
    })),
    payments: period.payments.map((payment) => ({
      id: payment.id,
      amount: payment.amount.toNumber(),
      method: payment.method,
      paidAt: payment.paidAt.toISOString(),
      note: payment.note,
      kind: payment.kind,
      account: payment.account,
      createdBy: payment.createdBy,
    })),
  };
}
