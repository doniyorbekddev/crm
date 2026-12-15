import { z } from 'zod';
import { clearableField, emailSchema, nameSchema, optionalField, paginationQuerySchema, phoneSchema } from './common.validator.js';

export const STUDENT_STATUSES = ['ACTIVE', 'FROZEN', 'COMPLETED', 'DROPPED', 'GRADUATED', 'ALUMNI'] as const;
export const RISK_LEVELS = ['HEALTHY', 'ATTENTION', 'AT_RISK', 'CRITICAL'] as const;

const idSchema = z.string().trim().min(1).max(50);

const moneySchema = z.coerce
  .number('Summa raqam bo‘lishi kerak')
  .int('Summa butun son bo‘lishi kerak')
  .min(0, 'Summa manfiy bo‘lishi mumkin emas')
  .max(999_999_999, 'Summa juda katta');

/** "2026-10-01" ko‘rinishidagi sana */
const dateOnlySchema = z
  .string('Sanani kiriting')
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Sana formati: 2026-10-01')
  .transform((value) => new Date(`${value}T00:00:00.000Z`));

export const studentListQuerySchema = paginationQuerySchema.extend({
  status: z.enum(STUDENT_STATUSES, 'Holat noto‘g‘ri').optional(),
  riskLevel: z.enum(RISK_LEVELS, 'Xavf darajasi noto‘g‘ri').optional(),
  courseId: idSchema.optional(),
  groupId: idSchema.optional(),
  /** O‘qituvchi (foydalanuvchi ID) — shu o‘qituvchi guruhlaridagi o‘quvchilar */
  teacherId: idSchema.optional(),
  sortBy: z.enum(['createdAt', 'firstName', 'startDate', 'number']).default('createdAt'),
  /** Filial bo‘yicha filtr (faqat barcha filialni ko‘ra oladigan xodim uchun) */
  branchId: optionalField(idSchema),
});

const studentFieldsSchema = z.object({
  firstName: nameSchema('Ism'),
  lastName: nameSchema('Familiya'),
  /** O'quvchi va ota-ona telefoni — ikkalasi ham ixtiyoriy, lekin kamida bittasi bo'lishi shart (pastdagi refine) */
  phone: optionalField(phoneSchema),
  parentPhone: optionalField(phoneSchema),
  telegram: optionalField(z.string().trim().max(64)),
  email: optionalField(emailSchema),
  birthDate: optionalField(dateOnlySchema),
  gender: optionalField(z.enum(['MALE', 'FEMALE'], 'Jins noto‘g‘ri')),
  address: optionalField(z.string().trim().max(255, 'Manzil juda uzun')),
  /** Qaysi maktabda o'qiydi (6-bosqich): tahrirda berilmasa — o'zgarmaydi, null — tozalanadi */
  schoolId: clearableField(idSchema),
  courseId: z.string('Kursni tanlang').trim().min(1, 'Kursni tanlang').max(50),
  groupId: optionalField(idSchema),
  contractNumber: optionalField(z.string().trim().max(50, 'Shartnoma raqami juda uzun')),
  /** Bo‘sh bo‘lsa — kursning joriy yakuniy narxi olinadi */
  contractPrice: optionalField(moneySchema),
  startDate: dateOnlySchema,
  notes: optionalField(z.string().trim().max(2000, 'Izoh juda uzun')),
});

export const STUDENT_PHONE_REQUIRED_MESSAGE = 'Iltimos, o‘quvchi yoki ota-onaning telefon raqamidan kamida bittasini kiriting.';

/** Kamida bitta telefon: xato ikkala maydonga ham biriktiriladi — forma ikkalasini belgilaydi */
const withContactPhone = <T extends z.ZodType<{ phone?: string | undefined; parentPhone?: string | undefined }>>(schema: T) =>
  schema.superRefine((value, context) => {
    if (value.phone || value.parentPhone) return;
    for (const path of ['phone', 'parentPhone']) {
      context.addIssue({ code: 'custom', path: [path], message: STUDENT_PHONE_REQUIRED_MESSAGE });
    }
  });

