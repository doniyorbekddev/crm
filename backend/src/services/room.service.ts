import { prisma } from '../config/database.js';
import { PERMISSIONS } from '../config/permissions.js';
import type { Prisma, WeekDay } from '../generated/prisma/client.js';
import type { AuthUser } from '../types/auth.js';
import { AppError } from '../utils/AppError.js';
import { sameDictionaryName, uniqueDictionaryKey } from '../utils/dictionaryName.js';
import type { ClientInfo } from '../utils/requestContext.js';
import type { ConflictCheckInput, CreateRoomInput, RoomListQuery, UpdateRoomInput } from '../validators/room.validator.js';
import { auditService } from './audit.service.js';
import { permissionService } from './permission.service.js';
import { branchFilter, getBranchAccess, resolveBranchId } from './branchAccess.js';
import { scheduleConflictService } from './scheduleConflict.service.js';
import type { ScheduleConflict } from './scheduleConflict.service.js';

const roomSelect = {
  id: true,
  branchId: true,
  key: true,
  name: true,
  capacity: true,
  equipment: true,
  note: true,
  isActive: true,
  sortOrder: true,
  monthlyCost: true,
  createdAt: true,
  groups: {
    where: { status: { in: ['PLANNED', 'ACTIVE'] as const } },
    select: { id: true, name: true, scheduleDays: true, startTime: true, endTime: true },
    orderBy: { startTime: 'asc' as const },
  },
} satisfies Prisma.RoomSelect;

type RoomRecord = Prisma.RoomGetPayload<{ select: typeof roomSelect }>;

export interface RoomDto {
  id: string;
  key: string;
  name: string;
  capacity: number;
  equipment: string[];
  note: string | null;
  isActive: boolean;
  sortOrder: number;
  /** Oylik xarajat (so'm) — faqat moliya ruxsati borlarga; boshqalarga null */
  monthlyCost: number | null;
  createdAt: string;
  /** Shu xonada dars qiladigan faol guruhlar — band qilish jadvali uchun */
  groups: Array<{ id: string; name: string; scheduleDays: WeekDay[]; startTime: string; endTime: string }>;
}

function toDto(record: RoomRecord, showCost: boolean): RoomDto {
  return {
    id: record.id,
    key: record.key,
    name: record.name,
    capacity: record.capacity,
    equipment: record.equipment,
    note: record.note,
    isActive: record.isActive,
    sortOrder: record.sortOrder,
    monthlyCost: showCost ? record.monthlyCost.toNumber() : null,
    createdAt: record.createdAt.toISOString(),
    groups: record.groups,
  };
}

/** Xona narxi moliyaviy ma'lumot: ko'rish — moliya paneli ruxsati, o'zgartirish — moliyani boshqarish ruxsati */
async function costAccess(actor: AuthUser): Promise<{ view: boolean; manage: boolean }> {
  const granted = await permissionService.getRolePermissions(actor.roleId);
  return { view: granted.has(PERMISSIONS.FINANCE_VIEW), manage: granted.has(PERMISSIONS.FINANCE_MANAGE) };
}

function assertCostChange(cost: { manage: boolean }, monthlyCost: number | undefined, current: number): void {
  if (monthlyCost !== undefined && monthlyCost !== current && !cost.manage) {
    throw AppError.forbidden('Xona narxini faqat moliyani boshqaradigan xodim o‘zgartiradi');
  }
}

