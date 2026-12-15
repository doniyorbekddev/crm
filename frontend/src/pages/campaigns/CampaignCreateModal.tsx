import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { ErrorState } from '@/components/ui/ErrorState';
import { FormField } from '@/components/ui/FormField';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { Skeleton } from '@/components/ui/Skeleton';
import { getErrorMessage } from '@/lib/api';
import { queryKeys } from '@/lib/queryKeys';
import { campaignsService } from '@/services/campaigns.service';
import type { CampaignDetail, CampaignSegment } from '@/types/campaign';
import { SPRING_SEGMENTS, springCampaignName } from '@/utils/campaignLabels';
import { formatNumber } from '@/utils/format';

function todayString(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/** Yangi kampaniya: ro'yxatlar (har birida nechta kontakt borligi bilan) va qo'ng'iroq qiladigan xodimlar */
export function CampaignCreateModal({ onClose, onCreated }: { onClose: () => void; onCreated: (campaign: CampaignDetail) => void }) {
  const segmentsQuery = useQuery({ queryKey: queryKeys.campaigns.segments, queryFn: campaignsService.segments });
  const [name, setName] = useState('');
  const [segments, setSegments] = useState<Set<CampaignSegment>>(new Set());
  const [assignees, setAssignees] = useState<Set<string>>(new Set());
  const [startsOn, setStartsOn] = useState(todayString);
  const [endsOn, setEndsOn] = useState('');
  const [error, setError] = useState<string | null>(null);

  const data = segmentsQuery.data;
  const selectedCount = data?.segments.filter((item) => segments.has(item.key)).reduce((sum, item) => sum + item.count, 0) ?? 0;

  const create = useMutation({
    mutationFn: () =>
      campaignsService.create({
        name: name.trim(),
        segments: [...segments],
        assigneeIds: [...assignees],
        startsOn,
        ...(endsOn ? { endsOn } : {}),
      }),
    onSuccess: (result) => {
      toast.success(result.message);
      onCreated(result.data);
    },
    onError: (failure) => setError(getErrorMessage(failure)),
  });

  const toggle = <T,>(set: Set<T>, value: T, on: boolean): Set<T> => {
    const next = new Set(set);
    if (on) next.add(value);
    else next.delete(value);
    return next;
  };

  const applySpring = () => {
    if (!data) return;
    setName(springCampaignName());
    setSegments(new Set(SPRING_SEGMENTS.filter((key) => data.segments.some((item) => item.key === key && item.available && item.count > 0))));
  };

  const canSubmit = name.trim().length >= 2 && segments.size > 0 && assignees.size > 0 && selectedCount > 0;

  return (
    <Modal
      open
      size="lg"
      title="Yangi kampaniya"
      description="Tanlangan ro‘yxatlardagi kontaktlar xodimlarga teng taqsimlanadi; lid o‘z mas’ulida qoladi (agar u tanlangan bo‘lsa)"
      onClose={onClose}
      closeDisabled={create.isPending}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={create.isPending}>
            Bekor qilish
          </Button>
          <Button onClick={() => create.mutate()} loading={create.isPending} disabled={!canSubmit}>
            Kampaniyani ochish
          </Button>
        </>
      }
    >
      {segmentsQuery.isPending ? (
        <Skeleton className="h-64 w-full" />
      ) : segmentsQuery.isError ? (
        <ErrorState error={segmentsQuery.error} onRetry={() => void segmentsQuery.refetch()} />
      ) : data ? (
        <div className="space-y-5">
          {error && <Alert tone="error">{error}</Alert>}
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-56 flex-1">
              <FormField label="Nomi" htmlFor="campaign-name" required>
                <Input id="campaign-name" value={name} maxLength={120} onChange={(event) => setName(event.target.value)} placeholder="Bahor 2027" />
              </FormField>
            </div>
            <Button variant="secondary" onClick={applySpring}>
              Bahor kampaniyasi
            </Button>
          </div>

          <fieldset>
            <legend className="mb-2 text-caption font-semibold tracking-wide text-fg-muted uppercase">Kimga qo‘ng‘iroq qilinadi</legend>
            <ul className="divide-y divide-border rounded-control border border-border">
              {data.segments.map((item) => (
                <li key={item.key} className="flex items-start justify-between gap-3 px-3 py-2.5">
                  <div className="min-w-0">
                    <Checkbox
                      label={item.label}
                      checked={segments.has(item.key)}
                      disabled={!item.available || item.count === 0}
                      onChange={(event) => setSegments((current) => toggle(current, item.key, event.target.checked))}
                    />
                    <p className="mt-0.5 pl-6 text-caption text-fg-subtle">{item.available ? item.hint : 'O‘quvchilarni ko‘rish ruxsati kerak'}</p>
                  </div>
                  <span className="shrink-0 tabular-nums text-body text-fg-muted">{formatNumber(item.count)} ta</span>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-caption text-fg-subtle">
              Jami {formatNumber(selectedCount)} ta kontakt. Telefoni faol o‘quvchida bor lidlar va boshqa faol kampaniyadagilar qo‘shilmaydi.
            </p>
          </fieldset>

          <fieldset>
            <legend className="mb-2 text-caption font-semibold tracking-wide text-fg-muted uppercase">Kim qo‘ng‘iroq qiladi</legend>
            {data.assignees.length === 0 ? (
              <p className="text-body text-fg-muted">Lidlar bilan ishlaydigan faol xodim yo‘q</p>
            ) : (
              <div className="grid gap-2 sm:grid-cols-2">
                {data.assignees.map((user) => (
                  <Checkbox
                    key={user.id}
                    label={`${user.name} · ${user.role}`}
                    checked={assignees.has(user.id)}
                    onChange={(event) => setAssignees((current) => toggle(current, user.id, event.target.checked))}
                  />
                ))}
              </div>
            )}
            <p className="mt-2 text-caption text-fg-subtle">Lid boshqa xodimda bo‘lsa, qo‘ng‘iroq qiladigan xodimga o‘tkaziladi (lid tarixida yoziladi).</p>
          </fieldset>

          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Boshlanishi" htmlFor="campaign-starts">
              <Input id="campaign-starts" type="date" value={startsOn} onChange={(event) => setStartsOn(event.target.value)} />
            </FormField>
            <FormField label="Tugashi" htmlFor="campaign-ends" hint="Ixtiyoriy">
              <Input id="campaign-ends" type="date" value={endsOn} min={startsOn} onChange={(event) => setEndsOn(event.target.value)} />
            </FormField>
          </div>
        </div>
      ) : null}
    </Modal>
  );
}
