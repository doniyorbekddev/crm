import { prisma } from '../config/database.js';
import { MODULES_SETTING_KEY } from '../config/modules.js';
import type { ModuleKey } from '../config/modules.js';
import { Prisma } from '../generated/prisma/client.js';
import type { AuthUser } from '../types/auth.js';
import { AppError } from '../utils/AppError.js';
import { businessDateString, businessDayFromString } from '../utils/dates.js';
import type { ClientInfo } from '../utils/requestContext.js';
import { auditService } from './audit.service.js';
import { getDisabledModules } from './moduleSettings.service.js';

/**
 * Uy vazifasi va LMS piloti (CRM 5.0, 6-bosqich). Modul hamma kurslarga birdan yoqilmaydi: avval bitta (yoki bir
 * necha) kursda sinaladi, natija qolgan kurslar bilan solishtiriladi — foyda ko'rinsa kengaytiriladi.
 *
 * Pilot davomida: uy vazifasi faqat pilot kurs guruhlariga beriladi; pilot guruhi bo'lmagan o'qituvchi menyusida
 * "Uy vazifasi" ko'rinmaydi. Pilot to'xtatilsa — modul odatdagidek hammaga ishlaydi.
 */

export const PILOT_SETTING_KEY = 'modules.pilot.homework';
const PILOT_MODULE: ModuleKey = 'homework';
const ACTIVE_GROUP_STATUSES = ['PLANNED', 'ACTIVE'] as const;

export interface PilotConfig {
  courseIds: string[];
  /** Pilot boshlangan kun (YYYY-MM-DD) — hisobot shu kundan */
  since: string;
}

export interface PilotDto {
  courseIds: string[];
  since: string;
  courses: Array<{ id: string; name: string }>;
}

export interface PilotMetricDto {
  key: string;
  label: string;
  unit: 'percent' | 'count' | 'score';
  pilot: number | null;
  others: number | null;
}

export interface PilotReportDto {
  since: string;
  days: number;
  courses: Array<{ id: string; name: string }>;
  groups: { pilot: number; others: number };
  students: { pilot: number; others: number };
  metrics: PilotMetricDto[];
}

function isPilotConfig(value: unknown): value is PilotConfig {
  if (!value || typeof value !== 'object') return false;
  const config = value as Record<string, unknown>;
  return Array.isArray(config.courseIds) && config.courseIds.every((id) => typeof id === 'string') && typeof config.since === 'string';
}

/** Faol pilot (kurslari bo'sh bo'lmasa) yoki null */
export async function getHomeworkPilot(): Promise<PilotConfig | null> {
  const row = await prisma.setting.findUnique({ where: { key: PILOT_SETTING_KEY }, select: { value: true } });
  return isPilotConfig(row?.value) && row.value.courseIds.length > 0 ? row.value : null;
}

/** Uy vazifasi berishdan oldin: pilot bo'lsa — guruh kursi pilotda bo'lishi shart */
export async function assertHomeworkPilotCourse(courseId: string): Promise<void> {
  const pilot = await getHomeworkPilot();
  if (!pilot || pilot.courseIds.includes(courseId)) return;
  const courses = await prisma.course.findMany({ where: { id: { in: pilot.courseIds } }, select: { name: true }, orderBy: { name: 'asc' } });
  throw AppError.unprocessable('Uy vazifasi hozir pilot rejimida', [
    { field: 'groupId', message: `Uy vazifasi hozircha faqat pilot kurs(lar)da: ${courses.map((course) => course.name).join(', ')}` },
  ]);
}

/**
 * Xodim menyusi uchun o'chirilgan modullar: umumiy ro'yxat + pilot bo'lsa, faqat pilotdan tashqari guruhlarda dars
 * beradigan o'qituvchiga "Uy vazifasi" yashiriladi (guruhi yo'q xodim — admin, menejer — ko'radi).
 */
export async function disabledModulesFor(userId: string | null): Promise<ModuleKey[]> {
  const disabled = await getDisabledModules();
  if (!userId || disabled.includes(PILOT_MODULE)) return disabled;
  const pilot = await getHomeworkPilot();
  if (!pilot) return disabled;
  const groups = await prisma.group.findMany({ where: { teacherId: userId, status: { in: [...ACTIVE_GROUP_STATUSES] } }, select: { courseId: true } });
  if (groups.length === 0 || groups.some((group) => pilot.courseIds.includes(group.courseId))) return disabled;
  return [...disabled, PILOT_MODULE];
}

