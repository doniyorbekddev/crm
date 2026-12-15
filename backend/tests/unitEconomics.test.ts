import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { PERMISSIONS } from '../src/config/permissions.js';
import { prisma } from '../src/config/database.js';
import type { StudentStatus, WeekDay } from '../src/generated/prisma/client.js';
import { sendMonthCloseReminders } from '../src/services/monthCloseReminder.service.js';
import { cashForecast, expenseCoverage, weeklyMinutes } from '../src/services/unitEconomics.service.js';
import { bearer, createUserWithToken } from './helpers/auth.js';
import { hasTestDatabase, resetDatabase, seedRolesAndPermissions } from './helpers/db.js';
import { createCourse } from './helpers/fixtures.js';

const app = createApp();
/** O'quv markaz vaqti (UTC+5) bilan shu kun va soat */
const localAt = (date: string, hour: number) => new Date(Date.parse(`${date}T00:00:00.000Z`) + (hour - 5) * 3_600_000);
const MWF: WeekDay[] = ['MONDAY', 'WEDNESDAY', 'FRIDAY'];
const TTS: WeekDay[] = ['TUESDAY', 'THURSDAY', 'SATURDAY'];

let seq = 0;

async function seedGroup(data: {
  courseId: string;
  name: string;
  roomId?: string | null;
  scheduleDays?: WeekDay[];
  startTime?: string;
  endTime?: string;
  startDate?: string;
  capacity?: number;
}) {
  return prisma.group.create({
    data: {
      name: data.name,
      courseId: data.courseId,
      roomId: data.roomId ?? null,
      capacity: data.capacity ?? 12,
      scheduleDays: data.scheduleDays ?? MWF,
      startTime: data.startTime ?? '14:00',
      endTime: data.endTime ?? '16:00',
      startDate: new Date(data.startDate ?? '2026-09-01'),
      status: 'ACTIVE',
    },
  });
}

async function seedStudents(courseId: string, groupId: string | null, count: number, status: StudentStatus = 'ACTIVE') {
  const created = [];
  for (let index = 0; index < count; index += 1) {
    seq += 1;
    created.push(
      await prisma.student.create({
        data: {
          firstName: `Talaba${seq}`,
          lastName: 'Iqtisod',
          phone: `+99894${String(1_000_000 + seq).slice(-7)}`,
          courseId,
          groupId,
          contractPrice: 500_000,
          startDate: new Date('2026-09-01'),
          status,
        },
      }),
    );
  }
  return created;
}

async function seedCategories() {
  const rows = [
    { key: 'RENT', name: 'Ijara' },
    { key: 'UTILITIES', name: 'Kommunal xizmatlar' },
    { key: 'INTERNET', name: 'Internet' },
    { key: 'ADVERTISEMENT', name: 'Reklama' },
    { key: 'OFFICE', name: 'Ofis xarajatlari' },
  ];
  await prisma.expenseCategory.createMany({ data: rows.map((row, index) => ({ ...row, sortOrder: index })) });
  const categories = await prisma.expenseCategory.findMany({ select: { id: true, key: true } });
  return Object.fromEntries(categories.map((category) => [category.key, category.id])) as Record<string, string>;
}

describe('haftalik dars daqiqasi', () => {
  it('kunlar soni × dars davomiyligi', () => {
    expect(weeklyMinutes({ scheduleDays: MWF, startTime: '14:00', endTime: '16:00' })).toBe(360);
    expect(weeklyMinutes({ scheduleDays: ['TUESDAY', 'THURSDAY'], startTime: '10:00', endTime: '11:30' })).toBe(180);
    expect(weeklyMinutes({ scheduleDays: MWF, startTime: '16:00', endTime: '14:00' })).toBe(0);
  });
});

