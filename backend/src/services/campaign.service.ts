import { prisma } from '../config/database.js';
import { formatLeadNumber, LEAD_LOST_REASON_LABELS, LEAD_STATUS_LABELS } from '../config/leadLabels.js';
import { PERMISSIONS } from '../config/permissions.js';
import { formatStudentNumber, LEAVE_REASON_LABELS, STUDENT_STATUS_LABELS } from '../config/studentLabels.js';
import type { CampaignResult, CampaignStatus, LeadLostReason, Prisma } from '../generated/prisma/client.js';
import type { AuthUser } from '../types/auth.js';
import { AppError } from '../utils/AppError.js';
import { addDays, businessDateString, businessDayFromString } from '../utils/dates.js';
import type { ClientInfo } from '../utils/requestContext.js';
import type { CampaignMembersQuery, CampaignResultInput, CampaignSegment, CreateCampaignInput } from '../validators/campaign.validator.js';
import { CAMPAIGN_SEGMENTS } from '../validators/campaign.validator.js';
import type { LeadOutcomeInput } from '../validators/lead.validator.js';
import { auditService } from './audit.service.js';
import { branchFilter, getBranchAccess, resolveBranchId } from './branchAccess.js';
import { leadOutcomeService } from './leadOutcome.service.js';
import { notificationService } from './notification.service.js';
import { permissionService } from './permission.service.js';

/**
 * Qayta aloqa kampaniyalari (CRM 5.0, 6-bosqich). "Bahor 2027": qishda "keyinroq" degan va yo'qotilgan lidlar,
 * muzlatilgan va ketgan o'quvchilar bir ro'yxatga yig'ilib xodimlarga taqsimlanadi. Har qo'ng'iroq natijasi lid
 * tarixiga (tezkor natija — follow-up, status) yoki o'quvchining saqlash choralariga yoziladi.
 *
 * "O'quvchiga aylandi / qaytdi" saqlanmaydi — lid va o'quvchining hozirgi holatidan hisoblanadi, shuning uchun
 * kampaniya tashqarisida (formadan, kassada) yozilgan natija ham hisobga kiradi.
 */

type SegmentKind = 'lead' | 'student';

export const CAMPAIGN_SEGMENT_DEFS: Record<CampaignSegment, { kind: SegmentKind; label: string; hint: string }> = {
  LOST_SEASON: { kind: 'lead', label: 'Mavsum sababli yo‘qotilgan lidlar', hint: '«Bahorda keladi», «hozir sovuq» deganlar' },
  LOST_OTHER: {
    kind: 'lead',
    label: 'Boshqa sabab bilan yo‘qotilgan lidlar',
    hint: 'Masofa, narx, boshqa markaz, javob bermadi — «qiziqmaydi» va «ko‘chib ketdi»dan tashqari',
  },
  CALLBACK: { kind: 'lead', label: '«Keyinroq qo‘ng‘iroq» lidlari', hint: 'Qayta qo‘ng‘iroq kutayotgan lidlar' },
  FROZEN: { kind: 'student', label: 'Muzlatilgan o‘quvchilar', hint: 'Qaytishga taklif qilish' },
  LEFT: { kind: 'student', label: 'Oxirgi 12 oyda ketgan o‘quvchilar', hint: 'Qaytishga yoki boshqa kursga taklif qilish' },
  REFERRAL_ASK: { kind: 'student', label: 'Do‘stini taklif qila oladigan o‘quvchilar', hint: 'Faol, xavfi past — do‘stini olib kelishni so‘rash' },
};

export const CAMPAIGN_RESULT_LABELS: Record<CampaignResult, string> = {
  NO_ANSWER: 'Javob bermadi',
  INTERESTED: 'Qiziqdi',
  LATER: 'Keyinroq',
  DECLINED: 'Rad etdi',
};

/** Rad etganda lidga yoziladigan sababdan tashqari — bular kampaniyaga kirmaydi */
const OTHER_LOST_REASONS: LeadLostReason[] = ['DISTANCE', 'MONEY', 'PARENT', 'OTHER_CENTER', 'BUSY', 'NO_CONTACT', 'OTHER'];
const MAX_MEMBERS = 2000;
const MAX_NEXT_CONTACT_DAYS = 180;
const LEFT_WINDOW_DAYS = 365;
const HOUR_MS = 3_600_000;
const LIST_LIMIT = 30;

