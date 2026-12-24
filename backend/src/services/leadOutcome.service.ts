import { prisma } from '../config/database.js';
import { formatLeadNumber } from '../config/leadLabels.js';
import type { CallResult, CampaignResult, LeadStatus } from '../generated/prisma/client.js';
import type { AuthUser } from '../types/auth.js';
import { AppError } from '../utils/AppError.js';
import { addDays, businessDateString, startOfBusinessDay } from '../utils/dates.js';
import type { ClientInfo } from '../utils/requestContext.js';
import type { LeadOutcomeInput } from '../validators/lead.validator.js';
import { auditService } from './audit.service.js';
import { callService } from './call.service.js';
import { followUpService } from './followUp.service.js';
import { findVisibleLeadRef, getLeadAccess, syncLeadNextFollowUp } from './leadAccess.js';
import { leadService, type LeadDetailDto } from './lead.service.js';

type Outcome = LeadOutcomeInput['outcome'];

/** Sinov darsi follow-up'i shu nom bilan yaratiladi — keldi/kelmadi belgilanganda yopiladi */
export const TRIAL_FOLLOW_UP_TITLE = 'Sinov darsi';

interface OutcomeRule {
  /** Qo'ng'iroq yoziladi (sinovga keldi/kelmadi — qo'ng'iroq emas) */
  call: CallResult | null;
  /** Yangi status; null — o'zgarmaydi */
  status: LeadStatus | null;
  /** Keyingi qadam nomi; null — follow-up yo'q */
  followUp: string | null;
  /** Vaqt berilmasa: necha kundan keyin soat 10:00 da */
  defaultDays: number | null;
}

const RULES: Record<Outcome, OutcomeRule> = {
  NO_ANSWER: { call: 'NO_ANSWER', status: null, followUp: 'Qayta qo‘ng‘iroq (javob bermadi)', defaultDays: 1 },
  CALLBACK: { call: 'CALLBACK', status: 'CALLBACK', followUp: 'Qayta qo‘ng‘iroq', defaultDays: null },
  INTERESTED: { call: 'INTERESTED', status: 'INTERESTED', followUp: 'Sinov darsiga taklif qilish', defaultDays: 2 },
  TRIAL_BOOKED: { call: 'INTERESTED', status: 'TRIAL_BOOKED', followUp: TRIAL_FOLLOW_UP_TITLE, defaultDays: null },
  TRIAL_ATTENDED: { call: null, status: 'TRIAL_ATTENDED', followUp: 'Qaror: o‘qishga yozish', defaultDays: 1 },
  TRIAL_MISSED: { call: null, status: 'CALLBACK', followUp: 'Sinovga kelmadi — qayta yozish', defaultDays: 1 },
  LOST: { call: 'NOT_INTERESTED', status: 'LOST', followUp: null, defaultDays: null },
};

const OUTCOME_LABELS: Record<Outcome, string> = {
  NO_ANSWER: 'Javob bermadi',
  CALLBACK: 'Keyinroq qo‘ng‘iroq',
  INTERESTED: 'Qiziqdi',
  TRIAL_BOOKED: 'Sinov darsiga yozildi',
  TRIAL_ATTENDED: 'Sinov darsiga keldi',
  TRIAL_MISSED: 'Sinov darsiga kelmadi',
  LOST: 'Rad etdi',
};

/** Qo'ng'iroq natijasi lid turgan faol kampaniyada qanday ko'rinadi; ro'yxatda yo'q — qo'ng'iroq emas, kampaniyaga yozilmaydi */
const CAMPAIGN_RESULTS: Partial<Record<Outcome, CampaignResult>> = {
  NO_ANSWER: 'NO_ANSWER',
  CALLBACK: 'LATER',
  INTERESTED: 'INTERESTED',
  TRIAL_BOOKED: 'INTERESTED',
  LOST: 'DECLINED',
};

const DAY_MS = 86_400_000;
const MAX_NEXT_DAYS = 120;

/** `days` kundan keyin soat 10:00 (o'quv markaz vaqti) */
function dayAtTen(now: Date, days: number): Date {
  return new Date(startOfBusinessDay(now).getTime() + days * DAY_MS + 10 * 3_600_000);
}

