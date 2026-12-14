import type { Gender, LeadStatus } from './lead';

export type StudentStatus = 'ACTIVE' | 'FROZEN' | 'COMPLETED' | 'DROPPED' | 'GRADUATED' | 'ALUMNI';
/** Xavf darajasi — holatdan mustaqil o‘lchov: o‘quvchi bir vaqtda "Faol" va "Kritik" bo‘lishi mumkin */
export type RiskLevel = 'HEALTHY' | 'ATTENTION' | 'AT_RISK' | 'CRITICAL';
export type DebtStatus = 'UNPAID' | 'PARTIAL' | 'PAID';

export interface StudentDebt {
  total: number;
  paid: number;
  /** Shartnoma (barcha oylar) qoldig'i */
  remaining: number;
  /** Qarz: to'lov kuni o'tgan, to'lanmagan oylar (kelgusi oylar qarz emas) */
  due: number;
  /** Eng eski to'lanmagan oy necha kun kechikkan */
  overdueDays: number;
  status: DebtStatus;
}

export interface StudentItem {
  id: string;
  number: number;
  /** "ST-000045" */
  code: string;
  leadId: string | null;
  firstName: string;
  lastName: string;
  /** O'quvchi yoki ota-ona telefonidan kamida bittasi bor */
  phone: string | null;
  parentPhone: string | null;
  telegram: string | null;
  email: string | null;
  birthDate: string | null;
  gender: Gender | null;
  address: string | null;
  contractNumber: string | null;
  contractPrice: number;
  /** Faol chegirmalar yig‘indisi (chegirmasiz narx = contractPrice + discountTotal) */
  discountTotal: number;
  /** Do‘stini taklif qilish kodi */
  referralCode: string | null;
  /** "2026-10-01" — vaqtsiz sana */
  startDate: string;
  status: StudentStatus;
  riskLevel: RiskLevel | null;
  /** 0–100; `null` — hisob uchun yetarli ma'lumot yo‘q */
  healthScore: number | null;
  riskUpdatedAt: string | null;
  /** Kabinet hisobi ochilganmi */
  hasPortalAccount: boolean;
  notes: string | null;
  createdAt: string;
  course: { id: string; name: string };
  /** Asosiy guruh — to'lov va o'qituvchi foizi shunga yoziladi */
  group: { id: string; name: string } | null;
  /** Qo'shimcha o'quv guruhlari (masalan, PMT ikkinchi fani) — alohida shartnoma yoki qarz yaratmaydi */
  extraGroups: StudentExtraGroup[];
  debt: StudentDebt | null;
}

export interface StudentListParams {
  page: number;
  limit: number;
  search?: string;
  status?: StudentStatus;
  riskLevel?: RiskLevel;
  courseId?: string;
  groupId?: string;
  /** O‘qituvchi (foydalanuvchi ID) — shu o‘qituvchi guruhlaridagi o‘quvchilar */
  teacherId?: string;
  /** Filial filtri (Topbar'dagi tanlovdan keladi) */
  branchId?: string;
  sortBy?: 'createdAt' | 'firstName' | 'startDate' | 'number';
  sortOrder?: 'asc' | 'desc';
}

export type StudentSummaryParams = Omit<StudentListParams, 'page' | 'limit' | 'status'>;

export type StudentStatusSummary = Record<StudentStatus | 'ALL', number>;

export interface StudentPayload {
  firstName: string;
  lastName: string;
  /** Bo'sh qator — raqam yo'q; o'quvchi yoki ota-ona raqamidan kamida bittasi shart */
  phone: string;
  parentPhone: string;
  telegram?: string;
  email?: string;
  birthDate?: string;
  gender?: Gender;
  address?: string;
  courseId: string;
  groupId?: string;
  contractNumber?: string;
  contractPrice?: number;
  startDate: string;
  notes?: string;
  /** Faqat yangi o'quvchida: qayerdan keldi — ro'yxatdan yoki yozilgan yangi manba */
  sourceId?: string;
  sourceName?: string;
}

export interface ConvertLeadPayload {
  courseId?: string;
  groupId?: string;
  contractNumber?: string;
  contractPrice?: number;
  startDate?: string;
  parentPhone?: string;
}

export interface StudentFormLookups {
  courses: Array<{ id: string; name: string; finalPrice: number }>;
  sources: Array<{ id: string; key: string; name: string }>;
  groups: Array<{ id: string; name: string; courseId: string; capacity: number; studentCount: number; freeSeats: number }>;
}

/** Yangi guruhga qo‘shildi / boshqa guruhga o‘tkazildi / guruhdan chiqarildi */
export type GroupChangeKind = 'ENROLLED' | 'TRANSFERRED' | 'REMOVED';

export interface StudentGroupChange {
  id: string;
  kind: GroupChangeKind;
  /** Nom o‘sha paytdagi holatda; guruh o‘chirilgan bo‘lsa id null */
  from: { id: string | null; name: string } | null;
  to: { id: string | null; name: string } | null;
  reason: string | null;
  changedAt: string;
  changedBy: { id: string; firstName: string; lastName: string } | null;
  daysInPreviousGroup: number | null;
}

/** `groupId: null` — o‘quvchi guruhdan chiqariladi */
export interface TransferGroupPayload {
  groupId: string | null;
  reason: string;
}

export interface RiskFactor {
  key: 'attendance' | 'absences' | 'debt' | 'overdue' | 'homework' | 'exam' | 'examTrend' | 'missedHomework' | 'activity' | 'login';
  label: string;
  weight: number;
  score: number | null;
  value: string;
  hint: string;
}

export interface StudentRisk {
  studentId: string;
  healthScore: number | null;
  riskLevel: RiskLevel | null;
  factors: RiskFactor[];
  reasons: string[];
  updatedAt: string | null;
}

export interface StudentStatusChange {
  id: string;
  fromStatus: StudentStatus;
  toStatus: StudentStatus;
  reason: string | null;
  changedAt: string;
  changedBy: { id: string; firstName: string; lastName: string } | null;
}

export type StudentMessageAudience = 'STUDENT' | 'PARENT' | 'BOTH';

export interface StudentMessagePayload {
  audience: StudentMessageAudience;
  title: string;
  message: string;
}

export interface StudentExtraGroup {
  membershipId: string;
  joinedAt: string;
  id: string;
  name: string;
  course: { id: string; name: string };
  teacher: { id: string; firstName: string; lastName: string } | null;
  scheduleDays: string[];
  startTime: string;
  endTime: string;
  /** PMT: shu guruh o'qituvchisiga oylik to'lovdan ulush (%), 0 — hammasi asosiy guruh o'qituvchisiga */
  commissionShare: number;
}

/** Lidsiz o'quvchilarni telefon + ism bo'yicha lidlarga bog'lash natijasi */
export interface StudentLeadLinks {
  withoutLead: number;
  linked: number;
  candidates: Array<{
    student: { id: string; code: string; name: string };
    lead: { id: string; code: string; name: string; status: LeadStatus; source: string };
  }>;
}
