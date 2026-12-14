import { prisma } from '../config/database.js';
import { PERMISSIONS } from '../config/permissions.js';
import { LEAVE_REASON_LABELS, RETENTION_ACTION_LABELS, RISK_LEVEL_LABELS, STUDENT_STATUS_LABELS, formatStudentNumber } from '../config/studentLabels.js';
import { Prisma } from '../generated/prisma/client.js';
import type { RetentionActionKind, RiskLevel, StudentLeaveReason, StudentStatus } from '../generated/prisma/client.js';
import type { AuthUser } from '../types/auth.js';
import { AppError } from '../utils/AppError.js';
import { addDays, businessDateString, businessMonthRange, startOfBusinessDay, startOfBusinessWeek } from '../utils/dates.js';
import type { ClientInfo } from '../utils/requestContext.js';
import type { RetentionActionInput } from '../validators/student.validator.js';
import { auditService } from './audit.service.js';
import { buildWhere, getStudentAccess } from './student.service.js';
import type { RiskSignal } from './studentRisk.service.js';
import { notificationService } from './notification.service.js';
import { monthlyReportService, type MonthlyReportDto } from './monthlyReport.service.js';

/**
 * O'quvchini saqlash (CRM 5.0, 3-bosqich):
 *  - haftalik "xavfdagi o'quvchilar" ro'yxati — har biri uchun chora yoziladi;
 *  - muzlatilgan/ketgan o'quvchining qaytish kuni — mas'ulga vazifa;
 *  - oylik chiqib ketish (muzlatish + ketish) — sabablari bilan.
 */

/** Haftalik ro'yxatga kiradigan darajalar */
const REVIEW_LEVELS: RiskLevel[] = ['CRITICAL', 'AT_RISK'];
/** Haftalik xabar dushanba shu soatdan keyin (o'quv markaz vaqti) */
const REVIEW_HOUR = 9;
/** Qaytish kuni vazifasi shu soatdan keyin yaratiladi */
const RETURN_TASK_HOUR = 9;
const HOUR_MS = 3_600_000;
const MAX_LIST = 300;

export interface RetentionActionDto {
  id: string;
  kind: RetentionActionKind;
  label: string;
  note: string | null;
  riskLevel: RiskLevel | null;
  createdAt: string;
  user: { id: string; name: string } | null;
}

export interface RetentionRowDto {
  student: { id: string; code: string; name: string; phone: string | null; parentPhone: string | null; status: StudentStatus };
  group: { id: string; name: string } | null;
  teacher: { id: string; name: string } | null;
  riskLevel: RiskLevel;
  healthScore: number | null;
  signals: RiskSignal[];
  lastAction: RetentionActionDto | null;
  /** Shu hafta (dushanbadan beri) chora yozilganmi */
  actedThisWeek: boolean;
}

export interface LeaveRowDto {
  student: { id: string; code: string; name: string; phone: string | null; parentPhone: string | null; status: StudentStatus };
  group: { id: string; name: string } | null;
  reason: StudentLeaveReason | null;
  reasonLabel: string | null;
  since: string | null;
  expectedReturnAt: string | null;
  /** Qaytish kuni keldi yoki o'tdi */
  returnDue: boolean;
}

export interface RetentionListDto {
  weekStart: string;
  totals: { critical: number; atRisk: number; pending: number; frozen: number; returnDue: number; withoutReturnDate: number };
  items: RetentionRowDto[];
  leaves: LeaveRowDto[];
}

export interface ChurnMonthDto {
  month: string;
  activeAtStart: number;
  left: number;
  frozen: number;
  dropped: number;
  returned: number;
  /** Chiqib ketish foizi: oy ichida ketgan/muzlatilgan ÷ oy boshidagi faollar */
  rate: number | null;
  reasons: Array<{ code: StudentLeaveReason | null; label: string; count: number }>;
}

const actionSelect = {
  id: true,
  kind: true,
  note: true,
  riskLevel: true,
  createdAt: true,
  user: { select: { id: true, firstName: true, lastName: true } },
} satisfies Prisma.RetentionActionSelect;

