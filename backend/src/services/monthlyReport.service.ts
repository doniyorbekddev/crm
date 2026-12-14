import { prisma } from '../config/database.js';
import { env } from '../config/env.js';
import { formatStudentNumber } from '../config/studentLabels.js';
import { MONTH_NAMES } from '../telegram/format.js';
import { AppError } from '../utils/AppError.js';
import { periodKeyOf } from '../utils/billingLedger.js';
import type { ChargeStatus } from '../utils/billingLedger.js';
import { businessDateString, businessMonthRange } from '../utils/dates.js';
import { moneyUz } from '../utils/money.js';
import { ledgerOf, loadLedgerInputs } from './billingLedger.service.js';
import { scheduleDueStats } from './paymentSchedule.service.js';
import { notifyMonthlyReport } from './studentNotify.service.js';

/**
 * Ota-onaga oylik hisobot (CRM 5.0, 3-bosqich): o'tgan oy davomati, natijasi va to'lov holati.
 * Faqat mavjud ma'lumotdan quriladi — imtihon yoki vazifa bo'lmagan bo'lsa, o'sha qator chiqmaydi.
 * Har oyning 1–3-kunlari, soat 10:00 dan keyin (o'quv markaz vaqti) yuboriladi; `dedupeKey` bilan bir marta.
 */

const SEND_HOUR = 10;
/** Server shu kunlar ichida ishga tushsa ham hisobot ketadi */
const SEND_DAYS = 3;

export interface MonthlyReportDto {
  student: { id: string; code: string; fullName: string; groupName: string | null; courseName: string };
  month: { key: string; label: string };
  attendance: { present: number; late: number; excused: number; absent: number; total: number; rate: number | null };
  results: { examAverage: number | null; exams: Array<{ title: string; percentage: number }>; homework: { total: number; submitted: number } };
  payment: {
    /** Shu oy uchun yozilgan to'lov (jadval bo'lmasa — null) */
    charge: number | null;
    paid: number | null;
    remaining: number | null;
    status: ChargeStatus | null;
    /** Hozirgi muddati o'tgan qarz (barcha oylar) va keyingi to'lov kuni */
    dueTotal: number;
    nextDueDate: string | null;
  };
  /** Telegram va ilova uchun qisqa matn */
  lines: string[];
}

/** "2026-11" → oy ma'lumotlari; kelajakdagi yoki joriy oy rad etiladi (hisobot tugagan oy uchun) */
export function resolveReportMonth(key: string | undefined, now: Date = new Date()): { year: number; month: number; key: string } {
  const today = businessDateString(now);
  let year: number;
  let month: number;
  if (key) {
    if (!/^\d{4}-\d{2}$/.test(key)) throw AppError.unprocessable('Oy formati: 2026-11');
    year = Number(key.slice(0, 4));
    month = Number(key.slice(5, 7));
    if (month < 1 || month > 12) throw AppError.unprocessable('Oy formati: 2026-11');
  } else {
    year = Number(today.slice(0, 4));
    month = Number(today.slice(5, 7)) - 1;
    if (month === 0) {
      month = 12;
      year -= 1;
    }
  }
  const resolved = periodKeyOf(year, month);
  if (resolved >= today.slice(0, 7)) throw AppError.unprocessable('Hisobot faqat tugagan oy uchun');
  return { year, month, key: resolved };
}

function percent(part: number, total: number): number | null {
  return total === 0 ? null : Math.round((part / total) * 100);
}

function dayUz(day: string): string {
  return `${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)}`;
}

