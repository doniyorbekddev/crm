import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, ClipboardCheck, HandHeart, ShieldAlert, Siren, Snowflake, TrendingDown } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { PageHeader } from '@/components/PageHeader';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { Checkbox } from '@/components/ui/Checkbox';
import { DataTable } from '@/components/ui/DataTable';
import { ErrorState } from '@/components/ui/ErrorState';
import { StatCard } from '@/components/ui/StatCard';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { Tab, TabList, Tabs } from '@/components/ui/Tabs';
import { TableSkeleton } from '@/components/ui/Table';
import { usePermission } from '@/hooks/usePermission';
import { cn } from '@/lib/cn';
import { queryKeys } from '@/lib/queryKeys';
import { studentsService } from '@/services/students.service';
import type { ChurnMonth, LeaveRow, RetentionRow } from '@/types/student';
import { periodKeyLabel } from '@/utils/billingLabels';
import { formatDate, formatDateTime, formatNumber, formatPhone } from '@/utils/format';
import { PERMISSIONS } from '@/utils/permissionKeys';
import { RetentionActionModal } from './retention/RetentionActionModal';
import { ReturnDateModal } from './retention/ReturnDateModal';

type TabKey = 'risk' | 'leaves' | 'churn';

/** Oylik chiqib ketish maqsadi (CRM 5.0 yo'l xaritasi): 5% dan oshmasin */
const CHURN_TARGET = 5;

function SignalChips({ row }: { row: RetentionRow }) {
  const active = row.signals.filter((signal) => signal.active);
  if (active.length === 0) return <span className="text-fg-subtle">—</span>;
  return (
    <div className="flex max-w-72 flex-wrap gap-1">
      {active.map((signal) => (
        <Badge key={signal.key} tone="danger" title={signal.hint}>
          {signal.label}: {signal.value}
        </Badge>
      ))}
    </div>
  );
}

function contactOf(student: { phone: string | null; parentPhone: string | null }) {
  return (
    <span className="whitespace-nowrap text-caption text-fg-muted">
      {student.parentPhone && <span className="block">ota-ona: {formatPhone(student.parentPhone)}</span>}
      {student.phone && <span className="block">{formatPhone(student.phone)}</span>}
      {!student.phone && !student.parentPhone && '—'}
    </span>
  );
}

function StudentCell({ student, group }: { student: RetentionRow['student']; group: RetentionRow['group'] }) {
  return (
    <>
      <Link to={`/students/${student.id}`} className="focus-ring rounded-sm font-medium text-fg hover:underline">
        {student.name}
      </Link>
      <p className="text-caption text-fg-subtle">
        <span className="font-mono">{student.code}</span>
        {group && ` · ${group.name}`}
      </p>
    </>
  );
}

