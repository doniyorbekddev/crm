import { z } from 'zod';
import { nameSchema, optionalField, phoneSchema } from './common.validator.js';

/**
 * Ochiq lid formasi (CRM 5.0, 2-bosqich). `source` — manba kaliti havoladan (`?s=instagram`), noma'lum bo'lsa
 * "Veb-sayt". `website` — honeypot: odam ko'rmaydi, bot to'ldiradi; to'ldirilsa ariza jimgina tashlanadi.
 */
export const publicLeadSchema = z.object({
  firstName: nameSchema('Ism'),
  phone: phoneSchema,
  courseId: optionalField(z.string().trim().min(1).max(50)),
  source: optionalField(z.string().trim().max(40)),
  comment: optionalField(z.string().trim().max(300, 'Izoh 300 belgidan oshmasligi kerak')),
  /** Do'stini taklif qilgan o'quvchining kodi (`?ref=R00045`, taklif kartochkasidagi QR) — 6-bosqich */
  ref: optionalField(z.string().trim().max(16)),
  website: z.string().max(200).optional(),
});

export type PublicLeadInput = z.infer<typeof publicLeadSchema>;
