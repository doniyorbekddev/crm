import type { Request, Response } from 'express';
import { z } from 'zod';
import { phoneMatches } from '../services/studentDuplicates.service.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { requireAuthUser } from '../utils/requestContext.js';
import { normalizePhone } from '../validators/common.validator.js';

const phoneField = z
  .string()
  .trim()
  .max(32)
  .optional()
  .transform((value) => (value ? normalizePhone(value) : undefined))
  .refine((value) => value === undefined || /^\+\d{9,15}$/.test(value), 'Telefon raqam noto‘g‘ri');

const querySchema = z.object({
  phone: phoneField,
  parentPhone: phoneField,
  excludeId: z.string().trim().min(1).max(50).optional(),
});

/** "Bu telefon bor" ogohlantirishi (CRM 5.0, 5-bosqich) */
export const studentDuplicatesController = {
  async phoneMatches(req: Request, res: Response): Promise<void> {
    const query = querySchema.parse(req.query);
    const phones = [query.phone, query.parentPhone].filter((value): value is string => Boolean(value));
    sendSuccess(res, await phoneMatches(requireAuthUser(req), phones, query.excludeId));
  },
};
