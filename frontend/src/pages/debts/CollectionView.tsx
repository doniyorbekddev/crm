import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { HandCoins, MessageSquarePlus, Phone } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { DataTable } from '@/components/ui/DataTable';
import type { DataTableColumn } from '@/components/ui/DataTable';
import { SearchInput } from '@/components/ui/SearchInput';
import { StatCard } from '@/components/ui/StatCard';
import { Tab, TabList, Tabs } from '@/components/ui/Tabs';
import { useDebounce } from '@/hooks/useDebounce';
import { useTableDensity } from '@/hooks/useTableDensity';
import { queryKeys } from '@/lib/queryKeys';
import { collectionService } from '@/services/collection.service';
import type { CollectionBucket, CollectionParams, CollectionRow } from '@/types/collection';
import {
  COLLECTION_BUCKET_HINTS,
  COLLECTION_BUCKET_LABELS,
  COLLECTION_RESULT_LABELS,
  COLLECTION_RESULT_TONES,
  PRIMARY_BUCKET_BADGES,
  PROMISE_STATUS_LABELS,
} from '@/utils/collectionLabels';
import { formatDate, formatMoney, formatNumber, formatPhone, formatRelativeTime } from '@/utils/format';
import { CollectionContactModal } from './CollectionContactModal';
import { useBillingRowActions } from './useBillingRowActions';

const PAGE_SIZE = 25;
const BUCKETS = Object.keys(COLLECTION_BUCKET_LABELS) as CollectionBucket[];
/** Ko'payishi yomon bo'lgan bo'limlar — son qizil */
const DANGER_BUCKETS: ReadonlySet<CollectionBucket> = new Set(['today', 'broken']);

/**
 * Kassa ishi: "bugun kim bilan gaplashish kerak" ro'yxati. Har qatorda qo'ng'iroq raqami, qarz, oxirgi aloqa
 * va va'da holati; "Natija" — bir bosishda natija, va'da sanasi yoki keyingi aloqa kuni.
 */
