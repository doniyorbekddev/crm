import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { FormField } from '@/components/ui/FormField';
import { Modal } from '@/components/ui/Modal';
import { Select } from '@/components/ui/Select';
import { NAV_SECTIONS } from '@/layouts/navigation';
import { getErrorMessage } from '@/lib/api';
import { cn } from '@/lib/cn';
import { queryKeys } from '@/lib/queryKeys';
import { rolesService } from '@/services/roles.service';
import { useAuthStore } from '@/store/auth.store';
import type { Role } from '@/types/role';
import { ALWAYS_VISIBLE_NAV, DEFAULT_HOME_BY_ROLE, HOME_PAGES, RECOMMENDED_NAV, disabledModuleFor } from '@/utils/workspace';

/** Tavsiya: har rol menyusida 6–8 band (CRM 5.0, 5-bosqich) */
const RECOMMENDED_MAX = 8;

/** Rol bosh sahifasi va menyusi: ruxsatlarga tegmaydi, faqat ko'rinish */
export function RoleLayoutModal({ role, onClose, onSaved }: { role: Role; onClose: () => void; onSaved: () => void }) {
  const queryClient = useQueryClient();
  const disabledModules = useAuthStore((state) => state.user?.disabledModules);
  const granted = useMemo(() => new Set(role.permissions), [role.permissions]);
  const can = (permission: string | readonly string[] | undefined) =>
    !permission || (typeof permission === 'string' ? granted.has(permission) : permission.some((key) => granted.has(key)));

  // Shu rolga ko'rinadigan menyu bandlari (ruxsati bor, moduli yoqilgan, doim ko'rinadiganlardan tashqari)
  const sections = NAV_SECTIONS.map((section) => ({
    ...section,
    items: section.items.filter((item) => can(item.permission) && !ALWAYS_VISIBLE_NAV.includes(item.to) && !disabledModuleFor(item.to, disabledModules)),
  })).filter((section) => section.items.length > 0);
  const available = sections.flatMap((section) => section.items.map((item) => item.to));
  const homeOptions = Object.entries(HOME_PAGES).filter(([, page]) => can(page.permission));
  const autoKey = DEFAULT_HOME_BY_ROLE[role.key];
  const autoLabel = autoKey && can(HOME_PAGES[autoKey]?.permission) ? HOME_PAGES[autoKey]!.label : can(HOME_PAGES.dashboard!.permission) ? 'Dashboard' : 'Ishlarim';

  const [homePage, setHomePage] = useState(role.homePage ?? '');
  const [hidden, setHidden] = useState<Set<string>>(() => new Set(role.hiddenNav ?? []));
  const visibleCount = available.filter((path) => !hidden.has(path)).length;
  const recommended = RECOMMENDED_NAV[role.key];

  const save = useMutation({
    // Hozir ko'rinmaydigan (ruxsati yo'q yoki modul o'chirilgan) bandlar holati saqlanadi
    mutationFn: () => rolesService.setLayout(role.id, { homePage: homePage || null, hiddenNav: [...hidden] }),
    onSuccess: (result) => {
      toast.success(result.message);
      void queryClient.invalidateQueries({ queryKey: queryKeys.roles.all });
      void queryClient.invalidateQueries({ queryKey: queryKeys.auth.me });
      onSaved();
    },
    onError: (error) => toast.error(getErrorMessage(error)),
  });

  const toggle = (path: string, visible: boolean) =>
    setHidden((current) => {
      const next = new Set(current);
      if (visible) next.delete(path);
      else next.add(path);
      return next;
    });

  return (
    <Modal
      open
      size="lg"
      title={`${role.name}: bosh sahifa va menyu`}
      description="Ruxsatlar o‘zgarmaydi — faqat kirgandagi sahifa va menyudagi bandlar"
      onClose={onClose}
      closeDisabled={save.isPending}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={save.isPending}>
            Bekor qilish
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending}>
            Saqlash
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormField label="Bosh sahifa" htmlFor="role-home" hint="Tizimga kirgandan keyin shu sahifa ochiladi">
          <Select id="role-home" value={homePage} onChange={(event) => setHomePage(event.target.value)}>
            <option value="">Avtomatik ({autoLabel})</option>
            {homeOptions.map(([key, page]) => (
              <option key={key} value={key}>
                {page.label}
              </option>
            ))}
          </Select>
        </FormField>

        <div>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <p className={cn('text-body font-medium', visibleCount > RECOMMENDED_MAX ? 'text-warning' : 'text-fg')}>
              Menyuda {visibleCount} ta band <span className="font-normal text-fg-muted">(tavsiya — 6–8 ta)</span>
            </p>
            <div className="flex flex-wrap gap-2">
              {recommended && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setHidden(new Set([...(role.hiddenNav ?? []).filter((path) => !available.includes(path)), ...available.filter((path) => !recommended.includes(path))]))}
                >
                  Tavsiya etilgan menyu
                </Button>
              )}
              <Button variant="ghost" size="sm" onClick={() => setHidden(new Set())}>
                Hammasini ko‘rsatish
              </Button>
            </div>
          </div>
          {visibleCount > RECOMMENDED_MAX && (
            <Alert tone="warning" className="mb-3">
              Menyu uzun — xodim kerakli bo‘limni qidirib qoladi. Har kuni ishlatilmaydigan bandlarni yashiring (sahifa manzili bilan ochilaveradi).
            </Alert>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            {sections.map((section) => (
              <fieldset key={section.id} className="rounded-control border border-border p-3">
                <legend className="px-1 text-caption font-semibold text-fg-muted uppercase">{section.title}</legend>
                <div className="space-y-1.5">
                  {section.items.map((item) => (
                    <label key={item.to} className="flex cursor-pointer items-center gap-2 text-body text-fg">
                      <Checkbox checked={!hidden.has(item.to)} onChange={(event) => toggle(item.to, event.target.checked)} />
                      {item.label}
                    </label>
                  ))}
                </div>
              </fieldset>
            ))}
          </div>
        </div>
      </div>
    </Modal>
  );
}