export const leadOutcomeService = {
  /** `fromCampaign` — natija kampaniya oynasidan yozilgan: kontaktni kampaniya xizmati o'zi yangilaydi (ikki marta sanalmasin) */
  async record(
    actor: AuthUser,
    leadId: string,
    input: LeadOutcomeInput,
    client: ClientInfo,
    now: Date = new Date(),
    options: { fromCampaign?: boolean } = {},
  ): Promise<LeadDetailDto> {
    const access = await getLeadAccess(actor);
    const lead = await findVisibleLeadRef(access, leadId);
    const current = await prisma.lead.findUniqueOrThrow({ where: { id: lead.id }, select: { status: true, student: { select: { id: true } } } });
    if (current.student || current.status === 'WON') {
      throw AppError.conflict('O‘quvchiga aylantirilgan lead uchun natija yozilmaydi');
    }
    const rule = RULES[input.outcome];
    const nextAt = input.nextAt ?? (rule.defaultDays !== null ? dayAtTen(now, rule.defaultDays) : null);
    if (nextAt && (nextAt.getTime() < now.getTime() - 5 * 60_000 || nextAt > addDays(now, MAX_NEXT_DAYS))) {
      throw AppError.unprocessable('Kiritilgan ma’lumotlar noto‘g‘ri', [{ field: 'nextAt', message: 'Vaqt hozirdan keyin va 120 kun ichida bo‘lsin' }]);
    }

    // 1) Status (qoidalar — converted/LOST sababi — shu yerda tekshiriladi)
    if (rule.status && rule.status !== current.status) {
      await leadService.setStatus(
        actor,
        lead.id,
        {
          status: rule.status,
          ...(rule.status === 'LOST' ? { lostReasonCode: input.lostReasonCode, lostReason: input.lostReason, recontactAt: input.recontactAt } : {}),
          comment: `Tezkor natija: ${OUTCOME_LABELS[input.outcome]}`,
        },
        client,
      );
    }

    // 2) Muddati kelgan (bugungacha) follow-uplar bajarildi — natija shu ish uchun yozildi.
    //    Sinov keldi/kelmadi — sinov follow-up'i muddatidan qat'i nazar yopiladi.
    const endOfToday = addDays(startOfBusinessDay(now), 1);
    const trialOutcome = input.outcome === 'TRIAL_ATTENDED' || input.outcome === 'TRIAL_MISSED';
    await prisma.$transaction(async (tx) => {
      const due = await tx.followUp.findMany({
        where: {
          leadId: lead.id,
          status: 'PENDING',
          OR: [{ dueAt: { lt: endOfToday } }, ...(trialOutcome ? [{ title: TRIAL_FOLLOW_UP_TITLE }] : [])],
        },
        select: { id: true, title: true },
      });
      if (due.length === 0) return;
      await tx.followUp.updateMany({ where: { id: { in: due.map((item) => item.id) } }, data: { status: 'DONE', completedAt: now } });
      await tx.leadActivity.createMany({
        data: due.map((item) => ({
          leadId: lead.id,
          userId: actor.id,
          type: 'FOLLOW_UP_COMPLETED' as const,
          description: `Follow-up bajarildi: ${item.title} — ${OUTCOME_LABELS[input.outcome]}`.slice(0, 500),
          metadata: { followUpId: item.id, outcome: input.outcome },
        })),
      });
      await syncLeadNextFollowUp(tx, lead.id);
    });

    // 3) Qo'ng'iroq jurnali
    if (rule.call) {
      await callService.create(
        actor,
        { leadId: lead.id, direction: 'OUTGOING', status: 'COMPLETED', result: rule.call, durationSec: 0, ...(input.note ? { notes: input.note } : {}) },
        client,
      );
    }

    // 4) Keyingi qadam
    if (rule.followUp && nextAt) {
      const trial = input.outcome === 'TRIAL_BOOKED';
      await followUpService.create(
        actor,
        {
          leadId: lead.id,
          title: rule.followUp,
          dueAt: nextAt,
          // Sinov darsi — 2 soat oldin eslatiladi (ota-onaga qo'ng'iroq qilib eslatishga ulgurish uchun)
          ...(trial ? { remindAt: new Date(Math.max(now.getTime(), nextAt.getTime() - 2 * 3_600_000)), priority: 'HIGH' as const } : {}),
          ...(input.note && !rule.call ? { notes: input.note } : {}),
        },
        client,
      );
    }

    // 5) Faol kampaniya: lid kartasidan yozilgan qo'ng'iroq ham kampaniya hisobiga kiradi
    const campaignResult = CAMPAIGN_RESULTS[input.outcome];
    if (campaignResult && !options.fromCampaign) {
      await prisma.campaignMember.updateMany({
        where: { leadId: lead.id, campaign: { status: 'ACTIVE' } },
        data: {
          result: campaignResult,
          attempts: { increment: 1 },
          lastContactAt: now,
          nextContactAt: nextAt ? new Date(`${businessDateString(nextAt)}T00:00:00Z`) : null,
          note: input.note?.slice(0, 500) ?? null,
        },
      });
    }

    await auditService.record({
      userId: actor.id,
      action: 'lead.outcome_recorded',
      entityType: 'lead',
      entityId: lead.id,
      metadata: { outcome: input.outcome, lead: formatLeadNumber(lead.number), nextAt: nextAt?.toISOString() ?? null },
      ...client,
    });
    return leadService.getById(actor, lead.id);
  },
};
