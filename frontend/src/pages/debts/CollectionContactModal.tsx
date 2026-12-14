import { useMutation, useQuery } from '@tanstack/react-query';
import { Phone } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Alert } from '@/components/ui/Alert';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { CurrencyInput } from '@/components/ui/CurrencyInput';
import { FormField } from '@/components/ui/FormField';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { Select } from '@/components/ui/Select';
import { Textarea } from '@/components/ui/Textarea';
import { getErrorMessage } from '@/lib/api';
import { cn } from '@/lib/cn';
import { queryKeys } from '@/lib/queryKeys';
import { collectionService } from '@/services/collection.service';
import type { CollectionChannel, CollectionResult, CollectionRow } from '@/types/collection';
import { businessToday } from '@/utils/billingLabels';
import { COLLECTION_CHANNEL_LABELS, COLLECTION_RESULT_LABELS, COLLECTION_RESULT_TONES } from '@/utils/collectionLabels';
import { formatDate, formatDateTime, formatMoney, formatPhone } from '@/utils/format';

const RESULTS = Object.keys(COLLECTION_RESULT_LABELS) as CollectionResult[];
const CHANNELS = Object.keys(COLLECTION_CHANNEL_LABELS) as CollectionChannel[];
/** Keyingi aloqa sanasi kerak bo'ladigan natijalar ("javob bermadi" — standart: ertaga) */
const NEEDS_NEXT_CONTACT: ReadonlySet<CollectionResult> = new Set(['NO_ANSWER', 'CALL_BACK', 'CLAIMS_PAID', 'REFUSED', 'OTHER']);

function plusDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

interface CollectionContactModalProps {
  row: CollectionRow;
  onClose: () => void;
  onSaved: () => void;
}

