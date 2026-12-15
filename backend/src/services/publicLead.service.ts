import { prisma } from '../config/database.js';
import { formatLeadNumber } from '../config/leadLabels.js';
import { PERMISSIONS } from '../config/permissions.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { ClientInfo } from '../utils/requestContext.js';
import type { PublicLeadInput } from '../validators/publicLead.validator.js';
import { auditService } from './audit.service.js';
import { leadAssignmentService } from './leadAssignment.service.js';
import { syncLeadNextFollowUp } from './leadAccess.js';
import { notificationService } from './notification.service.js';
import { referralService } from './referral.service.js';

/** Havolada manba ko'rsatilmasa yoki noma'lum bo'lsa */
const FALLBACK_SOURCE_KEYS = ['WEBSITE', 'OTHER'] as const;
/** Taklif kodi bilan kelgan ariza manbasi (havolada boshqa manba bo'lmasa) */
const REFERRAL_SOURCE_KEY = 'RECOMMENDATION';

export interface PublicLeadFormDto {
  courses: Array<{ id: string; name: string }>;
}

async function resolvePublicSource(key: string | undefined) {
  const wanted = key ? key.toUpperCase().replace(/[^A-Z0-9_]/g, '') : '';
  const sources = await prisma.source.findMany({
    where: { isActive: true, key: { in: [...(wanted ? [wanted] : []), ...FALLBACK_SOURCE_KEYS] } },
    select: { id: true, key: true, name: true },
  });
  const byKey = new Map(sources.map((source) => [source.key, source]));
  return byKey.get(wanted) ?? byKey.get('WEBSITE') ?? byKey.get('OTHER') ?? (await prisma.source.findFirst({ where: { isActive: true }, orderBy: { sortOrder: 'asc' }, select: { id: true, key: true, name: true } }));
}

/** Lid biriktirilmagan bo'lsa — taqsimlovchilar (lead.assign) xabardor bo'ladi */
async function notifyTargets(tx: Prisma.TransactionClient, assigneeId: string | null): Promise<string[]> {
  if (assigneeId) return [assigneeId];
  const managers = await tx.user.findMany({
    where: { status: 'ACTIVE', deletedAt: null, role: { permissions: { some: { permission: { key: PERMISSIONS.LEAD_ASSIGN } } } } },
    select: { id: true },
    take: 20,
  });
  return managers.map((user) => user.id);
}

export const publicLeadService = {
  /** Formadagi kurslar ro'yxati — faqat nomlar (narx va boshqa ma'lumot oshkor qilinmaydi) */
  async form(): Promise<PublicLeadFormDto> {
    const courses = await prisma.course.findMany({ where: { status: 'ACTIVE' }, orderBy: { name: 'asc' }, select: { id: true, name: true } });
    return { courses };
  },

  /**
   * Ariza: yangi lid (taqsimot qoidasi bo'yicha mas'ul) yoki shu raqamli lid bo'lsa — unga eslatma va
   * "qayta ariza" follow-up'i. Javob har doim bir xil: raqam bazada bormi-yo'qligi oshkor qilinmaydi.
   */
  async submit(input: PublicLeadInput, client: ClientInfo, now: Date = new Date()): Promise<void> {
    if (input.website) return; // honeypot
    // Taklif kodi: noto'g'ri bo'lsa ariza baribir qabul qilinadi (kod borligi oshkor qilinmaydi)
    const referrer = input.ref ? await referralService.findByCode(input.ref) : null;
    const source = await resolvePublicSource(input.source ?? (referrer ? REFERRAL_SOURCE_KEY : undefined));
    if (!source) return;
    const course = input.courseId ? await prisma.course.findFirst({ where: { id: input.courseId, status: 'ACTIVE' }, select: { id: true, name: true } }) : null;
    const comment = [course ? `Kurs: ${course.name}` : null, input.comment ?? null].filter(Boolean).join('. ') || null;

    await prisma.$transaction(async (tx) => {
      const existing = await tx.lead.findFirst({
        where: { deletedAt: null, OR: [{ phone: input.phone }, { parentPhone: input.phone }] },
        select: { id: true, number: true, firstName: true, assignedToId: true, student: { select: { id: true } } },
        orderBy: { updatedAt: 'desc' },
      });

      if (existing) {
        await tx.leadActivity.create({
          data: {
            leadId: existing.id,
            type: 'NOTE_ADDED',
            description: `Ochiq formadan qayta ariza (${source.name}): ${input.firstName}${comment ? ` — ${comment}` : ''}`.slice(0, 500),
            metadata: { via: 'public_form', source: source.key },
          },
        });
        // O'quvchi bo'lib ketgan bo'lsa — faqat tarixga yoziladi (masalan, ukasi uchun yangi ariza — sotuvchi ko'radi)
        if (!existing.student) {
          await tx.followUp.create({
            data: { leadId: existing.id, assignedToId: existing.assignedToId, title: 'Formadan qayta ariza — qo‘ng‘iroq qiling', priority: 'HIGH', dueAt: now, remindAt: now },
          });
          await syncLeadNextFollowUp(tx, existing.id);
        }
        const targets = await notifyTargets(tx, existing.assignedToId);
        await notificationService.createManyInTransaction(
          tx,
          targets.map((userId) => ({
            userId,
            type: 'NEW_LEAD' as const,
            title: 'Formadan qayta ariza',
            message: `${existing.firstName} (${formatLeadNumber(existing.number)}) — ${source.name} orqali yana ariza qoldirdi`,
            entityType: 'lead',
            entityId: existing.id,
          })),
        );
        return;
      }

      const assigneeId = await leadAssignmentService.pickAssignee(tx);
      const lead = await tx.lead.create({
        data: {
          firstName: input.firstName,
          phone: input.phone,
          sourceId: source.id,
          courseId: course?.id ?? null,
          notes: comment,
          assignedToId: assigneeId,
          // Tez javob — konversiyaning asosiy omili: yangi ariza muhim
          priority: 'HIGH',
        },
        select: { id: true, number: true },
      });
      await tx.leadActivity.create({
        data: { leadId: lead.id, type: 'CREATED', description: `Ochiq formadan ariza (manba: ${source.name})`, metadata: { via: 'public_form', source: source.key } },
      });
      if (referrer) {
        const referralId = await referralService.attachToLead(tx, lead.id, referrer.code);
        if (referralId) {
          await tx.leadActivity.create({
            data: { leadId: lead.id, type: 'NOTE_ADDED', description: `Taklif kodi bo‘yicha keldi: ${referrer.code} (${referrer.name})`, metadata: { referralId, via: 'public_form' } },
          });
        }
      }
      const targets = await notifyTargets(tx, assigneeId);
      await notificationService.createManyInTransaction(
        tx,
        targets.map((userId) => ({
          userId,
          type: 'NEW_LEAD' as const,
          title: `Yangi ariza: ${source.name}`,
          message: `${input.firstName} (${formatLeadNumber(lead.number)})${course ? ` — ${course.name}` : ''}. Tezroq qo‘ng‘iroq qiling.`,
          entityType: 'lead',
          entityId: lead.id,
        })),
      );
      await auditService.recordInTransaction(tx, {
        userId: null,
        action: 'lead.public_form',
        entityType: 'lead',
        entityId: lead.id,
        metadata: { source: source.key, assignedToId: assigneeId, referralCode: referrer?.code ?? null },
        ...client,
      });
    });
  },
};
