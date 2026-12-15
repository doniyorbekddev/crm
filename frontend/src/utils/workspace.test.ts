import { describe, expect, it } from 'vitest';
import type { AuthUser } from '@/types/auth';
import { PERMISSIONS } from '@/utils/permissionKeys';
import { disabledModuleFor, isModuleEnabled, isNavVisible, resolveHomePath } from './workspace';

function user(roleKey: string, permissions: string[], extra: { homePage?: string | null; hiddenNav?: string[]; disabledModules?: string[] } = {}): AuthUser {
  return {
    id: 'u1',
    email: 'u@test.uz',
    firstName: 'Test',
    lastName: 'Xodim',
    phone: null,
    status: 'ACTIVE',
    lastLoginAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    role: { id: 'r1', key: roleKey, name: roleKey, homePage: extra.homePage ?? null, hiddenNav: extra.hiddenNav ?? [] },
    permissions,
    disabledModules: extra.disabledModules ?? [],
    mustChangePassword: false,
  };
}

describe('rol bosh sahifasi (CRM 5.0, 5-bosqich)', () => {
  it('admin — kassa, sotuvchi — lidlar, o‘qituvchi — bugungi darslar, qolganlar — dashboard', () => {
    expect(resolveHomePath(user('ADMIN', [PERMISSIONS.DASHBOARD_VIEW, PERMISSIONS.DEBT_VIEW]))).toBe('/debts');
    expect(resolveHomePath(user('SALES_MANAGER', [PERMISSIONS.DASHBOARD_VIEW, PERMISSIONS.LEAD_VIEW]))).toBe('/leads');
    expect(resolveHomePath(user('TEACHER', [PERMISSIONS.DASHBOARD_VIEW, PERMISSIONS.ATTENDANCE_MARK]))).toBe('/teaching');
    expect(resolveHomePath(user('OWNER', [PERMISSIONS.DASHBOARD_VIEW, PERMISSIONS.DEBT_VIEW]))).toBe('/dashboard');
  });

  it('rolda tanlangan sahifa ustun; ruxsati bo‘lmasa keyingisi; qabulxona va ruxsatsiz hisob', () => {
    expect(resolveHomePath(user('ADMIN', [PERMISSIONS.DASHBOARD_VIEW, PERMISSIONS.ANALYTICS_VIEW], { homePage: 'executive' }))).toBe('/executive');
    // Tanlangan sahifaga ruxsat yo'q va kassa ham yo'q — dashboard
    expect(resolveHomePath(user('ADMIN', [PERMISSIONS.DASHBOARD_VIEW], { homePage: 'executive' }))).toBe('/dashboard');
    expect(resolveHomePath(user('RECEPTION', [PERMISSIONS.STAFF_ATTENDANCE_DISPLAY]))).toBe('/reception-qr');
    expect(resolveHomePath(user('IT_LEADS', []))).toBe('/my-work');
    expect(resolveHomePath(null)).toBe('/my-work');
  });
});

describe('menyu: o‘chirilgan modul va rol menyusi', () => {
  it('o‘chirilgan modul sahifalari va ichki yo‘llari yashiriladi', () => {
    expect(disabledModuleFor('/exams', ['exams'])).toBe('exams');
    expect(disabledModuleFor('/questions/12', ['exams'])).toBe('exams');
    expect(disabledModuleFor('/examsx', ['exams'])).toBeNull();
    expect(disabledModuleFor('/students', ['exams', 'homework'])).toBeNull();
    expect(disabledModuleFor('/homework', undefined)).toBeNull();
    expect(isModuleEnabled(user('OWNER', [], { disabledModules: ['budget'] }), 'budget')).toBe(false);
    expect(isModuleEnabled(user('OWNER', []), 'budget')).toBe(true);
  });

  it('rol menyusida yashirilgan band ko‘rinmaydi; Rollar va Modullar doim ko‘rinadi', () => {
    const teacher = user('TEACHER', [], { hiddenNav: ['/tasks', '/roles', '/settings/modules'], disabledModules: ['complaints'] });
    expect(isNavVisible(teacher, '/tasks')).toBe(false);
    expect(isNavVisible(teacher, '/complaints')).toBe(false);
    expect(isNavVisible(teacher, '/groups')).toBe(true);
    expect(isNavVisible(teacher, '/roles')).toBe(true);
    expect(isNavVisible(teacher, '/settings/modules')).toBe(true);
  });
});
