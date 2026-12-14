import { prisma } from '../config/database.js';
import { formatStudentNumber } from '../config/studentLabels.js';
import type { AuthUser } from '../types/auth.js';
import { AppError } from '../utils/AppError.js';
import type { ClientInfo } from '../utils/requestContext.js';
import { auditService } from './audit.service.js';
import { branchScopeOf } from './branchScope.js';
import { studentInGroup } from './groupMembership.js';
import { buildWhere, getStudentAccess } from './student.service.js';
import { isTelegramEnabled } from './telegram.service.js';
import { PRINT_INVITE_TTL_MS, telegramLinkService, type TelegramLinkDto } from './telegramLink.service.js';

type InviteLink = { deepLink: string | null; linked: boolean; expiresAt: string | null };

export interface GroupTelegramInvitesDto {
  group: { id: string; name: string; courseName: string };
  /** Bot sozlanmagan bo'lsa havola yo'q — varaq chop etilmaydi */
  enabled: boolean;
  generatedAt: string;
  rows: Array<{
    student: { id: string; name: string; code: string };
    link: InviteLink;
    parents: Array<{ id: string; name: string; phone: string; link: InviteLink }>;
  }>;
}

function toInvite(link: TelegramLinkDto): InviteLink {
  return { deepLink: link.verifiedAt ? null : link.deepLink, linked: link.verifiedAt !== null, expiresAt: link.codeExpiresAt };
}

/**
 * Guruh uchun chop etiladigan Telegram taklifnomalari: har o'quvchi va uning ota-onasi uchun QR-kodli
 * bir martalik havola (14 kun amal qiladi). Allaqachon ulanganlar uchun kod yaratilmaydi — "ulangan" deb belgilanadi.
 * Bitta ota-ona bir nechta farzand uchun bitta havola oladi.
 */
