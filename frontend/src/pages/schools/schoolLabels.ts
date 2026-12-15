import type { BadgeTone } from '@/components/ui/Badge';
import type { SchoolPartnerStatus, SchoolZone } from '@/types/school';

/** Maktablar (CRM 5.0, 6-bosqich) */
export const SCHOOL_ZONE_LABELS: Record<SchoolZone, string> = {
  NEAR: 'Yaqin (piyoda)',
  MEDIUM: 'O‘rta (bir transport)',
  FAR: 'Uzoq',
};

export const SCHOOL_ZONE_SHORT: Record<SchoolZone, string> = {
  NEAR: 'Yaqin',
  MEDIUM: 'O‘rta',
  FAR: 'Uzoq',
};

export const SCHOOL_PARTNER_LABELS: Record<SchoolPartnerStatus, string> = {
  NONE: 'Aloqa yo‘q',
  CONTACTED: 'Bog‘lanildi',
  AGREED: 'Kelishildi',
  ACTIVE: 'Faol hamkor',
  DECLINED: 'Rad etdi',
};

export const SCHOOL_PARTNER_TONES: Record<SchoolPartnerStatus, BadgeTone> = {
  NONE: 'neutral',
  CONTACTED: 'info',
  AGREED: 'primary',
  ACTIVE: 'success',
  DECLINED: 'danger',
};
