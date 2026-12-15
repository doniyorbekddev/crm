import { expect, login, logout, test, uniqueLetters, uniquePhone } from '../fixtures';
import { API, apiLogin } from '../flows';

/** CRM 5.0, 5-bosqich: modullar, rol bosh sahifasi va menyusi, signal egasi, "bu telefon bor" */

test('modullar: o‘chirilgan modul menyudan yashiriladi va sahifasi ochilmaydi', async ({ page, request }) => {
  const admin = await apiLogin(request, 'admin');
  try {
    await login(page, 'admin');
    await page.goto('/settings/modules');
    await expect(page.getByRole('heading', { name: 'Modullar', level: 1 })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Umumiy kalendar', exact: true })).toHaveCount(1);

    const item = page.getByRole('list', { name: 'Modullar' }).getByRole('listitem').filter({ hasText: 'Umumiy kalendar' });
    await expect(item).toContainText('Yig‘ma ko‘rinish');
    await item.getByRole('checkbox').uncheck();
    await page.getByRole('button', { name: 'Saqlash' }).click();
    await expect(page.getByText('Modullar saqlandi')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Umumiy kalendar', exact: true })).toHaveCount(0);

    await page.goto('/team-calendar');
    await expect(page.getByText('Bu modul o‘chirilgan')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Modullarni sozlash →' })).toBeVisible();
  } finally {
    await request.put(`${API}/settings/modules`, { headers: admin, data: { disabled: [] } });
  }
});

test('rol bosh sahifasi va menyusi: o‘qituvchi avval bugungi darslarga, sozlangach tanlangan sahifa va qisqa menyu', async ({ page, request }) => {
  const admin = await apiLogin(request, 'admin');
  const roles = (await (await request.get(`${API}/roles`, { headers: admin })).json()).data as Array<{ id: string; key: string }>;
  const teacherRole = roles.find((role) => role.key === 'TEACHER')!;
  try {
    // Sozlanmagan: o'qituvchi — O'qituvchi markazi (bugungi darslar)
    await login(page, 'teacher');
    await expect(page).toHaveURL(/\/teaching$/);
    await logout(page, 'teacher');

    await login(page, 'admin');
    await page.goto('/roles');
    await page.getByRole('button', { name: 'O‘qituvchi roli — amallar' }).click();
    await page.getByRole('menuitem', { name: 'Bosh sahifa va menyu' }).click();
    const dialog = page.getByRole('dialog', { name: 'O‘qituvchi: bosh sahifa va menyu' });
    await dialog.getByLabel('Bosh sahifa').selectOption({ label: 'Ishlarim' });
    await dialog.getByRole('button', { name: 'Tavsiya etilgan menyu' }).click();
    await expect(dialog.getByText(/Menyuda 6 ta band/)).toBeVisible();
    await dialog.getByRole('button', { name: 'Saqlash' }).click();
    await expect(dialog).toBeHidden();
    await logout(page, 'admin');

    await login(page, 'teacher');
    await expect(page).toHaveURL(/\/my-work$/);
    await expect(page.getByRole('link', { name: 'O‘qituvchi markazi', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Guruhlar', exact: true })).toBeVisible();
    // Tavsiya menyusida yo'q — yashirilgan (sahifaning o'zi ochilaveradi)
    await expect(page.getByRole('link', { name: 'Vazifalar', exact: true })).toHaveCount(0);
  } finally {
    await request.put(`${API}/roles/${teacherRole.id}/layout`, { headers: admin, data: { homePage: null, hiddenNav: [] } });
  }
});

test('"bu telefon bor": yangi o‘quvchi formasida shu raqamli o‘quvchi ko‘rsatiladi', async ({ page, request }) => {
  const admin = await apiLogin(request, 'admin');
  const courses = (await (await request.get(`${API}/courses`, { params: { limit: 1 }, headers: admin })).json()).data as Array<{ id: string }>;
  const phone = uniquePhone();
  const firstName = `Telefon${uniqueLetters()}`;
  const created = await request.post(`${API}/students`, {
    headers: admin,
    data: { firstName, lastName: 'Egasi', phone, courseId: courses[0]!.id, contractPrice: 400_000, startDate: new Date().toISOString().slice(0, 10) },
  });
  expect(created.ok(), await created.text()).toBe(true);

  await login(page, 'admin');
  await page.goto('/students');
  await page.getByRole('button', { name: 'O‘quvchi qo‘shish' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('O‘quvchining telefon raqami').fill(phone);
  const notice = dialog.getByRole('status').filter({ hasText: 'Bu telefon raqami bilan o‘quvchi bor' });
  await expect(notice).toBeVisible();
  await expect(notice).toContainText(`${firstName} Egasi`);
});

test('signal egasi: sozlamada tur bo‘yicha egasi tanlanadi', async ({ page, request }) => {
  const owner = await apiLogin(request, 'owner');
  try {
    await login(page, 'owner');
    await page.goto('/alerts');
    await page.getByRole('button', { name: 'Sozlamalar' }).click();
    const dialog = page.getByRole('dialog', { name: 'Ogohlantirish sozlamalari' });
    const select = dialog.getByLabel('Katta qarz — egasi');
    await expect(select.locator('option')).not.toHaveCount(1);
    await select.selectOption({ index: 1 });
    await dialog.getByRole('button', { name: 'Saqlash' }).click();
    await expect(dialog).toBeHidden();
    const settings = (await (await request.get(`${API}/alerts/settings`, { headers: owner })).json()).data as { owners: Record<string, string> };
    expect(settings.owners.HIGH_DEBT).toBeTruthy();
  } finally {
    await request.put(`${API}/alerts/settings`, { headers: owner, data: { owners: { HIGH_DEBT: null } } });
  }
});
