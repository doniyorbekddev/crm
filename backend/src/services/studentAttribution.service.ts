import { prisma } from '../config/database.js';
import { formatLeadNumber } from '../config/leadLabels.js';
import { formatStudentNumber } from '../config/studentLabels.js';
import type { LeadStatus, Prisma } from '../generated/prisma/client.js';
import type { AuthUser } from '../types/auth.js';
import { AppError } from '../utils/AppError.js';
import type { ClientInfo } from '../utils/requestContext.js';
import { auditService } from './audit.service.js';
import { branchFilter, getBranchAccess } from './branchAccess.js';
import { resolveSource } from './lead.service.js';
import { notificationService } from './notification.service.js';
import { referralService } from './referral.service.js';

/**
 * O'quvchi manbasi (CRM 5.0, 2-bosqich): har o'quvchi lid orqali keladi. CRM'da to'g'ridan-to'g'ri qo'shilgan
 * o'quvchi telefon + ism bo'yicha mos lidga bog'lanadi (lid mas'uli saqlanadi — sotuv uniki), mos lid
 * bo'lmasa tanlangan manba bilan **biriktirilmagan** WON lid yaratiladi: KPI/oylik hech kimga yozilmaydi,
 * lekin manba hisobotida o'quvchi va tushum ko'rinadi.
 */

/** Manba tanlanmasa — "O'zi kelgan (walk-in)" */
export const DEFAULT_STUDENT_SOURCE_KEY = 'WALK_IN';

const MIN_PREFIX = 4;

/** Ism solishtirish: faqat harflar, kichik, x/h bir xil ("Xushnudbek" = "Hushnudbek") */
export function normalizeName(value: string | null | undefined): string {
  return (value ?? '')
    .toLowerCase()
    .replace(/[^\p{L}]/gu, '')
    .replace(/x/g, 'h');
}

/** Bir xil ism yoki biri ikkinchisining boshi ("Muhammad" ~ "Muhammadali", kamida 4 harf) */
export function namesMatch(a: string, b: string): boolean {
  const left = normalizeName(a);
  const right = normalizeName(b);
  if (!left || !right) return false;
  if (left === right) return true;
  const [short, long] = left.length <= right.length ? [left, right] : [right, left];
  return short.length >= MIN_PREFIX && long.startsWith(short);
}

const candidateSelect = {
  id: true,
  number: true,
  firstName: true,
  lastName: true,
  status: true,
  convertedAt: true,
  assignedToId: true,
  source: { select: { id: true, name: true } },
} satisfies Prisma.LeadSelect;

type CandidateLead = Prisma.LeadGetPayload<{ select: typeof candidateSelect }>;

interface StudentContact {
  firstName: string;
  phone: string | null;
  parentPhone: string | null;
}

/**
 * Telefon (o'quvchi yoki ota-ona raqami lidning istalgan raqamiga) **va** ism mos kelgan, hali o'quvchiga
 * bog'lanmagan lid. Faqat telefon yetarli emas: aka-uka/opa-singil bir ota-ona raqami bilan keladi.
 */
export async function findLeadForStudent(db: Prisma.TransactionClient | typeof prisma, contact: StudentContact, exclude: string[] = []) {
  const phones = [contact.phone, contact.parentPhone].filter((value): value is string => Boolean(value));
  if (phones.length === 0) return null;
  const leads = await db.lead.findMany({
    where: {
      deletedAt: null,
      student: null,
      ...(exclude.length > 0 ? { id: { notIn: exclude } } : {}),
      OR: [{ phone: { in: phones } }, { parentPhone: { in: phones } }],
    },
    select: candidateSelect,
    orderBy: { updatedAt: 'desc' },
    take: 20,
  });
  return leads.find((lead) => namesMatch(lead.firstName, contact.firstName)) ?? null;
}

interface LinkedStudent {
  id: string;
  number: number;
  firstName: string;
  lastName: string;
}

