import { z } from 'zod';
import type { LeadLostReason, LeadPriority, LeadStatus } from '../generated/prisma/client.js';
import { clearableField, emailSchema, nameSchema, optionalField, paginationQuerySchema, phoneSchema } from './common.validator.js';

export const LEAD_STATUSES = [
  'NEW',
  'CONTACTED',
  'CALLBACK',
  'INTERESTED',
  'TRIAL_BOOKED',
  'TRIAL_ATTENDED',
  'NEGOTIATION',
  'WON',
  'LOST',
] as const satisfies readonly LeadStatus[];

export const LEAD_LOST_REASON_CODES = [
  'SEASON',
  'DISTANCE',
  'MONEY',
  'PARENT',
  'OTHER_CENTER',
  'BUSY',
  'NO_CONTACT',
  'NOT_INTERESTED',
  'MOVED',
  'OTHER',
] as const satisfies readonly LeadLostReason[];

export const LEAD_PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'] as const satisfies readonly LeadPriority[];
export const LEAD_TEMPERATURES = ['COLD', 'WARM', 'HOT', 'VERY_HOT'] as const;

const idSchema = z.string().trim().min(1).max(50);

/** "NEW,CONTACTED" → ["NEW", "CONTACTED"] */
const statusListSchema = z
  .string()
  .optional()
  .transform((value) =>
    value
      ? value
          .split(',')
          .map((item) => item.trim())
          .filter((item) => item.length > 0)
      : undefined,
  )
  .pipe(z.array(z.enum(LEAD_STATUSES, 'Status noto‘g‘ri')).optional());

export const leadFilterQuerySchema = z.object({
  search: paginationQuerySchema.shape.search,
  status: statusListSchema,
  sourceId: idSchema.optional(),
  courseId: idSchema.optional(),
  /** Maktab bo'yicha (6-bosqich: maktablar sahifasidan o'tish) */
  schoolId: idSchema.optional(),
  /** "me" — menga biriktirilgan, "unassigned" — biriktirilmagan, yoki xodim ID */
  assignedTo: idSchema.optional(),
  priority: z.enum(LEAD_PRIORITIES, 'Muhimlik noto‘g‘ri').optional(),
  temperature: z.enum(LEAD_TEMPERATURES, 'Qizish darajasi noto‘g‘ri').optional(),
  createdFrom: z.coerce.date('Sana noto‘g‘ri').optional(),
  createdTo: z.coerce.date('Sana noto‘g‘ri').optional(),
  followUp: z.enum(['overdue', 'today', 'upcoming', 'none'], 'Follow-up filtri noto‘g‘ri').optional(),
});

/** Avtomatik taqsimot qoidalari — ro'yxat to'liq almashtiriladi */
export const assignmentRulesSchema = z.object({
  rules: z
    .array(
      z.object({
        userId: z.string().trim().min(1).max(50),
        weight: z.coerce.number().int().min(1, 'Vazn kamida 1').max(10, 'Vazn 10 dan oshmasin').default(1),
        dailyLimit: z.coerce.number().int().min(0).max(200).default(0),
        isActive: z.boolean().default(true),
      }),
    )
    .max(50, 'Juda ko‘p xodim'),
});

export type AssignmentRulesInput = z.infer<typeof assignmentRulesSchema>;

export const leadListQuerySchema = paginationQuerySchema.omit({ search: true }).extend({
  ...leadFilterQuerySchema.shape,
  sortBy: z.enum(['createdAt', 'updatedAt', 'nextFollowUpAt', 'firstName', 'priority', 'score', 'number']).default('createdAt'),
});

export const leadKanbanQuerySchema = leadFilterQuerySchema.omit({ status: true }).extend({
  perColumn: z.coerce.number().int().min(1).max(100).default(30),
});

const telegramSchema = z
  .string()
  .trim()
  .transform((value) => (value.startsWith('@') ? value : `@${value}`))
  .pipe(z.string().regex(/^@[A-Za-z0-9_]{3,63}$/, 'Telegram username noto‘g‘ri (masalan: @username)'));

