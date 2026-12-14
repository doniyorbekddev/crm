import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { TBody, TD, TH, THead, TR, Table, TableContainer } from '@/components/ui/Table';
import { getErrorMessage } from '@/lib/api';
import { queryKeys } from '@/lib/queryKeys';
import { studentsService } from '@/services/students.service';
import type { SourceAnalytics } from '@/types/analytics';
import type { StudentLeadLinks } from '@/types/student';
import { formatNumber } from '@/utils/format';
import { LEAD_STATUS_LABELS } from '@/utils/leadLabels';

/** Yo'qotish sabablari: qaysi sabab ko'p — marketing va sotuv shunga qarab ishlaydi */
export function LostReasonsCard({ data }: { data: SourceAnalytics }) {
  const total = data.lostReasons.reduce((sum, row) => sum + row.count, 0) + data.totals.lostWithoutReason;
  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle>Nega yo‘qotildi</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {total === 0 ? (
          <p className="text-body text-fg-muted">Tanlangan davrda yo‘qotilgan lead yo‘q</p>
        ) : (
          <ul className="space-y-2.5" aria-label="Yo‘qotish sabablari">
            {data.lostReasons.map((row) => (
              <li key={row.code}>
                <div className="flex items-baseline justify-between gap-3 text-body">
                  <span className="text-fg">{row.label}</span>
                  <span className="whitespace-nowrap tabular-nums text-fg-muted">
                    {formatNumber(row.count)} · {row.share}%
                  </span>
                </div>
                <div className="mt-1 h-1.5 rounded-full bg-surface-muted" aria-hidden>
                  <div className="h-full rounded-full bg-danger" style={{ width: `${Math.max(row.share, 2)}%` }} />
                </div>
              </li>
            ))}
          </ul>
        )}
        {data.totals.lostWithoutReason > 0 && (
          <p className="text-caption text-fg-muted">Sababi tanlanmagan: {formatNumber(data.totals.lostWithoutReason)} ta (eski yozuvlar)</p>
        )}
        <p className="border-t border-border pt-3 text-caption text-fg-muted">
          Qayta aloqa navbatida: <span className="font-medium text-fg">{formatNumber(data.pendingRecontacts)} ta</span> lead — sanasi kelganda «Qayta
          qo‘ng‘iroq»ga qaytadi va mas’ulga follow-up tushadi.
        </p>
      </CardContent>
    </Card>
  );
}

/**
 * Manbasi noma'lum (lidsiz) o'quvchilar: telefon + ism mos lidlarga bog'lash. Avval ro'yxat ko'rsatiladi,
 * keyin tasdiqlash bilan bog'lanadi — shundan keyin ular manba hisobotida (o'quvchi, tushum, ROI) ko'rinadi.
 */
export function StudentLeadLinksCard() {
  const queryClient = useQueryClient();
  const [preview, setPreview] = useState<StudentLeadLinks | null>(null);
  const [confirming, setConfirming] = useState(false);

  const check = useMutation({
    mutationFn: () => studentsService.linkLeads(false),
    onSuccess: (result) => setPreview(result.data),
    onError: (error) => toast.error(getErrorMessage(error)),
  });
  const apply = useMutation({
    mutationFn: () => studentsService.linkLeads(true),
    onSuccess: (result) => {
      toast.success(result.message);
      setConfirming(false);
      setPreview(result.data);
      void queryClient.invalidateQueries({ queryKey: queryKeys.analytics.all });
      void queryClient.invalidateQueries({ queryKey: queryKeys.leads.all });
    },
    onError: (error) => toast.error(getErrorMessage(error)),
  });

  return (
    <Card className="min-w-0">
      <CardHeader className="flex flex-wrap items-center justify-between gap-2">
        <CardTitle>Manbasi noma’lum o‘quvchilar</CardTitle>
        <Button size="sm" variant="secondary" loading={check.isPending} onClick={() => check.mutate()}>
          {preview ? 'Qayta tekshirish' : 'Tekshirish'}
        </Button>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-body text-fg-muted">
          Lidsiz qo‘shilgan o‘quvchilar telefon raqami va ismi bo‘yicha mos lidlarga bog‘lanadi — shunda ular qaysi reklamadan kelgani hisobotda
          ko‘rinadi. Bundan keyin yangi o‘quvchi qo‘shilganda bu avtomatik bo‘ladi.
        </p>
        {preview && (
          <>
            <p className="text-body text-fg">
              Lidsiz o‘quvchilar: <span className="font-medium">{formatNumber(preview.withoutLead)}</span> · bog‘lash mumkin:{' '}
              <span className="font-medium">{formatNumber(preview.candidates.length)}</span>
              {preview.linked > 0 && <span className="text-success"> · bog‘landi: {formatNumber(preview.linked)}</span>}
            </p>
            {preview.candidates.length > 0 && preview.linked === 0 && (
              <>
                <TableContainer className="max-h-72 overflow-y-auto">
                  <Table aria-label="Bog‘lanadigan o‘quvchilar">
                    <THead>
                      <tr>
                        <TH>O‘quvchi</TH>
                        <TH>Lead</TH>
                        <TH>Manba</TH>
                      </tr>
                    </THead>
                    <TBody>
                      {preview.candidates.map((row) => (
                        <TR key={row.student.id}>
                          <TD className="whitespace-nowrap text-fg">
                            {row.student.name} <span className="text-fg-subtle">{row.student.code}</span>
                          </TD>
                          <TD className="whitespace-nowrap text-fg-muted">
                            {row.lead.name} <span className="text-fg-subtle">{row.lead.code} · {LEAD_STATUS_LABELS[row.lead.status]}</span>
                          </TD>
                          <TD className="whitespace-nowrap text-fg-muted">{row.lead.source}</TD>
                        </TR>
                      ))}
                    </TBody>
                  </Table>
                </TableContainer>
                <Button onClick={() => setConfirming(true)}>Bog‘lash ({formatNumber(preview.candidates.length)})</Button>
              </>
            )}
          </>
        )}
      </CardContent>
      <ConfirmDialog
        open={confirming}
        title="O‘quvchilar lidlarga bog‘lansinmi?"
        description={`${preview?.candidates.length ?? 0} ta o‘quvchi ro‘yxatdagi lidlarga bog‘lanadi, lidlar «Sotildi» holatiga o‘tadi. Ikki yozuvli o‘quvchidan birinchisi olinadi.`}
        confirmLabel="Bog‘lash"
        tone="primary"
        loading={apply.isPending}
        onConfirm={() => apply.mutate()}
        onCancel={() => setConfirming(false)}
      />
    </Card>
  );
}
