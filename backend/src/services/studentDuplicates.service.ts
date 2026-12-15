import { prisma } from '../config/database.js';
import { formatStudentNumber } from '../config/studentLabels.js';
import type { StudentStatus } from '../generated/prisma/client.js';
import type { AuthUser } from '../types/auth.js';
import { branchFilter } from './branchAccess.js';
import { getStudentAccess } from './student.service.js';

export interface PhoneMatchDto {
  id: string;
  code: string;
  firstName: string;
  lastName: string;
  status: StudentStatus;
  course: string;
  group: string | null;
  /** Qaysi raqam mos keldi: o'quvchining o'z telefoni yoki ota-ona telefoni */
  matchedBy: 'phone' | 'parentPhone';
}

const LIMIT = 10;

/**
 * "Bu telefon bor" (CRM 5.0, 5-bosqich): shu raqam bilan ro'yxatdagi o'quvchilar. Prodda bir xil telefonli
 * yozuvlarning hammasi — bitta odamning ikki kursi (alohida shartnoma va qarz) yoki aka-uka (ota-ona raqami),
 * shuning uchun birlashtirilmaydi: yangi yozuvda ogohlantiriladi, profilda boshqa kurslari ko'rsatiladi.
 * O'z filiali doirasida (o'qituvchi uchun — o'z guruhlari emas, filial: bu qabul paytidagi tekshiruv).
 */
export async function phoneMatches(actor: AuthUser, phones: string[], excludeId?: string): Promise<PhoneMatchDto[]> {
  const list = [...new Set(phones.filter(Boolean))];
  if (list.length === 0) return [];
  const access = await getStudentAccess(actor);
  const rows = await prisma.student.findMany({
    where: {
      AND: [
        branchFilter(access.branch),
        { deletedAt: null, ...(excludeId ? { id: { not: excludeId } } : {}) },
        { OR: [{ phone: { in: list } }, { parentPhone: { in: list } }] },
      ],
    },
    select: {
      id: true,
      number: true,
      firstName: true,
      lastName: true,
      status: true,
      phone: true,
      course: { select: { name: true } },
      group: { select: { name: true } },
    },
    orderBy: [{ status: 'asc' }, { createdAt: 'asc' }],
    take: LIMIT,
  });
  return rows.map((row) => ({
    id: row.id,
    code: formatStudentNumber(row.number),
    firstName: row.firstName,
    lastName: row.lastName,
    status: row.status,
    course: row.course.name,
    group: row.group?.name ?? null,
    matchedBy: row.phone && list.includes(row.phone) ? 'phone' : 'parentPhone',
  }));
}
