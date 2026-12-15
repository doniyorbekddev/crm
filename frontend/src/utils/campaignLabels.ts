import type { BadgeTone } from '@/components/ui/Badge';
import type { CampaignMemberFilter, CampaignResult, CampaignSegment } from '@/types/campaign';

/** Kampaniya ro'yxatlari (CRM 5.0, 6-bosqich) — backend `CAMPAIGN_SEGMENT_DEFS` bilan bir xil */
export const CAMPAIGN_SEGMENT_LABELS: Record<CampaignSegment, string> = {
  LOST_SEASON: 'Mavsum sababli yo‘qotilgan lidlar',
  LOST_OTHER: 'Boshqa sabab bilan yo‘qotilgan lidlar',
  CALLBACK: '«Keyinroq qo‘ng‘iroq» lidlari',
  FROZEN: 'Muzlatilgan o‘quvchilar',
  LEFT: 'Oxirgi 12 oyda ketgan o‘quvchilar',
  REFERRAL_ASK: 'Do‘stini taklif qila oladigan o‘quvchilar',
};

export const CAMPAIGN_SEGMENT_SHORT: Record<CampaignSegment, string> = {
  LOST_SEASON: 'Mavsum',
  LOST_OTHER: 'Yo‘qotilgan',
  CALLBACK: 'Keyinroq',
  FROZEN: 'Muzlatilgan',
  LEFT: 'Ketgan',
  REFERRAL_ASK: 'Taklif',
};

export const CAMPAIGN_RESULT_LABELS: Record<CampaignResult, string> = {
  NO_ANSWER: 'Javob bermadi',
  INTERESTED: 'Qiziqdi',
  LATER: 'Keyinroq',
  DECLINED: 'Rad etdi',
};

export const CAMPAIGN_RESULT_TONES: Record<CampaignResult, BadgeTone> = {
  NO_ANSWER: 'neutral',
  INTERESTED: 'success',
  LATER: 'info',
  DECLINED: 'danger',
};

export const CAMPAIGN_FILTER_LABELS: Record<CampaignMemberFilter, string> = {
  DUE: 'Bugun qo‘ng‘iroq',
  PENDING: 'Qo‘ng‘iroq qilinmagan',
  NO_ANSWER: 'Javob bermadi',
  INTERESTED: 'Qiziqdi',
  LATER: 'Keyinroq',
  DECLINED: 'Rad etdi',
  CONVERTED: 'Natija berdi',
};

/** Bahor kampaniyasi: qishda "keyinroq" deganlar, yo'qotilgan (mavsum), muzlatilgan va ketgan o'quvchilar */
export const SPRING_SEGMENTS: CampaignSegment[] = ['LOST_SEASON', 'CALLBACK', 'FROZEN', 'LEFT'];

/** "Bahor 2027": iyundan keyin — keyingi yil bahori */
export function springCampaignName(now: Date = new Date()): string {
  const year = now.getMonth() >= 5 ? now.getFullYear() + 1 : now.getFullYear();
  return `Bahor ${year}`;
}