export interface CampaignStatsDto {
  total: number;
  /** Hali qo'ng'iroq qilinmagan */
  pending: number;
  contacted: number;
  noAnswer: number;
  interested: number;
  later: number;
  declined: number;
  /** Lid o'quvchiga aylandi, o'quvchi qaytdi yoki do'stini olib keldi */
  converted: number;
  conversionPercent: number;
}

export interface CampaignDto {
  id: string;
  name: string;
  segments: CampaignSegment[];
  status: CampaignStatus;
  startsOn: string;
  endsOn: string | null;
  createdAt: string;
  closedAt: string | null;
  createdBy: string | null;
  stats: CampaignStatsDto;
  /** Menga biriktirilgan va hali qo'ng'iroq qilinmagan yoki muddati kelgan */
  myOpen: number;
}

export interface CampaignDetailDto extends CampaignDto {
  canManage: boolean;
  byAssignee: Array<{ assignee: { id: string; name: string } | null } & CampaignStatsDto>;
  bySegment: Array<{ segment: CampaignSegment; label: string } & CampaignStatsDto>;
}

export interface CampaignContactDto {
  kind: SegmentKind;
  id: string;
  code: string;
  name: string;
  phone: string | null;
  parentPhone: string | null;
  status: string;
  reason: string | null;
  course: string | null;
  school: string | null;
  link: string;
}

export interface CampaignMemberDto {
  id: string;
  segment: CampaignSegment;
  result: CampaignResult | null;
  attempts: number;
  lastContactAt: string | null;
  nextContactAt: string | null;
  note: string | null;
  converted: boolean;
  /** Keyingi aloqa kuni bugun yoki o'tib ketgan */
  due: boolean;
  assignee: { id: string; name: string } | null;
  contact: CampaignContactDto;
}

export interface CampaignSegmentsDto {
  segments: Array<{ key: CampaignSegment; kind: SegmentKind; label: string; hint: string; count: number; available: boolean }>;
  assignees: Array<{ id: string; name: string; role: string }>;
}

interface Target {
  segment: CampaignSegment;
  leadId: string | null;
  studentId: string | null;
  ownerId: string | null;
}

const campaignSelect = {
  id: true,
  name: true,
  segments: true,
  status: true,
  startsOn: true,
  endsOn: true,
  branchId: true,
  createdAt: true,
  closedAt: true,
  createdBy: { select: { firstName: true, lastName: true } },
} satisfies Prisma.CampaignSelect;

type CampaignRecord = Prisma.CampaignGetPayload<{ select: typeof campaignSelect }>;

/** Kampaniyadan keyin qilingan takliflar — "do'stini olib keldi" shu bo'yicha */
function memberSelect(since: Date) {
  return {
    id: true,
    segment: true,
    result: true,
    attempts: true,
    lastContactAt: true,
    nextContactAt: true,
    note: true,
    assigneeId: true,
    assignee: { select: { id: true, firstName: true, lastName: true } },
    lead: {
      select: {
        id: true,
        number: true,
        firstName: true,
        lastName: true,
        phone: true,
        parentPhone: true,
        status: true,
        lostReasonCode: true,
        student: { select: { id: true } },
        course: { select: { name: true } },
        school: { select: { name: true } },
      },
    },
    student: {
      select: {
        id: true,
        number: true,
        firstName: true,
        lastName: true,
        phone: true,
        parentPhone: true,
        status: true,
        leaveReason: true,
        riskLevel: true,
        course: { select: { name: true } },
        school: { select: { name: true } },
        _count: { select: { referralsMade: { where: { createdAt: { gte: since } } } } },
      },
    },
  } satisfies Prisma.CampaignMemberSelect;
}

type MemberRecord = Prisma.CampaignMemberGetPayload<{ select: ReturnType<typeof memberSelect> }>;

function personName(person: { firstName: string; lastName: string | null }): string {
  return [person.firstName, person.lastName].filter(Boolean).join(' ');
}

function dayOf(value: Date | null): string | null {
  return value ? value.toISOString().slice(0, 10) : null;
}

