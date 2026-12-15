import { MoneyController } from '@/components/form/MoneyController';
import { SchoolSelect } from '@/components/SchoolSelect';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { FormField, fieldErrorId } from '@/components/ui/FormField';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { Select } from '@/components/ui/Select';
import { Textarea } from '@/components/ui/Textarea';
import { getErrorMessage } from '@/lib/api';
import { applyFieldErrors } from '@/lib/forms';
import { queryKeys } from '@/lib/queryKeys';
import { studentsService } from '@/services/students.service';
import type { StudentItem, StudentPayload } from '@/types/student';
import { formatMoney } from '@/utils/format';
import { GroupOptions, courseNameOf } from './GroupOptions';
import { PhoneMatchNotice } from './PhoneMatchNotice';

const STUDENT_PHONE_REQUIRED_MESSAGE = 'Iltimos, o‘quvchi yoki ota-onaning telefon raqamidan kamida bittasini kiriting.';

/** Bo'sh yoki O'zbekiston/xalqaro raqam: "+998 90 123-45-67", "901234567" (backend bilan bir xil normallashtirish) */
const optionalPhone = z
  .string()
  .trim()
  .refine((value) => {
    if (value === '') return true;
    const digits = value.replace(/\D/g, '');
    return digits.length === 9 || (digits.length >= 9 && digits.length <= 15);
  }, 'Telefon raqam noto‘g‘ri (masalan: +998901234567)');

/** "Boshqa — o'zim yozaman": manba nomi o'quvchi bilan birga saqlanadi */
const CUSTOM_SOURCE = '__custom__';

/** Yangi o'quvchida manba majburiy (har o'quvchining manbasi ma'lum bo'lsin); tahrirda maydon yo'q */
const buildStudentFormSchema = (requireSource: boolean) => z.object({
  firstName: z.string().trim().min(2, 'Kamida 2 belgi').max(100, 'Ism juda uzun'),
  lastName: z.string().trim().min(2, 'Kamida 2 belgi').max(100, 'Familiya juda uzun'),
  /** Ikkalasi ham ixtiyoriy — lekin kamida bittasi bo'lishi shart (pastdagi superRefine, backendda ham shunday) */
  phone: optionalPhone,
  parentPhone: optionalPhone,
  telegram: z.string().trim().max(64, 'Juda uzun'),
  email: z.string().trim(),
  birthDate: z.string(),
  gender: z.enum(['', 'MALE', 'FEMALE']),
  address: z.string().trim().max(255, 'Manzil juda uzun'),
  schoolId: z.string(),
  courseId: z.string().min(1, 'Kursni tanlang'),
  groupId: z.string(),
  contractNumber: z.string().trim().max(50, 'Shartnoma raqami juda uzun'),
  contractPrice: z.string().refine((value) => value === '' || /^\d{1,9}$/.test(value), 'Faqat butun son'),
  startDate: z.string().min(1, 'Boshlanish sanasini kiriting'),
  notes: z.string().trim().max(2000, 'Izoh juda uzun'),
  sourceId: z.string(),
  sourceName: z.string().trim().max(100, 'Manba nomi juda uzun'),
}).superRefine((values, context) => {
  if (requireSource && !values.sourceId) {
    context.addIssue({ code: 'custom', path: ['sourceId'], message: 'O‘quvchi qayerdan kelganini tanlang' });
  }
  if (requireSource && values.sourceId === CUSTOM_SOURCE && values.sourceName.length < 2) {
    context.addIssue({ code: 'custom', path: ['sourceName'], message: 'Manba nomini yozing (kamida 2 belgi)' });
  }
  if (values.phone || values.parentPhone) return;
  for (const path of ['phone', 'parentPhone'] as const) {
    context.addIssue({ code: 'custom', path: [path], message: STUDENT_PHONE_REQUIRED_MESSAGE });
  }
});

type StudentFormValues = z.infer<ReturnType<typeof buildStudentFormSchema>>;

function sourcePayload(values: StudentFormValues): Pick<StudentPayload, 'sourceId' | 'sourceName'> {
  if (!values.sourceId) return {};
  return values.sourceId === CUSTOM_SOURCE ? { sourceName: values.sourceName } : { sourceId: values.sourceId };
}

