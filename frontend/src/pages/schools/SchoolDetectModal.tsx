import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { ErrorState } from '@/components/ui/ErrorState';
import { Modal } from '@/components/ui/Modal';
import { Skeleton } from '@/components/ui/Skeleton';
import { getErrorMessage } from '@/lib/api';
import { queryKeys } from '@/lib/queryKeys';
import { schoolsService } from '@/services/schools.service';
import { formatNumber } from '@/utils/format';

/**
 * Manzil va izohdan maktabni aniqlash: "31-maktab tarafdan" → 31-maktab. Tanlanganlar bog'lanadi (maktab yo'q bo'lsa
 * yaratiladi); maktabi qo'lda yozilganlar o'zgarmaydi.
 */
export function SchoolDetectModal({ onClose, onApplied }: { onClose: () => void; onApplied: () => void }) {
  const detectQuery = useQuery({ queryKey: queryKeys.schools.detect, queryFn: schoolsService.detect });
  // Standart: hammasi tanlangan — olib tashlanganlari saqlanadi
  const [excluded, setExcluded] = useState<Set<number>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const items = detectQuery.data ?? [];
  const selected = new Set(items.filter((item) => !excluded.has(item.number)).map((item) => item.number));

  const apply = useMutation({
    mutationFn: () => schoolsService.applyDetection([...selected]),
    onSuccess: (result) => {
      const { schoolsCreated, leadsLinked, studentsLinked } = result.data;
      toast.success(`${result.message}: ${leadsLinked} ta lid, ${studentsLinked} ta o‘quvchi; ${schoolsCreated} ta yangi maktab`);
      onApplied();
    },
    onError: (failure) => setError(getErrorMessage(failure)),
  });

  const totals = items.filter((item) => selected.has(item.number)).reduce((sum, item) => ({ leads: sum.leads + item.leads, students: sum.students + item.students }), { leads: 0, students: 0 });

  return (
    <Modal
      open
      size="lg"
      title="Manzildan maktabni aniqlash"
      description="Maktabi yozilmagan lid va o‘quvchilarning manzili yoki izohidagi raqam bo‘yicha"
      onClose={onClose}
      closeDisabled={apply.isPending}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={apply.isPending}>
            Bekor qilish
          </Button>
          <Button onClick={() => apply.mutate()} loading={apply.isPending} disabled={selected.size === 0}>
            Bog‘lash ({formatNumber(totals.leads)} lid, {formatNumber(totals.students)} o‘quvchi)
          </Button>
        </>
      }
    >
      {detectQuery.isPending ? (
        <Skeleton className="h-48 w-full" />
      ) : detectQuery.isError ? (
        <ErrorState error={detectQuery.error} onRetry={() => void detectQuery.refetch()} />
      ) : items.length === 0 ? (
        <p className="text-body text-fg-muted">Manzilida maktab raqami bor, lekin maktabi yozilmagan lid yoki o‘quvchi yo‘q.</p>
      ) : (
        <div className="space-y-3">
          {error && <Alert tone="error">{error}</Alert>}
          <ul className="max-h-[50vh] divide-y divide-border overflow-y-auto rounded-control border border-border">
            {items.map((item) => (
              <li key={item.number} className="flex items-start justify-between gap-3 px-3 py-2.5">
                <div className="min-w-0">
                  <Checkbox
                    label={item.school ? item.school.name : `${item.suggestedName} (yangi)`}
                    checked={selected.has(item.number)}
                    onChange={(event) =>
                      setExcluded((current) => {
                        const next = new Set(current);
                        if (event.target.checked) next.delete(item.number);
                        else next.add(item.number);
                        return next;
                      })
                    }
                  />
                  <p className="mt-0.5 truncate pl-6 text-caption text-fg-subtle">{item.samples.join(' · ')}</p>
                </div>
                <span className="shrink-0 text-caption text-fg-muted tabular-nums">
                  {item.leads} lid · {item.students} o‘quvchi
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Modal>
  );
}
