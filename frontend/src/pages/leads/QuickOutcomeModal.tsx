import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { FormField } from '@/components/ui/FormField';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { Textarea } from '@/components/ui/Textarea';
import { getErrorMessage } from '@/lib/api';
import { cn } from '@/lib/cn';
import { queryKeys } from '@/lib/queryKeys';
import { leadsService } from '@/services/leads.service';
import type { LeadDetail, LeadLostReason, LeadOutcome, LeadStatus } from '@/types/lead';
import { businessToday } from '@/utils/billingLabels';
import { fromDateTimeInputValue, toDateTimeInputValue } from '@/utils/format';
import { LOST_REASON_CODES, LOST_REASON_LABELS, nextSpringRecontact } from '@/utils/leadLabels';

interface OutcomeOption {
  value: LeadOutcome;
  label: string;
  /** Vaqt maydoni: majburiy / ixtiyoriy (standart bilan) / yo'q */
  time: 'required' | 'optional' | null;
  timeLabel?: string;
  hint?: string;
}

const CALL_OUTCOMES: OutcomeOption[] = [
  { value: 'NO_ANSWER', label: 'Javob bermadi', time: 'optional', timeLabel: 'Qayta qo‘ng‘iroq', hint: 'Bo‘sh qolsa — ertaga 10:00' },
  { value: 'CALLBACK', label: 'Keyinroq qo‘ng‘iroq', time: 'required', timeLabel: 'Qachon qo‘ng‘iroq qilish' },
  { value: 'INTERESTED', label: 'Qiziqdi', time: 'optional', timeLabel: 'Keyingi aloqa', hint: 'Bo‘sh qolsa — 2 kundan keyin 10:00' },
  { value: 'TRIAL_BOOKED', label: 'Sinov darsiga yozildi', time: 'required', timeLabel: 'Sinov darsi vaqti', hint: '2 soat oldin eslatma keladi' },
  { value: 'LOST', label: 'Rad etdi', time: null },
];

const TRIAL_OUTCOMES: OutcomeOption[] = [
  { value: 'TRIAL_ATTENDED', label: 'Sinovga keldi', time: 'optional', timeLabel: 'Qaror uchun aloqa', hint: 'Bo‘sh qolsa — ertaga 10:00' },
  { value: 'TRIAL_MISSED', label: 'Sinovga kelmadi', time: 'optional', timeLabel: 'Qayta yozish uchun aloqa', hint: 'Bo‘sh qolsa — ertaga 10:00' },
];

/** Sinov bosqichidagi lid uchun "keldi/kelmadi" birinchi ko'rsatiladi */
const TRIAL_STAGE: ReadonlySet<LeadStatus> = new Set(['TRIAL_BOOKED']);

interface QuickOutcomeModalProps {
  lead: Pick<LeadDetail, 'id' | 'status'> & { name: string };
  onClose: () => void;
  onSaved?: (lead: LeadDetail) => void;
}