function isConverted(member: MemberRecord): boolean {
  if (member.lead) return member.lead.status === 'WON' || member.lead.student !== null;
  if (!member.student) return false;
  if (member.segment === 'REFERRAL_ASK') return member.student._count.referralsMade > 0;
  return member.student.status === 'ACTIVE';
}

function isDue(member: MemberRecord, today: string, converted: boolean): boolean {
  if (converted || member.result === 'DECLINED') return false;
  const next = dayOf(member.nextContactAt);
  return next !== null && next <= today;
}

function emptyStats(): CampaignStatsDto {
  return { total: 0, pending: 0, contacted: 0, noAnswer: 0, interested: 0, later: 0, declined: 0, converted: 0, conversionPercent: 0 };
}

function addMember(stats: CampaignStatsDto, result: CampaignResult | null, converted: boolean): void {
  stats.total += 1;
  if (converted) stats.converted += 1;
  if (result === null) {
    if (!converted) stats.pending += 1;
    return;
  }
  stats.contacted += 1;
  if (result === 'NO_ANSWER') stats.noAnswer += 1;
  if (result === 'INTERESTED') stats.interested += 1;
  if (result === 'LATER') stats.later += 1;
  if (result === 'DECLINED') stats.declined += 1;
}

function finish(stats: CampaignStatsDto): CampaignStatsDto {
  return { ...stats, conversionPercent: stats.total > 0 ? Math.round((stats.converted / stats.total) * 100) : 0 };
}

function toContact(member: MemberRecord): CampaignContactDto {
  if (member.lead) {
    const lead = member.lead;
    return {
      kind: 'lead',
      id: lead.id,
      code: formatLeadNumber(lead.number),
      name: personName(lead),
      phone: lead.phone,
      parentPhone: lead.parentPhone,
      status: LEAD_STATUS_LABELS[lead.status],
      reason: lead.lostReasonCode ? LEAD_LOST_REASON_LABELS[lead.lostReasonCode] : null,
      course: lead.course?.name ?? null,
      school: lead.school?.name ?? null,
      link: `/leads/${lead.id}`,
    };
  }
  const student = member.student!;
  return {
    kind: 'student',
    id: student.id,
    code: formatStudentNumber(student.number),
    name: personName(student),
    phone: student.phone,
    parentPhone: student.parentPhone,
    status: STUDENT_STATUS_LABELS[student.status],
    reason: student.leaveReason ? LEAVE_REASON_LABELS[student.leaveReason] : null,
    course: student.course.name,
    school: student.school?.name ?? null,
    link: `/students/${student.id}`,
  };
}

function toMemberDto(member: MemberRecord, today: string): CampaignMemberDto {
  const converted = isConverted(member);
  return {
    id: member.id,
    segment: member.segment as CampaignSegment,
    result: member.result,
    attempts: member.attempts,
    lastContactAt: member.lastContactAt?.toISOString() ?? null,
    nextContactAt: dayOf(member.nextContactAt),
    note: member.note,
    converted,
    due: isDue(member, today, converted),
    assignee: member.assignee ? { id: member.assignee.id, name: personName(member.assignee) } : null,
    contact: toContact(member),
  };
}

/** Ro'yxat tartibi: muddati kelganlar, hali qo'ng'iroq qilinmaganlar, keyin qolganlari; natijasi bo'lganlar oxirida */
function sortRank(member: CampaignMemberDto): number {
  if (member.converted) return 7;
  if (member.due) return 0;
  switch (member.result) {
    case null:
      return 1;
    case 'NO_ANSWER':
      return 2;
    case 'INTERESTED':
      return 3;
    case 'LATER':
      return 4;
    case 'DECLINED':
      return 6;
  }
}

function leadSegmentWhere(segment: CampaignSegment): Prisma.LeadWhereInput {
  switch (segment) {
    case 'LOST_SEASON':
      return { status: 'LOST', lostReasonCode: 'SEASON' };
    case 'LOST_OTHER':
      return { status: 'LOST', OR: [{ lostReasonCode: { in: OTHER_LOST_REASONS } }, { lostReasonCode: null }] };
    default:
      return { status: 'CALLBACK' };
  }
}

