import { useQuery, useQueryClient } from '@tanstack/react-query';
import { MapPin, Plus, School as SchoolIcon, Wand2 } from 'lucide-react';
import { useState } from 'react';
import { PageHeader } from '@/components/PageHeader';
import { Alert } from '@/components/ui/Alert';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Checkbox } from '@/components/ui/Checkbox';
import { DataTable } from '@/components/ui/DataTable';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Select } from '@/components/ui/Select';
import { Skeleton } from '@/components/ui/Skeleton';
import { StatCard } from '@/components/ui/StatCard';
import { usePermission } from '@/hooks/usePermission';
import { queryKeys } from '@/lib/queryKeys';
import { schoolsService } from '@/services/schools.service';
import type { School, SchoolPartnerStatus, SchoolZoneSummary } from '@/types/school';
import { formatDate, formatNumber, formatPhone } from '@/utils/format';
import { PERMISSIONS } from '@/utils/permissionKeys';
import { SchoolDetectModal } from './SchoolDetectModal';
import { SchoolFormModal } from './SchoolFormModal';
import { SCHOOL_PARTNER_LABELS, SCHOOL_PARTNER_TONES, SCHOOL_ZONE_LABELS, SCHOOL_ZONE_SHORT } from './schoolLabels';

/** Uzoq hududdan shuncha va undan ko'p "uzoq" sababli yo'qotish — transport yoki filial haqida o'ylash vaqti */
const DISTANCE_SIGNAL = 5;

function zoneTitle(zone: SchoolZoneSummary['zone']): string {
  return zone ? SCHOOL_ZONE_LABELS[zone] : 'Hududi belgilanmagan';
}

/**
 * Maktablar (CRM 5.0, 6-bosqich): lid va o'quvchilar qaysi maktabdan kelyapti. Hudud bo'yicha — masofa muammosi
 * (transport yoki yangi filial qarori), maktab bo'yicha — hamkorlik (taqdimot, kelishuv).
 */
