import type { APIRequestContext } from '@playwright/test';
import { expect, login, test, uniqueLetters, uniquePhone } from '../fixtures';
import { API, apiLogin, withDb } from '../flows';
import type { Headers } from '../flows';

/** CRM 5.0, 3-bosqich: o'quvchini saqlash — muzlatish sababi va qaytish kuni, xavfdagilar ro'yxati, ota-ona Telegrami */

async function createStudent(request: APIRequestContext, headers: Headers, firstName: string) {
  const courses = (await (await request.get(`${API}/courses`, { params: { limit: 1 }, headers })).json()).data as Array<{ id: string }>;
  expect(courses.length, 'seed bazasida kamida bitta kurs bo‘lishi kerak').toBeGreaterThan(0);
  const created = await request.post(`${API}/students`, {
    headers,
    data: {
      firstName,
      lastName: 'Saqlovchi',
      phone: uniquePhone(),
      parentPhone: uniquePhone(),
      courseId: courses[0]!.id,
      contractPrice: 400_000,
      // O‘quv markaz (Toshkent) kuni: UTC sanasi 00:00–05:00 oralig'ida bir kun orqada qoladi
      startDate: new Date(Date.now() + 5 * 3_600_000).toISOString().slice(0, 10),
    },
  });
  expect(created.ok(), await created.text()).toBe(true);
  return (await created.json()).data as { id: string; code: string; firstName: string; lastName: string };
}

test('muzlatish: sabab ro‘yxatdan va qaytish kuni majburiy; profil va «Xavfdagi o‘quvchilar»da ko‘rinadi', async ({ page, request }) => {
  const admin = await apiLogin(request, 'admin');
  const student = await createStudent(request, admin, `Muzlat${uniqueLetters()}`);
  const name = `${student.firstName} ${student.lastName}`;

  await login(page, 'admin');
  await page.goto(`/students/${student.id}`);
  await page.getByRole('button', { name: 'Yana' }).click();
  await page.getByRole('menuitem', { name: 'Holatni o‘zgartirish' }).click();
  const dialog = page.getByRole('dialog', { name: 'Holatni o‘zgartirish' });
  await dialog.getByLabel('Yangi holat').selectOption({ label: 'Muzlatilgan' });
  // Sabab tanlanmaguncha va qaytish kuni bo'lmaguncha saqlab bo'lmaydi
  await expect(dialog.getByRole('button', { name: 'Saqlash' })).toBeDisabled();
  await dialog.getByRole('radio', { name: 'Qish / ob-havo' }).click();
  // Qish — qaytish kuni avtomatik bahorga (15-fevral) qo'yiladi
  await expect(dialog.getByLabel(/Qaytish kuni/)).toHaveValue(/^20\d\d-02-15$/);
  await dialog.getByLabel('Izoh').fill('Bahorda qaytadi');
  await dialog.getByRole('button', { name: 'Saqlash' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('sabab: Qish / ob-havo')).toBeVisible();
  await expect(page.getByText(/qaytish: 15\.02\.20\d\d/)).toBeVisible();

  await page.goto('/retention');
  await expect(page.getByRole('heading', { name: 'Xavfdagi o‘quvchilar', level: 1 })).toBeVisible();
  await page.getByRole('tab', { name: 'Muzlatilgan va ketganlar' }).click();
  const row = page.getByRole('row').filter({ hasText: name });
  await expect(row).toContainText('Qish / ob-havo');
  await expect(row).toContainText(/15\.02\.20\d\d/);
});

test('xavfdagi o‘quvchi: «Chora yozish» — chora ro‘yxatda ko‘rinadi va «bu hafta» deb belgilanadi', async ({ page, request }) => {
  const admin = await apiLogin(request, 'admin');
  const student = await createStudent(request, admin, `Xavf${uniqueLetters()}`);
  const name = `${student.firstName} ${student.lastName}`;
  // Darajani fon hisobi beradi (30 daqiqada bir) — test uchun to'g'ridan-to'g'ri yoziladi
  const signals = [
    { key: 'absences', label: 'Ketma-ket kelmaslik', active: true, hasData: true, value: '3 dars', hint: '' },
    { key: 'payment', label: 'To‘lov kechikishi', active: true, hasData: true, value: '12 kun', hint: '' },
    { key: 'grades', label: 'Baho tushdi', active: false, hasData: false, value: '—', hint: '' },
  ];
  await withDb((db) =>
    db.query(`UPDATE students SET "riskLevel" = 'CRITICAL', "riskSignals" = $2::jsonb, "healthScore" = 20 WHERE id = $1`, [student.id, JSON.stringify(signals)]),
  );

  await login(page, 'admin');
  await page.goto('/retention');
  const row = page.getByRole('row').filter({ hasText: name });
  await expect(row).toContainText('Kritik');
  await expect(row).toContainText('Ketma-ket kelmaslik: 3 dars');
  await expect(row).toContainText('chora yozilmagan');

  await row.getByRole('button', { name: 'Chora yozish' }).click();
  const dialog = page.getByRole('dialog', { name: 'Chora yozish' });
  await expect(dialog.getByRole('button', { name: 'Saqlash' })).toBeDisabled();
  await dialog.getByRole('radio', { name: 'Ota-onaga qo‘ng‘iroq qilindi' }).click();
  await dialog.getByLabel('Izoh').fill('Otasi bilan gaplashdik, dushanbadan keladi');
  await dialog.getByRole('button', { name: 'Saqlash' }).click();
  await expect(dialog).toBeHidden();
  await expect(row).toContainText('Ota-onaga qo‘ng‘iroq qilindi');
  await expect(row).not.toContainText('chora yozilmagan');

  // "Faqat chora yozilmaganlar" filtrida endi ko'rinmaydi
  await page.getByLabel('Faqat bu hafta chora yozilmaganlar').check();
  await expect(row).toHaveCount(0);
});

test('ota-onani Telegramga ulash: ota-ona yozuvi o‘quvchi kartasidagi telefondan yaratiladi', async ({ page, request }) => {
  const admin = await apiLogin(request, 'admin');
  const student = await createStudent(request, admin, `Ota${uniqueLetters()}`);

  await login(page, 'admin');
  await page.goto(`/students/${student.id}`);
  await page.getByRole('button', { name: 'Yana' }).click();
  await page.getByRole('menuitem', { name: 'Ota-onani Telegramga ulash' }).click();
  const dialog = page.getByRole('dialog', { name: 'Ota-onani Telegramga ulash' });
  await expect(dialog).toContainText('ota-ona yozuvi shu raqamdan yaratiladi');
  await dialog.getByRole('button', { name: 'QR kodni ko‘rsatish' }).click();
  await expect(page.getByText(`Ota-ona yozuvi yaratildi: ${student.firstName} ${student.lastName}ning ota-onasi`)).toBeVisible();

  const status = (await (await request.get(`${API}/students/${student.id}/parent-telegram`, { headers: admin })).json()).data as {
    parents: Array<{ name: string; linked: boolean }>;
  };
  expect(status.parents).toEqual([{ id: expect.any(String), name: `${student.firstName} ${student.lastName}ning ota-onasi`, phone: expect.any(String), linked: false }]);
});
