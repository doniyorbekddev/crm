import type { Request, Response } from 'express';
import { collectionService } from '../services/collection.service.js';
import { buildPaginationMeta, sendCreated, sendSuccess } from '../utils/apiResponse.js';
import { requireAuthUser } from '../utils/requestContext.js';
import { collectionContactsQuerySchema, collectionWorklistQuerySchema, createCollectionContactSchema } from '../validators/collection.validator.js';

/** Kassa ishi: bugungi qarz yig'ish ro'yxati va aloqa jurnali */
export const collectionController = {
  async worklist(req: Request, res: Response): Promise<void> {
    const query = collectionWorklistQuerySchema.parse(req.query);
    const { items, total } = await collectionService.worklist(requireAuthUser(req), query);
    sendSuccess(res, items, { meta: buildPaginationMeta(query.page, query.limit, total) });
  },

  async summary(req: Request, res: Response): Promise<void> {
    const query = collectionWorklistQuerySchema.parse(req.query);
    sendSuccess(res, await collectionService.summary(requireAuthUser(req), query));
  },

  async contacts(req: Request, res: Response): Promise<void> {
    const { studentId } = collectionContactsQuerySchema.parse(req.query);
    sendSuccess(res, await collectionService.contacts(requireAuthUser(req), studentId));
  },

  async createContact(req: Request, res: Response): Promise<void> {
    const input = createCollectionContactSchema.parse(req.body);
    sendCreated(res, await collectionService.createContact(requireAuthUser(req), input), 'Aloqa natijasi saqlandi');
  },
};