/** Ota-onaga yumshoq ohangdagi qisqa matn */
export function monthlyReportLines(report: Omit<MonthlyReportDto, 'lines'>): string[] {
  const lines: string[] = [];
  const { attendance, results, payment } = report;
  if (attendance.total > 0) {
    const missed = attendance.absent > 0 ? `, ${attendance.absent} ta darsga kelmadi` : ', barcha darslarga keldi';
    lines.push(`📚 Davomat: ${attendance.total} ta darsdan ${attendance.present + attendance.late + attendance.excused} tasida qatnashdi (${attendance.rate}%)${attendance.absent > 0 ? missed : ''}.`);
    if (attendance.late > 0) lines.push(`⏰ ${attendance.late} marta kechikib keldi.`);
  } else {
    lines.push('📚 Davomat: bu oy belgilangan dars yo‘q.');
  }
  if (results.examAverage !== null) lines.push(`🎯 Imtihonlar: ${results.exams.length} ta, o‘rtacha ${results.examAverage}%.`);
  if (results.homework.total > 0) lines.push(`📝 Uy vazifasi: ${results.homework.total} tadan ${results.homework.submitted} tasi topshirildi.`);
  if (payment.charge !== null && payment.charge > 0) {
    lines.push(
      payment.remaining === 0
        ? `💳 ${report.month.label} uchun to‘lov: ${moneyUz(payment.charge)} — to‘liq to‘langan. Rahmat!`
        : `💳 ${report.month.label} uchun to‘lov: ${moneyUz(payment.charge)}, to‘langan ${moneyUz(payment.paid ?? 0)}, qoldiq ${moneyUz(payment.remaining ?? 0)}.`,
    );
  }
  if (payment.dueTotal > 0 && payment.dueTotal !== payment.remaining) lines.push(`Jami muddati o‘tgan to‘lov: ${moneyUz(payment.dueTotal)}.`);
  if (payment.nextDueDate) lines.push(`Keyingi to‘lov kuni: ${dayUz(payment.nextDueDate)}.`);
  if (attendance.absent >= 3) lines.push('Darslarni ko‘p qoldirgan — sababini o‘qituvchi bilan birga hal qilish tavsiya etiladi.');
  return lines;
}

export const monthlyReportService = {
  async build(studentId: string, monthKey: string | undefined, now: Date = new Date()): Promise<MonthlyReportDto> {
    const period = resolveReportMonth(monthKey, now);
    const student = await prisma.student.findFirst({
      where: { id: studentId, deletedAt: null },
      select: { id: true, number: true, firstName: true, lastName: true, group: { select: { name: true } }, course: { select: { name: true } } },
    });
    if (!student) throw AppError.notFound('O‘quvchi topilmadi');

    const { start, end } = businessMonthRange(period.year, period.month);
    const firstDay = new Date(`${period.key}-01T00:00:00.000Z`);
    const nextMonth = period.month === 12 ? periodKeyOf(period.year + 1, 1) : periodKeyOf(period.year, period.month + 1);
    const nextFirstDay = new Date(`${nextMonth}-01T00:00:00.000Z`);

    const attendanceRows = await prisma.attendance.groupBy({
      by: ['status'],
      where: { studentId, date: { gte: firstDay, lt: nextFirstDay } },
      _count: { _all: true },
    });
    const countOf = (status: string) => attendanceRows.find((row) => row.status === status)?._count._all ?? 0;
    const attendance = { present: countOf('PRESENT'), late: countOf('LATE'), excused: countOf('EXCUSED'), absent: countOf('ABSENT'), total: 0, rate: null as number | null };
    attendance.total = attendance.present + attendance.late + attendance.excused + attendance.absent;
    attendance.rate = percent(attendance.present + attendance.late + attendance.excused, attendance.total);

    const exams = await prisma.examResult.findMany({
      where: { studentId, exam: { status: { not: 'CANCELLED' }, date: { gte: firstDay, lt: nextFirstDay } } },
      orderBy: { exam: { date: 'asc' } },
      select: { percentage: true, exam: { select: { title: true } } },
    });
    const homework = await prisma.homeworkSubmission.groupBy({
      by: ['status'],
      where: { studentId, homework: { status: { not: 'DRAFT' }, deadline: { gte: start, lt: end } } },
      _count: { _all: true },
    });
    const homeworkTotal = homework.reduce((sum, row) => sum + row._count._all, 0);
    const homeworkSubmitted = homework.filter((row) => row.status === 'SUBMITTED' || row.status === 'LATE' || row.status === 'GRADED').reduce((sum, row) => sum + row._count._all, 0);

    const inputs = (await loadLedgerInputs(prisma, [studentId])).get(studentId)!;
    const ledgerMonth = inputs.installments.length > 0 ? ledgerOf(inputs).months.find((item) => item.key === period.key) : undefined;
    const due = (await scheduleDueStats(now, [studentId])).get(studentId);

    const base: Omit<MonthlyReportDto, 'lines'> = {
      student: {
        id: student.id,
        code: formatStudentNumber(student.number),
        fullName: `${student.firstName} ${student.lastName}`,
        groupName: student.group?.name ?? null,
        courseName: student.course.name,
      },
      month: { key: period.key, label: `${MONTH_NAMES[period.month - 1]} ${period.year}` },
      attendance,
      results: {
        examAverage: exams.length > 0 ? Math.round(exams.reduce((sum, row) => sum + row.percentage, 0) / exams.length) : null,
        exams: exams.map((row) => ({ title: row.exam.title, percentage: row.percentage })),
        homework: { total: homeworkTotal, submitted: homeworkSubmitted },
      },
      payment: {
        charge: ledgerMonth ? ledgerMonth.charge : null,
        paid: ledgerMonth ? ledgerMonth.paid : null,
        remaining: ledgerMonth ? ledgerMonth.remaining : null,
        status: ledgerMonth ? ledgerMonth.status : null,
        dueTotal: due?.overdueAmount ?? 0,
        nextDueDate: due?.nextDueDate ?? null,
      },
    };
    return { ...base, lines: monthlyReportLines(base) };
  },
};

