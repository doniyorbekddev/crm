import { useQuery } from '@tanstack/react-query';
import { Select } from '@/components/ui/Select';
import { queryKeys } from '@/lib/queryKeys';
import { schoolsService } from '@/services/schools.service';

interface SchoolSelectProps {
  id: string;
  value: string;
  onChange: (value: string) => void;
  /** Joriy maktab (arxivlangan bo'lsa ham ro'yxatda ko'rinsin) */
  current?: { id: string; name: string } | null;
  disabled?: boolean;
}

/**
 * Lid va o'quvchi formasidagi maktab tanlovi (CRM 5.0, 6-bosqich). Ro'yxat "Maktablar" sahifasida to'ldiriladi;
 * yo'q bo'lsa manzilga yozib qo'yiladi — keyin "Manzildan aniqlash" bog'laydi.
 */
export function SchoolSelect({ id, value, onChange, current, disabled }: SchoolSelectProps) {
  const options = useQuery({ queryKey: queryKeys.schools.options, queryFn: schoolsService.options, staleTime: 5 * 60_000 });
  const items = options.data ?? [];
  const showCurrent = current && !items.some((item) => item.id === current.id);
  return (
    <Select id={id} value={value} onChange={(event) => onChange(event.target.value)} disabled={disabled || options.isPending}>
      <option value="">— Tanlanmagan —</option>
      {showCurrent && <option value={current.id}>{current.name} (arxivda)</option>}
      {items.map((item) => (
        <option key={item.id} value={item.id}>
          {item.name}
          {item.area ? ` · ${item.area}` : ''}
        </option>
      ))}
    </Select>
  );
}
