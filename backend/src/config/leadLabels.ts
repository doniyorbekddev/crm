import type { LeadLostReason, LeadPriority, LeadStatus } from '../generated/prisma/client.js';

export const LEAD_STATUS_LABELS: Record<LeadStatus, string> = {
  NEW: 'Yangi',
  CONTACTED: 'Bog‘lanildi',
  CALLBACK: 'Qayta qo‘ng‘iroq',
  INTERESTED: 'Qiziqdi',
  TRIAL_BOOKED: 'Sinov darsiga yozildi',
  TRIAL_ATTENDED: 'Sinov darsiga keldi',
  NEGOTIATION: 'Muzokara',
  WON: 'Sotildi',
  LOST: 'Yo‘qotildi',
};

/** Kanban ustunlari va hisobotlardagi tartib (sotuv jarayoni bo‘yicha) */
export const LEAD_STATUS_ORDER: readonly LeadStatus[] = [
  'NEW',
  'CONTACTED',
  'CALLBACK',
  'INTERESTED',
  'TRIAL_BOOKED',
  'TRIAL_ATTENDED',
  'NEGOTIATION',
  'WON',
  'LOST',
];

/** 123 → "L-000123" */
export function formatLeadNumber(value: number): string {
  return `L-${String(value).padStart(6, '0')}`;
}

export const LEAD_PRIORITY_LABELS: Record<LeadPriority, string> = {
  LOW: 'Past',
  MEDIUM: 'O‘rta',
  HIGH: 'Yuqori',
  URGENT: 'Shoshilinch',
};

/** Yo'qotilish sabablari (CRM 5.0, 2-bosqich) — hisobot va tanlov ro'yxatidagi tartib */
export const LEAD_LOST_REASON_LABELS: Record<LeadLostReason, string> = {
  SEASON: 'Qish / keyinroq',
  DISTANCE: 'Manzil uzoq / olib boradigan yo‘q',
  MONEY: 'Narx / pul',
  PARENT: 'Ota-ona rozi emas',
  OTHER_CENTER: 'Boshqa markaz yoki maktabda o‘qiydi',
  BUSY: 'Vaqti yo‘q (boshqa darslar)',
  NO_CONTACT: 'Aloqaga chiqmayapti',
  NOT_INTERESTED: 'Qiziqishi yo‘q',
  MOVED: 'Ko‘chib ketdi',
  OTHER: 'Boshqa sabab',
};

export const LEAD_LOST_REASONS = Object.keys(LEAD_LOST_REASON_LABELS) as LeadLostReason[];

/** Mavsumiy sabab: keyingi 15-fevral (bahor oldidan qayta aloqa) — Toshkent vaqti bo'yicha sana */
export function nextSpringRecontact(today: string): string {
  const [year = 0, month = 1] = today.split('-').map(Number);
  return `${month >= 2 ? year + 1 : year}-02-15`;
}
