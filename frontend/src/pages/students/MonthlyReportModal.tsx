import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { ErrorState } from '@/components/ui/ErrorState';
import { FormField } from '@/components/ui/FormField';
import { Modal } from '@/components/ui/Modal';
import { Select } from '@/components/ui/Select';
import { Skeleton } from '@/components/ui/Skeleton';
import { queryKeys } from '@/lib/queryKeys';
import { studentsService } from '@/services/students.service';
import { businessToday, periodKeyLabel } from '@/utils/billingLabels';

/** Tugagan oxirgi `count` oy: "2026-11", "2026-10", ... */
function finishedMonths(today: string, count: number): string[] {
  let year = Number(today.slice(0, 4));
  let month = Number(today.slice(5, 7));
  const keys: string[] = [];
  for (let index = 0; index < count; index += 1) {
    month -= 1;
    if (month === 0) {
      month = 12;
      year -= 1;
    }
    keys.push(`${year}-${String(month).padStart(2, '0')}`);
  }
  return keys;
}

/**
 * Ota-onaga har oyning 1-kuni Telegramda ketadigan oylik hisobot — xodim oldindan ko'radi
 * (davomat, imtihon, uy vazifasi, to'lov). Faqat mavjud ma'lumotdan quriladi.
 */
export function MonthlyReportModal({ student, onClose }: { student: { id: string; name: string }; onClose: () => void }) {
  const months = useMemo(() => finishedMonths(businessToday(), 6), []);
  const [month, setMonth] = useState(months[0]!);
  const reportQuery = useQuery({
    queryKey: queryKeys.students.monthlyReport(student.id, month),
    queryFn: () => studentsService.monthlyReport(student.id, month),
  });

  return (
    <Modal
      open
      size="md"
      title="Oylik hisobot"
      description={`${student.name} — ota-onaga har oyning 1-kuni Telegram va kabinetda yuboriladi.`}
      onClose={onClose}
      footer={
        <Button variant="secondary" onClick={onClose}>
          Yopish
        </Button>
      }
    >
      <FormField label="Oy" htmlFor="monthly-report-month">
        <Select id="monthly-report-month" value={month} onChange={(event) => setMonth(event.target.value)}>
          {months.map((key) => (
            <option key={key} value={key}>
              {periodKeyLabel(key)}
            </option>
          ))}
        </Select>
      </FormField>
      <div className="mt-4">
        {reportQuery.isPending ? (
          <Skeleton className="h-32 w-full" />
        ) : reportQuery.isError ? (
          <ErrorState error={reportQuery.error} onRetry={() => void reportQuery.refetch()} />
        ) : (
          <div className="rounded-control border border-border bg-surface-muted p-3">
            <p className="mb-2 text-body font-medium text-fg">
              Oylik hisobot · {reportQuery.data.student.fullName} · {reportQuery.data.month.label}
            </p>
            <ul className="space-y-1 text-body text-fg">
              {reportQuery.data.lines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Modal>
  );
}
