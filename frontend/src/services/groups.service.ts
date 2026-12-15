import { api } from '@/lib/api';
import type { MessageResult } from '@/services/auth.service';
import type { ApiSuccessResponse, Paginated } from '@/types/api';
import type { GroupFormLookups, GroupItem, GroupListParams, GroupPayload, GroupTeacherPeriod, MergeSuggestions } from '@/types/group';
import type { GroupTelegramInvites } from '@/types/onboarding';

export const groupsService = {
  async list(params: GroupListParams): Promise<Paginated<GroupItem>> {
    const response = await api.get<ApiSuccessResponse<GroupItem[]>>('/groups', { params });
    const items = response.data.data;
    return {
      items,
      meta: response.data.meta ?? { page: params.page, limit: params.limit, total: items.length, totalPages: 1 },
    };
  },

  /** Bitta guruh (mavjud `GET /groups/:id`) — guruh sahifasi uchun */
  /** Chop etiladigan Telegram taklifnomalari (14 kunlik bir martalik kodlar yaratadi) */
  async telegramInvites(id: string): Promise<GroupTelegramInvites> {
    const response = await api.post<ApiSuccessResponse<GroupTelegramInvites>>(`/groups/${id}/telegram-invites`);
    return response.data.data;
  },

  /** O'qituvchi almashinuvi tarixi (yangisi birinchi) */
  async teacherHistory(id: string): Promise<GroupTeacherPeriod[]> {
    const response = await api.get<ApiSuccessResponse<GroupTeacherPeriod[]>>(`/groups/${id}/teacher-history`);
    return response.data.data;
  },

  /** Minimal hajmdan kichik guruhlar va birlashtirish tavsiyasi */
  async mergeSuggestions(): Promise<MergeSuggestions> {
    const response = await api.get<ApiSuccessResponse<MergeSuggestions>>('/groups/merge-suggestions');
    return response.data.data;
  },

  async getById(id: string): Promise<GroupItem> {
    const response = await api.get<ApiSuccessResponse<GroupItem>>(`/groups/${id}`);
    return response.data.data;
  },

  async create(payload: GroupPayload): Promise<MessageResult<GroupItem>> {
    const response = await api.post<ApiSuccessResponse<GroupItem>>('/groups', payload);
    return { data: response.data.data, message: response.data.message };
  },

  async update(id: string, payload: GroupPayload): Promise<MessageResult<GroupItem>> {
    const response = await api.put<ApiSuccessResponse<GroupItem>>(`/groups/${id}`, payload);
    return { data: response.data.data, message: response.data.message };
  },

  async remove(id: string): Promise<string> {
    const response = await api.delete<ApiSuccessResponse<null>>(`/groups/${id}`);
    return response.data.message;
  },

  async formLookups(): Promise<GroupFormLookups> {
    const response = await api.get<ApiSuccessResponse<GroupFormLookups>>('/lookups/group-form');
    return response.data.data;
  },
};