/**
 * Yangi o'quvchi manbasi (CRM 5.0, 2-bosqich): ro'yxatdan (`sourceId`) yoki yozilgan (`sourceName`). Telefon va ism
 * mos lid bo'lsa o'quvchi o'shanga bog'lanadi, aks holda shu manba bilan tezkor lid yaratiladi (standart — walk-in).
 */
export const createStudentSchema = withContactPhone(
  studentFieldsSchema.extend({
    sourceId: optionalField(idSchema),
    sourceName: optionalField(z.string().trim().min(2, 'Manba nomi juda qisqa').max(100, 'Manba nomi juda uzun')),
  }),
);
export const updateStudentSchema = withContactPhone(studentFieldsSchema);

export const LEAVE_REASON_CODES = [
  'SEASON',
  'STUDY_LOAD',
  'TRAVEL',
  'HEALTH',
  'MONEY',
  'DISTANCE',
  'SCHEDULE',
  'NOT_SATISFIED',
  'OTHER_CENTER',
  'PRACTICE',
  'OTHER',
] as const;

/** "2026-03-01" — sana satr ko'rinishida qoladi (o'quv markaz kuni bilan solishtiriladi) */
const dayStringSchema = z
  .string('Sanani kiriting')
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Sana formati: 2026-03-01');

/**
 * Muzlatish va ketishda sabab ro'yxatdan majburiy ("Boshqa" — izoh bilan); muzlatishda qaytish kuni ham majburiy
 * (shu kuni mas'ulga "bog'laning" vazifasi tushadi). Tashlab ketganda qaytish kuni ixtiyoriy.
 */
export const updateStudentStatusSchema = z
  .object({
    status: z.enum(STUDENT_STATUSES, 'Holat noto‘g‘ri'),
    /** Nima uchun o‘zgartirildi — tarixda va auditda saqlanadi */
    reason: optionalField(z.string().trim().max(255, 'Sabab juda uzun')),
    reasonCode: optionalField(z.enum(LEAVE_REASON_CODES, 'Sababni ro‘yxatdan tanlang')),
    returnDate: optionalField(dayStringSchema),
  })
  .superRefine((value, ctx) => {
    const leaving = value.status === 'FROZEN' || value.status === 'DROPPED';
    if (!leaving) return;
    if (!value.reasonCode) ctx.addIssue({ code: 'custom', path: ['reasonCode'], message: 'Sababni ro‘yxatdan tanlang' });
    if (value.reasonCode === 'OTHER' && !value.reason) ctx.addIssue({ code: 'custom', path: ['reason'], message: '«Boshqa sabab» uchun izoh yozing' });
    if (value.status === 'FROZEN' && !value.returnDate) ctx.addIssue({ code: 'custom', path: ['returnDate'], message: 'Qachon qaytishini belgilang' });
  });

/** Muzlatilgan/ketgan o'quvchining qaytish kunini keyin belgilash yoki o'zgartirish */
export const studentReturnDateSchema = z.object({
  returnDate: dayStringSchema.nullable(),
});

export const RETENTION_ACTION_KINDS = ['CALLED_PARENT', 'TALKED_STUDENT', 'EXTRA_LESSON', 'GROUP_CHANGE', 'PAYMENT_PLAN', 'MEETING', 'OTHER'] as const;

export const retentionActionSchema = z
  .object({
    kind: z.enum(RETENTION_ACTION_KINDS, 'Chorani tanlang'),
    note: optionalField(z.string().trim().max(500, 'Izoh juda uzun')),
  })
  .superRefine((value, ctx) => {
    if (value.kind === 'OTHER' && !value.note) ctx.addIssue({ code: 'custom', path: ['note'], message: '«Boshqa chora» uchun izoh yozing' });
  });

export const retentionListQuerySchema = z.object({
  /** Faqat shu haftada chora yozilmaganlar */
  pending: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => value === 'true'),
});

/** Leadni o‘quvchiga aylantirish — ma'lumotlar leaddan olinadi, qolganini shu yerda to‘ldiriladi */
export const convertLeadSchema = z.object({
  courseId: optionalField(idSchema),
  groupId: optionalField(idSchema),
  contractNumber: optionalField(z.string().trim().max(50, 'Shartnoma raqami juda uzun')),
  contractPrice: optionalField(moneySchema),
  startDate: optionalField(dateOnlySchema),
  parentPhone: optionalField(phoneSchema),
});

