import type { Gender, LeadStatus } from './lead';

export type StudentStatus = 'ACTIVE' | 'FROZEN' | 'COMPLETED' | 'DROPPED' | 'GRADUATED' | 'ALUMNI';
/** Xavf darajasi — holatdan mustaqil o‘lchov: o‘quvchi bir vaqtda "Faol" va "Kritik" bo‘lishi mumkin */
export type RiskLevel = 'HEALTHY' | 'ATTENTION' | 'AT_RISK' | 'CRITICAL';
export type DebtStatus = 'UNPAID' | 'PARTIAL' | 'PAID';
/** Muzlatish / ketish sababi — ro'yxatdan tanlanadi (oylik chiqib ketish tahlili shu bo'yicha) */
export type StudentLeaveReason =
  | 'SEASON'
  | 'STUDY_LOAD'
  | 'TRAVEL'
  | 'HEALTH'
  | 'MONEY'
  | 'DISTANCE'
  | 'SCHEDULE'
  | 'NOT_SATISFIED'
  | 'OTHER_CENTER'
  | 'PRACTICE'
  | 'OTHER';
/** Xavfdagi o'quvchi bilan ko'rilgan chora */
export type RetentionActionKind = 'CALLED_PARENT' | 'TALKED_STUDENT' | 'EXTRA_LESSON' | 'GROUP_CHANGE' | 'PAYMENT_PLAN' | 'MEETING' | 'OTHER';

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
  /** Qaysi maktabda o'qiydi (6-bosqich) */
  school?: { id: string; name: string } | null;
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
  /** Muzlatilgan / ketgan o'quvchining sababi (o'qiyotganda — null) */
  leaveReason: StudentLeaveReason | null;
  /** Kutilgan qaytish kuni "2027-02-15" (muzlatilganda majburiy) */
  expectedReturnAt: string | null;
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
  /** null — maktab tozalanadi */
  schoolId?: string | null;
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

/** Darajani belgilovchi 3 ta signal: ketma-ket kelmaslik, to'lov kechikishi, baho tushishi */
export interface RiskSignal {
  key: 'absences' | 'payment' | 'grades';
  label: string;
  active: boolean;
  /** Ma'lumot bormi (masalan imtihon bo'lmagan bo'lsa — yo'q) */
  hasData: boolean;
  value: string;
  hint: string;
}

export interface StudentRisk {
  studentId: string;
  healthScore: number | null;
  riskLevel: RiskLevel | null;
  signals: RiskSignal[];
  factors: RiskFactor[];
  reasons: string[];
  updatedAt: string | null;
}

export interface StudentStatusChange {
  id: string;
  fromStatus: StudentStatus;
  toStatus: StudentStatus;
  reason: string | null;
  reasonCode: StudentLeaveReason | null;
  /** Muzlatishda belgilangan qaytish kuni */
  returnDate: string | null;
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

export interface StudentStatusPayload {
  status: StudentStatus;
  reason?: string;
  /** Muzlatish va tashlab ketishda majburiy */
  reasonCode?: StudentLeaveReason;
  /** "2027-02-15" — muzlatishda majburiy */
  returnDate?: string;
}

export interface RetentionAction {
  id: string;
  kind: RetentionActionKind;
  label: string;
  note: string | null;
  riskLevel: RiskLevel | null;
  createdAt: string;
  user: { id: string; name: string } | null;
}

interface RetentionStudent {
  id: string;
  code: string;
  name: string;
  phone: string | null;
  parentPhone: string | null;
  status: StudentStatus;
}

export interface RetentionRow {
  student: RetentionStudent;
  group: { id: string; name: string } | null;
  teacher: { id: string; name: string } | null;
  riskLevel: RiskLevel;
  healthScore: number | null;
  signals: RiskSignal[];
  lastAction: RetentionAction | null;
  /** Shu hafta (dushanbadan beri) chora yozilganmi */
  actedThisWeek: boolean;
}

export interface LeaveRow {
  student: RetentionStudent;
  group: { id: string; name: string } | null;
  reason: StudentLeaveReason | null;
  reasonLabel: string | null;
  since: string | null;
  expectedReturnAt: string | null;
  /** Qaytish kuni keldi yoki o'tdi */
  returnDue: boolean;
}

export interface RetentionList {
  weekStart: string;
  totals: { critical: number; atRisk: number; pending: number; frozen: number; returnDue: number; withoutReturnDate: number };
  items: RetentionRow[];
  leaves: LeaveRow[];
}

export interface ChurnMonth {
  /** "2026-11" */
  month: string;
  activeAtStart: number;
  left: number;
  frozen: number;
  dropped: number;
  returned: number;
  /** Oy ichida ketgan ÷ oy boshidagi faollar, % (faol bo'lmasa — null) */
  rate: number | null;
  reasons: Array<{ code: StudentLeaveReason | null; label: string; count: number }>;
}

export interface MonthlyReport {
  student: { id: string; code: string; fullName: string; groupName: string | null; courseName: string };
  month: { key: string; label: string };
  attendance: { present: number; late: number; excused: number; absent: number; total: number; rate: number | null };
  results: { examAverage: number | null; exams: Array<{ title: string; percentage: number }>; homework: { total: number; submitted: number } };
  payment: { charge: number | null; paid: number | null; remaining: number | null; dueTotal: number; nextDueDate: string | null };
  /** Ota-onaga ketadigan matn qatorlari */
  lines: string[];
}

export interface ParentTelegramStatus {
  /** Bot sozlangan */
  enabled: boolean;
  parentPhone: string | null;
  parents: Array<{ id: string; name: string; phone: string; linked: boolean }>;
  /** Kamida bitta ota-ona botga ulangan */
  linked: boolean;
  /** Havola yaratish mumkin (ota-ona yozuvi yoki telefoni bor) */
  canCreate: boolean;
}

export interface ParentTelegramInvite {
  enabled: boolean;
  parent: { id: string; name: string; phone: string };
  /** Ota-ona yozuvi shu so'rovda telefondan yaratildi */
  created: boolean;
  /** Ulangan bo'lsa yoki bot nomi sozlanmagan bo'lsa — null */
  deepLink: string | null;
  linked: boolean;
  expiresAt: string | null;
}

/** "Bu telefon bor" (CRM 5.0, 5-bosqich): shu raqamli o'quvchi */
export interface PhoneMatch {
  id: string;
  code: string;
  firstName: string;
  lastName: string;
  status: StudentStatus;
  course: string;
  group: string | null;
  /** O'quvchining o'z telefoni yoki ota-ona telefoni mos keldi */
  matchedBy: 'phone' | 'parentPhone';
}

export interface PhoneMatchParams {
  phone?: string;
  parentPhone?: string;
  excludeId?: string;
}
