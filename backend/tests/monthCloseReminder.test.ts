import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { prisma } from '../src/config/database.js';
import { sendMonthCloseReminders } from '../src/services/monthCloseReminder.service.js';
import { createUserWithToken } from './helpers/auth.js';
import { hasTestDatabase, resetDatabase, seedRolesAndPermissions } from './helpers/db.js';

const app = createApp();
/** O'quv markaz vaqti (UTC+5) bilan */
const localAt = (date: string, hour: number) => new Date(Date.parse(`${date}T00:00:00.000Z`) + (hour - 5) * 3_600_000);

describe.skipIf(!hasTestDatabase)('Oyni yopish eslatmasi — 5-sanadan boshlab, oy yopilguncha', () => {
  beforeEach(async () => {
    await resetDatabase();
    await seedRolesAndPermissions();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('5-sanagacha va ertalab jim; keyin yopilmagan oylar ro‘yxati kuniga bir marta; yopilgach to‘xtaydi', async () => {
    const { user: owner } = await createUserWithToken(app, { role: 'OWNER', email: 'owner@close.uz' });
    const { user: teacher } = await createUserWithToken(app, { role: 'TEACHER', email: 'teacher@close.uz' });

    expect(await sendMonthCloseReminders(localAt('2026-12-04', 12))).toEqual({ openMonths: [], notified: 0 });
    expect(await sendMonthCloseReminders(localAt('2026-12-05', 8))).toEqual({ openMonths: [], notified: 0 });

    const first = await sendMonthCloseReminders(localAt('2026-12-05', 11));
    expect(first.openMonths).toEqual(['2026-10', '2026-11']);
    expect(first.notified).toBeGreaterThanOrEqual(1);
    const rows = await prisma.notification.findMany({ where: { dedupeKey: { startsWith: 'month-close:' } }, select: { userId: true, title: true, message: true } });
    expect(rows.map((row) => row.userId)).toContain(owner.id);
    expect(rows.map((row) => row.userId)).not.toContain(teacher.id);
    expect(rows[0]!.title).toBe('Yopilmagan moliyaviy oylar');
    expect(rows[0]!.message).toContain('2026-yil oktabr, 2026-yil noyabr');

    // Shu kuni qayta — yangi xabar yo'q
    expect((await sendMonthCloseReminders(localAt('2026-12-05', 16))).notified).toBe(0);

    // Oktyabr va noyabr yopildi — eslatma to'xtaydi
    await prisma.financialPeriod.createMany({ data: [{ year: 2026, month: 10, status: 'CLOSED' }, { year: 2026, month: 11, status: 'LOCKED' }] });
    expect(await sendMonthCloseReminders(localAt('2026-12-06', 11))).toEqual({ openMonths: [], notified: 0 });
  });
});
