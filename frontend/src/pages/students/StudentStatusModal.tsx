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
import { studentsService } from '@/services/students.service';
import type { StudentItem, StudentLeaveReason, StudentStatus } from '@/types/student';
import { businessToday } from '@/utils/billingLabels';
import { nextSpringRecontact } from '@/utils/leadLabels';
import { shiftDate } from '@/utils/staffAttendanceLabels';
import { LEAVE_REASON_LABELS, LEAVE_REASON_ORDER, STUDENT_STATUS_LABELS, STUDENT_STATUS_ORDER } from '@/utils/studentLabels';

const STATUS_HINTS: Record<StudentStatus, string> = {
  ACTIVE: 'O‘quvchi darslarga qatnaydi va davomat jurnalida ko‘rinadi.',
  FROZEN: 'Vaqtincha to‘xtatilgan — davomat jurnalida ko‘rinmaydi. Bugundan keyingi to‘lanmagan oylar uchun to‘lov yozilmaydi.',
  COMPLETED: 'Kursni tugatgan, lekin hujjat topshirilmagan.',
  GRADUATED: 'Kursni to‘liq bitirgan.',
  ALUMNI: 'Bitirgan va markaz bilan aloqada qoladi — tavsiya va qayta yozilish uchun.',
  DROPPED: 'O‘qishni tashlab ketgan — davomat jurnalida ko‘rinmaydi.',
};

/** Qaytish kuni oralig'i — backend bilan bir xil (ertadan bir yilgacha) */
const MAX_RETURN_DAYS = 365;

interface StudentStatusModalProps {
  student: StudentItem;
  onClose: () => void;
  onSaved: () => void;
}

/**
 * Holatni o'zgartirish. Muzlatish va tashlab ketishda sabab ro'yxatdan tanlanadi (oylik chiqib ketish
 * tahlili shu bo'yicha); muzlatishda qaytish kuni ham majburiy — shu kuni mas'ulga "bog'laning" vazifasi tushadi.
 */
export function StudentStatusModal({ student, onClose, onSaved }: StudentStatusModalProps) {
  const today = businessToday();
  const [status, setStatus] = useState<StudentStatus>(student.status);
  const [reasonCode, setReasonCode] = useState<StudentLeaveReason | null>(null);
  const [reason, setReason] = useState('');
  const [returnDate, setReturnDate] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const leaving = status === 'FROZEN' || status === 'DROPPED';
  const trimmed = reason.trim();
  const commentRequired = leaving && reasonCode === 'OTHER';
  const returnRequired = status === 'FROZEN';
  const missing =
    status === student.status ||
    (leaving && reasonCode === null) ||
    (commentRequired && trimmed.length < 2) ||
    (returnRequired && returnDate === '');

  const save = useMutation({
    mutationFn: () =>
      studentsService.setStatus(student.id, {
        status,
        ...(trimmed ? { reason: trimmed } : {}),
        ...(leaving && reasonCode ? { reasonCode } : {}),
        ...(leaving && returnDate ? { returnDate } : {}),
      }),
    onSuccess: (result) => {
      toast.success(result.message);
      onSaved();
    },
    onError: (error) => setFormError(getErrorMessage(error)),
  });

  const chooseReason = (next: StudentLeaveReason) => {
    setReasonCode(next);
    // Qish sababida standart qaytish kuni — bahor; boshqa sababga o'tilganda avtomatik sana olib tashlanadi
    if (next === 'SEASON' && returnDate === '') setReturnDate(nextSpringRecontact(today));
    else if (next !== 'SEASON' && returnDate === nextSpringRecontact(today)) setReturnDate('');
  };

  return (
    <Modal
      open
      title="Holatni o‘zgartirish"
      description={`${student.firstName} ${student.lastName} · ${student.code}`}
      onClose={onClose}
      closeDisabled={save.isPending}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={save.isPending}>
            Bekor qilish
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending} disabled={missing}>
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
      {student.status === 'FROZEN' && status !== 'FROZEN' && (
        <Alert tone="info" className="mb-4">
          Muzlatishdan chiqarilganda bugundan keyingi oylar uchun to‘lov yana yoziladi. Muzlatilgan davrdagi oylar yozilmaydi.
        </Alert>
      )}
      <FormField label="Yangi holat" htmlFor="student-status" hint={STATUS_HINTS[status]}>
        <Select id="student-status" value={status} onChange={(event) => setStatus(event.target.value as StudentStatus)}>
          {STUDENT_STATUS_ORDER.map((item) => (
            <option key={item} value={item}>
              {STUDENT_STATUS_LABELS[item]}
            </option>
          ))}
        </Select>
      </FormField>

      {leaving && (
        <div className="mt-4">
          <p className="mb-2 text-body font-medium text-fg">
            Sabab <span className="text-danger">*</span>
          </p>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Muzlatish yoki ketish sababi">
            {LEAVE_REASON_ORDER.map((item) => (
              <button
                key={item}
                type="button"
                role="radio"
                aria-checked={reasonCode === item}
                onClick={() => chooseReason(item)}
                className={cn(
                  'rounded-full border px-3 py-1 text-caption transition-colors',
                  reasonCode === item
                    ? 'border-warning-border bg-warning-subtle text-warning'
                    : 'border-border text-fg-muted hover:bg-surface-muted hover:text-fg',
                )}
              >
                {LEAVE_REASON_LABELS[item]}
              </button>
            ))}
          </div>
        </div>
      )}

      {leaving && (
        <div className="mt-4">
          <FormField
            label="Qaytish kuni"
            htmlFor="student-return-date"
            required={returnRequired}
            hint={
              returnRequired
                ? 'Shu kuni sizga «bog‘laning» vazifasi tushadi. Keyin o‘zgartirish mumkin.'
                : 'Ixtiyoriy: qaytishi mumkin bo‘lsa, shu kuni sizga «bog‘laning» vazifasi tushadi.'
            }
          >
            <Input
              id="student-return-date"
              type="date"
              min={shiftDate(today, 1)}
              max={shiftDate(today, MAX_RETURN_DAYS)}
              value={returnDate}
              onChange={(event) => setReturnDate(event.target.value)}
            />
            <div className="mt-2 flex flex-wrap gap-1">
              <Button size="sm" variant="ghost" onClick={() => setReturnDate(shiftDate(today, 14))}>
                2 haftadan keyin
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setReturnDate(shiftDate(today, 30))}>
                1 oydan keyin
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setReturnDate(nextSpringRecontact(today))}>
                Bahorda (15-fevral)
              </Button>
              {returnDate && !returnRequired && (
                <Button size="sm" variant="ghost" onClick={() => setReturnDate('')}>
                  Kerak emas
                </Button>
              )}
            </div>
          </FormField>
        </div>
      )}

      <div className="mt-4">
        <FormField
          label="Izoh"
          htmlFor="student-status-reason"
          required={commentRequired}
          hint={commentRequired ? '«Boshqa sabab» tanlanganda izoh majburiy' : 'Ixtiyoriy — holat tarixida va audit jurnalida saqlanadi'}
        >
          <Textarea
            id="student-status-reason"
            rows={2}
            maxLength={255}
            value={reason}
            placeholder="Masalan: oilaviy sabablarga ko‘ra 2 oyga to‘xtatdi"
            onChange={(event) => setReason(event.target.value)}
          />
        </FormField>
      </div>
    </Modal>
  );
}
