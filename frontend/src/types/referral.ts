export type ReferralStatus = 'PENDING' | 'CONVERTED' | 'REWARDED' | 'CANCELLED';

export interface Referral {
  id: string;
  status: ReferralStatus;
  bonusAmount: number;
  rewardedAt: string | null;
  rewardedBy: string | null;
  note: string | null;
  createdAt: string;
  referrer: { id: string; number: number; name: string; code: string | null };
  referred: { id: string; number: number; name: string } | null;
  lead: { id: string; number: number; name: string; status: string } | null;
}

export interface ReferralStats {
  total: number;
  converted: number;
  rewarded: number;
  conversionPercent: number;
  bonusTotal: number;
  /** Taklif orqali kelgan o‘quvchilardan tushgan to‘lovlar */
  referralRevenue: number;
  top: Array<{ studentId: string; name: string; code: string | null; total: number; converted: number; bonus: number }>;
  /** Oxirgi 30 kunda kelgan takliflar */
  last30Days: number;
  /** Oxirgi 6 oy: kelgan takliflar va ulardan o'quvchiga aylanganlar */
  months: Array<{ month: string; created: number; converted: number }>;
}

/** Guruh uchun chop etiladigan taklif kartochkalari (6-bosqich) */
export interface ReferralCards {
  group: { id: string; name: string; course: string };
  reward: { valueType: 'PERCENT' | 'AMOUNT'; value: number } | null;
  students: Array<{ id: string; name: string; code: string }>;
  missingCodes: number;
}

export interface ReferralListParams {
  page: number;
  limit: number;
  status?: ReferralStatus;
  studentId?: string;
}

/** Kod bo‘yicha topilgan taklif qiluvchi */
export interface ReferralLookup {
  id: string;
  number: number;
  name: string;
  code: string;
}