function percent(part: number, whole: number): number | null {
  return whole > 0 ? Math.round((part / whole) * 1000) / 10 : null;
}

interface SideStats {
  groups: number;
  students: number;
  attendance: number | null;
  homeworkGiven: number;
  submissionRate: number | null;
  averageScore: number | null;
  lessonsViewed: number | null;
  leftRate: number | null;
}

/** Bir tomon (pilot yoki qolganlar) bo'yicha ko'rsatkichlar */
async function sideStats(courseFilter: Prisma.Sql, sinceDate: Date): Promise<SideStats> {
  const [groupRow] = await prisma.$queryRaw<Array<{ groups: number; students: number }>>`
    SELECT COUNT(DISTINCT g.id)::int AS groups,
           COUNT(DISTINCT s.id) FILTER (WHERE s.status = 'ACTIVE' AND s."deletedAt" IS NULL)::int AS students
    FROM groups g
    LEFT JOIN students s ON s."groupId" = g.id
    WHERE g.status IN ('PLANNED', 'ACTIVE') AND ${courseFilter}`;

  const [attendanceRow] = await prisma.$queryRaw<Array<{ present: number; total: number }>>`
    SELECT COUNT(*) FILTER (WHERE a.status IN ('PRESENT', 'LATE'))::int AS present, COUNT(*)::int AS total
    FROM attendances a JOIN groups g ON g.id = a."groupId"
    WHERE a.date >= ${sinceDate}::date AND ${courseFilter}`;

  const [homeworkRow] = await prisma.$queryRaw<Array<{ given: number; expected: number; submitted: number; avg_score: number | null }>>`
    SELECT COUNT(DISTINCT h.id)::int AS given,
           COUNT(hs.id)::int AS expected,
           COUNT(hs.id) FILTER (WHERE hs."submittedAt" IS NOT NULL)::int AS submitted,
           AVG(hs.score::float / NULLIF(h."maxPoints", 0) * 100) FILTER (WHERE hs.score IS NOT NULL) AS avg_score
    FROM homework h JOIN groups g ON g.id = h."groupId"
    LEFT JOIN homework_submissions hs ON hs."homeworkId" = h.id
    WHERE h."assignedAt" >= ${sinceDate} AND ${courseFilter}`;

  // LMS: pilot davrida kamida bitta darsni ochgan o'quvchilar ulushi (faol o'quvchilardan)
  const [lessonRow] = await prisma.$queryRaw<Array<{ viewers: number }>>`
    SELECT COUNT(DISTINCT lp."studentId")::int AS viewers
    FROM lesson_progress lp JOIN students s ON s.id = lp."studentId" JOIN groups g ON g.id = s."groupId"
    WHERE lp."lastViewedAt" >= ${sinceDate} AND s.status = 'ACTIVE' AND s."deletedAt" IS NULL AND ${courseFilter}`;

  // Ketish: pilot boshlangandan beri muzlatgan yoki ketganlar / (hozir faol + ketganlar)
  const [leftRow] = await prisma.$queryRaw<Array<{ left_count: number }>>`
    SELECT COUNT(DISTINCT c."studentId")::int AS left_count
    FROM student_status_changes c JOIN students s ON s.id = c."studentId" JOIN groups g ON g.id = s."groupId"
    WHERE c."changedAt" >= ${sinceDate} AND c."toStatus" IN ('FROZEN', 'DROPPED') AND s."deletedAt" IS NULL AND ${courseFilter}`;

  const students = groupRow?.students ?? 0;
  const left = leftRow?.left_count ?? 0;
  return {
    groups: groupRow?.groups ?? 0,
    students,
    attendance: percent(attendanceRow?.present ?? 0, attendanceRow?.total ?? 0),
    homeworkGiven: homeworkRow?.given ?? 0,
    submissionRate: percent(homeworkRow?.submitted ?? 0, homeworkRow?.expected ?? 0),
    averageScore: homeworkRow?.avg_score === null || homeworkRow?.avg_score === undefined ? null : Math.round(homeworkRow.avg_score * 10) / 10,
    lessonsViewed: percent(lessonRow?.viewers ?? 0, students),
    leftRate: percent(left, students + left),
  };
}