describe.skipIf(!hasTestDatabase)('Unit-iqtisod (CRM 5.0, 4-bosqich)', () => {
  beforeEach(async () => {
    await resetDatabase();
    await seedRolesAndPermissions();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('xona narxi faqat moliya ruxsati bilan ko‘rinadi va o‘zgaradi', async () => {
    const { token: admin } = await createUserWithToken(app, { role: 'ADMIN' });
    const { token: teacher } = await createUserWithToken(app, { role: 'TEACHER' });
    // Guruhni boshqaradi, lekin moliyaga ruxsati yo'q
    const role = await prisma.role.create({ data: { key: 'ROOM_EDITOR', name: 'Xona muharriri' } });
    const permissions = await prisma.permission.findMany({ where: { key: { in: [PERMISSIONS.GROUP_VIEW, PERMISSIONS.GROUP_MANAGE] } } });
    await prisma.rolePermission.createMany({ data: permissions.map((permission) => ({ roleId: role.id, permissionId: permission.id })) });
    const { token: editor } = await createUserWithToken(app, { role: 'ROOM_EDITOR' });

    const created = await request(app).post('/api/rooms').set(bearer(admin)).send({ key: 'A1', name: 'A1 xona', capacity: 20, monthlyCost: 3_000_000 });
    expect(created.status).toBe(201);
    expect(created.body.data.monthlyCost).toBe(3_000_000);

    const teacherList = await request(app).get('/api/rooms').set(bearer(teacher));
    expect(teacherList.body.data[0].monthlyCost).toBeNull();

    const blocked = await request(app).put(`/api/rooms/${created.body.data.id}`).set(bearer(editor)).send({ monthlyCost: 1 });
    expect(blocked.status).toBe(403);
    const blockedCreate = await request(app).post('/api/rooms').set(bearer(editor)).send({ key: 'B1', name: 'B1', monthlyCost: 100 });
    expect(blockedCreate.status).toBe(403);
    // Narxga tegmasa — boshqa maydonlarni o'zgartira oladi, narx saqlanib qoladi
    const renamed = await request(app).put(`/api/rooms/${created.body.data.id}`).set(bearer(editor)).send({ name: 'A1 katta' });
    expect(renamed.status).toBe(200);
    expect(renamed.body.data.monthlyCost).toBeNull();
    expect((await prisma.room.findUniqueOrThrow({ where: { id: created.body.data.id } })).monthlyCost.toNumber()).toBe(3_000_000);

    const updated = await request(app).put(`/api/rooms/${created.body.data.id}`).set(bearer(admin)).send({ monthlyCost: 2_500_000 });
    expect(updated.body.data.monthlyCost).toBe(2_500_000);
    const audit = await prisma.auditLog.findFirst({ where: { action: 'room.updated', entityId: created.body.data.id }, orderBy: { createdAt: 'desc' } });
    expect(audit?.metadata).toMatchObject({ monthlyCostFrom: 3_000_000, monthlyCostTo: 2_500_000 });
  });

  it('guruh rentabelligi xona narxini dars soatiga qarab ayiradi; bo‘sh xona alohida', async () => {
    const { token: admin } = await createUserWithToken(app, { role: 'ADMIN' });
    const course = await createCourse('Frontend');
    const room = await prisma.room.create({ data: { key: 'A1', name: 'A1', monthlyCost: 3_000_000 } });
    await prisma.room.create({ data: { key: 'B1', name: 'B1', monthlyCost: 1_000_000 } });
    // Narxi yo'q xona taqsimotga kirmaydi
    const free = await prisma.room.create({ data: { key: 'C1', name: 'C1' } });
    // 360 daqiqa/hafta, butun oy
    const groupA = await seedGroup({ courseId: course.id, name: 'FE-A', roomId: room.id });
    // 180 daqiqa/hafta, oyning ikkinchi yarmidan
    const groupB = await seedGroup({ courseId: course.id, name: 'FE-B', roomId: room.id, scheduleDays: ['TUESDAY', 'THURSDAY'], startTime: '10:00', endTime: '11:30', startDate: '2026-11-16' });
    await seedGroup({ courseId: course.id, name: 'FE-C', roomId: free.id });

    const groups = await request(app).get('/api/analytics/profitability').query({ from: '2026-11-01', to: '2026-11-30', dimension: 'group' }).set(bearer(admin));
    expect(groups.status).toBe(200);
    // A: 30 kun × 360 = 10800, B: 15 kun × 180 = 2700 → 3 000 000 × 10800/13500 va 2700/13500
    expect(groups.body.data.rows.find((row: { id: string }) => row.id === groupA.id)).toMatchObject({
      roomCost: 2_400_000,
      contribution: -2_400_000,
      margin: null,
      breakEvenStudents: null,
    });
    expect(groups.body.data.rows.find((row: { id: string }) => row.id === groupB.id)).toMatchObject({ roomCost: 600_000, contribution: -600_000 });
    expect(groups.body.data.totals).toMatchObject({ roomCost: 3_000_000, idleRoomCost: 1_000_000, contribution: -4_000_000 });

    const courses = await request(app).get('/api/analytics/profitability').query({ from: '2026-11-01', to: '2026-11-30', dimension: 'course' }).set(bearer(admin));
    expect(courses.body.data.rows.find((row: { id: string }) => row.id === course.id)).toMatchObject({ roomCost: 3_000_000 });

    // Oyning yarmi — narx ham yarmi; B guruh hali boshlanmagan
    const half = await request(app).get('/api/analytics/profitability').query({ from: '2026-11-01', to: '2026-11-15', dimension: 'group' }).set(bearer(admin));
    expect(half.body.data.totals).toMatchObject({ roomCost: 1_500_000, idleRoomCost: 500_000 });
    expect(half.body.data.rows.find((row: { id: string }) => row.id === groupA.id)).toMatchObject({ roomCost: 1_500_000 });
    expect(half.body.data.rows.find((row: { id: string }) => row.id === groupB.id)).toBeUndefined();

    const csv = await request(app).get('/api/analytics/profitability/export').query({ from: '2026-11-01', to: '2026-11-30', dimension: 'group', format: 'csv' }).set(bearer(admin));
    expect(csv.status).toBe(200);
    expect(csv.text).toContain('Xona xarajati');
    expect(csv.text).toContain('Zararsizlik (o‘quvchi)');
  });

  it('zararsizlik nuqtasi: xarajatni qoplash uchun kerakli faol o‘quvchilar', async () => {
    const { token: admin } = await createUserWithToken(app, { role: 'ADMIN' });
    const course = await createCourse('Ingliz tili');
    const room = await prisma.room.create({ data: { key: 'A1', name: 'A1', monthlyCost: 1_000_000 } });
    const group = await seedGroup({ courseId: course.id, name: 'EN-1', roomId: room.id });
    const [first, second] = await seedStudents(course.id, group.id, 2);
    for (const student of [first!, second!]) {
      await prisma.payment.create({ data: { studentId: student.id, courseId: course.id, groupId: group.id, amount: 400_000, method: 'CASH', paidAt: localAt('2026-11-10', 12) } });
    }

    const response = await request(app).get('/api/analytics/profitability').query({ from: '2026-11-01', to: '2026-11-30', dimension: 'group' }).set(bearer(admin));
    // Tushum 800 000, xona 1 000 000; o'quvchi boshiga 400 000 → 3 o'quvchi kerak
    expect(response.body.data.rows.find((row: { id: string }) => row.id === group.id)).toMatchObject({
      revenue: 800_000,
      roomCost: 1_000_000,
      contribution: -200_000,
      margin: -25,
      activeStudents: 2,
      revenuePerStudent: 400_000,
      breakEvenStudents: 3,
    });
  });

  it('kichik guruhlar va birlashtirish tavsiyasi: shu kurs, joy yetadi, kichigi kattasiga', async () => {
    const { token: admin } = await createUserWithToken(app, { role: 'ADMIN' });
    const { token: teacher } = await createUserWithToken(app, { role: 'TEACHER' });
    const course = await createCourse('Nemis tili');
    const other = await createCourse('Matematika');
    await prisma.course.update({ where: { id: other.id }, data: { minGroupSize: 4 } });

    const small = await seedGroup({ courseId: course.id, name: 'Kichik', startTime: '14:00' });
    const big = await seedGroup({ courseId: course.id, name: 'Katta', startTime: '15:00' });
    const otherDays = await seedGroup({ courseId: course.id, name: 'Boshqa kun', scheduleDays: TTS, startTime: '14:00' });
    const tight = await seedGroup({ courseId: course.id, name: 'Tor', startTime: '14:00', capacity: 9 });
    const empty = await seedGroup({ courseId: course.id, name: 'Bo‘sh', startTime: '16:00', endTime: '18:00' });
    const math = await seedGroup({ courseId: other.id, name: 'Matem', startTime: '14:00' });
    await seedStudents(course.id, small.id, 2);
    await seedStudents(course.id, big.id, 5);
    await seedStudents(course.id, big.id, 1, 'FROZEN');
    await seedStudents(course.id, otherDays.id, 4);
    await seedStudents(course.id, tight.id, 8);
    await seedStudents(other.id, math.id, 4);

    expect((await request(app).get('/api/groups/merge-suggestions').set(bearer(teacher))).status).toBe(403);
    const response = await request(app).get('/api/groups/merge-suggestions').set(bearer(admin));
    expect(response.status).toBe(200);
    const data = response.body.data as {
      activeGroups: number;
      emptyGroups: number;
      smallGroups: Array<{ group: { id: string; activeStudents: number; totalStudents: number }; shortBy: number; suggestions: Array<{ target: { id: string }; combinedActive: number; sameDays: boolean; sharedDays: number; timeDiffMinutes: number; reachesMin: boolean }> }>;
    };
    expect(data.activeGroups).toBe(6);
    expect(data.emptyGroups).toBe(1);
    // Matem: 4 ≥ 4 (kursning o'z minimal hajmi) — kichik emas; Tor: 8 ≥ 6
    expect(data.smallGroups.map((item) => item.group.id)).toEqual([empty.id, small.id, otherDays.id, big.id]);

    const ofEmpty = data.smallGroups[0]!;
    expect(ofEmpty.shortBy).toBe(6);
    // Kunlari bir xil, vaqti yaqinroq birinchi; teng bo'lsa — kattarog'i
    expect(ofEmpty.suggestions.map((item) => item.target.id)).toEqual([big.id, tight.id, small.id]);

    const ofSmall = data.smallGroups[1]!;
    expect(ofSmall.group).toMatchObject({ activeStudents: 2, totalStudents: 2 });
    // Tor: 2 + 8 = 10 > 9 o'rin — chiqmaydi
    expect(ofSmall.suggestions).toEqual([
      expect.objectContaining({ target: expect.objectContaining({ id: big.id }), combinedActive: 7, sameDays: true, sharedDays: 3, timeDiffMinutes: 60, reachesMin: true }),
      expect.objectContaining({ target: expect.objectContaining({ id: otherDays.id }), combinedActive: 6, sameDays: false, sharedDays: 0, timeDiffMinutes: 0, reachesMin: true }),
    ]);

    // Katta (5 faol + 1 muzlatilgan) — undan kattasi faqat Tor, lekin 6 + 8 > 9
    expect(data.smallGroups[3]!.suggestions).toEqual([]);
    expect(data.smallGroups[2]!.suggestions.map((item) => item.target.id)).toEqual([big.id]);
  });

  it('kursning minimal guruh hajmi: yangi kursda 6, tahrirda berilmasa o‘zgarmaydi', async () => {
    const { token: admin } = await createUserWithToken(app, { role: 'ADMIN' });
    const body = { name: 'Robototexnika', durationMonths: 6, price: 600_000, category: 'OTHER', categoryLabel: 'Robototexnika' };
    const created = await request(app).post('/api/courses').set(bearer(admin)).send(body);
    expect(created.status).toBe(201);
    expect(created.body.data.minGroupSize).toBe(6);

    const set = await request(app).put(`/api/courses/${created.body.data.id}`).set(bearer(admin)).send({ ...body, minGroupSize: 8 });
    expect(set.body.data.minGroupSize).toBe(8);
    const kept = await request(app).put(`/api/courses/${created.body.data.id}`).set(bearer(admin)).send({ ...body, price: 650_000 });
    expect(kept.body.data.minGroupSize).toBe(8);
    expect((await request(app).put(`/api/courses/${created.body.data.id}`).set(bearer(admin)).send({ ...body, minGroupSize: 0 })).status).toBe(422);
  });

  describe('xarajat to‘liqligi va 3 oylik prognoz', () => {
    const NOW = localAt('2026-12-15', 12);

    async function seedFinance() {
      const categories = await seedCategories();
      const course = await createCourse('Frontend');
      const [s1, s2, s3] = await seedStudents(course.id, null, 3);
      await prisma.student.update({ where: { id: s3!.id }, data: { status: 'DROPPED' } });

      const installment = (studentId: string, sequence: number, dueDate: string, cancelled = false) =>
        prisma.paymentInstallment.create({
          data: { studentId, sequence, dueDate: new Date(dueDate), amount: 500_000, ...(cancelled ? { cancelledAt: NOW, cancelReason: 'test' } : {}) },
        });
      await installment(s1!.id, 1, '2026-10-05');
      await installment(s1!.id, 2, '2026-11-05');
      await installment(s1!.id, 3, '2027-01-05');
      await installment(s1!.id, 4, '2027-02-05');
      await installment(s1!.id, 5, '2027-03-05');
      await installment(s2!.id, 1, '2026-11-05');
      await installment(s2!.id, 2, '2027-01-05');
      await installment(s2!.id, 3, '2027-02-05', true);
      await installment(s3!.id, 1, '2026-11-05');
      await installment(s3!.id, 2, '2027-01-05');

      // Sentabrda jadval yo'q — yig'ish foiziga kirmaydi
      await prisma.payment.create({ data: { studentId: s1!.id, courseId: course.id, amount: 300_000, method: 'CASH', paidAt: localAt('2026-09-10', 12) } });
      await prisma.payment.create({ data: { studentId: s1!.id, courseId: course.id, amount: 400_000, method: 'CASH', paidAt: localAt('2026-10-10', 12) } });
      const november = await prisma.payment.create({ data: { studentId: s1!.id, courseId: course.id, amount: 800_000, method: 'CASH', paidAt: localAt('2026-11-10', 12) } });
      // Yanvar uchun oldindan to'langan 200 000
      await prisma.paymentAllocation.create({ data: { paymentId: november.id, studentId: s1!.id, periodYear: 2027, periodMonth: 1, amount: 200_000, effectiveAt: localAt('2026-11-10', 12) } });

      const employee = await prisma.employee.create({
        data: { firstName: 'Dilnoza', lastName: 'Karimova', position: 'ACCOUNTANT', baseSalary: 1_000_000, hireDate: new Date('2025-01-10') },
      });
      await prisma.teacherSalaryPeriod.create({ data: { employeeId: employee.id, year: 2026, month: 10, salaryType: 'FIXED', totalAmount: 1_000_000, paidAmount: 1_000_000, status: 'PAID' } });
      await prisma.teacherSalaryPeriod.create({
        data: { employeeId: employee.id, year: 2026, month: 11, salaryType: 'FIXED', totalAmount: 2_000_000, remainingAmount: 2_000_000, status: 'CALCULATED' },
      });

      await prisma.recurringExpense.create({ data: { name: 'Ijara', categoryId: categories.RENT!, amount: 700_000, dayOfMonth: 1, startDate: new Date('2026-12-01') } });
      await prisma.recurringExpense.create({
        data: { name: 'Internet', categoryId: categories.INTERNET!, amount: 100_000, dayOfMonth: 1, startDate: new Date('2026-12-01'), endDate: new Date('2027-01-31') },
      });

      const expense = (categoryId: string, amount: number, date: string, status: 'PAID' | 'UPCOMING' = 'PAID') =>
        prisma.expense.create({ data: { categoryId, amount, spentAt: localAt(date, 12), status } });
      await expense(categories.OFFICE!, 300_000, '2026-10-12');
      await expense(categories.OFFICE!, 600_000, '2026-11-12');
      // Ijara takroriy — o'rtacha xarajatga qo'shilmaydi
      await expense(categories.RENT!, 700_000, '2026-11-01');
      await expense(categories.ADVERTISEMENT!, 150_000, '2026-11-20', 'UPCOMING');
      await expense(categories.OFFICE!, 250_000, '2027-02-10', 'UPCOMING');
      // Rad etilgan — hisobga olinmaydi
      await prisma.expense.create({ data: { categoryId: categories.UTILITIES!, amount: 90_000, spentAt: localAt('2026-11-03', 12), status: 'REJECTED' } });

      await prisma.financialAccount.create({ data: { key: 'CASH', name: 'Kassa', type: 'CASH', balance: 5_000_000 } });
      await prisma.financialAccount.create({ data: { key: 'OLD', name: 'Eski', type: 'CASH', balance: 999_000, isActive: false } });
      return categories;
    }

    it('o‘tgan oy: yozilgan, rejalashtirilgan va yozilmagan moddalar, maosh to‘lanmagan', async () => {
      await seedFinance();
      const november = await expenseCoverage('2026-11', undefined, NOW);
      expect(november).toMatchObject({ month: '2026-11', label: 'Noyabr 2026', current: false, missing: 3, complete: false, unpaidSalaryTotal: 2_000_000 });
      expect(november.items.map((item) => [item.key, item.status, item.amount, item.recurring])).toEqual([
        ['RENT', 'recorded', 700_000, false],
        ['UTILITIES', 'missing', 0, false],
        // Takroriy internet dekabrdan boshlanadi — noyabrga tegishli emas
        ['INTERNET', 'missing', 0, false],
        ['ADVERTISEMENT', 'planned', 150_000, false],
      ]);
      expect(november.salary).toEqual({ status: 'unpaid', calculated: 2_000_000, paid: 0, remaining: 2_000_000, periods: 1 });

      const december = await expenseCoverage(undefined, undefined, NOW);
      expect(december).toMatchObject({ month: '2026-12', current: true });
      expect(december.items.map((item) => [item.key, item.status, item.previousAmount])).toEqual([
        ['RENT', 'planned', 700_000],
        ['UTILITIES', 'missing', 0],
        ['INTERNET', 'planned', 0],
        ['ADVERTISEMENT', 'missing', 0],
      ]);
      expect(december.salary.status).toBe('not_calculated');
      expect(december.missing).toBe(2);

      // Kategoriya o'chirilsa — tekshirilmaydi
      await prisma.expenseCategory.update({ where: { key: 'UTILITIES' }, data: { isActive: false } });
      expect((await expenseCoverage('2026-12', undefined, NOW)).items.map((item) => item.key)).toEqual(['RENT', 'INTERNET', 'ADVERTISEMENT']);
    });

    it('prognoz: jadval × yig‘ish foizi − maosh, takroriy, rejalashtirilgan va o‘rtacha xarajat', async () => {
      await seedFinance();
      const forecast = await cashForecast(undefined, NOW);
      // Okt + Noy jadvali 2 000 000 (ketgan o'quvchiniki ham), tushgan 1 200 000 → 60%
      expect(forecast.collectionRate).toBe(60);
      expect(forecast.collectionBasis).toEqual({ charged: 2_000_000, collected: 1_200_000, months: 2 });
      expect(forecast.salaryBasis).toEqual({ average: 1_500_000, months: 2 });
      expect(forecast.variableBasis).toEqual({ average: 450_000, months: 2 });
      expect(forecast).toMatchObject({ generatedFor: '2026-12', openingBalance: 5_000_000, hasAccounts: true, unpaidSalaries: 2_000_000 });
      expect(forecast.months).toEqual([
        // Faqat faol o'quvchilar: 1 000 000 − oldindan 200 000 = 800 000 × 60%
        { key: '2027-01', label: 'Yanvar 2027', scheduled: 1_000_000, prepaid: 200_000, expectedInflow: 480_000, salaries: 1_500_000, recurring: 800_000, planned: 0, variable: 450_000, outflow: 2_750_000, net: -2_270_000, balance: 2_730_000 },
        { key: '2027-02', label: 'Fevral 2027', scheduled: 500_000, prepaid: 0, expectedInflow: 300_000, salaries: 1_500_000, recurring: 700_000, planned: 250_000, variable: 450_000, outflow: 2_900_000, net: -2_600_000, balance: 130_000 },
        { key: '2027-03', label: 'Mart 2027', scheduled: 500_000, prepaid: 0, expectedInflow: 300_000, salaries: 1_500_000, recurring: 700_000, planned: 0, variable: 450_000, outflow: 2_650_000, net: -2_350_000, balance: -2_220_000 },
      ]);
      expect(forecast.totals).toEqual({ expectedInflow: 1_080_000, outflow: 8_300_000, net: -7_220_000 });
    });

    it('bo‘sh baza: jadval yo‘q — foiz null, hammasi nol', async () => {
      const forecast = await cashForecast(undefined, NOW);
      expect(forecast.collectionRate).toBeNull();
      expect(forecast.hasAccounts).toBe(false);
      expect(forecast.months.map((month) => month.net)).toEqual([0, 0, 0]);
    });

    it('API: moliya ruxsati bilan; noto‘g‘ri oy 422; oyni yopish eslatmasida yozilmagan xarajatlar', async () => {
      await seedFinance();
      const { token: admin } = await createUserWithToken(app, { role: 'ADMIN' });
      const { token: teacher } = await createUserWithToken(app, { role: 'TEACHER' });

      const coverage = await request(app).get('/api/finance/expense-coverage').query({ month: '2026-11' }).set(bearer(admin));
      expect(coverage.status).toBe(200);
      expect(coverage.body.data).toMatchObject({ month: '2026-11', missing: 3 });
      expect((await request(app).get('/api/finance/expense-coverage').query({ month: '2026-13' }).set(bearer(admin))).status).toBe(422);
      expect((await request(app).get('/api/finance/expense-coverage').set(bearer(teacher))).status).toBe(403);

      const forecast = await request(app).get('/api/finance/forecast').set(bearer(admin));
      expect(forecast.status).toBe(200);
      expect(forecast.body.data.months).toHaveLength(3);
      expect((await request(app).get('/api/finance/forecast').set(bearer(teacher))).status).toBe(403);

      // Yanvar 5: oxirgi yopilmagan oy — dekabr; kommunal va reklama yozilmagan
      const result = await sendMonthCloseReminders(localAt('2027-01-05', 11));
      expect(result.notified).toBeGreaterThan(0);
      const notification = await prisma.notification.findFirstOrThrow({ where: { dedupeKey: { startsWith: 'month-close:' } } });
      expect(notification.message).toContain('Dekabr 2026 uchun CRM’da yozilmagan: Kommunal xizmatlar, Reklama.');
    });
  });
});
