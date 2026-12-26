import { MoreHorizontal } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { DESKTOP_QUERY, useMediaQuery } from '@/hooks/useMediaQuery';
import { cn } from '@/lib/cn';

export interface ActionMenuItem {
  label: string;
  icon: LucideIcon;
  onSelect: () => void;
  tone?: 'default' | 'danger';
  disabled?: boolean;
}

interface ActionMenuProps {
  items: ActionMenuItem[];
  /** Ekran o‘quvchilar uchun tugma nomi */
  label?: string;
  /** Berilsa — "…" o‘rniga matnli tugma (masalan, "Eksport") */
  trigger?: { label: string; icon: LucideIcon };
  /** `primary` — asosiy amal tugmasi (topbar "Yaratish"); telefonda faqat belgi ko'rinadi */
  triggerVariant?: 'outline' | 'primary';
  disabled?: boolean;
}

const MENU_WIDTH = 208;
const ITEM_HEIGHT = 40;
/** Menyu va ekran cheti orasidagi eng kichik masofa */
const EDGE = 8;

/**
 * Jadval qatorlari uchun "…" menyusi. Menyu `document.body` ga chiziladi —
 * jadvalning `overflow` konteyneri uni kesib qo‘ymasligi uchun.
 * Telefonda — pastdan chiqadigan varaq (bosh barmoq yetadigan joyda, bandlar kattaroq); rollar bir xil.
 */