function studentSegmentWhere(segment: CampaignSegment, now: Date): Prisma.StudentWhereInput {
  switch (segment) {
    case 'FROZEN':
      return { status: 'FROZEN' };
    case 'LEFT':
      return { status: 'DROPPED', OR: [{ statusChangedAt: { gte: addDays(now, -LEFT_WINDOW_DAYS) } }, { statusChangedAt: null }] };
    default:
      return { status: 'ACTIVE', OR: [{ riskLevel: { in: ['HEALTHY', 'ATTENTION'] } }, { riskLevel: null }] };
  }
}

/**
 * Tanlangan ro'yxatlardagi kontaktlar. Chiqarib tashlanadi: o'quvchiga aylangan lidlar, telefoni faol o'quvchida
 * bor lidlar (allaqachon o'qiyapti) va boshqa faol kampaniyadagilar (bir odamga ikki xodim qo'ng'iroq qilmasin).
 */
async function collectTargets(segments: readonly CampaignSegment[], branchId: string | undefined, now: Date): Promise<Target[]> {
  const busy = await prisma.campaignMember.findMany({ where: { campaign: { status: 'ACTIVE' } }, select: { leadId: true, studentId: true } });
  const busyLeads = new Set(busy.map((row) => row.leadId).filter(Boolean));
  const busyStudents = new Set(busy.map((row) => row.studentId).filter(Boolean));
  const branch = branchId ? { branchId } : {};
  const targets: Target[] = [];

  const leadSegments = segments.filter((segment) => CAMPAIGN_SEGMENT_DEFS[segment].kind === 'lead');
  if (leadSegments.length > 0) {
    const activeStudents = await prisma.student.findMany({ where: { deletedAt: null, status: 'ACTIVE' }, select: { phone: true, parentPhone: true } });
    const studyingPhones = new Set(activeStudents.flatMap((student) => [student.phone, student.parentPhone]).filter((phone): phone is string => Boolean(phone)));
    for (const segment of leadSegments) {
      const rows = await prisma.lead.findMany({
        where: { deletedAt: null, ...branch, student: { is: null }, ...leadSegmentWhere(segment) },
        select: { id: true, phone: true, parentPhone: true, assignedToId: true },
        orderBy: { updatedAt: 'desc' },
        take: MAX_MEMBERS + 1,
      });
      for (const row of rows) {
        if (busyLeads.has(row.id)) continue;
        if ([row.phone, row.parentPhone].some((phone) => phone && studyingPhones.has(phone))) continue;
        targets.push({ segment, leadId: row.id, studentId: null, ownerId: row.assignedToId });
      }
    }
  }

  for (const segment of segments.filter((item) => CAMPAIGN_SEGMENT_DEFS[item].kind === 'student')) {
    const rows = await prisma.student.findMany({
      where: { deletedAt: null, ...branch, ...studentSegmentWhere(segment, now) },
      select: { id: true },
      orderBy: { updatedAt: 'desc' },
      take: MAX_MEMBERS + 1,
    });
    for (const row of rows) {
      if (busyStudents.has(row.id)) continue;
      targets.push({ segment, leadId: null, studentId: row.id, ownerId: null });
    }
  }
  return targets;
}

/** Kampaniyada ishlay oladigan xodimlar: faol, lidlarni ko'radi va shu filialda (yoki barcha filiallarni ko'radi) */
async function eligibleAssignees(branchId: string | undefined): Promise<Array<{ id: string; firstName: string; lastName: string; role: { name: string } }>> {
  return prisma.user.findMany({
    where: {
      status: 'ACTIVE',
      deletedAt: null,
      role: { permissions: { some: { permission: { key: PERMISSIONS.LEAD_VIEW } } } },
      ...(branchId ? { OR: [{ branchId }, { role: { permissions: { some: { permission: { key: PERMISSIONS.BRANCH_VIEW_ALL } } } } }] } : {}),
    },
    select: { id: true, firstName: true, lastName: true, role: { select: { name: true } } },
    orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
  });
}

async function loadCampaign(actor: AuthUser, id: string): Promise<CampaignRecord> {
  const campaign = await prisma.campaign.findFirst({ where: { id, ...branchFilter(await getBranchAccess(actor)) }, select: campaignSelect });
  if (!campaign) throw AppError.notFound('Kampaniya topilmadi');
  return campaign;
}

