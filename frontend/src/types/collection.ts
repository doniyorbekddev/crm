import type { StudentStatus } from './student';

/** Kassa ishi bo'limlari (backend `COLLECTION_BUCKETS` bilan bir xil) */
export type CollectionBucket = 'today' | 'overdue' | 'dueToday' | 'dueSoon' | 'promised' | 'broken' | 'noParentPhone';
export type CollectionResult = 'PROMISED' | 'NO_ANSWER' | 'CALL_BACK' | 'REFUSED' | 'WRONG_NUMBER' | 'CLAIMS_PAID' | 'OTHER';
export type CollectionChannel = 'CALL' | 'MESSAGE' | 'IN_PERSON';
export type PromiseStatus = 'pending' | 'today' | 'kept' | 'broken';
export type CollectionPrimaryBucket = 'broken' | 'promisedToday' | 'promised' | 'snoozed' | 'overdue' | 'dueToday' | 'dueSoon';

export interface CollectionContact {
  id: string;
  channel: CollectionChannel;
  result: CollectionResult;
  promisedDate: string | null;
  promisedAmount: number | null;
  nextContactDate: string | null;
  note: string | null;
  createdAt: string;
  by: { id: string; firstName: string; lastName: string } | null;
}

export interface CollectionRow {
  student: {
    id: string;
    code: string;
    firstName: string;
    lastName: string;
    phone: string | null;
    parentPhone: string | null;
    status: StudentStatus;
    course: { id: string; name: string };
    group: { id: string; name: string } | null;
  };
  overdueAmount: number;
  overdueDays: number;
  oldestDueDate: string | null;
  dueTodayAmount: number;
  dueSoonAmount: number;
  dueSoonDate: string | null;
  bucket: CollectionPrimaryBucket;
  contactedToday: boolean;
  lastContact: CollectionContact | null;
  promise: { date: string; amount: number | null; status: PromiseStatus; paidSince: number; contactId: string } | null;
}

export interface CollectionSummary {
  date: string;
  buckets: Record<CollectionBucket, { students: number; amount: number }>;
  collectedToday: { count: number; amount: number };
  contactsToday: number;
  promisedTodayAmount: number;
  promisedTodayStudents: number;
}

export interface CollectionParams {
  bucket: CollectionBucket;
  search?: string;
  groupId?: string;
  page: number;
  limit: number;
}

export interface CreateCollectionContactPayload {
  studentId: string;
  channel: CollectionChannel;
  result: CollectionResult;
  promisedDate?: string | null;
  promisedAmount?: number | null;
  nextContactDate?: string | null;
  note?: string | null;
}
