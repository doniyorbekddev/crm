import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { prisma } from '../src/config/database.js';
import { isMonthlyReportTime, resolveReportMonth, sendMonthlyReports } from '../src/services/monthlyReport.service.js';
import { studentRetentionService } from '../src/services/studentRetention.service.js';
import { buildSignals, riskLevelFromSignals } from '../src/services/studentRisk.service.js';
import { addDays, businessDateString, startOfBusinessDay, startOfBusinessMonth, startOfBusinessWeek } from '../src/utils/dates.js';
import { moneyUz } from '../src/utils/money.js';
import { bearer, createUserWithToken } from './helpers/auth.js';
import { hasTestDatabase, resetDatabase, seedRolesAndPermissions } from './helpers/db.js';
import { createCourse, createGroup } from './helpers/fixtures.js';

const app = createApp();
const HOUR = 3_600_000;

describe('3 signalli xavf darajasi (CRM 5.0, 3-bosqich)', () => {
  const base = { totalMarks: 6, trailingAbsences: 0, hasSchedule: true, overdueDays: 0, examRecent: null as number | null, examEarlier: null as number | null };
  const level = (patch: Partial<typeof base>) => {
    const raw = { ...base, ...patch };
    return riskLevelFromSignals(buildSignals(raw), raw.trailingAbsences);
  };

  it('kritik — 2 ta signal yoki 4+ dars ketma-ket; faqat to‘lov — e’tibor; ma’lumot yo‘q — null', () => {
    expect(level({})).toBe('HEALTHY');
    expect(level({ overdueDays: 6 })).toBe('HEALTHY');
    expect(level({ overdueDays: 7 })).toBe('ATTENTION');
    expect(level({ trailingAbsences: 2 })).toBe('AT_RISK');
    expect(level({ trailingAbsences: 3 })).toBe('AT_RISK');
    expect(level({ trailingAbsences: 4 })).toBe('CRITICAL');
    expect(level({ trailingAbsences: 2, overdueDays: 7 })).toBe('CRITICAL');
    expect(level({ examEarlier: 80, examRecent: 65 })).toBe('AT_RISK');
    expect(level({ examEarlier: 80, examRecent: 70 })).toBe('HEALTHY');
    expect(level({ examEarlier: 80, examRecent: 60, overdueDays: 30 })).toBe('CRITICAL');
    // Bitta belgi — davomat signali uchun yetarli emas; jadval ham yo'q → baho berilmaydi
    expect(level({ totalMarks: 1, trailingAbsences: 1, hasSchedule: false })).toBeNull();
    expect(level({ totalMarks: 0, hasSchedule: false })).toBeNull();

    const signals = buildSignals({ ...base, trailingAbsences: 2, overdueDays: 12 });
    expect(signals.filter((signal) => signal.active).map((signal) => `${signal.label}: ${signal.value}`)).toEqual(['Ketma-ket kelmaslik: 2 dars', 'To‘lov kechikishi: 12 kun']);
  });
});

let phoneSeq = 0;

async function seedStudent(courseId: string, data: { name: string; groupId?: string | null; parentPhone?: string | null; status?: 'ACTIVE' | 'FROZEN'; riskLevel?: 'CRITICAL' | 'AT_RISK' | 'ATTENTION' | 'HEALTHY' | null }) {
  phoneSeq += 1;
  return prisma.student.create({
    data: {
      firstName: data.name,
      lastName: 'Saqlash',
      phone: `+99893${String(1_000_000 + phoneSeq).slice(-7)}`,
      parentPhone: data.parentPhone ?? null,
      courseId,
      groupId: data.groupId ?? null,
      contractPrice: 500_000,
      startDate: new Date('2026-09-01'),
      status: data.status ?? 'ACTIVE',
      riskLevel: data.riskLevel ?? null,
      riskSignals:
        data.riskLevel === 'CRITICAL'
          ? [
              { key: 'absences', label: 'Ketma-ket kelmaslik', active: true, hasData: true, value: '3 dars', hint: '' },
              { key: 'payment', label: 'To‘lov kechikishi', active: true, hasData: true, value: '20 kun', hint: '' },
              { key: 'grades', label: 'Baho tushdi', active: false, hasData: false, value: '—', hint: '' },
            ]
          : undefined,
    },
  });
}

