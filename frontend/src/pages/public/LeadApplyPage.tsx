import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery } from '@tanstack/react-query';
import { CircleCheck } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { useSearchParams } from 'react-router-dom';
import { z } from 'zod';
import { BrandMark } from '@/components/BrandMark';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { FormField, fieldErrorId } from '@/components/ui/FormField';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { Textarea } from '@/components/ui/Textarea';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { getErrorMessage } from '@/lib/api';
import { publicLeadService } from '@/services/publicLead.service';

const schema = z.object({
  firstName: z.string().trim().min(2, 'Ismingizni yozing').max(100, 'Juda uzun'),
  phone: z
    .string()
    .trim()
    .refine((value) => {
      const digits = value.replace(/\D/g, '');
      return digits.length >= 9 && digits.length <= 15;
    }, 'Telefon raqam noto‘g‘ri (masalan: 90 123 45 67)'),
  courseId: z.string(),
  comment: z.string().trim().max(300, 'Izoh 300 belgidan oshmasin'),
  website: z.string(),
});

type Values = z.infer<typeof schema>;

/**
 * Ochiq ariza sahifasi (CRM 5.0, 2-bosqich): Instagram/Telegram bio havolasi — `/ariza?s=instagram`.
 * Ariza darhol sotuvchiga lid bo'lib tushadi, manba havoladan yoziladi.
 */
export default function LeadApplyPage() {
  useDocumentTitle('Kursga yozilish');
  const [params] = useSearchParams();
  const source = params.get('s') ?? params.get('source') ?? undefined;
  // Taklif kartochkasidagi QR: do'stini taklif qilgan o'quvchining kodi (6-bosqich)
  const ref = params.get('ref')?.trim().slice(0, 16) || undefined;
  const formQuery = useQuery({ queryKey: ['public', 'lead-form'], queryFn: publicLeadService.form, staleTime: 5 * 60_000 });
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { firstName: '', phone: '', courseId: '', comment: '', website: '' } });

  const submit = useMutation({
    mutationFn: (values: Values) =>
      publicLeadService.submit({
        firstName: values.firstName,
        phone: values.phone,
        ...(values.courseId ? { courseId: values.courseId } : {}),
        ...(values.comment ? { comment: values.comment } : {}),
        ...(source ? { source } : {}),
        ...(ref ? { ref } : {}),
        ...(values.website ? { website: values.website } : {}),
      }),
  });

  return (
    <main className="flex min-h-full flex-col items-center justify-center px-4 py-12">
      <div className="w-full max-w-sm">
        <BrandMark className="mb-8" />
        {submit.isSuccess ? (
          <div role="status" className="rounded-card border border-border bg-surface p-6 text-center">
            <CircleCheck className="mx-auto mb-3 size-10 text-success" aria-hidden />
            <h1 className="text-h3">Rahmat!</h1>
            <p className="mt-2 text-body text-fg-muted">{submit.data}</p>
          </div>
        ) : (
          <>
            <h1 className="text-h2 tracking-tight">Kursga yozilish</h1>
            <p className="mt-2 mb-6 text-body text-fg-muted">Ism va telefon raqamingizni qoldiring — bepul sinov darsiga yozib qo‘yamiz.</p>
            {submit.isError && (
              <Alert tone="error" className="mb-4">
                {getErrorMessage(submit.error)}
              </Alert>
            )}
            <form noValidate onSubmit={handleSubmit((values) => submit.mutate(values))} className="space-y-4">
              <FormField label="Ism" htmlFor="apply-firstName" error={errors.firstName?.message} required>
                <Input id="apply-firstName" autoComplete="given-name" invalid={Boolean(errors.firstName)} {...register('firstName')} />
              </FormField>
              <FormField label="Telefon raqam" htmlFor="apply-phone" error={errors.phone?.message} required>
                <Input
                  id="apply-phone"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  placeholder="+998 90 123 45 67"
                  invalid={Boolean(errors.phone)}
                  aria-describedby={errors.phone ? fieldErrorId('apply-phone') : undefined}
                  {...register('phone')}
                />
              </FormField>
              {(formQuery.data?.courses.length ?? 0) > 0 && (
                <FormField label="Qaysi kurs qiziqtiradi?" htmlFor="apply-course">
                  <Select id="apply-course" {...register('courseId')}>
                    <option value="">Hali bilmayman — maslahat kerak</option>
                    {formQuery.data?.courses.map((course) => (
                      <option key={course.id} value={course.id}>
                        {course.name}
                      </option>
                    ))}
                  </Select>
                </FormField>
              )}
              <FormField label="Izoh" htmlFor="apply-comment" error={errors.comment?.message}>
                <Textarea id="apply-comment" rows={2} maxLength={300} placeholder="Masalan: farzandim 12 yosh, kechki vaqt qulay" {...register('comment')} />
              </FormField>
              {/* Honeypot: ekranda ko'rinmaydi, odam to'ldirmaydi */}
              <div aria-hidden className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
                <label htmlFor="apply-website">Website</label>
                <input id="apply-website" tabIndex={-1} autoComplete="off" {...register('website')} />
              </div>
              <Button type="submit" className="w-full" loading={submit.isPending}>
                Yuborish
              </Button>
            </form>
          </>
        )}
      </div>
    </main>
  );
}
