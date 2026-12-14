import { prisma } from '../config/database.js';
import type { AuthUser } from '../types/auth.js';
import { addDays, startOfBusinessDay } from '../utils/dates.js';
import { TRIAL_FOLLOW_UP_TITLE } from './leadOutcome.service.js';

export interface SalesTodayDto {
  /** Bugun qilinishi kerak */
  plan: {
    overdueFollowUps: number;
    todayFollowUps: number;
    trialsToday: number;
    /** Menga biriktirilgan, hali bog'lanilmagan yangi lidlar */
    newUntouched: number;
  };
  /** Bugun qilingan */
  done: {
    calls: number;
    trialsBooked: number;
    won: number;
  };
}

/** Sotuvchining kunlik rejasi va natijasi (CRM 5.0, 2-bosqich) — faqat o'ziniki */
export const salesPlanService = {
  async today(actor: AuthUser, now: Date = new Date()): Promise<SalesTodayDto> {
    const start = startOfBusinessDay(now);
    const end = addDays(start, 1);
    const today = { gte: start, lt: end };
    const mine = { assignedToId: actor.id, status: 'PENDING' as const, lead: { deletedAt: null } };

    // Ketma-ket: lokal dev bazasi (PGlite) ko'p parallel so'rovda ulanishni yopadi (lead.service kanban izohi)
    const overdueFollowUps = await prisma.followUp.count({ where: { ...mine, dueAt: { lt: start } } });
    const todayFollowUps = await prisma.followUp.count({ where: { ...mine, dueAt: today, title: { not: TRIAL_FOLLOW_UP_TITLE } } });
    const trialsToday = await prisma.followUp.count({ where: { ...mine, dueAt: today, title: TRIAL_FOLLOW_UP_TITLE } });
    const newUntouched = await prisma.lead.count({ where: { deletedAt: null, assignedToId: actor.id, status: 'NEW', lastContactedAt: null } });
    const calls = await prisma.call.count({ where: { managerId: actor.id, calledAt: today } });
    const trialsBooked = await prisma.leadActivity.count({
      where: { userId: actor.id, type: 'STATUS_CHANGED', createdAt: today, metadata: { path: ['to'], equals: 'TRIAL_BOOKED' } },
    });
    const won = await prisma.lead.count({ where: { deletedAt: null, assignedToId: actor.id, status: 'WON', convertedAt: today } });

    return { plan: { overdueFollowUps, todayFollowUps, trialsToday, newUntouched }, done: { calls, trialsBooked, won } };
  },
};
