import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/PageHeader';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Checkbox } from '@/components/ui/Checkbox';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';
import { getErrorMessage } from '@/lib/api';
import { queryKeys } from '@/lib/queryKeys';
import { moduleSettingsService } from '@/services/moduleSettings.service';
import type { ModuleSetting } from '@/services/moduleSettings.service';
import { formatNumber } from '@/utils/format';
import { HomeworkPilotCard } from './HomeworkPilotCard';

function usageLabel(module: ModuleSetting): { tone: 'neutral' | 'success'; text: string } {
  if (module.usage === null) return { tone: 'neutral', text: 'Yig‘ma ko‘rinish' };
  return module.usage > 0 ? { tone: 'success', text: `${formatNumber(module.usage)} ta yozuv` } : { tone: 'neutral', text: 'Ishlatilmagan' };
}

function ModulesForm({ modules }: { modules: ModuleSetting[] }) {
  const queryClient = useQueryClient();
  const [disabled, setDisabled] = useState<Set<string>>(() => new Set(modules.filter((module) => !module.enabled).map((module) => module.key)));
  const unused = modules.filter((module) => module.usage === 0).map((module) => module.key);
  const changed = modules.some((module) => module.enabled === disabled.has(module.key));

  const save = useMutation({
    mutationFn: () => moduleSettingsService.save([...disabled]),
    onSuccess: (result) => {
      toast.success(result.message);
      queryClient.setQueryData(queryKeys.settings.modules, result.data);
      // Menyu /auth/me dagi ro'yxatdan quriladi — darhol yangilansin
      void queryClient.invalidateQueries({ queryKey: queryKeys.auth.me });
    },
    onError: (error) => toast.error(getErrorMessage(error)),
  });

  const toggle = (key: string, enabled: boolean) =>
    setDisabled((current) => {
      const next = new Set(current);
      if (enabled) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <Card className="min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
        <p className="text-body text-fg-muted">
          Yoqilgan: {formatNumber(modules.length - disabled.size)} / {formatNumber(modules.length)}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" disabled={unused.length === 0} onClick={() => setDisabled(new Set([...disabled, ...unused]))}>
            Ishlatilmayotganlarni o‘chirish ({formatNumber(unused.length)})
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending} disabled={!changed}>
            Saqlash
          </Button>
        </div>
      </div>
      <ul className="divide-y divide-border" aria-label="Modullar">
        {modules.map((module) => {
          const usage = usageLabel(module);
          const enabled = !disabled.has(module.key);
          return (
            <li key={module.key} className="flex items-center justify-between gap-3 px-4 py-3">
              <label className="flex min-w-0 cursor-pointer items-start gap-3">
                <Checkbox className="mt-0.5" checked={enabled} onChange={(event) => toggle(module.key, event.target.checked)} aria-describedby={`module-${module.key}`} />
                <span className="min-w-0">
                  <span className="block font-medium text-fg">{module.label}</span>
                  <span id={`module-${module.key}`} className="block text-caption text-fg-muted">
                    {module.description}
                  </span>
                </span>
              </label>
              <Badge tone={usage.tone}>{usage.text}</Badge>
            </li>
          );
        })}
      </ul>
      <p className="border-t border-border px-4 py-2.5 text-caption text-fg-muted">
        O‘chirilgan modul menyudan yashiriladi va sahifasi ochilmaydi. Ma’lumotlar o‘chmaydi, ruxsatlar o‘zgarmaydi — qayta yoqilsa
        hammasi joyida. Lid, o‘quvchi, guruh, davomat, to‘lov va maosh kabi asosiy bo‘limlarni o‘chirib bo‘lmaydi.
      </p>
    </Card>
  );
}

/** Modullarni yoqish va o'chirish (CRM 5.0, 5-bosqich): ishlatilmayotganlari menyudan yashiriladi */
export default function ModulesPage() {
  const query = useQuery({ queryKey: queryKeys.settings.modules, queryFn: moduleSettingsService.list });

  return (
    <>
      <PageHeader title="Modullar" description="Markazda ishlatilmayotgan bo‘limlarni menyudan yashiring" documentTitle="Modullar" />
      {query.isPending ? (
        <Skeleton className="h-96 w-full rounded-card" />
      ) : query.isError ? (
        <ErrorState error={query.error} retrying={query.isFetching} onRetry={() => void query.refetch()} />
      ) : (
        <ModulesForm key={query.dataUpdatedAt} modules={query.data} />
      )}
      <HomeworkPilotCard />
    </>
  );
}
