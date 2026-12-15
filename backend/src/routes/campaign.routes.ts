import { Router } from 'express';
import { PERMISSIONS } from '../config/permissions.js';
import { campaignController } from '../controllers/campaign.controller.js';
import { authenticate } from '../middleware/authenticate.js';
import { requirePermission } from '../middleware/requirePermission.js';

/**
 * Qayta aloqa kampaniyalari (CRM 5.0, 6-bosqich): ko'rish va natija yozish — lidlar bilan ishlaydiganlar
 * (sotuvchi faqat o'ziga biriktirilganlarni); ochish va yopish — lidlarni taqsimlaydiganlar.
 */
export const campaignRouter = Router();

campaignRouter.use(authenticate, requirePermission(PERMISSIONS.LEAD_VIEW));

campaignRouter.get('/', campaignController.list);
campaignRouter.get('/segments', requirePermission(PERMISSIONS.LEAD_ASSIGN), campaignController.segments);
campaignRouter.post('/', requirePermission(PERMISSIONS.LEAD_ASSIGN), campaignController.create);
campaignRouter.get('/:id', campaignController.get);
campaignRouter.get('/:id/members', campaignController.members);
campaignRouter.post('/:id/members/:memberId/result', requirePermission(PERMISSIONS.LEAD_UPDATE), campaignController.recordResult);
campaignRouter.post('/:id/close', requirePermission(PERMISSIONS.LEAD_ASSIGN), campaignController.close);