async function loadMembers(campaign: CampaignRecord, where: Prisma.CampaignMemberWhereInput = {}): Promise<MemberRecord[]> {
  return prisma.campaignMember.findMany({ where: { campaignId: campaign.id, ...where }, select: memberSelect(campaign.createdAt), orderBy: { createdAt: 'asc' } });
}

function toCampaignDto(campaign: CampaignRecord, members: MemberRecord[], actorId: string, today: string): CampaignDto {
  const stats = emptyStats();
  let myOpen = 0;
  for (const member of members) {
    const converted = isConverted(member);
    addMember(stats, member.result, converted);
    if (member.assigneeId === actorId && !converted && (member.result === null || isDue(member, today, converted))) myOpen += 1;
  }
  return {
    id: campaign.id,
    name: campaign.name,
    segments: campaign.segments.filter((segment): segment is CampaignSegment => (CAMPAIGN_SEGMENTS as readonly string[]).includes(segment)),
    status: campaign.status,
    startsOn: dayOf(campaign.startsOn)!,
    endsOn: dayOf(campaign.endsOn),
    createdAt: campaign.createdAt.toISOString(),
    closedAt: campaign.closedAt?.toISOString() ?? null,
    createdBy: campaign.createdBy ? personName(campaign.createdBy) : null,
    stats: finish(stats),
    myOpen,
  };
}

async function canManage(actor: AuthUser): Promise<boolean> {
  return (await permissionService.getRolePermissions(actor.roleId)).has(PERMISSIONS.LEAD_ASSIGN);
}

/** "2027-03-01" → shu kuni soat 10:00 (o'quv markaz vaqti); o'tib ketgan bo'lsa — bir soatdan keyin */
function contactTime(day: string, now: Date): Date {
  const at = new Date(businessDayFromString(day).getTime() + 10 * HOUR_MS);
  return at.getTime() > now.getTime() ? at : new Date(now.getTime() + HOUR_MS);
}

