import { readFileSync } from 'node:fs';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { prisma } from '../src/config/database.js';
import type { LeadLostReason, LeadStatus, RiskLevel, StudentLeaveReason, StudentStatus } from '../src/generated/prisma/client.js';
import { detectSchoolNumber } from '../src/services/school.service.js';
import { businessDateString } from '../src/utils/dates.js';
import { bearer, createUserWithToken } from './helpers/auth.js';
import { hasTestDatabase, resetDatabase, seedRolesAndPermissions } from './helpers/db.js';
import { createCourse, createGroup, createLead, createSource } from './helpers/fixtures.js';

/** CRM 5.0, 6-bosqich (o'sish): qayta aloqa kampaniyalari, maktablar, referal, uy vazifasi piloti */
const app = createApp();
const DAY = 86_400_000;

let seq = 0;

async function seedStudent(
  courseId: string,
  data: {
    firstName: string;
    status?: StudentStatus;
    phone?: string;
    leaveReason?: StudentLeaveReason;
    statusChangedAt?: Date;
    riskLevel?: RiskLevel;
    groupId?: string;
    referralCode?: string;
    address?: string;
    notes?: string;
  },
) {
  seq += 1;
  return prisma.student.create({
    data: {
      firstName: data.firstName,
      lastName: 'O‘sish',
      phone: data.phone ?? `+99893${String(1_000_000 + seq).slice(-7)}`,
      courseId,
      groupId: data.groupId ?? null,
      contractPrice: 1_000_000,
      startDate: new Date('2026-09-01'),
      status: data.status ?? 'ACTIVE',
      leaveReason: data.leaveReason ?? null,
      statusChangedAt: data.statusChangedAt ?? null,
      riskLevel: data.riskLevel ?? null,
      referralCode: data.referralCode ?? null,
      address: data.address ?? null,
      notes: data.notes ?? null,
    },
  });
}

async function lostLead(sourceId: string, reason: LeadLostReason | null, extra: { assignedToId?: string | null; phone?: string; status?: LeadStatus } = {}) {
  const lead = await createLead({ sourceId, status: extra.status ?? 'LOST', assignedToId: extra.assignedToId ?? null, ...(extra.phone ? { phone: extra.phone } : {}) });
  return prisma.lead.update({ where: { id: lead.id }, data: { lostReasonCode: reason } });
}

describe('detectSchoolNumber', () => {
  it('manzil va izohdagi maktab raqami', () => {
    expect(detectSchoolNumber('semashka tarafdan 31-maktab')).toBe(31);
    expect(detectSchoolNumber("bo'ston tarafdan 6-maktyab")).toBe(6);
    expect(detectSchoolNumber("bo'stondan 6-maktabdan kelgan pmt ga imtixon toshirib ketgan 2-bosqichga 4-sinf")).toBe(6);
    expect(detectSchoolNumber('21 maktab tarafdan')).toBe(21);
    expect(detectSchoolNumber('Maktab №14')).toBe(14);
    expect(detectSchoolNumber('xakandan')).toBeNull();
    expect(detectSchoolNumber('4-sinf')).toBeNull();
    expect(detectSchoolNumber(null)).toBeNull();
  });
});