export const telegramInviteService = {
  async forGroup(actor: AuthUser, groupId: string, client: ClientInfo, now: Date = new Date()): Promise<GroupTelegramInvitesDto> {
    const scope = await branchScopeOf(actor);
    const group = await prisma.group.findUnique({
      where: { id: groupId },
      select: { id: true, name: true, branchId: true, course: { select: { name: true } } },
    });
    if (!group || (scope.branchId && group.branchId !== scope.branchId)) throw AppError.notFound('Guruh topilmadi');

    const students = await prisma.student.findMany({
      where: { ...studentInGroup(groupId), deletedAt: null, status: { in: ['ACTIVE', 'FROZEN'] } },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
      select: {
        id: true,
        number: true,
        firstName: true,
        lastName: true,
        parents: { select: { parent: { select: { id: true, firstName: true, lastName: true, phone: true } } } },
      },
    });

    const parentLinks = new Map<string, InviteLink>();
    const rows: GroupTelegramInvitesDto['rows'] = [];
    for (const student of students) {
      const link = toInvite(await telegramLinkService.ensureLink({ studentId: student.id }, now, { ttlMs: PRINT_INVITE_TTL_MS }));
      const parents: GroupTelegramInvitesDto['rows'][number]['parents'] = [];
      for (const { parent } of student.parents) {
        if (!parentLinks.has(parent.id)) {
          parentLinks.set(parent.id, toInvite(await telegramLinkService.ensureLink({ parentId: parent.id }, now, { ttlMs: PRINT_INVITE_TTL_MS })));
        }
        parents.push({ id: parent.id, name: `${parent.firstName} ${parent.lastName}`, phone: parent.phone, link: parentLinks.get(parent.id)! });
      }
      rows.push({ student: { id: student.id, name: `${student.lastName} ${student.firstName}`, code: formatStudentNumber(student.number) }, link, parents });
    }

    await auditService.record({
      userId: actor.id,
      action: 'telegram.invites_generated',
      entityType: 'group',
      entityId: group.id,
      metadata: { group: group.name, students: rows.length, parents: parentLinks.size },
      ...client,
    });

    return {
      group: { id: group.id, name: group.name, courseName: group.course.name },
      enabled: isTelegramEnabled() && rows.some((row) => row.link.deepLink !== null || row.link.linked),
      generatedAt: now.toISOString(),
      rows,
    };
  },

  /** O'quvchi ota-onasining Telegram holati (yon ta'sirsiz — faqat o'qiladi) */
  async parentStatus(actor: AuthUser, studentId: string): Promise<ParentTelegramStatusDto> {
    const student = await findStudentForInvite(actor, studentId);
    const parents = await Promise.all(
      student.parents.map(async ({ parent }) => {
        const link = await prisma.telegramLink.findFirst({ where: { parentId: parent.id, verifiedAt: { not: null }, isActive: true }, select: { id: true } });
        return { id: parent.id, name: `${parent.firstName} ${parent.lastName}`, phone: parent.phone, linked: link !== null };
      }),
    );
    return {
      enabled: isTelegramEnabled(),
      parentPhone: student.parentPhone,
      parents,
      linked: parents.some((parent) => parent.linked),
      canCreate: parents.length > 0 || student.parentPhone !== null,
    };
  },

  /**
   * Ota-onani Telegram botga ulash havolasi (QR). Ota-ona yozuvi bo'lmasa — o'quvchi kartasidagi ota-ona
   * telefonidan yaratiladi (shu raqamli ota-ona bo'lsa — unga bog'lanadi). Havola 14 kun amal qiladi.
   */
  async parentInvite(actor: AuthUser, studentId: string, client: ClientInfo, now: Date = new Date()): Promise<ParentTelegramInviteDto> {
    const student = await findStudentForInvite(actor, studentId);
    let parent = student.parents[0]?.parent ?? null;
    let created = false;
    if (!parent) {
      if (!student.parentPhone) {
        throw AppError.unprocessable('Kiritilgan ma’lumotlar noto‘g‘ri', [
          { field: 'parentPhone', message: 'O‘quvchi kartasida ota-ona telefoni yo‘q — avval uni kiriting' },
        ]);
      }
      const phone = student.parentPhone;
      parent = await prisma.$transaction(async (tx) => {
        const found = await tx.parent.findFirst({ where: { phone }, orderBy: { createdAt: 'asc' }, select: { id: true, firstName: true, lastName: true, phone: true } });
        const row =
          found ??
          (await tx.parent.create({
            data: {
              firstName: `${student.firstName} ${student.lastName}ning`.slice(0, 100),
              lastName: 'ota-onasi',
              phone,
              notes: 'O‘quvchi kartasidagi ota-ona telefonidan yaratildi (Telegram taklifnomasi)',
            },
            select: { id: true, firstName: true, lastName: true, phone: true },
          }));
        await tx.studentParent.upsert({
          where: { studentId_parentId: { studentId: student.id, parentId: row.id } },
          create: { studentId: student.id, parentId: row.id, relation: 'GUARDIAN', isPrimary: true },
          update: {},
        });
        await auditService.recordInTransaction(tx, {
          userId: actor.id,
          action: found ? 'parent.linked_from_student' : 'parent.created_from_student',
          entityType: 'parent',
          entityId: row.id,
          metadata: { student: formatStudentNumber(student.number), via: 'telegram_invite' },
          ...client,
        });
        return row;
      });
      created = true;
    }
    const link = toInvite(await telegramLinkService.ensureLink({ parentId: parent.id }, now, { ttlMs: PRINT_INVITE_TTL_MS }));
    await auditService.record({
      userId: actor.id,
      action: 'telegram.parent_invite',
      entityType: 'student',
      entityId: student.id,
      metadata: { parentId: parent.id, linked: link.linked },
      ...client,
    });
    return {
      enabled: isTelegramEnabled(),
      parent: { id: parent.id, name: `${parent.firstName} ${parent.lastName}`, phone: parent.phone },
      created,
      ...link,
    };
  },
};

export interface ParentTelegramStatusDto {
  /** Bot sozlangan (havola yaratish mumkin) */
  enabled: boolean;
  parentPhone: string | null;
  parents: Array<{ id: string; name: string; phone: string; linked: boolean }>;
  /** Kamida bitta ota-ona botga ulangan */
  linked: boolean;
  /** Havola yaratish mumkinmi (ota-ona yozuvi yoki telefoni bor) */
  canCreate: boolean;
}

export interface ParentTelegramInviteDto extends InviteLink {
  enabled: boolean;
  parent: { id: string; name: string; phone: string };
  /** Ota-ona yozuvi shu so'rovda telefondan yaratildi yoki bog'landi */
  created: boolean;
}

async function findStudentForInvite(actor: AuthUser, studentId: string) {
  const access = await getStudentAccess(actor);
  const student = await prisma.student.findFirst({
    where: { ...buildWhere(access, {}), id: studentId },
    select: {
      id: true,
      number: true,
      firstName: true,
      lastName: true,
      parentPhone: true,
      parents: {
        orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
        select: { parent: { select: { id: true, firstName: true, lastName: true, phone: true } } },
      },
    },
  });
  if (!student) throw AppError.notFound('O‘quvchi topilmadi');
  return student;
}
