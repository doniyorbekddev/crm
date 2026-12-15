import { Router } from 'express';
import { PERMISSIONS } from '../config/permissions.js';
import { attendanceController } from '../controllers/attendance.controller.js';
import { groupController } from '../controllers/group.controller.js';
import { masteryController } from '../controllers/mastery.controller.js';
import { telegramController } from '../controllers/telegram.controller.js';
import { unitEconomicsController } from '../controllers/unitEconomics.controller.js';
import { authenticate } from '../middleware/authenticate.js';
import { requirePermission } from '../middleware/requirePermission.js';

export const groupRouter = Router();

groupRouter.use(authenticate);

groupRouter.get('/', requirePermission(PERMISSIONS.GROUP_VIEW), groupController.list);
/** Minimal hajmdan kichik guruhlar va birlashtirish tavsiyasi (CRM 5.0, 4-bosqich) — boshqaruv vositasi */
groupRouter.get('/merge-suggestions', requirePermission(PERMISSIONS.GROUP_MANAGE), unitEconomicsController.mergeSuggestions);
groupRouter.get('/:id', requirePermission(PERMISSIONS.GROUP_VIEW), groupController.getById);
/** O'qituvchi almashinuvi tarixi (kim qaysi davrda dars bergan) */
groupRouter.get('/:id/teacher-history', requirePermission(PERMISSIONS.GROUP_VIEW), groupController.teacherHistory);
groupRouter.get('/:id/mastery', requirePermission(PERMISSIONS.GROUP_VIEW), masteryController.group);
groupRouter.get('/:id/attendance', requirePermission(PERMISSIONS.ATTENDANCE_VIEW), attendanceController.getSheet);
groupRouter.get('/:id/attendance/month', requirePermission(PERMISSIONS.ATTENDANCE_VIEW), attendanceController.month);
groupRouter.get('/:id/attendance/month/export', requirePermission(PERMISSIONS.ATTENDANCE_VIEW), attendanceController.monthExport);
/** Chop etiladigan Telegram taklifnomalari (QR) — kod yaratadi, shuning uchun POST */
groupRouter.post('/:id/telegram-invites', requirePermission(PERMISSIONS.PORTAL_MANAGE), telegramController.groupInvites);
groupRouter.post('/:id/attendance', requirePermission(PERMISSIONS.ATTENDANCE_MARK), attendanceController.mark);
groupRouter.post('/', requirePermission(PERMISSIONS.GROUP_MANAGE), groupController.create);
groupRouter.put('/:id', requirePermission(PERMISSIONS.GROUP_MANAGE), groupController.update);
groupRouter.delete('/:id', requirePermission(PERMISSIONS.GROUP_MANAGE), groupController.remove);