export const roomService = {
  async list(actor: AuthUser, query: RoomListQuery): Promise<RoomDto[]> {
    const access = await getBranchAccess(actor);
    const cost = await costAccess(actor);
    const rows = await prisma.room.findMany({
      where: { ...branchFilter(access), ...(query.includeInactive ? {} : { isActive: true }) },
      select: roomSelect,
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
    return rows.map((row) => toDto(row, cost.view));
  },

  async create(actor: AuthUser, input: CreateRoomInput, client: ClientInfo): Promise<RoomDto> {
    const branchId = resolveBranchId(await getBranchAccess(actor));
    const cost = await costAccess(actor);
    assertCostChange(cost, input.monthlyCost, 0);
    const siblings = await prisma.room.findMany({ where: { branchId }, select: { key: true, name: true, isActive: true } });
    if (input.key && siblings.some((room) => room.key === input.key)) {
      throw AppError.conflict('Bu kalit bilan xona allaqachon mavjud');
    }
    // Bir filialda bir xil nomli ikki faol xona chalkashtiradi ("A1" va "a1")
    const twin = siblings.find((room) => room.isActive && sameDictionaryName(room.name, input.name));
    if (twin) {
      throw AppError.conflict('Bunday nomli xona bor', [{ field: 'name', message: `“${twin.name}” allaqachon mavjud` }]);
    }
    const key = input.key ?? uniqueDictionaryKey(input.name, new Set(siblings.map((room) => room.key)), { fallback: 'ROOM', maxLength: 30 });

    const room = await prisma.$transaction(async (tx) => {
      const created = await tx.room.create({
        data: {
          branchId,
          key,
          name: input.name,
          capacity: input.capacity,
          equipment: input.equipment,
          note: input.note ?? null,
          isActive: input.isActive,
          sortOrder: input.sortOrder,
          monthlyCost: input.monthlyCost ?? 0,
        },
        select: roomSelect,
      });
      await auditService.recordInTransaction(tx, {
        userId: actor.id,
        action: 'room.created',
        entityType: 'room',
        entityId: created.id,
        metadata: { key: created.key, name: created.name, capacity: created.capacity, monthlyCost: created.monthlyCost.toNumber() },
        ...client,
      });
      return created;
    });

    return toDto(room, cost.view);
  },

  async update(actor: AuthUser, id: string, input: UpdateRoomInput, client: ClientInfo): Promise<RoomDto> {
    const access = await getBranchAccess(actor);
    const current = await prisma.room.findFirst({
      where: { id, ...branchFilter(access) },
      select: { id: true, name: true, capacity: true, isActive: true, monthlyCost: true, _count: { select: { groups: true } } },
    });
    if (!current) {
      throw AppError.notFound('Xona topilmadi');
    }
    const cost = await costAccess(actor);
    assertCostChange(cost, input.monthlyCost, current.monthlyCost.toNumber());
    if (input.isActive === false && current._count.groups > 0) {
      throw AppError.unprocessable('Bu xonaga guruhlar biriktirilgan — avval ularni boshqa xonaga ko‘chiring');
    }

    const room = await prisma.$transaction(async (tx) => {
      const saved = await tx.room.update({
        where: { id },
        data: {
          ...(input.name === undefined ? {} : { name: input.name }),
          ...(input.capacity === undefined ? {} : { capacity: input.capacity }),
          ...(input.equipment === undefined ? {} : { equipment: input.equipment }),
          ...(input.note === undefined ? {} : { note: input.note }),
          ...(input.isActive === undefined ? {} : { isActive: input.isActive }),
          ...(input.sortOrder === undefined ? {} : { sortOrder: input.sortOrder }),
          ...(input.monthlyCost === undefined ? {} : { monthlyCost: input.monthlyCost }),
        },
        select: roomSelect,
      });
      await auditService.recordInTransaction(tx, {
        userId: actor.id,
        action: 'room.updated',
        entityType: 'room',
        entityId: id,
        metadata: {
          nameFrom: current.name,
          nameTo: saved.name,
          capacityFrom: current.capacity,
          capacityTo: saved.capacity,
          ...(saved.monthlyCost.equals(current.monthlyCost) ? {} : { monthlyCostFrom: current.monthlyCost.toNumber(), monthlyCostTo: saved.monthlyCost.toNumber() }),
        },
        ...client,
      });
      return saved;
    });

    return toDto(room, cost.view);
  },

  /** Saqlashdan oldin tekshirish — forma real vaqtda ogohlantirish ko‘rsatadi */
  async checkConflicts(actor: AuthUser, input: ConflictCheckInput): Promise<{ conflicts: ScheduleConflict[] }> {
    const access = await getBranchAccess(actor);
    const conflicts = await scheduleConflictService.find({
      groupId: input.groupId ?? null,
      branchId: access.branchId,
      roomId: input.roomId ?? null,
      teacherId: input.teacherId ?? null,
      scheduleDays: input.scheduleDays,
      startTime: input.startTime,
      endTime: input.endTime,
      startDate: input.startDate,
      endDate: input.endDate ?? null,
    });
    return { conflicts };
  },
};
