import { prisma } from '../config/database.js';
import { MODULES, MODULES_SETTING_KEY, MODULE_KEYS } from '../config/modules.js';
import type { ModuleKey } from '../config/modules.js';
import type { AuthUser } from '../types/auth.js';
import type { ClientInfo } from '../utils/requestContext.js';
import { auditService } from './audit.service.js';

export interface ModuleSettingDto {
  key: ModuleKey;
  label: string;
  description: string;
  enabled: boolean;
  /** Modulda saqlangan yozuvlar soni; hisoblab bo'lmaydigan (yig'ma ko'rinish) modulda null */
  usage: number | null;
}

/** Har modul ishlatilyaptimi — asosiy jadvallaridagi yozuvlar soni */
const USAGE: Record<ModuleKey, (() => Promise<number>) | null> = {
  homework: () => prisma.homework.count(),
  exams: async () => (await prisma.exam.count()) + (await prisma.question.count()),
  gamification: () => prisma.gamificationProfile.count(),
  targets: () => prisma.salesTarget.count(),
  referrals: () => prisma.referral.count(),
  budget: () => prisma.budget.count(),
  inventory: () => prisma.product.count(),
  feedback: () => prisma.feedback.count(),
  complaints: () => prisma.complaint.count(),
  knowledge: () => prisma.knowledgeArticle.count(),
  teamCalendar: null,
  assets: () => prisma.asset.count(),
  hiring: async () => (await prisma.candidate.count()) + (await prisma.hrChecklist.count()),
  performance: () => prisma.performanceReview.count(),
  broadcasts: () => prisma.telegramBroadcast.count(),
  assistant: async () => (await prisma.aiQuery.count()) + (await prisma.aiAnalysis.count()),
};

const KNOWN = new Set<string>(MODULE_KEYS);

/** O'chirilgan modullar (har kirishda /auth/me bilan keladi) */
export async function getDisabledModules(): Promise<ModuleKey[]> {
  const row = await prisma.setting.findUnique({ where: { key: MODULES_SETTING_KEY }, select: { value: true } });
  const value = row?.value;
  return Array.isArray(value) ? (value.filter((item): item is ModuleKey => typeof item === 'string' && KNOWN.has(item))) : [];
}

export const moduleSettingsService = {
  async list(): Promise<ModuleSettingDto[]> {
    const disabled = new Set<string>(await getDisabledModules());
    const rows: ModuleSettingDto[] = [];
    for (const module of MODULES) {
      const count = USAGE[module.key];
      rows.push({ key: module.key, label: module.label, description: module.description, enabled: !disabled.has(module.key), usage: count ? await count() : null });
    }
    return rows;
  },

  async save(actor: AuthUser, disabled: ModuleKey[], client: ClientInfo): Promise<ModuleSettingDto[]> {
    const before = await getDisabledModules();
    const next = MODULE_KEYS.filter((key) => disabled.includes(key));
    await prisma.$transaction(async (tx) => {
      await tx.setting.upsert({
        where: { key: MODULES_SETTING_KEY },
        create: { key: MODULES_SETTING_KEY, value: next, description: 'O‘chirilgan modullar (menyudan yashiriladi)', updatedById: actor.id },
        update: { value: next, updatedById: actor.id },
      });
      await auditService.recordInTransaction(tx, {
        userId: actor.id,
        action: 'settings.modules_updated',
        entityType: 'setting',
        entityId: MODULES_SETTING_KEY,
        before: { disabled: before },
        after: { disabled: next },
        ...client,
      });
    });
    return this.list();
  },
};
