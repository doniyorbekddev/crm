import { prisma } from '../config/database.js';
import type { LeadLostReason, LeadStatus, Prisma, SchoolPartnerStatus, SchoolZone, StudentLeaveReason, StudentStatus } from '../generated/prisma/client.js';
import type { AuthUser } from '../types/auth.js';
import { AppError } from '../utils/AppError.js';
import { addDays } from '../utils/dates.js';
import type { ClientInfo } from '../utils/requestContext.js';
import type { SchoolInput } from '../validators/school.validator.js';
import { auditService } from './audit.service.js';
import { branchFilter, getBranchAccess, resolveBranchId } from './branchAccess.js';

/**
 * Maktablar (CRM 5.0, 6-bosqich). Prodda lid manzili deyarli doim maktab orqali yoziladi ("31-maktab tarafdan"),
 * o'quvchilarning ko'pi 12 yoshgacha — shuning uchun hudud (masofa) va hamkorlik maktab bo'yicha yuritiladi.
 * Koordinata va xarita xizmati yo'q: maktabga hudud (yaqin / o'rta / uzoq) qo'lda beriladi.
 */

export interface SchoolStatsDto {
  leads: number;
  /** Oxirgi 90 kunda kelgan lidlar */
  recentLeads: number;
  won: number;
  lost: number;
  /** "Uzoq" sababi bilan yo'qotilgan lidlar */
  lostDistance: number;
  activeStudents: number;
  /** Muzlatilgan yoki ketgan o'quvchilar */
  leftStudents: number;
  /** "Uzoq" sababi bilan muzlatgan yoki ketgan */
  leftDistance: number;
  conversionPercent: number | null;
}

export interface SchoolDto {
  id: string;
  number: number | null;
  name: string;
  area: string | null;
  zone: SchoolZone | null;
  partnerStatus: SchoolPartnerStatus;
  contactName: string | null;
  contactPhone: string | null;
  nextStep: string | null;
  nextStepAt: string | null;
  notes: string | null;
  isActive: boolean;
  branchId: string;
  stats: SchoolStatsDto;
}

export interface SchoolZoneSummaryDto extends Omit<SchoolStatsDto, 'conversionPercent'> {
  /** null — hududi belgilanmagan maktablar */
  zone: SchoolZone | null;
  schools: number;
}

export interface SchoolListDto {
  items: SchoolDto[];
  zones: SchoolZoneSummaryDto[];
  /** Maktabi yozilmagan lid va o'quvchilar */
  unlinked: { leads: number; students: number };
}

export interface SchoolOptionDto {
  id: string;
  name: string;
  number: number | null;
  area: string | null;
}

export interface SchoolDetectionDto {
  number: number;
  /** Mavjud maktab (shu raqamli) yoki null — yangisi yaratiladi */
  school: { id: string; name: string } | null;
  suggestedName: string;
  leads: number;
  students: number;
  /** Matndan namunalar (ko'pi bilan 3) */
  samples: string[];
}

const schoolSelect = {
  id: true,
  number: true,
  name: true,
  area: true,
  zone: true,
  partnerStatus: true,
  contactName: true,
  contactPhone: true,
  nextStep: true,
  nextStepAt: true,
  notes: true,
  isActive: true,
  branchId: true,
} satisfies Prisma.SchoolSelect;

type SchoolRecord = Prisma.SchoolGetPayload<{ select: typeof schoolSelect }>;

const LEFT_STATUSES: readonly StudentStatus[] = ['FROZEN', 'DROPPED'];
const RECENT_DAYS = 90;
const MAX_SCHOOL_NUMBER = 999;

/**
 * Matndan maktab raqami: "31-maktab tarafdan", "6 maktabdan", "bo'ston 6-maktyab", "maktab №14".
 * Topilmasa null.
 */
