import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { prisma } from '../src/config/database.js';
import { nextSpringRecontact } from '../src/config/leadLabels.js';
import { createDueRecontacts } from '../src/services/leadRecontact.service.js';
import { namesMatch } from '../src/services/studentAttribution.service.js';
import { businessDateString, businessDayFromString } from '../src/utils/dates.js';
import { bearer, createUserWithToken } from './helpers/auth.js';
import { hasTestDatabase, resetDatabase, seedRolesAndPermissions } from './helpers/db.js';
import { createCourse, createLead, createSource } from './helpers/fixtures.js';

const app = createApp();
const HOUR = 3_600_000;

/** Bugun (o'quv markaz vaqti) soat `hour` da */
function todayAt(hour: number): Date {
  return new Date(businessDayFromString(businessDateString(new Date())).getTime() + hour * HOUR);
}

describe('ism solishtirish (o‘quvchi ↔ lid)', () => {
  it('x/h, apostrof va bo‘shliq farqi hisobga olinmaydi; aka-uka ismi mos kelmaydi', () => {
    expect(namesMatch('Xushnudbek', 'Hushnudbek')).toBe(true);
    expect(namesMatch('Mahdiya', 'maxdiya')).toBe(true);
    expect(namesMatch('G‘ayrat', "G'ayrat")).toBe(true);
    expect(namesMatch('Muhammad', 'Muhammadali')).toBe(true);
    expect(namesMatch('Ali', 'Alisher')).toBe(false);
    expect(namesMatch('Aziz', 'Bekzod')).toBe(false);
    expect(namesMatch('', 'Aziz')).toBe(false);
  });

  it('bahorgi qayta aloqa sanasi: fevraldan keyin — keyingi yil, yanvarda — shu yil', () => {
    expect(nextSpringRecontact('2026-12-14')).toBe('2027-02-15');
    expect(nextSpringRecontact('2027-01-20')).toBe('2027-02-15');
    expect(nextSpringRecontact('2027-02-01')).toBe('2028-02-15');
  });
});

