import { z } from 'zod';
import type { Request, Response } from 'express';
import { studentRetentionService } from '../services/studentRetention.service.js';
import { studentService } from '../services/student.service.js';
import { telegramInviteService } from '../services/telegramInvite.service.js';
import { sendCreated, sendSuccess } from '../utils/apiResponse.js';
import { getClientInfo, requireAuthUser } from '../utils/requestContext.js';
import { idParamSchema } from '../validators/common.validator.js';
import { retentionActionSchema, retentionListQuerySchema, studentReturnDateSchema } from '../validators/student.validator.js';

const monthQuerySchema = z.object({ month: z.string().trim().max(7).optional() });
const churnQuerySchema = z.object({ months: z.coerce.number().int().min(1).max(12).default(6) });

/** O'quvchini saqlash (CRM 5.0, 3-bosqich): xavfdagilar, choralar, qaytish kuni, oylik hisobot, ota-ona Telegrami */
export const studentRetentionController = {
  async list(req: Request, res: Response): Promise<void> {
    const query = retentionListQuerySchema.parse(req.query);
    sendSuccess(res, await studentRetentionService.list(requireAuthUser(req), query));
  },

  async churn(req: Request, res: Response): Promise<void> {
    const { months } = churnQuerySchema.parse(req.query);
    sendSuccess(res, await studentRetentionService.churn(requireAuthUser(req), months));
  },

  async actions(req: Request, res: Response): Promise<void> {
    const { id } = idParamSchema.parse(req.params);
    sendSuccess(res, await studentRetentionService.actions(requireAuthUser(req), id));
  },

  async addAction(req: Request, res: Response): Promise<void> {
    const { id } = idParamSchema.parse(req.params);
    const input = retentionActionSchema.parse(req.body);
    sendCreated(res, await studentRetentionService.addAction(requireAuthUser(req), id, input, getClientInfo(req)), 'Chora yozildi');
  },

  async setReturnDate(req: Request, res: Response): Promise<void> {
    const { id } = idParamSchema.parse(req.params);
    const input = studentReturnDateSchema.parse(req.body);
    sendSuccess(res, await studentService.setReturnDate(requireAuthUser(req), id, input, getClientInfo(req)), { message: 'Qaytish kuni saqlandi' });
  },

  async monthlyReport(req: Request, res: Response): Promise<void> {
    const { id } = idParamSchema.parse(req.params);
    const { month } = monthQuerySchema.parse(req.query);
    sendSuccess(res, await studentRetentionService.monthlyReport(requireAuthUser(req), id, month));
  },

  async parentTelegram(req: Request, res: Response): Promise<void> {
    const { id } = idParamSchema.parse(req.params);
    sendSuccess(res, await telegramInviteService.parentStatus(requireAuthUser(req), id));
  },

  async parentTelegramInvite(req: Request, res: Response): Promise<void> {
    const { id } = idParamSchema.parse(req.params);
    sendSuccess(res, await telegramInviteService.parentInvite(requireAuthUser(req), id, getClientInfo(req)), { message: 'Taklif havolasi tayyor' });
  },
};
