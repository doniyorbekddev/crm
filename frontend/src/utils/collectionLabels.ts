import type { BadgeTone } from '@/components/ui/Badge';
import type { CollectionBucket, CollectionChannel, CollectionPrimaryBucket, CollectionResult, PromiseStatus } from '@/types/collection';

export const COLLECTION_RESULT_LABELS: Record<CollectionResult, string> = {
  PROMISED: 'To‘lashga va’da berdi',
  NO_ANSWER: 'Javob bermadi',
  CALL_BACK: 'Keyinroq qo‘ng‘iroq qiling',
  REFUSED: 'To‘lamaydi / e’tiroz',
  WRONG_NUMBER: 'Raqam noto‘g‘ri',
  CLAIMS_PAID: '“To‘laganman” dedi',
  OTHER: 'Boshqa',
};

export const COLLECTION_RESULT_TONES: Record<CollectionResult, BadgeTone> = {
  PROMISED: 'info',
  NO_ANSWER: 'neutral',
  CALL_BACK: 'neutral',
  REFUSED: 'danger',
  WRONG_NUMBER: 'warning',
  CLAIMS_PAID: 'warning',
  OTHER: 'neutral',
};

export const COLLECTION_CHANNEL_LABELS: Record<CollectionChannel, string> = {
  CALL: 'Qo‘ng‘iroq',
  MESSAGE: 'Xabar (Telegram/SMS)',
  IN_PERSON: 'Yuzma-yuz',
};

export const COLLECTION_BUCKET_LABELS: Record<CollectionBucket, string> = {
  today: 'Bugungi ish',
  overdue: 'Kechikkan',
  dueToday: 'Bugun to‘lov kuni',
  dueSoon: 'Yaqin 3 kun',
  promised: 'Va’da berganlar',
  broken: 'Buzilgan va’da',
  noParentPhone: 'Ota-ona telefoni yo‘q',
};

export const COLLECTION_BUCKET_HINTS: Record<CollectionBucket, string> = {
  today: 'Buzilgan va’da, bugungi va’da, kechikkan va bugun to‘lov kuni kelganlar. Va’da berganlar va keyingi aloqa sanasi kelmaganlar bu yerda ko‘rinmaydi.',
  overdue: 'To‘lov kuni o‘tgan, to‘lanmagan oylari bor o‘quvchilar.',
  dueToday: 'To‘lov kuni bugun.',
  dueSoon: 'Keyingi 3 kunda to‘lov kuni keladi — oldindan eslatish uchun.',
  promised: 'To‘lashga va’da bergan, sanasi hali o‘tmagan.',
  broken: 'Va’da sanasi o‘tdi, to‘lov tushmadi va hali qayta bog‘lanilmagan.',
  noParentPhone: 'Qarzi bor, ota-ona telefoni yozilmagan — profilga kiritib qo‘ying.',
};

export const PRIMARY_BUCKET_BADGES: Record<CollectionPrimaryBucket, { label: string; tone: BadgeTone }> = {
  broken: { label: 'Va’da buzildi', tone: 'danger' },
  promisedToday: { label: 'Bugun va’da', tone: 'warning' },
  promised: { label: 'Va’da kutilmoqda', tone: 'info' },
  snoozed: { label: 'Keyinroq aloqa', tone: 'neutral' },
  overdue: { label: 'Kechikkan', tone: 'danger' },
  dueToday: { label: 'Bugun to‘lov kuni', tone: 'warning' },
  dueSoon: { label: 'Yaqinda to‘lov', tone: 'primary' },
};

export const PROMISE_STATUS_LABELS: Record<PromiseStatus, string> = {
  pending: 'kutilmoqda',
  today: 'bugun',
  kept: 'bajarildi',
  broken: 'buzildi',
};
