import type { Request, Response } from 'express';
import { z } from 'zod';
import { MODULE_KEYS } from '../config/modules.js';
import { moduleSettingsService } from '../services/moduleSettings.service.js';
import { modulePilotService } from '../services/modulePilot.service.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { getClientInfo, requireAuthUser } from '../utils/requestContext.js';

const pilotSchema = z.object({
  /** Bo'sh ro'yxat — pilot to'xtatiladi (modul hammaga ishlaydi) */
  courseIds: z.array(z.string().trim().min(1).max(50)).max(20, 'Ko‘pi bilan 20 kurs'),
  since: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Sana YYYY-MM-DD ko‘rinishida bo‘lsin')
    .optional(),
});

const modulesSchema = z.object({
  disabled: z.array(z.enum(MODULE_KEYS, 'Modul noto‘g‘ri')).max(MODULE_KEYS.length),
});

/** Modullarni yoqish va o'chirish (CRM 5.0, 5-bosqich) */
export const moduleSettingsController = {
  async list(_req: Request, res: Response): Promise<void> {
    sendSuccess(res, await moduleSettingsService.list());
  },

  async save(req: Request, res: Response): Promise<void> {
    const { disabled } = modulesSchema.parse(req.body);
    sendSuccess(res, await moduleSettingsService.save(requireAuthUser(req), disabled, getClientInfo(req)), { message: 'Modullar saqlandi' });
  },

  /** Uy vazifasi piloti (6-bosqich): qaysi kurslarda sinalyapti */
  async pilot(_req: Request, res: Response): Promise<void> {
    sendSuccess(res, await modulePilotService.get());
  },

  async savePilot(req: Request, res: Response): Promise<void> {
    const input = pilotSchema.parse(req.body);
    const saved = await modulePilotService.save(requireAuthUser(req), input, getClientInfo(req));
    sendSuccess(res, saved, { message: saved ? 'Pilot saqlandi' : 'Pilot to‘xtatildi' });
  },

  async pilotReport(_req: Request, res: Response): Promise<void> {
    sendSuccess(res, await modulePilotService.report());
  },
};
