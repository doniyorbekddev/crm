/** Qayta aloqa kampaniyalari (CRM 5.0, 6-bosqich) */
export type CampaignSegment = 'LOST_SEASON' | 'LOST_OTHER' | 'CALLBACK' | 'FROZEN' | 'LEFT' | 'REFERRAL_ASK';
export type CampaignResult = 'NO_ANSWER' | 'INTERESTED' | 'LATER' | 'DECLINED';
export type CampaignMemberFilter = 'PENDING' | 'CONVERTED' | 'DUE' | CampaignResult;

export interface CampaignStats {
  total: number;
  pending: number;
  contacted: number;
  noAnswer: number;
  interested: number;
  later: number;
  declined: number;
  converted: number;
  conversionPercent: number;
}

export interface Campaign {
  id: string;
  name: string;
  segments: CampaignSegment[];
  status: 'ACTIVE' | 'CLOSED';
  startsOn: string;
  endsOn: string | null;
  createdAt: string;
  closedAt: string | null;
  createdBy: string | null;
  stats: CampaignStats;
  /** Menga biriktirilgan: hali qo'ng'iroq qilinmagan yoki muddati kelgan */
  myOpen: number;
}

export interface CampaignDetail extends Campaign {
  canManage: boolean;
  byAssignee: Array<{ assignee: { id: string; name: string } | null } & CampaignStats>;
  bySegment: Array<{ segment: CampaignSegment; label: string } & CampaignStats>;
}

export interface CampaignContact {
  kind: 'lead' | 'student';
  id: string;
  code: string;
  name: string;
  phone: string | null;
  parentPhone: string | null;
  status: string;
  reason: string | null;
  course: string | null;
  school: string | null;
  link: string;
}

export interface CampaignMember {
  id: string;
  segment: CampaignSegment;
  result: CampaignResult | null;
  attempts: number;
  lastContactAt: string | null;
  nextContactAt: string | null;
  note: string | null;
  converted: boolean;
  due: boolean;
  assignee: { id: string; name: string } | null;
  contact: CampaignContact;
}

export interface CampaignSegments {
  segments: Array<{ key: CampaignSegment; kind: 'lead' | 'student'; label: string; hint: string; count: number; available: boolean }>;
  assignees: Array<{ id: string; name: string; role: string }>;
}

export interface CreateCampaignPayload {
  name: string;
  segments: CampaignSegment[];
  assigneeIds: string[];
  startsOn?: string;
  endsOn?: string;
}

export interface CampaignMembersParams {
  page: number;
  limit: number;
  filter?: CampaignMemberFilter;
  segment?: CampaignSegment;
  assignee?: string;
  search?: string;
}

export interface CampaignResultPayload {
  result: CampaignResult;
  note?: string;
  nextContactAt?: string;
  lostReasonCode?: string;
}
