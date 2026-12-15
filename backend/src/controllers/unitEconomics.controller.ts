import type { Request, Response } from 'express';
import { z } from 'zod';
import { branchScopeOf } from '../services/branchScope.js';
import { cashForecast, expenseCoverage, mergeSuggestions } from '../services/unitEconomics.service.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { requireAuthUser } from '../utils/requestContext.js';

const coverageQuerySchema = z.object({
  month: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Oy "YYYY-MM" ko‘rinishida bo‘lsin')
    .optional(),
});

/** CRM 5.0, 4-bosqich — unit-iqtisod */
export const unitEconomicsController = {
  async forecast(req: Request, res: Response): Promise<void> {
    sendSuccess(res, await cashForecast(await branchScopeOf(requireAuthUser(req))));
  },

  async expenseCoverage(req: Request, res: Response): Promise<void> {
    const { month } = coverageQuerySchema.parse(req.query);
    sendSuccess(res, await expenseCoverage(month, await branchScopeOf(requireAuthUser(req))));
  },

  async mergeSuggestions(req: Request, res: Response): Promise<void> {
    sendSuccess(res, await mergeSuggestions(await branchScopeOf(requireAuthUser(req))));
  },
};