const leadFieldsSchema = z.object({
  firstName: nameSchema('Ism'),
  lastName: optionalField(z.string().trim().max(100, 'Familiya juda uzun')),
  /** Lead va ota-ona telefoni — ikkalasi ixtiyoriy, lekin kamida bittasi shart (withLeadRules) */
  phone: optionalField(phoneSchema),
  parentPhone: optionalField(phoneSchema),
  telegram: optionalField(telegramSchema),
  email: optionalField(emailSchema),
  age: optionalField(z.coerce.number('Yosh raqam bo‘lishi kerak').int().min(3, 'Yosh noto‘g‘ri').max(100, 'Yosh noto‘g‘ri')),
  gender: optionalField(z.enum(['MALE', 'FEMALE'], 'Jins noto‘g‘ri')),
  address: optionalField(z.string().trim().max(255, 'Manzil juda uzun')),
  /** Qaysi maktabda o'qiydi: berilmasa (tahrirda) — o'zgarmaydi, null — tozalanadi */
  schoolId: clearableField(idSchema),
  /** Ro'yxatdagi manba yoki `sourceName` — o'zi yozgan manba (bo'lmasa yaratiladi) */
  sourceId: optionalField(z.string().trim().min(1).max(50)),
  sourceName: optionalField(z.string().trim().min(2, 'Manba nomi kamida 2 belgi').max(100, 'Manba nomi juda uzun')),
  courseId: optionalField(idSchema),
  priority: z.enum(LEAD_PRIORITIES, 'Muhimlik noto‘g‘ri').default('MEDIUM'),
  notes: optionalField(z.string().trim().max(2000, 'Izoh 2000 belgidan oshmasligi kerak')),
});

export const LEAD_PHONE_REQUIRED_MESSAGE = 'Iltimos, lid yoki ota-onaning telefon raqamidan kamida bittasini kiriting.';

/** Kamida bitta telefon va manba (ro'yxatdan yoki yozilgan) — xato tegishli maydonlarga biriktiriladi */
function withLeadRules<T extends z.ZodType<{ phone?: string | undefined; parentPhone?: string | undefined; sourceId?: string | undefined; sourceName?: string | undefined }>>(schema: T) {
  return schema.superRefine((value, context) => {
    if (!value.phone && !value.parentPhone) {
      for (const path of ['phone', 'parentPhone']) {
        context.addIssue({ code: 'custom', path: [path], message: LEAD_PHONE_REQUIRED_MESSAGE });
      }
    }
    if (!value.sourceId && !value.sourceName) {
      context.addIssue({ code: 'custom', path: ['sourceId'], message: 'Manbani tanlang yoki o‘zingiz yozing' });
    }
  });
}

const createLeadFieldsSchema = leadFieldsSchema.extend({
  assignedToId: optionalField(idSchema),
  /** Do‘stini taklif qilgan o‘quvchining kodi: R00045 */
  referralCode: optionalField(z.string().trim().max(16, 'Kod 16 belgidan oshmasligi kerak')),
  /** Shu telefon raqamli lead mavjud bo‘lsa ham yaratish */
  allowDuplicate: z.boolean().default(false),
});

export const createLeadSchema = withLeadRules(createLeadFieldsSchema);
export const updateLeadSchema = withLeadRules(leadFieldsSchema);

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * LOST uchun sabab ro'yxatdan tanlanadi (`lostReasonCode`), matn — ixtiyoriy izoh ("Boshqa sabab"da majburiy).
 * `recontactAt` — shu kuni qayta aloqa follow-up'i yaratiladi (mavsumiy sababda standart: keyingi 15-fevral).
 */
export const updateLeadStatusSchema = z
  .object({
    status: z.enum(LEAD_STATUSES, 'Status noto‘g‘ri'),
    lostReasonCode: optionalField(z.enum(LEAD_LOST_REASON_CODES, 'Sabab noto‘g‘ri')),
    lostReason: optionalField(z.string().trim().max(255, 'Sabab 255 belgidan oshmasligi kerak')),
    recontactAt: optionalField(z.string().trim().regex(DATE_ONLY, 'Sana YYYY-MM-DD ko‘rinishida bo‘lsin')),
    comment: optionalField(z.string().trim().max(500, 'Izoh 500 belgidan oshmasligi kerak')),
  })
  .superRefine((values, context) => {
    if (values.status !== 'LOST') return;
    if (!values.lostReasonCode) {
      context.addIssue({ code: 'custom', path: ['lostReasonCode'], message: 'Yo‘qotilish sababini tanlang' });
    } else if (values.lostReasonCode === 'OTHER' && !values.lostReason) {
      context.addIssue({ code: 'custom', path: ['lostReason'], message: 'Sababni qisqacha yozing' });
    }
  });

