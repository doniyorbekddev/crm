import { Menu, PanelLeftClose, PanelLeftOpen, Search } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { GlobalSearch } from '@/components/GlobalSearch';
import { LanguageSelect } from '@/components/LanguageSelect';
import { QuickCreateMenu } from '@/components/QuickCreateMenu';
import { availableQuickActions } from '@/components/quickActions';
import { ThemeToggle } from '@/components/ThemeToggle';
import { IconButton } from '@/components/ui/IconButton';
import { useAuthStore } from '@/store/auth.store';
import { useUiStore } from '@/store/ui.store';
import { BranchSelect } from './BranchSelect';
import { NotificationBell } from './NotificationBell';
import { ShortcutsDialog } from './ShortcutsDialog';
import { ShellBreadcrumb } from './ShellBreadcrumb';
import { UserMenu } from './UserMenu';

/** Matn yozilayotgan joyda bitta tugmali yorliqlar ishlamasin */
function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

export function Topbar() {
  const collapsed = useUiStore((state) => state.sidebarCollapsed);
  const toggleCollapsed = useUiStore((state) => state.toggleSidebarCollapsed);
  const setMobileOpen = useUiStore((state) => state.setMobileSidebarOpen);
  const [searchOpen, setSearchOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const user = useAuthStore((state) => state.user);
  const quickActions = useMemo(() => availableQuickActions(user), [user]);
  // Sahifa aylantirilganda pastki chegara paydo bo'ladi (tepada — panel kontent bilan qo'shilib turadi)
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 4);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Ctrl+K / Cmd+K va "/" — global qidiruv; "?" — klaviatura yorliqlari
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSearchOpen(true);
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented || isTypingTarget(event.target)) return;
      // Boshqa oyna ochiq bo'lsa yorliqlar ishlamaydi
      if (document.querySelector('[aria-modal="true"]')) return;
      if (event.key === '/') {
        event.preventDefault();
        setSearchOpen(true);
      } else if (event.key === '?') {
        event.preventDefault();
        setShortcutsOpen(true);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <header
      data-scrolled={scrolled || undefined}
      className="glass flex h-14 shrink-0 items-center justify-between gap-3 border-b border-transparent px-4 transition-[border-color,box-shadow] duration-normal ease-out data-scrolled:border-border data-scrolled:shadow-sm sm:px-6"
    >
      <div className="flex min-w-0 items-center gap-2">
        <IconButton label="Menyuni ochish" tooltip={false} size="lg" onClick={() => setMobileOpen(true)} className="lg:hidden">
          <Menu aria-hidden />
        </IconButton>
        <IconButton
          label={collapsed ? 'Menyuni kengaytirish' : 'Menyuni yig‘ish'}
          tooltipSide="bottom"
          onClick={toggleCollapsed}
          className="hidden lg:inline-grid"
        >
          {collapsed ? <PanelLeftOpen aria-hidden /> : <PanelLeftClose aria-hidden />}
        </IconButton>
        <ShellBreadcrumb className="hidden max-w-72 min-w-0 md:block lg:ml-1" />
      </div>
      {/* Joy yetmasa faqat qidiruv maydoni torayadi — sahifa yo'li va tugmalar siqilmaydi */}
      <div className="flex min-w-0 flex-1 items-center justify-end gap-1.5 *:shrink-0 sm:gap-2">
        <button
          type="button"
          onClick={() => setSearchOpen(true)}
          aria-label="Global qidiruv"
          className="focus-ring hidden h-9 w-56 min-w-9 shrink! items-center overflow-hidden gap-2 rounded-control border border-border bg-surface/60 px-3 text-body text-fg-muted shadow-highlight transition-colors hover:border-primary-border hover:text-fg sm:flex xl:w-72"
        >
          <Search className="size-4 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1 truncate text-left">Qidirish…</span>
          <kbd className="shrink-0 rounded-sm border border-border bg-surface px-1.5 font-mono text-overline tracking-normal text-fg-subtle">Ctrl K</kbd>
        </button>
        <IconButton label="Global qidiruv" tooltip={false} size="lg" onClick={() => setSearchOpen(true)} className="sm:hidden">
          <Search aria-hidden />
        </IconButton>
        <QuickCreateMenu />
        <BranchSelect />
        <NotificationBell />
        <LanguageSelect className="hidden xl:inline-flex" />
        <ThemeToggle className="hidden xl:inline-flex" />
        <span aria-hidden className="mx-0.5 hidden h-6 w-px bg-border xl:block" />
        <UserMenu />
      </div>

      <ShortcutsDialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      <GlobalSearch open={searchOpen} onClose={() => setSearchOpen(false)} actions={quickActions} />
    </header>
  );
}
