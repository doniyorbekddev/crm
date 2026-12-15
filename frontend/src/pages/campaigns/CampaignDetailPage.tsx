import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CheckCircle2, PhoneCall, Sparkles, Users } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { PageHeader } from '@/components/PageHeader';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { DataTable } from '@/components/ui/DataTable';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Pagination } from '@/components/ui/Pagination';
import { SearchInput } from '@/components/ui/SearchInput';
import { Select } from '@/components/ui/Select';
import { Skeleton } from '@/components/ui/Skeleton';
import { StatCard } from '@/components/ui/StatCard';
import { TableSkeleton } from '@/components/ui/Table';
import { useDebounce } from '@/hooks/useDebounce';
import { getErrorMessage } from '@/lib/api';
import { queryKeys } from '@/lib/queryKeys';
import { campaignsService } from '@/services/campaigns.service';
import type { CampaignMember, CampaignMemberFilter, CampaignMembersParams, CampaignSegment } from '@/types/campaign';
import { CAMPAIGN_FILTER_LABELS, CAMPAIGN_RESULT_LABELS, CAMPAIGN_RESULT_TONES, CAMPAIGN_SEGMENT_LABELS, CAMPAIGN_SEGMENT_SHORT } from '@/utils/campaignLabels';
import { formatDate, formatNumber, formatPhone } from '@/utils/format';
import { CampaignResultModal } from './CampaignResultModal';

const PAGE_SIZE = 50;

function PhoneLink({ phone, label }: { phone: string | null; label?: string }) {
  if (!phone) return null;
  return (
    <a href={`tel:${phone}`} className="block whitespace-nowrap text-fg hover:text-primary hover:underline">
      {label && <span className="text-caption text-fg-subtle">{label} </span>}
      {formatPhone(phone)}
    </a>
  );
}

