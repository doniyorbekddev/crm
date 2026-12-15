import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { FormField } from '@/components/ui/FormField';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { Select } from '@/components/ui/Select';
import { Textarea } from '@/components/ui/Textarea';
import { getErrorMessage } from '@/lib/api';
import { cn } from '@/lib/cn';
import { campaignsService } from '@/services/campaigns.service';
import type { CampaignMember, CampaignResult } from '@/types/campaign';
import { CAMPAIGN_RESULT_LABELS } from '@/utils/campaignLabels';
import { LOST_REASON_CODES, LOST_REASON_LABELS } from '@/utils/leadLabels';
import { formatPhone } from '@/utils/format';

const RESULTS: CampaignResult[] = ['NO_ANSWER', 'INTERESTED', 'LATER', 'DECLINED'];

function todayString(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/**
 * Qo'ng'iroq natijasi. Lid uchun — lid tarixiga tezkor natija sifatida (status, follow-up, qo'ng'iroq jurnali);
 * o'quvchi uchun — saqlash choralariga, "qaytadi" va sana bo'lsa — qaytish kuni yangilanadi.
 */
export function CampaignResultModal({ campaignId, member, onClose, onSaved }: { campaignId: string; member: CampaignMember; onClose: () => void; onSaved: () => void }) {
  const isLead = member.contact.kind === 'lead';
  const returning = !isLead && member.segment !== 'REFERRAL_ASK';
  const [result, setResult] = useState<CampaignResult | null>(null);
  const [note, setNote] = useState('');
  const [nextContactAt, setNextContactAt] = useState('');
  const [lostReasonCode, setLostReasonCode] = useState('NOT_INTERESTED');
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: () =>
      campaignsService.recordResult(campaignId, member.id, {
        result: result!,
        ...(note.trim() ? { note: note.trim() } : {}),
        ...(nextContactAt && result !== 'DECLINED' ? { nextContactAt } : {}),
        ...(isLead && result === 'DECLINED' ? { lostReasonCode } : {}),
      }),
    onSuccess: (response) => {
      toast.success(response.message);
      onSaved();
    },
    onError: (failure) => setError(getErrorMessage(failure)),
  });

  const dateLabel = result === 'LATER' ? 'Qachon qayta qo‘ng‘iroq qilish' : returning ? 'Qaytish kuni' : 'Keyingi aloqa';
  const dateRequired = result === 'LATER';
  const showDate = result !== null && result !== 'DECLINED';
  const canSave = result !== null && (!dateRequired || nextContactAt !== '') && !(isLead && result === 'DECLINED' && lostReasonCode === 'OTHER' && !note.trim());

  return (
    <Modal
      open
      title={`Natija: ${member.contact.name}`}
      description={[formatPhone(member.contact.phone), member.contact.parentPhone ? `ota-ona ${formatPhone(member.contact.parentPhone)}` : null].filter(Boolean).join(' · ')}
      onClose={onClose}
      closeDisabled={save.isPending}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={save.isPending}>
            Bekor qilish
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending} disabled={!canSave}>
            Saqlash
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {error && <Alert tone="error">{error}</Alert>}
        <div role="radiogroup" aria-label="Natija" className="grid grid-cols-2 gap-2">
          {RESULTS.map((key) => (
            <button
              key={key}
              type="button"
              role="radio"
              aria-checked={result === key}
              onClick={() => setResult(key)}
              className={cn(
                'rounded-control border px-3 py-2 text-body transition-colors',
                result === key ? 'border-primary bg-primary-subtle text-primary' : 'border-border text-fg hover:bg-surface-muted',
              )}
            >
              {key === 'INTERESTED' && returning ? 'Qaytadi' : CAMPAIGN_RESULT_LABELS[key]}
            </button>
          ))}
        </div>

        {showDate && (
          <FormField
            label={dateLabel}
            htmlFor="campaign-next"
            required={dateRequired}
            hint={result === 'INTERESTED' && returning ? 'Sana berilsa — o‘sha kuni vazifa chiqadi' : 'Ixtiyoriy'}
          >
            <Input id="campaign-next" type="date" value={nextContactAt} min={todayString()} onChange={(event) => setNextContactAt(event.target.value)} />
          </FormField>
        )}

        {isLead && result === 'DECLINED' && (
          <FormField label="Sabab" htmlFor="campaign-lost-reason" required>
            <Select id="campaign-lost-reason" value={lostReasonCode} onChange={(event) => setLostReasonCode(event.target.value)}>
              {LOST_REASON_CODES.map((code) => (
                <option key={code} value={code}>
                  {LOST_REASON_LABELS[code]}
                </option>
              ))}
            </Select>
          </FormField>
        )}

        <FormField label="Izoh" htmlFor="campaign-note" hint={isLead && result === 'DECLINED' && lostReasonCode === 'OTHER' ? 'Sababni qisqacha yozing' : 'Ixtiyoriy'}>
          <Textarea id="campaign-note" rows={3} maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} />
        </FormField>
      </div>
    </Modal>
  );
}