/** Mavjud lidni o'quvchiga bog'laydi: lid WON (oldin WON bo'lsa sanasi saqlanadi), tarix va taklif yangilanadi */
export async function linkLeadToStudent(
  tx: Prisma.TransactionClient,
  input: { lead: CandidateLead; student: LinkedStudent; actorId: string; convertedAt: Date; via: 'student_create' | 'backfill' },
): Promise<void> {
  const { lead, student } = input;
  const convertedAt = lead.status === 'WON' && lead.convertedAt ? lead.convertedAt : input.convertedAt;
  await tx.student.update({ where: { id: student.id }, data: { leadId: lead.id } });
  await tx.lead.update({
    where: { id: lead.id },
    data: { status: 'WON', convertedAt, lostReason: null, lostReasonCode: null, recontactAt: null },
  });
  await referralService.onLeadConverted(tx, lead.id, student.id);
  await tx.leadActivity.create({
    data: {
      leadId: lead.id,
      userId: input.actorId,
      type: 'CONVERTED_TO_STUDENT',
      description: `O‘quvchiga bog‘landi (${formatStudentNumber(student.number)}) — telefon va ism mos keldi`,
      metadata: { studentId: student.id, via: input.via, from: lead.status satisfies LeadStatus },
    },
  });
  if (input.via === 'student_create' && lead.assignedToId && lead.assignedToId !== input.actorId) {
    await notificationService.createInTransaction(tx, {
      userId: lead.assignedToId,
      type: 'NEW_STUDENT',
      title: 'Lead o‘quvchiga aylandi',
      message: `${student.firstName} ${student.lastName} (${formatStudentNumber(student.number)}) — ${formatLeadNumber(lead.number)} bilan bog‘landi`,
      entityType: 'student',
      entityId: student.id,
      dedupeKey: `student-created:${student.id}`,
    });
  }
}

/** Manba: tanlangan, yozilgan (yangi manba yaratiladi) yoki standart walk-in. Manba umuman bo'lmasa — null. */
export async function resolveStudentSource(input: { sourceId?: string | undefined; sourceName?: string | undefined }, actorId: string): Promise<string | null> {
  if (input.sourceId) {
    const source = await prisma.source.findUnique({ where: { id: input.sourceId }, select: { id: true } });
    if (!source) throw AppError.unprocessable('Kiritilgan ma’lumotlar noto‘g‘ri', [{ field: 'sourceId', message: 'Manba topilmadi' }]);
    return source.id;
  }
  if (input.sourceName) return resolveSource(input, actorId);
  const walkIn = await prisma.source.findUnique({ where: { key: DEFAULT_STUDENT_SOURCE_KEY }, select: { id: true } });
  if (walkIn) return walkIn.id;
  const first = await prisma.source.findFirst({ where: { isActive: true }, orderBy: [{ sortOrder: 'asc' }], select: { id: true } });
  return first?.id ?? null;
}

interface NewStudentRecord extends LinkedStudent {
  phone: string | null;
  parentPhone: string | null;
  telegram: string | null;
  email: string | null;
  gender: Prisma.LeadCreateInput['gender'];
  address: string | null;
  schoolId?: string | null;
  courseId: string;
  branchId: string;
}

export interface StudentAttribution {
  leadId: string;
  leadNumber: number;
  matched: boolean;
}

/** Yangi o'quvchi: mos lidga bog'lash yoki manba bilan tezkor (biriktirilmagan, WON) lid yaratish */
export async function attributeNewStudent(
  tx: Prisma.TransactionClient,
  input: { student: NewStudentRecord; sourceId: string | null; actorId: string; now: Date },
): Promise<StudentAttribution | null> {
  const { student } = input;
  const match = await findLeadForStudent(tx, student);
  if (match) {
    await linkLeadToStudent(tx, { lead: match, student, actorId: input.actorId, convertedAt: input.now, via: 'student_create' });
    return { leadId: match.id, leadNumber: match.number, matched: true };
  }
  if (!input.sourceId) return null;

  const lead = await tx.lead.create({
    data: {
      firstName: student.firstName,
      lastName: student.lastName,
      phone: student.phone,
      parentPhone: student.parentPhone,
      telegram: student.telegram,
      email: student.email,
      gender: student.gender ?? null,
      address: student.address,
      schoolId: student.schoolId ?? null,
      sourceId: input.sourceId,
      courseId: student.courseId,
      status: 'WON',
      convertedAt: input.now,
      assignedToId: null,
      createdById: input.actorId,
      branchId: student.branchId,
      notes: 'O‘quvchi qo‘shilganda avtomatik yaratildi (tezkor lid)',
    },
    select: { id: true, number: true, source: { select: { name: true } } },
  });
  await tx.student.update({ where: { id: student.id }, data: { leadId: lead.id } });
  await tx.leadActivity.createMany({
    data: [
      { leadId: lead.id, userId: input.actorId, type: 'CREATED', description: `Tezkor lid: o‘quvchi qo‘shilganda yaratildi (manba: ${lead.source.name})` },
      {
        leadId: lead.id,
        userId: input.actorId,
        type: 'CONVERTED_TO_STUDENT',
        description: `O‘quvchiga aylantirildi (${formatStudentNumber(student.number)})`,
        metadata: { studentId: student.id, via: 'student_create' },
      },
    ],
  });
  return { leadId: lead.id, leadNumber: lead.number, matched: false };
}

