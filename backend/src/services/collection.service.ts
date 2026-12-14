import { prisma } from '../config/database.js';
import { formatStudentNumber } from '../config/studentLabels.js';
import type { CollectionChannel, CollectionResult, Prisma, StudentStatus } from '../generated/prisma/client.js';
import type { AuthUser } from '../types/auth.js';
import { AppError } from '../utils/AppError.js';
import { addDays, businessDateString, startOfBusinessDay } from '../utils/dates.js';
import { daysBetween } from '../utils/paymentSchedule.js';
import type { CollectionBucket, CollectionWorklistQuery, CreateCollectionContactInput } from '../validators/collection.validator.js';
import { assertBranchAccess, branchFilter, getBranchAccess } from './branchAccess.js';
import { ledgerOf, loadLedgerInputs } from './billingLedger.service.js';

/**
 * Kassa ishi (CRM 5.0, 1-bosqich): "bugun kim bilan gaplashish kerak" ro'yxati va aloqa jurnali.
 *
 * Summalar to'lov jadvalidan (`ledgerOf`) olinadi — qarzdorlik sahifasi bilan bir xil qoida:
 *  - kechikkan: to'lov kuni o'tgan, to'lanmagan oylar;
 *  - bugun: to'lov kuni bugun;
 *  - yaqin: keyingi {@link DUE_SOON_DAYS} kun ichida to'lov kuni keladigan (faqat faol o'quvchi).
 *
 * Va'da holati saqlanmaydi — va'da berilgandan keyingi to'lovlardan hisoblanadi, shuning uchun
 * to'lov bekor qilinsa va'da yana "kutilmoqda" yoki "buzilgan"ga qaytadi.
 */

export const DUE_SOON_DAYS = 3;
/** Va'da necha kungacha bo'lishi mumkin */
export const MAX_PROMISE_DAYS = 60;

export type PromiseStatus = 'pending' | 'today' | 'kept' | 'broken';
export type CollectionPrimaryBucket = 'broken' | 'promisedToday' | 'promised' | 'snoozed' | 'overdue' | 'dueToday' | 'dueSoon';

