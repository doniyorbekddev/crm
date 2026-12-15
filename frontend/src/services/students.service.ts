import { api } from '@/lib/api';
import type { StudentExamRow, StudentHomeworkRow, StudentProfile } from '@/types/studentProfile';
import type { MessageResult } from '@/services/auth.service';
import type { ApiSuccessResponse, Paginated } from '@/types/api';
import type { BulkPortalAccountsResult, PortalAccount, WeeklyReport } from '@/types/portal';
import type { StudentAttendanceHistory } from '@/types/attendance';
import type {
  ConvertLeadPayload,
  StudentFormLookups,
  RiskLevel,
  StudentGroupChange,
  StudentItem,
  StudentRisk,
  StudentStatusChange,
  StudentListParams,
  StudentPayload,
  TransferGroupPayload,
  StudentStatusSummary,
  StudentSummaryParams,
  StudentMessagePayload,
  StudentLeadLinks,
  StudentStatusPayload,
  RetentionList,
  RetentionAction,
  RetentionActionKind,
  ChurnMonth,
  MonthlyReport,
  ParentTelegramStatus,
  ParentTelegramInvite,
  PhoneMatch,
  PhoneMatchParams,
} from '@/types/student';

export const studentsService = {
  async list(params: StudentListParams): Promise<Paginated<StudentItem>> {
    const response = await api.get<ApiSuccessResponse<StudentItem[]>>('/students', { params });
    const items = response.data.data;
    return {
      items,
      meta: response.data.meta ?? { page: params.page, limit: params.limit, total: items.length, totalPages: 1 },
    };
  },

  async summary(params: StudentSummaryParams): Promise<StudentStatusSummary> {
    const response = await api.get<ApiSuccessResponse<StudentStatusSummary>>('/students/summary', { params });
    return response.data.data;
  },

  async getById(id: string): Promise<StudentItem> {
    const response = await api.get<ApiSuccessResponse<StudentItem>>(`/students/${id}`);
    return response.data.data;
  },

  async create(payload: StudentPayload): Promise<MessageResult<StudentItem>> {
    const response = await api.post<ApiSuccessResponse<StudentItem>>('/students', payload);
    return { data: response.data.data, message: response.data.message };
  },

  async update(id: string, payload: StudentPayload): Promise<MessageResult<StudentItem>> {
    const response = await api.put<ApiSuccessResponse<StudentItem>>(`/students/${id}`, payload);
    return { data: response.data.data, message: response.data.message };
  },

  async setStatus(id: string, payload: StudentStatusPayload): Promise<MessageResult<StudentItem>> {
    const response = await api.patch<ApiSuccessResponse<StudentItem>>(`/students/${id}/status`, payload);
    return { data: response.data.data, message: response.data.message };
  },

  /** Muzlatilgan / ketgan o'quvchining qaytish kunini o'zgartirish (`null` — olib tashlash) */
  async setReturnDate(id: string, returnDate: string | null): Promise<MessageResult<StudentItem>> {
    const response = await api.patch<ApiSuccessResponse<StudentItem>>(`/students/${id}/return-date`, { returnDate });
    return { data: response.data.data, message: response.data.message };
  },

  /** Haftalik "xavfdagi o'quvchilar" ro'yxati (o'qituvchi — faqat o'z guruhlari) */
  async retention(params: { pending?: boolean } = {}): Promise<RetentionList> {
    const response = await api.get<ApiSuccessResponse<RetentionList>>('/students/retention', {
      params: { pending: params.pending ? 'true' : undefined },
    });
    return response.data.data;
  },

  /** Oylik chiqib ketish (muzlatish + ketish) — sabablari bilan */
  async churn(months = 6): Promise<ChurnMonth[]> {
    const response = await api.get<ApiSuccessResponse<ChurnMonth[]>>('/students/churn', { params: { months } });
    return response.data.data;
  },

  async retentionActions(id: string): Promise<RetentionAction[]> {
    const response = await api.get<ApiSuccessResponse<RetentionAction[]>>(`/students/${id}/retention-actions`);
    return response.data.data;
  },

  async addRetentionAction(id: string, payload: { kind: RetentionActionKind; note?: string }): Promise<MessageResult<RetentionAction>> {
    const response = await api.post<ApiSuccessResponse<RetentionAction>>(`/students/${id}/retention-actions`, payload);
    return { data: response.data.data, message: response.data.message };
  },

  /** Ota-onaga ketadigan oylik hisobot (standart — o'tgan oy) */
  async monthlyReport(id: string, month?: string): Promise<MonthlyReport> {
    const response = await api.get<ApiSuccessResponse<MonthlyReport>>(`/students/${id}/monthly-report`, { params: { month } });
    return response.data.data;
  },

  /** Shu raqamli o'quvchilar — yangi yozuvda ogohlantirish, profilda boshqa kurslari */
  async phoneMatches(params: PhoneMatchParams): Promise<PhoneMatch[]> {
    const response = await api.get<ApiSuccessResponse<PhoneMatch[]>>('/students/phone-matches', { params });
    return response.data.data;
  },

  async parentTelegram(id: string): Promise<ParentTelegramStatus> {
    const response = await api.get<ApiSuccessResponse<ParentTelegramStatus>>(`/students/${id}/parent-telegram`);
    return response.data.data;
  },

  /** Ota-onani botga ulash havolasi (ota-ona yozuvi bo'lmasa — telefondan yaratiladi) */
  async parentTelegramInvite(id: string): Promise<MessageResult<ParentTelegramInvite>> {
    const response = await api.post<ApiSuccessResponse<ParentTelegramInvite>>(`/students/${id}/parent-telegram`);
    return { data: response.data.data, message: response.data.message };
  },

  /** Kabinet hisobi ochish — vaqtinchalik parol faqat shu javobda qaytadi */
  async createPortalAccount(id: string, email?: string): Promise<MessageResult<PortalAccount>> {
    const response = await api.post<ApiSuccessResponse<PortalAccount>>(`/students/${id}/portal-account`, email ? { email } : {});
    return { data: response.data.data, message: response.data.message };
  },

  /** Ko‘p o‘quvchiga birdan kabinet — login va parollar faqat shu javobda */
  async bulkCreatePortalAccounts(payload: { groupId?: string }): Promise<MessageResult<BulkPortalAccountsResult>> {
    const response = await api.post<ApiSuccessResponse<BulkPortalAccountsResult>>('/students/portal-accounts/bulk', payload);
    return { data: response.data.data, message: response.data.message };
  },

  /** Haftalik hisobot (o‘qituvchi — faqat o‘z guruhi, backendda tekshiriladi) */
  async weeklyReport(id: string, week?: string): Promise<WeeklyReport> {
    const response = await api.get<ApiSuccessResponse<WeeklyReport>>(`/students/${id}/weekly-report`, { params: { week } });
    return response.data.data;
  },

  /** Kabinet parolini tiklash — yangi vaqtinchalik parol */
  async resetPortalPassword(id: string): Promise<MessageResult<PortalAccount>> {
    const response = await api.post<ApiSuccessResponse<PortalAccount>>(`/students/${id}/portal-account/reset-password`);
    return { data: response.data.data, message: response.data.message };
  },

  async statusHistory(id: string): Promise<StudentStatusChange[]> {
    const response = await api.get<ApiSuccessResponse<StudentStatusChange[]>>(`/students/${id}/status-history`);
    return response.data.data;
  },

  /** Bitta o‘quvchining xavf tafsiloti — har so‘rovda yangidan hisoblanadi */
  async risk(id: string): Promise<StudentRisk> {
    const response = await api.get<ApiSuccessResponse<StudentRisk>>(`/students/${id}/risk`);
    return response.data.data;
  },

  /** Xavf ostidagilar — eng past balldan boshlab */
  async atRisk(params: { levels?: RiskLevel[]; limit?: number } = {}): Promise<StudentItem[]> {
    const response = await api.get<ApiSuccessResponse<StudentItem[]>>('/students/at-risk', {
      params: { levels: params.levels?.join(','), limit: params.limit },
    });
    return response.data.data;
  },

  async remove(id: string): Promise<string> {
    const response = await api.delete<ApiSuccessResponse<null>>(`/students/${id}`);
    return response.data.message;
  },

  async convertLead(leadId: string, payload: ConvertLeadPayload): Promise<MessageResult<StudentItem>> {
    const response = await api.post<ApiSuccessResponse<StudentItem>>(`/leads/${leadId}/convert`, payload);
    return { data: response.data.data, message: response.data.message };
  },

  async attendanceHistory(id: string): Promise<StudentAttendanceHistory> {
    const response = await api.get<ApiSuccessResponse<StudentAttendanceHistory>>(`/students/${id}/attendance`);
    return response.data.data;
  },

  async groupHistory(id: string): Promise<StudentGroupChange[]> {
    const response = await api.get<ApiSuccessResponse<StudentGroupChange[]>>(`/students/${id}/group-history`);
    return response.data.data;
  },

  /** Qo'shimcha o'quv guruhiga qo'shish — moliyaviy yozuv yaratmaydi */
  async addGroup(id: string, payload: { groupId: string; reason?: string }): Promise<MessageResult<StudentItem>> {
    const response = await api.post<ApiSuccessResponse<StudentItem>>(`/students/${id}/groups`, payload);
    return { data: response.data.data, message: response.data.message };
  },

  /** PMT: qo'shimcha guruh o'qituvchisi ulushi — faqat keyingi to'lovlarga ta'sir qiladi */
  async setGroupShare(id: string, groupId: string, commissionShare: number): Promise<MessageResult<StudentItem>> {
    const response = await api.put<ApiSuccessResponse<StudentItem>>(`/students/${id}/groups/${groupId}/share`, { commissionShare });
    return { data: response.data.data, message: response.data.message };
  },

  async removeGroup(id: string, groupId: string, reason: string): Promise<MessageResult<StudentItem>> {
    const response = await api.post<ApiSuccessResponse<StudentItem>>(`/students/${id}/groups/${groupId}/remove`, { reason });
    return { data: response.data.data, message: response.data.message };
  },

  async transferGroup(id: string, payload: TransferGroupPayload): Promise<MessageResult<StudentItem>> {
    const response = await api.post<ApiSuccessResponse<StudentItem>>(`/students/${id}/transfer`, payload);
    return { data: response.data.data, message: response.data.message };
  },

  /** Bitta o‘quvchiga / ota-onasiga xabar (ilova ichida + Telegram) */
  async sendMessage(id: string, payload: StudentMessagePayload): Promise<MessageResult<{ recipients: number }>> {
    const response = await api.post<ApiSuccessResponse<{ recipients: number }>>(`/students/${id}/message`, payload);
    return { data: response.data.data, message: response.data.message };
  },

  async profile(id: string): Promise<StudentProfile> {
    const response = await api.get<ApiSuccessResponse<StudentProfile>>(`/students/${id}/profile`);
    return response.data.data;
  },

  async homework(id: string): Promise<StudentHomeworkRow[]> {
    const response = await api.get<ApiSuccessResponse<StudentHomeworkRow[]>>(`/students/${id}/homework`);
    return response.data.data;
  },

  async exams(id: string): Promise<StudentExamRow[]> {
    const response = await api.get<ApiSuccessResponse<StudentExamRow[]>>(`/students/${id}/exams`);
    return response.data.data;
  },

  /** Lidsiz o'quvchilarni mos lidlarga bog'lash: `apply: false` — faqat ko'rish */
  async linkLeads(apply: boolean): Promise<MessageResult<StudentLeadLinks>> {
    const response = await api.post<ApiSuccessResponse<StudentLeadLinks>>('/students/lead-links', { apply });
    return { data: response.data.data, message: response.data.message };
  },

  async formLookups(): Promise<StudentFormLookups> {
    const response = await api.get<ApiSuccessResponse<StudentFormLookups>>('/lookups/student-form');
    return response.data.data;
  },
};
