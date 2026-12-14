import type { BadgeTone } from '@/components/ui/Badge';
import type { Gender, LeadLostReason, LeadPriority, LeadStatus, LeadTemperature } from '@/types/lead';

/** Sotuv jarayoni bo‘yicha tartib (Kanban ustunlari, tablar) */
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

export const LEAD_STATUS_TONES: Record<LeadStatus, BadgeTone> = {
  NEW: 'blue',
  CONTACTED: 'purple',
  CALLBACK: 'yellow',
  INTERESTED: 'purple',
  TRIAL_BOOKED: 'yellow',
  TRIAL_ATTENDED: 'yellow',
  NEGOTIATION: 'blue',
  WON: 'green',
  LOST: 'red',
};

/** Kanban ustunlari va badge’lardagi rangli nuqta */
export const LEAD_STATUS_DOTS: Record<LeadStatus, string> = {
  NEW: 'bg-chart-brand',
  CONTACTED: 'bg-chart-accent',
  CALLBACK: 'bg-chart-warning',
  INTERESTED: 'bg-chart-accent',
  TRIAL_BOOKED: 'bg-chart-warning',
  TRIAL_ATTENDED: 'bg-chart-positive',
  NEGOTIATION: 'bg-chart-brand',
  WON: 'bg-chart-positive',
  LOST: 'bg-chart-negative',
};

export const LEAD_PRIORITY_ORDER: readonly LeadPriority[] = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'];

export const LEAD_PRIORITY_LABELS: Record<LeadPriority, string> = {
  LOW: 'Past',
  MEDIUM: 'O‘rta',
  HIGH: 'Yuqori',
  URGENT: 'Shoshilinch',
};

export const LEAD_PRIORITY_TONES: Record<LeadPriority, BadgeTone> = {
  LOW: 'gray',
  MEDIUM: 'blue',
  HIGH: 'yellow',
  URGENT: 'red',
};

/** Qizish darajasi — ball oralig'i backend'dagi `temperatureFor()` bilan bir xil */
export const LEAD_TEMPERATURE_ORDER: readonly LeadTemperature[] = ['VERY_HOT', 'HOT', 'WARM', 'COLD'];

export const LEAD_TEMPERATURE_LABELS: Record<LeadTemperature, string> = {
  COLD: 'Sovuq',
  WARM: 'Iliq',
  HOT: 'Qizigan',
  VERY_HOT: 'Juda qizigan',
};

export const LEAD_TEMPERATURE_TONES: Record<LeadTemperature, BadgeTone> = {
  COLD: 'gray',
  WARM: 'blue',
  HOT: 'yellow',
  VERY_HOT: 'red',
};

/** Ball oralig'ini xodimga tushuntirish uchun */
export const LEAD_TEMPERATURE_HINTS: Record<LeadTemperature, string> = {
  COLD: '0–39 ball',
  WARM: '40–69 ball',
  HOT: '70–89 ball',
  VERY_HOT: '90–100 ball',
};

export const GENDER_LABELS: Record<Gender, string> = {
  MALE: 'Erkak',
  FEMALE: 'Ayol',
};

/** Yo‘qotilgan leadlar uchun tez-tez uchraydigan sabablar */
/** Yo'qotilish sabablari — backend `LEAD_LOST_REASON_LABELS` bilan bir xil tartibda */
export const LOST_REASON_LABELS: Record<LeadLostReason, string> = {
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

export const LOST_REASON_CODES = Object.keys(LOST_REASON_LABELS) as LeadLostReason[];

/** Mavsumiy sabab uchun standart qayta aloqa: keyingi 15-fevral */
export function nextSpringRecontact(today: string): string {
  const [year = 0, month = 1] = today.split('-').map(Number);
  return `${month >= 2 ? year + 1 : year}-02-15`;
}

export function leadFullName(lead: { firstName: string; lastName: string | null }): string {
  return [lead.firstName, lead.lastName].filter(Boolean).join(' ');
}