describe.skipIf(!hasTestDatabase)('O‘sish (CRM 5.0, 6-bosqich)', () => {
  beforeEach(async () => {
    await resetDatabase();
    await seedRolesAndPermissions();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('kampaniya: ro‘yxatlar, taqsimlash (lid o‘z mas’ulida qoladi), natija lid tarixiga va o‘quvchi choralariga yoziladi', async () => {
    const { user: manager, token: managerToken } = await createUserWithToken(app, { role: 'SALES_MANAGER' });
    const { user: operator, token: operatorToken } = await createUserWithToken(app, { role: 'CALL_CENTER' });
    const { user: other } = await createUserWithToken(app, { role: 'SALES_MANAGER' });
    const source = await createSource();
    const course = await createCourse();

    const season1 = await lostLead(source.id, 'SEASON', { assignedToId: manager.id });
    const season2 = await lostLead(source.id, 'SEASON', { assignedToId: other.id });
    await lostLead(source.id, 'NOT_INTERESTED');
    await lostLead(source.id, 'DISTANCE');
    const callback = await createLead({ sourceId: source.id, status: 'CALLBACK' });
    // Telefoni faol o'quvchida — allaqachon o'qiyapti, kampaniyaga kirmaydi
    await lostLead(source.id, 'SEASON', { phone: '+998935550001' });
    await seedStudent(course.id, { firstName: 'Oqiyapti', phone: '+998935550001', riskLevel: 'CRITICAL' });
    const frozen = await seedStudent(course.id, { firstName: 'Muzlagan', status: 'FROZEN', leaveReason: 'SEASON' });
    await seedStudent(course.id, { firstName: 'Ketgan', status: 'DROPPED', statusChangedAt: new Date(Date.now() - 30 * DAY) });
    await seedStudent(course.id, { firstName: 'Ancha oldin', status: 'DROPPED', statusChangedAt: new Date(Date.now() - 400 * DAY) });
    await seedStudent(course.id, { firstName: 'Faol', riskLevel: 'HEALTHY' });

    const segments = await request(app).get('/api/campaigns/segments').set(bearer(managerToken));
    expect(segments.status).toBe(200);
    const counts = Object.fromEntries(segments.body.data.segments.map((item: { key: string; count: number }) => [item.key, item.count]));
    expect(counts).toEqual({ LOST_SEASON: 2, LOST_OTHER: 1, CALLBACK: 1, FROZEN: 1, LEFT: 1, REFERRAL_ASK: 1 });
    expect(segments.body.data.assignees.map((item: { id: string }) => item.id)).toEqual(expect.arrayContaining([manager.id, operator.id, other.id]));
    expect((await request(app).get('/api/campaigns/segments').set(bearer(operatorToken))).status).toBe(403);

    const created = await request(app)
      .post('/api/campaigns')
      .set(bearer(managerToken))
      .send({ name: 'Bahor 2027', segments: ['LOST_SEASON', 'CALLBACK', 'FROZEN'], assigneeIds: [manager.id, operator.id] });
    expect(created.status).toBe(201);
    const campaignId = created.body.data.id as string;
    expect(created.body.data).toMatchObject({ name: 'Bahor 2027', status: 'ACTIVE', canManage: true, stats: { total: 4, pending: 4, converted: 0 } });

    // season1 — mas'uli (manager) tanlangan, o'zida qoladi; season2 egasi tanlanmagan — operatorga o'tadi
    const members = await prisma.campaignMember.findMany({ where: { campaignId } });
    const assigneeOf = (where: { leadId?: string; studentId?: string }) => members.find((row) => (where.leadId ? row.leadId === where.leadId : row.studentId === where.studentId))?.assigneeId;
    expect(assigneeOf({ leadId: season1.id })).toBe(manager.id);
    expect(assigneeOf({ leadId: season2.id })).toBe(operator.id);
    expect(assigneeOf({ leadId: callback.id })).toBe(manager.id);
    expect(assigneeOf({ studentId: frozen.id })).toBe(operator.id);
    expect((await prisma.lead.findUniqueOrThrow({ where: { id: season2.id } })).assignedToId).toBe(operator.id);
    expect(await prisma.leadActivity.count({ where: { leadId: season2.id, type: 'ASSIGNED' } })).toBe(1);
    expect(await prisma.notification.count({ where: { userId: operator.id, type: 'LEAD_ASSIGNED', entityType: 'campaign' } })).toBe(1);

    // Sotuvchi faqat o'ziga biriktirilganlarni ko'radi
    const mine = await request(app).get(`/api/campaigns/${campaignId}/members`).set(bearer(operatorToken));
    expect(mine.status).toBe(200);
    expect(mine.body.data.map((item: { contact: { id: string } }) => item.contact.id).sort()).toEqual([season2.id, frozen.id].sort());
    expect(mine.body.data.find((item: { contact: { kind: string } }) => item.contact.kind === 'student').contact).toMatchObject({ name: 'Muzlagan O‘sish', reason: 'Qish / ob-havo' });

    const memberOf = (where: { leadId?: string; studentId?: string }) => members.find((row) => (where.leadId ? row.leadId === where.leadId : row.studentId === where.studentId))!.id;
    const result = (token: string, memberId: string, body: Record<string, unknown>) =>
      request(app).post(`/api/campaigns/${campaignId}/members/${memberId}/result`).set(bearer(token)).send(body);

    expect((await result(operatorToken, memberOf({ leadId: season1.id }), { result: 'NO_ANSWER' })).status).toBe(403);
    expect((await result(operatorToken, memberOf({ leadId: season2.id }), { result: 'LATER' })).status).toBe(422);

    // Lid: "qiziqdi" — tezkor natija qoidalari (status, follow-up, qo'ng'iroq jurnali)
    const interested = await result(operatorToken, memberOf({ leadId: season2.id }), { result: 'INTERESTED', note: 'Martda keladi' });
    expect(interested.status).toBe(200);
    expect(interested.body.data).toMatchObject({ result: 'INTERESTED', attempts: 1, note: 'Martda keladi', converted: false });
    expect((await prisma.lead.findUniqueOrThrow({ where: { id: season2.id } })).status).toBe('INTERESTED');
    expect(await prisma.followUp.count({ where: { leadId: season2.id, title: 'Sinov darsiga taklif qilish', status: 'PENDING' } })).toBe(1);
    expect(await prisma.call.count({ where: { leadId: season2.id, result: 'INTERESTED' } })).toBe(1);

    // O'quvchi: "qaytadi" + sana — qaytish kuni yangilanadi, saqlash chorasi yoziladi
    const returnDay = businessDateString(new Date(Date.now() + 10 * DAY));
    const back = await result(operatorToken, memberOf({ studentId: frozen.id }), { result: 'INTERESTED', nextContactAt: returnDay });
    expect(back.status).toBe(200);
    const frozenAfter = await prisma.student.findUniqueOrThrow({ where: { id: frozen.id } });
    expect(frozenAfter.expectedReturnAt?.toISOString().slice(0, 10)).toBe(returnDay);
    expect(await prisma.retentionAction.findFirst({ where: { studentId: frozen.id } })).toMatchObject({ kind: 'CALLED_PARENT', note: 'Kampaniya «Bahor 2027»: Qiziqdi' });

    // Rad etdi — lid yo'qotilgan (standart sabab: qiziqmaydi)
    expect((await result(managerToken, memberOf({ leadId: callback.id }), { result: 'DECLINED' })).status).toBe(200);
    expect(await prisma.lead.findUniqueOrThrow({ where: { id: callback.id } })).toMatchObject({ status: 'LOST', lostReasonCode: 'NOT_INTERESTED' });

    // Qaytgan o'quvchi — "natija" holatdan hisoblanadi
    await prisma.student.update({ where: { id: frozen.id }, data: { status: 'ACTIVE' } });
    const converted = await request(app).get(`/api/campaigns/${campaignId}/members?filter=CONVERTED`).set(bearer(managerToken));
    expect(converted.body.data.map((item: { contact: { id: string } }) => item.contact.id)).toEqual([frozen.id]);
    expect((await result(operatorToken, memberOf({ studentId: frozen.id }), { result: 'NO_ANSWER' })).status).toBe(409);

    const detail = await request(app).get(`/api/campaigns/${campaignId}`).set(bearer(managerToken));
    expect(detail.body.data.stats).toMatchObject({ total: 4, pending: 1, contacted: 3, interested: 2, declined: 1, converted: 1, conversionPercent: 25 });
    expect(detail.body.data.bySegment.find((row: { segment: string }) => row.segment === 'FROZEN')).toMatchObject({ total: 1, converted: 1 });

    // Faol kampaniyadagi kontakt ikkinchisiga kirmaydi
    const busy = await request(app).post('/api/campaigns').set(bearer(managerToken)).send({ name: 'Takror', segments: ['LOST_SEASON'], assigneeIds: [manager.id] });
    expect(busy.status).toBe(422);

    // Yopilgan kampaniyaga natija yozilmaydi; yopilgandan keyin kontakt yana bo'sh
    expect((await request(app).post(`/api/campaigns/${campaignId}/close`).set(bearer(operatorToken))).status).toBe(403);
    const closed = await request(app).post(`/api/campaigns/${campaignId}/close`).set(bearer(managerToken));
    expect(closed.body.data.status).toBe('CLOSED');
    expect((await result(managerToken, memberOf({ leadId: season1.id }), { result: 'NO_ANSWER' })).status).toBe(409);
    const again = await request(app).post('/api/campaigns').set(bearer(managerToken)).send({ name: 'Bahor, 2-to‘lqin', segments: ['LOST_SEASON'], assigneeIds: [manager.id] });
    expect(again.status).toBe(201);
    expect(again.body.data.stats.total).toBe(1);
    expect(await prisma.auditLog.count({ where: { action: 'campaign.member_result' } })).toBe(3);
  });

  it('kampaniya: lid kartasidan yozilgan natija ham hisoblanadi; eski natijalar jurnaldan tiklanadi', async () => {
    const { user: manager, token } = await createUserWithToken(app, { role: 'SALES_MANAGER' });
    const source = await createSource();
    const leads = await Promise.all([1, 2, 3].map(() => createLead({ sourceId: source.id, status: 'CALLBACK', assignedToId: manager.id })));
    const [first, second, untouched] = leads as [(typeof leads)[0], (typeof leads)[0], (typeof leads)[0]];
    const created = await request(app).post('/api/campaigns').set(bearer(token)).send({ name: 'Qayta aloqa', segments: ['CALLBACK'], assigneeIds: [manager.id] });
    const campaignId = created.body.data.id as string;
    const member = (leadId: string) => prisma.campaignMember.findFirstOrThrow({ where: { campaignId, leadId } });
    const outcome = (leadId: string, body: Record<string, unknown>) => request(app).post(`/api/leads/${leadId}/outcome`).set(bearer(token)).send(body);

    // Javob bermadi — keyingi qo'ng'iroq ertaga; sinovga yozildi — "qiziqdi"
    expect((await outcome(first.id, { outcome: 'NO_ANSWER' })).status).toBeLessThan(300);
    const tomorrow = businessDateString(new Date(Date.now() + DAY));
    const missed = await member(first.id);
    expect(missed).toMatchObject({ result: 'NO_ANSWER', attempts: 1 });
    expect(missed.nextContactAt?.toISOString().slice(0, 10)).toBe(tomorrow);
    const trialAt = new Date(Date.now() + 2 * DAY);
    expect((await outcome(first.id, { outcome: 'TRIAL_BOOKED', nextAt: trialAt.toISOString(), note: 'Onasi bilan keladi' })).status).toBeLessThan(300);
    expect(await member(first.id)).toMatchObject({ result: 'INTERESTED', attempts: 2, note: 'Onasi bilan keladi' });
    // Sinovga keldi — qo'ng'iroq emas, urinish qo'shilmaydi
    expect((await outcome(first.id, { outcome: 'TRIAL_ATTENDED' })).status).toBeLessThan(300);
    expect(await member(first.id)).toMatchObject({ result: 'INTERESTED', attempts: 2 });

    expect((await outcome(second.id, { outcome: 'LOST', lostReasonCode: 'DISTANCE', note: 'Uzoq' })).status).toBeLessThan(300);
    expect(await member(second.id)).toMatchObject({ result: 'DECLINED', attempts: 1, nextContactAt: null });
    const detail = await request(app).get(`/api/campaigns/${campaignId}`).set(bearer(token));
    expect(detail.body.data.stats).toMatchObject({ total: 3, pending: 1, contacted: 2, interested: 1, declined: 1 });

    // Migratsiya: kampaniya yangilanmagan davrdagi natijalar jurnaldan tiklanadi, qayta ishga tushsa o'zgarmaydi
    const before = await Promise.all([member(first.id), member(second.id)]);
    await prisma.campaignMember.updateMany({ where: { campaignId }, data: { result: null, attempts: 0, lastContactAt: null, nextContactAt: null, note: null } });
    const sql = readFileSync(new URL('../prisma/migrations/20261225090000_campaign_outcome_backfill/migration.sql', import.meta.url), 'utf8');
    for (let run = 0; run < 2; run += 1) {
      await prisma.$executeRawUnsafe(sql);
      const after = await Promise.all([member(first.id), member(second.id)]);
      after.forEach((row, index) => {
        const { result, attempts, nextContactAt, note } = before[index]!;
        expect(row).toMatchObject({ result, attempts, nextContactAt, note });
      });
    }
    expect((await member(untouched.id)).result).toBeNull();

    // Yopilgan kampaniya o'zgarmaydi
    await request(app).post(`/api/campaigns/${campaignId}/close`).set(bearer(token));
    expect((await outcome(untouched.id, { outcome: 'NO_ANSWER' })).status).toBeLessThan(300);
    expect((await member(untouched.id)).result).toBeNull();
  });

  it('maktablar: qo‘shish, lid va o‘quvchiga yozish, manzildan aniqlash, hudud bo‘yicha xulosa', async () => {
    const { token: managerToken } = await createUserWithToken(app, { role: 'SALES_MANAGER' });
    const { token: teacherToken } = await createUserWithToken(app, { role: 'TEACHER' });
    const source = await createSource();
    const course = await createCourse();

    const created = await request(app).post('/api/schools').set(bearer(managerToken)).send({ name: '31-maktab', number: 31, area: 'Semashka', zone: 'NEAR' });
    expect(created.status).toBe(201);
    const school31 = created.body.data.id as string;
    expect((await request(app).post('/api/schools').set(bearer(managerToken)).send({ name: '31-MAKTAB' })).status).toBe(409);
    expect((await request(app).post('/api/schools').set(bearer(managerToken)).send({ name: 'Boshqa nom', number: 31 })).status).toBe(409);
    expect((await request(app).post('/api/schools').set(bearer(teacherToken)).send({ name: 'Yangi maktab' })).status).toBe(403);
    expect((await request(app).get('/api/schools').set(bearer(teacherToken))).status).toBe(200);

    // Lid: maktab bilan yaratish; tahrirda maktab berilmasa — o'zgarmaydi, null — tozalanadi
    const leadPayload = { firstName: 'Aziza', phone: '+998901230001', sourceId: source.id };
    const lead = await request(app).post('/api/leads').set(bearer(managerToken)).send({ ...leadPayload, schoolId: school31 });
    expect(lead.status).toBe(201);
    expect(lead.body.data.school).toEqual({ id: school31, name: '31-maktab' });
    const leadId = lead.body.data.id as string;
    expect((await request(app).put(`/api/leads/${leadId}`).set(bearer(managerToken)).send({ ...leadPayload, notes: 'Izoh' })).body.data.school).toEqual({ id: school31, name: '31-maktab' });
    expect((await request(app).put(`/api/leads/${leadId}`).set(bearer(managerToken)).send({ ...leadPayload, schoolId: null })).body.data.school).toBeNull();

    // Manzil va izohdan aniqlash
    const six1 = await createLead({ sourceId: source.id });
    const six2 = await createLead({ sourceId: source.id });
    await prisma.lead.update({ where: { id: six1.id }, data: { address: "6-maktab bo'stondan" } });
    await prisma.lead.update({ where: { id: six2.id }, data: { address: "bo'ston tarafdan 6-maktyab", status: 'LOST', lostReasonCode: 'DISTANCE' } });
    const semashka = await createLead({ sourceId: source.id });
    await prisma.lead.update({ where: { id: semashka.id }, data: { address: 'semashka tarafdan 31-maktab' } });
    const sixStudent = await seedStudent(course.id, { firstName: 'Olti', notes: 'Bo‘ston, 6 maktab' });

    const detect = await request(app).get('/api/schools/detect').set(bearer(managerToken));
    expect(detect.status).toBe(200);
    expect(detect.body.data).toEqual([
      { number: 6, school: null, suggestedName: '6-maktab', leads: 2, students: 1, samples: ["6-maktab bo'stondan", "bo'ston tarafdan 6-maktyab", 'Bo‘ston, 6 maktab'] },
      { number: 31, school: { id: school31, name: '31-maktab' }, suggestedName: '31-maktab', leads: 1, students: 0, samples: ['semashka tarafdan 31-maktab'] },
    ]);
    const applied = await request(app).post('/api/schools/detect/apply').set(bearer(managerToken)).send({ numbers: [6, 31] });
    expect(applied.body.data).toEqual({ schoolsCreated: 1, leadsLinked: 3, studentsLinked: 1 });
    const school6 = await prisma.school.findFirstOrThrow({ where: { number: 6 } });
    expect((await prisma.student.findUniqueOrThrow({ where: { id: sixStudent.id } })).schoolId).toBe(school6.id);
    expect((await prisma.lead.findUniqueOrThrow({ where: { id: semashka.id } })).schoolId).toBe(school31);
    expect(await prisma.auditLog.findFirst({ where: { action: 'school.detect_applied' } })).toMatchObject({ metadata: { numbers: [6, 31], schoolsCreated: 1, leadsLinked: 3, studentsLinked: 1 } });
    expect((await request(app).get('/api/schools/detect').set(bearer(managerToken))).body.data).toEqual([]);

    // Hudud: 6-maktab uzoq — "uzoq" sababli yo'qotilgan lid shu hududda ko'rinadi
    expect((await request(app).put(`/api/schools/${school6.id}`).set(bearer(managerToken)).send({ name: '6-maktab', zone: 'FAR', partnerStatus: 'CONTACTED', nextStepAt: '2027-01-20' })).status).toBe(200);
    const list = await request(app).get('/api/schools').set(bearer(managerToken));
    expect(list.status).toBe(200);
    expect(list.body.data.items[0]).toMatchObject({ name: '6-maktab', zone: 'FAR', partnerStatus: 'CONTACTED', nextStepAt: '2027-01-20', stats: { leads: 2, lost: 1, lostDistance: 1, activeStudents: 1 } });
    expect(list.body.data.zones.find((row: { zone: string | null }) => row.zone === 'FAR')).toMatchObject({ schools: 1, leads: 2, lostDistance: 1 });
    expect(list.body.data.unlinked).toEqual({ leads: 1, students: 0 });

    // Arxivlangan maktab yangi yozuvga tanlanmaydi
    await request(app).put(`/api/schools/${school6.id}`).set(bearer(managerToken)).send({ name: '6-maktab', isActive: false }).expect(200);
    const archived = await request(app).put(`/api/leads/${leadId}`).set(bearer(managerToken)).send({ ...leadPayload, schoolId: school6.id });
    expect(archived.status).toBe(422);
    expect((await request(app).get('/api/schools/options').set(bearer(teacherToken))).body.data.map((item: { name: string }) => item.name)).toEqual(['31-maktab']);
  });

  it('referal: ochiq formada taklif kodi, oxirgi 30 kun va oylar, guruh uchun kartochkalar', async () => {
    await prisma.source.createMany({
      data: [
        { key: 'WEBSITE', name: 'Veb-sayt', sortOrder: 1 },
        { key: 'RECOMMENDATION', name: 'Tavsiya', sortOrder: 2 },
      ],
    });
    await prisma.discountRule.create({ data: { key: 'referral', name: 'Do‘st taklif qilgani uchun', type: 'REFERRAL', value: 5 } });
    const { token: managerToken } = await createUserWithToken(app, { role: 'SALES_MANAGER' });
    const course = await createCourse();
    const group = await createGroup({ courseId: course.id });
    const referrer = await seedStudent(course.id, { firstName: 'Taklifchi', groupId: group.id, referralCode: 'R00045' });
    await seedStudent(course.id, { firstName: 'Bobur', groupId: group.id, referralCode: 'R00046' });
    await seedStudent(course.id, { firstName: 'Kodsiz', groupId: group.id });

    await request(app).post('/api/public/lead-form').send({ firstName: 'Do‘st', phone: '+998907001122', ref: 'r00045' }).expect(201);
    const lead = await prisma.lead.findFirstOrThrow({ where: { firstName: 'Do‘st' }, include: { source: true, referral: true } });
    expect(lead.source.key).toBe('RECOMMENDATION');
    expect(lead.referral).toMatchObject({ referrerStudentId: referrer.id, status: 'PENDING' });

    // Noto'g'ri kod — ariza baribir qabul qilinadi, taklif yozilmaydi
    await request(app).post('/api/public/lead-form').send({ firstName: 'Begona', phone: '+998907001133', ref: 'R99999' }).expect(201);
    const stranger = await prisma.lead.findFirstOrThrow({ where: { firstName: 'Begona' }, include: { source: true, referral: true } });
    expect(stranger.source.key).toBe('WEBSITE');
    expect(stranger.referral).toBeNull();

    const stats = await request(app).get('/api/referrals/stats').set(bearer(managerToken));
    expect(stats.body.data.last30Days).toBe(1);
    expect(stats.body.data.months).toHaveLength(6);
    expect(stats.body.data.months[5]).toEqual({ month: businessDateString(new Date()).slice(0, 7), created: 1, converted: 0 });

    const cards = await request(app).get(`/api/referrals/cards?groupId=${group.id}`).set(bearer(managerToken));
    expect(cards.status).toBe(200);
    expect(cards.body.data).toMatchObject({
      group: { id: group.id, course: course.name },
      reward: { valueType: 'PERCENT', value: 5 },
      students: [
        { name: 'Bobur O‘sish', code: 'R00046' },
        { name: 'Taklifchi O‘sish', code: 'R00045' },
      ],
      missingCodes: 1,
    });
    expect((await request(app).get('/api/referrals/cards?groupId=yoq').set(bearer(managerToken))).status).toBe(404);
  });

  it('uy vazifasi piloti: faqat pilot kursida, boshqa o‘qituvchi menyusida yashiriladi, solishtirma hisobot', async () => {
    const { token: ownerToken } = await createUserWithToken(app, { role: 'OWNER' });
    const { token: adminToken } = await createUserWithToken(app, { role: 'ADMIN' });
    const { user: pilotTeacher, token: pilotToken } = await createUserWithToken(app, { role: 'TEACHER' });
    const { user: otherTeacher, token: otherToken } = await createUserWithToken(app, { role: 'TEACHER' });
    const pilotCourse = await createCourse('PMT Matematika');
    const otherCourse = await createCourse('Nemis tili');
    const pilotGroup = await createGroup({ courseId: pilotCourse.id, teacherId: pilotTeacher.id });
    const otherGroup = await createGroup({ courseId: otherCourse.id, teacherId: otherTeacher.id });
    await seedStudent(pilotCourse.id, { firstName: 'Pilot', groupId: pilotGroup.id });
    await seedStudent(otherCourse.id, { firstName: 'Boshqa', groupId: otherGroup.id });

    // Modul o'chirilgan bo'lsa — pilot boshlanganda yoqiladi
    await request(app).put('/api/settings/modules').set(bearer(ownerToken)).send({ disabled: ['homework', 'assets'] }).expect(200);
    expect((await request(app).put('/api/settings/modules/pilot').set(bearer(adminToken)).send({ courseIds: [pilotCourse.id] })).status).toBe(403);
    expect((await request(app).put('/api/settings/modules/pilot').set(bearer(ownerToken)).send({ courseIds: ['yoq'] })).status).toBe(422);
    expect((await request(app).put('/api/settings/modules/pilot').set(bearer(ownerToken)).send({ courseIds: [pilotCourse.id], since: '2099-01-01' })).status).toBe(422);
    const saved = await request(app).put('/api/settings/modules/pilot').set(bearer(ownerToken)).send({ courseIds: [pilotCourse.id] });
    expect(saved.status).toBe(200);
    expect(saved.body.data).toEqual({ courseIds: [pilotCourse.id], since: businessDateString(new Date()), courses: [{ id: pilotCourse.id, name: 'PMT Matematika' }] });
    expect((await request(app).get('/api/auth/me').set(bearer(ownerToken))).body.data.disabledModules).toEqual(['assets']);

    // Pilot guruhi yo'q o'qituvchi menyusida "Uy vazifasi" yo'q; guruhsiz xodim (admin) ko'radi
    expect((await request(app).get('/api/auth/me').set(bearer(pilotToken))).body.data.disabledModules).toEqual(['assets']);
    expect((await request(app).get('/api/auth/me').set(bearer(otherToken))).body.data.disabledModules).toEqual(['assets', 'homework']);
    expect((await request(app).get('/api/auth/me').set(bearer(adminToken))).body.data.disabledModules).toEqual(['assets']);

    const homework = (token: string, groupId: string) =>
      request(app).post('/api/homework').set(bearer(token)).send({ title: 'Kasrlar', groupId, deadline: new Date(Date.now() + 3 * DAY).toISOString(), maxPoints: 100 });
    const blocked = await homework(otherToken, otherGroup.id);
    expect(blocked.status).toBe(422);
    expect(blocked.body.errors).toEqual([{ field: 'groupId', message: 'Uy vazifasi hozircha faqat pilot kurs(lar)da: PMT Matematika' }]);
    expect((await homework(pilotToken, pilotGroup.id)).status).toBe(201);

    const report = await request(app).get('/api/settings/modules/pilot/report').set(bearer(ownerToken));
    expect(report.status).toBe(200);
    expect(report.body.data).toMatchObject({ days: 0, groups: { pilot: 1, others: 1 }, students: { pilot: 1, others: 1 } });
    expect(report.body.data.metrics.find((row: { key: string }) => row.key === 'homeworkGiven')).toMatchObject({ pilot: 1, others: 0 });
    expect(report.body.data.metrics.find((row: { key: string }) => row.key === 'submissionRate')).toMatchObject({ pilot: 0, others: null });

    // Pilot to'xtatildi — modul hammaga
    const stopped = await request(app).put('/api/settings/modules/pilot').set(bearer(ownerToken)).send({ courseIds: [] });
    expect(stopped.body.data).toBeNull();
    expect((await request(app).get('/api/auth/me').set(bearer(otherToken))).body.data.disabledModules).toEqual(['assets']);
    expect((await homework(otherToken, otherGroup.id)).status).toBe(201);
    expect((await request(app).get('/api/settings/modules/pilot/report').set(bearer(ownerToken))).body.data).toBeNull();
    expect(await prisma.auditLog.count({ where: { action: 'settings.pilot_updated' } })).toBe(2);
  });
});
