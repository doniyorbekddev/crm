import { prisma } from '../config/database.js';
import { env } from '../config/env.js';
import { notifyStudentAudience } from './studentNotify.service.js';
import { PERMISSIONS } from '../config/permissions.js';
import type { PermissionKey } from '../config/permissions.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { AutomationAudience, AutomationSchedule, AutomationTrigger, Prisma } from '../generated/prisma/client.js';
import { actionSchema, computeNextRun, conditionsSchema, evaluateTrigger, isBuilderTrigger, ownerOf, runActions } from './automationBuilder.js';
import type { BuilderAction, BuilderRuleInput } from './automationBuilder.js';
import type { AuthUser } from '../types/auth.js';
import { AppError } from '../utils/AppError.js';
import { businessDateString, startOfBusinessDay } from '../utils/dates.js';
import { logger } from '../utils/logger.js';
import { moneyUz } from '../utils/money.js';
import type { ClientInfo } from '../utils/requestContext.js';
import { auditService } from './audit.service.js';
import { notificationService } from './notification.service.js';
import { scheduleDueStats } from './paymentSchedule.service.js';
import { ledgerOf, loadLedgerInputs } from './billingLedger.service.js';
import { daysBetween } from '../utils/paymentSchedule.js';

/**
 * Avtomatlashtirish dvigateli: "shart bo'lsa — xabar bering".
 *
 * Tamoyillar:
 *  - **Takror xabar yo'q:** har bir bildirishnoma `dedupeKey` bilan yuboriladi (kalitda sana bor),
 *    shuning uchun qoida har 30 daqiqada ishlasa ham odam kuniga bir marta xabar oladi.
 *  - **Yangi kod emas, mavjud yo'l:** xabar mavjud `notificationService` orqali ketadi — demak
 *    Telegramga yetkazish navbati ham avtomatik ishlaydi.
 *  - **Har yurish yoziladi:** `AutomationRun` da nechta holat topilgani, nechta xabar ketgani va
 *    xatolik bo'lsa sababi qoladi — "nega xabar kelmadi?" degan savolga javob shu yerda.
 *  - **Sozlanadi:** qoidani o'chirib qo'yish yoki parametrini (masalan 2 marta emas, 3 marta)
 *    o'zgartirish mumkin; kod o'zgarmaydi.
 *  - **Xodimga yig'ma, oilaga aniq:** xodimga har bir holat uchun alohida xabar yuborilmaydi —
 *    kuniga bitta yig'ma xabar boradi ("112 o'quvchida muddati o'tgan to'lov bor"), aks holda
 *    bildirishnomalar ro'yxati foydasiz bo'lib qoladi. O'quvchi yoki ota-onaga esa aynan o'ziga
 *    tegishli xabar boradi.
 */

const DAY_MS = 86_400_000;

export interface AutomationRuleDto {
  id: string;
  key: string;
  name: string;
  description: string | null;
  trigger: AutomationTrigger;
  audience: AutomationAudience;
  params: Record<string, number>;
  isActive: boolean;
  lastRunAt: string | null;
  lastMatched: number;
  /** TZ §51 quruvchi: admin yaratgan qoida */
  isCustom: boolean;
  conditions: Record<string, unknown> | null;
  actions: BuilderAction[] | null;
  schedule: AutomationSchedule | null;
  scheduleHour: number | null;
  scheduleWeekday: number | null;
  nextRunAt: string | null;
}

export interface AutomationRunDto {
  id: string;
  ruleKey: string;
  ruleName: string;
  startedAt: string;
  durationMs: number | null;
  matched: number;
  notified: number;
  skipped: number;
  error: string | null;
}

const ruleSelect = {
  id: true,
  key: true,
  name: true,
  description: true,
  trigger: true,
  audience: true,
  params: true,
  isActive: true,
  lastRunAt: true,
  lastMatched: true,
  isCustom: true,
  conditions: true,
  actions: true,
  schedule: true,
  scheduleHour: true,
  scheduleWeekday: true,
  nextRunAt: true,
  createdById: true,
} satisfies Prisma.AutomationRuleSelect;

type RuleRecord = Prisma.AutomationRuleGetPayload<{ select: typeof ruleSelect }>;

function toRuleDto(record: RuleRecord): AutomationRuleDto {
  return {
    id: record.id,
    key: record.key,
    name: record.name,
    description: record.description,
    trigger: record.trigger,
    audience: record.audience,
    params: (record.params ?? {}) as Record<string, number>,
    isActive: record.isActive,
    lastRunAt: record.lastRunAt?.toISOString() ?? null,
    lastMatched: record.lastMatched,
    isCustom: record.isCustom,
    conditions: (record.conditions as Record<string, unknown> | null) ?? null,
    actions: (record.actions as BuilderAction[] | null) ?? null,
    schedule: record.schedule,
    scheduleHour: record.scheduleHour,
    scheduleWeekday: record.scheduleWeekday,
    nextRunAt: record.nextRunAt?.toISOString() ?? null,
  };
}