function toPayload(values: StudentFormValues): StudentPayload {
  return {
    firstName: values.firstName,
    lastName: values.lastName,
    // Bo'sh qator ham yuboriladi — tahrirlashda raqamni o'chirish shu bilan bo'ladi
    phone: values.phone,
    parentPhone: values.parentPhone,
    courseId: values.courseId,
    startDate: values.startDate,
    ...(values.telegram ? { telegram: values.telegram } : {}),
    ...(values.email ? { email: values.email } : {}),
    ...(values.birthDate ? { birthDate: values.birthDate } : {}),
    ...(values.gender ? { gender: values.gender } : {}),
    ...(values.address ? { address: values.address } : {}),
    // Har doim yuboriladi — tahrirda bo'sh tanlov maktabni tozalaydi
    schoolId: values.schoolId || null,
    ...(values.groupId ? { groupId: values.groupId } : {}),
    ...(values.contractNumber ? { contractNumber: values.contractNumber } : {}),
    ...(values.contractPrice ? { contractPrice: Number(values.contractPrice) } : {}),
    ...(values.notes ? { notes: values.notes } : {}),
  };
}

interface StudentFormModalProps {
  student?: StudentItem;
  onClose: () => void;
  onSaved: () => void;
}

export function StudentFormModal({ student, onClose, onSaved }: StudentFormModalProps) {
  const [formError, setFormError] = useState<string | null>(null);

  const lookupsQuery = useQuery({
    queryKey: queryKeys.lookups.studentForm,
    queryFn: studentsService.formLookups,
    staleTime: 60_000,
  });

  const defaultValues: StudentFormValues = {
    firstName: student?.firstName ?? '',
    lastName: student?.lastName ?? '',
    phone: student?.phone ?? '',
    parentPhone: student?.parentPhone ?? '',
    telegram: student?.telegram ?? '',
    email: student?.email ?? '',
    birthDate: student?.birthDate ?? '',
    gender: student?.gender ?? '',
    address: student?.address ?? '',
    schoolId: student?.school?.id ?? '',
    courseId: student?.course.id ?? '',
    groupId: student?.group?.id ?? '',
    contractNumber: student?.contractNumber ?? '',
    contractPrice: student ? String(student.contractPrice) : '',
    startDate: student?.startDate ?? new Date().toISOString().slice(0, 10),
    notes: student?.notes ?? '',
    sourceId: '',
    sourceName: '',
  };
  const schema = useMemo(() => buildStudentFormSchema(!student), [student]);

  const {
    register,
    handleSubmit,
    control,
    setValue,
    getValues,
    setError,
    formState: { errors },
  } = useForm({ resolver: zodResolver(schema), defaultValues });

  const courseId = useWatch({ control, name: 'courseId' });
  const contractPrice = useWatch({ control, name: 'contractPrice' });
  const sourceId = useWatch({ control, name: 'sourceId' });
  const phone = useWatch({ control, name: 'phone' });
  const parentPhone = useWatch({ control, name: 'parentPhone' });

  const selectedCourse = lookupsQuery.data?.courses.find((course) => course.id === courseId);
  // Guruh faqat tanlangan kursga tegishli bo‘lishi mumkin
  const groupCourseOf = (id: string) => lookupsQuery.data?.groups.find((group) => group.id === id)?.courseId;
  // Tahrirlashda kurs o'zgarsa — ogohlantirish (oylik to'lov avtomatik o'zgarmaydi)
  const courseChanged = Boolean(student && courseId && courseId !== student.course.id);

  const save = useMutation({
    mutationFn: (values: StudentFormValues) => {
      const payload = toPayload(values);
      return student ? studentsService.update(student.id, payload) : studentsService.create({ ...payload, ...sourcePayload(values) });
    },
    onSuccess: (result) => {
      toast.success(result.message);
      onSaved();
    },
    onError: (error) => {
      if (!applyFieldErrors(error, setError, ['firstName', 'lastName', 'phone', 'parentPhone', 'courseId', 'groupId', 'contractNumber', 'contractPrice', 'sourceId', 'sourceName'])) {
        setFormError(getErrorMessage(error));
      }
    },
  });

  const onSubmit = handleSubmit((values) => {
    setFormError(null);
    save.mutate(values);
  });

  return (
    <Modal
      open
      size="lg"
      title={student ? 'O‘quvchini tahrirlash' : 'Yangi o‘quvchi'}
      onClose={onClose}
      closeDisabled={save.isPending}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={save.isPending}>
            Bekor qilish
          </Button>
          <Button type="submit" form="student-form" loading={save.isPending}>
            Saqlash
          </Button>
        </>
      }
    >
      {formError && (
        <Alert tone="error" className="mb-4">
          {formError}
        </Alert>
      )}
      <form id="student-form" onSubmit={onSubmit} noValidate className="grid gap-4 sm:grid-cols-2">
        <FormField label="Ism" htmlFor="student-firstName" error={errors.firstName?.message} required>
          <Input id="student-firstName" autoFocus invalid={Boolean(errors.firstName)} {...register('firstName')} />
        </FormField>
        <FormField label="Familiya" htmlFor="student-lastName" error={errors.lastName?.message} required>
          <Input id="student-lastName" invalid={Boolean(errors.lastName)} {...register('lastName')} />
        </FormField>

        <FormField
          label="O‘quvchining telefon raqami"
          htmlFor="student-phone"
          error={errors.phone?.message}
          hint="Ixtiyoriy · kamida bitta raqam kerak"
        >
          <Input
            id="student-phone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            placeholder="+998901234567"
            invalid={Boolean(errors.phone)}
            {...register('phone', { deps: ['parentPhone'] })}
          />
        </FormField>
        <FormField
          label="Ota-onasining telefon raqami"
          htmlFor="student-parentPhone"
          error={errors.parentPhone?.message}
          hint="Ixtiyoriy · kamida bitta raqam kerak"
        >
          <Input
            id="student-parentPhone"
            type="tel"
            inputMode="tel"
            placeholder="+998901234567"
            invalid={Boolean(errors.parentPhone)}
            {...register('parentPhone', { deps: ['phone'] })}
          />
        </FormField>
        <div className="empty:hidden sm:col-span-2">
          <PhoneMatchNotice phone={phone} parentPhone={parentPhone} {...(student ? { excludeId: student.id } : {})} />
        </div>

        {!student && (
          <div className="grid gap-4 sm:col-span-2 sm:grid-cols-2">
            <FormField
              label="Qayerdan keldi?"
              htmlFor="student-source"
              error={errors.sourceId?.message}
              required
              hint={errors.sourceId ? undefined : 'Shu raqam va ismli lid bo‘lsa, o‘quvchi o‘sha lidga bog‘lanadi'}
            >
              <Select
                id="student-source"
                invalid={Boolean(errors.sourceId)}
                aria-describedby={errors.sourceId ? fieldErrorId('student-source') : undefined}
                {...register('sourceId', {
                  onChange: (event: { target: { value: string } }) => {
                    if (event.target.value !== CUSTOM_SOURCE) setValue('sourceName', '');
                  },
                })}
              >
                <option value="">Manbani tanlang</option>
                {(lookupsQuery.data?.sources ?? []).map((source) => (
                  <option key={source.id} value={source.id}>
                    {source.name}
                  </option>
                ))}
                <option value={CUSTOM_SOURCE}>Boshqa — o‘zim yozaman</option>
              </Select>
            </FormField>
            {sourceId === CUSTOM_SOURCE && (
              <FormField label="Manba nomi" htmlFor="student-sourceName" error={errors.sourceName?.message} required>
                <Input id="student-sourceName" placeholder="Masalan: Maktab yarmarkasi" invalid={Boolean(errors.sourceName)} {...register('sourceName')} />
              </FormField>
            )}
          </div>
        )}

        <FormField label="Kurs" htmlFor="student-course" error={errors.courseId?.message} required>
          <Select
            id="student-course"
            invalid={Boolean(errors.courseId)}
            aria-describedby={errors.courseId ? fieldErrorId('student-course') : undefined}
            {...register('courseId', {
              // Tanlangan guruh boshqa kursniki bo'lib qolsa — guruh tozalanadi
              onChange: (event: { target: { value: string } }) => {
                const groupId = getValues('groupId');
                if (groupId && groupCourseOf(groupId) !== event.target.value) setValue('groupId', '');
              },
            })}
          >
            <option value="">Kursni tanlang</option>
            {lookupsQuery.data?.courses.map((course) => (
              <option key={course.id} value={course.id}>
                {course.name} — {formatMoney(course.finalPrice)}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField
          label="Guruh"
          htmlFor="student-group"
          error={errors.groupId?.message}
          hint="Ixtiyoriy · barcha ochiq guruhlar; boshqa kurs guruhi tanlansa kurs ham o‘zgaradi"
        >
          <Select
            id="student-group"
            disabled={!lookupsQuery.data}
            {...register('groupId', {
              // Boshqa kursning guruhi tanlansa — o'quvchining kursi shu guruh kursiga o'tadi
              onChange: (event: { target: { value: string } }) => {
                const groupCourse = groupCourseOf(event.target.value);
                if (groupCourse && groupCourse !== getValues('courseId')) setValue('courseId', groupCourse, { shouldValidate: true });
              },
            })}
          >
            <option value="">Guruhsiz</option>
            <GroupOptions lookups={lookupsQuery.data} preferredCourseId={courseId || student?.course.id} keepGroupId={student?.group?.id} />
          </Select>
        </FormField>
        {courseChanged && (
          <Alert tone="warning" className="sm:col-span-2">
            {`Kurs o‘zgaradi: «${student!.course.name}» → «${courseNameOf(lookupsQuery.data, courseId)}». Oylik to‘lov avtomatik o‘zgarmaydi — kerak bo‘lsa pastda yangilang. Qabul qilingan to‘lovlar o‘z guruhida qoladi.`}
          </Alert>
        )}

        <FormField label="Shartnoma raqami" htmlFor="student-contractNumber" error={errors.contractNumber?.message} hint="Ixtiyoriy">
          <Input id="student-contractNumber" placeholder="SH-2026-001" invalid={Boolean(errors.contractNumber)} {...register('contractNumber')} />
        </FormField>
        <FormField
          label="Oylik to‘lov (so‘m)"
          htmlFor="student-contractPrice"
          error={errors.contractPrice?.message}
          hint={
            contractPrice
              ? formatMoney(Number(contractPrice))
              : selectedCourse
                ? `Bo‘sh qoldirilsa kursning oylik narxi olinadi: ${formatMoney(selectedCourse.finalPrice)}`
                : 'Bo‘sh qoldirilsa kursning oylik narxi olinadi'
          }
        >
          <MoneyController control={control} name="contractPrice" id="student-contractPrice" invalid={Boolean(errors.contractPrice)} />
        </FormField>

        <FormField label="O‘qish boshlanishi" htmlFor="student-startDate" error={errors.startDate?.message} required>
          <Input id="student-startDate" type="date" invalid={Boolean(errors.startDate)} {...register('startDate')} />
        </FormField>
        <FormField label="Tug‘ilgan sana" htmlFor="student-birthDate" error={errors.birthDate?.message} hint="Ixtiyoriy">
          <Input id="student-birthDate" type="date" {...register('birthDate')} />
        </FormField>

        <FormField label="Jins" htmlFor="student-gender">
          <Select id="student-gender" {...register('gender')}>
            <option value="">Tanlanmagan</option>
            <option value="MALE">Erkak</option>
            <option value="FEMALE">Ayol</option>
          </Select>
        </FormField>
        <FormField label="Telegram" htmlFor="student-telegram" error={errors.telegram?.message} hint="Ixtiyoriy">
          <Input id="student-telegram" placeholder="@username" {...register('telegram')} />
        </FormField>

        <FormField label="Email" htmlFor="student-email" error={errors.email?.message} hint="Ixtiyoriy">
          <Input id="student-email" type="email" {...register('email')} />
        </FormField>
        <FormField label="Manzil" htmlFor="student-address" error={errors.address?.message} hint="Ixtiyoriy">
          <Input id="student-address" {...register('address')} />
        </FormField>
        <FormField label="Maktab" htmlFor="student-schoolId" hint="Ixtiyoriy — hudud tahlili uchun">
          <Controller
            control={control}
            name="schoolId"
            render={({ field }) => <SchoolSelect id="student-schoolId" value={field.value} onChange={field.onChange} current={student?.school ?? null} />}
          />
        </FormField>

        <div className="sm:col-span-2">
          <FormField label="Izoh" htmlFor="student-notes" error={errors.notes?.message} hint="Ixtiyoriy">
            <Textarea id="student-notes" rows={3} {...register('notes')} />
          </FormField>
        </div>
      </form>
    </Modal>
  );
}
