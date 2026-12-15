import type { Request, Response } from 'express';
import { z } from 'zod';
import { MODULE_KEYS } from '../config/modules.js';
import { moduleSettingsService } from '../services/moduleSettings.service.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { getClientInfo, requireAuthUser } from '../utils/requestContext.js';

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
};
