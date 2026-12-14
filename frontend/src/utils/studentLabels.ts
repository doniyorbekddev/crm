import type { BadgeTone } from '@/components/ui/Badge';
import type { AttendanceStatus } from '@/types/attendance';
import type { DebtStatus, RetentionActionKind, RiskLevel, StudentLeaveReason, StudentStatus } from '@/types/student';

export const STUDENT_STATUS_ORDER: readonly StudentStatus[] = [
  'ACTIVE',
  'FROZEN',
  'COMPLETED',
  'GRADUATED',
  'ALUMNI',
  'DROPPED',
];

export const STUDENT_STATUS_LABELS: Record<StudentStatus, string> = {
  ACTIVE: 'O‘qimoqda',
  FROZEN: 'Muzlatilgan',
  COMPLETED: 'Yakunlagan',
  DROPPED: 'Tashlab ketgan',
  GRADUATED: 'Bitirgan',
  ALUMNI: 'Bitiruvchi (aloqada)',
};

export const STUDENT_STATUS_TONES: Record<StudentStatus, BadgeTone> = {
  ACTIVE: 'green',
  FROZEN: 'yellow',
  COMPLETED: 'blue',
  DROPPED: 'red',
  GRADUATED: 'purple',
  ALUMNI: 'blue',
};

/** Muzlatish / ketish sabablari — tartib: eng ko'p uchraydiganlari oldinda (backend `LEAVE_REASON_LABELS` bilan bir xil) */
export const LEAVE_REASON_ORDER: readonly StudentLeaveReason[] = [
  'SEASON',
  'STUDY_LOAD',
  'PRACTICE',
  'TRAVEL',
  'HEALTH',
  'MONEY',
  'DISTANCE',
  'SCHEDULE',
  'NOT_SATISFIED',
  'OTHER_CENTER',
  'OTHER',
];

export const LEAVE_REASON_LABELS: Record<StudentLeaveReason, string> = {
  SEASON: 'Qish / ob-havo',
  STUDY_LOAD: 'Maktab, olimpiada yoki imtihon',
  TRAVEL: 'Safar yoki boshqa joyga ketdi',
  HEALTH: 'Sog‘liq',
  MONEY: 'To‘lov imkoniyati yo‘q',
  DISTANCE: 'Uzoq / olib boradigan yo‘q',
  SCHEDULE: 'Dars vaqti to‘g‘ri kelmaydi',
  NOT_SATISFIED: 'O‘qish yoqmadi / natija ko‘rmadi',
  OTHER_CENTER: 'Boshqa markazga o‘tdi',
  PRACTICE: 'Amaliyot yoki ishga kirdi',
  OTHER: 'Boshqa sabab',
};

export const RETENTION_ACTION_ORDER: readonly RetentionActionKind[] = [
  'CALLED_PARENT',
  'TALKED_STUDENT',
  'EXTRA_LESSON',
  'GROUP_CHANGE',
  'PAYMENT_PLAN',
  'MEETING',
  'OTHER',
];

export const RETENTION_ACTION_LABELS: Record<RetentionActionKind, string> = {
  CALLED_PARENT: 'Ota-onaga qo‘ng‘iroq qilindi',
  TALKED_STUDENT: 'O‘quvchi bilan gaplashildi',
  EXTRA_LESSON: 'Qo‘shimcha dars belgilandi',
  GROUP_CHANGE: 'Guruh yoki vaqt o‘zgartirildi',
  PAYMENT_PLAN: 'To‘lov bo‘yicha kelishildi',
  MEETING: 'Uchrashuv o‘tkazildi',
  OTHER: 'Boshqa chora',
};

export const RISK_LEVEL_ORDER: readonly RiskLevel[] = ['CRITICAL', 'AT_RISK', 'ATTENTION', 'HEALTHY'];

export const RISK_LEVEL_LABELS: Record<RiskLevel, string> = {
  HEALTHY: 'Barqaror',
  ATTENTION: 'E‘tibor kerak',
  AT_RISK: 'Xavf ostida',
  CRITICAL: 'Kritik',
};

export const RISK_LEVEL_TONES: Record<RiskLevel, BadgeTone> = {
  HEALTHY: 'green',
  ATTENTION: 'blue',
  AT_RISK: 'yellow',
  CRITICAL: 'red',
};

export const DEBT_STATUS_LABELS: Record<DebtStatus, string> = {
  UNPAID: 'To‘lanmagan',
  PARTIAL: 'Qisman to‘langan',
  PAID: 'To‘langan',
};

export const DEBT_STATUS_TONES: Record<DebtStatus, BadgeTone> = {
  UNPAID: 'red',
  PARTIAL: 'yellow',
  PAID: 'green',
};

export const ATTENDANCE_STATUS_ORDER: readonly AttendanceStatus[] = ['PRESENT', 'LATE', 'EXCUSED', 'ABSENT'];

export const ATTENDANCE_STATUS_LABELS: Record<AttendanceStatus, string> = {
  PRESENT: 'Keldi',
  ABSENT: 'Kelmadi',
  LATE: 'Kechikdi',
  EXCUSED: 'Sababli',
};

export const ATTENDANCE_STATUS_TONES: Record<AttendanceStatus, BadgeTone> = {
  PRESENT: 'green',
  ABSENT: 'red',
  LATE: 'yellow',
  EXCUSED: 'blue',
};

/** Davomat tugmalari uchun ranglar — belgilangani to‘liq bo‘yaladi */
export const ATTENDANCE_BUTTON_CLASSES: Record<AttendanceStatus, string> = {
  PRESENT: 'bg-success-solid text-white border-success-solid',
  ABSENT: 'bg-danger-solid text-white border-danger-solid',
  LATE: 'bg-warning-solid text-white border-warning-solid',
  EXCUSED: 'bg-primary-solid text-white border-primary-solid',
};

export function fullName(person: { firstName: string; lastName: string }): string {
  return `${person.firstName} ${person.lastName}`.trim();
}
