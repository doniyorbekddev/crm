import { inflateSync } from 'node:zlib';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/config/database.js';
import { createApp } from '../src/app.js';
import { collectDailyReport, defaultReportDate } from '../src/services/dailyReport.service.js';
import { pdfMoney, pdfText, renderDailyReportPdf } from '../src/utils/dailyReportPdf.js';
import { createUserWithToken } from './helpers/auth.js';
import { hasTestDatabase, resetDatabase, seedRolesAndPermissions } from './helpers/db.js';
import { createCourse, createGroup } from './helpers/fixtures.js';

const app = createApp();
const MONDAY = '2026-09-14';

/** PDF sahifalaridagi matn (standart shrift — belgilar hex ko'rinishida) */
function textOf(pdf: Buffer): string {
  const raw = pdf.toString('latin1');
  let text = '';
  for (const match of raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    let content: string;
    try {
      content = inflateSync(Buffer.from(match[1]!, 'latin1')).toString('latin1');
    } catch {
      continue;
    }
    for (const line of content.matchAll(/\[(.*?)\] TJ/g)) text += `${[...line[1]!.matchAll(/<([0-9a-f]+)>/g)].map((hex) => Buffer.from(hex[1]!, 'hex').toString('latin1')).join('')}\n`;
  }
  return text;
}

describe('Kunlik hisobot PDF: matn va sana', () => {
  it('o‘zbekcha tutuq belgilari, summa va hisobot kuni', () => {
    expect(pdfText('Oʻquvchi maʼlumoti')).toBe('O‘quvchi ma’lumoti');
    expect(pdfText('Гуруҳ A')).toBe('????? A');
    expect(pdfMoney(1250000)).toBe('1 250 000 so‘m');
    // Tungi zaxira 03:00 (Toshkent) — kechagi kun; kunduzi — bugun
    expect(defaultReportDate(new Date('2026-12-24T22:00:00Z'))).toBe('2026-12-24');
    expect(defaultReportDate(new Date('2026-12-25T09:00:00Z'))).toBe('2026-12-25');
  });
});

describe.skipIf(!hasTestDatabase)('Kunlik hisobot PDF', () => {
  beforeEach(async () => {
    await resetDatabase();
    await seedRolesAndPermissions();
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('pul, belgilanmagan darslar va xodimlar ishi; o‘quvchi ismi va telefoni PDF’ga tushmaydi', async () => {
    const course = await createCourse();
    const { user: teacher } = await createUserWithToken(app, { role: 'TEACHER' });
    const done = await createGroup({ courseId: course.id, teacherId: teacher.id, name: 'Belgilangan guruh', scheduleDays: ['MONDAY'] });
    const missing = await createGroup({ courseId: course.id, teacherId: teacher.id, name: 'Qolgan guruh', scheduleDays: ['MONDAY'] });
    await createGroup({ courseId: course.id, teacherId: teacher.id, name: 'Bo‘sh guruh', scheduleDays: ['MONDAY'] });
    const enroll = (groupId: string, firstName: string, phone: string) =>
      prisma.student.create({ data: { firstName, lastName: 'Maxfiyev', phone, courseId: course.id, groupId, contractPrice: 1_000_000, startDate: new Date('2026-09-01') } });
    const student = await enroll(done.id, 'Yashirinbek', '+998931112233');
    await enroll(missing.id, 'Pinhona', '+998931112244');
    await prisma.attendance.create({ data: { studentId: student.id, groupId: done.id, date: new Date(MONDAY), status: 'PRESENT' } });
    // Toshkent vaqti: 14-sentabr 00:30 — shu kunga kiradi; 15-sentabr 00:30 — kirmaydi
    const pay = (amount: number, paidAt: string, deletedAt: Date | null = null) =>
      prisma.payment.create({ data: { studentId: student.id, courseId: course.id, amount, method: 'CASH', paidAt: new Date(paidAt), deletedAt } });
    await pay(700_000, '2026-09-13T19:30:00Z');
    await pay(300_000, '2026-09-14T10:00:00Z');
    await pay(900_000, '2026-09-14T11:00:00Z', new Date());
    await pay(500_000, '2026-09-14T19:30:00Z');
    await prisma.auditLog.createMany({
      data: ['attendance.marked', 'attendance.marked', 'auth.login'].map((action) => ({ userId: teacher.id, action, entityType: 'x', createdAt: new Date('2026-09-14T08:00:00Z') })),
    });

    const report = await collectDailyReport(MONDAY);
    expect(report.money).toMatchObject({ income: 1_000_000, payments: 2 });
    expect(report.lessons).toMatchObject({ scheduled: 2, marked: 1, present: 1, absent: 0 });
    expect(report.lessons.byTeacher[0]!.missing).toEqual(['Qolgan guruh']);
    expect(report.work).toEqual([{ person: `${teacher.firstName} ${teacher.lastName}`, items: [{ label: 'Davomat belgilandi (dars)', count: 2 }] }]);

    const pdf = await renderDailyReportPdf(report);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    const text = textOf(pdf);
    expect(text).toContain('Kunlik hisobot');
    expect(text).toContain('Qolgan guruh');
    expect(text).not.toMatch(/Yashirinbek|Pinhona|Maxfiyev|93111/);
  });

  it('bo‘sh kun ham xatosiz chiqadi', async () => {
    const pdf = await renderDailyReportPdf(await collectDailyReport('2026-09-13'));
    expect(pdf.length).toBeGreaterThan(1000);
  });
});
