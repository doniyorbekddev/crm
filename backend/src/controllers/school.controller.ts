import type { Request, Response } from 'express';
import { z } from 'zod';
import { schoolService } from '../services/school.service.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { getClientInfo, requireAuthUser } from '../utils/requestContext.js';
import { idParamSchema } from '../validators/common.validator.js';
import { schoolDetectApplySchema, schoolListQuerySchema, schoolSchema } from '../validators/school.validator.js';

const branchQuerySchema = z.object({ branchId: z.string().trim().min(1).max(50).optional() });

/** Maktablar: hudud (masofa) tahlili va hamkorlik (CRM 5.0, 6-bosqich) */
export const schoolController = {
  async list(req: Request, res: Response): Promise<void> {
    const query = { ...schoolListQuerySchema.parse(req.query), ...branchQuerySchema.parse(req.query) };
    sendSuccess(res, await schoolService.list(requireAuthUser(req), query));
  },

  async options(req: Request, res: Response): Promise<void> {
    sendSuccess(res, await schoolService.options(requireAuthUser(req)));
  },

  async create(req: Request, res: Response): Promise<void> {
    const input = schoolSchema.parse(req.body);
    sendSuccess(res, await schoolService.create(requireAuthUser(req), input, getClientInfo(req)), { statusCode: 201, message: 'Maktab qo‘shildi' });
  },

  async update(req: Request, res: Response): Promise<void> {
    const { id } = idParamSchema.parse(req.params);
    const input = schoolSchema.parse(req.body);
    sendSuccess(res, await schoolService.update(requireAuthUser(req), id, input, getClientInfo(req)), { message: 'Maktab saqlandi' });
  },

  async detect(req: Request, res: Response): Promise<void> {
    sendSuccess(res, await schoolService.detect(requireAuthUser(req)));
  },

  async applyDetection(req: Request, res: Response): Promise<void> {
    const { numbers } = schoolDetectApplySchema.parse(req.body);
    sendSuccess(res, await schoolService.applyDetection(requireAuthUser(req), numbers, getClientInfo(req)), { message: 'Maktablar bog‘landi' });
  },
};