/** Qarzdor bilan aloqa natijasi: bir bosishda natija, va'da sanasi yoki keyingi aloqa kuni */
export function CollectionContactModal({ row, onClose, onSaved }: CollectionContactModalProps) {
  const today = businessToday();
  const owed = row.overdueAmount + row.dueTodayAmount;
  const [result, setResult] = useState<CollectionResult | null>(null);
  const [channel, setChannel] = useState<CollectionChannel>('CALL');
  const [promisedDate, setPromisedDate] = useState(plusDays(today, 1));
  const [promisedAmount, setPromisedAmount] = useState<number | null>(owed > 0 ? owed : row.dueSoonAmount || null);
  const [nextContactDate, setNextContactDate] = useState('');
  const [note, setNote] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const history = useQuery({ queryKey: queryKeys.debts.collectionContacts(row.student.id), queryFn: () => collectionService.contacts(row.student.id) });

  const save = useMutation({
    mutationFn: () =>
      collectionService.createContact({
        studentId: row.student.id,
        channel,
        result: result!,
        ...(result === 'PROMISED' ? { promisedDate, promisedAmount } : {}),
        ...(result !== 'PROMISED' && nextContactDate ? { nextContactDate } : {}),
        note: note.trim() || null,
      }),
    onSuccess: ({ message }) => {
      toast.success(message);
      onSaved();
    },
    onError: (error) => setFormError(getErrorMessage(error)),
  });

  const pick = (next: CollectionResult) => {
    setResult(next);
    setFormError(null);
    if (NEEDS_NEXT_CONTACT.has(next) && !nextContactDate) setNextContactDate(plusDays(today, next === 'CALL_BACK' ? 2 : 1));
  };

  const phones = [
    { label: 'Ota-ona', value: row.student.parentPhone },
    { label: 'O‘quvchi', value: row.student.phone },
  ].filter((item): item is { label: string; value: string } => Boolean(item.value));

  return (
    <Modal
      open
      size="lg"
      title="Aloqa natijasi"
      description={`${row.student.firstName} ${row.student.lastName} · ${row.student.code}`}
      onClose={onClose}
      closeDisabled={save.isPending}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={save.isPending}>
            Yopish
          </Button>
          <Button loading={save.isPending} disabled={!result || (result === 'PROMISED' && !promisedDate)} onClick={() => save.mutate()}>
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
      <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md bg-surface-muted px-3 py-2 text-body">
        <span>
          Qarz: <strong className="text-danger">{formatMoney(owed)}</strong>
          {row.overdueDays > 0 && <span className="text-fg-muted"> · {row.overdueDays} kun kechikdi</span>}
        </span>
        {phones.map((phone) => (
          <a key={phone.label} href={`tel:${phone.value}`} className="focus-ring inline-flex items-center gap-1 rounded-sm text-primary hover:underline">
            <Phone className="size-3.5" aria-hidden />
            {phone.label}: {formatPhone(phone.value)}
          </a>
        ))}
      </div>

      <fieldset className="mb-4">
        <legend className="mb-2 text-label text-fg">Natija</legend>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {RESULTS.map((item) => (
            <button
              key={item}
              type="button"
              aria-pressed={result === item}
              onClick={() => pick(item)}
              className={cn(
                'focus-ring rounded-md border px-3 py-2 text-left text-body transition-colors',
                result === item ? 'border-primary bg-primary-subtle text-primary' : 'border-border bg-surface text-fg hover:bg-surface-muted',
              )}
            >
              {COLLECTION_RESULT_LABELS[item]}
            </button>
          ))}
        </div>
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="Aloqa turi" htmlFor="collection-channel">
          <Select id="collection-channel" value={channel} onChange={(event) => setChannel(event.target.value as CollectionChannel)}>
            {CHANNELS.map((item) => (
              <option key={item} value={item}>
                {COLLECTION_CHANNEL_LABELS[item]}
              </option>
            ))}
          </Select>
        </FormField>
        {result === 'PROMISED' ? (
          <>
            <FormField label="Qachon to‘laydi" htmlFor="collection-promised-date" required>
              <Input id="collection-promised-date" type="date" min={today} max={plusDays(today, 60)} value={promisedDate} onChange={(event) => setPromisedDate(event.target.value)} />
            </FormField>
            <FormField label="Qancha to‘laydi" htmlFor="collection-promised-amount" hint="Bo‘sh qolsa — istalgan to‘lov va’dani bajaradi">
              <CurrencyInput id="collection-promised-amount" value={promisedAmount} onValueChange={setPromisedAmount} />
            </FormField>
          </>
        ) : (
          <FormField label="Keyingi aloqa" htmlFor="collection-next-date" hint="Shu kungacha “Bugungi ish”da ko‘rinmaydi">
            <Input id="collection-next-date" type="date" min={today} max={plusDays(today, 60)} value={nextContactDate} onChange={(event) => setNextContactDate(event.target.value)} />
            <div className="mt-2 flex flex-wrap gap-1">
              {[
                { label: 'Ertaga', days: 1 },
                { label: '3 kundan keyin', days: 3 },
                { label: '1 haftadan keyin', days: 7 },
              ].map((option) => (
                <Button key={option.days} size="sm" variant="ghost" onClick={() => setNextContactDate(plusDays(today, option.days))}>
                  {option.label}
                </Button>
              ))}
            </div>
          </FormField>
        )}
      </div>

      <div className="mt-4">
        <FormField label="Izoh" htmlFor="collection-note">
          <Textarea id="collection-note" rows={2} maxLength={500} value={note} placeholder="Masalan: oylik 15-sanada tushadi" onChange={(event) => setNote(event.target.value)} />
        </FormField>
      </div>

      <section className="mt-6" aria-label="Aloqa tarixi">
        <h3 className="mb-2 text-label text-fg">Aloqa tarixi</h3>
        {history.isPending ? (
          <p className="text-caption text-fg-muted">Yuklanmoqda…</p>
        ) : history.data && history.data.length > 0 ? (
          <ul className="divide-y divide-border rounded-md border border-border">
            {history.data.map((item) => (
              <li key={item.id} className="px-3 py-2 text-body">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={COLLECTION_RESULT_TONES[item.result]}>{COLLECTION_RESULT_LABELS[item.result]}</Badge>
                  {item.promisedDate && (
                    <span className="text-fg">
                      {formatDate(item.promisedDate)}
                      {item.promisedAmount !== null && ` · ${formatMoney(item.promisedAmount)}`}
                    </span>
                  )}
                  {item.nextContactDate && <span className="text-fg-muted">Keyingi aloqa: {formatDate(item.nextContactDate)}</span>}
                  <span className="ml-auto text-caption text-fg-muted">
                    {formatDateTime(item.createdAt)}
                    {item.by && ` · ${item.by.firstName} ${item.by.lastName}`}
                  </span>
                </div>
                {item.note && <p className="mt-1 text-caption text-fg-muted">{item.note}</p>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-caption text-fg-muted">Hali aloqa yozilmagan.</p>
        )}
      </section>
    </Modal>
  );
}