// ---------------------------------------------------------------------
// Mavjud o'quvchilarni lidlar bilan bog'lash (bir martalik vosita: avval ko'rish, keyin tasdiqlash)
// ---------------------------------------------------------------------

export interface LeadLinkCandidateDto {
  student: { id: string; code: string; name: string };
  lead: { id: string; code: string; name: string; status: LeadStatus; source: string };
}

export interface LeadLinkResultDto {
  /** Lidsiz o'quvchilar (manbasi noma'lum) */
  withoutLead: number;
  candidates: LeadLinkCandidateDto[];
  /** `apply` bo'lganda bog'langanlar soni */
  linked: number;
}

const MAX_CANDIDATES = 500;

export const studentAttributionService = {
  async linkExisting(actor: AuthUser, apply: boolean, client: ClientInfo): Promise<LeadLinkResultDto> {
    const scope = branchFilter(await getBranchAccess(actor));
    const students = await prisma.student.findMany({
      where: { deletedAt: null, leadId: null, ...scope },
      select: { id: true, number: true, firstName: true, lastName: true, phone: true, parentPhone: true, createdAt: true },
      // Bir lidga ikki o'quvchi yozuvi to'g'ri kelsa — birinchi qo'shilgani bog'lanadi
      orderBy: { number: 'asc' },
    });

    const used: string[] = [];
    const pairs: Array<{ student: (typeof students)[number]; lead: CandidateLead }> = [];
    for (const student of students) {
      if (pairs.length >= MAX_CANDIDATES) break;
      const lead = await findLeadForStudent(prisma, student, used);
      if (!lead) continue;
      used.push(lead.id);
      pairs.push({ student, lead });
    }

    let linked = 0;
    if (apply && pairs.length > 0) {
      await prisma.$transaction(async (tx) => {
        for (const { student, lead } of pairs) {
          // Parallel o'zgarish: o'quvchi yoki lid allaqachon bog'langan bo'lsa — o'tkazib yuboriladi
          const fresh = await tx.student.findFirst({ where: { id: student.id, leadId: null }, select: { id: true } });
          const free = await tx.lead.findFirst({ where: { id: lead.id, student: null, deletedAt: null }, select: { id: true } });
          if (!fresh || !free) continue;
          await linkLeadToStudent(tx, { lead, student, actorId: actor.id, convertedAt: student.createdAt, via: 'backfill' });
          linked += 1;
        }
        await auditService.recordInTransaction(tx, {
          userId: actor.id,
          action: 'student.leads_linked',
          entityType: 'student',
          entityId: null,
          metadata: { linked, pairs: pairs.map(({ student, lead }) => ({ studentId: student.id, leadId: lead.id })) },
          ...client,
        });
      });
    }

    return {
      withoutLead: students.length - linked,
      linked,
      candidates: pairs.map(({ student, lead }) => ({
        student: { id: student.id, code: formatStudentNumber(student.number), name: `${student.firstName} ${student.lastName}` },
        lead: {
          id: lead.id,
          code: formatLeadNumber(lead.number),
          name: [lead.firstName, lead.lastName].filter(Boolean).join(' '),
          status: lead.status,
          source: lead.source.name,
        },
      })),
    };
  },
};