export function detectSchoolNumber(text: string | null | undefined): number | null {
  if (!text) return null;
  const patterns = [/(\d{1,3})\s*-?\s*(?:son(?:li)?\s*)?(?:maktab|maktyab|maktb|mktb)/i, /(?:maktab|mktb)\s*(?:№|#|n\.?)?\s*(\d{1,3})\b/i];
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    const value = match?.[1] ? Number(match[1]) : NaN;
    if (Number.isInteger(value) && value >= 1 && value <= MAX_SCHOOL_NUMBER) return value;
  }
  return null;
}

function emptyStats(): Omit<SchoolStatsDto, 'conversionPercent'> {
  return { leads: 0, recentLeads: 0, won: 0, lost: 0, lostDistance: 0, activeStudents: 0, leftStudents: 0, leftDistance: 0 };
}

function withConversion(stats: Omit<SchoolStatsDto, 'conversionPercent'>): SchoolStatsDto {
  return { ...stats, conversionPercent: stats.leads > 0 ? Math.round((stats.won / stats.leads) * 100) : null };
}

function toDto(record: SchoolRecord, stats: Omit<SchoolStatsDto, 'conversionPercent'>): SchoolDto {
  return { ...record, nextStepAt: record.nextStepAt ? record.nextStepAt.toISOString().slice(0, 10) : null, stats: withConversion(stats) };
}

/** Lid va o'quvchilar soni maktab bo'yicha (null kalit — maktabi yozilmaganlar) */
async function collectStats(where: { branchId?: string }, now: Date): Promise<Map<string | null, Omit<SchoolStatsDto, 'conversionPercent'>>> {
  const [leadGroups, recentGroups, studentGroups] = await Promise.all([
    prisma.lead.groupBy({ by: ['schoolId', 'status', 'lostReasonCode'], where: { deletedAt: null, ...where }, _count: { _all: true } }),
    prisma.lead.groupBy({ by: ['schoolId'], where: { deletedAt: null, ...where, createdAt: { gte: addDays(now, -RECENT_DAYS) } }, _count: { _all: true } }),
    prisma.student.groupBy({ by: ['schoolId', 'status', 'leaveReason'], where: { deletedAt: null, ...where }, _count: { _all: true } }),
  ]);
  const stats = new Map<string | null, Omit<SchoolStatsDto, 'conversionPercent'>>();
  const of = (key: string | null) => {
    let row = stats.get(key);
    if (!row) {
      row = emptyStats();
      stats.set(key, row);
    }
    return row;
  };
  for (const group of leadGroups as Array<{ schoolId: string | null; status: LeadStatus; lostReasonCode: LeadLostReason | null; _count: { _all: number } }>) {
    const row = of(group.schoolId);
    row.leads += group._count._all;
    if (group.status === 'WON') row.won += group._count._all;
    if (group.status === 'LOST') {
      row.lost += group._count._all;
      if (group.lostReasonCode === 'DISTANCE') row.lostDistance += group._count._all;
    }
  }
  for (const group of recentGroups) of(group.schoolId).recentLeads += group._count._all;
  for (const group of studentGroups as Array<{ schoolId: string | null; status: StudentStatus; leaveReason: StudentLeaveReason | null; _count: { _all: number } }>) {
    const row = of(group.schoolId);
    if (group.status === 'ACTIVE') row.activeStudents += group._count._all;
    if (LEFT_STATUSES.includes(group.status)) {
      row.leftStudents += group._count._all;
      if (group.leaveReason === 'DISTANCE') row.leftDistance += group._count._all;
    }
  }
  return stats;
}

/** Faqat son maydonlari qo'shiladi (manba — statistika; maqsadda `zone`, `schools` kabi boshqa maydonlar ham bor) */
function addInto(target: Omit<SchoolStatsDto, 'conversionPercent'>, source: Omit<SchoolStatsDto, 'conversionPercent'>): void {
  for (const key of Object.keys(source) as Array<keyof typeof source>) target[key] += source[key];
}

function toData(input: SchoolInput) {
  return {
    name: input.name,
    ...(input.number !== undefined ? { number: input.number } : {}),
    ...(input.area !== undefined ? { area: input.area } : {}),
    ...(input.zone !== undefined ? { zone: input.zone } : {}),
    ...(input.partnerStatus !== undefined ? { partnerStatus: input.partnerStatus } : {}),
    ...(input.contactName !== undefined ? { contactName: input.contactName } : {}),
    ...(input.contactPhone !== undefined ? { contactPhone: input.contactPhone } : {}),
    ...(input.nextStep !== undefined ? { nextStep: input.nextStep } : {}),
    ...(input.nextStepAt !== undefined ? { nextStepAt: input.nextStepAt ? new Date(`${input.nextStepAt}T00:00:00Z`) : null } : {}),
    ...(input.notes !== undefined ? { notes: input.notes } : {}),
    ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
  };
}

async function assertUnique(branchId: string, input: SchoolInput, exceptId: string | null): Promise<void> {
  const clash = await prisma.school.findFirst({
    where: {
      branchId,
      ...(exceptId ? { id: { not: exceptId } } : {}),
      OR: [{ name: { equals: input.name, mode: 'insensitive' } }, ...(input.number ? [{ number: input.number }] : [])],
    },
    select: { name: true, number: true },
  });
  if (!clash) return;
  const byName = clash.name.toLowerCase() === input.name.toLowerCase();
  throw AppError.conflict(`Bu maktab allaqachon bor: ${clash.name}`, [
    byName ? { field: 'name', message: 'Shu nomli maktab bor' } : { field: 'number', message: 'Shu raqamli maktab bor' },
  ]);
}

/**
 * Lid yoki o'quvchiga maktab yozishdan oldin: maktab bor, faol va shu filialniki. Joriy (o'zgarmagan) maktab
 * keyin arxivlangan bo'lsa ham saqlanadi.
 */
export async function resolveSchoolId(schoolId: string | null | undefined, branchId: string, currentId: string | null = null): Promise<string | null> {
  if (!schoolId) return null;
  if (schoolId === currentId) return schoolId;
  const school = await prisma.school.findFirst({ where: { id: schoolId, branchId, isActive: true }, select: { id: true } });
  if (!school) {
    throw AppError.unprocessable('Kiritilgan ma’lumotlar noto‘g‘ri', [{ field: 'schoolId', message: 'Maktab topilmadi yoki arxivlangan' }]);
  }
  return school.id;
}

/** Maktabi yozilmagan lid va o'quvchilar — manzil yoki izohdagi raqam bo'yicha */
async function detectInBranch(branchId: string): Promise<Map<number, { leadIds: string[]; studentIds: string[]; samples: string[] }>> {
  const textMatch = (field: 'address' | 'notes') => ({ [field]: { contains: 'mak', mode: 'insensitive' as const } });
  const [leads, students] = await Promise.all([
    prisma.lead.findMany({
      where: { deletedAt: null, branchId, schoolId: null, OR: [textMatch('address'), textMatch('notes'), { address: { contains: 'mktb', mode: 'insensitive' } }] },
      select: { id: true, address: true, notes: true },
      take: 5000,
    }),
    prisma.student.findMany({
      where: { deletedAt: null, branchId, schoolId: null, OR: [textMatch('address'), textMatch('notes'), { address: { contains: 'mktb', mode: 'insensitive' } }] },
      select: { id: true, address: true, notes: true },
      take: 5000,
    }),
  ]);
  const found = new Map<number, { leadIds: string[]; studentIds: string[]; samples: string[] }>();
  const add = (kind: 'leadIds' | 'studentIds', row: { id: string; address: string | null; notes: string | null }) => {
    const fromAddress = detectSchoolNumber(row.address);
    const number = fromAddress ?? detectSchoolNumber(row.notes);
    if (number === null) return;
    let entry = found.get(number);
    if (!entry) {
      entry = { leadIds: [], studentIds: [], samples: [] };
      found.set(number, entry);
    }
    entry[kind].push(row.id);
    const sample = (fromAddress !== null ? row.address : row.notes)?.trim().slice(0, 80);
    if (sample && entry.samples.length < 3 && !entry.samples.includes(sample)) entry.samples.push(sample);
  };
  leads.forEach((row) => add('leadIds', row));
  students.forEach((row) => add('studentIds', row));
  return found;
}

export const schoolService = {
  async list(actor: AuthUser, query: { includeInactive: boolean; branchId?: string | undefined }, now: Date = new Date()): Promise<SchoolListDto> {
    const branch = branchFilter(await getBranchAccess(actor), query.branchId);
    const [schools, stats] = await Promise.all([
      prisma.school.findMany({
        where: { ...branch, ...(query.includeInactive ? {} : { isActive: true }) },
        select: schoolSelect,
        orderBy: [{ number: { sort: 'asc', nulls: 'last' } }, { name: 'asc' }],
      }),
      collectStats(branch, now),
    ]);
    const items = schools.map((school) => toDto(school, stats.get(school.id) ?? emptyStats()));
    // Ko'p lid keladigan maktab birinchi — hamkorlik uchun ustuvorlik shu
    items.sort((a, b) => b.stats.leads + b.stats.activeStudents - (a.stats.leads + a.stats.activeStudents));

    const zoneKeys: Array<SchoolZone | null> = ['NEAR', 'MEDIUM', 'FAR', null];
    const zones = zoneKeys.map((zone) => {
      const summary: SchoolZoneSummaryDto = { zone, schools: 0, ...emptyStats() };
      for (const school of schools.filter((item) => item.zone === zone)) {
        summary.schools += 1;
        addInto(summary, stats.get(school.id) ?? emptyStats());
      }
      return summary;
    });
    const unlinked = stats.get(null) ?? emptyStats();
    return { items, zones, unlinked: { leads: unlinked.leads, students: unlinked.activeStudents + unlinked.leftStudents } };
  },

  /** Lid va o'quvchi formasidagi tanlov uchun faol maktablar */
  async options(actor: AuthUser): Promise<SchoolOptionDto[]> {
    const branch = branchFilter(await getBranchAccess(actor));
    return prisma.school.findMany({
      where: { ...branch, isActive: true },
      select: { id: true, name: true, number: true, area: true },
      orderBy: [{ number: { sort: 'asc', nulls: 'last' } }, { name: 'asc' }],
    });
  },

  async create(actor: AuthUser, input: SchoolInput, client: ClientInfo): Promise<SchoolDto> {
    const branchId = resolveBranchId(await getBranchAccess(actor));
    await assertUnique(branchId, input, null);
    const created = await prisma.$transaction(async (tx) => {
      const row = await tx.school.create({ data: { ...toData(input), branchId }, select: schoolSelect });
      await auditService.recordInTransaction(tx, {
        userId: actor.id,
        action: 'school.created',
        entityType: 'school',
        entityId: row.id,
        after: { name: row.name, number: row.number, zone: row.zone, partnerStatus: row.partnerStatus },
        ...client,
      });
      return row;
    });
    return toDto(created, emptyStats());
  },

  async update(actor: AuthUser, id: string, input: SchoolInput, client: ClientInfo, now: Date = new Date()): Promise<SchoolDto> {
    const access = await getBranchAccess(actor);
    const existing = await prisma.school.findFirst({ where: { id, ...branchFilter(access) }, select: schoolSelect });
    if (!existing) throw AppError.notFound('Maktab topilmadi');
    await assertUnique(existing.branchId, input, id);
    const updated = await prisma.$transaction(async (tx) => {
      const row = await tx.school.update({ where: { id }, data: toData(input), select: schoolSelect });
      await auditService.recordInTransaction(tx, {
        userId: actor.id,
        action: 'school.updated',
        entityType: 'school',
        entityId: id,
        before: { name: existing.name, zone: existing.zone, partnerStatus: existing.partnerStatus, isActive: existing.isActive },
        after: { name: row.name, zone: row.zone, partnerStatus: row.partnerStatus, isActive: row.isActive },
        ...client,
      });
      return row;
    });
    const stats = await collectStats({ branchId: updated.branchId }, now);
    return toDto(updated, stats.get(id) ?? emptyStats());
  },

  /** Manzil va izohdan maktab raqamini topadi — hali hech narsa yozilmaydi */
  async detect(actor: AuthUser): Promise<SchoolDetectionDto[]> {
    const branchId = resolveBranchId(await getBranchAccess(actor));
    const found = await detectInBranch(branchId);
    const schools = await prisma.school.findMany({ where: { branchId, number: { in: [...found.keys()] } }, select: { id: true, name: true, number: true, isActive: true } });
    const byNumber = new Map(schools.map((school) => [school.number, school]));
    return [...found.entries()]
      .map(([number, entry]) => {
        const school = byNumber.get(number);
        return {
          number,
          school: school ? { id: school.id, name: school.name } : null,
          suggestedName: `${number}-maktab`,
          leads: entry.leadIds.length,
          students: entry.studentIds.length,
          samples: entry.samples,
        };
      })
      .sort((a, b) => b.leads + b.students - (a.leads + a.students) || a.number - b.number);
  },

  /** Tanlangan raqamlar: maktab bo'lmasa yaratiladi, maktabi yozilmagan lid va o'quvchilarga bog'lanadi */
  async applyDetection(actor: AuthUser, numbers: number[], client: ClientInfo): Promise<{ schoolsCreated: number; leadsLinked: number; studentsLinked: number }> {
    const branchId = resolveBranchId(await getBranchAccess(actor));
    const wanted = new Set(numbers);
    const found = await detectInBranch(branchId);
    let schoolsCreated = 0;
    let leadsLinked = 0;
    let studentsLinked = 0;
    await prisma.$transaction(async (tx) => {
      for (const [number, entry] of found) {
        if (!wanted.has(number)) continue;
        const name = `${number}-maktab`;
        let school = await tx.school.findFirst({ where: { branchId, OR: [{ number }, { name: { equals: name, mode: 'insensitive' } }] }, select: { id: true } });
        if (!school) {
          school = await tx.school.create({ data: { name, number, branchId }, select: { id: true } });
          schoolsCreated += 1;
        }
        // schoolId: null sharti — shu orada qo'lda yozilgan maktab ustidan yozilmaydi
        if (entry.leadIds.length > 0) {
          leadsLinked += (await tx.lead.updateMany({ where: { id: { in: entry.leadIds }, schoolId: null }, data: { schoolId: school.id } })).count;
        }
        if (entry.studentIds.length > 0) {
          studentsLinked += (await tx.student.updateMany({ where: { id: { in: entry.studentIds }, schoolId: null }, data: { schoolId: school.id } })).count;
        }
      }
      await auditService.recordInTransaction(tx, {
        userId: actor.id,
        action: 'school.detect_applied',
        entityType: 'school',
        entityId: null,
        metadata: { numbers: [...wanted].sort((a, b) => a - b), schoolsCreated, leadsLinked, studentsLinked },
        ...client,
      });
    });
    return { schoolsCreated, leadsLinked, studentsLinked };
  },
};