/** Bugundan `days` kun keyingi o'quv markaz sanasi */
function dayAhead(days: number): string {
  return businessDateString(addDays(new Date(), days));
}

describe.skipIf(!hasTestDatabase)('O‘quvchini saqlash: muzlatish sababi, xavfdagilar, oylik hisobot, ota-ona Telegrami', () => {
  beforeEach(async () => {
    await resetDatabase();
    await seedRolesAndPermissions();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('muzlatishda sabab va qaytish kuni majburiy; qaytganda tozalanadi; qaytish kunini keyin o‘zgartirish mumkin', async () => {
    const course = await createCourse();
    const student = await seedStudent(course.id, { name: 'Muzlat' });
    const { token } = await createUserWithToken(app, { role: 'ADMIN' });
    const patch = (body: object) => request(app).patch(`/api/students/${student.id}/status`).set(bearer(token)).send(body);

    const empty = await patch({ status: 'FROZEN' });
    expect(empty.status).toBe(422);
    expect(empty.body.errors.map((error: { field: string }) => error.field).sort()).toEqual(['reasonCode', 'returnDate']);
    const other = await patch({ status: 'FROZEN', reasonCode: 'OTHER', returnDate: dayAhead(30) });
    expect(other.body.errors).toEqual([{ field: 'reason', message: '«Boshqa sabab» uchun izoh yozing' }]);
    const past = await patch({ status: 'FROZEN', reasonCode: 'SEASON', returnDate: dayAhead(0) });
    expect(past.status).toBe(422);
    expect(past.body.errors).toEqual([{ field: 'returnDate', message: 'Qaytish kuni ertangi kundan bir yilgacha bo‘lsin' }]);
    const tooFar = await patch({ status: 'FROZEN', reasonCode: 'SEASON', returnDate: dayAhead(400) });
    expect(tooFar.status).toBe(422);

    const frozen = await patch({ status: 'FROZEN', reasonCode: 'SEASON', reason: 'Bahorda qaytadi', returnDate: dayAhead(60) });
    expect(frozen.status).toBe(200);
    expect(frozen.body.data).toMatchObject({ status: 'FROZEN', leaveReason: 'SEASON', expectedReturnAt: dayAhead(60) });

    const moved = await request(app).patch(`/api/students/${student.id}/return-date`).set(bearer(token)).send({ returnDate: dayAhead(90) });
    expect(moved.status).toBe(200);
    expect(moved.body.data.expectedReturnAt).toBe(dayAhead(90));

    const back = await patch({ status: 'ACTIVE' });
    expect(back.body.data).toMatchObject({ status: 'ACTIVE', leaveReason: null, expectedReturnAt: null });
    const notLeaving = await request(app).patch(`/api/students/${student.id}/return-date`).set(bearer(token)).send({ returnDate: dayAhead(10) });
    expect(notLeaving.status).toBe(409);

    // Tashlab ketganda qaytish kuni ixtiyoriy, sabab majburiy
    expect((await patch({ status: 'DROPPED' })).status).toBe(422);
    const dropped = await patch({ status: 'DROPPED', reasonCode: 'OTHER_CENTER' });
    expect(dropped.body.data).toMatchObject({ status: 'DROPPED', leaveReason: 'OTHER_CENTER', expectedReturnAt: null });

    const history = await request(app).get(`/api/students/${student.id}/status-history`).set(bearer(token));
    expect(history.body.data.map((row: { toStatus: string; reasonCode: string | null }) => [row.toStatus, row.reasonCode])).toEqual([
      ['FROZEN', 'SEASON'],
      ['ACTIVE', null],
      ['DROPPED', 'OTHER_CENTER'],
    ]);
    expect(history.body.data[0]).toMatchObject({ reason: 'Bahorda qaytadi', returnDate: dayAhead(60) });
  });

  it('xavfdagilar ro‘yxati: o‘qituvchi faqat o‘z guruhini ko‘radi, chora yozadi; yozilgani "bu hafta" deb belgilanadi', async () => {
    const course = await createCourse();
    const { token: teacherToken, user: teacher } = await createUserWithToken(app, { role: 'TEACHER' });
    const { token: admin } = await createUserWithToken(app, { role: 'ADMIN' });
    const { token: callCenter } = await createUserWithToken(app, { role: 'CALL_CENTER' });
    const mine = await createGroup({ courseId: course.id, teacherId: teacher.id, name: 'Mening guruhim' });
    const other = await createGroup({ courseId: course.id, name: 'Boshqa guruh' });
    const a = await seedStudent(course.id, { name: 'Anvar', groupId: mine.id, riskLevel: 'CRITICAL' });
    const b = await seedStudent(course.id, { name: 'Bobur', groupId: other.id, riskLevel: 'AT_RISK' });
    await seedStudent(course.id, { name: 'Diyor', groupId: mine.id, riskLevel: 'ATTENTION' });
    const frozen = await seedStudent(course.id, { name: 'Muzlagan', groupId: mine.id, status: 'FROZEN' });
    await prisma.student.update({ where: { id: frozen.id }, data: { leaveReason: 'SEASON', expectedReturnAt: new Date(`${dayAhead(20)}T00:00:00.000Z`) } });

    const teacherList = await request(app).get('/api/students/retention').set(bearer(teacherToken));
    expect(teacherList.status).toBe(200);
    expect(teacherList.body.data.items.map((item: { student: { name: string } }) => item.student.name)).toEqual(['Anvar Saqlash']);
    expect(teacherList.body.data.items[0].signals.filter((signal: { active: boolean }) => signal.active)).toHaveLength(2);
    expect(teacherList.body.data.leaves).toHaveLength(1);
    expect(teacherList.body.data.leaves[0]).toMatchObject({ reason: 'SEASON', reasonLabel: 'Qish / ob-havo', expectedReturnAt: dayAhead(20), returnDue: false });

    const adminList = await request(app).get('/api/students/retention').set(bearer(admin));
    expect(adminList.body.data.totals).toMatchObject({ critical: 1, atRisk: 1, pending: 2, frozen: 1, withoutReturnDate: 0 });
    expect((await request(app).get('/api/students/retention').set(bearer(callCenter))).status).toBe(403);

    // O'qituvchi boshqa guruh o'quvchisiga chora yoza olmaydi
    expect((await request(app).post(`/api/students/${b.id}/retention-actions`).set(bearer(teacherToken)).send({ kind: 'CALLED_PARENT' })).status).toBe(404);
    const noNote = await request(app).post(`/api/students/${a.id}/retention-actions`).set(bearer(teacherToken)).send({ kind: 'OTHER' });
    expect(noNote.status).toBe(422);
    const action = await request(app)
      .post(`/api/students/${a.id}/retention-actions`)
      .set(bearer(teacherToken))
      .send({ kind: 'CALLED_PARENT', note: 'Otasi bilan gaplashdik, ertaga keladi' });
    expect(action.status).toBe(201);
    expect(action.body.data).toMatchObject({ kind: 'CALLED_PARENT', label: 'Ota-onaga qo‘ng‘iroq qilindi', riskLevel: 'CRITICAL' });

    const after = await request(app).get('/api/students/retention').set(bearer(admin));
    const row = after.body.data.items.find((item: { student: { id: string } }) => item.student.id === a.id);
    expect(row).toMatchObject({ actedThisWeek: true, lastAction: { kind: 'CALLED_PARENT', note: 'Otasi bilan gaplashdik, ertaga keladi' } });
    expect(after.body.data.totals.pending).toBe(1);
    const pendingOnly = await request(app).get('/api/students/retention').query({ pending: 'true' }).set(bearer(admin));
    expect(pendingOnly.body.data.items.map((item: { student: { id: string } }) => item.student.id)).toEqual([b.id]);

    const actions = await request(app).get(`/api/students/${a.id}/retention-actions`).set(bearer(admin));
    expect(actions.body.data).toHaveLength(1);
    expect(await prisma.auditLog.count({ where: { action: 'student.retention_action', entityId: a.id } })).toBe(1);
  });

  it('qaytish kuni kelganda holatni o‘zgartirgan xodimga vazifa — bir marta, soat 9:00 dan keyin', async () => {
    const course = await createCourse();
    const { token, user: admin } = await createUserWithToken(app, { role: 'ADMIN' });
    const student = await seedStudent(course.id, { name: 'Qaytuvchi', parentPhone: '+998907770011' });
    await request(app).patch(`/api/students/${student.id}/status`).set(bearer(token)).send({ status: 'FROZEN', reasonCode: 'TRAVEL', returnDate: dayAhead(1) });

    const tomorrow = startOfBusinessDay(addDays(new Date(), 1));
    expect(await studentRetentionService.createReturnTasks(new Date(tomorrow.getTime() + 8 * HOUR))).toBe(0);
    // Bugun hali kun kelmagan
    expect(await studentRetentionService.createReturnTasks(new Date(startOfBusinessDay(new Date()).getTime() + 10 * HOUR))).toBe(0);

    const at = new Date(tomorrow.getTime() + 10 * HOUR);
    expect(await studentRetentionService.createReturnTasks(at)).toBe(1);
    expect(await studentRetentionService.createReturnTasks(at)).toBe(0);

    const task = await prisma.task.findFirstOrThrow({ where: { entityId: student.id } });
    expect(task).toMatchObject({ assigneeId: admin.id, priority: 'HIGH', source: 'AUTOMATION', link: `/students/${student.id}` });
    expect(task.title).toBe('Qaytish kuni: Qaytuvchi Saqlash — bog‘laning');
    expect(task.description).toContain('Sabab: Safar yoki boshqa joyga ketdi.');
    expect(task.description).toContain('ota-ona +998907770011');
    expect(await prisma.notification.count({ where: { userId: admin.id, type: 'TASK_UPDATE' } })).toBe(1);
  });

  it('dushanba ertalab o‘qituvchi va adminga haftalik ro‘yxat — haftada bir marta', async () => {
    const course = await createCourse();
    const { user: teacher } = await createUserWithToken(app, { role: 'TEACHER' });
    const { user: admin } = await createUserWithToken(app, { role: 'ADMIN' });
    const group = await createGroup({ courseId: course.id, teacherId: teacher.id, name: 'Python-1' });
    await seedStudent(course.id, { name: 'Sardor', groupId: group.id, riskLevel: 'CRITICAL' });
    await seedStudent(course.id, { name: 'Guruhsiz', riskLevel: 'AT_RISK' });

    const monday = startOfBusinessWeek(new Date());
    expect(await studentRetentionService.sendWeeklyReview(new Date(monday.getTime() + 8 * HOUR))).toEqual({ teachers: 0, managers: 0 });
    expect(await studentRetentionService.sendWeeklyReview(new Date(addDays(monday, 1).getTime() + 10 * HOUR))).toEqual({ teachers: 0, managers: 0 });
    const at = new Date(monday.getTime() + 10 * HOUR);
    expect(await studentRetentionService.sendWeeklyReview(at)).toEqual({ teachers: 1, managers: 1 });
    await studentRetentionService.sendWeeklyReview(at);

    const forTeacher = await prisma.notification.findMany({ where: { userId: teacher.id, type: 'RETENTION_REVIEW' } });
    expect(forTeacher).toHaveLength(1);
    expect(forTeacher[0]!.title).toBe('Xavfdagi o‘quvchilaringiz: 1 ta (kritik 1)');
    expect(forTeacher[0]!.message).toContain('Sardor Saqlash (Python-1) — kritik: ketma-ket kelmaslik 3 dars, to‘lov kechikishi 20 kun');
    const forAdmin = await prisma.notification.findMany({ where: { userId: admin.id, type: 'RETENTION_REVIEW' } });
    expect(forAdmin).toHaveLength(1);
    expect(forAdmin[0]!.title).toBe('Bu hafta xavfdagi o‘quvchilar: 2 ta (kritik 1)');
    expect(forAdmin[0]!.message).toContain('1 tasining guruhi yoki o‘qituvchisi yo‘q');
  });

  it('oylik hisobot: o‘tgan oy davomati va to‘lovi; ota-onaga Telegramda bir marta; joriy oy uchun yo‘q', async () => {
    const course = await createCourse();
    const group = await createGroup({ courseId: course.id });
    const student = await seedStudent(course.id, { name: 'Oydin', groupId: group.id });
    await seedStudent(course.id, { name: 'Hech kimsiz' });
    const { token } = await createUserWithToken(app, { role: 'ADMIN' });

    const monthStart = startOfBusinessMonth(new Date());
    const now = new Date(monthStart.getTime() + 11 * HOUR);
    const previous = resolveReportMonth(undefined, now);
    for (const [day, status] of [
      ['05', 'PRESENT'],
      ['08', 'PRESENT'],
      ['12', 'ABSENT'],
      ['15', 'LATE'],
    ] as const) {
      await prisma.attendance.create({ data: { studentId: student.id, groupId: group.id, date: new Date(`${previous.key}-${day}T00:00:00.000Z`), status } });
    }
    await prisma.paymentInstallment.create({ data: { studentId: student.id, sequence: 1, dueDate: new Date(`${previous.key}-05T00:00:00.000Z`), amount: 500_000 } });

    const preview = await request(app).get(`/api/students/${student.id}/monthly-report`).query({ month: previous.key }).set(bearer(token));
    expect(preview.status).toBe(200);
    expect(preview.body.data.attendance).toMatchObject({ present: 2, late: 1, absent: 1, total: 4, rate: 75 });
    expect(preview.body.data.payment).toMatchObject({ charge: 500_000, paid: 0, remaining: 500_000 });
    expect(preview.body.data.lines[0]).toBe('📚 Davomat: 4 ta darsdan 3 tasida qatnashdi (75%), 1 ta darsga kelmadi.');
    expect(preview.body.data.lines.join('\n')).toContain(`to‘langan ${moneyUz(0)}, qoldiq ${moneyUz(500_000)}.`);
    const current = await request(app).get(`/api/students/${student.id}/monthly-report`).query({ month: businessDateString(new Date()).slice(0, 7) }).set(bearer(token));
    expect(current.status).toBe(422);

    const parent = await prisma.parent.create({ data: { firstName: 'Ota', lastName: 'Oydinov', phone: '+998905551122' } });
    await prisma.studentParent.create({ data: { studentId: student.id, parentId: parent.id, isPrimary: true } });
    await prisma.telegramLink.create({ data: { parentId: parent.id, linkCode: 'monthly-parent', chatId: '9911', verifiedAt: new Date() } });

    expect(isMonthlyReportTime(now)).toBe(true);
    expect(isMonthlyReportTime(new Date(monthStart.getTime() + 9 * HOUR))).toBe(false);
    expect(isMonthlyReportTime(addDays(now, 5))).toBe(false);

    const first = await sendMonthlyReports(now);
    const second = await sendMonthlyReports(now);
    expect(first).toEqual({ students: 1, notified: 1 });
    expect(second.notified).toBe(0);
    const deliveries = await prisma.notificationDelivery.findMany({ where: { title: { startsWith: 'Oylik hisobot' } }, select: { title: true, body: true } });
    expect(deliveries).toHaveLength(1);
    expect(deliveries[0]!.title).toBe(`Oylik hisobot · Oydin Saqlash · ${preview.body.data.month.label}`);
    expect(deliveries[0]!.body).toContain('📚 Davomat');
  });

  it('ota-onani Telegramga ulash: telefondan ota-ona yaratiladi, keyingi safar o‘sha ishlatiladi; ruxsat va telefonsiz holat', async () => {
    const course = await createCourse();
    const { token: accountant } = await createUserWithToken(app, { role: 'ACCOUNTANT' });
    const { token: teacher } = await createUserWithToken(app, { role: 'TEACHER' });
    const student = await seedStudent(course.id, { name: 'Telegramli', parentPhone: '+998901234567' });
    const noPhone = await seedStudent(course.id, { name: 'Telefonsiz' });

    const before = await request(app).get(`/api/students/${student.id}/parent-telegram`).set(bearer(accountant));
    expect(before.body.data).toMatchObject({ linked: false, parents: [], canCreate: true, parentPhone: '+998901234567' });
    expect(await prisma.parent.count()).toBe(0);

    const first = await request(app).post(`/api/students/${student.id}/parent-telegram`).set(bearer(accountant));
    expect(first.status).toBe(200);
    expect(first.body.data).toMatchObject({ created: true, linked: false, parent: { name: 'Telegramli Saqlashning ota-onasi', phone: '+998901234567' } });
    const second = await request(app).post(`/api/students/${student.id}/parent-telegram`).set(bearer(accountant));
    expect(second.body.data).toMatchObject({ created: false, parent: { id: first.body.data.parent.id } });
    expect(await prisma.parent.count()).toBe(1);
    expect(await prisma.telegramLink.count({ where: { parentId: first.body.data.parent.id } })).toBe(1);

    const after = await request(app).get(`/api/students/${student.id}/parent-telegram`).set(bearer(accountant));
    expect(after.body.data.parents).toEqual([{ id: first.body.data.parent.id, name: 'Telegramli Saqlashning ota-onasi', phone: '+998901234567', linked: false }]);

    const missing = await request(app).post(`/api/students/${noPhone.id}/parent-telegram`).set(bearer(accountant));
    expect(missing.status).toBe(422);
    expect(missing.body.errors).toEqual([{ field: 'parentPhone', message: 'O‘quvchi kartasida ota-ona telefoni yo‘q — avval uni kiriting' }]);
    expect((await request(app).post(`/api/students/${student.id}/parent-telegram`).set(bearer(teacher))).status).toBe(403);
  });

  it('oylik chiqib ketish: oy boshidagi faollar holat tarixidan, sabablari bilan; faqat boshqaruvchiga', async () => {
    const course = await createCourse();
    const { token } = await createUserWithToken(app, { role: 'ADMIN' });
    const { token: teacher } = await createUserWithToken(app, { role: 'TEACHER' });
    const a = await seedStudent(course.id, { name: 'Ketgan' });
    await seedStudent(course.id, { name: 'Qolgan' });
    await prisma.student.updateMany({ data: { createdAt: addDays(startOfBusinessMonth(new Date()), -3) } });
    await seedStudent(course.id, { name: 'Yangi' });

    await request(app).patch(`/api/students/${a.id}/status`).set(bearer(token)).send({ status: 'FROZEN', reasonCode: 'SEASON', returnDate: dayAhead(60) });

    const churn = await request(app).get('/api/students/churn').query({ months: 2 }).set(bearer(token));
    expect(churn.status).toBe(200);
    expect(churn.body.data).toHaveLength(2);
    const month = churn.body.data[1];
    expect(month).toMatchObject({ month: businessDateString(new Date()).slice(0, 7), activeAtStart: 2, left: 1, frozen: 1, dropped: 0, returned: 0, rate: 50 });
    expect(month.reasons).toEqual([{ code: 'SEASON', label: 'Qish / ob-havo', count: 1 }]);
    // O'tgan oy boshida bu o'quvchilar hali bo'lmagan
    expect(churn.body.data[0]).toMatchObject({ activeAtStart: 0, left: 0, rate: null });
    expect((await request(app).get('/api/students/churn').set(bearer(teacher))).status).toBe(403);
  });
});
