import { Router } from 'express';
import { PERMISSIONS } from '../config/permissions.js';
import { schoolController } from '../controllers/school.controller.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireAnyPermission, requirePermission } from '../middleware/requirePermission.js';

/**
 * Maktablar (CRM 5.0, 6-bosqich): ko'rish — lid yoki o'quvchi bilan ishlaydiganlar; qo'shish, tahrirlash va
 * manzildan aniqlash — lidlarni taqsimlaydiganlar (`lead.assign`: sotuv rahbari, admin).
 */
export const schoolRouter = Router();

schoolRouter.use(authenticate);

schoolRouter.get('/', requireAnyPermission(PERMISSIONS.LEAD_VIEW, PERMISSIONS.STUDENT_VIEW), schoolController.list);
schoolRouter.get('/options', requireAnyPermission(PERMISSIONS.LEAD_VIEW, PERMISSIONS.STUDENT_VIEW), schoolController.options);
schoolRouter.get('/detect', requirePermission(PERMISSIONS.LEAD_ASSIGN), schoolController.detect);
schoolRouter.post('/detect/apply', requirePermission(PERMISSIONS.LEAD_ASSIGN), schoolController.applyDetection);
schoolRouter.post('/', requirePermission(PERMISSIONS.LEAD_ASSIGN), schoolController.create);
schoolRouter.put('/:id', requirePermission(PERMISSIONS.LEAD_ASSIGN), schoolController.update);