function paramOf(rule: RuleRecord, key: string, fallback: number): number {
  const params = (rule.params ?? {}) as Record<string, unknown>;
  const value = params[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Qoida qaysi ruxsatli xodimlarga xabar beradi */
const STAFF_PERMISSION: Record<AutomationTrigger, PermissionKey> = {
  STUDENT_ABSENT_STREAK: PERMISSIONS.ATTENDANCE_VIEW,
  PAYMENT_DUE_SOON: PERMISSIONS.DEBT_VIEW,
  PAYMENT_OVERDUE: PERMISSIONS.DEBT_VIEW,
  STUDENT_RISK_CRITICAL: PERMISSIONS.STUDENT_VIEW,
  FOLLOWUP_OVERDUE: PERMISSIONS.FOLLOWUP_VIEW,
  STOCK_BELOW_MIN: PERMISSIONS.INVENTORY_VIEW,
  CERTIFICATE_ELIGIBLE: PERMISSIONS.STUDENT_MANAGE,
  // Akademik triggerlar — faqat maxsus (quruvchi) qoidalarda, amallar o'zi auditoriyani belgilaydi
  HOMEWORK_COMPLETION_LOW: PERMISSIONS.STUDENT_VIEW,
  EXAM_SCORE_LOW: PERMISSIONS.STUDENT_VIEW,
  MASTERY_LOW: PERMISSIONS.STUDENT_VIEW,
  NO_LOGIN_DAYS: PERMISSIONS.STUDENT_VIEW,
  NO_SUBMISSION_DAYS: PERMISSIONS.STUDENT_VIEW,
};

async function staffIdsFor(permission: PermissionKey): Promise<string[]> {
  const users = await prisma.user.findMany({
    where: { deletedAt: null, status: 'ACTIVE', role: { permissions: { some: { permission: { key: permission } } } } },
    select: { id: true },
  });
  return users.map((user) => user.id);
}

interface RuleOutcome {
  matched: number;
  notified: number;
  skipped: number;
  actionsDone?: number;
}

/** TZ §50–51: maxsus qoida — trigger → shart → amallar (quruvchi moduli orqali) */
async function runCustom(rule: RuleRecord, now: Date): Promise<RuleOutcome> {
  if (!isBuilderTrigger(rule.trigger)) return { matched: 0, notified: 0, skipped: 0 };
  const conditions = conditionsSchema.safeParse(rule.conditions ?? {});
  const actions = z.array(actionSchema).safeParse(rule.actions ?? []);
  if (!conditions.success || !actions.success) throw new Error('Qoida sozlamasi noto‘g‘ri (shart yoki amal)');
  const subjects = await evaluateTrigger(rule.trigger, conditions.data, now);
  const outcome = await runActions(rule, actions.data, subjects, await ownerOf(rule.createdById), now);
  return { matched: subjects.length, notified: outcome.notified, skipped: 0, actionsDone: outcome.actionsDone };
}

/** Bitta xabarni kerakli odamlarga yuboradi va nechtasi yangi ekanini qaytaradi */
async function notify(
  tx: Prisma.TransactionClient,
  params: {
    userIds: string[];
    type: 'SYSTEM' | 'DEBT_REMINDER' | 'FOLLOW_UP_OVERDUE' | 'CHILD_ABSENT' | 'PAYMENT_DUE_SOON';
    title: string;
    message: string;
    entityType: string;
    entityId: string;
    dedupeKey: string;
  },
): Promise<number> {
  if (params.userIds.length === 0) return 0;
  const before = await tx.notification.count({ where: { dedupeKey: { startsWith: params.dedupeKey } } });
  await notificationService.createManyInTransaction(
    tx,
    params.userIds.map((userId) => ({
      userId,
      type: params.type,
      title: params.title,
      message: params.message,
      entityType: params.entityType,
      entityId: params.entityId,
      dedupeKey: `${params.dedupeKey}:${userId}`,
    })),
  );
  const after = await tx.notification.count({ where: { dedupeKey: { startsWith: params.dedupeKey } } });
  return after - before;
}

/** Ketma-ket kelmaganlar: oxirgi belgilangan darslardan boshlab sanaladi */
async function runAbsentStreak(rule: RuleRecord, now: Date): Promise<RuleOutcome> {
  const needed = Math.max(2, Math.round(paramOf(rule, 'absences', 2)));
  const since = new Date(now.getTime() - 30 * DAY_MS);
  const rows = await prisma.attendance.findMany({
    where: { date: { gte: since }, student: { deletedAt: null, status: 'ACTIVE' } },
    select: { studentId: true, date: true, status: true, student: { select: { firstName: true, lastName: true, userId: true } } },
    orderBy: [{ studentId: 'asc' }, { date: 'desc' }],
  });

  // Har o'quvchi uchun oxiridan boshlab ketma-ket "yo'q" larni sanaymiz
  const streaks = new Map<string, { count: number; name: string; done: boolean }>();
  for (const row of rows) {
    const current = streaks.get(row.studentId) ?? {
      count: 0,
      name: `${row.student.firstName} ${row.student.lastName}`,
      done: false,
    };
    if (current.done) continue;
    if (row.status === 'ABSENT') current.count += 1;
    else current.done = true;
    streaks.set(row.studentId, current);
  }

  const matched = [...streaks.entries()].filter(([, value]) => value.count >= needed);
  if (matched.length === 0) return { matched: 0, notified: 0, skipped: 0 };

  const date = businessDateString(now);
  let notified = 0;

  if (rule.audience === 'STAFF') {
    const staff = await staffIdsFor(STAFF_PERMISSION.STUDENT_ABSENT_STREAK);
    const names = matched.slice(0, 3).map(([, value]) => value.name).join(', ');
    notified = await prisma.$transaction((tx) =>
      notify(tx, {
        userIds: staff,
        type: 'CHILD_ABSENT',
        title: matched.length === 1 ? 'Ketma-ket darsga kelmagan o‘quvchi' : 'Ketma-ket darsga kelmaganlar',
        message:
          matched.length === 1
            ? `${names} ketma-ket ${matched[0]![1].count} marta darsga kelmadi.`
            : `${matched.length} o‘quvchi ketma-ket ${needed}+ marta darsga kelmadi: ${names}${matched.length > 3 ? '…' : ''}`,
        entityType: 'student',
        entityId: matched[0]![0],
        dedupeKey: `automation:${rule.key}:${date}`,
      }),
    );
  } else {
    // O'quvchi yoki ota-onaga — ilova ichida va Telegramda (kabinet hisobi shart emas)
    const audience = rule.audience === 'PARENT' ? 'PARENT' : 'STUDENT';
    for (const [studentId, value] of matched) {
      await prisma.$transaction(async (tx) => {
        notified += await notifyStudentAudience(tx, {
          studentId,
          audience,
          type: 'CHILD_ABSENT',
          title: audience === 'PARENT' ? 'Farzandingiz darsga kelmadi' : 'Darslarni qoldiryapsiz',
          message: `${value.name} ketma-ket ${value.count} marta darsga kelmadi.`,
          entityType: 'student',
          entityId: studentId,
          dedupeKey: `automation:${rule.key}:${studentId}:${date}`,
        });
      });
    }
  }

  return { matched: matched.length, notified, skipped: 0 };
}

type ReminderStage = 'before' | 'due' | 'late1' | 'late7';

/** Bir o'quvchiga bir kunda bitta xabar — eng shoshilinchi */
const STAGE_PRIORITY: Record<ReminderStage, number> = { late7: 0, late1: 1, due: 2, before: 3 };

/**
 * Oilaga to'lov eslatmasi jadvali (CRM 5.0, 1-bosqich): to'lov kunidan `daysBefore` kun oldin, to'lov kuni,
 * 1 kun va 7 kun kechikkanda — har biri bir marta (har kuni emas). Kalit oy to'lov kuniga bog'langan, shuning uchun
 * qoida kuniga necha marta ishlasa ham har bosqich bir marta yuboriladi.
 */
async function runFamilyPaymentCadence(rule: RuleRecord, now: Date): Promise<RuleOutcome> {
  const daysBefore = Math.min(Math.max(1, Math.round(paramOf(rule, 'daysBefore', 3))), 14);
  // Oilaga tunda xabar ketmasin: faqat o'quv markaz vaqti bilan `sendHour` (standart 10:00) dan 20:00 gacha
  const sendHour = Math.min(Math.max(0, Math.round(paramOf(rule, 'sendHour', 10))), 19);
  const localHour = new Date(now.getTime() + env.APP_UTC_OFFSET_MINUTES * 60_000).getUTCHours();
  if (localHour < sendHour || localHour >= 20) return { matched: 0, notified: 0, skipped: 0 };
  const today = businessDateString(now);
  const students = await prisma.student.findMany({
    where: { deletedAt: null, status: { in: ['ACTIVE', 'FROZEN'] }, installments: { some: { cancelledAt: null } } },
    select: { id: true, firstName: true, lastName: true, status: true },
  });
  if (students.length === 0) return { matched: 0, notified: 0, skipped: 0 };
  const inputs = await loadLedgerInputs(
    prisma,
    students.map((student) => student.id),
  );

  const audience = rule.audience === 'STUDENT' ? 'STUDENT' : 'PARENT';
  let matched = 0;
  let notified = 0;
  for (const student of students) {
    const studentInputs = inputs.get(student.id);
    if (!studentInputs) continue;
    let pick: { stage: ReminderStage; dueDate: string; amount: number } | null = null;
    let overdueTotal = 0;
    for (const item of ledgerOf(studentInputs).installments) {
      if (item.remaining <= 0) continue;
      const diff = daysBetween(item.row.dueDate, today);
      if (diff > 0) overdueTotal += item.remaining;
      const stage: ReminderStage | null = diff === -daysBefore ? 'before' : diff === 0 ? 'due' : diff === 1 ? 'late1' : diff === 7 ? 'late7' : null;
      // Muzlatilgan o'quvchiga faqat kechikkan qarz haqida
      if (!stage || (student.status !== 'ACTIVE' && (stage === 'before' || stage === 'due'))) continue;
      if (!pick || STAGE_PRIORITY[stage] < STAGE_PRIORITY[pick.stage]) pick = { stage, dueDate: item.row.dueDate, amount: item.remaining };
    }
    if (!pick) continue;
    matched += 1;

    const name = `${student.firstName} ${student.lastName}`;
    const late = pick.stage === 'late1' || pick.stage === 'late7';
    const [day, month] = [pick.dueDate.slice(8, 10), pick.dueDate.slice(5, 7)];
    const message =
      pick.stage === 'before'
        ? `${name}: ${moneyUz(pick.amount)} to‘lov muddati ${day}.${month} — ${daysBefore} kun qoldi.`
        : pick.stage === 'due'
          ? `${name}: bugun ${moneyUz(pick.amount)} to‘lov kuni.`
          : pick.stage === 'late1'
            ? `${name}: to‘lov muddati kecha o‘tdi — ${moneyUz(overdueTotal)}. Iltimos, to‘lovni amalga oshiring.`
            : `${name}: to‘lov 7 kun kechikdi — qarz ${moneyUz(overdueTotal)}. Savol bo‘lsa, o‘quv markaz bilan bog‘laning.`;
    await prisma.$transaction(async (tx) => {
      notified += await notifyStudentAudience(tx, {
        studentId: student.id,
        audience,
        type: late ? 'DEBT_REMINDER' : 'PAYMENT_DUE_SOON',
        title: late ? 'To‘lov muddati o‘tdi' : pick.stage === 'due' ? 'Bugun to‘lov kuni' : 'To‘lov muddati yaqinlashdi',
        message,
        entityType: 'student',
        entityId: student.id,
        dedupeKey: `automation:${rule.key}:${pick.stage}:${student.id}:${pick.dueDate}`,
      });
    });
  }
  return { matched, notified, skipped: 0 };
}

/** To'lov muddati yaqinlashdi yoki o'tdi */
async function runPaymentSchedule(rule: RuleRecord, now: Date, overdue: boolean): Promise<RuleOutcome> {
  // Oilaga "yaqinlashdi" — har kuni emas, jadval bo'yicha (3 kun oldin, kuni, 1 va 7 kun kechikkanda)
  if (!overdue && rule.audience !== 'STAFF') return runFamilyPaymentCadence(rule, now);
  const stats = await scheduleDueStats(now);
  const daysBefore = Math.max(1, Math.round(paramOf(rule, 'daysBefore', 3)));
  const minDaysOverdue = Math.max(1, Math.round(paramOf(rule, 'minDaysOverdue', 1)));

  const candidates = [...stats.entries()].filter(([, value]) =>
    overdue ? value.overdueAmount > 0 && value.overdueDays >= minDaysOverdue : value.upcomingAmount > 0 && value.overdueAmount === 0,
  );
  if (candidates.length === 0) return { matched: 0, notified: 0, skipped: 0 };

  const students = await prisma.student.findMany({
    where: { id: { in: candidates.map(([id]) => id) }, deletedAt: null, status: { in: ['ACTIVE', 'FROZEN'] } },
    select: { id: true, firstName: true, lastName: true },
  });
  const nameById = new Map(students.map((student) => [student.id, `${student.firstName} ${student.lastName}`]));
  const date = businessDateString(now);
  const rows = candidates.filter(([studentId]) => nameById.has(studentId));
  let notified = 0;

  if (rule.audience === 'STAFF') {
    // Xodimga bitta yig'ma xabar — 100 ta alohida xabar ro'yxatni ko'mib yuboradi
    const staff = await staffIdsFor(STAFF_PERMISSION.PAYMENT_OVERDUE);
    const total = rows.reduce((sum, [, value]) => sum + (overdue ? value.overdueAmount : value.upcomingAmount), 0);
    const sample = rows
      .slice(0, 3)
      .map(([studentId]) => nameById.get(studentId))
      .join(', ');
    notified = await prisma.$transaction((tx) =>
      notify(tx, {
        userIds: staff,
        type: overdue ? 'DEBT_REMINDER' : 'PAYMENT_DUE_SOON',
        title: overdue ? 'Muddati o‘tgan to‘lovlar' : 'To‘lov muddati yaqinlashdi',
        message: overdue
          ? `${rows.length} o‘quvchida muddati o‘tgan to‘lov bor — jami ${moneyUz(total)}. Masalan: ${sample}${rows.length > 3 ? '…' : ''}`
          : `${rows.length} o‘quvchining to‘lov muddati ${daysBefore} kun ichida keladi — jami ${moneyUz(total)}.`,
        entityType: 'debt',
        entityId: 'summary',
        dedupeKey: `automation:${rule.key}:${date}`,
      }),
    );
  } else {
    // O'quvchi yoki ota-onaga — aynan o'ziga tegishli xabar
    for (const [studentId, value] of rows) {
      const name = nameById.get(studentId)!;
      const amount = overdue ? value.overdueAmount : value.upcomingAmount;
      const message = overdue
        ? `${name}: ${moneyUz(amount)} to‘lov muddati ${value.overdueDays} kun oldin o‘tgan.`
        : `${name}: ${moneyUz(amount)} to‘lov muddati yaqinlashdi (${daysBefore} kun ichida).`;
      await prisma.$transaction(async (tx) => {
        notified += await notifyStudentAudience(tx, {
          studentId,
          audience: rule.audience === 'PARENT' ? 'PARENT' : 'STUDENT',
          type: overdue ? 'DEBT_REMINDER' : 'PAYMENT_DUE_SOON',
          title: overdue ? 'To‘lov muddati o‘tdi' : 'To‘lov muddati yaqinlashdi',
          message,
          entityType: 'student',
          entityId: studentId,
          dedupeKey: `automation:${rule.key}:${studentId}:${date}`,
        });
      });
    }
  }

  return { matched: rows.length, notified, skipped: 0 };
}

async function runRiskCritical(rule: RuleRecord, now: Date): Promise<RuleOutcome> {
  const students = await prisma.student.findMany({
    where: { deletedAt: null, status: 'ACTIVE', riskLevel: 'CRITICAL' },
    select: { id: true, firstName: true, lastName: true, healthScore: true },
  });
  if (students.length === 0) return { matched: 0, notified: 0, skipped: 0 };

  const staff = await staffIdsFor(STAFF_PERMISSION.STUDENT_RISK_CRITICAL);
  const date = businessDateString(now);
  const names = students.slice(0, 3).map((student) => `${student.firstName} ${student.lastName}`).join(', ');
  const notified = await prisma.$transaction((tx) =>
    notify(tx, {
      userIds: staff,
      title: students.length === 1 ? 'Kritik xavfdagi o‘quvchi' : 'Kritik xavfdagi o‘quvchilar',
      type: 'SYSTEM',
      message:
        students.length === 1
          ? `${names} — sog‘lomlik balli ${students[0]!.healthScore ?? '—'}. Bog‘lanish kerak.`
          : `${students.length} o‘quvchi kritik xavfda: ${names}${students.length > 3 ? '…' : ''}`,
      entityType: 'student',
      entityId: students[0]!.id,
      dedupeKey: `automation:${rule.key}:${date}`,
    }),
  );

  return { matched: students.length, notified, skipped: 0 };
}

async function runFollowUpOverdue(rule: RuleRecord, now: Date): Promise<RuleOutcome> {
  const minHours = Math.max(1, Math.round(paramOf(rule, 'minHoursOverdue', 24)));
  const cutoff = new Date(now.getTime() - minHours * 3_600_000);
  const rows = await prisma.followUp.findMany({
    where: { status: 'PENDING', dueAt: { lt: cutoff }, lead: { deletedAt: null } },
    select: { id: true, assignedToId: true, lead: { select: { id: true, firstName: true, lastName: true } } },
  });
  if (rows.length === 0) return { matched: 0, notified: 0, skipped: 0 };

  // Mas'ul xodim bo'yicha guruhlanadi — har kimga bitta yig'ma xabar
  const byUser = new Map<string, number>();
  for (const row of rows) {
    if (!row.assignedToId) continue;
    byUser.set(row.assignedToId, (byUser.get(row.assignedToId) ?? 0) + 1);
  }

  const date = businessDateString(now);
  let notified = 0;
  for (const [userId, count] of byUser) {
    notified += await prisma.$transaction((tx) =>
      notify(tx, {
        userIds: [userId],
        type: 'FOLLOW_UP_OVERDUE',
        title: 'Kechikkan aloqalar',
        message: `Sizda ${count} ta kechikkan follow-up bor.`,
        entityType: 'follow_up',
        entityId: userId,
        dedupeKey: `automation:${rule.key}:${userId}:${date}`,
      }),
    );
  }

  return { matched: rows.length, notified, skipped: 0 };
}

async function runStockBelowMin(rule: RuleRecord, now: Date): Promise<RuleOutcome> {
  const products = await prisma.product.findMany({
    where: { isActive: true, minQuantity: { gt: 0 } },
    select: { id: true, name: true, quantity: true, minQuantity: true, unit: true },
  });
  const low = products.filter((product) => product.quantity <= product.minQuantity);
  if (low.length === 0) return { matched: 0, notified: 0, skipped: 0 };

  const staff = await staffIdsFor(STAFF_PERMISSION.STOCK_BELOW_MIN);
  const date = businessDateString(now);
  const notified = await prisma.$transaction((tx) =>
    notify(tx, {
      userIds: staff,
      type: 'SYSTEM',
      title: 'Omborda kam qoldi',
      message: `${low.length} ta mahsulot chegaradan kam qoldi: ${low
        .slice(0, 3)
        .map((product) => `${product.name} (${product.quantity} ${product.unit})`)
        .join(', ')}${low.length > 3 ? '…' : ''}`,
      entityType: 'product',
      entityId: low[0]!.id,
      dedupeKey: `automation:${rule.key}:${date}`,
    }),
  );

  return { matched: low.length, notified, skipped: 0 };
}

/** Kursni tugatgan, lekin sertifikati yo'q o'quvchilar */
async function runCertificateEligible(rule: RuleRecord, now: Date): Promise<RuleOutcome> {
  const students = await prisma.student.findMany({
    where: { deletedAt: null, status: 'GRADUATED', certificates: { none: {} } },
    select: { id: true, firstName: true, lastName: true, course: { select: { name: true } } },
    take: 50,
  });
  if (students.length === 0) return { matched: 0, notified: 0, skipped: 0 };

  const staff = await staffIdsFor(STAFF_PERMISSION.CERTIFICATE_ELIGIBLE);
  const date = businessDateString(now);
  let notified = 0;
  for (const student of students) {
    notified += await prisma.$transaction((tx) =>
      notify(tx, {
        userIds: staff,
        type: 'SYSTEM',
        title: 'Sertifikat berish mumkin',
        message: `${student.firstName} ${student.lastName} "${student.course.name}" kursini tugatgan, sertifikat berilmagan.`,
        entityType: 'student',
        entityId: student.id,
        dedupeKey: `automation:${rule.key}:${student.id}:${date}`,
      }),
    );
  }
  return { matched: students.length, notified, skipped: 0 };
}

async function execute(rule: RuleRecord, now: Date): Promise<RuleOutcome> {
  if (rule.isCustom) return runCustom(rule, now);
  switch (rule.trigger) {
    case 'STUDENT_ABSENT_STREAK':
      return runAbsentStreak(rule, now);
    case 'PAYMENT_DUE_SOON':
      return runPaymentSchedule(rule, now, false);
    case 'PAYMENT_OVERDUE':
      return runPaymentSchedule(rule, now, true);
    case 'STUDENT_RISK_CRITICAL':
      return runRiskCritical(rule, now);
    case 'FOLLOWUP_OVERDUE':
      return runFollowUpOverdue(rule, now);
    case 'STOCK_BELOW_MIN':
      return runStockBelowMin(rule, now);
    case 'CERTIFICATE_ELIGIBLE':
      return runCertificateEligible(rule, now);
    default:
      // Akademik triggerlar faqat maxsus qoidalarda ishlaydi
      return { matched: 0, notified: 0, skipped: 0 };
  }
}

export const automationService = {
  async list(): Promise<AutomationRuleDto[]> {
    const rules = await prisma.automationRule.findMany({ select: ruleSelect, orderBy: { name: 'asc' } });
    return rules.map(toRuleDto);
  },

  async runs(query: { page: number; limit: number; ruleKey?: string | undefined }): Promise<{ items: AutomationRunDto[]; total: number }> {
    const where: Prisma.AutomationRunWhereInput = query.ruleKey ? { rule: { key: query.ruleKey } } : {};
    const [rows, total] = await Promise.all([
      prisma.automationRun.findMany({
        where,
        select: {
          id: true,
          startedAt: true,
          durationMs: true,
          matched: true,
          notified: true,
          skipped: true,
          error: true,
          rule: { select: { key: true, name: true } },
        },
        orderBy: { startedAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      prisma.automationRun.count({ where }),
    ]);
    return {
      items: rows.map((row) => ({
        id: row.id,
        ruleKey: row.rule.key,
        ruleName: row.rule.name,
        startedAt: row.startedAt.toISOString(),
        durationMs: row.durationMs,
        matched: row.matched,
        notified: row.notified,
        skipped: row.skipped,
        error: row.error,
      })),
      total,
    };
  },

  async update(
    actor: AuthUser,
    key: string,
    input: { isActive?: boolean | undefined; params?: Record<string, number> | undefined; audience?: AutomationAudience | undefined },
    client: ClientInfo,
  ): Promise<AutomationRuleDto> {
    const rule = await prisma.automationRule.findUnique({ where: { key }, select: { id: true, params: true, isActive: true } });
    if (!rule) throw AppError.notFound('Qoida topilmadi');

    const saved = await prisma.$transaction(async (tx) => {
      const record = await tx.automationRule.update({
        where: { key },
        data: {
          ...(input.isActive === undefined ? {} : { isActive: input.isActive }),
          ...(input.params === undefined ? {} : { params: input.params as Prisma.InputJsonValue }),
          ...(input.audience === undefined ? {} : { audience: input.audience }),
          updatedById: actor.id,
        },
        select: ruleSelect,
      });
      await auditService.recordInTransaction(tx, {
        userId: actor.id,
        action: 'automation.rule_updated',
        entityType: 'settings',
        entityId: record.id,
        metadata: { key },
        before: { isActive: rule.isActive, params: rule.params } as never,
        after: { isActive: record.isActive, params: record.params } as never,
        ...client,
      });
      return record;
    });
    return toRuleDto(saved);
  },

  /** TZ §51: yangi maxsus qoida (quruvchi) */
  async create(actor: AuthUser, input: BuilderRuleInput, client: ClientInfo): Promise<AutomationRuleDto> {
    await assertConditionScope(input.conditions);
    const key = `custom_${randomUUID().slice(0, 8)}`;
    const created = await prisma.$transaction(async (tx) => {
      const record = await tx.automationRule.create({
        data: {
          key,
          name: input.name,
          description: input.description ?? null,
          trigger: input.trigger,
          audience: 'STAFF',
          isCustom: true,
          conditions: input.conditions as Prisma.InputJsonValue,
          actions: input.actions as unknown as Prisma.InputJsonValue,
          schedule: input.schedule,
          scheduleHour: input.scheduleHour,
          scheduleWeekday: input.scheduleWeekday,
          nextRunAt: computeNextRun(input.schedule, input.scheduleHour, input.scheduleWeekday),
          isActive: input.isActive,
          createdById: actor.id,
          updatedById: actor.id,
        },
        select: ruleSelect,
      });
      await auditService.recordInTransaction(tx, { userId: actor.id, action: 'automation.rule_created', entityType: 'settings', entityId: record.id, metadata: { key, trigger: input.trigger, actions: input.actions.map((action) => action.type) }, ...client });
      return record;
    });
    return toRuleDto(created);
  },

  /** Maxsus qoidani to'liq tahrirlash (tizim qoidasi — faqat `update`) */
  async updateCustom(actor: AuthUser, key: string, input: BuilderRuleInput, client: ClientInfo): Promise<AutomationRuleDto> {
    const rule = await prisma.automationRule.findUnique({ where: { key }, select: { id: true, isCustom: true, conditions: true, actions: true } });
    if (!rule) throw AppError.notFound('Qoida topilmadi');
    if (!rule.isCustom) throw AppError.unprocessable('Tizim qoidasi faqat yoqish/o‘chirish va parametr bilan sozlanadi');
    await assertConditionScope(input.conditions);
    const saved = await prisma.$transaction(async (tx) => {
      const record = await tx.automationRule.update({
        where: { key },
        data: {
          name: input.name,
          description: input.description ?? null,
          trigger: input.trigger,
          conditions: input.conditions as Prisma.InputJsonValue,
          actions: input.actions as unknown as Prisma.InputJsonValue,
          schedule: input.schedule,
          scheduleHour: input.scheduleHour,
          scheduleWeekday: input.scheduleWeekday,
          nextRunAt: computeNextRun(input.schedule, input.scheduleHour, input.scheduleWeekday),
          isActive: input.isActive,
          updatedById: actor.id,
        },
        select: ruleSelect,
      });
      await auditService.recordInTransaction(tx, {
        userId: actor.id,
        action: 'automation.rule_updated',
        entityType: 'settings',
        entityId: record.id,
        metadata: { key },
        before: { conditions: rule.conditions, actions: rule.actions } as never,
        after: { conditions: record.conditions, actions: record.actions } as never,
        ...client,
      });
      return record;
    });
    return toRuleDto(saved);
  },

  /** Maxsus qoidani o'chirish (tizim qoidalari o'chirilmaydi — faqat to'xtatiladi) */
  async remove(actor: AuthUser, key: string, client: ClientInfo): Promise<void> {
    const rule = await prisma.automationRule.findUnique({ where: { key }, select: { id: true, isCustom: true, name: true } });
    if (!rule) throw AppError.notFound('Qoida topilmadi');
    if (!rule.isCustom) throw AppError.unprocessable('Tizim qoidasini o‘chirib bo‘lmaydi — uni to‘xtating');
    await prisma.$transaction(async (tx) => {
      await tx.automationRule.delete({ where: { key } });
      await auditService.recordInTransaction(tx, { userId: actor.id, action: 'automation.rule_deleted', entityType: 'settings', entityId: rule.id, metadata: { key, name: rule.name }, ...client });
    });
  },

  /** Sinov (dry-run): nechta holat mos keladi va namunalar — amal bajarilmaydi */
  async test(input: Pick<BuilderRuleInput, 'trigger' | 'conditions'>): Promise<{ matched: number; sample: Array<{ name: string; group: string | null; detail: string }> }> {
    await assertConditionScope(input.conditions);
    const subjects = await evaluateTrigger(input.trigger, input.conditions);
    return { matched: subjects.length, sample: subjects.slice(0, 10).map((subject) => ({ name: subject.name, group: subject.groupName, detail: subject.detail })) };
  },

  /** Barcha faol qoidalarni bir marta ishga tushiradi (job va qo'lda sinash uchun) */
  async runAll(now: Date = new Date()): Promise<{ rules: number; notified: number }> {
    // Maxsus qoidalar o'z jadvali bo'yicha (nextRunAt); tizim qoidalari — har yurishda
    const rules = await prisma.automationRule.findMany({
      where: { isActive: true, OR: [{ isCustom: false }, { nextRunAt: null }, { nextRunAt: { lte: now } }] },
      select: ruleSelect,
    });
    let notified = 0;

    for (const rule of rules) {
      const started = Date.now();
      try {
        const outcome = await execute(rule, now);
        notified += outcome.notified;
        const nextRunAt = rule.isCustom && rule.schedule ? computeNextRun(rule.schedule, rule.scheduleHour ?? 9, rule.scheduleWeekday ?? 1, now) : undefined;
        await prisma.$transaction([
          prisma.automationRun.create({
            data: {
              ruleId: rule.id,
              durationMs: Math.min(Date.now() - started, 2_000_000_000),
              matched: outcome.matched,
              notified: outcome.notified,
              skipped: outcome.skipped,
              actionsDone: outcome.actionsDone ?? 0,
            },
          }),
          prisma.automationRule.update({ where: { id: rule.id }, data: { lastRunAt: new Date(), lastMatched: outcome.matched, ...(nextRunAt ? { nextRunAt } : {}) } }),
        ]);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        logger.error({ err: error, rule: rule.key }, 'Avtomatlashtirish qoidasida xatolik');
        // Xatolik boshqa qoidalarni to'xtatmaydi — har biri mustaqil
        await prisma.automationRun.create({
          data: { ruleId: rule.id, durationMs: Date.now() - started, error: message.slice(0, 500) },
        });
      }
    }

    return { rules: rules.length, notified };
  },
};

/** Shartdagi kurs/guruh mavjudmi (noto'g'ri id bilan qoida jimgina "hech kim" topmasin) */
async function assertConditionScope(conditions: BuilderRuleInput['conditions']): Promise<void> {
  if (conditions.courseId && !(await prisma.course.findUnique({ where: { id: conditions.courseId }, select: { id: true } }))) {
    throw AppError.unprocessable('Kiritilgan ma’lumotlar noto‘g‘ri', [{ field: 'conditions.courseId', message: 'Kurs topilmadi' }]);
  }
  if (conditions.groupId && !(await prisma.group.findUnique({ where: { id: conditions.groupId }, select: { id: true } }))) {
    throw AppError.unprocessable('Kiritilgan ma’lumotlar noto‘g‘ri', [{ field: 'conditions.groupId', message: 'Guruh topilmadi' }]);
  }
}

/** Test va job uchun: bugungi kun boshlanishi (biznes vaqti bo'yicha) */
export const automationInternals = { startOfBusinessDay, staffIdsFor };
