import { Blocks } from 'lucide-react';
import { Link } from 'react-router-dom';
import { EmptyState } from '@/components/ui/EmptyState';
import { usePermission } from '@/hooks/usePermission';
import { PERMISSIONS } from '@/utils/permissionKeys';

/** O'chirilgan modul sahifasi (CRM 5.0, 5-bosqich): ma'lumot o'chmagan, faqat yashirilgan */
export function DisabledModuleState() {
  const canManage = usePermission(PERMISSIONS.SETTINGS_MANAGE);
  return (
    <EmptyState
      icon={Blocks}
      title="Bu modul o‘chirilgan"
      description="Markazda ishlatilmagani uchun menyudan yashirilgan. Ma’lumotlari saqlanib turibdi."
      action={
        canManage ? (
          <Link to="/settings/modules" className="focus-ring rounded-sm font-medium text-primary hover:underline">
            Modullarni sozlash →
          </Link>
        ) : undefined
      }
    />
  );
}
