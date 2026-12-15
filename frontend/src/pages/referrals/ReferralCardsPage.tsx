import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Printer, QrCode as QrIcon } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { PageHeader } from '@/components/PageHeader';
import { QrCode } from '@/components/QrCode';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Select } from '@/components/ui/Select';
import { Skeleton } from '@/components/ui/Skeleton';
import { useBranding } from '@/hooks/useBranding';
import { queryKeys } from '@/lib/queryKeys';
import { groupsService } from '@/services/groups.service';
import { referralsService } from '@/services/referrals.service';
import type { ReferralCards } from '@/types/referral';
import { formatMoney } from '@/utils/format';

function rewardText(reward: ReferralCards['reward']): string {
  if (!reward) return 'Do‘stingiz o‘qishga yozilsa — sizga sovg‘a bor.';
  const value = reward.valueType === 'PERCENT' ? `${reward.value}%` : formatMoney(reward.value);
  return `Do‘stingiz o‘qishga yozilsa — sizga ${value} chegirma.`;
}

/** Taklif havolasi: ochiq ariza formasi, manba "Tavsiya", kod bilan */
function referralLink(code: string): string {
  return `${window.location.origin}/ariza?ref=${encodeURIComponent(code)}`;
}

/**
 * Taklif kartochkalari (CRM 5.0, 6-bosqich): guruhning har faol o'quvchisi uchun QR — do'sti skanerlab ariza
 * qoldiradi va lid shu o'quvchining taklifi sifatida yoziladi. O'qituvchi chop etib darsda tarqatadi.
 */
export default function ReferralCardsPage() {
  const { name: academyName } = useBranding();
  const [groupId, setGroupId] = useState('');
  const groupsQuery = useQuery({
    queryKey: ['groups', 'referral-cards-options'],
    queryFn: () => groupsService.list({ page: 1, limit: 100, status: 'ACTIVE', sortBy: 'name', sortOrder: 'asc' }),
  });
  const cardsQuery = useQuery({ queryKey: queryKeys.referrals.cards(groupId), queryFn: () => referralsService.cards(groupId), enabled: Boolean(groupId) });
  const cards = cardsQuery.data;

  return (
    <>
      <div className="print:hidden">
        <PageHeader
          title="Taklif kartochkalari"
          description="Guruhdagi har o‘quvchi uchun QR: do‘sti skanerlab ariza qoldiradi, lid shu o‘quvchining taklifi bo‘lib yoziladi"
          breadcrumb={
            <Link to="/referrals" className="inline-flex items-center gap-1 text-caption text-fg-muted hover:text-primary">
              <ArrowLeft className="size-3.5" aria-hidden />
              Takliflar
            </Link>
          }
          actions={
            cards && cards.students.length > 0 ? (
              <Button leftIcon={<Printer className="size-4" aria-hidden />} onClick={() => window.print()}>
                Chop etish
              </Button>
            ) : undefined
          }
        />
        <Card className="mb-4 p-3">
          <Select aria-label="Guruh" wrapperClassName="w-72" value={groupId} onChange={(event) => setGroupId(event.target.value)} disabled={groupsQuery.isPending}>
            <option value="">Guruhni tanlang</option>
            {groupsQuery.data?.items.map((group) => (
              <option key={group.id} value={group.id}>
                {group.name}
              </option>
            ))}
          </Select>
        </Card>
        {cards && cards.missingCodes > 0 && (
          <Alert tone="warning" className="mb-4">
            {cards.missingCodes} ta o‘quvchida taklif kodi yo‘q — ular uchun kartochka chiqmadi.
          </Alert>
        )}
      </div>

      {!groupId ? (
        <Card className="print:hidden">
          <EmptyState icon={QrIcon} title="Guruhni tanlang" description="Kartochkalar A4 varag‘iga 8 tadan joylashadi — chop etib qirqib tarqating" />
        </Card>
      ) : cardsQuery.isPending ? (
        <Skeleton className="h-64 w-full rounded-card" />
      ) : cardsQuery.isError ? (
        <ErrorState error={cardsQuery.error} onRetry={() => void cardsQuery.refetch()} />
      ) : cards && cards.students.length === 0 ? (
        <Card>
          <EmptyState icon={QrIcon} title="Faol o‘quvchi yo‘q" />
        </Card>
      ) : cards ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 print:grid-cols-2 print:gap-2">
          {cards.students.map((student) => (
            <article key={student.id} className="flex break-inside-avoid items-center gap-4 rounded-card border border-dashed border-border bg-surface p-4 print:border-black">
              <QrCode value={referralLink(student.code)} size={112} className="shrink-0" />
              <div className="min-w-0 space-y-1">
                <p className="text-caption font-semibold tracking-wide text-fg-muted uppercase">{academyName}</p>
                <p className="text-h3 text-fg">Do‘stingizni taklif qiling!</p>
                <p className="text-body-sm text-fg-muted">QR kodni skanerlab ariza qoldirsin. {rewardText(cards.reward)}</p>
                <p className="text-body-sm text-fg">
                  {student.name} · <span className="font-mono font-semibold">{student.code}</span>
                </p>
              </div>
            </article>
          ))}
        </div>
      ) : null}
    </>
  );
}