/** O'quv markaz vaqtida oyning 1–3-kuni, 10:00 dan keyinmi */
export function isMonthlyReportTime(now: Date): boolean {
  const local = new Date(now.getTime() + env.APP_UTC_OFFSET_MINUTES * 60_000);
  return local.getUTCDate() <= SEND_DAYS && (local.getUTCDate() > 1 || local.getUTCHours() >= SEND_HOUR);
}

/**
 * O'tgan oy hisobotlari: faol (yoki shu oy ichida muzlatilgan) o'quvchilar, kimgadir yetadigan bo'lsa —
 * ota-ona/o'quvchi Telegrami yoki kabinet hisobi bor. Allaqachon yuborilganlar qayta qurilmaydi.
 */
export async function sendMonthlyReports(now: Date = new Date()): Promise<{ students: number; notified: number }> {
  const period = resolveReportMonth(undefined, now);
  const linked = { verifiedAt: { not: null }, isActive: true } as const;
  const students = await prisma.student.findMany({
    where: {
      deletedAt: null,
      status: 'ACTIVE',
      OR: [
        { userId: { not: null } },
        { telegramLinks: { some: linked } },
        { parents: { some: { parent: { OR: [{ userId: { not: null } }, { telegramLinks: { some: linked } }] } } } },
      ],
    },
    select: { id: true },
  });
  if (students.length === 0) return { students: 0, notified: 0 };

  const pattern = `monthly-report:%:${period.key}:%`;
  const sentRows = await prisma.$queryRaw<Array<{ studentId: string }>>`
    SELECT DISTINCT split_part("dedupeKey", ':', 2) AS "studentId" FROM "notifications" WHERE "dedupeKey" LIKE ${pattern}
    UNION
    SELECT DISTINCT split_part("dedupeKey", ':', 2) AS "studentId" FROM "notification_deliveries" WHERE "dedupeKey" LIKE ${pattern}
  `;
  const sent = new Set(sentRows.map((row) => row.studentId));

  let notified = 0;
  for (const { id } of students) {
    if (sent.has(id)) continue;
    const report = await monthlyReportService.build(id, period.key, now);
    notified += await prisma.$transaction((tx) =>
      notifyMonthlyReport(tx, { studentId: id, month: period.key, monthLabel: report.month.label, studentName: report.student.fullName, lines: report.lines }),
    );
  }
  return { students: students.length, notified };
}
