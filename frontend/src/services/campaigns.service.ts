import { api } from '@/lib/api';
import type { MessageResult } from '@/services/auth.service';
import type { ApiSuccessResponse, Paginated } from '@/types/api';
import type {
  Campaign,
  CampaignDetail,
  CampaignMember,
  CampaignMembersParams,
  CampaignResultPayload,
  CampaignSegments,
  CreateCampaignPayload,
} from '@/types/campaign';

/** Qayta aloqa kampaniyalari (CRM 5.0, 6-bosqich) */
export const campaignsService = {
  async list(): Promise<Campaign[]> {
    const response = await api.get<ApiSuccessResponse<Campaign[]>>('/campaigns');
    return response.data.data;
  },

  async segments(): Promise<CampaignSegments> {
    const response = await api.get<ApiSuccessResponse<CampaignSegments>>('/campaigns/segments');
    return response.data.data;
  },

  async create(payload: CreateCampaignPayload): Promise<MessageResult<CampaignDetail>> {
    const response = await api.post<ApiSuccessResponse<CampaignDetail>>('/campaigns', payload);
    return { data: response.data.data, message: response.data.message };
  },

  async get(id: string): Promise<CampaignDetail> {
    const response = await api.get<ApiSuccessResponse<CampaignDetail>>(`/campaigns/${id}`);
    return response.data.data;
  },

  async members(id: string, params: CampaignMembersParams): Promise<Paginated<CampaignMember>> {
    const response = await api.get<ApiSuccessResponse<CampaignMember[]>>(`/campaigns/${id}/members`, { params });
    const items = response.data.data;
    return { items, meta: response.data.meta ?? { page: params.page, limit: params.limit, total: items.length, totalPages: 1 } };
  },

  async recordResult(id: string, memberId: string, payload: CampaignResultPayload): Promise<MessageResult<CampaignMember>> {
    const response = await api.post<ApiSuccessResponse<CampaignMember>>(`/campaigns/${id}/members/${memberId}/result`, payload);
    return { data: response.data.data, message: response.data.message };
  },

  async close(id: string): Promise<MessageResult<CampaignDetail>> {
    const response = await api.post<ApiSuccessResponse<CampaignDetail>>(`/campaigns/${id}/close`, {});
    return { data: response.data.data, message: response.data.message };
  },
};
