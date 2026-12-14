import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { FormField } from '@/components/ui/FormField';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { getErrorMessage } from '@/lib/api';
import { studentsService } from '@/services/students.service';
import { businessToday } from '@/utils/billingLabels';
import { nextSpringRecontact } from '@/utils/leadLabels';
import { shiftDate } from '@/utils/staffAttendanceLabels';

interface ReturnDateModalProps {
  student: { id: string; name: string; expectedReturnAt: string | null };
  onClose: () => void;
  onSaved: () => void;
}

/** Muzlatilgan / ketgan o'quvchining qaytish kunini o'zgartirish — shu kuni mas'ulga vazifa tushadi */
export function ReturnDateModal({ student, onClose, onSaved }: ReturnDateModalProps) {
  const today = businessToday();
  const [returnDate, setReturnDate] = useState(student.expectedReturnAt && student.expectedReturnAt > today ? student.expectedReturnAt : '');
  const [formError, setFormError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: () => studentsService.setReturnDate(student.id, returnDate || null),
    onSuccess: (result) => {
      toast.success(result.message);
      onSaved();
    },
    onError: (error) => setFormError(getErrorMessage(error)),
  });

  return (
    <Modal
      open
      size="sm"
      title="Qaytish kuni"
      description={`${student.name} — qachon qaytishi kutilmoqda? Shu kuni sizga «bog‘laning» vazifasi tushadi.`}
      onClose={onClose}
      closeDisabled={save.isPending}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={save.isPending}>
            Bekor qilish
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending} disabled={returnDate === (student.expectedReturnAt ?? '')}>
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
      <FormField label="Qaytish kuni" htmlFor="return-date" hint="Bo‘sh qoldirilsa — qaytish kuni olib tashlanadi">
        <Input
          id="return-date"
          type="date"
          min={shiftDate(today, 1)}
          max={shiftDate(today, 365)}
          value={returnDate}
          onChange={(event) => setReturnDate(event.target.value)}
        />
        <div className="mt-2 flex flex-wrap gap-1">
          <Button size="sm" variant="ghost" onClick={() => setReturnDate(shiftDate(today, 7))}>
            1 haftadan keyin
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setReturnDate(shiftDate(today, 30))}>
            1 oydan keyin
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setReturnDate(nextSpringRecontact(today))}>
            Bahorda (15-fevral)
          </Button>
        </div>
      </FormField>
    </Modal>
  );
}