function ChurnCard() {
  const churnQuery = useQuery({ queryKey: queryKeys.students.churn(6), queryFn: () => studentsService.churn(6) });
  const months = churnQuery.data ?? [];
  const last = months.length > 1 ? months[months.length - 2] : undefined;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Oylik chiqib ketish</CardTitle>
        <span className="text-caption text-fg-muted">Maqsad: {CHURN_TARGET}% dan oshmasin</span>
      </CardHeader>
      <CardContent>
        {churnQuery.isPending ? (
          <TableSkeleton rows={4} columns={5} />
        ) : churnQuery.isError ? (
          <ErrorState error={churnQuery.error} onRetry={() => void churnQuery.refetch()} />
        ) : (
          <>
            {last && (
              <p className="mb-3 text-body text-fg-muted">
                {`${periodKeyLabel(last.month)}: ${formatNumber(last.activeAtStart)} faol o‘quvchidan ${formatNumber(last.left)} tasi to‘xtatdi`}
                {last.rate !== null && ` (${last.rate}%)`}.
              </p>
            )}
            <DataTable<ChurnMonth>
              bare
              label="Oylik chiqib ketish"
              rows={[...months].reverse()}
              rowKey={(row) => row.month}
              mobileLayout="cards"
              columns={[
                { key: 'month', label: 'Oy', cell: (row) => periodKeyLabel(row.month) },
                { key: 'active', label: 'Oy boshida faol', align: 'right', cell: (row) => formatNumber(row.activeAtStart) },
                {
                  key: 'left',
                  label: 'To‘xtatgan',
                  align: 'right',
                  cell: (row) => (
                    <>
                      <span className="tabular-nums">{formatNumber(row.left)}</span>
                      {row.left > 0 && <p className="text-caption text-fg-subtle">{`muzlatgan ${row.frozen} · ketgan ${row.dropped}`}</p>}
                    </>
                  ),
                },
                { key: 'returned', label: 'Qaytgan', align: 'right', cell: (row) => formatNumber(row.returned) },
                {
                  key: 'rate',
                  label: 'Chiqib ketish',
                  align: 'right',
                  cell: (row) => (
                    <span className={cn('tabular-nums font-medium', row.rate === null ? 'text-fg-subtle' : row.rate > CHURN_TARGET ? 'text-danger' : 'text-success')}>
                      {row.rate === null ? '—' : `${row.rate}%`}
                    </span>
                  ),
                },
                {
                  key: 'reasons',
                  label: 'Sabablar',
                  cell: (row) =>
                    row.reasons.length === 0 ? (
                      <span className="text-fg-subtle">—</span>
                    ) : (
                      <span className="text-caption text-fg-muted">{row.reasons.map((reason) => `${reason.label} — ${reason.count}`).join('; ')}</span>
                    ),
                },
              ]}
            />
          </>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * Xavfdagi o'quvchilar (CRM 5.0, 3-bosqich): har dushanba o'qituvchi va administratorga ro'yxat keladi —
 * har bir kritik/xavfdagi o'quvchi bilan gaplashib, chora yoziladi. Muzlatilganlar qaytish kuni bilan.
 */
export default function RetentionPage() {
  const queryClient = useQueryClient();
  const canManage = usePermission(PERMISSIONS.STUDENT_MANAGE);
  const [tab, setTab] = useState<TabKey>('risk');
  const [pending, setPending] = useState(false);
  const [actionFor, setActionFor] = useState<{ id: string; name: string } | null>(null);
  const [returnFor, setReturnFor] = useState<LeaveRow | null>(null);

  const listQuery = useQuery({ queryKey: queryKeys.students.retention(pending), queryFn: () => studentsService.retention({ pending }) });
  const data = listQuery.data;
  const totals = data?.totals;

  const refresh = () => void queryClient.invalidateQueries({ queryKey: queryKeys.students.all });

  return (
    <>
      <PageHeader
        title="Xavfdagi o‘quvchilar"
        description="Har dushanba: kritik va xavf ostidagi har bir o‘quvchi bilan gaplashing va chorani yozing. Daraja 3 signaldan: ketma-ket kelmaslik, to‘lov kechikishi, baho tushishi."
      />

      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard title="Kritik" value={totals ? formatNumber(totals.critical) : '—'} icon={Siren} tone="danger" description="2 ta signal yoki 4+ dars kelmagan" />
        <StatCard title="Xavf ostida" value={totals ? formatNumber(totals.atRisk) : '—'} icon={ShieldAlert} tone="warning" description="Dars yoki baho signali" />
        <StatCard
          title="Bu hafta chora yozilmagan"
          value={totals ? formatNumber(totals.pending) : '—'}
          icon={ClipboardCheck}
          tone={totals && totals.pending > 0 ? 'warning' : 'success'}
          description={data ? `${formatDate(data.weekStart)} dan beri` : undefined}
        />
        <StatCard
          title="Muzlatilgan"
          value={totals ? formatNumber(totals.frozen) : '—'}
          icon={Snowflake}
          tone="info"
          description={totals ? `qaytish kuni kelgan: ${totals.returnDue} · sanasiz: ${totals.withoutReturnDate}` : undefined}
        />
      </div>

      <Tabs value={tab} onValueChange={(value) => setTab(value as TabKey)} panels={false} className="mb-4">
        <TabList label="Bo‘limlar">
          <Tab value="risk" icon={<ShieldAlert className="size-4" aria-hidden />}>
            Xavfdagilar
          </Tab>
          <Tab value="leaves" icon={<Snowflake className="size-4" aria-hidden />}>
            Muzlatilgan va ketganlar
          </Tab>
          {canManage && (
            <Tab value="churn" icon={<TrendingDown className="size-4" aria-hidden />}>
              Chiqib ketish
            </Tab>
          )}
        </TabList>
      </Tabs>

      {tab === 'churn' && canManage ? (
        <ChurnCard />
      ) : listQuery.isError ? (
        <ErrorState error={listQuery.error} retrying={listQuery.isFetching} onRetry={() => void listQuery.refetch()} />
      ) : tab === 'risk' ? (
        <Card>
          <div className="flex flex-wrap items-center gap-3 border-b border-border p-3">
            <Checkbox label="Faqat bu hafta chora yozilmaganlar" checked={pending} onChange={(event) => setPending(event.target.checked)} />
          </div>
          <DataTable<RetentionRow>
            bare
            label="Xavfdagi o‘quvchilar"
            rows={data?.items}
            loading={listQuery.isPending}
            rowKey={(row) => row.student.id}
            mobileLayout="cards"
            empty={{
              icon: HandHeart,
              title: pending ? 'Hammasi bilan gaplashilgan' : 'Xavfdagi o‘quvchi yo‘q',
              description: pending ? 'Bu hafta barcha xavfdagi o‘quvchilar uchun chora yozilgan.' : 'Kritik yoki xavf ostidagi o‘quvchi topilmadi.',
            }}
            columns={[
              { key: 'student', label: 'O‘quvchi', required: true, cell: (row) => <StudentCell student={row.student} group={row.group} /> },
              { key: 'level', label: 'Daraja', cell: (row) => <StatusBadge kind="risk" status={row.riskLevel} /> },
              { key: 'signals', label: 'Signallar', cell: (row) => <SignalChips row={row} /> },
              { key: 'teacher', label: 'O‘qituvchi', cell: (row) => row.teacher?.name ?? <span className="text-fg-subtle">—</span> },
              { key: 'contact', label: 'Telefon', cell: (row) => contactOf(row.student) },
              {
                key: 'action',
                label: 'Oxirgi chora',
                cell: (row) =>
                  row.lastAction ? (
                    <>
                      <span className={cn('text-body', row.actedThisWeek ? 'text-fg' : 'text-fg-muted')}>{row.lastAction.label}</span>
                      <p className="text-caption text-fg-subtle">
                        {formatDateTime(row.lastAction.createdAt)}
                        {row.lastAction.user && ` · ${row.lastAction.user.name}`}
                      </p>
                      {!row.actedThisWeek && (
                        <Badge tone="warning" className="mt-1">
                          bu hafta yozilmagan
                        </Badge>
                      )}
                    </>
                  ) : (
                    <Badge tone="warning">chora yozilmagan</Badge>
                  ),
              },
              {
                key: 'do',
                label: 'Amal',
                stopRowClick: true,
                cell: (row) => (
                  <Button size="sm" variant={row.actedThisWeek ? 'secondary' : 'primary'} onClick={() => setActionFor({ id: row.student.id, name: row.student.name })}>
                    Chora yozish
                  </Button>
                ),
              },
            ]}
          />
        </Card>
      ) : (
        <Card>
          <DataTable<LeaveRow>
            bare
            label="Muzlatilgan va ketgan o‘quvchilar"
            rows={data?.leaves}
            loading={listQuery.isPending}
            rowKey={(row) => row.student.id}
            mobileLayout="cards"
            empty={{ icon: Snowflake, title: 'Muzlatilgan o‘quvchi yo‘q' }}
            columns={[
              { key: 'student', label: 'O‘quvchi', required: true, cell: (row) => <StudentCell student={row.student} group={row.group} /> },
              { key: 'status', label: 'Holat', cell: (row) => <StatusBadge kind="student" status={row.student.status} /> },
              { key: 'reason', label: 'Sabab', cell: (row) => row.reasonLabel ?? <span className="text-fg-subtle">yozilmagan</span> },
              { key: 'since', label: 'Qachondan', cell: (row) => (row.since ? formatDate(row.since) : '—') },
              {
                key: 'return',
                label: 'Qaytish kuni',
                cell: (row) =>
                  row.expectedReturnAt ? (
                    <span className="inline-flex flex-wrap items-center gap-1.5">
                      {formatDate(row.expectedReturnAt)}
                      {row.returnDue && <Badge tone="danger">kun keldi</Badge>}
                    </span>
                  ) : (
                    <Badge tone="warning">belgilanmagan</Badge>
                  ),
              },
              { key: 'contact', label: 'Telefon', cell: (row) => contactOf(row.student) },
              ...(canManage
                ? [
                    {
                      key: 'do',
                      label: 'Amal',
                      stopRowClick: true,
                      cell: (row: LeaveRow) => (
                        <Button size="sm" variant="secondary" leftIcon={<CalendarClock className="size-4" aria-hidden />} onClick={() => setReturnFor(row)}>
                          Qaytish kuni
                        </Button>
                      ),
                    },
                  ]
                : []),
            ]}
          />
        </Card>
      )}

      {actionFor && <RetentionActionModal student={actionFor} onClose={() => setActionFor(null)} />}
      {returnFor && (
        <ReturnDateModal
          student={{ id: returnFor.student.id, name: returnFor.student.name, expectedReturnAt: returnFor.expectedReturnAt }}
          onClose={() => setReturnFor(null)}
          onSaved={() => {
            setReturnFor(null);
            refresh();
          }}
        />
      )}
    </>
  );
}
