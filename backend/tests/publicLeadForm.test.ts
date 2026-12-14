import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { prisma } from '../src/config/database.js';
import { createUserWithToken } from './helpers/auth.js';
import { hasTestDatabase, resetDatabase, seedRolesAndPermissions } from './helpers/db.js';
import { createCourse, createLead } from './helpers/fixtures.js';

const app = createApp();

describe.skipIf(!hasTestDatabase)('Ochiq lid formasi (Instagram/Telegram havolasi)', () => {
  beforeEach(async () => {
    await resetDatabase();
    await seedRolesAndPermissions();
    await prisma.source.createMany({
      data: [
        { key: 'INSTAGRAM', name: 'Instagram', sortOrder: 1 },
        { key: 'TELEGRAM', name: 'Telegram', sortOrder: 2 },
        { key: 'WEBSITE', name: 'Veb-sayt', sortOrder: 3 },
      ],
    });
  });

  afterEach(() => {
    delete process.env.RATE_LIMIT_TEST;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('tokensiz: faqat faol kurs nomlari; ariza lid yaratadi, manba havoladan, taqsimotchilar xabardor', async () => {
    const course = await createCourse('Python');
    await prisma.course.create({ data: { name: 'Yopiq kurs', durationMonths: 3, price: 1, finalPrice: 1, status: 'ARCHIVED' } });
    const { user: admin } = await createUserWithToken(app, { role: 'ADMIN' });

    const form = await request(app).get('/api/public/lead-form');
    expect(form.status).toBe(200);
    expect(form.body.data).toEqual({ courses: [{ id: course.id, name: 'Python' }] });

    const sent = await request(app)
      .post('/api/public/lead-form')
      .send({ firstName: 'Madina', phone: '90 777 11 22', courseId: course.id, source: 'instagram', comment: 'Kechki guruh' });
    expect(sent.status).toBe(201);
    expect(sent.body.data).toBeNull();

    const lead = await prisma.lead.findFirstOrThrow({ include: { source: true } });
    expect(lead).toMatchObject({ firstName: 'Madina', phone: '+998907771122', courseId: course.id, status: 'NEW', priority: 'HIGH', createdById: null });
    expect(lead.source.key).toBe('INSTAGRAM');
    expect(lead.notes).toBe('Kurs: Python. Kechki guruh');
    expect(await prisma.notification.count({ where: { userId: admin.id, type: 'NEW_LEAD' } })).toBe(1);

    // Noma'lum manba kaliti — veb-sayt
    await request(app).post('/api/public/lead-form').send({ firstName: 'Jasur', phone: '+998907771133', source: 'tiktok' }).expect(201);
    const jasur = await prisma.lead.findFirstOrThrow({ where: { firstName: 'Jasur' }, include: { source: true } });
    expect(jasur.source.key).toBe('WEBSITE');
  });

  it('shu raqamli lid bo‘lsa — yangi lid yaratilmaydi, mas’ulga qayta ariza follow-up’i; javob bir xil', async () => {
    const { user: sales } = await createUserWithToken(app, { role: 'SALES_MANAGER' });
    const source = await prisma.source.findFirstOrThrow({ where: { key: 'TELEGRAM' } });
    const lead = await createLead({ sourceId: source.id, phone: '+998935551100', assignedToId: sales.id, firstName: 'Aziza' });

    const again = await request(app).post('/api/public/lead-form').send({ firstName: 'Aziza', phone: '+998935551100', source: 'telegram' });
    expect(again.status).toBe(201);
    expect(again.body.message).toBe('Arizangiz qabul qilindi. Tez orada siz bilan bog‘lanamiz.');
    expect(await prisma.lead.count()).toBe(1);
    expect(await prisma.followUp.findFirstOrThrow({ where: { leadId: lead.id } })).toMatchObject({ assignedToId: sales.id, priority: 'HIGH', status: 'PENDING' });
    expect(await prisma.notification.count({ where: { userId: sales.id, type: 'NEW_LEAD' } })).toBe(1);
  });

  it('honeypot to‘ldirilsa jimgina tashlanadi; noto‘g‘ri telefon 422; IP limiti 5 ta / 10 daqiqa', async () => {
    const bot = await request(app).post('/api/public/lead-form').send({ firstName: 'Bot', phone: '+998901110000', website: 'http://spam' });
    expect(bot.status).toBe(201);
    expect(await prisma.lead.count()).toBe(0);

    expect((await request(app).post('/api/public/lead-form').send({ firstName: 'Ali', phone: '123' })).status).toBe(422);

    process.env.RATE_LIMIT_TEST = 'on';
    const statuses: number[] = [];
    for (let index = 0; index < 6; index += 1) {
      statuses.push((await request(app).post('/api/public/lead-form').send({ firstName: `Mijoz${index}`, phone: `+99890222000${index}` })).status);
    }
    expect(statuses.slice(0, 5)).toEqual([201, 201, 201, 201, 201]);
    expect(statuses[5]).toBe(429);
  });
});
