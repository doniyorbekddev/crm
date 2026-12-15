import type { AuthUser } from '@/types/auth';
import { PERMISSIONS } from '@/utils/permissionKeys';
import { hasPermission } from '@/utils/permissions';

/**
 * Ish joyi soddaligi (CRM 5.0, 5-bosqich): o'chirilgan modullar, rol menyusi va rol bosh sahifasi.
 * Bu faqat ko'rinish — ruxsatlar o'zgarmaydi, himoya backendda.
 */

/** Modul → uning sahifalari (backend `config/modules.ts` bilan bir xil kalitlar) */
export const MODULE_PATHS: Readonly<Record<string, readonly string[]>> = {
  homework: ['/homework'],
  exams: ['/exams', '/questions'],
  gamification: ['/gamification'],
  targets: ['/targets'],
  referrals: ['/referrals'],
  // Moliya → Budjet bo'limi (alohida sahifa emas)
  budget: [],
  inventory: ['/inventory'],
  feedback: ['/feedback'],
  complaints: ['/complaints'],
  knowledge: ['/knowledge'],
  teamCalendar: ['/team-calendar'],
  assets: ['/assets'],
  hiring: ['/hr-process'],
  performance: ['/performance', '/my-growth'],
  broadcasts: ['/broadcasts'],
  assistant: ['/assistant'],
};

/** Rol menyusidan hech qachon yashirilmaydigan bandlar — aks holda menyuni qaytarib bo'lmay qoladi */
export const ALWAYS_VISIBLE_NAV: readonly string[] = ['/roles', '/settings/modules'];

const matches = (pathname: string, path: string) => pathname === path || pathname.startsWith(`${path}/`);

/** Sahifa o'chirilgan modulga tegishli bo'lsa — modul kaliti */
export function disabledModuleFor(pathname: string, disabled: readonly string[] | undefined): string | null {
  for (const key of disabled ?? []) {
    if ((MODULE_PATHS[key] ?? []).some((path) => matches(pathname, path))) return key;
  }
  return null;
}

export function isModuleEnabled(user: AuthUser | null, key: string): boolean {
  return !(user?.disabledModules ?? []).includes(key);
}

/** Menyu bandi ko'rinadimi: modul yoqilgan va rol menyusida yashirilmagan */
export function isNavVisible(user: AuthUser | null, path: string): boolean {
  if (disabledModuleFor(path, user?.disabledModules)) return false;
  if (ALWAYS_VISIBLE_NAV.includes(path)) return true;
  return !(user?.role.hiddenNav ?? []).includes(path);
}

export interface HomePage {
  label: string;
  path: string;
  permission?: string;
}

/** Rol bosh sahifasi variantlari (backend `HOME_PAGES` bilan bir xil kalitlar) */
export const HOME_PAGES: Readonly<Record<string, HomePage>> = {
  dashboard: { label: 'Dashboard', path: '/dashboard', permission: PERMISSIONS.DASHBOARD_VIEW },
  executive: { label: 'Direktor paneli', path: '/executive', permission: PERMISSIONS.ANALYTICS_VIEW },
  cash: { label: 'Kassa ishi (bugungi qarzdorlar)', path: '/debts', permission: PERMISSIONS.DEBT_VIEW },
  payments: { label: 'To‘lovlar', path: '/payments', permission: PERMISSIONS.PAYMENT_VIEW },
  leads: { label: 'Leadlar va bugungi reja', path: '/leads', permission: PERMISSIONS.LEAD_VIEW },
  teaching: { label: 'O‘qituvchi markazi (bugungi darslar)', path: '/teaching', permission: PERMISSIONS.ATTENDANCE_MARK },
  myWork: { label: 'Ishlarim', path: '/my-work' },
  reception: { label: 'Qabulxona QR ekrani', path: '/reception-qr', permission: PERMISSIONS.STAFF_ATTENDANCE_DISPLAY },
};

/** Rolda bosh sahifa tanlanmagan bo'lsa: admin — kassa, sotuvchi — lidlar, o'qituvchi — bugungi darslar */
export const DEFAULT_HOME_BY_ROLE: Readonly<Record<string, string>> = {
  ADMIN: 'cash',
  ACCOUNTANT: 'cash',
  SALES_MANAGER: 'leads',
  CALL_CENTER: 'leads',
  TEACHER: 'teaching',
  RECEPTION: 'reception',
};

/** Kirgandan keyingi sahifa: rol tanlovi → rol kaliti bo'yicha → dashboard → QR ekran → Ishlarim (ruxsati borini) */
export function resolveHomePath(user: AuthUser | null): string {
  const candidates = [user?.role.homePage, user ? DEFAULT_HOME_BY_ROLE[user.role.key] : undefined, 'dashboard', 'reception', 'myWork'];
  for (const key of candidates) {
    const page = key ? HOME_PAGES[key] : undefined;
    if (page && (!page.permission || hasPermission(user, page.permission))) return page.path;
  }
  return '/my-work';
}

/** Tavsiya etilgan qisqa menyu (6–8 band) — rol menyusi oynasida bir bosishda */
export const RECOMMENDED_NAV: Readonly<Record<string, readonly string[]>> = {
  TEACHER: ['/my-work', '/teaching', '/groups', '/attendance', '/retention', '/my-attendance'],
  SALES_MANAGER: ['/my-work', '/leads', '/follow-ups', '/campaigns', '/students', '/my-earnings', '/my-attendance'],
  CALL_CENTER: ['/my-work', '/leads', '/follow-ups', '/campaigns', '/students', '/my-earnings', '/my-attendance'],
  ADMIN: ['/dashboard', '/debts', '/payments', '/students', '/groups', '/leads', '/retention', '/alerts'],
  ACCOUNTANT: ['/payments', '/debts', '/payment-summary', '/finance', '/expenses', '/salaries', '/reports', '/my-attendance'],
};
