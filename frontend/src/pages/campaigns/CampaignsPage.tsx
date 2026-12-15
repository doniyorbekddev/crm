import { useQuery } from '@tanstack/react-query';
import { Megaphone, Plus } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { PageHeader } from '@/components/PageHeader';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardContent } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';
import { usePermission } from '@/hooks/usePermission';
import { queryKeys } from '@/lib/queryKeys';
import { campaignsService } from '@/services/campaigns.service';
import type { Campaign } from '@/types/campaign';
import { CAMPAIGN_SEGMENT_SHORT } from '@/utils/campaignLabels';
import { formatDate, formatNumber } from '@/utils/format';
import { PERMISSIONS } from '@/utils/permissionKeys';
import { CampaignCreateModal } from './CampaignCreateModal';

function Progress({ campaign }: { campaign: Campaign }) {
  const { stats } = campaign;
  const contacted = stats.total > 0 ? Math.round((stats.contacted / stats.total) * 100) : 0;
  return (
    <div className="space-y-1.5">
      <div className="h-2 overflow-hidden rounded-full bg-surface-muted" role="progressbar" aria-valuenow={contacted} aria-valuemin={0} aria-valuemax={100} aria-label="Qo‘ng‘iroq qilingan ulush">
        <div className="h-full rounded-full bg-primary" style={{ width: `${contacted}%` }} />
      </div>
      <p className="text-caption text-fg-muted">
        {formatNumber(stats.contacted)}/{formatNumber(stats.total)} qo‘ng‘iroq · {formatNumber(stats.interested + stats.later)} qiziqdi · {formatNumber(stats.converted)} natija (
        {stats.conversionPercent}%)
      </p>
    </div>
  );
}

/**
 * Qayta aloqa kampaniyalari (CRM 5.0, 6-bosqich): "Bahor 2027" — qishda "keyinroq" degan lidlar, muzlatilgan va
 * ketgan o'quvchilar ro'yxati xodimlarga taqsimlanadi, har qo'ng'iroq natijasi yoziladi.
 */
export default function CampaignsPage() {
  const navigate = useNavigate();
  const canManage = usePermission(PERMISSIONS.LEAD_ASSIGN);
  const [creating, setCreating] = useState(false);
  const listQuery = useQuery({ queryKey: queryKeys.campaigns.list, queryFn: campaignsService.list });

  return (
    <>
      <PageHeader
        title="Kampaniyalar"
        description="Yo‘qotilgan lidlar, muzlatilgan va ketgan o‘quvchilar bilan qayta aloqa: ro‘yxat xodimlarga taqsimlanadi, har qo‘ng‘iroq natijasi yoziladi"
        actions={
          canManage ? (
            <Button leftIcon={<Plus className="size-4" aria-hidden />} onClick={() => setCreating(true)}>
              Yangi kampaniya
            </Button>
          ) : undefined
        }
      />

      {listQuery.isPending ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Skeleton className="h-36 rounded-card" />
          <Skeleton className="h-36 rounded-card" />
        </div>
      ) : listQuery.isError ? (
        <ErrorState error={listQuery.error} onRetry={() => void listQuery.refetch()} />
      ) : listQuery.data.length === 0 ? (
        <Card>
          <EmptyState
            icon={Megaphone}
            title="Kampaniya yo‘q"
            description="Bahorda «keyinroq» deganlar va muzlatilgan o‘quvchilarga qo‘ng‘iroq qilish uchun kampaniya oching"
            {...(canManage ? { action: <Button onClick={() => setCreating(true)}>Kampaniya ochish</Button> } : {})}
          />
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {listQuery.data.map((campaign) => (
            <Card key={campaign.id}>
              <CardContent className="space-y-3 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <Link to={`/campaigns/${campaign.id}`} className="text-h3 text-fg hover:text-primary hover:underline">
                      {campaign.name}
                    </Link>
                    <p className="text-caption text-fg-subtle">
                      {formatDate(campaign.startsOn)}
                      {campaign.endsOn ? ` — ${formatDate(campaign.endsOn)}` : ''}
                      {campaign.createdBy ? ` · ${campaign.createdBy}` : ''}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <Badge tone={campaign.status === 'ACTIVE' ? 'success' : 'neutral'}>{campaign.status === 'ACTIVE' ? 'Faol' : 'Yopilgan'}</Badge>
                    {campaign.myOpen > 0 && <Badge tone="warning">Sizda {campaign.myOpen} ta</Badge>}
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {campaign.segments.map((segment) => (
                    <Badge key={segment} tone="info">
                      {CAMPAIGN_SEGMENT_SHORT[segment]}
                    </Badge>
                  ))}
                </div>
                <Progress campaign={campaign} />
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {creating && <CampaignCreateModal onClose={() => setCreating(false)} onCreated={(campaign) => void navigate(`/campaigns/${campaign.id}`)} />}
    </>
  );
}
