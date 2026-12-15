import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Alert } from '@/components/ui/Alert';
import { useDebounce } from '@/hooks/useDebounce';
import { queryKeys } from '@/lib/queryKeys';
import { studentsService } from '@/services/students.service';
import type { PhoneMatch, PhoneMatchParams } from '@/types/student';
import { STUDENT_STATUS_LABELS } from '@/utils/studentLabels';

/** Raqam to'liq kiritilganmi (9+ raqam) — chala raqam bo'yicha so'rov yuborilmaydi */
const complete = (value: string | undefined) => (value ?? '').replace(/\D/g, '').length >= 9;

function matchLine(match: PhoneMatch): string {
  return `${match.firstName} ${match.lastName} (${match.code}) — ${match.course}${match.group ? `, ${match.group}` : ''}, ${STUDENT_STATUS_LABELS[match.status].toLowerCase()}`;
}

/**
 * "Bu telefon bor" (CRM 5.0, 5-bosqich): shu raqamli o'quvchilar. Birlashtirish shart emas — bitta odamning ikkinchi kursi
 * alohida shartnoma bilan yoziladi; ogohlantirish adashib takror yozuv ochilmasligi uchun.
 */
export function PhoneMatchNotice({ phone, parentPhone, excludeId }: { phone?: string; parentPhone?: string; excludeId?: string }) {
  const params: PhoneMatchParams = {
    ...(complete(phone) ? { phone } : {}),
    ...(complete(parentPhone) ? { parentPhone } : {}),
    ...(excludeId ? { excludeId } : {}),
  };
  // Satr bo'yicha kechiktiriladi — obyekt har renderda yangi bo'lib, kechiktirish tugamay qolardi
  const debounced = JSON.parse(useDebounce(JSON.stringify(params), 400)) as PhoneMatchParams;
  const enabled = Boolean(debounced.phone || debounced.parentPhone);
  const query = useQuery({
    queryKey: queryKeys.students.phoneMatches(debounced),
    queryFn: () => studentsService.phoneMatches(debounced),
    enabled,
    staleTime: 30_000,
  });
  const matches = enabled ? (query.data ?? []) : [];
  if (matches.length === 0) return null;

  const same = matches.filter((match) => match.matchedBy === 'phone');
  const family = matches.filter((match) => match.matchedBy === 'parentPhone');
  return (
    <Alert tone="warning" title="Bu telefon raqami bilan o‘quvchi bor">
      <ul className="mt-1 space-y-0.5">
        {[...same, ...family].map((match) => (
          <li key={match.id}>
            <Link to={`/students/${match.id}`} target="_blank" rel="noreferrer" className="font-medium underline underline-offset-2">
              {matchLine(match)}
            </Link>
            {match.matchedBy === 'parentPhone' && ' · ota-ona raqami bir xil'}
          </li>
        ))}
      </ul>
      <p className="mt-1">Shu odamni ikkinchi kursga yozayotgan bo‘lsangiz — davom eting (har kursning shartnomasi alohida). Takror kiritilgan bo‘lsa, yangisini saqlamang.</p>
    </Alert>
  );
}

/** Profilda: shu telefonli boshqa yozuvlar — bitta odamning boshqa kurslari yoki oilasi (5-bosqich) */
export function SamePhoneStrip({ studentId, phone, parentPhone }: { studentId: string; phone: string | null; parentPhone: string | null }) {
  const params: PhoneMatchParams = { ...(phone ? { phone } : {}), ...(parentPhone ? { parentPhone } : {}), excludeId: studentId };
  const query = useQuery({
    queryKey: queryKeys.students.phoneMatches(params),
    queryFn: () => studentsService.phoneMatches(params),
    enabled: Boolean(phone || parentPhone),
    staleTime: 60_000,
  });
  const matches = query.data ?? [];
  if (matches.length === 0) return null;
  return (
    <p className="mb-4 rounded-control border border-border bg-surface-muted px-3 py-2 text-body text-fg-muted">
      Shu telefon bilan yana:{' '}
      {matches.map((match, index) => (
        <span key={match.id}>
          {index > 0 && '; '}
          <Link to={`/students/${match.id}`} className="focus-ring rounded-sm font-medium text-primary hover:underline">
            {match.firstName} {match.lastName}
          </Link>{' '}
          — {match.course} ({STUDENT_STATUS_LABELS[match.status].toLowerCase()}){match.matchedBy === 'parentPhone' ? ', oila a’zosi' : ''}
        </span>
      ))}
    </p>
  );
}
