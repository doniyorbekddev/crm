import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ShieldAlert, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { Badge } from '@/components/ui/Badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';
import { cn } from '@/lib/cn';
import { queryKeys } from '@/lib/queryKeys';
import { studentsService } from '@/services/students.service';
import type { RiskFactor, RiskSignal } from '@/types/student';
import { formatDateTime } from '@/utils/format';
import { RISK_LEVEL_LABELS, RISK_LEVEL_TONES } from '@/utils/studentLabels';

/** Signal balliga qarab rang: past ball — qizil chiziq */
function barTone(score: number): string {
  if (score >= 80) return 'bg-chart-positive';
  if (score >= 60) return 'bg-chart-brand';
  if (score >= 40) return 'bg-chart-warning';
  return 'bg-chart-negative';
}

function FactorRow({ factor }: { factor: RiskFactor }) {
  const hasScore = factor.score !== null;
  return (
    <li className="flex items-center gap-3 py-2">
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <span className="truncate text-body text-fg">{factor.label}</span>
          <span className={cn('shrink-0 text-body tabular-nums', hasScore ? 'text-fg' : 'text-fg-subtle')}>{factor.value}</span>
        </div>
        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-muted">
          {hasScore && <div className={cn('h-full rounded-full', barTone(factor.score!))} style={{ width: `${factor.score}%` }} />}
        </div>
        <p className="mt-1 text-caption text-fg-subtle">{hasScore ? factor.hint : `${factor.hint} — ma’lumot yo‘q`}</p>
      </div>
      <span className="w-10 shrink-0 text-right text-caption tabular-nums text-fg-muted">{hasScore ? factor.score : '—'}</span>
    </li>
  );
}

/** Darajani belgilovchi signal: faol — qizil, ma'lumot yo'q — xira */
function SignalTile({ signal }: { signal: RiskSignal }) {
  return (
    <li
      className={cn(
        'rounded-control border px-3 py-2',
        signal.active ? 'border-danger-border bg-danger-subtle' : 'border-border bg-surface',
      )}
      title={signal.hint}
    >
      <p className={cn('text-caption', signal.active ? 'text-danger' : 'text-fg-muted')}>{signal.label}</p>
      <p className={cn('text-body font-medium tabular-nums', signal.active ? 'text-danger' : signal.hasData ? 'text-fg' : 'text-fg-subtle')}>
        {signal.hasData ? signal.value : 'ma’lumot yo‘q'}
      </p>
    </li>
  );
}

/**
 * O'quvchining ketib qolish xavfi. Holat (o'qimoqda / muzlatilgan) bilan aralashtirilmaydi —
 * bu alohida o'lchov: o'quvchi bir vaqtda "Faol" va "Kritik" bo'lishi mumkin.
 */
export function RiskCard({ studentId }: { studentId: string }) {
  const riskQuery = useQuery({
    queryKey: queryKeys.students.risk(studentId),
    queryFn: () => studentsService.risk(studentId),
  });
  const [showFactors, setShowFactors] = useState(false);
  const factors = riskQuery.data?.factors ?? [];
  const signals = riskQuery.data?.signals ?? [];
  const activeSignals = signals.filter((signal) => signal.active).length;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Ketib qolish xavfi</CardTitle>
        {riskQuery.data?.updatedAt && (
          <span className="text-caption text-fg-muted">{formatDateTime(riskQuery.data.updatedAt)} holatiga</span>
        )}
      </CardHeader>
      <CardContent>
        {riskQuery.isPending ? (
          <div className="space-y-2">
            <Skeleton className="h-10 w-40" />
            <Skeleton className="h-24 w-full" />
          </div>
        ) : riskQuery.isError ? (
          <ErrorState error={riskQuery.error} onRetry={() => void riskQuery.refetch()} />
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-3">
              {riskQuery.data.riskLevel ? (
                <>
                  <span
                    className={cn(
                      'flex h-12 w-12 items-center justify-center rounded-full',
                      riskQuery.data.riskLevel === 'HEALTHY'
                        ? 'bg-success-subtle text-success'
                        : 'bg-danger-subtle text-danger',
                    )}
                  >
                    {riskQuery.data.riskLevel === 'HEALTHY' ? <ShieldCheck size={22} /> : <ShieldAlert size={22} />}
                  </span>
                  <div>
                    <div className="flex items-center gap-2">
                      <Badge tone={RISK_LEVEL_TONES[riskQuery.data.riskLevel]}>{RISK_LEVEL_LABELS[riskQuery.data.riskLevel]}</Badge>
                      <span className="text-caption text-fg-muted">
                        {activeSignals > 0 ? `${activeSignals} ta signal` : 'signal yo‘q'}
                      </span>
                    </div>
                    <p className="mt-1 text-caption text-fg-muted">
                      {riskQuery.data.healthScore !== null
                        ? `Umumiy ko‘rsatkich: ${riskQuery.data.healthScore} / 100`
                        : 'Umumiy ko‘rsatkich hisoblanmagan'}
                    </p>
                  </div>
                </>
              ) : (
                <p className="text-body text-fg-muted">
                  Baho uchun yetarli ma’lumot yo‘q — davomat, uy vazifasi yoki to‘lov tarixi to‘planishi kerak.
                </p>
              )}
            </div>

            {signals.length > 0 && (
              <ul className="mt-4 grid gap-2 sm:grid-cols-3" aria-label="Xavf signallari">
                {signals.map((signal) => (
                  <SignalTile key={signal.key} signal={signal} />
                ))}
              </ul>
            )}
            <p className="mt-2 text-caption text-fg-subtle">
              Kritik — 2 ta signal birga yoki ketma-ket 4+ dars kelmagan; xavf ostida — dars yoki baho signali; e’tibor — faqat to‘lov kechikkan.
            </p>
            {factors.length > 0 && (
              <button
                type="button"
                onClick={() => setShowFactors((value) => !value)}
                aria-expanded={showFactors}
                className="focus-ring mt-3 inline-flex items-center gap-1 rounded-chip text-caption font-medium text-primary hover:underline"
              >
                <ChevronDown className={cn('size-3.5 transition-transform', showFactors && 'rotate-180')} aria-hidden />
                {showFactors ? 'Batafsilni yashirish' : `Batafsil ko‘rsatkichlar (${factors.length})`}
              </button>
            )}
            {showFactors && (
              <ul className="mt-2 divide-y divide-border">
                {factors.map((factor) => (
                  <FactorRow key={factor.key} factor={factor} />
                ))}
              </ul>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