export function ActionMenu({ items, label = 'Amallar', trigger, triggerVariant = 'outline', disabled = false }: ActionMenuProps) {
  const [position, setPosition] = useState<{ top: number; left: number; up: boolean } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const open = position !== null;
  const sheet = !useMediaQuery(DESKTOP_QUERY);

  /** Tugma joylashuviga qarab menyu o‘rni (pastga sig‘masa — tepaga; ikkalasiga ham sig‘masa — ekran ichiga suriladi) */
  const positionFor = (rect: DOMRect) => {
    // 8 — ichki bo‘shliq (py-1), 2 — chegara; ekrandan baland menyu ichida aylantiriladi
    const menuHeight = Math.min(items.length * ITEM_HEIGHT + 10, window.innerHeight - EDGE * 2);
    const opensUp = rect.bottom + 4 + menuHeight + EDGE > window.innerHeight && rect.top - 4 - menuHeight >= EDGE;
    const top = opensUp ? rect.top - menuHeight - 4 : rect.bottom + 4;
    return {
      top: Math.max(EDGE, Math.min(top, window.innerHeight - menuHeight - EDGE)),
      left: Math.max(8, Math.min(rect.right - MENU_WIDTH, window.innerWidth - MENU_WIDTH - 8)),
      up: opensUp,
    };
  };

  useEffect(() => {
    if (!open) return undefined;
    const close = () => setPosition(null);
    // Jadval yoki sahifa aylantirilsa menyu tugmaga ergashadi; tugma ekrandan chiqsa — yopiladi
    const follow = () => {
      const rect = buttonRef.current?.getBoundingClientRect();
      if (!rect || rect.bottom < 0 || rect.top > window.innerHeight || rect.right < 0 || rect.left > window.innerWidth) {
        close();
        return;
      }
      setPosition(positionFor(rect));
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!menuRef.current?.contains(target) && !buttonRef.current?.contains(target)) close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        // Faqat menyu yopiladi — ostidagi Modal/Drawer ochiq qoladi (shu sabab tinglovchi "capture" bosqichida)
        event.stopPropagation();
        close();
        buttonRef.current?.focus();
        return;
      }
      if (event.key === 'Tab') {
        close();
        return;
      }
      // ↑/↓, Home/End — menyu bandlari orasida (WAI-ARIA menu)
      const entries = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([disabled])') ?? []);
      if (entries.length === 0) return;
      const current = entries.indexOf(document.activeElement as HTMLButtonElement);
      const next =
        event.key === 'ArrowDown'
          ? (current + 1) % entries.length
          : event.key === 'ArrowUp'
            ? (current - 1 + entries.length) % entries.length
            : event.key === 'Home'
              ? 0
              : event.key === 'End'
                ? entries.length - 1
                : -1;
      if (next === -1) return;
      event.preventDefault();
      entries[next]!.focus();
    };
    // Ochilganda fokus birinchi bandga — klaviatura bilan darhol tanlash mumkin
    menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not([disabled])')?.focus();
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('scroll', follow, true);
    window.addEventListener('resize', follow);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('scroll', follow, true);
      window.removeEventListener('resize', follow);
    };
    // positionFor faqat items.length ga bog'liq — menyu ochiq turganda o'zgarmaydi
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (items.length === 0) return null;

  const toggle = () => {
    if (open) {
      setPosition(null);
      return;
    }
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    setPosition(positionFor(rect));
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={toggle}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={trigger && triggerVariant === 'outline' ? undefined : (trigger?.label ?? label)}
        disabled={disabled}
        className={cn(
          'focus-ring transition-colors disabled:pointer-events-none disabled:opacity-60',
          trigger && triggerVariant === 'primary'
            ? 'inline-flex h-9 shrink-0 items-center gap-1.5 rounded-control bg-gradient-primary px-2.5 text-body font-medium text-white shadow-on-color transition-[transform,box-shadow] duration-slow ease-spring hover:shadow-glow active:scale-[0.97] sm:px-3'
            : trigger
            ? 'inline-flex h-10 shrink-0 items-center gap-2 rounded-control border border-border bg-surface px-3.5 text-body font-medium text-fg shadow-highlight hover:border-primary-border hover:bg-surface-muted'
            : 'grid size-8 place-items-center rounded-chip text-fg-muted hover:bg-surface-muted hover:text-fg',
        )}
      >
        {trigger ? (
          <>
            <trigger.icon className="size-4" aria-hidden />
            {triggerVariant === 'primary' ? <span className="hidden sm:inline">{trigger.label}</span> : trigger.label}
          </>
        ) : (
          <MoreHorizontal className="size-4" aria-hidden />
        )}
      </button>
      {position &&
        sheet &&
        // Fon bosilganda faqat menyu yopiladi — ostidagi tugma tasodifan bosilib ketmaydi
        createPortal(<div aria-hidden className="fixed inset-0 z-dropdown animate-fade-in bg-overlay" />, document.body)}
      {position &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            aria-label={trigger?.label ?? label}
            style={sheet ? undefined : { top: position.top, left: position.left, width: MENU_WIDTH, maxHeight: `calc(100dvh - ${EDGE * 2}px)`, transformOrigin: position.up ? 'bottom right' : 'top right' }}
            className={cn(
              'fixed z-dropdown overflow-x-hidden overflow-y-auto border-border bg-surface-elevated',
              sheet
                ? 'inset-x-0 bottom-0 max-h-[85dvh] animate-slide-in-up rounded-t-dialog border-t pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-md'
                : 'animate-menu-in rounded-control border py-1 shadow-highlight shadow-md',
            )}
          >
            {sheet && <p className="truncate px-4 pt-1 pb-2 text-caption font-medium text-fg-subtle">{trigger?.label ?? label}</p>}
            {items.map(({ label: itemLabel, icon: Icon, onSelect, tone = 'default', disabled = false }) => (
              <button
                key={itemLabel}
                type="button"
                role="menuitem"
                disabled={disabled}
                onClick={() => {
                  setPosition(null);
                  onSelect();
                }}
                className={cn(
                  'focus-ring-inset flex w-full items-center gap-2.5 text-left transition-colors disabled:pointer-events-none disabled:opacity-50',
                  sheet ? 'h-12 px-4 text-body-lg' : 'h-10 px-3 text-body',
                  tone === 'danger'
                    ? 'text-danger hover:bg-danger-subtle focus-visible:bg-danger-subtle'
                    : 'text-fg hover:bg-primary-subtle focus-visible:bg-primary-subtle',
                )}
              >
                <Icon className={cn('size-4 shrink-0', tone === 'default' && 'text-fg-muted')} aria-hidden />
                {itemLabel}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}
