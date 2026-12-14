import { useQuery } from '@tanstack/react-query';
import { queryKeys } from '@/lib/queryKeys';
import { cn } from '@/lib/cn';
import { leadsService } from '@/services/leads.service';
import type { LeadFilterState } from './LeadFiltersBar';

interface TodayPlanProps {
  /** Reja bandini bosganda ro'yxat filtri */
  onFilter: (patch: Partial<LeadFilterState>) => void;
}

function Item({ label, value, tone = 'default', onClick }: { label: string; value: number; tone?: 'default' | 'danger' | 'good'; onClick?: () => void }) {
  const body = (
    <>
      <span
        className={cn(
          'text-h4 font-semibold tabular-nums',
          tone === 'danger' && value > 0 ? 'text-danger' : tone === 'good' && value > 0 ? 'text-success' : 'text-fg',
        )}
      >
        {value}
      </span>
      <span className="text-caption text-fg-muted">{label}</span>
    </>
  );
  return onClick ? (
    <button type="button" onClick={onClick} className="focus-ring flex flex-col items-start rounded-control px-2 py-1 text-left hover:bg-surface-muted">
      {body}
    </button>
  ) : (
    <div className="flex flex-col items-start px-2 py-1">{body}</div>
  );
}

/** Sotuvchining bugungi rejasi va natijasi — lidlar ro'yxati tepasida */
export function TodayPlan({ onFilter }: TodayPlanProps) {
  const query = useQuery({ queryKey: queryKeys.leads.today, queryFn: leadsService.today, staleTime: 30_000 });
  if (!query.data) return null;
  const { plan, done } = query.data;

  return (
    <section aria-label="Bugungi reja" className="mb-4 flex flex-wrap items-stretch gap-x-6 gap-y-2 rounded-card border border-border bg-surface px-3 py-2">
      <div className="flex flex-wrap items-center gap-1">
        <span className="mr-2 text-label font-medium text-fg">Bugun qilish kerak</span>
        <Item label="kechikkan" value={plan.overdueFollowUps} tone="danger" onClick={() => onFilter({ followUp: 'overdue', assignedTo: 'me' })} />
        <Item label="bugungi follow-up" value={plan.todayFollowUps} onClick={() => onFilter({ followUp: 'today', assignedTo: 'me' })} />
        <Item label="sinov darsi" value={plan.trialsToday} onClick={() => onFilter({ followUp: 'today', assignedTo: 'me' })} />
        <Item label="yangi, aloqasiz" value={plan.newUntouched} onClick={() => onFilter({ followUp: '', assignedTo: 'me' })} />
      </div>
      <div className="flex flex-wrap items-center gap-1 border-border sm:border-l sm:pl-4">
        <span className="mr-2 text-label font-medium text-fg">Bugun qilindi</span>
        <Item label="qo‘ng‘iroq" value={done.calls} />
        <Item label="sinovga yozildi" value={done.trialsBooked} tone="good" />
        <Item label="sotildi" value={done.won} tone="good" />
      </div>
    </section>
  );
}
