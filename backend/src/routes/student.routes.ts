import { Router } from 'express';
import { PERMISSIONS } from '../config/permissions.js';
import { attendanceAnalyticsController } from '../controllers/attendanceSession.controller.js';
import { parentController } from '../controllers/parent.controller.js';
import { billingController } from '../controllers/billing.controller.js';
import { paymentScheduleController } from '../controllers/paymentSchedule.controller.js';
import { curriculumController } from '../controllers/curriculum.controller.js';
import { portalController } from '../controllers/portal.controller.js';
import { telegramController } from '../controllers/telegram.controller.js';
import { studentController } from '../controllers/student.controller.js';
import { studentRetentionController } from '../controllers/studentRetention.controller.js';
import { studentDuplicatesController } from '../controllers/studentDuplicates.controller.js';
import { masteryController } from '../controllers/mastery.controller.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireAnyPermission, requirePermission } from '../middleware/requirePermission.js';
import { heavyLimiter } from '../middleware/rateLimiter.js';

export const studentRouter = Router();

studentRouter.use(authenticate);

studentRouter.get('/', requirePermission(PERMISSIONS.STUDENT_VIEW), studentController.list);
studentRouter.get('/summary', requirePermission(PERMISSIONS.STUDENT_VIEW), studentController.summary);
studentRouter.get('/at-risk', requirePermission(PERMISSIONS.STUDENT_VIEW), studentController.atRisk);
// O'quvchini saqlash: xavfdagilar ro'yxati (o'qituvchi — o'z guruhlari) va oylik chiqib ketish
studentRouter.get('/retention', requirePermission(PERMISSIONS.STUDENT_VIEW), studentRetentionController.list);
// "Bu telefon bor": shu raqamli o'quvchilar — yangi yozuvda ogohlantirish, profilda boshqa kurslari (5-bosqich)
studentRouter.get('/phone-matches', requirePermission(PERMISSIONS.STUDENT_VIEW), studentDuplicatesController.phoneMatches);
studentRouter.get('/churn', requirePermission(PERMISSIONS.STUDENT_MANAGE), studentRetentionController.churn);
studentRouter.get('/export', heavyLimiter, requirePermission(PERMISSIONS.STUDENT_VIEW), requirePermission(PERMISSIONS.REPORT_EXPORT), studentController.export);
studentRouter.get('/:id', requirePermission(PERMISSIONS.STUDENT_VIEW), studentController.getById);
studentRouter.get('/:id/profile', requirePermission(PERMISSIONS.STUDENT_VIEW), studentController.profile);
studentRouter.get('/:id/weekly-report', requirePermission(PERMISSIONS.STUDENT_VIEW), studentController.weeklyReport);
// Mavzu o'zlashtirishi va oylik progress tarixi (TZ §26–27)
studentRouter.get('/:id/mastery', requirePermission(PERMISSIONS.STUDENT_VIEW), masteryController.student);
studentRouter.get('/:id/progress-history', requirePermission(PERMISSIONS.STUDENT_VIEW), masteryController.studentHistory);
studentRouter.get('/:id/homework', requirePermission(PERMISSIONS.HOMEWORK_VIEW), studentController.homework);
studentRouter.get('/:id/exams', requirePermission(PERMISSIONS.EXAM_VIEW), studentController.exams);
studentRouter.get('/:id/parents', requirePermission(PERMISSIONS.PARENT_VIEW), parentController.forStudent);
studentRouter.get('/:id/attendance', requirePermission(PERMISSIONS.ATTENDANCE_VIEW), studentController.attendanceHistory);
studentRouter.get('/:id/attendance/calendar', requirePermission(PERMISSIONS.ATTENDANCE_VIEW), attendanceAnalyticsController.calendar);
studentRouter.get('/:id/payment-schedule', requireAnyPermission(PERMISSIONS.DEBT_VIEW, PERMISSIONS.PAYMENT_VIEW), paymentScheduleController.get);
studentRouter.get('/:id/billing-history', requireAnyPermission(PERMISSIONS.DEBT_VIEW, PERMISSIONS.PAYMENT_VIEW), billingController.studentHistory);
studentRouter.post('/:id/payment-schedule/generate', requirePermission(PERMISSIONS.PAYMENT_CREATE), paymentScheduleController.generate);
studentRouter.put('/:id/payment-schedule', requirePermission(PERMISSIONS.PAYMENT_CREATE), paymentScheduleController.replace);
studentRouter.post('/:id/payment-schedule/cancel', requirePermission(PERMISSIONS.PAYMENT_CANCEL_CHARGE), paymentScheduleController.cancel);
studentRouter.get('/:id/group-history', requirePermission(PERMISSIONS.STUDENT_VIEW), studentController.groupHistory);
studentRouter.get('/:id/status-history', requirePermission(PERMISSIONS.STUDENT_VIEW), studentController.statusHistory);
studentRouter.get('/:id/curriculum', requirePermission(PERMISSIONS.STUDENT_VIEW), curriculumController.studentProgress);
studentRouter.get('/:id/risk', requirePermission(PERMISSIONS.STUDENT_VIEW), studentController.risk);
studentRouter.get('/:id/retention-actions', requirePermission(PERMISSIONS.STUDENT_VIEW), studentRetentionController.actions);
studentRouter.post('/:id/retention-actions', requirePermission(PERMISSIONS.STUDENT_VIEW), studentRetentionController.addAction);
studentRouter.get('/:id/monthly-report', requirePermission(PERMISSIONS.STUDENT_VIEW), studentRetentionController.monthlyReport);
// Ota-onani Telegram botga ulash: holat (o'qish) va QR havola — to'lov qabul qiluvchi ham ochadi (birinchi to'lovda)
studentRouter.get('/:id/parent-telegram', requirePermission(PERMISSIONS.STUDENT_VIEW), studentRetentionController.parentTelegram);
studentRouter.post(
  '/:id/parent-telegram',
  requirePermission(PERMISSIONS.STUDENT_VIEW),
  requireAnyPermission(PERMISSIONS.STUDENT_MANAGE, PERMISSIONS.PARENT_MANAGE, PERMISSIONS.PAYMENT_CREATE),
  studentRetentionController.parentTelegramInvite,
);
studentRouter.post('/portal-accounts/bulk', requirePermission(PERMISSIONS.PORTAL_MANAGE), heavyLimiter, portalController.bulkCreateStudentAccounts);
studentRouter.post('/:id/portal-account', requirePermission(PERMISSIONS.PORTAL_MANAGE), portalController.createStudentAccount);
studentRouter.post('/:id/portal-account/reset-password', requirePermission(PERMISSIONS.PORTAL_MANAGE), portalController.resetStudentPassword);
studentRouter.get('/:id/telegram-link', requirePermission(PERMISSIONS.PORTAL_MANAGE), telegramController.linkForStudent);
// Bitta o'quvchiga/ota-onaga xabar: o'quvchini boshqaruvchi yoki unga vazifa beruvchi xodim (o'qituvchi — faqat o'z guruhi)
studentRouter.post('/:id/message', heavyLimiter, requireAnyPermission(PERMISSIONS.STUDENT_MANAGE, PERMISSIONS.HOMEWORK_MANAGE), studentController.sendMessage);
studentRouter.post('/:id/transfer', requirePermission(PERMISSIONS.STUDENT_MANAGE), studentController.transferGroup);
/** Qo'shimcha o'quv guruhlari (PMT: ikkinchi fan) — moliyaga ta'sir qilmaydi */
studentRouter.post('/:id/groups', requirePermission(PERMISSIONS.STUDENT_MANAGE), studentController.addGroup);
studentRouter.post('/:id/groups/:groupId/remove', requirePermission(PERMISSIONS.STUDENT_MANAGE), studentController.removeGroup);
// PMT: qo'shimcha guruh o'qituvchisi ulushi — maosh hisobiga ta'sir qiladi, shuning uchun maosh huquqi
studentRouter.put('/:id/groups/:groupId/share', requirePermission(PERMISSIONS.SALARY_CALCULATE), studentController.setGroupShare);
studentRouter.post('/', requirePermission(PERMISSIONS.STUDENT_MANAGE), studentController.create);
// Manbasi noma'lum (lidsiz) o'quvchilarni mos lidlarga bog'lash — lidlar ham ko'rinishi kerak
studentRouter.post('/lead-links', heavyLimiter, requirePermission(PERMISSIONS.STUDENT_MANAGE), requirePermission(PERMISSIONS.LEAD_VIEW_ALL), studentController.linkLeads);
studentRouter.put('/:id', requirePermission(PERMISSIONS.STUDENT_MANAGE), studentController.update);
studentRouter.patch('/:id/status', requirePermission(PERMISSIONS.STUDENT_MANAGE), studentController.setStatus);
studentRouter.patch('/:id/return-date', requirePermission(PERMISSIONS.STUDENT_MANAGE), studentRetentionController.setReturnDate);
studentRouter.delete('/:id', requirePermission(PERMISSIONS.STUDENT_MANAGE), studentController.remove);
