import { api } from '@/lib/api';
import type { MessageResult } from '@/services/auth.service';
import type { ApiSuccessResponse } from '@/types/api';
import type { School, SchoolDetection, SchoolList, SchoolOption, SchoolPayload } from '@/types/school';

/** Maktablar (CRM 5.0, 6-bosqich) */
export const schoolsService = {
  async list(includeInactive = false): Promise<SchoolList> {
    const response = await api.get<ApiSuccessResponse<SchoolList>>('/schools', { params: includeInactive ? { includeInactive: 'true' } : {} });
    return response.data.data;
  },

  /** Lid va o'quvchi formasi uchun faol maktablar */
  async options(): Promise<SchoolOption[]> {
    const response = await api.get<ApiSuccessResponse<SchoolOption[]>>('/schools/options');
    return response.data.data;
  },

  async create(payload: SchoolPayload): Promise<MessageResult<School>> {
    const response = await api.post<ApiSuccessResponse<School>>('/schools', payload);
    return { data: response.data.data, message: response.data.message };
  },

  async update(id: string, payload: SchoolPayload): Promise<MessageResult<School>> {
    const response = await api.put<ApiSuccessResponse<School>>(`/schools/${id}`, payload);
    return { data: response.data.data, message: response.data.message };
  },

  async detect(): Promise<SchoolDetection[]> {
    const response = await api.get<ApiSuccessResponse<SchoolDetection[]>>('/schools/detect');
    return response.data.data;
  },

  async applyDetection(numbers: number[]): Promise<MessageResult<{ schoolsCreated: number; leadsLinked: number; studentsLinked: number }>> {
    const response = await api.post<ApiSuccessResponse<{ schoolsCreated: number; leadsLinked: number; studentsLinked: number }>>('/schools/detect/apply', { numbers });
    return { data: response.data.data, message: response.data.message };
  },
};
