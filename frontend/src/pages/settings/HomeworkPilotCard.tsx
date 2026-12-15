import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { Checkbox } from '@/components/ui/Checkbox';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';
import { getErrorMessage } from '@/lib/api';
import { queryKeys } from '@/lib/queryKeys';
import { coursesService } from '@/services/courses.service';
import { moduleSettingsService } from '@/services/moduleSettings.service';
import type { ModulePilot, PilotMetric } from '@/services/moduleSettings.service';
import { formatDate, formatNumber } from '@/utils/format';

function metricValue(metric: PilotMetric, value: number | null): string {
  if (value === null) return '—';
  if (metric.unit === 'percent') return `${value}%`;
  if (metric.unit === 'score') return `${value} ball`;
  return formatNumber(value);
}

/** Pilot yaxshiroqmi: ketish — kam yaxshi, qolganlari — ko'p yaxshi */
function better(metric: PilotMetric): boolean | null {
  if (metric.pilot === null || metric.others === null || metric.pilot === metric.others) return null;
  return metric.key === 'leftRate' ? metric.pilot < metric.others : metric.pilot > metric.others;
}

function CoursePicker({ selected, onChange }: { selected: Set<string>; onChange: (next: Set<string>) => void }) {
  const coursesQuery = useQuery({
    queryKey: ['courses', 'pilot-options'],
    queryFn: () => coursesService.list({ page: 1, limit: 100, status: 'ACTIVE', sortBy: 'name', sortOrder: 'asc' }),
  });
  if (coursesQuery.isPending) return <Skeleton className="h-24 w-full" />;
  if (coursesQuery.isError) return <ErrorState error={coursesQuery.error} onRetry={() => void coursesQuery.refetch()} />;
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {coursesQuery.data.items.map((course) => (
        <Checkbox
          key={course.id}
          label={course.name}
          checked={selected.has(course.id)}
          onChange={(event) => {
            const next = new Set(selected);
            if (event.target.checked) next.add(course.id);
            else next.delete(course.id);
            onChange(next);
          }}
        />
      ))}
    </div>
  );
}

/**
 * Uy vazifasi va LMS piloti (CRM 5.0, 6-bosqich): avval bitta kursda sinaladi, natija qolgan kurslar bilan
 * solishtiriladi — foyda ko'rinsa hamma kurslarga yoqiladi.
 */
export function HomeworkPilotCard() {
  const queryClient = useQueryClient();
  const pilotQuery = useQuery({ queryKey: queryKeys.settings.pilot, queryFn: moduleSettingsService.pilot });
  const pilot = pilotQuery.data ?? null;
  const reportQuery = useQuery({ queryKey: queryKeys.settings.pilotReport, queryFn: moduleSettingsService.pilotReport, enabled: Boolean(pilot) });
  const [editing, setEditing] = useState<Set<string> | null>(null);

  const save = useMutation({
    mutationFn: (courseIds: string[]) => moduleSettingsService.savePilot(courseIds),
    onSuccess: (result) => {
      toast.success(result.message);
      setEditing(null);
      queryClient.setQueryData<ModulePilot | null>(queryKeys.settings.pilot, result.data);
      void queryClient.invalidateQueries({ queryKey: queryKeys.settings.pilotReport });
      // Pilot boshlanganda modul yoqiladi; o'qituvchilar menyusi /auth/me dan
      void queryClient.invalidateQueries({ queryKey: queryKeys.settings.modules, exact: true });
      void queryClient.invalidateQueries({ queryKey: queryKeys.auth.me });
    },
    onError: (error) => toast.error(getErrorMessage(error)),
  });

  const report = reportQuery.data;

  return (
    <Card className="mt-6" role="region" aria-labelledby="homework-pilot-title">
      <CardHeader>
        <CardTitle id="homework-pilot-title">Uy vazifasi va darslar (LMS) piloti</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {pilotQuery.isPending ? (
          <Skeleton className="h-24 w-full" />
        ) : pilotQuery.isError ? (
          <ErrorState error={pilotQuery.error} onRetry={() => void pilotQuery.refetch()} />
        ) : editing ? (
          <>
            <p className="text-body text-fg-muted">Uy vazifasi faqat tanlangan kurs guruhlariga beriladi; boshqa o‘qituvchilar menyusida «Uy vazifasi» ko‘rinmaydi.</p>
            <CoursePicker selected={editing} onChange={setEditing} />
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => save.mutate([...editing])} loading={save.isPending} disabled={editing.size === 0}>
                {pilot ? 'Saqlash' : 'Pilotni boshlash'}
              </Button>
              <Button variant="secondary" onClick={() => setEditing(null)} disabled={save.isPending}>
                Bekor qilish
              </Button>
            </div>
          </>
        ) : !pilot ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="max-w-2xl text-body text-fg-muted">
              Pilot yoqilmagan. Uy vazifasini avval bitta kursda (masalan, PMT) sinang: davomat, vazifa topshirish, baho va ketish qolgan kurslar bilan
              solishtiriladi.
            </p>
            <Button onClick={() => setEditing(new Set())}>Pilotni boshlash</Button>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                {pilot.courses.map((course) => (
                  <Badge key={course.id} tone="primary">
                    {course.name}
                  </Badge>
                ))}
                <span className="text-caption text-fg-muted">
                  {formatDate(pilot.since)} dan{report ? ` · ${report.days} kun` : ''}
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" onClick={() => setEditing(new Set(pilot.courseIds))}>
                  Kurslarni o‘zgartirish
                </Button>
                <Button variant="secondary" onClick={() => save.mutate([])} loading={save.isPending}>
                  Hamma kurslarga yoqish
                </Button>
              </div>
            </div>
            {reportQuery.isPending ? (
              <Skeleton className="h-40 w-full" />
            ) : reportQuery.isError ? (
              <ErrorState error={reportQuery.error} onRetry={() => void reportQuery.refetch()} />
            ) : report ? (
              <div className="overflow-x-auto">
                <table className="w-full text-body">
                  <caption className="sr-only">Pilot va qolgan kurslar</caption>
                  <thead>
                    <tr className="border-b border-border text-left text-caption text-fg-muted">
                      <th className="py-2 pr-4 font-medium">Ko‘rsatkich</th>
                      <th className="py-2 pr-4 text-right font-medium">
                        Pilot ({report.groups.pilot} guruh, {report.students.pilot} o‘quvchi)
                      </th>
                      <th className="py-2 text-right font-medium">
                        Qolganlari ({report.groups.others} guruh, {report.students.others} o‘quvchi)
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.metrics.map((metric) => {
                      const verdict = better(metric);
                      return (
                        <tr key={metric.key} className="border-b border-border last:border-0">
                          <td className="py-2 pr-4 text-fg">{metric.label}</td>
                          <td className={`py-2 pr-4 text-right tabular-nums ${verdict === true ? 'font-medium text-success' : verdict === false ? 'text-danger' : 'text-fg'}`}>
                            {metricValue(metric, metric.pilot)}
                          </td>
                          <td className="py-2 text-right text-fg-muted tabular-nums">{metricValue(metric, metric.others)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <p className="mt-2 text-caption text-fg-subtle">
                  Pilot boshlangan kundan beri. Kamida 4–6 hafta kuzating: davomat va topshirish yuqori, ketish past bo‘lsa — hamma kurslarga yoqing.
                </p>
              </div>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}
