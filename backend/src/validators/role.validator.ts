import { z } from 'zod';
import { optionalField } from './common.validator.js';

const roleNameSchema = z
  .string('Rol nomini kiriting')
  .trim()
  .min(2, 'Rol nomi kamida 2 belgidan iborat bo‘lishi kerak')
  .max(100, 'Rol nomi 100 belgidan oshmasligi kerak');

const descriptionSchema = optionalField(z.string().trim().max(255, 'Tavsif 255 belgidan oshmasligi kerak'));

const permissionKeysSchema = z
  .array(z.string().trim().min(1).max(100), 'Ruxsatlar ro‘yxati noto‘g‘ri')
  .max(200, 'Ruxsatlar juda ko‘p');

export const createRoleSchema = z.object({
  key: z
    .string('Rol kalitini kiriting')
    .trim()
    .toUpperCase()
    .regex(/^[A-Z][A-Z0-9_]{2,49}$/, 'Kalit lotin katta harflari, raqam va _ dan iborat bo‘lsin (masalan: SENIOR_MANAGER)'),
  name: roleNameSchema,
  description: descriptionSchema,
  permissionKeys: permissionKeysSchema.default([]),
});

export const updateRoleSchema = z.object({
  name: roleNameSchema,
  description: descriptionSchema,
});

export const setRolePermissionsSchema = z.object({
  permissionKeys: permissionKeysSchema,
});

/** Rol bosh sahifasi (CRM 5.0, 5-bosqich) — frontend shu kalitni sahifaga aylantiradi */
export const HOME_PAGES = ['dashboard', 'executive', 'cash', 'payments', 'leads', 'teaching', 'myWork', 'reception'] as const;

export const roleLayoutSchema = z.object({
  homePage: z.enum(HOME_PAGES, 'Bosh sahifa noto‘g‘ri').nullable(),
  hiddenNav: z
    .array(z.string().trim().regex(/^\/[a-z0-9/-]*$/, 'Menyu bandi noto‘g‘ri').max(100), 'Menyu ro‘yxati noto‘g‘ri')
    .max(100, 'Menyu bandlari juda ko‘p')
    .transform((items) => [...new Set(items)].sort()),
});

export type RoleLayoutInput = z.infer<typeof roleLayoutSchema>;
export type CreateRoleInput = z.infer<typeof createRoleSchema>;
export type UpdateRoleInput = z.infer<typeof updateRoleSchema>;
export type SetRolePermissionsInput = z.infer<typeof setRolePermissionsSchema>;