function toActionDto(row: Prisma.RetentionActionGetPayload<{ select: typeof actionSelect }>): RetentionActionDto {
  return {
    id: row.id,
    kind: row.kind,
    label: RETENTION_ACTION_LABELS[row.kind],
    note: row.note,
    riskLevel: row.riskLevel,
    createdAt: row.createdAt.toISOString(),
    user: row.user ? { id: row.user.id, name: `${row.user.firstName} ${row.user.lastName}` } : null,
  };
}

function signalsOf(value: Prisma.JsonValue | null): RiskSignal[] {
  return Array.isArray(value) ? (value as unknown as RiskSignal[]) : [];
}

function dayOf(value: Date | null): string | null {
  return value ? value.toISOString().slice(0, 10) : null;
}

/** "2026-03-01" → "01.03.2026" */
function dayUz(day: string): string {
  return `${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)}`;
}

const LEVEL_ORDER: Record<RiskLevel, number> = { CRITICAL: 0, AT_RISK: 1, ATTENTION: 2, HEALTHY: 3 };

/** Filialdagi o'quvchilarni boshqaradigan faol xodimlar (filial xodimi yoki barcha filiallarni ko'radigan) */
async function studentManagers(client: Prisma.TransactionClient | typeof prisma, branchId: string): Promise<string[]> {
  const users = await client.user.findMany({
    where: {
      status: 'ACTIVE',
      deletedAt: null,
      role: { permissions: { some: { permission: { key: PERMISSIONS.STUDENT_MANAGE } } } },
      OR: [{ branchId }, { role: { permissions: { some: { permission: { key: PERMISSIONS.BRANCH_VIEW_ALL } } } } }],
    },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
    take: 20,
  });
  return users.map((user) => user.id);
}

