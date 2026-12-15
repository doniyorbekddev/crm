import { api } from '@/lib/api';
import type { ApiSuccessResponse } from '@/types/api';

export interface PublicLeadForm {
  courses: Array<{ id: string; name: string }>;
}

export interface PublicLeadPayload {
  firstName: string;
  phone: string;
  courseId?: string;
  /** Manba kaliti havoladan: ?s=instagram */
  source?: string;
  /** Do'stini taklif qilgan o'quvchi kodi: ?ref=R00045 */
  ref?: string;
  comment?: string;
  /** Honeypot — odam to'ldirmaydi */
  website?: string;
}

/** Ochiq ariza formasi (tokensiz): Instagram/Telegram bio havolasi */
export const publicLeadService = {
  async form(): Promise<PublicLeadForm> {
    const response = await api.get<ApiSuccessResponse<PublicLeadForm>>('/public/lead-form');
    return response.data.data;
  },

  async submit(payload: PublicLeadPayload): Promise<string> {
    const response = await api.post<ApiSuccessResponse<null>>('/public/lead-form', payload);
    return response.data.message;
  },
};