describe.skipIf(!hasTestDatabase)('Sotuv — yo‘qotish sababi, bahorgi qayta aloqa, o‘quvchi manbasi', () => {
  beforeEach(async () => {
    await resetDatabase();
    await seedRolesAndPermissions();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('LOST: sabab ro‘yxatdan majburiy, "Boshqa"da izoh majburiy; mavsumiy sabab 15-fevralga qayta aloqa qo‘yadi', async () => {
    const source = await createSource();
    const { user, token } = await createUserWithToken(app, { role: 'SALES_MANAGER' });
    const lead = await createLead({ sourceId: source.id, assignedToId: user.id });
    const patch = (body: Record<string, unknown>) => request(app).patch(`/api/leads/${lead.id}/status`).set(bearer(token)).send(body);

    const textOnly = await patch({ status: 'LOST', lostReason: 'Narx qimmat' });
    expect(textOnly.status).toBe(422);
    expect(JSON.stringify(textOnly.body)).toContain('lostReasonCode');
    const otherWithoutText = await patch({ status: 'LOST', lostReasonCode: 'OTHER' });
    expect(otherWithoutText.status).toBe(422);
    const badDate = await patch({ status: 'LOST', lostReasonCode: 'MONEY', recontactAt: businessDateString(new Date()) });
    expect(badDate.status).toBe(422);

    const season = await patch({ status: 'LOST', lostReasonCode: 'SEASON', lostReason: 'Qishda sovuq, bahorda keladi' });
    expect(season.status).toBe(200);
    expect(season.body.data).toMatchObject({
      status: 'LOST',
      lostReasonCode: 'SEASON',
      lostReason: 'Qishda sovuq, bahorda keladi',
      recontactAt: nextSpringRecontact(businessDateString(new Date())),
    });
    const activity = await prisma.leadActivity.findFirstOrThrow({ where: { leadId: lead.id, type: 'STATUS_CHANGED' } });
    expect(activity.description).toContain('Sabab: Qish / keyinroq — Qishda sovuq, bahorda keladi');
    expect(activity.metadata).toMatchObject({ to: 'LOST', lostReasonCode: 'SEASON' });

    // Qayta ochilganda sabab va qayta aloqa sanasi tozalanadi
    const reopened = await patch({ status: 'CALLBACK' });
    expect(reopened.body.data).toMatchObject({ status: 'CALLBACK', lostReasonCode: null, lostReason: null, recontactAt: null });

    // Boshqa sabab — sana qo'lda; mavsumiy bo'lmagan sababda standart sana yo'q
    const other = await createLead({ sourceId: source.id, assignedToId: user.id });
    const money = await request(app).patch(`/api/leads/${other.id}/status`).set(bearer(token)).send({ status: 'LOST', lostReasonCode: 'MONEY' });
    expect(money.body.data).toMatchObject({ lostReasonCode: 'MONEY', recontactAt: null });
  });

  it('qayta aloqa kuni: lid "Qayta qo‘ng‘iroq"ga qaytadi va mas’ulga follow-up bir marta yaratiladi', async () => {
    const source = await createSource();
    const { user } = await createUserWithToken(app, { role: 'SALES_MANAGER' });
    const today = new Date(`${businessDateString(new Date())}T00:00:00Z`);
    const due = await createLead({ sourceId: source.id, assignedToId: user.id, firstName: 'Bahor' });
    const later = await createLead({ sourceId: source.id, assignedToId: user.id, firstName: 'Keyin' });
    await prisma.lead.update({ where: { id: due.id }, data: { status: 'LOST', lostReasonCode: 'SEASON', lostReason: 'sovuq', recontactAt: today } });
    await prisma.lead.update({
      where: { id: later.id },
      data: { status: 'LOST', lostReasonCode: 'SEASON', recontactAt: new Date(today.getTime() + 24 * HOUR) },
    });

    // Tunda yaratilmaydi
    expect(await createDueRecontacts(todayAt(7))).toBe(0);

    expect(await createDueRecontacts(todayAt(11))).toBe(1);
    const reopened = await prisma.lead.findUniqueOrThrow({ where: { id: due.id } });
    expect(reopened).toMatchObject({ status: 'CALLBACK', recontactAt: null, lostReasonCode: null });
    const followUps = await prisma.followUp.findMany({ where: { leadId: due.id } });
    expect(followUps).toHaveLength(1);
    expect(followUps[0]).toMatchObject({ assignedToId: user.id, status: 'PENDING', priority: 'HIGH' });
    expect(followUps[0]?.notes).toContain('Qish / keyinroq');
    expect(reopened.nextFollowUpAt?.getTime()).toBe(followUps[0]?.dueAt.getTime());
    const activity = await prisma.leadActivity.findFirstOrThrow({ where: { leadId: due.id, type: 'STATUS_CHANGED' } });
    expect(activity.metadata).toMatchObject({ from: 'LOST', to: 'CALLBACK', reason: 'recontact', lostReasonCode: 'SEASON' });

    // Takror ishlaganda yangi follow-up yo'q; ertangi lid hali LOST
    expect(await createDueRecontacts(todayAt(12))).toBe(0);
    expect(await prisma.followUp.count()).toBe(1);
    expect((await prisma.lead.findUniqueOrThrow({ where: { id: later.id } })).status).toBe('LOST');
  });

  it('o‘quvchi qo‘shilganda: mos lidga bog‘lanadi (mas’ul saqlanadi), bo‘lmasa manba bilan biriktirilmagan lid yaratiladi', async () => {
    const instagram = await createSource('Instagram');
    const walkIn = await prisma.source.create({ data: { key: 'WALK_IN', name: 'O‘zi kelgan', sortOrder: 0 } });
    const course = await createCourse();
    const { user: sales } = await createUserWithToken(app, { role: 'SALES_MANAGER' });
    const { user: admin, token } = await createUserWithToken(app, { role: 'ADMIN' });
    const lead = await prisma.lead.create({
      data: { firstName: 'Hushnudbek', parentPhone: '+998935550001', sourceId: instagram.id, assignedToId: sales.id, status: 'LOST', lostReasonCode: 'SEASON', recontactAt: new Date('2027-02-15T00:00:00Z') },
    });
    const create = (body: Record<string, unknown>) =>
      request(app).post('/api/students').set(bearer(token)).send({ lastName: 'Karimov', courseId: course.id, startDate: '2026-12-01', ...body });

    // 1) Telefon + ism mos (x/h farqi bilan) — shu lid, mas'ul o'zgarmaydi
    const matched = await create({ firstName: 'Xushnudbek', parentPhone: '+998935550001', sourceId: walkIn.id });
    expect(matched.status).toBe(201);
    const linked = await prisma.lead.findUniqueOrThrow({ where: { id: lead.id }, include: { student: true } });
    expect(linked).toMatchObject({ status: 'WON', assignedToId: sales.id, sourceId: instagram.id, lostReasonCode: null, recontactAt: null });
    expect(linked.student?.id).toBe(matched.body.data.id);
    expect(linked.convertedAt).not.toBeNull();
    expect(await prisma.notification.count({ where: { userId: sales.id, type: 'NEW_STUDENT' } })).toBe(1);

    // 2) Aka-uka: o'sha ota-ona raqami, boshqa ism — eski lidga yopishmaydi, yangi lid yaratiladi
    const sibling = await create({ firstName: 'Bekzod', parentPhone: '+998935550001', sourceId: instagram.id });
    expect(sibling.status).toBe(201);
    const siblingLead = await prisma.lead.findFirstOrThrow({ where: { student: { id: sibling.body.data.id } } });
    expect(siblingLead).toMatchObject({ status: 'WON', assignedToId: null, createdById: admin.id, sourceId: instagram.id, firstName: 'Bekzod' });

    // 3) Manba ko'rsatilmasa — walk-in; yozilgan manba nomi yangi manba sifatida qo'shiladi
    const plain = await create({ firstName: 'Olim', phone: '+998935550002' });
    const plainLead = await prisma.lead.findFirstOrThrow({ where: { student: { id: plain.body.data.id } } });
    expect(plainLead.sourceId).toBe(walkIn.id);
    const custom = await create({ firstName: 'Sardor', phone: '+998935550003', sourceName: 'Maktab yarmarkasi' });
    const customLead = await prisma.lead.findFirstOrThrow({ where: { student: { id: custom.body.data.id } }, include: { source: true } });
    expect(customLead.source.name).toBe('Maktab yarmarkasi');

    // Avtomatik lid hech kimga sotuv sifatida yozilmaydi (KPI/oylik WON ni mas'ul bo'yicha sanaydi)
    expect(await prisma.lead.count({ where: { status: 'WON', assignedToId: { not: null } } })).toBe(1);

    // Manba hisobotida o'quvchilar ko'rinadi
    const sources = await request(app).get('/api/analytics/sources').set(bearer(token)).query({ from: businessDateString(new Date()), to: businessDateString(new Date()) });
    expect(sources.status).toBe(200);
    const students = Object.fromEntries((sources.body.data.rows as Array<{ name: string; students: number }>).map((row) => [row.name, row.students]));
    expect(students).toMatchObject({ Instagram: 2, 'O‘zi kelgan': 1, 'Maktab yarmarkasi': 1 });
  });

  it('mavjud lidsiz o‘quvchilarni bog‘lash: avval ko‘rish, keyin tasdiqlash; ikki yozuvli o‘quvchidan birinchisi olinadi', async () => {
    const source = await createSource('Reklama');
    const course = await createCourse();
    const { user: sales, token: salesToken } = await createUserWithToken(app, { role: 'SALES_MANAGER' });
    const { token } = await createUserWithToken(app, { role: 'OWNER' });
    const convertedAt = new Date('2026-11-02T08:00:00Z');
    const won = await prisma.lead.create({ data: { firstName: 'Dilroza', phone: '+998946660001', sourceId: source.id, assignedToId: sales.id, status: 'WON', convertedAt } });
    const open = await prisma.lead.create({ data: { firstName: 'Kamron', parentPhone: '+998946660009', sourceId: source.id, status: 'NEGOTIATION' } });
    const base = { lastName: 'Aliyeva', courseId: course.id, contractPrice: 100_000, startDate: new Date('2026-11-01T00:00:00Z') };
    const first = await prisma.student.create({ data: { ...base, firstName: 'Dilroza', phone: '+998946660001' } });
    const duplicate = await prisma.student.create({ data: { ...base, firstName: 'Dilroza', phone: '+998946660001' } });
    const kamronbek = await prisma.student.create({ data: { ...base, firstName: 'Kamronbek', phone: '+998946660010', parentPhone: '+998946660009' } });
    await prisma.student.create({ data: { ...base, firstName: 'Begona', phone: '+998946660020' } });

    expect((await request(app).post('/api/students/lead-links').set(bearer(salesToken)).send({})).status).toBe(403);

    const preview = await request(app).post('/api/students/lead-links').set(bearer(token)).send({});
    expect(preview.status).toBe(200);
    expect(preview.body.data).toMatchObject({ withoutLead: 4, linked: 0 });
    expect(preview.body.data.candidates.map((row: { student: { id: string }; lead: { id: string } }) => [row.student.id, row.lead.id])).toEqual([
      [first.id, won.id],
      [kamronbek.id, open.id],
    ]);
    expect(await prisma.student.count({ where: { leadId: { not: null } } })).toBe(0);

    const applied = await request(app).post('/api/students/lead-links').set(bearer(token)).send({ apply: true });
    expect(applied.body.data).toMatchObject({ linked: 2, withoutLead: 2 });
    expect((await prisma.student.findUniqueOrThrow({ where: { id: first.id } })).leadId).toBe(won.id);
    expect((await prisma.student.findUniqueOrThrow({ where: { id: duplicate.id } })).leadId).toBeNull();
    // Oldin WON bo'lgan lidning sanasi saqlanadi; ochiq lid o'quvchi qo'shilgan sana bilan WON bo'ladi
    expect((await prisma.lead.findUniqueOrThrow({ where: { id: won.id } })).convertedAt?.toISOString()).toBe(convertedAt.toISOString());
    const openAfter = await prisma.lead.findUniqueOrThrow({ where: { id: open.id } });
    expect(openAfter.status).toBe('WON');
    expect(openAfter.convertedAt?.toISOString()).toBe(kamronbek.createdAt.toISOString());
    expect(await prisma.auditLog.count({ where: { action: 'student.leads_linked' } })).toBe(1);

    // Ikkinchi marta — bog'lanadigan qolmadi
    const again = await request(app).post('/api/students/lead-links').set(bearer(token)).send({ apply: true });
    expect(again.body.data).toMatchObject({ linked: 0, candidates: [] });
  });

  it('manba hisobotida yo‘qotish sabablari va bahorgi navbat', async () => {
    const source = await createSource();
    const { token } = await createUserWithToken(app, { role: 'OWNER' });
    const make = async (code: 'SEASON' | 'DISTANCE' | null, recontact = false) => {
      const lead = await createLead({ sourceId: source.id, status: 'LOST' });
      await prisma.lead.update({ where: { id: lead.id }, data: { lostReasonCode: code, recontactAt: recontact ? new Date('2027-02-15T00:00:00Z') : null } });
    };
    await make('SEASON', true);
    await make('SEASON', true);
    await make('DISTANCE');
    await make(null);

    const today = businessDateString(new Date());
    const response = await request(app).get('/api/analytics/sources').set(bearer(token)).query({ from: today, to: today });
    expect(response.status).toBe(200);
    expect(response.body.data.lostReasons).toEqual([
      { code: 'SEASON', label: 'Qish / keyinroq', count: 2, share: 50 },
      { code: 'DISTANCE', label: 'Manzil uzoq / olib boradigan yo‘q', count: 1, share: 25 },
    ]);
    expect(response.body.data.pendingRecontacts).toBe(2);
    expect(response.body.data.totals.lostWithoutReason).toBe(1);
  });

  it('tezkor natija: qo‘ng‘iroq + status + keyingi qadam; muddati kelgan follow-up yopiladi; sinov keldi/kelmadi', async () => {
    const source = await createSource();
    const { user, token } = await createUserWithToken(app, { role: 'SALES_MANAGER' });
    const lead = await createLead({ sourceId: source.id, assignedToId: user.id, firstName: 'Nodir' });
    const dueNow = await prisma.followUp.create({
      data: { leadId: lead.id, assignedToId: user.id, title: 'Birinchi qo‘ng‘iroq', dueAt: new Date(Date.now() - HOUR) },
    });
    const outcome = (body: Record<string, unknown>) => request(app).post(`/api/leads/${lead.id}/outcome`).set(bearer(token)).send(body);

    // Javob bermadi: status o'zgarmaydi, qo'ng'iroq yoziladi, eski follow-up yopiladi, ertaga 10:00 ga yangisi
    const noAnswer = await outcome({ outcome: 'NO_ANSWER' });
    expect(noAnswer.status).toBe(200);
    expect(noAnswer.body.data.status).toBe('NEW');
    expect((await prisma.followUp.findUniqueOrThrow({ where: { id: dueNow.id } })).status).toBe('DONE');
    expect(await prisma.call.findMany({ where: { leadId: lead.id }, select: { result: true, managerId: true } })).toEqual([{ result: 'NO_ANSWER', managerId: user.id }]);
    const next = await prisma.followUp.findFirstOrThrow({ where: { leadId: lead.id, status: 'PENDING' } });
    expect(next.title).toBe('Qayta qo‘ng‘iroq (javob bermadi)');
    expect(next.dueAt.getTime()).toBe(businessDayFromString(businessDateString(new Date(Date.now() + 24 * HOUR))).getTime() + 10 * HOUR);

    // Sinovga yozildi — vaqt majburiy; sinov follow-up'i 2 soat oldin eslatadi
    expect((await outcome({ outcome: 'TRIAL_BOOKED' })).status).toBe(422);
    const trialAt = new Date(Date.now() + 3 * 24 * HOUR);
    const booked = await outcome({ outcome: 'TRIAL_BOOKED', nextAt: trialAt.toISOString(), note: 'Shanba 15:00, Python' });
    expect(booked.body.data.status).toBe('TRIAL_BOOKED');
    const trial = await prisma.followUp.findFirstOrThrow({ where: { leadId: lead.id, title: 'Sinov darsi' } });
    expect(trial).toMatchObject({ status: 'PENDING', priority: 'HIGH' });
    expect(trial.remindAt?.getTime()).toBe(trialAt.getTime() - 2 * HOUR);

    // Bugungi reja: sinov hali kelajakda, qo'ng'iroqlar 2 ta, sinovga yozilgan 1 ta
    const plan = await request(app).get('/api/leads/today').set(bearer(token));
    expect(plan.status).toBe(200);
    expect(plan.body.data.done).toMatchObject({ calls: 2, trialsBooked: 1, won: 0 });

    // Sinovga keldi — sinov follow-up'i (kelajakdagi bo'lsa ham) yopiladi, qaror follow-up'i ochiladi, qo'ng'iroq yozilmaydi
    const attended = await outcome({ outcome: 'TRIAL_ATTENDED' });
    expect(attended.body.data.status).toBe('TRIAL_ATTENDED');
    expect((await prisma.followUp.findUniqueOrThrow({ where: { id: trial.id } })).status).toBe('DONE');
    expect(await prisma.followUp.count({ where: { leadId: lead.id, status: 'PENDING', title: 'Qaror: o‘qishga yozish' } })).toBe(1);
    expect(await prisma.call.count({ where: { leadId: lead.id } })).toBe(2);

    // Rad etdi — sabab majburiy; mavsumiy sabab qayta aloqa sanasini qo'yadi
    expect((await outcome({ outcome: 'LOST' })).status).toBe(422);
    const lost = await outcome({ outcome: 'LOST', lostReasonCode: 'SEASON' });
    expect(lost.body.data).toMatchObject({ status: 'LOST', lostReasonCode: 'SEASON', recontactAt: nextSpringRecontact(businessDateString(new Date())) });
    expect(await prisma.call.count({ where: { leadId: lead.id, result: 'NOT_INTERESTED' } })).toBe(1);

    // O'quvchiga aylangan lid uchun natija yozilmaydi
    const won = await createLead({ sourceId: source.id, assignedToId: user.id, status: 'WON' });
    expect((await request(app).post(`/api/leads/${won.id}/outcome`).set(bearer(token)).send({ outcome: 'NO_ANSWER' })).status).toBe(409);
  });
});
