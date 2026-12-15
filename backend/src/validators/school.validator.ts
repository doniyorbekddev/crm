import { z } from 'zod';
import { clearableField, normalizePhone } from './common.validator.js';

/** Maktablar (CRM 5.0, 6-bosqich): hudud va hamkorlik */
export const SCHOOL_ZONES = ['NEAR', 'MEDIUM', 'FAR'] as const;
export const SCHOOL_PARTNER_STATUSES = ['NONE', 'CONTACTED', 'AGREED', 'ACTIVE', 'DECLINED'] as const;

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

const text = (max: number, label: string) =>
  z
    .string()
    .transform((value) => value.trim().replace(/\s+/g, ' '))
    .pipe(z.string().min(1).max(max, `${label} ${max} belgidan oshmasin`));

export const schoolSchema = z.object({
  name: z
    .string('Maktab nomini kiriting')
    .transform((value) => value.trim().replace(/\s+/g, ' '))
    .pipe(z.string().min(2, 'Nom kamida 2 belgi').max(120, 'Nom 120 belgidan oshmasin')),
  number: clearableField(z.coerce.number('Raqam noto‘g‘ri').int('Raqam butun son bo‘lsin').min(1, 'Raqam 1 dan katta').max(999, 'Raqam 999 dan oshmasin')),
  area: clearableField(text(120, 'Mo‘ljal')),
  zone: clearableField(z.enum(SCHOOL_ZONES, 'Hudud noto‘g‘ri')),
  partnerStatus: z.enum(SCHOOL_PARTNER_STATUSES, 'Hamkorlik holati noto‘g‘ri').optional(),
  contactName: clearableField(text(120, 'Ism')),
  contactPhone: clearableField(
    z
      .string()
      .trim()
      .transform(normalizePhone)
      .pipe(z.string().regex(/^\+\d{9,15}$/, 'Telefon raqam noto‘g‘ri (masalan: +998901234567)')),
  ),
  nextStep: clearableField(text(255, 'Keyingi qadam')),
  nextStepAt: clearableField(z.string().trim().regex(DATE_ONLY, 'Sana YYYY-MM-DD ko‘rinishida bo‘lsin')),
  notes: clearableField(text(1000, 'Izoh')),
  isActive: z.boolean().optional(),
});

export type SchoolInput = z.infer<typeof schoolSchema>;

export const schoolListQuerySchema = z.object({
  includeInactive: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => value === 'true'),
});

/** Manzildan aniqlangan maktab raqamlari — qaysilari qo'llanadi */
export const schoolDetectApplySchema = z.object({
  numbers: z.array(z.coerce.number().int().min(1).max(999)).min(1, 'Kamida bitta maktabni tanlang').max(200),
});
