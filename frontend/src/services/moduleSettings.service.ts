import { api } from '@/lib/api';
import type { MessageResult } from '@/services/auth.service';
import type { ApiSuccessResponse } from '@/types/api';

export interface ModuleSetting {
  key: string;
  label: string;
  description: string;
  enabled: boolean;
  /** Modulda saqlangan yozuvlar soni; hisoblab bo'lmaydiganda null */
  usage: number | null;
}

/** Modullarni yoqish va o'chirish (CRM 5.0, 5-bosqich) */
export const moduleSettingsService = {
  async list(): Promise<ModuleSetting[]> {
    const response = await api.get<ApiSuccessResponse<ModuleSetting[]>>('/settings/modules');
    return response.data.data;
  },

  async save(disabled: string[]): Promise<MessageResult<ModuleSetting[]>> {
    const response = await api.put<ApiSuccessResponse<ModuleSetting[]>>('/settings/modules', { disabled });
    return { data: response.data.data, message: response.data.message };
  },
};