/** Kampaniya: natijalar, xodimlar bo'yicha (rahbar uchun) va qo'ng'iroq ro'yxati */
export default function CampaignDetailPage() {
  const { id = '' } = useParams();
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState<'' | CampaignMemberFilter>('');
  const [segment, setSegment] = useState<'' | CampaignSegment>('');
  const [assignee, setAssignee] = useState('');
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search, 300);
  const [active, setActive] = useState<CampaignMember | null>(null);
  const [closing, setClosing] = useState(false);

  const detailQuery = useQuery({ queryKey: queryKeys.campaigns.detail(id), queryFn: () => campaignsService.get(id), enabled: Boolean(id) });
  const params: CampaignMembersParams = {
    page,
    limit: PAGE_SIZE,
    ...(filter ? { filter } : {}),
    ...(segment ? { segment } : {}),
    ...(assignee ? { assignee } : {}),
    ...(debouncedSearch.trim() ? { search: debouncedSearch.trim() } : {}),
  };
  const membersQuery = useQuery({
    queryKey: queryKeys.campaigns.members(id, params),
    queryFn: () => campaignsService.members(id, params),
    enabled: Boolean(id),
    placeholderData: keepPreviousData,
  });

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.campaigns.all });
    void queryClient.invalidateQueries({ queryKey: queryKeys.leads.all });
  };

  const close = useMutation({
    mutationFn: () => campaignsService.close(id),
    onSuccess: (result) => {
      toast.success(result.message);
      setClosing(false);
      refresh();
    },
    onError: (error) => toast.error(getErrorMessage(error)),
  });

  if (detailQuery.isPending) return <Skeleton className="h-64 w-full rounded-card" />;
  if (detailQuery.isError) return <ErrorState error={detailQuery.error} onRetry={() => void detailQuery.refetch()} />;
  const campaign = detailQuery.data;
  const { stats } = campaign;
  const isActive = campaign.status === 'ACTIVE';
  const resetPage = () => setPage(1);

  return (
    <>
      <PageHeader
        title={campaign.name}
        description={`${formatDate(campaign.startsOn)}${campaign.endsOn ? ` — ${formatDate(campaign.endsOn)}` : ''} · ${campaign.segments.map((key) => CAMPAIGN_SEGMENT_SHORT[key]).join(', ')}`}
        breadcrumb={
          <Link to="/campaigns" className="inline-flex items-center gap-1 text-caption text-fg-muted hover:text-primary">
            <ArrowLeft className="size-3.5" aria-hidden />
            Kampaniyalar
          </Link>
        }
        actions={
          <div className="flex items-center gap-2">
            <Badge tone={isActive ? 'success' : 'neutral'}>{isActive ? 'Faol' : 'Yopilgan'}</Badge>
            {campaign.canManage && isActive && (
              <Button variant="secondary" onClick={() => setClosing(true)}>
                Kampaniyani yopish
              </Button>
            )}
          </div>
        }
      />

      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard size="sm" icon={Users} title="Kontaktlar" value={formatNumber(stats.total)} description={`${formatNumber(stats.pending)} ta hali qo‘ng‘iroq qilinmagan`} />
        <StatCard size="sm" icon={PhoneCall} title="Qo‘ng‘iroq qilindi" value={formatNumber(stats.contacted)} description={`${formatNumber(stats.noAnswer)} ta javob bermadi`} />
        <StatCard size="sm" icon={Sparkles} title="Qiziqdi" value={formatNumber(stats.interested + stats.later)} description={`${formatNumber(stats.later)} tasi «keyinroq» · ${formatNumber(stats.declined)} rad etdi`} />
        <StatCard
          size="sm"
          icon={CheckCircle2}
          tone="success"
          title="Natija"
          value={formatNumber(stats.converted)}
          description={`${stats.conversionPercent}% — o‘quvchi bo‘ldi, qaytdi yoki do‘st olib keldi`}
        />
      </div>

      {campaign.canManage && campaign.byAssignee.length > 0 && (
        <Card className="mb-6">
          <CardHeader>
            <CardTitle>Xodimlar bo‘yicha</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <DataTable
              bare
              label="Xodimlar bo‘yicha"
              rows={campaign.byAssignee}
              rowKey={(row) => row.assignee?.id ?? 'none'}
              columns={[
                { key: 'name', label: 'Xodim', cell: (row) => row.assignee?.name ?? 'Biriktirilmagan' },
                { key: 'total', label: 'Kontakt', align: 'right', tdClassName: 'tabular-nums', cell: (row) => formatNumber(row.total) },
                { key: 'contacted', label: 'Qo‘ng‘iroq', align: 'right', tdClassName: 'tabular-nums', cell: (row) => `${formatNumber(row.contacted)} (${row.total > 0 ? Math.round((row.contacted / row.total) * 100) : 0}%)` },
                { key: 'interested', label: 'Qiziqdi', align: 'right', tdClassName: 'tabular-nums', cell: (row) => formatNumber(row.interested + row.later) },
                { key: 'converted', label: 'Natija', align: 'right', tdClassName: 'tabular-nums', cell: (row) => `${formatNumber(row.converted)} (${row.conversionPercent}%)` },
              ]}
            />
          </CardContent>
        </Card>
      )}

      <Card>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-3">
          <Select
            aria-label="Natija bo‘yicha"
            wrapperClassName="w-52"
            value={filter}
            onChange={(event) => {
              setFilter(event.target.value as '' | CampaignMemberFilter);
              resetPage();
            }}
          >
            <option value="">Hammasi</option>
            {(Object.keys(CAMPAIGN_FILTER_LABELS) as CampaignMemberFilter[]).map((key) => (
              <option key={key} value={key}>
                {CAMPAIGN_FILTER_LABELS[key]}
              </option>
            ))}
          </Select>
          {campaign.segments.length > 1 && (
            <Select
              aria-label="Ro‘yxat"
              wrapperClassName="w-60"
              value={segment}
              onChange={(event) => {
                setSegment(event.target.value as '' | CampaignSegment);
                resetPage();
              }}
            >
              <option value="">Barcha ro‘yxatlar</option>
              {campaign.segments.map((key) => (
                <option key={key} value={key}>
                  {CAMPAIGN_SEGMENT_LABELS[key]}
                </option>
              ))}
            </Select>
          )}
          {campaign.canManage && (
            <Select
              aria-label="Xodim"
              wrapperClassName="w-52"
              value={assignee}
              onChange={(event) => {
                setAssignee(event.target.value);
                resetPage();
              }}
            >
              <option value="">Barcha xodimlar</option>
              <option value="me">Menga biriktirilgan</option>
              {campaign.byAssignee
                .filter((row) => row.assignee)
                .map((row) => (
                  <option key={row.assignee!.id} value={row.assignee!.id}>
                    {row.assignee!.name}
                  </option>
                ))}
            </Select>
          )}
          <SearchInput
            label="Ism yoki telefon"
            placeholder="Ism yoki telefon"
            value={search}
            onChange={(value) => {
              setSearch(value);
              resetPage();
            }}
            className="w-56"
          />
        </div>

        {membersQuery.isPending ? (
          <TableSkeleton rows={6} columns={5} />
        ) : membersQuery.isError ? (
          <ErrorState error={membersQuery.error} onRetry={() => void membersQuery.refetch()} />
        ) : membersQuery.data.items.length === 0 ? (
          <EmptyState icon={PhoneCall} size="sm" title="Kontakt yo‘q" description={filter || segment || search ? 'Filtrga mos kontakt topilmadi' : 'Sizga biriktirilgan kontakt yo‘q'} />
        ) : (
          <>
            <DataTable
              bare
              label="Kontaktlar"
              rows={membersQuery.data.items}
              rowKey={(member) => member.id}
              mobileLayout="cards"
              columns={[
                {
                  key: 'contact',
                  label: 'Kontakt',
                  cell: (member) => (
                    <>
                      <Link to={member.contact.link} className="font-medium text-fg hover:text-primary hover:underline">
                        {member.contact.name}
                      </Link>
                      <span className="block text-caption text-fg-subtle">
                        {member.contact.code} · {CAMPAIGN_SEGMENT_SHORT[member.segment]}
                        {member.contact.school ? ` · ${member.contact.school}` : ''}
                      </span>
                    </>
                  ),
                },
                {
                  key: 'phone',
                  label: 'Telefon',
                  cell: (member) => (
                    <>
                      <PhoneLink phone={member.contact.phone} />
                      <PhoneLink phone={member.contact.parentPhone} label="ota-ona" />
                    </>
                  ),
                },
                {
                  key: 'status',
                  label: 'Holat',
                  tdClassName: 'text-fg-muted',
                  cell: (member) => (
                    <>
                      {member.contact.status}
                      {member.contact.reason && <span className="block text-caption text-fg-subtle">{member.contact.reason}</span>}
                      {member.contact.course && <span className="block text-caption text-fg-subtle">{member.contact.course}</span>}
                    </>
                  ),
                },
                {
                  key: 'assignee',
                  label: 'Mas’ul',
                  visible: campaign.canManage,
                  tdClassName: 'text-fg-muted',
                  cell: (member) => member.assignee?.name ?? '—',
                },
                {
                  key: 'result',
                  label: 'Natija',
                  cell: (member) => (
                    <>
                      {member.converted ? (
                        <Badge tone="success">{member.contact.kind === 'lead' ? 'O‘quvchi bo‘ldi' : member.segment === 'REFERRAL_ASK' ? 'Do‘st olib keldi' : 'Qaytdi'}</Badge>
                      ) : member.result ? (
                        <Badge tone={CAMPAIGN_RESULT_TONES[member.result]}>{CAMPAIGN_RESULT_LABELS[member.result]}</Badge>
                      ) : (
                        <span className="text-caption text-fg-subtle">Qo‘ng‘iroq qilinmagan</span>
                      )}
                      {member.nextContactAt && (
                        <span className={`block text-caption ${member.due ? 'font-medium text-warning' : 'text-fg-subtle'}`}>
                          {member.due ? 'Bugun: ' : ''}
                          {formatDate(member.nextContactAt)}
                        </span>
                      )}
                      {member.note && <span className="block max-w-56 truncate text-caption text-fg-subtle" title={member.note}>{member.note}</span>}
                      {member.attempts > 1 && <span className="block text-caption text-fg-subtle">{member.attempts} marta</span>}
                    </>
                  ),
                },
                {
                  key: 'action',
                  label: 'Amal',
                  align: 'right',
                  cell: (member) =>
                    isActive && (!member.converted || member.segment === 'REFERRAL_ASK') ? (
                      <Button size="sm" variant="secondary" onClick={() => setActive(member)}>
                        Natija yozish
                      </Button>
                    ) : null,
                },
              ]}
            />
            <Pagination
              page={membersQuery.data.meta.page}
              totalPages={membersQuery.data.meta.totalPages}
              total={membersQuery.data.meta.total}
              limit={membersQuery.data.meta.limit}
              onPageChange={setPage}
              disabled={membersQuery.isFetching}
            />
          </>
        )}
      </Card>

      {active && (
        <CampaignResultModal
          campaignId={campaign.id}
          member={active}
          onClose={() => setActive(null)}
          onSaved={() => {
            setActive(null);
            refresh();
          }}
        />
      )}

      {closing && (
        <ConfirmDialog
          open
          title="Kampaniya yopilsinmi?"
          description="Yopilgandan keyin natija yozilmaydi; qo‘ng‘iroq qilinmagan kontaktlar keyingi kampaniyaga qo‘shilishi mumkin bo‘ladi."
          confirmLabel="Yopish"
          loading={close.isPending}
          onConfirm={() => close.mutate()}
          onCancel={() => setClosing(false)}
        />
      )}
    </>
  );
}
