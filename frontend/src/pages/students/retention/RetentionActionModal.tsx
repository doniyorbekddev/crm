import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { FormField } from '@/components/ui/FormField';
import { Modal } from '@/components/ui/Modal';
import { Textarea } from '@/components/ui/Textarea';
import { getErrorMessage } from '@/lib/api';
import { cn } from '@/lib/cn';
import { queryKeys } from '@/lib/queryKeys';
import { studentsService } from '@/services/students.service';
import type { RetentionActionKind } from '@/types/student';
import { formatDateTime } from '@/utils/format';
import { RETENTION_ACTION_LABELS, RETENTION_ACTION_ORDER } from '@/utils/studentLabels';

interface RetentionActionModalProps {
  student: { id: string; name: string };
  onClose: () => void;
  onSaved?: () => void;
}

/** Xavfdagi o'quvchi bilan ko'rilgan chorani yozish; pastda oldingi choralar */
export function RetentionActionModal({ student, onClose, onSaved }: RetentionActionModalProps) {
  const queryClient = useQueryClient();
  const [kind, setKind] = useState<RetentionActionKind | null>(null);
  const [note, setNote] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const trimmed = note.trim();
  const noteRequired = kind === 'OTHER';
  const canSave = kind !== null && (!noteRequired || trimmed.length >= 2);

  const historyQuery = useQuery({
    queryKey: queryKeys.students.retentionActions(student.id),
    queryFn: () => studentsService.retentionActions(student.id),
  });

  const save = useMutation({
    mutationFn: () => studentsService.addRetentionAction(student.id, { kind: kind!, ...(trimmed ? { note: trimmed } : {}) }),
    onSuccess: (result) => {
      toast.success(result.message);
      void queryClient.invalidateQueries({ queryKey: queryKeys.students.all });
      onSaved?.();
      onClose();
    },
    onError: (error) => setFormError(getErrorMessage(error)),
  });

  const history = historyQuery.data ?? [];

  return (
    <Modal
      open
      size="sm"
      title="Chora yozish"
      description={`${student.name} bilan nima qilindi? Choralar haftalik ro‘yxatda ko‘rinadi.`}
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
      {formError && (
        <Alert tone="error" className="mb-4">
          {formError}
        </Alert>
      )}
      <div className="mb-4 flex flex-wrap gap-2" role="radiogroup" aria-label="Chora turi">
        {RETENTION_ACTION_ORDER.map((item) => (
          <button
            key={item}
            type="button"
            role="radio"
            aria-checked={kind === item}
            onClick={() => setKind(item)}
            className={cn(
              'rounded-full border px-3 py-1 text-caption transition-colors',
              kind === item ? 'border-primary bg-primary-subtle text-primary' : 'border-border text-fg-muted hover:bg-surface-muted hover:text-fg',
            )}
          >
            {RETENTION_ACTION_LABELS[item]}
          </button>
        ))}
      </div>
      <FormField label="Izoh" htmlFor="retention-note" required={noteRequired}>
        <Textarea
          id="retention-note"
          rows={2}
          maxLength={500}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          placeholder={noteRequired ? 'Nima qilinganini qisqacha yozing' : 'Ixtiyoriy: kelishuv, keyingi qadam'}
        />
      </FormField>
      {history.length > 0 && (
        <div className="mt-4">
          <p className="mb-1 text-caption font-medium text-fg-muted">Oldingi choralar</p>
          <ul className="max-h-40 space-y-1.5 overflow-y-auto">
            {history.slice(0, 10).map((item) => (
              <li key={item.id} className="text-caption text-fg-muted">
                <span className="text-fg">{item.label}</span>
                {item.note && ` — ${item.note}`}
                <span className="block text-fg-subtle">
                  {formatDateTime(item.createdAt)}
                  {item.user && ` · ${item.user.name}`}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Modal>
  );
}
