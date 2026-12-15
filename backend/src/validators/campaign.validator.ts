import { z } from 'zod';
import { optionalField } from './common.validator.js';

/** Qayta aloqa kampaniyalari (CRM 5.0, 6-bosqich) */
export const CAMPAIGN_SEGMENTS = ['LOST_SEASON', 'LOST_OTHER', 'CALLBACK', 'FROZEN', 'LEFT', 'REFERRAL_ASK'] as const;
export type CampaignSegment = (typeof CAMPAIGN_SEGMENTS)[number];

export const CAMPAIGN_RESULTS = ['NO_ANSWER', 'INTERESTED', 'LATER', 'DECLINED'] as const;

/** Ro'yxat filtri: natija, hali qo'ng'iroq qilinmagan yoki o'quvchiga aylangan */
export const CAMPAIGN_MEMBER_FILTERS = ['PENDING', 'CONVERTED', 'DUE', ...CAMPAIGN_RESULTS] as const;

const LOST_REASONS = ['SEASON', 'DISTANCE', 'MONEY', 'PARENT', 'OTHER_CENTER', 'BUSY', 'NO_CONTACT', 'NOT_INTERESTED', 'MOVED', 'OTHER'] as const;

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const dateOnly = z.string().trim().regex(DATE_ONLY, 'Sana YYYY-MM-DD ko‘rinishida bo‘lsin');
const idSchema = z.string().trim().min(1).max(50);

const unique = <T>(items: T[]) => [...new Set(items)];

export const createCampaignSchema = z
  .object({
    name: z
      .string('Kampaniya nomini kiriting')
      .transform((value) => value.trim().replace(/\s+/g, ' '))
      .pipe(z.string().min(2, 'Nom kamida 2 belgi').max(120, 'Nom 120 belgidan oshmasin')),
    segments: z.array(z.enum(CAMPAIGN_SEGMENTS, 'Ro‘yxat noto‘g‘ri')).min(1, 'Kamida bitta ro‘yxatni tanlang').max(CAMPAIGN_SEGMENTS.length).transform(unique),
    assigneeIds: z.array(idSchema).min(1, 'Kamida bitta xodimni tanlang').max(30, 'Ko‘pi bilan 30 xodim').transform(unique),
    startsOn: optionalField(dateOnly),
    endsOn: optionalField(dateOnly),
    branchId: optionalField(idSchema),
  })
  .superRefine((values, context) => {
    if (values.startsOn && values.endsOn && values.endsOn < values.startsOn) {
      context.addIssue({ code: 'custom', path: ['endsOn'], message: 'Tugash sanasi boshlanishidan oldin bo‘lmasin' });
    }
  });

export type CreateCampaignInput = z.infer<typeof createCampaignSchema>;

export const campaignSegmentsQuerySchema = z.object({ branchId: optionalField(idSchema) });

export const campaignMembersQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  filter: optionalField(z.enum(CAMPAIGN_MEMBER_FILTERS, 'Filtr noto‘g‘ri')),
  segment: optionalField(z.enum(CAMPAIGN_SEGMENTS, 'Ro‘yxat noto‘g‘ri')),
  /** "me" — menga biriktirilganlar */
  assignee: optionalField(idSchema),
  search: optionalField(z.string().trim().max(100)),
});

export type CampaignMembersQuery = z.infer<typeof campaignMembersQuerySchema>;

export const campaignResultSchema = z
  .object({
    result: z.enum(CAMPAIGN_RESULTS, 'Natija noto‘g‘ri'),
    note: optionalField(z.string().trim().max(500, 'Izoh 500 belgidan oshmasligi kerak')),
    /** Keyingi aloqa kuni ("keyinroq" uchun majburiy); o'quvchi "qaytadi" desa — qaytish kuni */
    nextContactAt: optionalField(dateOnly),
    /** Lid rad etsa — sabab (standart: qiziqmaydi) */
    lostReasonCode: optionalField(z.enum(LOST_REASONS, 'Sabab noto‘g‘ri')),
  })
  .superRefine((values, context) => {
    if (values.result === 'LATER' && !values.nextContactAt) {
      context.addIssue({ code: 'custom', path: ['nextContactAt'], message: 'Qachon qayta qo‘ng‘iroq qilishni kiriting' });
    }
  });

export type CampaignResultInput = z.infer<typeof campaignResultSchema>;
