import type { Request, Response } from 'express';
import { z } from 'zod';
import { campaignService } from '../services/campaign.service.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { getClientInfo, requireAuthUser } from '../utils/requestContext.js';
import { idParamSchema } from '../validators/common.validator.js';
import { campaignMembersQuerySchema, campaignResultSchema, campaignSegmentsQuerySchema, createCampaignSchema } from '../validators/campaign.validator.js';

const memberParamsSchema = z.object({ id: idParamSchema.shape.id, memberId: idParamSchema.shape.id });

/** Qayta aloqa kampaniyalari (CRM 5.0, 6-bosqich) */
export const campaignController = {
  async list(req: Request, res: Response): Promise<void> {
    sendSuccess(res, await campaignService.list(requireAuthUser(req)));
  },

  async segments(req: Request, res: Response): Promise<void> {
    sendSuccess(res, await campaignService.segments(requireAuthUser(req), campaignSegmentsQuerySchema.parse(req.query)));
  },

  async create(req: Request, res: Response): Promise<void> {
    const input = createCampaignSchema.parse(req.body);
    sendSuccess(res, await campaignService.create(requireAuthUser(req), input, getClientInfo(req)), { statusCode: 201, message: 'Kampaniya ochildi' });
  },

  async get(req: Request, res: Response): Promise<void> {
    const { id } = idParamSchema.parse(req.params);
    sendSuccess(res, await campaignService.get(requireAuthUser(req), id));
  },

  async members(req: Request, res: Response): Promise<void> {
    const { id } = idParamSchema.parse(req.params);
    const query = campaignMembersQuerySchema.parse(req.query);
    const { items, total } = await campaignService.members(requireAuthUser(req), id, query);
    sendSuccess(res, items, { meta: { page: query.page, limit: query.limit, total, totalPages: Math.max(1, Math.ceil(total / query.limit)) } });
  },

  async recordResult(req: Request, res: Response): Promise<void> {
    const { id, memberId } = memberParamsSchema.parse(req.params);
    const input = campaignResultSchema.parse(req.body);
    sendSuccess(res, await campaignService.recordResult(requireAuthUser(req), id, memberId, input, getClientInfo(req)), { message: 'Natija yozildi' });
  },

  async close(req: Request, res: Response): Promise<void> {
    const { id } = idParamSchema.parse(req.params);
    sendSuccess(res, await campaignService.close(requireAuthUser(req), id, getClientInfo(req)), { message: 'Kampaniya yopildi' });
  },
};
