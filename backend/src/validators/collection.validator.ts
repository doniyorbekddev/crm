import { z } from 'zod';
import { paginationQuerySchema } from './common.validator.js';

const idSchema = z.string().trim().min(1).max(50);
const dateSchema = z
  .string('Sanani kiriting')
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Sana noto‘g‘ri (format: 2026-12-14)');

/**
 * Kassa ishi bo'limlari:
 *  today — bugun ishlash kerak bo'lganlar (buzilgan va'da, bugungi va'da, kechikkan, bugun to'lov kuni);
 *  overdue / dueToday / dueSoon — muddat bo'yicha; promised — va'da kutilmoqda; broken — va'da buzilgan;
 *  noParentPhone — qarzi bor, lekin ota-ona telefoni yozilmagan (telefon yig'ish kampaniyasi).
 */
export const COLLECTION_BUCKETS = ['today', 'overdue', 'dueToday', 'dueSoon', 'promised', 'broken', 'noParentPhone'] as const;
export type CollectionBucket = (typeof COLLECTION_BUCKETS)[number];

export const collectionWorklistQuerySchema = paginationQuerySchema.extend({
  bucket: z.enum(COLLECTION_BUCKETS, 'Bo‘lim noto‘g‘ri').default('today'),
  groupId: idSchema.optional(),
  search: z.string().trim().max(100).optional(),
});
export type CollectionWorklistQuery = z.infer<typeof collectionWorklistQuerySchema>;

export const COLLECTION_RESULTS = ['PROMISED', 'NO_ANSWER', 'CALL_BACK', 'REFUSED', 'WRONG_NUMBER', 'CLAIMS_PAID', 'OTHER'] as const;
export const COLLECTION_CHANNELS = ['CALL', 'MESSAGE', 'IN_PERSON'] as const;

export const createCollectionContactSchema = z
  .object({
    studentId: idSchema,
    channel: z.enum(COLLECTION_CHANNELS, 'Aloqa turi noto‘g‘ri').default('CALL'),
    result: z.enum(COLLECTION_RESULTS, 'Natijani tanlang'),
    promisedDate: dateSchema.optional().nullable(),
    promisedAmount: z.coerce.number('Summa raqam bo‘lishi kerak').positive('Summa musbat bo‘lsin').max(999_999_999).optional().nullable(),
    nextContactDate: dateSchema.optional().nullable(),
    note: z.string().trim().max(500, 'Izoh 500 belgidan oshmasin').optional().nullable(),
  })
  .superRefine((value, ctx) => {
    if (value.result === 'PROMISED' && !value.promisedDate) {
      ctx.addIssue({ code: 'custom', path: ['promisedDate'], message: 'Va’da sanasini kiriting' });
    }
    if (value.result !== 'PROMISED' && (value.promisedDate || value.promisedAmount)) {
      ctx.addIssue({ code: 'custom', path: ['promisedDate'], message: 'Va’da sanasi faqat “To‘lashga va’da berdi” natijasida' });
    }
  });
export type CreateCollectionContactInput = z.infer<typeof createCollectionContactSchema>;

export const collectionContactsQuerySchema = z.object({ studentId: idSchema });
