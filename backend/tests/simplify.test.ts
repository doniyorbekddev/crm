import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { prisma } from '../src/config/database.js';
import { alertService } from '../src/services/alert.service.js';
import { escalationService } from '../src/services/escalation.service.js';
import { bearer, createUserWithToken } from './helpers/auth.js';
import { hasTestDatabase, resetDatabase, seedRolesAndPermissions } from './helpers/db.js';
import { createCourse, createGroup } from './helpers/fixtures.js';

/** CRM 5.0, 5-bosqich: modullar, rol bosh sahifasi va menyusi, signal egasi va muddati, "bu telefon bor" */
const app = createApp();
const HOUR = 3_600_000;

let seq = 0;

async function seedStudent(courseId: string, data: { firstName: string; phone?: string | null; parentPhone?: string | null; groupId?: string; branchId?: string; debt?: number }) {
  seq += 1;
  return prisma.student.create({
    data: {
      firstName: data.firstName,
      lastName: 'Sodda',
      phone: data.phone === undefined ? `+99895${String(1_000_000 + seq).slice(-7)}` : data.phone,
      parentPhone: data.parentPhone ?? null,
      courseId,
      groupId: data.groupId ?? null,
      contractPrice: 1_000_000,
      startDate: new Date('2026-07-01'),
      ...(data.branchId ? { branchId: data.branchId } : {}),
      ...(data.debt ? { debt: { create: { totalAmount: 1_000_000, remainingAmount: data.debt, paidAmount: 1_000_000 - data.debt } } } : {}),
    },
  });
}

