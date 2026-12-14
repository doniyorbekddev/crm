import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { prisma } from '../src/config/database.js';
import { automationService } from '../src/services/automation.service.js';
import { bearer, createUserWithToken } from './helpers/auth.js';
import { hasTestDatabase, resetDatabase, seedRolesAndPermissions } from './helpers/db.js';
import { createCourse } from './helpers/fixtures.js';

const app = createApp();
/** O'quv markaz vaqti (UTC+5) bilan berilgan kun va soat */
const localAt = (date: string, hour: number) => new Date(Date.parse(`${date}T00:00:00.000Z`) + (hour - 5) * 3_600_000);

describe.skipIf(!hasTestDatabase)('Ota-onaga to‘lov eslatmasi — jadval bo‘yicha (3 kun oldin, kuni, 1 va 7 kun kechikkanda)', () => {
  beforeEach(async () => {
    await resetDatabase();
    await seedRolesAndPermissions();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('har bosqich bir marta, oraliq kunlarda va tunda xabar yo‘q; to‘langan oy uchun eslatma ketmaydi', async () => {
    const { token } = await createUserWithToken(app, { role: 'OWNER', email: 'owner@cadence.uz' });
    const course = await createCourse('Eslatma kursi');
    const created = await request(app)
      .post('/api/students')
      .set(bearer(token))
      .send({ firstName: 'Aziz', lastName: 'Sinov', phone: '+998901112233', courseId: course.id, contractPrice: 500_000, startDate: '2026-10-10' });
    expect(created.status).toBe(201);
    const studentId = created.body.data.id as string;
    // Oktyabr va noyabr to'langan — keyingi to'lov kuni 2026-12-10
    expect((await request(app).post('/api/payments').set(bearer(token)).send({ studentId, amount: 1_000_000, method: 'CASH' })).status).toBe(201);

    const parent = await prisma.parent.create({ data: { firstName: 'Ota', lastName: 'Sinov', phone: '+998907776655', students: { create: { studentId } } } });
    await prisma.telegramLink.createMany({
      data: [
        { parentId: parent.id, linkCode: 'cadence-parent', chatId: '7001', verifiedAt: new Date() },
        { studentId, linkCode: 'cadence-student', chatId: '7002', verifiedAt: new Date() },
      ],
    });
    await prisma.automationRule.create({
      data: { key: 'payment_due', name: 'To‘lov muddati yaqinlashdi', trigger: 'PAYMENT_DUE_SOON', audience: 'PARENT', params: { daysBefore: 3 } },
    });

    const sent = async () =>
      (await prisma.notificationDelivery.findMany({ orderBy: { createdAt: 'asc' }, select: { title: true, body: true, telegramLink: { select: { chatId: true } } } })).map((row) => ({
        chat: row.telegramLink?.chatId,
        title: row.title,
        body: row.body,
      }));

    // 2026-12-06 — 4 kun qoldi: xabar yo'q; 12-07 tunda (02:00) — xabar yo'q
    await automationService.runAll(localAt('2026-12-06', 11));
    await automationService.runAll(localAt('2026-12-07', 2));
    expect(await sent()).toEqual([]);

    // 12-07 kunduzi — 3 kun qoldi; shu kuni qayta ishlasa ham bitta
    await automationService.runAll(localAt('2026-12-07', 10));
    await automationService.runAll(localAt('2026-12-07', 15));
    expect(await sent()).toEqual([{ chat: '7001', title: 'To‘lov muddati yaqinlashdi', body: expect.stringContaining('10.12 — 3 kun qoldi') }]);

    // 12-08, 12-09 — jim; 12-10 — to'lov kuni; 12-11 — kecha o'tdi; 12-12…12-16 — jim; 12-17 — 7 kun kechikdi
    for (const day of ['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-16', '2026-12-17']) {
      await automationService.runAll(localAt(day, 12));
    }
    const titles = (await sent()).map((row) => row.title);
    expect(titles).toEqual(['To‘lov muddati yaqinlashdi', 'Bugun to‘lov kuni', 'To‘lov muddati o‘tdi', 'To‘lov muddati o‘tdi']);
    expect((await sent()).every((row) => row.chat === '7001')).toBe(true);
    expect((await sent())[3]!.body).toMatch(/7 kun kechikdi — qarz 500\s000/);

    // Dekabr to'landi — yanvar to'lov kunigacha jim (12-18 dan 01-06 gacha)
    expect((await request(app).post('/api/payments').set(bearer(token)).send({ studentId, amount: 500_000, method: 'CASH' })).status).toBe(201);
    await automationService.runAll(localAt('2026-12-24', 12));
    expect(await sent()).toHaveLength(4);
    await automationService.runAll(localAt('2027-01-07', 12));
    expect((await sent()).map((row) => row.body).at(-1)).toContain('10.01 — 3 kun qoldi');
  });
});
