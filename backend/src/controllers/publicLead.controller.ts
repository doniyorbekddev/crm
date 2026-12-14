import type { Request, Response } from 'express';
import { publicLeadService } from '../services/publicLead.service.js';
import { sendCreated, sendSuccess } from '../utils/apiResponse.js';
import { getClientInfo } from '../utils/requestContext.js';
import { publicLeadSchema } from '../validators/publicLead.validator.js';

export const publicLeadController = {
  async form(_req: Request, res: Response): Promise<void> {
    sendSuccess(res, await publicLeadService.form());
  },

  async submit(req: Request, res: Response): Promise<void> {
    const input = publicLeadSchema.parse(req.body);
    await publicLeadService.submit(input, getClientInfo(req));
    sendCreated(res, null, 'Arizangiz qabul qilindi. Tez orada siz bilan bog‘lanamiz.');
  },
};
