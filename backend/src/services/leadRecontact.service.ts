import { prisma } from '../config/database.js';
import { LEAD_LOST_REASON_LABELS } from '../config/leadLabels.js';
import { env } from '../config/env.js';
import { dateColumn, startOfBusinessDay } from '../utils/dates.js';
import { syncLeadNextFollowUp } from './leadAccess.js';

/** Qayta aloqa follow-up'i shu soatdan keyin yaratiladi (o'quv markaz vaqti) — tunda emas */
const START_HOUR = 9;
/** Follow-up muddati: shu kuni soat 10:00 (kech qolgan bo'lsa — hozir) */
const DUE_HOUR = 10;
const REMIND_MINUTES_BEFORE = 30;
const BATCH_SIZE = 100;

function localHour(now: Date): number {
  return new Date(now.getTime() + env.APP_UTC_OFFSET_MINUTES * 60_000).getUTCHours();
}

/**
 * "Bahorda qayta aloqa" (CRM 5.0, 2-bosqich): yo'qotilgan lidning `recontactAt` kuni kelganda lid
 * "Qayta qo'ng'iroq" holatiga qaytariladi va mas'ul xodimga follow-up yaratiladi (eslatmani
 * follow-up jobi o'zi yuboradi). Har lid bir marta: `recontactAt` tozalanadi.
 */
export async function createDueRecontacts(now: Date = new Date()): Promise<number> {
  if (localHour(now) < START_HOUR) return 0;
  const today = dateColumn(now);
  const leads = await prisma.lead.findMany({
    where: { deletedAt: null, status: 'LOST', recontactAt: { lte: today } },
    select: {
      id: true,
      lostReason: true,
      lostReasonCode: true,
      assignedTo: { select: { id: true, status: true, deletedAt: true } },
      createdBy: { select: { id: true, status: true, deletedAt: true } },
    },
    orderBy: { recontactAt: 'asc' },
    take: BATCH_SIZE,
  });
  if (leads.length === 0) return 0;

  const dueAtTen = new Date(startOfBusinessDay(now).getTime() + DUE_HOUR * 3_600_000);
  const dueAt = dueAtTen > now ? dueAtTen : now;
  const remindAt = new Date(Math.max(now.getTime(), dueAt.getTime() - REMIND_MINUTES_BEFORE * 60_000));
  const active = (user: { id: string; status: string; deletedAt: Date | null } | null) =>
    user && user.status === 'ACTIVE' && !user.deletedAt ? user.id : null;

  for (const lead of leads) {
    const assigneeId = active(lead.assignedTo) ?? active(lead.createdBy);
    const reason = lead.lostReasonCode ? LEAD_LOST_REASON_LABELS[lead.lostReasonCode] : null;
    await prisma.$transaction(async (tx) => {
      // Parallel ishlagan boshqa nusxa ulgurgan bo'lsa — qayta yaratilmaydi
      const claimed = await tx.lead.updateMany({
        where: { id: lead.id, status: 'LOST', recontactAt: { not: null } },
        data: { status: 'CALLBACK', recontactAt: null, lostReason: null, lostReasonCode: null },
      });
      if (claimed.count === 0) return;
      const followUp = await tx.followUp.create({
        data: {
          leadId: lead.id,
          assignedToId: assigneeId,
          title: 'Qayta aloqa: avval yo‘qotilgan lid',
          notes: [reason ? `Oldingi sabab: ${reason}` : null, lead.lostReason].filter(Boolean).join('. ') || null,
          priority: 'HIGH',
          dueAt,
          remindAt,
        },
        select: { id: true },
      });
      await tx.leadActivity.create({
        data: {
          leadId: lead.id,
          type: 'STATUS_CHANGED',
          description: `Qayta aloqa vaqti keldi: Yo‘qotildi → Qayta qo‘ng‘iroq${reason ? `. Oldingi sabab: ${reason}` : ''}`.slice(0, 500),
          metadata: {
            from: 'LOST',
            to: 'CALLBACK',
            reason: 'recontact',
            lostReasonCode: lead.lostReasonCode,
            lostReason: lead.lostReason,
            followUpId: followUp.id,
          },
        },
      });
      await syncLeadNextFollowUp(tx, lead.id);
    });
  }
  return leads.length;
}

