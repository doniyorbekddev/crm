import { ArrowRight, Users } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { Modal } from '@/components/ui/Modal';
import type { MergeGroup, MergeSuggestion, MergeSuggestions } from '@/types/group';
import { formatSchedule } from '@/utils/courseLabels';
import { formatNumber } from '@/utils/format';

function groupMeta(group: MergeGroup): string {
  return [group.courseName, formatSchedule(group.scheduleDays, group.startTime, group.endTime), group.teacherName, group.roomName && `${group.roomName} xona`]
    .filter(Boolean)
    .join(' · ');
}

function timeDiffLabel(minutes: number): string {
  if (minutes === 0) return 'vaqti bir xil';
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return `vaqt farqi ${hours > 0 ? `${hours} soat` : ''}${hours > 0 && rest > 0 ? ' ' : ''}${rest > 0 ? `${rest} daqiqa` : ''}`;
}

function SuggestionRow({ item }: { item: MergeSuggestion }) {
  return (
    <li className="flex flex-col gap-1.5 rounded-control border border-border px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="flex items-center gap-1.5 font-medium text-fg">
          <ArrowRight className="size-4 shrink-0 text-fg-subtle" aria-hidden />
          <Link to={`/groups/${item.target.id}`} className="focus-ring truncate rounded-sm hover:underline">
            {item.target.name}
          </Link>
          <span className="shrink-0 text-caption font-normal text-fg-muted">({formatNumber(item.target.activeStudents)} faol)</span>
        </p>
        <p className="mt-0.5 text-caption text-fg-muted">{groupMeta(item.target)}</p>
      </div>
      <div className="flex shrink-0 flex-wrap gap-1 sm:justify-end">
        <Badge tone={item.reachesMin ? 'success' : 'warning'}>Birlashsa: {formatNumber(item.combinedActive)} faol</Badge>
        <Badge tone={item.sameDays ? 'success' : item.sharedDays > 0 ? 'warning' : 'danger'}>
          {item.sameDays ? 'Kunlari bir xil' : item.sharedDays > 0 ? `${item.sharedDays} kun mos` : 'Kunlari boshqa'}
        </Badge>
        <Badge tone={item.timeDiffMinutes <= 60 ? 'neutral' : 'warning'}>{timeDiffLabel(item.timeDiffMinutes)}</Badge>
        {!item.sameTeacher && item.target.teacherName && <Badge tone="neutral">Boshqa o‘qituvchi</Badge>}
      </div>
    </li>
  );
}

/** Minimal hajmdan kichik guruhlar va ularni birlashtirish tavsiyasi (CRM 5.0, 4-bosqich) */
export function GroupMergeModal({ data, onClose }: { data: MergeSuggestions; onClose: () => void }) {
  return (
    <Modal
      open
      size="lg"
      title="Kichik guruhlar"
      description={`${formatNumber(data.activeGroups)} ta faol guruhdan ${formatNumber(data.smallGroups.length)} tasida faol o‘quvchi kursning minimal guruh hajmidan kam`}
      onClose={onClose}
      footer={
        <Button variant="secondary" onClick={onClose}>
          Yopish
        </Button>
      }
    >
      {data.smallGroups.length === 0 ? (
        <EmptyState icon={Users} title="Kichik guruh yo‘q" description="Barcha faol guruhlar kursning minimal hajmiga yetgan." />
      ) : (
        <div className="space-y-4">
          <ul className="space-y-4" aria-label="Kichik guruhlar">
            {data.smallGroups.map(({ group, shortBy, suggestions }) => (
              <li key={group.id} className="rounded-card border border-border p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <Link to={`/groups/${group.id}`} className="focus-ring rounded-sm font-semibold text-fg hover:underline">
                      {group.name}
                    </Link>
                    <p className="mt-0.5 text-caption text-fg-muted">{groupMeta(group)}</p>
                  </div>
                  <Badge tone={group.activeStudents === 0 ? 'danger' : 'warning'}>
                    {group.activeStudents === 0
                      ? 'Faol o‘quvchi yo‘q'
                      : `${formatNumber(group.activeStudents)} / ${formatNumber(group.minSize)} — ${formatNumber(shortBy)} ta yetmaydi`}
                  </Badge>
                </div>
                {group.totalStudents === 0 ? (
                  <p className="mt-2 text-body text-fg-muted">Guruhda o‘quvchi yo‘q — yopish yoki o‘chirish mumkin.</p>
                ) : suggestions.length === 0 ? (
                  <p className="mt-2 text-body text-fg-muted">Joyi yetadigan kattaroq guruh topilmadi — yangi o‘quvchi qo‘shish yoki kichikroq guruhlarni shu guruhga qo‘shish kerak.</p>
                ) : (
                  <ul className="mt-2 space-y-2" aria-label={`${group.name} — qo‘shilishi mumkin bo‘lgan guruhlar`}>
                    {suggestions.map((item) => (
                      <SuggestionRow key={item.target.id} item={item} />
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
          <p className="text-caption text-fg-muted">
            Tavsiya shu kursdagi, joyi (guruh va xona sig‘imi) yetadigan guruhlardan: kichigi kattasiga qo‘shiladi. Darajasi mosligini
            o‘zingiz tekshiring. O‘quvchilar O‘quvchilar ro‘yxatidagi “Guruhga o‘tkazish” orqali ko‘chiriladi. Minimal hajm kurs
            sozlamasida o‘zgartiriladi.
          </p>
        </div>
      )}
    </Modal>
  );
}