export interface CollectionContactDto {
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

export interface CollectionRowDto {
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
  /** To'lov kuni o'tgan, to'lanmagan */
  overdueAmount: number;
  overdueDays: number;
  oldestDueDate: string | null;
  /** To'lov kuni bugun */
  dueTodayAmount: number;
  /** Keyingi {@link DUE_SOON_DAYS} kunda */
  dueSoonAmount: number;
  dueSoonDate: string | null;
  bucket: CollectionPrimaryBucket;
  contactedToday: boolean;
  lastContact: CollectionContactDto | null;
  promise: { date: string; amount: number | null; status: PromiseStatus; paidSince: number; contactId: string } | null;
}

export interface CollectionSummaryDto {
  date: string;
  buckets: Record<CollectionBucket, { students: number; amount: number }>;
  /** Bugun kassaga tushgan (bekor qilinmagan to'lovlar) */
  collectedToday: { count: number; amount: number };
  /** Bugun yozilgan aloqalar */
  contactsToday: number;
  /** Bugun to'lanishi va'da qilingan summa (bajarilmaganlari) */
  promisedTodayAmount: number;
  /** Bugun to'lashga va'da berganlar (bajarilmagan) */
  promisedTodayStudents: number;
}

const studentSelect = {
  id: true,
  number: true,
  firstName: true,
  lastName: true,
  phone: true,
  parentPhone: true,
  status: true,
  course: { select: { id: true, name: true } },
  group: { select: { id: true, name: true } },
} satisfies Prisma.StudentSelect;

const contactSelect = {
  id: true,
  studentId: true,
  channel: true,
  result: true,
  promisedDate: true,
  promisedAmount: true,
  nextContactDate: true,
  note: true,
  createdAt: true,
  user: { select: { id: true, firstName: true, lastName: true } },
} satisfies Prisma.CollectionContactSelect;

type ContactRecord = Prisma.CollectionContactGetPayload<{ select: typeof contactSelect }>;

const dateOnly = (value: Date | null): string | null => (value ? value.toISOString().slice(0, 10) : null);

function toContactDto(row: ContactRecord): CollectionContactDto {
  return {
    id: row.id,
    channel: row.channel,
    result: row.result,
    promisedDate: dateOnly(row.promisedDate),
    promisedAmount: row.promisedAmount?.toNumber() ?? null,
    nextContactDate: dateOnly(row.nextContactDate),
    note: row.note,
    createdAt: row.createdAt.toISOString(),
    by: row.user,
  };
}

/** Bo'lim tartibi: avval buzilgan va'dalar, keyin bugungi va'dalar, keyin kechikkanlar */
const BUCKET_ORDER: Record<CollectionPrimaryBucket, number> = {
  broken: 0,
  promisedToday: 1,
  overdue: 2,
  dueToday: 3,
  dueSoon: 4,
  snoozed: 5,
  promised: 6,
};

function matchesBucket(row: CollectionRowDto, bucket: CollectionBucket): boolean {
  switch (bucket) {
    case 'today':
      return row.bucket === 'broken' || row.bucket === 'promisedToday' || row.bucket === 'overdue' || row.bucket === 'dueToday';
    case 'overdue':
      return row.overdueAmount > 0;
    case 'dueToday':
      return row.dueTodayAmount > 0;
    case 'dueSoon':
      return row.dueSoonAmount > 0;
    case 'promised':
      return row.promise !== null && (row.promise.status === 'pending' || row.promise.status === 'today');
    case 'broken':
      return row.bucket === 'broken';
    case 'noParentPhone':
      return row.overdueAmount + row.dueTodayAmount > 0 && !row.student.parentPhone;
  }
}

function bucketAmount(row: CollectionRowDto, bucket: CollectionBucket): number {
  if (bucket === 'dueSoon') return row.dueSoonAmount;
  if (bucket === 'dueToday') return row.dueTodayAmount;
  if (bucket === 'overdue') return row.overdueAmount;
  if (bucket === 'promised') return row.promise?.amount ?? row.overdueAmount + row.dueTodayAmount;
  return row.overdueAmount + row.dueTodayAmount;
}

function studentWhere(query: Pick<CollectionWorklistQuery, 'groupId' | 'search'>, scope: Prisma.StudentWhereInput): Prisma.StudentWhereInput {
  const conditions: Prisma.StudentWhereInput[] = [{ deletedAt: null, ...scope }, { installments: { some: {} } }];
  if (query.groupId) conditions.push({ groupId: query.groupId });
  const search = query.search?.trim();
  if (search) {
    const or: Prisma.StudentWhereInput[] = [
      { firstName: { contains: search, mode: 'insensitive' } },
      { lastName: { contains: search, mode: 'insensitive' } },
    ];
    const digits = search.replace(/\D/g, '');
    if (digits.length >= 2) or.push({ phone: { contains: digits } }, { parentPhone: { contains: digits } });
    const numberMatch = /^(?:st-?)?0*(\d{1,9})$/i.exec(search);
    if (numberMatch?.[1]) or.push({ number: Number(numberMatch[1]) });
    conditions.push({ OR: or });
  }
  return { AND: conditions };
}

/** Hamma qatorlar (filtrsiz bo'lim) — ro'yxat va xulosa shundan hisoblanadi */
async function buildRows(query: Pick<CollectionWorklistQuery, 'groupId' | 'search'>, scope: Prisma.StudentWhereInput, now: Date): Promise<CollectionRowDto[]> {
  const today = businessDateString(now);
  const soonEnd = businessDateString(addDays(now, DUE_SOON_DAYS));
  const students = await prisma.student.findMany({ where: studentWhere(query, scope), select: studentSelect });
  if (students.length === 0) return [];
  const ids = students.map((student) => student.id);
  const inputs = await loadLedgerInputs(prisma, ids);

  // Har o'quvchining oxirgi aloqasi va oxirgi va'dasi (eng yangisi birinchi)
  const contacts = await prisma.collectionContact.findMany({
    where: { studentId: { in: ids }, createdAt: { gte: addDays(now, -120) } },
    select: contactSelect,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
  const lastContact = new Map<string, ContactRecord>();
  const lastPromise = new Map<string, ContactRecord>();
  for (const contact of contacts) {
    if (!lastContact.has(contact.studentId)) lastContact.set(contact.studentId, contact);
    if (contact.result === 'PROMISED' && contact.promisedDate && !lastPromise.has(contact.studentId)) lastPromise.set(contact.studentId, contact);
  }

  // Va'dadan keyingi to'lovlar (bekor qilinganlarsiz)
  const promiseStarts = [...lastPromise.values()].map((contact) => contact.createdAt.getTime());
  const paymentsSince = promiseStarts.length
    ? await prisma.payment.findMany({
        where: { studentId: { in: [...lastPromise.keys()] }, deletedAt: null, paidAt: { gte: new Date(Math.min(...promiseStarts)) } },
        select: { studentId: true, amount: true, paidAt: true },
      })
    : [];

  const startOfToday = startOfBusinessDay(now).getTime();
  const rows: CollectionRowDto[] = [];
  for (const student of students) {
    const studentInputs = inputs.get(student.id);
    if (!studentInputs) continue;
    let overdueAmount = 0;
    let dueTodayAmount = 0;
    let dueSoonAmount = 0;
    let oldestDueDate: string | null = null;
    let dueSoonDate: string | null = null;
    for (const item of ledgerOf(studentInputs).installments) {
      if (item.remaining <= 0) continue;
      const due = item.row.dueDate;
      if (due < today) {
        overdueAmount += item.remaining;
        if (!oldestDueDate || due < oldestDueDate) oldestDueDate = due;
      } else if (due === today) {
        dueTodayAmount += item.remaining;
      } else if (due <= soonEnd && student.status === 'ACTIVE') {
        dueSoonAmount += item.remaining;
        if (!dueSoonDate || due < dueSoonDate) dueSoonDate = due;
      }
    }

    const contact = lastContact.get(student.id) ?? null;
    const promiseRow = lastPromise.get(student.id) ?? null;
    let promise: CollectionRowDto['promise'] = null;
    if (promiseRow?.promisedDate) {
      const date = dateOnly(promiseRow.promisedDate)!;
      const paidSince = paymentsSince
        .filter((payment) => payment.studentId === student.id && payment.paidAt.getTime() >= promiseRow.createdAt.getTime())
        .reduce((sum, payment) => sum + payment.amount.toNumber(), 0);
      const amount = promiseRow.promisedAmount?.toNumber() ?? null;
      const kept = (amount !== null ? paidSince >= amount : paidSince > 0) || overdueAmount + dueTodayAmount <= 0;
      const status: PromiseStatus = kept ? 'kept' : date > today ? 'pending' : date === today ? 'today' : 'broken';
      // Buzilgan va'da keyin kimdir bog'langan bo'lsa — endi oddiy kechikkan qarz
      const followedUp = status === 'broken' && contact !== null && contact.id !== promiseRow.id && dateOnly(contact.createdAt)! > date;
      // Bajarilgan yoki eski (30 kundan oshgan) va'dalar ro'yxatni to'ldirmaydi
      if (!(status === 'kept' && daysBetween(date, today) > 7) && !followedUp && daysBetween(date, today) <= 30) {
        promise = { date, amount, status, paidSince, contactId: promiseRow.id };
      }
    }

    const hasDebt = overdueAmount + dueTodayAmount > 0;
    if (!hasDebt && dueSoonAmount <= 0) continue;

    const snoozedUntil = dateOnly(contact?.nextContactDate ?? null);
    let bucket: CollectionPrimaryBucket;
    if (hasDebt && promise?.status === 'broken') bucket = 'broken';
    else if (hasDebt && promise?.status === 'today') bucket = 'promisedToday';
    else if (hasDebt && promise?.status === 'pending') bucket = 'promised';
    else if (hasDebt && snoozedUntil && snoozedUntil > today) bucket = 'snoozed';
    else if (overdueAmount > 0) bucket = 'overdue';
    else if (dueTodayAmount > 0) bucket = 'dueToday';
    else bucket = 'dueSoon';

    rows.push({
      student: {
        id: student.id,
        code: formatStudentNumber(student.number),
        firstName: student.firstName,
        lastName: student.lastName,
        phone: student.phone,
        parentPhone: student.parentPhone,
        status: student.status,
        course: student.course,
        group: student.group,
      },
      overdueAmount,
      overdueDays: oldestDueDate ? Math.max(daysBetween(oldestDueDate, today), 0) : 0,
      oldestDueDate,
      dueTodayAmount,
      dueSoonAmount,
      dueSoonDate,
      bucket,
      contactedToday: contact !== null && contact.createdAt.getTime() >= startOfToday,
      lastContact: contact ? toContactDto(contact) : null,
      promise,
    });
  }
  return rows;
}

async function scopeOf(actor: AuthUser): Promise<Prisma.StudentWhereInput> {
  return branchFilter(await getBranchAccess(actor));
}

export const collectionService = {
  async worklist(actor: AuthUser, query: CollectionWorklistQuery, now: Date = new Date()): Promise<{ items: CollectionRowDto[]; total: number }> {
    const rows = (await buildRows(query, await scopeOf(actor), now)).filter((row) => matchesBucket(row, query.bucket));
    rows.sort((a, b) => {
      // Bugun hali bog'lanilmaganlar tepada; keyin bo'lim tartibi; keyin katta qarz
      if (a.contactedToday !== b.contactedToday) return a.contactedToday ? 1 : -1;
      if (query.bucket === 'dueSoon' && a.dueSoonDate !== b.dueSoonDate) return (a.dueSoonDate ?? '').localeCompare(b.dueSoonDate ?? '');
      if (query.bucket === 'promised' && a.promise && b.promise && a.promise.date !== b.promise.date) return a.promise.date.localeCompare(b.promise.date);
      const order = BUCKET_ORDER[a.bucket] - BUCKET_ORDER[b.bucket];
      if (order !== 0) return order;
      return bucketAmount(b, query.bucket) - bucketAmount(a, query.bucket) || a.student.firstName.localeCompare(b.student.firstName);
    });
    return { items: rows.slice((query.page - 1) * query.limit, query.page * query.limit), total: rows.length };
  },

  async summary(actor: AuthUser, query: Pick<CollectionWorklistQuery, 'groupId' | 'search'>, now: Date = new Date()): Promise<CollectionSummaryDto> {
    return collectionSummaryFor(await scopeOf(actor), query, now);
  },

  async contacts(actor: AuthUser, studentId: string): Promise<CollectionContactDto[]> {
    await assertStudent(actor, studentId);
    const rows = await prisma.collectionContact.findMany({
      where: { studentId },
      select: contactSelect,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 50,
    });
    return rows.map(toContactDto);
  },

  async createContact(actor: AuthUser, input: CreateCollectionContactInput, now: Date = new Date()): Promise<CollectionContactDto> {
    await assertStudent(actor, input.studentId);
    const today = businessDateString(now);
    const latest = businessDateString(addDays(now, MAX_PROMISE_DAYS));
    for (const [field, value] of [
      ['promisedDate', input.promisedDate],
      ['nextContactDate', input.nextContactDate],
    ] as const) {
      if (!value) continue;
      if (Number.isNaN(Date.parse(`${value}T00:00:00.000Z`)) || value < today || value > latest) {
        throw AppError.unprocessable('Kiritilgan ma’lumotlar noto‘g‘ri', [
          { field, message: `Sana bugundan ${MAX_PROMISE_DAYS} kungacha bo‘lsin` },
        ]);
      }
    }
    const created = await prisma.collectionContact.create({
      data: {
        studentId: input.studentId,
        userId: actor.id,
        channel: input.channel,
        result: input.result,
        promisedDate: input.promisedDate ? new Date(`${input.promisedDate}T00:00:00.000Z`) : null,
        promisedAmount: input.promisedAmount ?? null,
        nextContactDate: input.nextContactDate ? new Date(`${input.nextContactDate}T00:00:00.000Z`) : null,
        note: input.note?.trim() || null,
      },
      select: contactSelect,
    });
    return toContactDto(created);
  },
};

async function assertStudent(actor: AuthUser, studentId: string): Promise<void> {
  const student = await prisma.student.findFirst({ where: { id: studentId, deletedAt: null }, select: { branchId: true } });
  if (!student) throw AppError.notFound('O‘quvchi topilmadi');
  assertBranchAccess(await getBranchAccess(actor), student.branchId);
}

/** Xulosa berilgan filial doirasi uchun (kunlik rahbar xulosasi — butun markaz) */
export async function collectionSummaryFor(
  scope: Prisma.StudentWhereInput,
  query: Pick<CollectionWorklistQuery, 'groupId' | 'search'> = {},
  now: Date = new Date(),
): Promise<CollectionSummaryDto> {
  const rows = await buildRows(query, scope, now);
  const buckets = {} as CollectionSummaryDto['buckets'];
  for (const bucket of ['today', 'overdue', 'dueToday', 'dueSoon', 'promised', 'broken', 'noParentPhone'] as const) {
    const matched = rows.filter((row) => matchesBucket(row, bucket));
    buckets[bucket] = { students: matched.length, amount: matched.reduce((sum, row) => sum + bucketAmount(row, bucket), 0) };
  }
  const dayStart = startOfBusinessDay(now);
  const collected = await prisma.payment.aggregate({
    where: { deletedAt: null, paidAt: { gte: dayStart, lt: addDays(dayStart, 1) }, student: scope },
    _sum: { amount: true },
    _count: { _all: true },
  });
  const contactsToday = await prisma.collectionContact.count({ where: { createdAt: { gte: dayStart }, student: scope } });
  return {
    date: businessDateString(now),
    buckets,
    collectedToday: { count: collected._count._all, amount: collected._sum.amount?.toNumber() ?? 0 },
    contactsToday,
    promisedTodayStudents: rows.filter((row) => row.promise?.status === 'today').length,
    promisedTodayAmount: rows
      .filter((row) => row.promise?.status === 'today')
      .reduce((sum, row) => sum + Math.max((row.promise!.amount ?? row.overdueAmount + row.dueTodayAmount) - row.promise!.paidSince, 0), 0),
  };
}
