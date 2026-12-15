/** Maktablar (CRM 5.0, 6-bosqich): hudud (masofa) va hamkorlik */
export type SchoolZone = 'NEAR' | 'MEDIUM' | 'FAR';
export type SchoolPartnerStatus = 'NONE' | 'CONTACTED' | 'AGREED' | 'ACTIVE' | 'DECLINED';

export interface SchoolStats {
  leads: number;
  /** Oxirgi 90 kunda kelgan lidlar */
  recentLeads: number;
  won: number;
  lost: number;
  /** "Uzoq" sababi bilan yo'qotilgan lidlar */
  lostDistance: number;
  activeStudents: number;
  leftStudents: number;
  leftDistance: number;
  conversionPercent: number | null;
}

export interface School {
  id: string;
  number: number | null;
  name: string;
  area: string | null;
  zone: SchoolZone | null;
  partnerStatus: SchoolPartnerStatus;
  contactName: string | null;
  contactPhone: string | null;
  nextStep: string | null;
  nextStepAt: string | null;
  notes: string | null;
  isActive: boolean;
  branchId: string;
  stats: SchoolStats;
}

export interface SchoolZoneSummary extends Omit<SchoolStats, 'conversionPercent'> {
  zone: SchoolZone | null;
  schools: number;
}

export interface SchoolList {
  items: School[];
  zones: SchoolZoneSummary[];
  unlinked: { leads: number; students: number };
}

export interface SchoolOption {
  id: string;
  name: string;
  number: number | null;
  area: string | null;
}

export interface SchoolPayload {
  name: string;
  number: number | null;
  area: string | null;
  zone: SchoolZone | null;
  partnerStatus: SchoolPartnerStatus;
  contactName: string | null;
  contactPhone: string | null;
  nextStep: string | null;
  nextStepAt: string | null;
  notes: string | null;
  isActive?: boolean;
}

export interface SchoolDetection {
  number: number;
  school: { id: string; name: string } | null;
  suggestedName: string;
  leads: number;
  students: number;
  samples: string[];
}
