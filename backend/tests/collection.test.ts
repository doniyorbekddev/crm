import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { prisma } from '../src/config/database.js';
import { collectionService } from '../src/services/collection.service.js';
import type { AuthUser } from '../src/types/auth.js';
import { bearer, createUserWithToken } from './helpers/auth.js';
import { hasTestDatabase, resetDatabase, seedRolesAndPermissions } from './helpers/db.js';
import { createCourse } from './helpers/fixtures.js';

const app = createApp();
/** O'quv markaz vaqti bilan 2026-12-10 kunduzi */
const at = (date: string) => new Date(`${date}T06:00:00.000Z`);
const PAGE = { page: 1, limit: 100, sortOrder: 'desc' } as const;

async function actorOf(userId: string): Promise<AuthUser> {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { id: true, email: true, firstName: true, lastName: true, roleId: true, branchId: true, role: { select: { key: true } } },
  });
  return { id: user.id, email: user.email, firstName: user.firstName, lastName: user.lastName, roleId: user.roleId, roleKey: user.role.key, branchId: user.branchId ?? '' };
}

describe.skipIf(!hasTestDatabase)('Kassa ishi — bugungi qarz yig‘ish ro‘yxati va va’dalar', () => {
  beforeEach(async () => {
    await resetDatabase();
    await seedRolesAndPermissions();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('bo‘limlar, va’da (kutilmoqda → bugun → buzilgan → bajarilgan), keyingi aloqa sanasi va ota-ona telefoni yo‘qlar', async () => {
    const { token, user } = await createUserWithToken(app, { role: 'OWNER', email: 'owner@collection.uz' });
    const actor = await actorOf(user.id);
    const course = await createCourse('Kassa kursi');
    const create = async (firstName: string, phone: string, startDate: string, parentPhone: string | null = phone.replace('+99890', '+99891')) => {
      const response = await request(app)
        .post('/api/students')
        .set(bearer(token))
        .send({ firstName, lastName: 'Sinov', phone, ...(parentPhone ? { parentPhone } : {}), courseId: course.id, contractPrice: 500_000, startDate });
      expect(response.status).toBe(201);
      return response.body.data.id as string;
    };
    const ali = await create('Ali', '+998901230001', '2026-10-10'); // 10-10, 11-10 kechikkan; 12-10 bugun
    const vali = await create('Vali', '+998901230002', '2026-10-12'); // 10-12, 11-12 kechikkan; 12-12 yaqin
    const tolagan = await create('Tolagan', '+998901230003', '2026-11-10');
    await create('Yangi', '+998901230004', '2026-12-12'); // faqat yaqin
    await create('Telefonsiz', '+998901230005', '2026-11-10', null); // ota-ona telefoni yo'q
    const paid = await request(app).post('/api/payments').set(bearer(token)).send({ studentId: tolagan, amount: 1_000_000, method: 'CASH' });
    expect(paid.status).toBe(201);

    const names = async (bucket: Parameters<typeof collectionService.worklist>[1]['bucket'], date: string) =>
      (await collectionService.worklist(actor, { bucket, ...PAGE }, at(date))).items.map((row) => row.student.firstName).sort();

    expect(await names('today', '2026-12-10')).toEqual(['Ali', 'Telefonsiz', 'Vali']);
    expect(await names('dueSoon', '2026-12-10')).toEqual(['Vali', 'Yangi']);
    expect(await names('dueToday', '2026-12-10')).toEqual(['Ali', 'Telefonsiz']);
    expect(await names('noParentPhone', '2026-12-10')).toEqual(['Telefonsiz']);
    const aliRow = (await collectionService.worklist(actor, { bucket: 'overdue', ...PAGE }, at('2026-12-10'))).items.find((row) => row.student.id === ali)!;
    expect(aliRow).toMatchObject({ overdueAmount: 1_000_000, dueTodayAmount: 500_000, overdueDays: 61, oldestDueDate: '2026-10-10', bucket: 'overdue' });

    // Va'da: 12-12 gacha 600 ming — bugungi ro'yxatdan chiqadi, "va'da" bo'limida
    const promise = await collectionService.createContact(actor, { studentId: ali, channel: 'CALL', result: 'PROMISED', promisedDate: '2026-12-12', promisedAmount: 600_000 }, at('2026-12-10'));
    expect(promise).toMatchObject({ result: 'PROMISED', promisedDate: '2026-12-12', promisedAmount: 600_000, by: { id: user.id } });
    expect(await names('today', '2026-12-10')).toEqual(['Telefonsiz', 'Vali']);
    expect(await names('promised', '2026-12-10')).toEqual(['Ali']);
    const onDay = (await collectionService.worklist(actor, { bucket: 'today', ...PAGE }, at('2026-12-12'))).items.find((row) => row.student.id === ali)!;
    expect(onDay).toMatchObject({ bucket: 'promisedToday', promise: { status: 'today', amount: 600_000, paidSince: 0 } });
    const after = (await collectionService.worklist(actor, { bucket: 'broken', ...PAGE }, at('2026-12-13'))).items;
    expect(after.map((row) => row.student.id)).toEqual([ali]);

    // Va'da qilingan summa to'landi — bajarilgan, qolgan qarz oddiy kechikkan
    const promised = await request(app).post('/api/payments').set(bearer(token)).send({ studentId: ali, amount: 600_000, method: 'CASH' });
    expect(promised.status).toBe(201);
    const kept = (await collectionService.worklist(actor, { bucket: 'overdue', ...PAGE }, at('2026-12-13'))).items.find((row) => row.student.id === ali)!;
    expect(kept).toMatchObject({ bucket: 'overdue', promise: { status: 'kept', paidSince: 600_000 } });

    // Javob bermadi, ertaga qayta: bugun ro'yxatdan chiqadi, ertaga qaytadi
    await collectionService.createContact(actor, { studentId: vali, channel: 'CALL', result: 'NO_ANSWER', nextContactDate: '2026-12-11' }, at('2026-12-10'));
    expect(await names('today', '2026-12-10')).not.toContain('Vali');
    expect(await names('today', '2026-12-11')).toContain('Vali');

    const summary = await collectionService.summary(actor, {}, at('2026-12-10'));
    expect(summary.buckets.noParentPhone).toEqual({ students: 1, amount: 1_000_000 });
    expect(summary.buckets.promised.students).toBe(0); // 600 ming to'landi — va'da bajarilgan
    expect(summary.contactsToday).toBeGreaterThanOrEqual(0);
  });

  it('API: ruxsat, tekshiruv va aloqa tarixi', async () => {
    const { token } = await createUserWithToken(app, { role: 'OWNER', email: 'owner2@collection.uz' });
    const teacher = await createUserWithToken(app, { role: 'TEACHER', email: 'teacher@collection.uz' });
    const course = await createCourse('Kassa API');
    const student = await request(app)
      .post('/api/students')
      .set(bearer(token))
      .send({ firstName: 'Sardor', lastName: 'Sinov', phone: '+998901239999', courseId: course.id, contractPrice: 400_000, startDate: '2026-10-05' });
    expect(student.status).toBe(201);
    const studentId = student.body.data.id as string;

    expect((await request(app).get('/api/debts/collection').set(bearer(teacher.token))).status).toBe(403);
    expect((await request(app).post('/api/debts/collection/contacts').set(bearer(teacher.token)).send({ studentId, result: 'NO_ANSWER' })).status).toBe(403);

    const noDate = await request(app).post('/api/debts/collection/contacts').set(bearer(token)).send({ studentId, result: 'PROMISED' });
    expect(noDate.status).toBe(422);
    const past = await request(app).post('/api/debts/collection/contacts').set(bearer(token)).send({ studentId, result: 'CALL_BACK', nextContactDate: '2020-01-01' });
    expect(past.status).toBe(422);

    const saved = await request(app).post('/api/debts/collection/contacts').set(bearer(token)).send({ studentId, result: 'WRONG_NUMBER', note: 'Raqam o‘chirilgan' });
    expect(saved.status).toBe(201);
    expect(saved.body.data).toMatchObject({ result: 'WRONG_NUMBER', channel: 'CALL', note: 'Raqam o‘chirilgan' });

    const history = await request(app).get('/api/debts/collection/contacts').set(bearer(token)).query({ studentId });
    expect(history.status).toBe(200);
    expect(history.body.data).toHaveLength(1);

    const list = await request(app).get('/api/debts/collection').set(bearer(token)).query({ bucket: 'overdue' });
    expect(list.status).toBe(200);
    expect(list.body.data[0]).toMatchObject({ student: { id: studentId }, contactedToday: true, lastContact: { result: 'WRONG_NUMBER' } });
    const summary = await request(app).get('/api/debts/collection/summary').set(bearer(token));
    expect(summary.status).toBe(200);
    expect(summary.body.data.contactsToday).toBe(1);
  });
});
