import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Send } from 'lucide-react';
import { toast } from 'sonner';
import { QrCode } from '@/components/QrCode';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { ErrorState } from '@/components/ui/ErrorState';
import { Modal } from '@/components/ui/Modal';
import { Skeleton } from '@/components/ui/Skeleton';
import { getErrorMessage } from '@/lib/api';
import { queryKeys } from '@/lib/queryKeys';
import { studentsService } from '@/services/students.service';
import { formatDate, formatPhone } from '@/utils/format';

interface ParentTelegramModalProps {
  student: { id: string; name: string };
  /** To'lovdan keyin ochilganda — sarlavha va "Keyinroq" tugmasi */
  afterPayment?: boolean;
  onClose: () => void;
}

/**
 * Ota-onani Telegram botga ulash: QR kodni ota-ona telefon kamerasi bilan skanerlaydi → bot ochiladi →
 * «Start». Ota-ona yozuvi bo'lmasa, o'quvchi kartasidagi ota-ona telefonidan yaratiladi.
 * Ulangandan keyin ota-ona har oy hisobot, to'lov eslatmasi va dars qoldirish xabarlarini oladi.
 */
export function ParentTelegramModal({ student, afterPayment = false, onClose }: ParentTelegramModalProps) {
  const queryClient = useQueryClient();
  const statusQuery = useQuery({
    queryKey: queryKeys.students.parentTelegram(student.id),
    queryFn: () => studentsService.parentTelegram(student.id),
  });

  const invite = useMutation({
    mutationFn: () => studentsService.parentTelegramInvite(student.id),
    onSuccess: (result) => {
      if (result.data.created) {
        toast.success(`Ota-ona yozuvi yaratildi: ${result.data.parent.name}`);
        void queryClient.invalidateQueries({ queryKey: queryKeys.students.parents(student.id) });
        void queryClient.invalidateQueries({ queryKey: queryKeys.parents.all });
      }
    },
    onError: (error) => toast.error(getErrorMessage(error)),
  });

  const copy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      toast.success('Havola nusxalandi');
    } catch {
      toast.error('Nusxa olinmadi — qo‘lda ko‘chiring');
    }
  };

  const status = statusQuery.data;
  const link = invite.data?.data;

  return (
    <Modal
      open
      size="sm"
      title={afterPayment ? 'To‘lov qabul qilindi' : 'Ota-onani Telegramga ulash'}
      description={
        afterPayment
          ? `${student.name}ning ota-onasi hali Telegram botga ulanmagan. Hozir QR ko‘rsating — ota-ona har oy hisobot va to‘lov eslatmasini oladi.`
          : `${student.name} — ota-ona har oy hisobot, to‘lov eslatmasi va dars qoldirish xabarlarini Telegramda oladi.`
      }
      onClose={onClose}
      footer={
        <Button variant="secondary" onClick={onClose}>
          {afterPayment && !link ? 'Keyinroq' : 'Yopish'}
        </Button>
      }
    >
      {statusQuery.isPending ? (
        <Skeleton className="h-32 w-full" />
      ) : statusQuery.isError || !status ? (
        <ErrorState error={statusQuery.error} onRetry={() => void statusQuery.refetch()} />
      ) : status.linked ? (
        <Alert tone="success">
          Ota-ona Telegramga ulangan: {status.parents.filter((parent) => parent.linked).map((parent) => parent.name).join(', ')}
        </Alert>
      ) : !status.canCreate ? (
        <Alert tone="warning">O‘quvchi kartasida ota-ona telefoni yo‘q — avval «Tahrirlash» orqali telefonni kiriting.</Alert>
      ) : link ? (
        <div className="flex flex-col items-center gap-3 text-center">
          {link.linked ? (
            <Alert tone="success">Bu ota-ona allaqachon ulangan.</Alert>
          ) : link.deepLink ? (
            <>
              <QrCode value={link.deepLink} size={208} className="rounded-control border border-border" />
              <p className="text-body text-fg">
                {link.parent.name} · {formatPhone(link.parent.phone)}
              </p>
              <ol className="list-decimal space-y-0.5 pl-5 text-left text-caption text-fg-muted">
                <li>Ota-ona telefon kamerasi bilan QR kodni skanerlaydi.</li>
                <li>Telegram ochiladi — «Start» (Boshlash) tugmasini bosadi.</li>
                <li>Bot «ulandi» deb javob beradi — tayyor.</li>
              </ol>
              <div className="flex flex-wrap justify-center gap-2">
                <Button size="sm" variant="secondary" leftIcon={<Copy className="size-4" aria-hidden />} onClick={() => void copy(link.deepLink!)}>
                  Havolani nusxalash
                </Button>
              </div>
              {link.expiresAt && <p className="text-caption text-fg-subtle">Havola {formatDate(link.expiresAt)} gacha amal qiladi.</p>}
            </>
          ) : (
            <Alert tone="warning">Bot nomi sozlanmagan — havola yaratib bo‘lmadi. Administratorga murojaat qiling.</Alert>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {!status.enabled && <Alert tone="warning">Telegram bot serverda sozlanmagan — xabarlar yuborilmaydi.</Alert>}
          <p className="text-body text-fg-muted">
            {status.parents.length > 0
              ? `Ota-ona: ${status.parents.map((parent) => `${parent.name} (${formatPhone(parent.phone)})`).join(', ')}`
              : `Ota-ona telefoni: ${formatPhone(status.parentPhone ?? '')} — ota-ona yozuvi shu raqamdan yaratiladi.`}
          </p>
          <Button leftIcon={<Send className="size-4" aria-hidden />} loading={invite.isPending} onClick={() => invite.mutate()}>
            QR kodni ko‘rsatish
          </Button>
        </div>
      )}
    </Modal>
  );
}