export function CollectionView() {
  const queryClient = useQueryClient();
  const [bucket, setBucket] = useState<CollectionBucket>('today');
  const [searchInput, setSearchInput] = useState('');
  const search = useDebounce(searchInput.trim(), 400);
  const [page, setPage] = useState(1);
  const [contactFor, setContactFor] = useState<CollectionRow | null>(null);
  const { actions, modals } = useBillingRowActions();
  const density = useTableDensity();

  const filter = search ? { search } : {};
  const params: CollectionParams = { bucket, ...filter, page, limit: PAGE_SIZE };
  const query = useQuery({ queryKey: queryKeys.debts.collection(params), queryFn: () => collectionService.worklist(params), placeholderData: keepPreviousData });
  const summary = useQuery({ queryKey: queryKeys.debts.collectionSummary(filter), queryFn: () => collectionService.summary(filter), placeholderData: keepPreviousData });
  const totals = summary.data;

  const columns: Array<DataTableColumn<CollectionRow>> = [
    {
      key: 'student',
      label: 'O‘quvchi',
      required: true,
      cell: (row) => (
        <>
          <Link to={`/students/${row.student.id}`} className="focus-ring rounded-sm font-medium text-fg hover:text-primary hover:underline">
            {row.student.firstName} {row.student.lastName}
          </Link>
          <p className="text-caption text-fg-muted">
            {row.student.code} · {row.student.group?.name ?? row.student.course.name}
            {row.student.status === 'FROZEN' && ' · muzlatilgan'}
          </p>
        </>
      ),
    },
    {
      key: 'phones',
      label: 'Telefon',
      cell: (row) => (
        <div className="space-y-0.5 text-caption whitespace-nowrap">
          {row.student.parentPhone ? (
            <a href={`tel:${row.student.parentPhone}`} className="flex items-center gap-1 font-medium text-primary hover:underline">
              <Phone className="size-3 shrink-0" aria-hidden />
              Ota-ona: {formatPhone(row.student.parentPhone)}
            </a>
          ) : (
            <span className="block text-warning">Ota-ona raqami yo‘q</span>
          )}
          {row.student.phone && (
            <a href={`tel:${row.student.phone}`} className="flex items-center gap-1 text-fg-muted hover:text-primary">
              <Phone className="size-3 shrink-0" aria-hidden />
              {formatPhone(row.student.phone)}
            </a>
          )}
        </div>
      ),
    },
    {
      key: 'amount',
      label: 'Summa',
      align: 'right',
      tdClassName: 'whitespace-nowrap',
      cell: (row) => (
        <>
          {row.overdueAmount > 0 && (
            <p className="font-medium text-danger">
              {formatMoney(row.overdueAmount)}
              <span className="block text-caption font-normal">{row.overdueDays} kun kechikdi</span>
            </p>
          )}
          {row.dueTodayAmount > 0 && <p className="text-warning">Bugun: {formatMoney(row.dueTodayAmount)}</p>}
          {row.dueSoonAmount > 0 && row.dueSoonDate && (
            <p className="text-caption text-fg-muted">
              {formatDate(row.dueSoonDate)}: {formatMoney(row.dueSoonAmount)}
            </p>
          )}
        </>
      ),
    },
    {
      key: 'status',
      label: 'Holat',
      cell: (row) => <RowStatus row={row} />,
    },
    {
      key: 'actions',
      label: 'Amallar',
      header: <span className="sr-only">Amallar</span>,
      fixed: true,
      tdClassName: 'text-right',
      cell: (row) => (
        <div className="flex justify-end gap-1">
          <Button size="sm" leftIcon={<MessageSquarePlus className="size-4" aria-hidden />} onClick={() => setContactFor(row)}>
            Natija
          </Button>
          {actions(row.student.id, true)}
        </div>
      ),
    },
  ];

  return (
    <>
      <div className="mb-4 grid grid-cols-2 gap-3 xl:grid-cols-4">
        <StatCard
          size="sm"
          loading={summary.isPending}
          title="Bugun tushdi"
          value={formatMoney(totals?.collectedToday.amount ?? 0)}
          valueTone={(totals?.collectedToday.amount ?? 0) > 0 ? 'success' : 'default'}
          description={`${formatNumber(totals?.collectedToday.count ?? 0)} ta to‘lov`}
        />
        <StatCard
          size="sm"
          loading={summary.isPending}
          title="Bugungi ish"
          value={`${formatNumber(totals?.buckets.today.students ?? 0)} ta`}
          valueTone={(totals?.buckets.today.students ?? 0) > 0 ? 'danger' : 'default'}
          description={`${formatMoney(totals?.buckets.today.amount ?? 0)} undirilishi kerak`}
        />
        <StatCard
          size="sm"
          loading={summary.isPending}
          title="Bugun va’da qilingan"
          value={formatMoney(totals?.promisedTodayAmount ?? 0)}
          description={`Buzilgan va’da: ${formatNumber(totals?.buckets.broken.students ?? 0)} ta`}
        />
        <StatCard size="sm" loading={summary.isPending} title="Bugungi aloqalar" value={formatNumber(totals?.contactsToday ?? 0)} description="Yozilgan qo‘ng‘iroq va uchrashuvlar" />
      </div>

      <Tabs
        value={bucket}
        onValueChange={(next) => {
          setBucket(next as CollectionBucket);
          setPage(1);
        }}
        variant="pill"
        panels={false}
      >
        <TabList label="Kassa ishi bo‘limlari" className="mb-2">
          {BUCKETS.map((key) => (
            <Tab key={key} value={key} {...(totals ? { count: totals.buckets[key].students } : {})} countTone={DANGER_BUCKETS.has(key) ? 'danger' : 'default'}>
              {COLLECTION_BUCKET_LABELS[key]}
            </Tab>
          ))}
        </TabList>
      </Tabs>
      <p className="mb-4 text-caption text-fg-muted">{COLLECTION_BUCKET_HINTS[bucket]}</p>

      <DataTable
        label={COLLECTION_BUCKET_LABELS[bucket]}
        columns={columns}
        rows={query.data?.items}
        rowKey={(row) => row.student.id}
        loading={query.isPending}
        error={query.error}
        onRetry={() => void query.refetch()}
        retrying={query.isFetching}
        stale={query.isPlaceholderData}
        empty={{ icon: HandCoins, title: 'Bu bo‘limda hech kim yo‘q', description: bucket === 'today' ? 'Bugungi ish tugadi' : 'Boshqa bo‘limni tanlang' }}
        toolbar={
          <SearchInput
            value={searchInput}
            onChange={(value) => {
              setSearchInput(value);
              setPage(1);
            }}
            placeholder="Ism, telefon yoki ST-raqam"
            className="sm:max-w-xs"
          />
        }
        {...density}
        mobileLayout="cards"
        {...(query.data
          ? {
              pagination: {
                page: query.data.meta.page,
                totalPages: query.data.meta.totalPages,
                total: query.data.meta.total,
                limit: query.data.meta.limit,
                onPageChange: setPage,
                disabled: query.isFetching,
              },
            }
          : {})}
      />
      {contactFor && (
        <CollectionContactModal
          row={contactFor}
          onClose={() => setContactFor(null)}
          onSaved={() => {
            setContactFor(null);
            void queryClient.invalidateQueries({ queryKey: queryKeys.debts.all });
          }}
        />
      )}
      {modals}
    </>
  );
}

function RowStatus({ row }: { row: CollectionRow }) {
  const badge = PRIMARY_BUCKET_BADGES[row.bucket];
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap gap-1">
        <Badge tone={badge.tone}>{badge.label}</Badge>
        {row.contactedToday && <Badge tone="success">Bugun bog‘lanildi</Badge>}
      </div>
      {row.promise && (
        <p className="text-caption text-fg">
          Va’da: {formatDate(row.promise.date)}
          {row.promise.amount !== null && ` · ${formatMoney(row.promise.amount)}`} — {PROMISE_STATUS_LABELS[row.promise.status]}
          {row.promise.paidSince > 0 && row.promise.status !== 'kept' && ` (to‘landi ${formatMoney(row.promise.paidSince)})`}
        </p>
      )}
      {row.lastContact && (
        <p className="text-caption text-fg-muted">
          <Badge tone={COLLECTION_RESULT_TONES[row.lastContact.result]} className="mr-1">
            {COLLECTION_RESULT_LABELS[row.lastContact.result]}
          </Badge>
          {formatRelativeTime(row.lastContact.createdAt)}
          {row.lastContact.by && ` · ${row.lastContact.by.firstName}`}
          {row.lastContact.nextContactDate && ` · keyingi: ${formatDate(row.lastContact.nextContactDate)}`}
        </p>
      )}
    </div>
  );
}
