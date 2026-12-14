import { api } from '@/lib/api';
import type { ApiSuccessResponse, PaginationMeta } from '@/types/api';
import type { CollectionContact, CollectionParams, CollectionRow, CollectionSummary, CreateCollectionContactPayload } from '@/types/collection';

/** Kassa ishi: bugungi qarz yig'ish ro'yxati va qo'ng'iroq natijalari */
export const collectionService = {
  async worklist(params: CollectionParams): Promise<{ items: CollectionRow[]; meta: PaginationMeta }> {
    const response = await api.get<ApiSuccessResponse<CollectionRow[]>>('/debts/collection', { params });
    return {
      items: response.data.data,
      meta: response.data.meta ?? { page: params.page, limit: params.limit, total: response.data.data.length, totalPages: 1 },
    };
  },

  async summary(params: Pick<CollectionParams, 'search' | 'groupId'>): Promise<CollectionSummary> {
    const response = await api.get<ApiSuccessResponse<CollectionSummary>>('/debts/collection/summary', { params });
    return response.data.data;
  },

  async contacts(studentId: string): Promise<CollectionContact[]> {
    const response = await api.get<ApiSuccessResponse<CollectionContact[]>>('/debts/collection/contacts', { params: { studentId } });
    return response.data.data;
  },

  async createContact(payload: CreateCollectionContactPayload): Promise<{ contact: CollectionContact; message: string }> {
    const response = await api.post<ApiSuccessResponse<CollectionContact>>('/debts/collection/contacts', payload);
    return { contact: response.data.data, message: response.data.message };
  },
};