describe.skipIf(!hasTestDatabase)('Soddalashtirish (CRM 5.0, 5-bosqich)', () => {
  beforeEach(async () => {
    await resetDatabase();
    await seedRolesAndPermissions();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('modullar: foydalanish soni bilan ro‘yxat, o‘chirilgani har xodimga /auth/me bilan keladi', async () => {
    const { token: owner } = await createUserWithToken(app, { role: 'OWNER' });
    const { token: admin } = await createUserWithToken(app, { role: 'ADMIN' });
    const { token: teacher } = await createUserWithToken(app, { role: 'TEACHER' });

    const list = await request(app).get('/api/settings/modules').set(bearer(owner));
    expect(list.status).toBe(200);
    expect(list.body.data.every((item: { enabled: boolean }) => item.enabled)).toBe(true);
    expect(list.body.data.find((item: { key: string }) => item.key === 'assets')).toMatchObject({ label: 'Aktivlar', usage: 0 });
    expect(list.body.data.find((item: { key: string }) => item.key === 'teamCalendar')).toMatchObject({ usage: null });

    const saved = await request(app).put('/api/settings/modules').set(bearer(owner)).send({ disabled: ['assets', 'homework', 'assets'] });
    expect(saved.status).toBe(200);
    expect(saved.body.data.filter((item: { enabled: boolean }) => !item.enabled).map((item: { key: string }) => item.key)).toEqual(['homework', 'assets']);
    expect(await prisma.auditLog.findFirst({ where: { action: 'settings.modules_updated' } })).toMatchObject({ after: { disabled: ['homework', 'assets'] } });

    // Har xodim (ruxsatidan qat'i nazar) menyusi uchun ro'yxatni oladi
    const me = await request(app).get('/api/auth/me').set(bearer(teacher));
    expect(me.body.data.disabledModules).toEqual(['homework', 'assets']);

    expect((await request(app).put('/api/settings/modules').set(bearer(owner)).send({ disabled: ['payments'] })).status).toBe(422);
    expect((await request(app).put('/api/settings/modules').set(bearer(admin)).send({ disabled: [] })).status).toBe(403);
    expect((await request(app).get('/api/settings/modules').set(bearer(admin))).status).toBe(403);

    await request(app).put('/api/settings/modules').set(bearer(owner)).send({ disabled: [] }).expect(200);
    expect((await request(app).get('/api/auth/me').set(bearer(teacher))).body.data.disabledModules).toEqual([]);
  });

  it('rol bosh sahifasi va menyusi: ruxsatga tegmaydi, /auth/me bilan keladi', async () => {
    const { token: superAdmin } = await createUserWithToken(app, { role: 'SUPER_ADMIN' });
    const { token: owner } = await createUserWithToken(app, { role: 'OWNER' });
    const { token: teacher } = await createUserWithToken(app, { role: 'TEACHER' });
    const role = await prisma.role.findUniqueOrThrow({ where: { key: 'TEACHER' }, include: { permissions: true } });
    const permissionsBefore = role.permissions.length;

    expect((await request(app).get('/api/auth/me').set(bearer(teacher))).body.data.role).toMatchObject({ key: 'TEACHER', homePage: null, hiddenNav: [] });

    const saved = await request(app)
      .put(`/api/roles/${role.id}/layout`)
      .set(bearer(superAdmin))
      .send({ homePage: 'teaching', hiddenNav: ['/tasks', '/complaints', '/tasks'] });
    expect(saved.status).toBe(200);
    expect(saved.body.data).toMatchObject({ homePage: 'teaching', hiddenNav: ['/complaints', '/tasks'] });
    expect(await prisma.rolePermission.count({ where: { roleId: role.id } })).toBe(permissionsBefore);
    expect(await prisma.auditLog.findFirst({ where: { action: 'role.layout_updated', entityId: role.id } })).toMatchObject({
      before: { homePage: null, hiddenNav: [] },
      after: { homePage: 'teaching', hiddenNav: ['/complaints', '/tasks'] },
    });

    const me = await request(app).get('/api/auth/me').set(bearer(teacher));
    expect(me.body.data.role).toMatchObject({ homePage: 'teaching', hiddenNav: ['/complaints', '/tasks'] });

    expect((await request(app).put(`/api/roles/${role.id}/layout`).set(bearer(superAdmin)).send({ homePage: 'nowhere', hiddenNav: [] })).status).toBe(422);
    expect((await request(app).put(`/api/roles/${role.id}/layout`).set(bearer(superAdmin)).send({ homePage: null, hiddenNav: ['javascript:alert(1)'] })).status).toBe(422);
    expect((await request(app).put(`/api/roles/${role.id}/layout`).set(bearer(owner)).send({ homePage: null, hiddenNav: [] })).status).toBe(403);
    // null — rol kalitidan avtomatik
    const reset = await request(app).put(`/api/roles/${role.id}/layout`).set(bearer(superAdmin)).send({ homePage: null, hiddenNav: [] });
    expect(reset.body.data).toMatchObject({ homePage: null, hiddenNav: [] });
  });

  it('signal egasi: yangi signal egasiga biriktiriladi, muddat qo‘yiladi va faqat unga xabar boradi', async () => {
    const { token: owner, user: ownerUser } = await createUserWithToken(app, { role: 'OWNER' });
    const { user: cashier } = await createUserWithToken(app, { role: 'ADMIN' });
    const { user: teacher } = await createUserWithToken(app, { role: 'TEACHER' });
    const course = await createCourse();
    const group = await createGroup({ courseId: course.id, capacity: 1 });
    await seedStudent(course.id, { firstName: 'Qarzdor', groupId: group.id, debt: 1_000_000 });

    // Ogohlantirishlarni ko'ra olmaydigan xodim egasi bo'lolmaydi
    const invalid = await request(app).put('/api/alerts/settings').set(bearer(owner)).send({ owners: { HIGH_DEBT: teacher.id } });
    expect(invalid.status).toBe(422);
    expect(invalid.body.errors[0].field).toBe('owners.HIGH_DEBT');

    const saved = await request(app).put('/api/alerts/settings').set(bearer(owner)).send({ owners: { HIGH_DEBT: cashier.id } });
    expect(saved.status).toBe(200);
    expect(saved.body.data.owners).toEqual({ HIGH_DEBT: cashier.id });

    const now = new Date();
    await alertService.evaluate(now);
    const alert = await prisma.alert.findFirstOrThrow({ where: { type: 'HIGH_DEBT', resolvedAt: null } });
    expect(alert.assigneeId).toBe(cashier.id);
    // Kritik — 24 soat
    expect(alert.dueAt?.getTime()).toBe(now.getTime() + 24 * HOUR);
    // Egasi bor — xabar faqat egasiga (avval barcha alert.view egalariga borardi)
    const notified = await prisma.notification.findMany({ where: { entityType: 'alert', entityId: alert.id }, select: { userId: true } });
    expect(notified.map((row) => row.userId)).toEqual([cashier.id]);

    const list = await request(app).get('/api/alerts').set(bearer(owner));
    expect(list.body.data[0]).toMatchObject({ assignee: { id: cashier.id }, dueAt: alert.dueAt!.toISOString(), overdue: false });

    // Muddat o'tdi — rahbarga (alert.manage) ko'tariladi, egasining o'ziga emas
    expect(await escalationService.run(new Date(now.getTime() + 23 * HOUR))).toMatchObject({ alerts: 0 });
    expect(await escalationService.run(new Date(now.getTime() + 25 * HOUR))).toMatchObject({ alerts: 1 });
    expect((await prisma.alert.findUniqueOrThrow({ where: { id: alert.id } })).escalatedAt).not.toBeNull();
    const escalated = { entityType: 'alert', entityId: alert.id, title: 'Ogohlantirish hal qilinmayapti' };
    expect(await prisma.notification.count({ where: { userId: ownerUser.id, ...escalated } })).toBe(1);
    expect(await prisma.notification.count({ where: { userId: cashier.id, ...escalated } })).toBe(0);
  });

  it('egasi keyin tanlansa — ochiq egasiz signallar unga biriktiriladi; egasiz turda xabar avvalgidek', async () => {
    const { token: owner } = await createUserWithToken(app, { role: 'OWNER' });
    const { user: admin } = await createUserWithToken(app, { role: 'ADMIN' });
    const course = await createCourse();
    const group = await createGroup({ courseId: course.id, capacity: 1 });
    await seedStudent(course.id, { firstName: 'Kechikkan', groupId: group.id, debt: 1_000_000 });

    await alertService.evaluate(new Date());
    const orphan = await prisma.alert.findFirstOrThrow({ where: { type: 'HIGH_DEBT', resolvedAt: null } });
    expect(orphan).toMatchObject({ assigneeId: null, dueAt: null });
    // Egasi yo'q kritik signal — barcha ko'ruvchilarga
    expect(await prisma.notification.count({ where: { entityType: 'alert', entityId: orphan.id } })).toBe(2);

    await request(app).put('/api/alerts/settings').set(bearer(owner)).send({ owners: { HIGH_DEBT: admin.id } }).expect(200);
    const later = new Date();
    await alertService.evaluate(later);
    const assigned = await prisma.alert.findUniqueOrThrow({ where: { id: orphan.id } });
    expect(assigned.assigneeId).toBe(admin.id);
    expect(assigned.dueAt?.getTime()).toBe(later.getTime() + 24 * HOUR);

    // Egasini olib tashlash
    const removed = await request(app).put('/api/alerts/settings').set(bearer(owner)).send({ owners: { HIGH_DEBT: null } });
    expect(removed.body.data.owners).toEqual({});
  });

  it('"bu telefon bor": o‘z telefoni yoki ota-ona telefoni bo‘yicha, o‘zi va boshqa filial chiqmaydi', async () => {
    const { token: admin } = await createUserWithToken(app, { role: 'ADMIN' });
    const { token: owner } = await createUserWithToken(app, { role: 'OWNER' });
    const { token: noAccess } = await createUserWithToken(app, { role: 'CALL_CENTER' });
    const math = await createCourse('PMT Matematika');
    const english = await createCourse('PMT Ingliz tili');
    const other = await prisma.branch.create({ data: { key: 'CHILONZOR', name: 'Chilonzor' } });
    const first = await seedStudent(math.id, { firstName: 'Ali', phone: '+998901112233' });
    const second = await seedStudent(english.id, { firstName: 'Ali', phone: '+998901112233' });
    const sibling = await seedStudent(math.id, { firstName: 'Vali', phone: null, parentPhone: '+998901112233' });
    await seedStudent(math.id, { firstName: 'Begona', phone: '+998901112233', branchId: other.id });

    const response = await request(app).get('/api/students/phone-matches').query({ phone: '90 111-22-33', excludeId: first.id }).set(bearer(admin));
    expect(response.status).toBe(200);
    expect(response.body.data).toEqual([
      expect.objectContaining({ id: second.id, firstName: 'Ali', course: 'PMT Ingliz tili', matchedBy: 'phone', status: 'ACTIVE' }),
      expect.objectContaining({ id: sibling.id, firstName: 'Vali', matchedBy: 'parentPhone' }),
    ]);
    expect(response.body.data[0].code).toMatch(/^ST-/);

    // Barcha filiallarni ko'radigan rahbar — boshqa filialdagisi ham
    const all = await request(app).get('/api/students/phone-matches').query({ phone: '+998901112233' }).set(bearer(owner));
    expect(all.body.data).toHaveLength(4);

    expect((await request(app).get('/api/students/phone-matches').set(bearer(admin))).body.data).toEqual([]);
    expect((await request(app).get('/api/students/phone-matches').query({ phone: 'abc' }).set(bearer(admin))).status).toBe(422);
    expect((await request(app).get('/api/students/phone-matches').query({ phone: '+998901112233' }).set(bearer(noAccess))).status).toBe(403);
  });
});
