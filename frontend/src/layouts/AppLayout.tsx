import { Outlet, useLocation } from 'react-router-dom';
import { DisabledModuleState } from '@/components/DisabledModuleState';
import { useCurrentUserSync } from '@/hooks/useCurrentUserSync';
import { cn } from '@/lib/cn';
import { useAuthStore } from '@/store/auth.store';
import { useUiStore } from '@/store/ui.store';
import { disabledModuleFor } from '@/utils/workspace';
import { Sidebar } from './Sidebar';
import { Topbar } from './Topbar';

export default function AppLayout() {
  const collapsed = useUiStore((state) => state.sidebarCollapsed);
  const { pathname } = useLocation();
  const disabledModules = useAuthStore((state) => state.user?.disabledModules);
  useCurrentUserSync();

  // Chop etishda menyu, yuqori panel va chetki bo'shliqlar olib tashlanadi —
  // qog'ozga faqat sahifaning o'zi tushadi (masalan sertifikat).
  return (
    <div className="min-h-full">
      <div className="print:hidden">
        <Sidebar />
      </div>
      <div
        className={cn(
          'flex min-h-full flex-col transition-[padding] duration-normal print:pl-0',
          collapsed ? 'lg:pl-18' : 'lg:pl-60',
        )}
      >
        {/* `sticky` shu o'rovchida: ichki elementda bo'lsa o'rovchi balandligi bilan cheklanib, ishlamaydi */}
        <div className="sticky top-0 z-header print:hidden">
          <Topbar />
        </div>
        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8 print:max-w-none print:p-0">
          {/* Sahifa o'tishi: qisqa ko'tarilish + paydo bo'lish (faqat transform/opacity, fill-mode: backwards).
              Ichidagi overlay'lar (modal, drawer, menyu) portal orqali body'da — transform ularni siljitmaydi */}
          <div key={pathname} className="animate-rise-in">
            {/* O'chirilgan modul sahifasi (5-bosqich) — menyudan yashirilgan, to'g'ridan-to'g'ri ochilsa ham */}
            {disabledModuleFor(pathname, disabledModules) ? <DisabledModuleState /> : <Outlet />}
          </div>
        </main>
      </div>
    </div>
  );
}
