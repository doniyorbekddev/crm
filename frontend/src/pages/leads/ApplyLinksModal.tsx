import { Copy } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';

const CHANNELS = [
  { key: 'instagram', label: 'Instagram (bio / stories)' },
  { key: 'telegram', label: 'Telegram (kanal / bot)' },
  { key: 'website', label: 'Veb-sayt' },
] as const;

/** Ochiq ariza havolalari: har kanal o'z manbasi bilan — lid qaysi reklamadan kelgani hisobotda ko'rinadi */
export function ApplyLinksModal({ onClose }: { onClose: () => void }) {
  const base = `${window.location.origin}/ariza`;
  const copy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      toast.success('Havola nusxalandi');
    } catch {
      toast.error('Nusxa olinmadi — qo‘lda ko‘chiring');
    }
  };

  return (
    <Modal open size="md" title="Ariza havolalari" description="Havolani Instagram bio yoki Telegram kanalga qo‘ying — ariza darhol lid bo‘lib tushadi." onClose={onClose}>
      <ul className="space-y-3">
        {CHANNELS.map((channel) => {
          const url = `${base}?s=${channel.key}`;
          return (
            <li key={channel.key} className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <p className="text-label font-medium text-fg">{channel.label}</p>
                <p className="truncate font-mono text-caption text-fg-muted">{url}</p>
              </div>
              <Button size="sm" variant="secondary" leftIcon={<Copy className="size-4" aria-hidden />} onClick={() => void copy(url)}>
                Nusxa
              </Button>
            </li>
          );
        })}
      </ul>
      <p className="mt-4 text-caption text-fg-muted">
        Har reklama uchun alohida manba kerak bo‘lsa (masalan, «Instagram — dekabr»), avval shu nomli manba yarating va havoladagi kalitni o‘zgartiring.
      </p>
    </Modal>
  );
}
