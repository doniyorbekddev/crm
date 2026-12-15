import type { APIRequestContext } from '@playwright/test';
import { expect, login, test, uniqueLetters, uniquePhone } from '../fixtures';
import { API, apiLogin } from '../flows';
import type { Headers } from '../flows';

/** CRM 5.0, 4-bosqich: xona narxi va guruh rentabelligi, kichik guruhlar, xarajat to'liqligi, 3 oylik prognoz */

const today = () => new Date().toISOString().slice(0, 10);

async function createCourse(request: APIRequestContext, headers: Headers, name: string, minGroupSize?: number) {
  const response = await request.post(`${API}/courses`, {
    headers,
    data: { name, durationMonths: 6, price: 500_000, category: 'OTHER', categoryLabel: 'Sinov', ...(minGroupSize ? { minGroupSize } : {}) },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).data as { id: string; minGroupSize: number };
}

async function createGroup(request: APIRequestContext, headers: Headers, data: { name: string; courseId: string; roomId?: string; startTime: string; endTime: string }) {
  const response = await request.post(`${API}/groups`, {
    headers,
    data: {
      ...data,
      capacity: 15,
      scheduleDays: ['MONDAY', 'WEDNESDAY', 'FRIDAY'],
      startDate: today(),
      status: 'ACTIVE',
      allowConflict: true,
    },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).data as { id: string; name: string };
}

async function addStudents(request: APIRequestContext, headers: Headers, courseId: string, groupId: string, count: number) {
  for (let index = 0; index < count; index += 1) {
    const response = await request.post(`${API}/students`, {
      headers,
      data: { firstName: `Iqtisod${uniqueLetters()}`, lastName: 'Sinov', phone: uniquePhone(), courseId, groupId, contractPrice: 500_000, startDate: today() },
    });
    expect(response.ok(), await response.text()).toBe(true);
  }
}

test('xona oylik narxi: formada kiritiladi, kartada ko‘rinadi va guruh rentabelligidan ayriladi', async ({ page, request }) => {
  const admin = await apiLogin(request, 'admin');
  const suffix = uniqueLetters();
  const roomName = `Xona ${suffix}`;

  await login(page, 'admin');
  await page.goto('/rooms');
  await page.getByRole('button', { name: 'Xona qo‘shish' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Xona qo‘shish' });
  await dialog.getByLabel('Kalit').fill(`R${suffix}`);
  await dialog.getByLabel('Nomi').fill(roomName);
  await dialog.getByLabel('Oylik xarajati').fill('3000000');
  await expect(dialog.getByLabel('Oylik xarajati')).toHaveValue(/^3\s000\s000$/);
  await dialog.getByRole('button', { name: 'Saqlash' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(new RegExp(`R${suffix} · 15 o‘rin · 3\\s000\\s000 so‘m/oy`))).toBeVisible();

  const rooms = (await (await request.get(`${API}/rooms`, { headers: admin })).json()).data as Array<{ id: string; name: string; monthlyCost: number }>;
  const room = rooms.find((item) => item.name === roomName)!;
  expect(room.monthlyCost).toBe(3_000_000);
  const course = await createCourse(request, admin, `Rentabellik ${suffix}`);
  const group = await createGroup(request, admin, { name: `RT-${suffix}`, courseId: course.id, roomId: room.id, startTime: '07:00', endTime: '08:00' });

  // Guruh xonadagi yagona guruh — xona narxi to'liq unga tushadi
  const profitability = await request.get(`${API}/analytics/profitability`, { params: { dimension: 'group' }, headers: admin });
  const row = ((await profitability.json()).data.rows as Array<{ id: string; roomCost: number; contribution: number }>).find((item) => item.id === group.id);
  expect(row?.roomCost ?? 0).toBeGreaterThan(0);
  expect(row?.contribution ?? 0).toBeLessThan(0);

  await page.goto('/analytics');
  await page.getByRole('tab', { name: 'Guruhlar' }).click();
  const table = page.getByRole('table', { name: 'Rentabellik' });
  await expect(table.getByRole('columnheader', { name: 'Xona' })).toBeVisible();
  await expect(table.getByRole('columnheader', { name: 'Zararsizlik' })).toBeVisible();
  const tableRow = table.getByRole('row').filter({ hasText: `RT-${suffix}` });
  await expect(tableRow.getByRole('cell').nth(3)).toHaveText(/so‘m/);
});

test('kichik guruhlar: minimal hajmdan kam guruh va unga mos kattaroq guruh tavsiya qilinadi', async ({ page, request }) => {
  const admin = await apiLogin(request, 'admin');
  const suffix = uniqueLetters();
  const course = await createCourse(request, admin, `Birlashtirish ${suffix}`, 5);
  expect(course.minGroupSize).toBe(5);
  const small = await createGroup(request, admin, { name: `KG-kichik-${suffix}`, courseId: course.id, startTime: '09:00', endTime: '10:30' });
  const big = await createGroup(request, admin, { name: `KG-katta-${suffix}`, courseId: course.id, startTime: '10:00', endTime: '11:30' });
  await addStudents(request, admin, course.id, small.id, 1);
  await addStudents(request, admin, course.id, big.id, 3);

  await login(page, 'admin');
  await page.goto('/groups');
  await page.getByRole('button', { name: /^Kichik guruhlar \(\d+\)$/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Kichik guruhlar' });
  const item = dialog.getByRole('listitem').filter({ has: page.getByRole('link', { name: small.name, exact: true }) }).first();
  await expect(item).toContainText('1 / 5 — 4 ta yetmaydi');
  const suggestion = item.getByRole('list', { name: `${small.name} — qo‘shilishi mumkin bo‘lgan guruhlar` }).getByRole('listitem').first();
  await expect(suggestion).toContainText(big.name);
  await expect(suggestion).toContainText('Birlashsa: 4 faol');
  await expect(suggestion).toContainText('Kunlari bir xil');
  await expect(suggestion).toContainText('vaqt farqi 1 soat');
});

test('foyda va zarar: xarajatlar to‘liqligi va keyingi 3 oy pul oqimi prognozi', async ({ page }) => {
  await login(page, 'admin');
  await page.goto('/finance');
  await page.getByRole('tab', { name: 'Foyda va zarar' }).click();

  await expect(page.getByText(/^Xarajatlar to‘liqligi — /)).toBeVisible();
  const items = page.getByRole('list', { name: 'Doimiy xarajat moddalari' });
  await expect(items.getByRole('listitem').filter({ hasText: 'Ijara' })).toBeVisible();
  await expect(items.getByRole('listitem').filter({ hasText: 'Maosh to‘lovi' })).toBeVisible();

  await expect(page.getByText('Keyingi 3 oy pul oqimi prognozi')).toBeVisible();
  const forecast = page.getByRole('table', { name: 'Pul oqimi prognozi' });
  // Modda + 3 oy
  await expect(forecast.getByRole('columnheader')).toHaveCount(4);
  await expect(forecast.getByRole('row').filter({ hasText: 'Kutilayotgan tushum' })).toBeVisible();
  await expect(forecast.getByRole('row').filter({ hasText: 'Sof pul oqimi' })).toBeVisible();
});