export const campaignService = {
  /** Ro'yxatlar va ulardagi kontaktlar soni (kampaniya ochishdan oldin) */
  async segments(actor: AuthUser, query: { branchId?: string | undefined }, now: Date = new Date()): Promise<CampaignSegmentsDto> {
    const branchId = resolveBranchId(await getBranchAccess(actor), query.branchId);
    const canSeeStudents = (await permissionService.getRolePermissions(actor.roleId)).has(PERMISSIONS.STUDENT_VIEW);
    const available = CAMPAIGN_SEGMENTS.filter((segment) => CAMPAIGN_SEGMENT_DEFS[segment].kind === 'lead' || canSeeStudents);
    const targets = await collectTargets(available, branchId, now);
    const assignees = await eligibleAssignees(branchId);
    return {
      segments: CAMPAIGN_SEGMENTS.map((key) => ({
        key,
        ...CAMPAIGN_SEGMENT_DEFS[key],
        count: targets.filter((target) => target.segment === key).length,
        available: available.includes(key),
      })),
      assignees: assignees.map((user) => ({ id: user.id, name: personName(user), role: user.role.name })),
    };
  },

  async create(actor: AuthUser, input: CreateCampaignInput, client: ClientInfo, now: Date = new Date()): Promise<CampaignDetailDto> {
    const branchId = resolveBranchId(await getBranchAccess(actor), input.branchId);
    const permissions = await permissionService.getRolePermissions(actor.roleId);
    if (input.segments.some((segment) => CAMPAIGN_SEGMENT_DEFS[segment].kind === 'student') && !permissions.has(PERMISSIONS.STUDENT_VIEW)) {
      throw AppError.forbidden('O‘quvchilar ro‘yxatini kampaniyaga qo‘shish uchun ruxsatingiz yo‘q');
    }
    const eligible = await eligibleAssignees(branchId);
    const assignees = input.assigneeIds.map((id) => eligible.find((user) => user.id === id));
    if (assignees.some((user) => !user)) {
      throw AppError.unprocessable('Kiritilgan ma’lumotlar noto‘g‘ri', [{ field: 'assigneeIds', message: 'Xodim topilmadi yoki lidlar bilan ishlay olmaydi' }]);
    }

    const targets = await collectTargets(input.segments, branchId, now);
    if (targets.length === 0) {
      throw AppError.unprocessable('Tanlangan ro‘yxatlarda kontakt yo‘q', [{ field: 'segments', message: 'Bu ro‘yxatlar bo‘sh yoki kontaktlar boshqa faol kampaniyada' }]);
    }
    if (targets.length > MAX_MEMBERS) {
      throw AppError.unprocessable('Kontaktlar juda ko‘p', [{ field: 'segments', message: `Bitta kampaniyada ko‘pi bilan ${MAX_MEMBERS} ta kontakt` }]);
    }

    // Lid o'z mas'ulida qoladi (agar u tanlangan bo'lsa), qolganlari eng kam yuklangan xodimga
    const load = new Map(input.assigneeIds.map((id) => [id, 0]));
    const assigned = targets.map((target) => {
      if (target.ownerId && load.has(target.ownerId)) {
        load.set(target.ownerId, load.get(target.ownerId)! + 1);
        return { ...target, assigneeId: target.ownerId };
      }
      return { ...target, assigneeId: null as string | null };
    });
    for (const target of assigned) {
      if (target.assigneeId) continue;
      const [next] = [...load.entries()].sort((a, b) => a[1] - b[1]);
      target.assigneeId = next![0];
      load.set(next![0], next![1] + 1);
    }
    const reassigned = assigned.filter((target) => target.leadId && target.assigneeId !== target.ownerId);
    const nameOf = new Map(eligible.map((user) => [user.id, personName(user)]));
    const startsOn = input.startsOn ?? businessDateString(now);

    const campaignId = await prisma.$transaction(async (tx) => {
      const campaign = await tx.campaign.create({
        data: {
          name: input.name,
          segments: input.segments,
          startsOn: new Date(`${startsOn}T00:00:00Z`),
          endsOn: input.endsOn ? new Date(`${input.endsOn}T00:00:00Z`) : null,
          branchId,
          createdById: actor.id,
        },
        select: { id: true },
      });
      await tx.campaignMember.createMany({
        data: assigned.map((target) => ({
          campaignId: campaign.id,
          segment: target.segment,
          leadId: target.leadId,
          studentId: target.studentId,
          assigneeId: target.assigneeId,
        })),
      });
      // Qo'ng'iroq qiladigan xodim lidni ko'ra olishi va natija yozishi uchun lid unga o'tkaziladi
      for (const [assigneeId] of load) {
        const leadIds = reassigned.filter((target) => target.assigneeId === assigneeId).map((target) => target.leadId!);
        if (leadIds.length === 0) continue;
        await tx.lead.updateMany({ where: { id: { in: leadIds } }, data: { assignedToId: assigneeId } });
        await tx.leadActivity.createMany({
          data: reassigned
            .filter((target) => target.assigneeId === assigneeId)
            .map((target) => ({
              leadId: target.leadId!,
              userId: actor.id,
              type: 'ASSIGNED' as const,
              description: `Kampaniya «${input.name}»: mas’ul xodim — ${nameOf.get(assigneeId) ?? ''}`.slice(0, 500),
              metadata: { from: target.ownerId, to: assigneeId, campaignId: campaign.id },
            })),
        });
      }
      await notificationService.createManyInTransaction(
        tx,
        [...load.entries()]
          .filter(([, count]) => count > 0)
          .map(([userId, count]) => ({
            userId,
            type: 'LEAD_ASSIGNED' as const,
            title: `Kampaniya: ${input.name}`.slice(0, 200),
            message: `Sizga ${count} ta kontakt biriktirildi — qo‘ng‘iroq qilib natijasini yozing`,
            entityType: 'campaign',
            entityId: campaign.id,
            actionUrl: `/campaigns/${campaign.id}`,
            dedupeKey: `campaign:${campaign.id}:assigned:${userId}`,
          })),
      );
      await auditService.recordInTransaction(tx, {
        userId: actor.id,
        action: 'campaign.created',
        entityType: 'campaign',
        entityId: campaign.id,
        metadata: { name: input.name, segments: input.segments, members: assigned.length, assignees: input.assigneeIds, reassignedLeads: reassigned.length },
        ...client,
      });
      return campaign.id;
    });
    return this.get(actor, campaignId, now);
  },

  async list(actor: AuthUser, now: Date = new Date()): Promise<CampaignDto[]> {
    const campaigns = await prisma.campaign.findMany({
      where: branchFilter(await getBranchAccess(actor)),
      select: campaignSelect,
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      take: LIST_LIMIT,
    });
    const today = businessDateString(now);
    const result: CampaignDto[] = [];
    for (const campaign of campaigns) result.push(toCampaignDto(campaign, await loadMembers(campaign), actor.id, today));
    return result;
  },

  async get(actor: AuthUser, id: string, now: Date = new Date()): Promise<CampaignDetailDto> {
    const campaign = await loadCampaign(actor, id);
    const members = await loadMembers(campaign);
    const today = businessDateString(now);
    const byAssignee = new Map<string | null, { assignee: { id: string; name: string } | null; stats: CampaignStatsDto }>();
    const bySegment = new Map<CampaignSegment, CampaignStatsDto>();
    for (const member of members) {
      const converted = isConverted(member);
      const key = member.assigneeId;
      if (!byAssignee.has(key)) {
        byAssignee.set(key, { assignee: member.assignee ? { id: member.assignee.id, name: personName(member.assignee) } : null, stats: emptyStats() });
      }
      addMember(byAssignee.get(key)!.stats, member.result, converted);
      const segment = member.segment as CampaignSegment;
      if (!bySegment.has(segment)) bySegment.set(segment, emptyStats());
      addMember(bySegment.get(segment)!, member.result, converted);
    }
    return {
      ...toCampaignDto(campaign, members, actor.id, today),
      canManage: await canManage(actor),
      byAssignee: [...byAssignee.values()]
        .map((row) => ({ assignee: row.assignee, ...finish(row.stats) }))
        .sort((a, b) => b.total - a.total),
      bySegment: [...bySegment.entries()].map(([segment, stats]) => ({ segment, label: CAMPAIGN_SEGMENT_DEFS[segment]?.label ?? segment, ...finish(stats) })),
    };
  },

  /** Kontaktlar ro'yxati; sotuvchi (lidlarni taqsimlay olmaydigan) faqat o'ziga biriktirilganlarni ko'radi */
  async members(actor: AuthUser, id: string, query: CampaignMembersQuery, now: Date = new Date()): Promise<{ items: CampaignMemberDto[]; total: number }> {
    const campaign = await loadCampaign(actor, id);
    const manager = await canManage(actor);
    const assignee = !manager || query.assignee === 'me' ? actor.id : query.assignee;
    const members = await loadMembers(campaign, {
      ...(assignee ? { assigneeId: assignee } : {}),
      ...(query.segment ? { segment: query.segment } : {}),
    });
    const today = businessDateString(now);
    const search = query.search?.toLowerCase();
    const digits = query.search?.replace(/\D/g, '') ?? '';
    const items = members
      .map((member) => toMemberDto(member, today))
      .filter((member) => {
        switch (query.filter) {
          case undefined:
            return true;
          case 'PENDING':
            return member.result === null && !member.converted;
          case 'CONVERTED':
            return member.converted;
          case 'DUE':
            return member.due;
          default:
            return member.result === query.filter;
        }
      })
      .filter((member) => {
        if (!search) return true;
        const contact = member.contact;
        if (contact.name.toLowerCase().includes(search) || contact.code.toLowerCase().includes(search)) return true;
        return digits.length >= 3 && [contact.phone, contact.parentPhone].some((phone) => phone?.includes(digits));
      })
      .sort((a, b) => sortRank(a) - sortRank(b) || (a.nextContactAt ?? '').localeCompare(b.nextContactAt ?? '') || a.contact.name.localeCompare(b.contact.name));
    const start = (query.page - 1) * query.limit;
    return { items: items.slice(start, start + query.limit), total: items.length };
  },

  async recordResult(actor: AuthUser, id: string, memberId: string, input: CampaignResultInput, client: ClientInfo, now: Date = new Date()): Promise<CampaignMemberDto> {
    const campaign = await loadCampaign(actor, id);
    if (campaign.status !== 'ACTIVE') throw AppError.conflict('Kampaniya yopilgan — natija yozilmaydi');
    const select = memberSelect(campaign.createdAt);
    const member = await prisma.campaignMember.findFirst({ where: { id: memberId, campaignId: campaign.id }, select });
    if (!member) throw AppError.notFound('Kontakt topilmadi');
    if (member.assigneeId !== actor.id && !(await canManage(actor))) {
      throw AppError.forbidden('Bu kontakt sizga biriktirilmagan');
    }
    if (member.segment !== 'REFERRAL_ASK' && isConverted(member)) {
      throw AppError.conflict(member.lead ? 'Bu lid allaqachon o‘quvchi bo‘lgan' : 'Bu o‘quvchi allaqachon qaytgan');
    }
    const today = businessDateString(now);
    if (input.nextContactAt && (input.nextContactAt < today || input.nextContactAt > businessDateString(addDays(now, MAX_NEXT_CONTACT_DAYS)))) {
      throw AppError.unprocessable('Kiritilgan ma’lumotlar noto‘g‘ri', [{ field: 'nextContactAt', message: 'Sana bugundan boshlab 180 kun ichida bo‘lsin' }]);
    }
    const label = CAMPAIGN_RESULT_LABELS[input.result];
    const note = `Kampaniya «${campaign.name}»: ${label}${input.note ? ` — ${input.note}` : ''}`.slice(0, 500);

    if (member.lead) {
      // Lid tarixi, qo'ng'iroq jurnali, status va follow-up — tezkor natija orqali (bir xil qoidalar)
      const outcome: LeadOutcomeInput['outcome'] = { NO_ANSWER: 'NO_ANSWER', INTERESTED: 'INTERESTED', LATER: 'CALLBACK', DECLINED: 'LOST' }[input.result] as LeadOutcomeInput['outcome'];
      const lostReasonCode = input.lostReasonCode ?? 'NOT_INTERESTED';
      await leadOutcomeService.record(
        actor,
        member.lead.id,
        {
          outcome,
          note,
          ...(input.nextContactAt ? { nextAt: contactTime(input.nextContactAt, now) } : {}),
          ...(outcome === 'LOST' ? { lostReasonCode, ...(lostReasonCode === 'OTHER' ? { lostReason: input.note ?? 'Kampaniyada rad etdi' } : {}) } : {}),
        },
        client,
        now,
        { fromCampaign: true },
      );
    }

    await prisma.$transaction(async (tx) => {
      const student = member.student;
      if (student && member.segment !== 'REFERRAL_ASK') {
        await tx.retentionAction.create({ data: { studentId: student.id, userId: actor.id, kind: 'CALLED_PARENT', note, riskLevel: student.riskLevel } });
        // "Qaytadi" + sana — qaytish kuni yangilanadi, o'sha kuni vazifa avtomatik chiqadi
        if (input.result === 'INTERESTED' && input.nextContactAt && (student.status === 'FROZEN' || student.status === 'DROPPED')) {
          await tx.student.update({ where: { id: student.id }, data: { expectedReturnAt: new Date(`${input.nextContactAt}T00:00:00Z`) } });
        }
      }
      await tx.campaignMember.update({
        where: { id: member.id },
        data: {
          result: input.result,
          attempts: { increment: 1 },
          lastContactAt: now,
          nextContactAt: input.result !== 'DECLINED' && input.nextContactAt ? new Date(`${input.nextContactAt}T00:00:00Z`) : null,
          note: input.note ?? null,
        },
      });
      await auditService.recordInTransaction(tx, {
        userId: actor.id,
        action: 'campaign.member_result',
        entityType: 'campaign',
        entityId: campaign.id,
        metadata: { memberId: member.id, result: input.result, leadId: member.lead?.id ?? null, studentId: member.student?.id ?? null, nextContactAt: input.nextContactAt ?? null },
        ...client,
      });
    });
    const updated = await prisma.campaignMember.findUniqueOrThrow({ where: { id: member.id }, select });
    return toMemberDto(updated, today);
  },

  async close(actor: AuthUser, id: string, client: ClientInfo, now: Date = new Date()): Promise<CampaignDetailDto> {
    const campaign = await loadCampaign(actor, id);
    if (campaign.status === 'CLOSED') return this.get(actor, id, now);
    await prisma.$transaction(async (tx) => {
      await tx.campaign.update({ where: { id }, data: { status: 'CLOSED', closedAt: now } });
      await auditService.recordInTransaction(tx, { userId: actor.id, action: 'campaign.closed', entityType: 'campaign', entityId: id, metadata: { name: campaign.name }, ...client });
    });
    return this.get(actor, id, now);
  },
};
