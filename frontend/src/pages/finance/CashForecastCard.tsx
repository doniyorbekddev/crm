import { useQuery } from '@tanstack/react-query';
import { Card, CardHeader, CardTitle } from '@/components/ui/Card';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';
import { TBody, TD, TH, THead, TR, Table, TableContainer } from '@/components/ui/Table';
import { cn } from '@/lib/cn';
import { queryKeys } from '@/lib/queryKeys';
import { financeService } from '@/services/finance.service';
import type { CashForecastMonth } from '@/types/finance';
import { formatMoney } from '@/utils/format';

const signedMoney = (value: number) => (value < 0 ? `−${formatMoney(Math.abs(value))}` : formatMoney(Math.abs(value)));

type Line = { label: string; value: (month: CashForecastMonth) => number; kind: 'in' | 'out' | 'total' | 'net' | 'balance'; hint?: string };

/** Keyingi 3 oy pul oqimi prognozi (CRM 5.0, 4-bosqich): to'lov jadvali × yig'ish foizi − kutilayotgan chiqimlar */
export function CashForecastCard() {
  const query = useQuery({ queryKey: queryKeys.finance.forecast, queryFn: financeService.forecast });

  if (query.isPending) return <Skeleton className="h-72 w-full rounded-card" />;
  if (query.isError) return <ErrorState error={query.error} retrying={query.isFetching} onRetry={() => void query.refetch()} />;

  const data = query.data;
  const rate = data.collectionRate ?? 100;
  const lines: Line[] = [
    { label: 'Kutilayotgan tushum', value: (month) => month.expectedInflow, kind: 'in', hint: `to‘lov jadvali × ${rate}%` },
    { label: 'Maosh', value: (month) => month.salaries, kind: 'out' },
    { label: 'Takroriy xarajatlar', value: (month) => month.recurring, kind: 'out' },
    { label: 'Rejadagi xarajatlar', value: (month) => month.planned, kind: 'out' },
    { label: 'Boshqa xarajatlar', value: (month) => month.variable, kind: 'out', hint: 'o‘rtacha' },
    { label: 'Jami chiqim', value: (month) => month.outflow, kind: 'total' },
    { label: 'Sof pul oqimi', value: (month) => month.net, kind: 'net' },
    ...(data.hasAccounts ? [{ label: 'Kassa qoldig‘i (oy oxiri)', value: (month: CashForecastMonth) => month.balance, kind: 'balance' as const }] : []),
  ];
  const firstNegative = data.hasAccounts ? data.months.find((month) => month.balance < 0) : undefined;

  return (
    <Card className="min-w-0">
      <CardHeader className="flex flex-wrap items-center justify-between gap-2">
        <CardTitle>Keyingi 3 oy pul oqimi prognozi</CardTitle>
        <span className={cn('text-caption font-medium', data.totals.net < 0 ? 'text-danger' : 'text-success')}>
          3 oyda sof: {signedMoney(data.totals.net)}
        </span>
      </CardHeader>
      <TableContainer>
        <Table aria-label="Pul oqimi prognozi">
          <THead>
            <tr>
              <TH>Modda</TH>
              {data.months.map((month) => (
                <TH key={month.key} className="text-right">
                  {month.label}
                </TH>
              ))}
            </tr>
          </THead>
          <TBody>
            {lines.map((line) => {
              const emphasized = line.kind === 'total' || line.kind === 'net' || line.kind === 'balance';
              return (
                <TR key={line.label} className={cn(line.kind === 'net' && 'bg-primary-subtle')}>
                  <TD className={cn(emphasized ? 'font-semibold text-fg' : 'pl-8 text-fg-muted')}>
                    {line.label}
                    {line.hint && <span className="ml-1 text-caption text-fg-subtle">({line.hint})</span>}
                  </TD>
                  {data.months.map((month) => {
                    const value = line.value(month);
                    return (
                      <TD
                        key={month.key}
                        className={cn(
                          'text-right whitespace-nowrap tabular-nums',
                          emphasized && 'font-semibold',
                          line.kind === 'in' && 'text-success',
                          line.kind === 'out' && 'text-fg-muted',
                          (line.kind === 'net' || line.kind === 'balance') && (value < 0 ? 'text-danger' : 'text-fg'),
                        )}
                      >
                        {value === 0 && line.kind === 'out' ? '—' : line.kind === 'out' || line.kind === 'total' ? `−${formatMoney(value)}` : signedMoney(value)}
                      </TD>
                    );
                  })}
                </TR>
              );
            })}
          </TBody>
        </Table>
      </TableContainer>
      <div className="space-y-1.5 border-t border-border px-4 py-2.5 text-caption text-fg-muted">
        {firstNegative && <p className="font-medium text-danger">{firstNegative.label} oxirida kassa manfiyga tushishi kutilmoqda — xarajatni kamaytiring yoki qarzlarni yig‘ing.</p>}
        <p>
          {data.collectionRate === null
            ? 'Tushum: faol o‘quvchilarning to‘lov jadvali (oldindan to‘langani ayrilgan); yig‘ish tarixi yo‘q — 100% deb olindi.'
            : `Tushum: faol o‘quvchilarning to‘lov jadvali (oldindan to‘langani ayrilgan) × ${data.collectionRate}% — so‘nggi ${data.collectionBasis.months} oyda jadvaldagi ${formatMoney(data.collectionBasis.charged)} dan ${formatMoney(data.collectionBasis.collected)} tushgan.`}{' '}
          Maosh — so‘nggi {data.salaryBasis.months || 0} oy hisoblangan maosh o‘rtachasi; boshqa xarajatlar — so‘nggi {data.variableBasis.months || 0} oy o‘rtachasi
          (takroriy xarajatlar alohida).
          {!data.hasAccounts && ' Kassa hisoblari ochilmagan — boshlang‘ich qoldiq ko‘rsatilmaydi.'}
        </p>
        {data.unpaidSalaries > 0 && (
          <p className="text-warning">CRM’da to‘lanmagan deb turgan maosh ({formatMoney(data.unpaidSalaries)}) prognozga kirmagan.</p>
        )}
      </div>
    </Card>
  );
}