/** Mavjud lidsiz o'quvchilarni telefon + ism bo'yicha lidlarga bog'lash: avval ko'rish, keyin `apply: true` */
export const linkStudentLeadsSchema = z.object({ apply: z.boolean().default(false) });

export type StudentListQuery = z.infer<typeof studentListQuerySchema>;
export type CreateStudentInput = z.infer<typeof createStudentSchema>;
export type LinkStudentLeadsInput = z.infer<typeof linkStudentLeadsSchema>;
export type UpdateStudentInput = z.infer<typeof updateStudentSchema>;
export const atRiskQuerySchema = z.object({
  levels: z
    .string()
    .optional()
    .transform((value) =>
      value
        ? value
            .split(',')
            .map((item) => item.trim().toUpperCase())
            .filter((item): item is (typeof RISK_LEVELS)[number] => (RISK_LEVELS as readonly string[]).includes(item))
        : undefined,
    ),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type AtRiskQuery = z.infer<typeof atRiskQuerySchema>;
export type UpdateStudentStatusInput = z.infer<typeof updateStudentStatusSchema>;
export type ConvertLeadInput = z.infer<typeof convertLeadSchema>;

/** Guruhga o‘tkazish; `groupId` bo‘sh bo‘lsa — o‘quvchi guruhdan chiqariladi */
export const transferStudentGroupSchema = z.object({
  groupId: z
    .string()
    .trim()
    .max(50)
    .nullable()
    .optional()
    .transform((value) => (value ? value : null)),
  reason: z.string('Sababni kiriting').trim().min(3, 'Sabab kamida 3 belgidan iborat bo‘lsin').max(255, 'Sabab juda uzun'),
});

export type TransferStudentGroupInput = z.infer<typeof transferStudentGroupSchema>;

/** Qo'shimcha o'quv guruhiga qo'shish (masalan, PMT ikkinchi fani) — moliyaviy yozuv yaratmaydi */
export const addStudentGroupSchema = z.object({
  groupId: z.string('Guruhni tanlang').trim().min(1, 'Guruhni tanlang').max(50),
  reason: optionalField(z.string().trim().max(255, 'Sabab juda uzun')),
});
export type AddStudentGroupInput = z.infer<typeof addStudentGroupSchema>;

/** PMT: qo'shimcha guruh o'qituvchisi ulushi (oylik to'lovdan, %) */
export const studentGroupShareSchema = z.object({
  commissionShare: z
    .number('Ulushni kiriting')
    .min(0, 'Ulush 0 dan kam bo‘lmaydi')
    .max(100, 'Ulush 100% dan oshmaydi')
    .refine((value) => Math.round(value * 100) === value * 100, 'Ko‘pi bilan 2 xona kasr'),
});
export type StudentGroupShareInput = z.infer<typeof studentGroupShareSchema>;

/** Qo'shimcha guruhdan chiqarish — boshqa guruhlar va o'quvchi profili o'zgarmaydi */
export const removeStudentGroupSchema = z.object({
  reason: z.string('Sababni kiriting').trim().min(3, 'Sabab kamida 3 belgi').max(255, 'Sabab juda uzun'),
});
export type RemoveStudentGroupInput = z.infer<typeof removeStudentGroupSchema>;

/** Xodimdan o'quvchiga yoki ota-onasiga bitta xabar (ilova ichida + bog'langan Telegram) */
export const studentMessageSchema = z.object({
  audience: z.enum(['STUDENT', 'PARENT', 'BOTH'], 'Qabul qiluvchi noto‘g‘ri').default('STUDENT'),
  title: z.string('Sarlavhani kiriting').trim().min(3, 'Sarlavha kamida 3 belgi').max(120, 'Sarlavha 120 belgidan oshmasin'),
  message: z.string('Xabar matnini kiriting').trim().min(5, 'Xabar kamida 5 belgi').max(1000, 'Xabar 1000 belgidan oshmasin'),
});

export type StudentMessageInput = z.infer<typeof studentMessageSchema>;

export type StudentReturnDateInput = z.infer<typeof studentReturnDateSchema>;
export type RetentionActionInput = z.infer<typeof retentionActionSchema>;