export const modulePilotService = {
  async get(): Promise<PilotDto | null> {
    const pilot = await getHomeworkPilot();
    if (!pilot) return null;
    const courses = await prisma.course.findMany({ where: { id: { in: pilot.courseIds } }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
    return { ...pilot, courses };
  },

  /** Pilotni boshlash, kurslarini o'zgartirish yoki to'xtatish (bo'sh ro'yxat) */
  async save(actor: AuthUser, input: { courseIds: string[]; since?: string | undefined }, client: ClientInfo, now: Date = new Date()): Promise<PilotDto | null> {
    const before = await getHomeworkPilot();
    const courseIds = [...new Set(input.courseIds)];
    if (courseIds.length > 0) {
      const found = await prisma.course.count({ where: { id: { in: courseIds } } });
      if (found !== courseIds.length) {
        throw AppError.unprocessable('Kiritilgan ma’lumotlar noto‘g‘ri', [{ field: 'courseIds', message: 'Kurs topilmadi' }]);
      }
    }
    const today = businessDateString(now);
    const since = input.since ?? (before && before.courseIds.length > 0 ? before.since : today);
    if (since > today) {
      throw AppError.unprocessable('Kiritilgan ma’lumotlar noto‘g‘ri', [{ field: 'since', message: 'Boshlanish kuni bugundan keyin bo‘lmasin' }]);
    }
    const next: PilotConfig | null = courseIds.length > 0 ? { courseIds, since } : null;
    const disabled = await getDisabledModules();
    // Pilot boshlansa modul yoqiladi — aks holda hech kim ko'rmaydi
    const enableModule = next !== null && disabled.includes(PILOT_MODULE);

    const value = next ? { courseIds: next.courseIds, since: next.since } : Prisma.JsonNull;
    await prisma.$transaction(async (tx) => {
      await tx.setting.upsert({
        where: { key: PILOT_SETTING_KEY },
        create: { key: PILOT_SETTING_KEY, value, description: 'Uy vazifasi piloti: kurslar va boshlangan kun', updatedById: actor.id },
        update: { value, updatedById: actor.id },
      });
      if (enableModule) {
        await tx.setting.update({ where: { key: MODULES_SETTING_KEY }, data: { value: disabled.filter((key) => key !== PILOT_MODULE), updatedById: actor.id } });
      }
      await auditService.recordInTransaction(tx, {
        userId: actor.id,
        action: 'settings.pilot_updated',
        entityType: 'setting',
        entityId: PILOT_SETTING_KEY,
        before: { courseIds: before?.courseIds ?? [], since: before?.since ?? null },
        after: { courseIds: next?.courseIds ?? [], since: next?.since ?? null, moduleEnabled: enableModule },
        ...client,
      });
    });
    return this.get();
  },

  /** Pilot kurslari va qolgan kurslar: davomat, vazifa topshirish, o'rtacha baho, darslar, ketish */
  async report(now: Date = new Date()): Promise<PilotReportDto | null> {
    const pilot = await getHomeworkPilot();
    if (!pilot) return null;
    const courses = await prisma.course.findMany({ where: { id: { in: pilot.courseIds } }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
    const sinceDate = businessDayFromString(pilot.since);
    const ids = Prisma.join(pilot.courseIds);
    const [pilotSide, otherSide] = await Promise.all([
      sideStats(Prisma.sql`g."courseId" IN (${ids})`, sinceDate),
      sideStats(Prisma.sql`g."courseId" NOT IN (${ids})`, sinceDate),
    ]);
    const days = Math.max(0, Math.round((Date.parse(`${businessDateString(now)}T00:00:00Z`) - Date.parse(`${pilot.since}T00:00:00Z`)) / 86_400_000));
    const metric = (key: keyof SideStats, label: string, unit: PilotMetricDto['unit']): PilotMetricDto => ({ key, label, unit, pilot: pilotSide[key], others: otherSide[key] });
    return {
      since: pilot.since,
      days,
      courses,
      groups: { pilot: pilotSide.groups, others: otherSide.groups },
      students: { pilot: pilotSide.students, others: otherSide.students },
      metrics: [
        metric('attendance', 'Davomat', 'percent'),
        metric('homeworkGiven', 'Berilgan uy vazifalari', 'count'),
        metric('submissionRate', 'Vazifa topshirish', 'percent'),
        metric('averageScore', 'O‘rtacha baho', 'score'),
        metric('lessonsViewed', 'Darslarni (LMS) ochgan o‘quvchilar', 'percent'),
        metric('leftRate', 'Muzlatgan yoki ketgan', 'percent'),
      ],
    };
  },
};
