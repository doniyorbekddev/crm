import type { AttendanceStatus, RetentionActionKind, RiskLevel, StudentLeaveReason, StudentStatus } from '../generated/prisma/client.js';

export const STUDENT_STATUS_LABELS: Record<StudentStatus, string> = {
  ACTIVE: 'O‘qimoqda',
  FROZEN: 'Muzlatilgan',
  COMPLETED: 'Yakunlagan',
  DROPPED: 'Tashlab ketgan',
  GRADUATED: 'Bitirgan',
  ALUMNI: 'Bitiruvchi (aloqada)',
};

export const STUDENT_STATUS_ORDER: readonly StudentStatus[] = [
  'ACTIVE',
  'FROZEN',
  'COMPLETED',
  'GRADUATED',
  'ALUMNI',
  'DROPPED',
];

export const RISK_LEVEL_LABELS: Record<RiskLevel, string> = {
  HEALTHY: 'Barqaror',
  ATTENTION: 'E‘tibor kerak',
  AT_RISK: 'Xavf ostida',
  CRITICAL: 'Kritik',
};

export const RISK_LEVEL_ORDER: readonly RiskLevel[] = ['CRITICAL', 'AT_RISK', 'ATTENTION', 'HEALTHY'];

export const ATTENDANCE_STATUS_LABELS: Record<AttendanceStatus, string> = {
  PRESENT: 'Keldi',
  ABSENT: 'Kelmadi',
  LATE: 'Kechikdi',
  EXCUSED: 'Sababli',
};

/** Muzlatish/ketish sababi (ro'yxatdan) — CRM 5.0, 3-bosqich */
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

export const LEAVE_REASONS = Object.keys(LEAVE_REASON_LABELS) as StudentLeaveReason[];

/** Xavfdagi o'quvchi bilan ko'rilgan chora */
export const RETENTION_ACTION_LABELS: Record<RetentionActionKind, string> = {
  CALLED_PARENT: 'Ota-onaga qo‘ng‘iroq qilindi',
  TALKED_STUDENT: 'O‘quvchi bilan gaplashildi',
  EXTRA_LESSON: 'Qo‘shimcha dars belgilandi',
  GROUP_CHANGE: 'Guruh yoki vaqt o‘zgartirildi',
  PAYMENT_PLAN: 'To‘lov bo‘yicha kelishildi',
  MEETING: 'Uchrashuv o‘tkazildi',
  OTHER: 'Boshqa chora',
};

export const RETENTION_ACTION_KINDS = Object.keys(RETENTION_ACTION_LABELS) as RetentionActionKind[];

/** 45 → "ST-000045" */
export function formatStudentNumber(value: number): string {
  return `ST-${String(value).padStart(6, '0')}`;
}