export default function SchoolsPage() {
  const queryClient = useQueryClient();
  const canManage = usePermission(PERMISSIONS.LEAD_ASSIGN);
  const [includeInactive, setIncludeInactive] = useState(false);
  const [partner, setPartner] = useState<'' | SchoolPartnerStatus>('');
  const [editing, setEditing] = useState<School | 'new' | null>(null);
  const [detecting, setDetecting] = useState(false);
  const listQuery = useQuery({ queryKey: queryKeys.schools.list(includeInactive), queryFn: () => schoolsService.list(includeInactive) });

  const refresh = () => void queryClient.invalidateQueries({ queryKey: queryKeys.schools.all });
  const data = listQuery.data;
  const rows = data?.items.filter((school) => !partner || school.partnerStatus === partner) ?? [];
  const far = data?.zones.find((zone) => zone.zone === 'FAR');
  const farDistance = far ? far.lostDistance + far.leftDistance : 0;

  return (
    <>
      <PageHeader
        title="Maktablar"
        description="Lid va o‘quvchilar qaysi maktabdan keladi: hudud bo‘yicha masofa muammosi va maktablar bilan hamkorlik"
        actions={
          canManage ? (
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" leftIcon={<Wand2 className="size-4" aria-hidden />} onClick={() => setDetecting(true)}>
                Manzildan aniqlash
              </Button>
              <Button leftIcon={<Plus className="size-4" aria-hidden />} onClick={() => setEditing('new')}>
                Maktab qo‘shish
              </Button>
            </div>
          ) : undefined
        }
      />

      {listQuery.isPending ? (
        <Skeleton className="h-64 w-full rounded-card" />
      ) : listQuery.isError ? (
        <ErrorState error={listQuery.error} onRetry={() => void listQuery.refetch()} />
      ) : data ? (
        <>
          <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {data.zones.map((zone) => (
              <StatCard
                key={zone.zone ?? 'none'}
                size="sm"
                icon={MapPin}
                tone={zone.zone === 'FAR' && zone.lostDistance + zone.leftDistance > 0 ? 'warning' : 'neutral'}
                title={zoneTitle(zone.zone)}
                value={`${formatNumber(zone.leads)} lid`}
                description={`${formatNumber(zone.activeStudents)} o‘quvchi · ${formatNumber(zone.lostDistance + zone.leftDistance)} masofa sababli · ${zone.schools} maktab`}
              />
            ))}
          </div>

          {farDistance >= DISTANCE_SIGNAL && (
            <Alert tone="warning" className="mb-4" title="Masofa muammosi">
              Uzoq hududdan {formatNumber(farDistance)} ta lid yoki o‘quvchi «uzoq» sababi bilan yo‘qotilgan. Shu hudud uchun transport (servis) yoki yangi
              filial ochishni ko‘rib chiqing.
            </Alert>
          )}
          {(data.unlinked.leads > 0 || data.unlinked.students > 0) && (
            <Alert tone="info" className="mb-4">
              {formatNumber(data.unlinked.leads)} ta lid va {formatNumber(data.unlinked.students)} ta o‘quvchining maktabi yozilmagan.
              {canManage && ' «Manzildan aniqlash» manzilida maktab raqami borlarini bog‘laydi.'}
            </Alert>
          )}

          <Card>
            <div className="flex flex-wrap items-center gap-3 border-b border-border p-3">
              <Select aria-label="Hamkorlik" wrapperClassName="w-52" value={partner} onChange={(event) => setPartner(event.target.value as '' | SchoolPartnerStatus)}>
                <option value="">Barcha maktablar</option>
                {(Object.keys(SCHOOL_PARTNER_LABELS) as SchoolPartnerStatus[]).map((key) => (
                  <option key={key} value={key}>
                    {SCHOOL_PARTNER_LABELS[key]}
                  </option>
                ))}
              </Select>
              <Checkbox label="Arxivdagilar ham" checked={includeInactive} onChange={(event) => setIncludeInactive(event.target.checked)} />
            </div>
            {rows.length === 0 ? (
              <EmptyState
                icon={SchoolIcon}
                size="sm"
                title="Maktab yo‘q"
                description={canManage ? 'Maktab qo‘shing yoki lidlar manzilidan aniqlang' : 'Maktablar ro‘yxatini sotuv rahbari to‘ldiradi'}
              />
            ) : (
              <DataTable
                bare
                label="Maktablar"
                rows={rows}
                rowKey={(school) => school.id}
                mobileLayout="cards"
                columns={[
                  {
                    key: 'name',
                    label: 'Maktab',
                    cell: (school) => (
                      <>
                        <span className="font-medium text-fg">{school.name}</span>
                        {!school.isActive && (
                          <Badge tone="neutral" className="ml-2">
                            Arxiv
                          </Badge>
                        )}
                        {school.area && <span className="block text-caption text-fg-subtle">{school.area}</span>}
                      </>
                    ),
                  },
                  { key: 'zone', label: 'Hudud', tdClassName: 'text-fg-muted', cell: (school) => (school.zone ? SCHOOL_ZONE_SHORT[school.zone] : '—') },
                  {
                    key: 'leads',
                    label: 'Lidlar',
                    align: 'right',
                    tdClassName: 'tabular-nums',
                    cell: (school) => (
                      <>
                        {formatNumber(school.stats.leads)}
                        <span className="block text-caption text-fg-subtle">90 kunda {formatNumber(school.stats.recentLeads)}</span>
                      </>
                    ),
                  },
                  {
                    key: 'conversion',
                    label: 'Konversiya',
                    align: 'right',
                    tdClassName: 'tabular-nums text-fg-muted',
                    cell: (school) => (school.stats.conversionPercent === null ? '—' : `${school.stats.conversionPercent}%`),
                  },
                  { key: 'students', label: 'O‘quvchilar', align: 'right', tdClassName: 'tabular-nums', cell: (school) => formatNumber(school.stats.activeStudents) },
                  {
                    key: 'distance',
                    label: 'Masofa sababli',
                    align: 'right',
                    tdClassName: 'tabular-nums',
                    cell: (school) => {
                      const total = school.stats.lostDistance + school.stats.leftDistance;
                      return total > 0 ? <span className="text-warning">{formatNumber(total)}</span> : <span className="text-fg-subtle">0</span>;
                    },
                  },
                  {
                    key: 'partner',
                    label: 'Hamkorlik',
                    cell: (school) => (
                      <>
                        <Badge tone={SCHOOL_PARTNER_TONES[school.partnerStatus]}>{SCHOOL_PARTNER_LABELS[school.partnerStatus]}</Badge>
                        {(school.nextStep || school.nextStepAt) && (
                          <span className="block max-w-56 truncate text-caption text-fg-subtle" title={school.nextStep ?? undefined}>
                            {school.nextStepAt ? `${formatDate(school.nextStepAt)}: ` : ''}
                            {school.nextStep ?? ''}
                          </span>
                        )}
                        {school.contactName && (
                          <span className="block text-caption text-fg-subtle">
                            {school.contactName}
                            {school.contactPhone ? ` · ${formatPhone(school.contactPhone)}` : ''}
                          </span>
                        )}
                      </>
                    ),
                  },
                  {
                    key: 'action',
                    label: 'Amal',
                    align: 'right',
                    visible: canManage,
                    cell: (school) => (
                      <Button size="sm" variant="secondary" onClick={() => setEditing(school)}>
                        Tahrirlash
                      </Button>
                    ),
                  },
                ]}
              />
            )}
          </Card>
        </>
      ) : null}

      {editing && (
        <SchoolFormModal
          school={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            refresh();
          }}
        />
      )}
      {detecting && (
        <SchoolDetectModal
          onClose={() => setDetecting(false)}
          onApplied={() => {
            setDetecting(false);
            refresh();
          }}
        />
      )}
    </>
  );
}
