import { expect, login, test, uniqueLetters, uniquePhone } from '../fixtures';
import { API, apiLogin, withDb } from '../flows';

/** CRM 5.0, 6-bosqich (o'sish): kampaniyalar, maktablar, taklif kartochkalari, uy vazifasi piloti */

/**
 * Kichik shartnoma: bu spec yaratgan o'quvchilar boshqa speclarning "qarzdor" tanlovlariga (masalan schedule.spec —
 * qoldig'i 100 000 dan katta, to'lov qilmagan oxirgi qarzdor) tushmasin; muzlatilgan o'quvchining jadvali qayta tuzilmaydi.
 */
const TINY_CONTRACT = 10_000;

function dayFromNow(days: number): string {
  const date = new Date(Date.now() + days * 86_400_000);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

test('kampaniya: muzlatilgan o‘quvchi ro‘yxatga tushadi, «qaytadi» natijasi qaytish kunini yangilaydi', async ({ page, request }) => {
  const admin = await apiLogin(request, 'admin');
  const courses = (await (await request.get(`${API}/courses`, { params: { limit: 1 }, headers: admin })).json()).data as Array<{ id: string }>;
  const firstName = `Bahor${uniqueLetters()}`;
  const created = await request.post(`${API}/students`, {
    headers: admin,
    data: { firstName, lastName: 'Kampaniya', phone: uniquePhone(), courseId: courses[0]!.id, contractPrice: TINY_CONTRACT, startDate: dayFromNow(-30) },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const studentId = (await created.json()).data.id as string;
  const frozen = await request.patch(`${API}/students/${studentId}/status`, { headers: admin, data: { status: 'FROZEN', reasonCode: 'SEASON', returnDate: dayFromNow(60) } });
  expect(frozen.ok(), await frozen.text()).toBe(true);

  const name = `E2E ${firstName}`;
  let campaignId: string | null = null;
  try {
    await login(page, 'manager');
    await page.goto('/campaigns');
    await page.getByRole('button', { name: 'Yangi kampaniya' }).click();
    const dialog = page.getByRole('dialog', { name: 'Yangi kampaniya' });
    await dialog.getByLabel('Nomi').fill(name);
    await dialog.getByRole('checkbox', { name: 'Muzlatilgan o‘quvchilar' }).check();
    await dialog.getByRole('checkbox', { name: /Dilshod Rahimov/ }).check();
    await dialog.getByRole('button', { name: 'Kampaniyani ochish' }).click();

    await expect(page).toHaveURL(/\/campaigns\/[^/]+$/);
    campaignId = page.url().split('/').pop()!;
    await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();

    await page.getByLabel('Ism yoki telefon').fill(firstName);
    const row = page.getByRole('row').filter({ hasText: firstName });
    await expect(row).toContainText('Qo‘ng‘iroq qilinmagan');
    await row.getByRole('button', { name: 'Natija yozish' }).click();
    const result = page.getByRole('dialog', { name: new RegExp(`Natija: ${firstName}`) });
    await result.getByRole('radio', { name: 'Qaytadi' }).click();
    const returnDay = dayFromNow(14);
    await result.getByLabel('Qaytish kuni').fill(returnDay);
    await result.getByRole('button', { name: 'Saqlash' }).click();
    await expect(page.getByText('Natija yozildi')).toBeVisible();
    await expect(row.getByText('Qiziqdi', { exact: true })).toBeVisible();

    const saved = await withDb(async (db) => (await db.query<{ day: string }>(`SELECT to_char("expectedReturnAt", 'YYYY-MM-DD') AS day FROM students WHERE id = $1`, [studentId])).rows[0]!.day);
    expect(saved).toBe(returnDay);
  } finally {
    if (campaignId) await request.post(`${API}/campaigns/${campaignId}/close`, { headers: admin });
  }
});

test('maktablar: qo‘shish, hudud va hamkorlik; lid formasida tanlanadi', async ({ page, request }) => {
  const admin = await apiLogin(request, 'admin');
  const school = `E2E ${uniqueLetters()} maktabi`;
  try {
    await login(page, 'manager');
    await page.goto('/schools');
    await expect(page.getByRole('heading', { name: 'Maktablar', level: 1 })).toBeVisible();
    await page.getByRole('button', { name: 'Maktab qo‘shish' }).click();
    const dialog = page.getByRole('dialog', { name: 'Maktab qo‘shish' });
    await dialog.getByLabel('Nomi').fill(school);
    await dialog.getByLabel('Hudud').selectOption({ label: 'Uzoq' });
    await dialog.getByLabel('Hamkorlik').selectOption({ label: 'Bog‘lanildi' });
    await dialog.getByLabel('Keyingi qadam', { exact: true }).fill('Ota-onalar majlisida taqdimot');
    await dialog.getByRole('button', { name: 'Saqlash' }).click();
    await expect(page.getByText('Maktab qo‘shildi')).toBeVisible();
    const row = page.getByRole('row').filter({ hasText: school });
    await expect(row).toContainText('Uzoq');
    await expect(row).toContainText('Bog‘lanildi');
    await expect(row).toContainText('Ota-onalar majlisida taqdimot');

    await page.goto('/leads');
    await page.getByRole('button', { name: 'Lead qo‘shish' }).first().click();
    await expect(page.getByRole('dialog').getByLabel('Maktab').locator('option', { hasText: school })).toHaveCount(1);
  } finally {
    const list = (await (await request.get(`${API}/schools`, { headers: admin })).json()).data.items as Array<{ id: string; name: string }>;
    const created = list.find((item) => item.name === school);
    if (created) await request.put(`${API}/schools/${created.id}`, { headers: admin, data: { name: school, isActive: false } });
  }
});

test('taklif kartochkalari: guruh o‘quvchilari uchun QR, QR havolasidan ariza taklif bo‘lib yoziladi', async ({ page, request }) => {
  const admin = await apiLogin(request, 'admin');
  // O'z o'quvchimiz: API orqali qo'shilgan o'quvchiga taklif kodi avtomatik beriladi
  const groups = (await (await request.get(`${API}/groups`, { params: { limit: 100, status: 'ACTIVE' }, headers: admin })).json()).data as Array<{ id: string; name: string; course: { id: string } }>;
  let target: { group: { id: string; name: string }; code: string } | null = null;
  for (const group of groups) {
    const created = await request.post(`${API}/students`, {
      headers: admin,
      data: { firstName: `Taklif${uniqueLetters()}`, lastName: 'Kartochka', phone: uniquePhone(), courseId: group.course.id, groupId: group.id, contractPrice: TINY_CONTRACT, startDate: dayFromNow(-10) },
    });
    if (!created.ok()) continue;
    const code = (await created.json()).data.referralCode as string | null;
    if (code) {
      target = { group, code };
      break;
    }
  }
  expect(target, 'guruhga o‘quvchi qo‘shilmadi').not.toBeNull();

  await login(page, 'admin');
  await page.goto('/referrals');
  await page.getByRole('button', { name: 'Taklif kartochkalari' }).click();
  await expect(page).toHaveURL(/\/referrals\/cards$/);
  await page.getByLabel('Guruh').selectOption({ label: target!.group.name });
  const card = page.getByRole('article').filter({ hasText: target!.code });
  await expect(card).toBeVisible();
  await expect(card.getByRole('img', { name: 'QR kod' })).toBeVisible();
  await expect(card).toContainText('Do‘stingizni taklif qiling!');

  const friend = `Dost${uniqueLetters()}`;
  await page.goto(`/ariza?ref=${target!.code}`);
  await page.getByLabel('Ism').fill(friend);
  await page.getByLabel('Telefon raqam').fill(uniquePhone());
  await page.getByRole('button', { name: 'Yuborish' }).click();
  await expect(page.getByRole('heading', { name: 'Rahmat!' })).toBeVisible();

  const referral = await withDb(async (db) =>
    (
      await db.query<{ code: string; source: string }>(
        `SELECT s."referralCode" AS code, src.key AS source FROM referrals r JOIN leads l ON l.id = r."leadId" JOIN students s ON s.id = r."referrerStudentId" JOIN sources src ON src.id = l."sourceId" WHERE l."firstName" = $1`,
        [friend],
      )
    ).rows[0],
  );
  expect(referral?.code).toBe(target!.code);
});

test('uy vazifasi piloti: kurs tanlanadi, solishtirma jadval chiqadi, hamma kurslarga qaytariladi', async ({ page, request }) => {
  const admin = await apiLogin(request, 'admin');
  const courses = (await (await request.get(`${API}/courses`, { params: { limit: 1, status: 'ACTIVE', sortBy: 'name', sortOrder: 'asc' }, headers: admin })).json()).data as Array<{ id: string; name: string }>;
  try {
    await login(page, 'admin');
    await page.goto('/settings/modules');
    const card = page.getByRole('region', { name: 'Uy vazifasi va darslar (LMS) piloti' });
    await card.getByRole('button', { name: 'Pilotni boshlash' }).click();
    await card.getByRole('checkbox', { name: courses[0]!.name, exact: true }).check();
    await card.getByRole('button', { name: 'Pilotni boshlash' }).click();
    await expect(page.getByText('Pilot saqlandi')).toBeVisible();
    const table = card.getByRole('table', { name: 'Pilot va qolgan kurslar' });
    await expect(table.getByRole('row').filter({ hasText: 'Davomat' })).toBeVisible();
    await expect(table.getByRole('row').filter({ hasText: 'Vazifa topshirish' })).toBeVisible();

    await card.getByRole('button', { name: 'Hamma kurslarga yoqish' }).click();
    await expect(page.getByText('Pilot to‘xtatildi')).toBeVisible();
    await expect(card.getByRole('button', { name: 'Pilotni boshlash' })).toBeVisible();
  } finally {
    await request.put(`${API}/settings/modules/pilot`, { headers: admin, data: { courseIds: [] } });
  }
});