/** Bir nechta leadni birdaniga biriktirish (ro'yxatdagi ommaviy amal) */
export const bulkAssignLeadsSchema = z.object({
  ids: z.array(idSchema).min(1, 'Kamida bitta lead tanlang').max(100, 'Bir martada 100 tadan ko‘p lead biriktirib bo‘lmaydi'),
  assignedToId: idSchema.nullable(),
});

export const assignLeadSchema = z.object({
  assignedToId: idSchema.nullable(),
});

export const leadActivityQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

export const createLeadNoteSchema = z.object({
  content: z.string('Izoh matnini kiriting').trim().min(1, 'Izoh matnini kiriting').max(2000, 'Izoh 2000 belgidan oshmasligi kerak'),
});

export const leadNoteParamsSchema = z.object({ id: idSchema, noteId: idSchema });

export type LeadFilterQuery = z.infer<typeof leadFilterQuerySchema>;
export type LeadListQuery = z.infer<typeof leadListQuerySchema>;
export type LeadKanbanQuery = z.infer<typeof leadKanbanQuerySchema>;
export type CreateLeadInput = z.infer<typeof createLeadSchema>;
export type UpdateLeadInput = z.infer<typeof updateLeadSchema>;
export type UpdateLeadStatusInput = z.infer<typeof updateLeadStatusSchema>;
export type AssignLeadInput = z.infer<typeof assignLeadSchema>;
export type LeadActivityQuery = z.infer<typeof leadActivityQuerySchema>;
export type CreateLeadNoteInput = z.infer<typeof createLeadNoteSchema>;
export type BulkAssignLeadsInput = z.infer<typeof bulkAssignLeadsSchema>;

/**
 * Tezkor natija (CRM 5.0, 2-bosqich): bir bosishda qo'ng'iroq yoziladi, status o'zgaradi va keyingi qadam
 * (follow-up yoki sinov darsi vaqti) qo'yiladi. Bugungi muddati kelgan follow-uplar bajarildi deb yopiladi.
 */
export const LEAD_OUTCOMES = ['NO_ANSWER', 'CALLBACK', 'INTERESTED', 'TRIAL_BOOKED', 'TRIAL_ATTENDED', 'TRIAL_MISSED', 'LOST'] as const;

export const leadOutcomeSchema = z
  .object({
    outcome: z.enum(LEAD_OUTCOMES, 'Natija noto‘g‘ri'),
    note: optionalField(z.string().trim().max(500, 'Izoh 500 belgidan oshmasligi kerak')),
    /** Keyingi aloqa yoki sinov darsi vaqti (sinov va "keyinroq" uchun majburiy) */
    nextAt: optionalField(z.coerce.date('Sana va vaqt noto‘g‘ri')),
    lostReasonCode: optionalField(z.enum(LEAD_LOST_REASON_CODES, 'Sabab noto‘g‘ri')),
    lostReason: optionalField(z.string().trim().max(255, 'Sabab 255 belgidan oshmasligi kerak')),
    recontactAt: optionalField(z.string().trim().regex(DATE_ONLY, 'Sana YYYY-MM-DD ko‘rinishida bo‘lsin')),
  })
  .superRefine((values, context) => {
    if ((values.outcome === 'CALLBACK' || values.outcome === 'TRIAL_BOOKED') && !values.nextAt) {
      context.addIssue({
        code: 'custom',
        path: ['nextAt'],
        message: values.outcome === 'TRIAL_BOOKED' ? 'Sinov darsi kuni va vaqtini kiriting' : 'Qachon qayta qo‘ng‘iroq qilishni kiriting',
      });
    }
    if (values.outcome === 'LOST') {
      if (!values.lostReasonCode) context.addIssue({ code: 'custom', path: ['lostReasonCode'], message: 'Yo‘qotilish sababini tanlang' });
      else if (values.lostReasonCode === 'OTHER' && !values.lostReason) context.addIssue({ code: 'custom', path: ['lostReason'], message: 'Sababni qisqacha yozing' });
    }
  });

export type LeadOutcomeInput = z.infer<typeof leadOutcomeSchema>;
