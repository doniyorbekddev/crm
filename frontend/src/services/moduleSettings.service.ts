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

/** Uy vazifasi piloti (6-bosqich): qaysi kurslarda sinalyapti */
export interface ModulePilot {
  courseIds: string[];
  since: string;
  courses: Array<{ id: string; name: string }>;
}

export interface PilotMetric {
  key: string;
  label: string;
  unit: 'percent' | 'count' | 'score';
  pilot: number | null;
  others: number | null;
}

export interface PilotReport {
  since: string;
  days: number;
  courses: Array<{ id: string; name: string }>;
  groups: { pilot: number; others: number };
  students: { pilot: number; others: number };
  metrics: PilotMetric[];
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

  async pilot(): Promise<ModulePilot | null> {
    const response = await api.get<ApiSuccessResponse<ModulePilot | null>>('/settings/modules/pilot');
    return response.data.data;
  },

  /** Bo'sh ro'yxat — pilot to'xtatiladi */
  async savePilot(courseIds: string[]): Promise<MessageResult<ModulePilot | null>> {
    const response = await api.put<ApiSuccessResponse<ModulePilot | null>>('/settings/modules/pilot', { courseIds });
    return { data: response.data.data, message: response.data.message };
  },

  async pilotReport(): Promise<PilotReport | null> {
    const response = await api.get<ApiSuccessResponse<PilotReport | null>>('/settings/modules/pilot/report');
    return response.data.data;
  },
};