export const studentRetentionService = {
  /** Haftalik ro'yxat: xavfdagi faol o'quvchilar (o'qituvchi — faqat o'z guruhlari) va muzlatilgan/ketganlar */
  async list(actor: AuthUser, query: { pending?: boolean }, now: Date = new Date()): Promise<RetentionListDto> {
    const access = await getStudentAccess(actor);
    const visible = buildWhere(access, {});
    const weekStart = startOfBusinessWeek(now);
    const today = businessDateString(now);

    const students = await prisma.student.findMany({
      where: { ...visible, status: 'ACTIVE', riskLevel: { in: REVIEW_LEVELS } },
      take: MAX_LIST,
      orderBy: [{ healthScore: 'asc' }, { number: 'asc' }],
      select: {
        id: true,
        number: true,
        firstName: true,
        lastName: true,
        phone: true,
        parentPhone: true,
        status: true,
        riskLevel: true,
        healthScore: true,
        riskSignals: true,
        group: { select: { id: true, name: true, teacher: { select: { id: true, firstName: true, lastName: true } } } },
        retentionActions: { orderBy: { createdAt: 'desc' }, take: 1, select: actionSelect },
      },
    });

    const items: RetentionRowDto[] = students
      .map((student) => {
        const last = student.retentionActions[0] ?? null;
        return {
          student: {
            id: student.id,
            code: formatStudentNumber(student.number),
            name: `${student.firstName} ${student.lastName}`,
            phone: student.phone,
            parentPhone: student.parentPhone,
            status: student.status,
          },
          group: student.group ? { id: student.group.id, name: student.group.name } : null,
          teacher: student.group?.teacher ? { id: student.group.teacher.id, name: `${student.group.teacher.firstName} ${student.group.teacher.lastName}` } : null,
          riskLevel: student.riskLevel!,
          healthScore: student.healthScore,
          signals: signalsOf(student.riskSignals),
          lastAction: last ? toActionDto(last) : null,
          actedThisWeek: last !== null && last.createdAt >= weekStart,
        };
      })
      .sort((a, b) => LEVEL_ORDER[a.riskLevel] - LEVEL_ORDER[b.riskLevel] || Number(a.actedThisWeek) - Number(b.actedThisWeek));

    const leaveRows = await prisma.student.findMany({
      where: { ...visible, OR: [{ status: 'FROZEN' }, { status: 'DROPPED', expectedReturnAt: { not: null } }] },
      take: MAX_LIST,
      orderBy: [{ expectedReturnAt: { sort: 'asc', nulls: 'last' } }, { statusChangedAt: 'desc' }],
      select: {
        id: true,
        number: true,
        firstName: true,
        lastName: true,
        phone: true,
        parentPhone: true,
        status: true,
        statusChangedAt: true,
        leaveReason: true,
        expectedReturnAt: true,
        group: { select: { id: true, name: true } },
      },
    });
    const leaves: LeaveRowDto[] = leaveRows.map((row) => {
      const expected = dayOf(row.expectedReturnAt);
      return {
        student: {
          id: row.id,
          code: formatStudentNumber(row.number),
          name: `${row.firstName} ${row.lastName}`,
          phone: row.phone,
          parentPhone: row.parentPhone,
          status: row.status,
        },
        group: row.group,
        reason: row.leaveReason,
        reasonLabel: row.leaveReason ? LEAVE_REASON_LABELS[row.leaveReason] : null,
        since: row.statusChangedAt?.toISOString() ?? null,
        expectedReturnAt: expected,
        returnDue: expected !== null && expected <= today,
      };
    });

    const pending = items.filter((item) => !item.actedThisWeek).length;
    return {
      weekStart: businessDateString(weekStart),
      totals: {
        critical: items.filter((item) => item.riskLevel === 'CRITICAL').length,
        atRisk: items.filter((item) => item.riskLevel === 'AT_RISK').length,
        pending,
        frozen: leaves.filter((row) => row.student.status === 'FROZEN').length,
        returnDue: leaves.filter((row) => row.returnDue).length,
        withoutReturnDate: leaves.filter((row) => row.expectedReturnAt === null).length,
      },
      items: query.pending ? items.filter((item) => !item.actedThisWeek) : items,
      leaves,
    };
  },

  /** O'quvchi bilan ko'rilgan chora */
  async addAction(actor: AuthUser, studentId: string, input: RetentionActionInput, client: ClientInfo): Promise<RetentionActionDto> {
    const access = await getStudentAccess(actor);
    const student = await prisma.student.findFirst({ where: { ...buildWhere(access, {}), id: studentId }, select: { id: true, riskLevel: true } });
    if (!student) throw AppError.notFound('O‘quvchi topilmadi');
    const created = await prisma.$transaction(async (tx) => {
      const row = await tx.retentionAction.create({
        data: { studentId, userId: actor.id, kind: input.kind, note: input.note ?? null, riskLevel: student.riskLevel },
        select: actionSelect,
      });
      await auditService.recordInTransaction(tx, {
        userId: actor.id,
        action: 'student.retention_action',
        entityType: 'student',
        entityId: studentId,
        metadata: { kind: input.kind, riskLevel: student.riskLevel },
        ...client,
      });
      return row;
    });
    return toActionDto(created);
  },

  /** Oylik hisobot (ota-onaga ketadigan matn bilan) — xodim ko'rib chiqishi uchun */
  async monthlyReport(actor: AuthUser, studentId: string, month: string | undefined): Promise<MonthlyReportDto> {
    const access = await getStudentAccess(actor);
    const student = await prisma.student.findFirst({ where: { ...buildWhere(access, {}), id: studentId }, select: { id: true } });
    if (!student) throw AppError.notFound('O‘quvchi topilmadi');
    return monthlyReportService.build(studentId, month);
  },

  async actions(actor: AuthUser, studentId: string): Promise<RetentionActionDto[]> {
    const access = await getStudentAccess(actor);
    const student = await prisma.student.findFirst({ where: { ...buildWhere(access, {}), id: studentId }, select: { id: true } });
    if (!student) throw AppError.notFound('O‘quvchi topilmadi');
    const rows = await prisma.retentionAction.findMany({ where: { studentId }, orderBy: { createdAt: 'desc' }, take: 50, select: actionSelect });
    return rows.map(toActionDto);
  },

  /**
   * Oylik chiqib ketish: oy boshidagi faol o'quvchilar holat tarixidan tiklanadi (oy boshidagi holat —
   * undan oldingi oxirgi o'zgarish, bo'lmasa keyingi o'zgarishning "qaysi holatdan"i, bo'lmasa hozirgi holat).
   */
  async churn(actor: AuthUser, months = 6, now: Date = new Date()): Promise<ChurnMonthDto[]> {
    const access = await getStudentAccess(actor);
    const branchId = access.branch.canViewAll ? null : access.branch.branchId;
    const branchSql = branchId ? Prisma.sql`AND s."branchId" = ${branchId}` : Prisma.empty;
    const current = businessDateString(now);
    let year = Number(current.slice(0, 4));
    let month = Number(current.slice(5, 7));
    const list: Array<{ year: number; month: number }> = [];
    for (let index = 0; index < months; index += 1) {
      list.unshift({ year, month });
      month -= 1;
      if (month === 0) {
        month = 12;
        year -= 1;
      }
    }

    const result: ChurnMonthDto[] = [];
    for (const item of list) {
      const { start, end } = businessMonthRange(item.year, item.month);
      const [active] = await prisma.$queryRaw<Array<{ count: number }>>`
        SELECT count(*)::int AS "count"
        FROM "students" s
        WHERE s."createdAt" <= ${start}
          AND (s."deletedAt" IS NULL OR s."deletedAt" > ${start})
          ${branchSql}
          AND COALESCE(
            (SELECT c."toStatus" FROM "student_status_changes" c WHERE c."studentId" = s."id" AND c."changedAt" <= ${start} ORDER BY c."changedAt" DESC LIMIT 1),
            (SELECT c."fromStatus" FROM "student_status_changes" c WHERE c."studentId" = s."id" AND c."changedAt" > ${start} ORDER BY c."changedAt" ASC LIMIT 1),
            s."status"
          ) = 'ACTIVE'
      `;
      const changes = await prisma.$queryRaw<Array<{ studentId: string; fromStatus: StudentStatus; toStatus: StudentStatus; reasonCode: StudentLeaveReason | null }>>`
        SELECT c."studentId", c."fromStatus", c."toStatus", c."reasonCode"
        FROM "student_status_changes" c
        JOIN "students" s ON s."id" = c."studentId"
        WHERE c."changedAt" >= ${start} AND c."changedAt" < ${end} AND s."deletedAt" IS NULL ${branchSql}
        ORDER BY c."changedAt" ASC
      `;
      // Bir o'quvchi oy ichida bir marta sanaladi (oxirgi ketish holati bo'yicha)
      const leftBy = new Map<string, { toStatus: StudentStatus; reasonCode: StudentLeaveReason | null }>();
      const returned = new Set<string>();
      for (const change of changes) {
        if (change.fromStatus === 'ACTIVE' && (change.toStatus === 'FROZEN' || change.toStatus === 'DROPPED')) {
          leftBy.set(change.studentId, { toStatus: change.toStatus, reasonCode: change.reasonCode });
        }
        if ((change.fromStatus === 'FROZEN' || change.fromStatus === 'DROPPED') && change.toStatus === 'ACTIVE') returned.add(change.studentId);
      }
      const reasonCounts = new Map<StudentLeaveReason | null, number>();
      for (const entry of leftBy.values()) reasonCounts.set(entry.reasonCode, (reasonCounts.get(entry.reasonCode) ?? 0) + 1);
      const activeAtStart = active?.count ?? 0;
      const left = leftBy.size;
      result.push({
        month: `${item.year}-${String(item.month).padStart(2, '0')}`,
        activeAtStart,
        left,
        frozen: [...leftBy.values()].filter((entry) => entry.toStatus === 'FROZEN').length,
        dropped: [...leftBy.values()].filter((entry) => entry.toStatus === 'DROPPED').length,
        returned: returned.size,
        rate: activeAtStart > 0 ? Math.round((left / activeAtStart) * 1000) / 10 : null,
        reasons: [...reasonCounts.entries()]
          .map(([code, count]) => ({ code, label: code ? LEAVE_REASON_LABELS[code] : 'Sabab yozilmagan', count }))
          .sort((a, b) => b.count - a.count),
      });
    }
    return result;
  },

  /**
   * Qaytish kuni kelgan muzlatilgan/ketgan o'quvchilar — holatni o'zgartirgan xodimga (bo'lmasa filial
   * adminiga) "bog'laning" vazifasi. Kuniga bir marta, `dedupeKey` bilan (qaytish kuni o'zgarsa — yangi vazifa).
   */
  async createReturnTasks(now: Date = new Date()): Promise<number> {
    if (now.getTime() - startOfBusinessDay(now).getTime() < RETURN_TASK_HOUR * HOUR_MS) return 0;
    const todayColumn = new Date(`${businessDateString(now)}T00:00:00.000Z`);
    const due = await prisma.student.findMany({
      where: { deletedAt: null, status: { in: ['FROZEN', 'DROPPED'] }, expectedReturnAt: { lte: todayColumn } },
      take: 200,
      select: {
        id: true,
        number: true,
        firstName: true,
        lastName: true,
        phone: true,
        parentPhone: true,
        status: true,
        branchId: true,
        leaveReason: true,
        expectedReturnAt: true,
        statusChanges: {
          where: { toStatus: { in: ['FROZEN', 'DROPPED'] } },
          orderBy: { changedAt: 'desc' },
          take: 1,
          select: { changedBy: { select: { id: true, status: true, deletedAt: true } } },
        },
      },
    });
    if (due.length === 0) return 0;
    const keys = due.map((student) => `student-return:${student.id}:${dayOf(student.expectedReturnAt)}`);
    const existing = new Set((await prisma.task.findMany({ where: { dedupeKey: { in: keys } }, select: { dedupeKey: true } })).map((task) => task.dedupeKey));
    const dueAt = new Date(startOfBusinessDay(now).getTime() + 18 * HOUR_MS);

    let created = 0;
    for (const student of due) {
      const expected = dayOf(student.expectedReturnAt)!;
      const dedupeKey = `student-return:${student.id}:${expected}`;
      if (existing.has(dedupeKey)) continue;
      const changer = student.statusChanges[0]?.changedBy;
      const assigneeId = changer && changer.status === 'ACTIVE' && !changer.deletedAt ? changer.id : (await studentManagers(prisma, student.branchId))[0];
      if (!assigneeId) continue;
      const name = `${student.firstName} ${student.lastName}`;
      const contacts = [student.phone ? `o‘quvchi ${student.phone}` : null, student.parentPhone ? `ota-ona ${student.parentPhone}` : null].filter(Boolean).join(', ');
      await prisma.$transaction(async (tx) => {
        const task = await tx.task.create({
          data: {
            title: `Qaytish kuni: ${name} — bog‘laning`.slice(0, 200),
            description: [
              `${STUDENT_STATUS_LABELS[student.status]} (${formatStudentNumber(student.number)}).`,
              student.leaveReason ? `Sabab: ${LEAVE_REASON_LABELS[student.leaveReason]}.` : null,
              `Kutilgan qaytish: ${dayUz(expected)}.`,
              contacts ? `Telefon: ${contacts}.` : null,
              'Qaytsa — holatini «O‘qimoqda»ga o‘zgartiring; qaytmasa — yangi sana belgilang.',
            ]
              .filter(Boolean)
              .join(' ')
              .slice(0, 2000),
            assigneeId,
            dueAt,
            priority: 'HIGH',
            entityType: 'student',
            entityId: student.id,
            link: `/students/${student.id}`,
            source: 'AUTOMATION',
            dedupeKey,
            assignments: { create: { fromUserId: null, toUserId: assigneeId, changedById: null } },
          },
          select: { id: true, title: true },
        });
        await notificationService.createInTransaction(tx, {
          userId: assigneeId,
          type: 'TASK_UPDATE',
          title: 'Sizga vazifa berildi',
          message: task.title,
          entityType: 'task',
          entityId: task.id,
          actionUrl: '/tasks',
          dedupeKey: `task:${task.id}:assigned:${assigneeId}`,
        });
      });
      created += 1;
    }
    return created;
  },

  /**
   * Dushanba ertalab: har o'qituvchiga o'z guruhlaridagi xavfdagi o'quvchilar, o'quvchilarni boshqaradigan
   * xodimlarga — filial bo'yicha umumiy son. Haftada bir marta (`dedupeKey`).
   */
  async sendWeeklyReview(now: Date = new Date()): Promise<{ teachers: number; managers: number }> {
    const weekStart = startOfBusinessWeek(now);
    if (now.getTime() - weekStart.getTime() < REVIEW_HOUR * HOUR_MS || now.getTime() >= addDays(weekStart, 1).getTime()) {
      return { teachers: 0, managers: 0 };
    }
    const week = businessDateString(weekStart);
    const students = await prisma.student.findMany({
      where: { deletedAt: null, status: 'ACTIVE', riskLevel: { in: REVIEW_LEVELS } },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        branchId: true,
        riskLevel: true,
        riskSignals: true,
        group: { select: { name: true, teacherId: true } },
      },
    });
    if (students.length === 0) return { teachers: 0, managers: 0 };

    const byTeacher = new Map<string, typeof students>();
    const byBranch = new Map<string, typeof students>();
    for (const student of students) {
      if (student.group?.teacherId) byTeacher.set(student.group.teacherId, [...(byTeacher.get(student.group.teacherId) ?? []), student]);
      byBranch.set(student.branchId, [...(byBranch.get(student.branchId) ?? []), student]);
    }
    const line = (student: (typeof students)[number]) => {
      const reasons = signalsOf(student.riskSignals)
        .filter((signal) => signal.active)
        .map((signal) => `${signal.label.toLowerCase()} ${signal.value}`)
        .join(', ');
      return `• ${student.firstName} ${student.lastName}${student.group ? ` (${student.group.name})` : ''} — ${RISK_LEVEL_LABELS[student.riskLevel!].toLowerCase()}${reasons ? `: ${reasons}` : ''}`;
    };
    const count = (list: typeof students) => {
      const critical = list.filter((student) => student.riskLevel === 'CRITICAL').length;
      return `${list.length} ta (kritik ${critical})`;
    };

    let teachers = 0;
    let managers = 0;
    await prisma.$transaction(async (tx) => {
      for (const [teacherId, list] of byTeacher) {
        const shown = list.slice(0, 15);
        await notificationService.createInTransaction(tx, {
          userId: teacherId,
          type: 'RETENTION_REVIEW',
          title: `Xavfdagi o‘quvchilaringiz: ${count(list)}`,
          message: [...shown.map(line), list.length > shown.length ? `… yana ${list.length - shown.length} ta` : null, 'Har biri bilan gaplashib, «Xavfdagi o‘quvchilar» sahifasida chorani yozing.']
            .filter(Boolean)
            .join('\n'),
          actionUrl: '/retention',
          dedupeKey: `retention-review:${week}:t:${teacherId}`,
        });
        teachers += 1;
      }
      const notified = new Set<string>();
      for (const [branchId, list] of byBranch) {
        for (const userId of await studentManagers(tx, branchId)) {
          if (notified.has(userId)) continue;
          notified.add(userId);
          // Barcha filiallarni ko'radigan rahbarga — umumiy son (har filial alohida emas)
          const scoped = byBranch.size > 1 ? students : list;
          const withoutTeacher = scoped.filter((student) => !student.group?.teacherId).length;
          await notificationService.createInTransaction(tx, {
            userId,
            type: 'RETENTION_REVIEW',
            title: `Bu hafta xavfdagi o‘quvchilar: ${count(scoped)}`,
            message: [
              ...scoped.slice(0, 10).map(line),
              scoped.length > 10 ? `… yana ${scoped.length - 10} ta` : null,
              withoutTeacher > 0 ? `${withoutTeacher} tasining guruhi yoki o‘qituvchisi yo‘q — choralarni o‘zingiz yozing.` : null,
              'O‘qituvchilarga ham ro‘yxat yuborildi. Choralar «Xavfdagi o‘quvchilar» sahifasida ko‘rinadi.',
            ]
              .filter(Boolean)
              .join('\n'),
            actionUrl: '/retention',
            dedupeKey: `retention-review:${week}:m:${userId}`,
          });
          managers += 1;
        }
      }
    });
    return { teachers, managers };
  },
};
