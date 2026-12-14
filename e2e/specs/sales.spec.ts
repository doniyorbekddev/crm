import { API_PORT } from '../env';
import { USERS, expect, login, test, uniqueLetters, uniquePhone } from '../fixtures';

const API = `http://localhost:${API_PORT}/api`;

/** Brauzerning mahalliy vaqti bilan `datetime-local` qiymati: bugundan `days` kun keyin, soat 15:00 */
function localDateTime(days: number): string {
  const value = new Date(Date.now() + days * 86_400_000);
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}T15:00`;
}

test('Instagram havolasidan ariza → lid; "Natija": sinovga yozildi, keyin rad etdi (qish) — bahorgi qayta aloqa', async ({ page, request }) => {
  const firstName = `Lola${uniqueLetters()}`;
  const phone = uniquePhone();

  // 1) Ochiq forma — tizimga kirmagan ota-ona
  await page.goto('/ariza?s=instagram');
  await expect(page.getByRole('heading', { name: 'Kursga yozilish' })).toBeVisible();
  await page.getByLabel('Ism').fill(firstName);
  await page.getByLabel('Telefon raqam').fill(phone);
  await page.getByRole('button', { name: 'Yuborish' }).click();
  await expect(page.getByRole('status')).toContainText('Arizangiz qabul qilindi');

  // Lid Instagram manbasi bilan tushdi
  const auth = await request.post(`${API}/auth/login`, { data: { email: USERS.admin.email, password: USERS.admin.password } });
  expect(auth.ok()).toBe(true);
  const headers = { Authorization: `Bearer ${(await auth.json()).data.accessToken as string}` };
  const found = (await (await request.get(`${API}/leads`, { params: { search: firstName, limit: 5 }, headers })).json()).data as Array<{
    id: string;
    source: { key: string };
    status: string;
  }>;
  expect(found).toHaveLength(1);
  expect(found[0]).toMatchObject({ status: 'NEW', source: { key: 'INSTAGRAM' } });

  // 2) Sotuvchi: "Natija" → sinov darsiga yozildi (vaqt bilan)
  await login(page, 'admin');
  await page.goto(`/leads/${found[0]!.id}`);
  await page.getByRole('button', { name: 'Natija', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Natija' });
  await dialog.getByRole('radio', { name: 'Sinov darsiga yozildi' }).click();
  await expect(dialog.getByRole('button', { name: 'Saqlash' })).toBeDisabled();
  await dialog.getByLabel(/Sinov darsi vaqti/).fill(localDateTime(2));
  await dialog.getByLabel('Izoh').fill('Python, shanba');
  await dialog.getByRole('button', { name: 'Saqlash' }).click();
  await expect(dialog).toBeHidden();
  const status = page.getByRole('combobox', { name: 'Statusni o‘zgartirish' });
  await expect(status.locator('option:checked')).toHaveText('Sinov darsiga yozildi');

  // 3) Sinov bosqichida "keldi/kelmadi" birinchi; rad etdi — sabab ro'yxatdan, qish → 15-fevral
  await page.getByRole('button', { name: 'Natija', exact: true }).click();
  await expect(dialog.getByRole('radio').first()).toHaveText('Sinovga keldi');
  await dialog.getByRole('radio', { name: 'Rad etdi' }).click();
  await dialog.getByRole('radio', { name: 'Qish / keyinroq' }).click();
  await expect(dialog.getByText('15-fevralda lid qayta «Qayta qo‘ng‘iroq»ga tushadi.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Saqlash' }).click();
  await expect(dialog).toBeHidden();
  await expect(status.locator('option:checked')).toHaveText('Yo‘qotildi');
  await expect(page.getByText('Qish / keyinroq', { exact: true })).toBeVisible();
  await expect(page.getByText(/^15\.02\.20\d\d$/)).toBeVisible();
});
