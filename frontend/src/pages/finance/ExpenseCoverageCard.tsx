import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Badge } from '@/components/ui/Badge';
import type { BadgeTone } from '@/components/ui/Badge';
import { Card, CardHeader, CardTitle } from '@/components/ui/Card';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';
import { usePermission } from '@/hooks/usePermission';
import { queryKeys } from '@/lib/queryKeys';
import { financeService } from '@/services/finance.service';
import type { ExpenseCoverage, ExpenseCoverageItem } from '@/types/finance';
import { formatMoney } from '@/utils/format';
import { PERMISSIONS } from '@/utils/permissionKeys';

function itemBadge(item: ExpenseCoverageItem, current: boolean): { tone: BadgeTone; label: string } {
  if (item.status === 'recorded') return { tone: 'success', label: `Yozilgan · ${formatMoney(item.amount)}` };
  if (item.status === 'planned') return { tone: 'info', label: item.amount > 0 ? `Rejada · ${formatMoney(item.amount)}` : 'Takroriy — oy boshida yoziladi' };
  return current ? { tone: 'warning', label: 'Hali yozilmagan' } : { tone: 'danger', label: 'Yozilmagan' };
}

function salaryBadge(salary: ExpenseCoverage['salary'], current: boolean): { tone: BadgeTone; label: string } {
  switch (salary.status) {
    case 'paid':
      return { tone: 'success', label: `To‘langan · ${formatMoney(salary.paid)}` };
    case 'partial':
      return { tone: 'warning', label: `Qisman · ${formatMoney(salary.paid)} / ${formatMoney(salary.calculated)}` };
    case 'unpaid':
      return { tone: 'danger', label: `To‘lanmagan · ${formatMoney(salary.calculated)}` };
    default:
      return { tone: 'neutral', label: current ? 'Oy oxirida hisoblanadi' : 'Hisoblanmagan' };
  }
}

/**
 * Oy xarajatlari to'liqligi (CRM 5.0, 4-bosqich): ijara, kommunal, internet, reklama va maosh to'lovi CRM'da yozilganmi.
 * Yozilmagan doimiy xarajat foydani haqiqatdan katta ko'rsatadi.
 */
export function ExpenseCoverageCard({ month }: { month: string | null }) {
  const canExpenses = usePermission(PERMISSIONS.EXPENSE_VIEW);
  const canSalaries = usePermission(PERMISSIONS.SALARY_VIEW);
  const query = useQuery({
    queryKey: queryKeys.finance.expenseCoverage(month),
    queryFn: () => financeService.expenseCoverage(month ?? undefined),
  });

  if (query.isPending) return <Skeleton className="h-40 w-full rounded-card" />;
  if (query.isError) return <ErrorState error={query.error} retrying={query.isFetching} onRetry={() => void query.refetch()} />;

  const data = query.data;
  const salary = salaryBadge(data.salary, data.current);
  return (
    <Card className="min-w-0">
      <CardHeader className="flex flex-wrap items-center justify-between gap-2">
        <CardTitle>Xarajatlar to‘liqligi — {data.label}</CardTitle>
        <Badge tone={data.complete ? 'success' : data.current ? 'warning' : 'danger'}>
          {data.complete ? 'Hammasi yozilgan' : `${data.missing} ta modda yozilmagan`}
        </Badge>
      </CardHeader>
      <ul className="divide-y divide-border" aria-label="Doimiy xarajat moddalari">
        {data.items.map((item) => {
          const badge = itemBadge(item, data.current);
          return (
            <li key={item.key} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
              <div className="min-w-0">
                <p className="text-body text-fg">{item.name}</p>
                {item.status === 'missing' && item.previousAmount > 0 && (
                  <p className="text-caption text-fg-muted">O‘tgan oy: {formatMoney(item.previousAmount)}</p>
                )}
                {item.recurring && item.status !== 'planned' && <p className="text-caption text-fg-muted">Takroriy xarajat sozlangan</p>}
              </div>
              <Badge tone={badge.tone}>{badge.label}</Badge>
            </li>
          );
        })}
        <li className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
          <div className="min-w-0">
            <p className="text-body text-fg">Maosh to‘lovi</p>
            {data.salary.status === 'partial' && <p className="text-caption text-fg-muted">Qolgan: {formatMoney(data.salary.remaining)}</p>}
          </div>
          <Badge tone={salary.tone}>{salary.label}</Badge>
        </li>
      </ul>
      <div className="space-y-1.5 border-t border-border px-4 py-2.5 text-caption text-fg-muted">
        {!data.complete && (
          <p>
            Yozilmagan xarajat foydani haqiqatdan katta ko‘rsatadi. Har oy takrorlanadigan ijara, kommunal va internetni bir marta takroriy
            xarajat qilib sozlang — keyin har oy o‘zi yoziladi.
          </p>
        )}
        {data.unpaidSalaryTotal > 0 && (
          <p className="text-warning">
            CRM’da to‘lanmagan maosh qoldig‘i: {formatMoney(data.unpaidSalaryTotal)}. Maosh naqd berilgan bo‘lsa ham, Maoshlar bo‘limida to‘lovni
            yozing — aks holda foyda-zararda maosh xarajati ko‘rinmaydi.
          </p>
        )}
        {(canExpenses || canSalaries) && (
          <p className="flex flex-wrap gap-x-4 gap-y-1">
            {canExpenses && (
              <Link to="/expenses" className="focus-ring rounded-sm font-medium text-primary hover:underline">
                Xarajat yozish va takroriy xarajatlar →
              </Link>
            )}
            {canSalaries && (
              <Link to="/salaries" className="focus-ring rounded-sm font-medium text-primary hover:underline">
                Maoshlar →
              </Link>
            )}
          </p>
        )}
      </div>
    </Card>
  );
}