/** Bir bosishda: qo'ng'iroq natijasi, status va keyingi qadam. Bugungi follow-up bajarildi deb yopiladi. */
export function QuickOutcomeModal({ lead, onClose, onSaved }: QuickOutcomeModalProps) {
  const queryClient = useQueryClient();
  const options = TRIAL_STAGE.has(lead.status) ? [...TRIAL_OUTCOMES, ...CALL_OUTCOMES] : [...CALL_OUTCOMES, ...TRIAL_OUTCOMES];
  const [outcome, setOutcome] = useState<LeadOutcome | null>(null);
  const [nextAt, setNextAt] = useState('');
  const [note, setNote] = useState('');
  const [reason, setReason] = useState<LeadLostReason | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const selected = options.find((option) => option.value === outcome) ?? null;
  const today = businessToday();

  const save = useMutation({
    mutationFn: () => {
      const at = nextAt ? fromDateTimeInputValue(nextAt) : undefined;
      return leadsService.recordOutcome(lead.id, {
        outcome: outcome!,
        ...(note.trim() ? { note: note.trim() } : {}),
        ...(at ? { nextAt: at } : {}),
        ...(outcome === 'LOST' && reason
          ? { lostReasonCode: reason, ...(note.trim() ? { lostReason: note.trim().slice(0, 255) } : {}), ...(reason === 'SEASON' ? { recontactAt: nextSpringRecontact(today) } : {}) }
          : {}),
      });
    },
    onSuccess: (result) => {
      toast.success(result.message);
      queryClient.setQueryData(queryKeys.leads.detail(lead.id), result.data);
      void queryClient.invalidateQueries({ queryKey: queryKeys.leads.all });
      void queryClient.invalidateQueries({ queryKey: queryKeys.followUps.all });
      void queryClient.invalidateQueries({ queryKey: queryKeys.calls.all });
      onSaved?.(result.data);
      onClose();
    },
    onError: (error) => setFormError(getErrorMessage(error)),
  });

  const timeMissing = selected?.time === 'required' && !nextAt;
  const reasonMissing = outcome === 'LOST' && (!reason || (reason === 'OTHER' && note.trim().length < 2));
  const canSave = Boolean(outcome) && !timeMissing && !reasonMissing;

  return (
    <Modal
      open
      size="sm"
      title="Natija"
      description={`${lead.name}: nima bo‘ldi? Bugungi follow-up bajarildi deb yopiladi.`}
      onClose={onClose}
      closeDisabled={save.isPending}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={save.isPending}>
            Bekor qilish
          </Button>
          <Button loading={save.isPending} disabled={!canSave} onClick={() => save.mutate()}>
            Saqlash
          </Button>
        </>
      }
    >
      {formError && (
        <Alert tone="error" className="mb-4">
          {formError}
        </Alert>
      )}
      <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Natija">
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={outcome === option.value}
            onClick={() => {
              setOutcome(option.value);
              setFormError(null);
              if (option.time === null) setNextAt('');
            }}
            className={cn(
              'focus-ring rounded-lg border px-3 py-2 text-left text-body transition-colors',
              outcome === option.value
                ? option.value === 'LOST'
                  ? 'border-danger-border bg-danger-subtle text-danger'
                  : 'border-primary bg-primary-subtle text-primary'
                : 'border-border text-fg hover:bg-surface-muted',
            )}
          >
            {option.label}
          </button>
        ))}
      </div>

      {outcome === 'LOST' && (
        <div className="mt-4 flex flex-wrap gap-2" role="radiogroup" aria-label="Yo‘qotilish sababi">
          {LOST_REASON_CODES.map((code) => (
            <button
              key={code}
              type="button"
              role="radio"
              aria-checked={reason === code}
              onClick={() => setReason(code)}
              className={cn(
                'rounded-full border px-3 py-1 text-caption transition-colors',
                reason === code ? 'border-danger-border bg-danger-subtle text-danger' : 'border-border text-fg-muted hover:bg-surface-muted hover:text-fg',
              )}
            >
              {LOST_REASON_LABELS[code]}
            </button>
          ))}
          {reason === 'SEASON' && <p className="w-full text-caption text-fg-muted">15-fevralda lid qayta «Qayta qo‘ng‘iroq»ga tushadi.</p>}
        </div>
      )}

      {selected?.time && (
        <div className="mt-4">
          <FormField label={selected.timeLabel ?? 'Vaqt'} htmlFor="outcome-nextAt" required={selected.time === 'required'} {...(selected.hint ? { hint: selected.hint } : {})}>
            <Input
              id="outcome-nextAt"
              type="datetime-local"
              min={toDateTimeInputValue(new Date())}
              value={nextAt}
              onChange={(event) => setNextAt(event.target.value)}
            />
          </FormField>
        </div>
      )}

      <div className="mt-4">
        <FormField label="Izoh" htmlFor="outcome-note" required={outcome === 'LOST' && reason === 'OTHER'}>
          <Textarea
            id="outcome-note"
            rows={2}
            maxLength={500}
            value={note}
            placeholder={outcome === 'TRIAL_BOOKED' ? 'Masalan: shanba 15:00, Python guruhi' : 'Ixtiyoriy'}
            onChange={(event) => setNote(event.target.value)}
          />
        </FormField>
      </div>
    </Modal>
  );
}
