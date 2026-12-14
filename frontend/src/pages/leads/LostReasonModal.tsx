import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { FormField } from '@/components/ui/FormField';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { Textarea } from '@/components/ui/Textarea';
import { cn } from '@/lib/cn';
import type { LeadLostReason } from '@/types/lead';
import { businessToday } from '@/utils/billingLabels';
import { LOST_REASON_CODES, LOST_REASON_LABELS, nextSpringRecontact } from '@/utils/leadLabels';

export interface LostReasonInput {
  lostReasonCode: LeadLostReason;
  lostReason?: string;
  recontactAt?: string;
}

interface LostReasonModalProps {
  leadName: string;
  loading?: boolean;
  onClose: () => void;
  onConfirm: (input: LostReasonInput) => void;
}

function plusDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

/** Yo'qotish sababi ro'yxatdan; "Qish / keyinroq" — 15-fevralda qayta aloqa (sanani o'zgartirish mumkin) */
export function LostReasonModal({ leadName, loading = false, onClose, onConfirm }: LostReasonModalProps) {
  const today = businessToday();
  const [code, setCode] = useState<LeadLostReason | null>(null);
  const [comment, setComment] = useState('');
  const [recontactAt, setRecontactAt] = useState('');
  const trimmed = comment.trim();
  const commentRequired = code === 'OTHER';
  const canSave = code !== null && (!commentRequired || trimmed.length >= 2);

  const choose = (next: LeadLostReason) => {
    setCode(next);
    // Mavsumiy sababda standart sana; boshqa sababga o'tilganda avtomatik sana olib tashlanadi
    if (next === 'SEASON') setRecontactAt(nextSpringRecontact(today));
    else if (recontactAt === nextSpringRecontact(today)) setRecontactAt('');
  };

  return (
    <Modal
      open
      size="sm"
      title="Lead yo‘qotildi"
      description={`${leadName} nima sababdan yo‘qotildi? Sabab hisobotlarda ko‘rinadi.`}
      onClose={onClose}
      closeDisabled={loading}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={loading}>
            Bekor qilish
          </Button>
          <Button
            variant="danger"
            loading={loading}
            disabled={!canSave}
            onClick={() =>
              code &&
              onConfirm({ lostReasonCode: code, ...(trimmed ? { lostReason: trimmed } : {}), ...(recontactAt ? { recontactAt } : {}) })
            }
          >
            Saqlash
          </Button>
        </>
      }
    >
      <div className="mb-4 flex flex-wrap gap-2" role="radiogroup" aria-label="Yo‘qotilish sababi">
        {LOST_REASON_CODES.map((item) => (
          <button
            key={item}
            type="button"
            role="radio"
            aria-checked={code === item}
            onClick={() => choose(item)}
            className={cn(
              'rounded-full border px-3 py-1 text-caption transition-colors',
              code === item
                ? 'border-danger-border bg-danger-subtle text-danger'
                : 'border-border text-fg-muted hover:bg-surface-muted hover:text-fg',
            )}
          >
            {LOST_REASON_LABELS[item]}
          </button>
        ))}
      </div>
      <FormField label="Izoh" htmlFor="lost-reason" required={commentRequired}>
        <Textarea
          id="lost-reason"
          value={comment}
          maxLength={255}
          onChange={(event) => setComment(event.target.value)}
          placeholder={commentRequired ? 'Sababni qisqacha yozing' : 'Ixtiyoriy: ota-ona nima dedi'}
          className="min-h-20"
        />
      </FormField>
      <div className="mt-4">
        <FormField
          label="Qayta aloqa sanasi"
          htmlFor="lost-recontact"
          hint="Shu kuni lid «Qayta qo‘ng‘iroq»ga qaytadi va sizga follow-up tushadi."
        >
          <Input
            id="lost-recontact"
            type="date"
            min={plusDays(today, 1)}
            max={plusDays(today, 400)}
            value={recontactAt}
            onChange={(event) => setRecontactAt(event.target.value)}
          />
          <div className="mt-2 flex flex-wrap gap-1">
            <Button size="sm" variant="ghost" onClick={() => setRecontactAt(plusDays(today, 30))}>
              1 oydan keyin
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setRecontactAt(nextSpringRecontact(today))}>
              Bahorda (15-fevral)
            </Button>
            {recontactAt && (
              <Button size="sm" variant="ghost" onClick={() => setRecontactAt('')}>
                Kerak emas
              </Button>
            )}
          </div>
        </FormField>
      </div>
    </Modal>
  );
}
