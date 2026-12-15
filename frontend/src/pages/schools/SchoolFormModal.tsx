import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { FormField } from '@/components/ui/FormField';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { Select } from '@/components/ui/Select';
import { Textarea } from '@/components/ui/Textarea';
import { getErrorMessage, getFieldErrors } from '@/lib/api';
import { schoolsService } from '@/services/schools.service';
import type { School, SchoolPartnerStatus, SchoolPayload, SchoolZone } from '@/types/school';
import { SCHOOL_PARTNER_LABELS, SCHOOL_ZONE_LABELS } from './schoolLabels';

const blankToNull = (value: string) => (value.trim() ? value.trim() : null);

/** Maktab qo'shish va tahrirlash: hudud va hamkorlik bosqichi */
export function SchoolFormModal({ school, onClose, onSaved }: { school: School | null; onClose: () => void; onSaved: () => void }) {
  const [values, setValues] = useState({
    name: school?.name ?? '',
    number: school?.number ? String(school.number) : '',
    area: school?.area ?? '',
    zone: (school?.zone ?? '') as '' | SchoolZone,
    partnerStatus: school?.partnerStatus ?? ('NONE' as SchoolPartnerStatus),
    contactName: school?.contactName ?? '',
    contactPhone: school?.contactPhone ?? '',
    nextStep: school?.nextStep ?? '',
    nextStepAt: school?.nextStepAt ?? '',
    notes: school?.notes ?? '',
    isActive: school?.isActive ?? true,
  });
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const set = <K extends keyof typeof values>(key: K, value: (typeof values)[K]) => setValues((current) => ({ ...current, [key]: value }));

  const save = useMutation({
    mutationFn: () => {
      const payload: SchoolPayload = {
        name: values.name.trim(),
        number: values.number.trim() ? Number(values.number) : null,
        area: blankToNull(values.area),
        zone: values.zone || null,
        partnerStatus: values.partnerStatus,
        contactName: blankToNull(values.contactName),
        contactPhone: blankToNull(values.contactPhone),
        nextStep: blankToNull(values.nextStep),
        nextStepAt: values.nextStepAt || null,
        notes: blankToNull(values.notes),
        ...(school ? { isActive: values.isActive } : {}),
      };
      return school ? schoolsService.update(school.id, payload) : schoolsService.create(payload);
    },
    onSuccess: (result) => {
      toast.success(result.message);
      onSaved();
    },
    onError: (failure) => {
      setError(getErrorMessage(failure));
      setFieldErrors(Object.fromEntries(getFieldErrors(failure).map((item) => [item.field, item.message])));
    },
  });

  return (
    <Modal
      open
      size="lg"
      title={school ? school.name : 'Maktab qo‘shish'}
      description="Hudud — markazdan uzoqligi: yaqin (piyoda), o‘rta (bir transport), uzoq"
      onClose={onClose}
      closeDisabled={save.isPending}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={save.isPending}>
            Bekor qilish
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending} disabled={values.name.trim().length < 2}>
            Saqlash
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {error && (
          <div className="sm:col-span-2">
            <Alert tone="error">{error}</Alert>
          </div>
        )}
        <FormField label="Nomi" htmlFor="school-name" required error={fieldErrors.name}>
          <Input id="school-name" value={values.name} maxLength={120} placeholder="31-maktab" onChange={(event) => set('name', event.target.value)} />
        </FormField>
        <FormField label="Raqami" htmlFor="school-number" hint="Raqamli maktab uchun" error={fieldErrors.number}>
          <Input id="school-number" inputMode="numeric" value={values.number} onChange={(event) => set('number', event.target.value.replace(/\D/g, '').slice(0, 3))} />
        </FormField>
        <FormField label="Mo‘ljal yoki mahalla" htmlFor="school-area" hint="Masalan: Semashka, Bo‘ston">
          <Input id="school-area" value={values.area} maxLength={120} onChange={(event) => set('area', event.target.value)} />
        </FormField>
        <FormField label="Hudud" htmlFor="school-zone">
          <Select id="school-zone" value={values.zone} onChange={(event) => set('zone', event.target.value as '' | SchoolZone)}>
            <option value="">Belgilanmagan</option>
            {(Object.keys(SCHOOL_ZONE_LABELS) as SchoolZone[]).map((key) => (
              <option key={key} value={key}>
                {SCHOOL_ZONE_LABELS[key]}
              </option>
            ))}
          </Select>
        </FormField>

        <FormField label="Hamkorlik" htmlFor="school-partner">
          <Select id="school-partner" value={values.partnerStatus} onChange={(event) => set('partnerStatus', event.target.value as SchoolPartnerStatus)}>
            {(Object.keys(SCHOOL_PARTNER_LABELS) as SchoolPartnerStatus[]).map((key) => (
              <option key={key} value={key}>
                {SCHOOL_PARTNER_LABELS[key]}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="Mas’ul shaxs (maktabda)" htmlFor="school-contact" hint="Direktor o‘rinbosari, sinf rahbari">
          <Input id="school-contact" value={values.contactName} maxLength={120} onChange={(event) => set('contactName', event.target.value)} />
        </FormField>
        <FormField label="Telefoni" htmlFor="school-phone" error={fieldErrors.contactPhone}>
          <Input id="school-phone" inputMode="tel" value={values.contactPhone} onChange={(event) => set('contactPhone', event.target.value)} />
        </FormField>
        <FormField label="Keyingi qadam sanasi" htmlFor="school-next-at">
          <Input id="school-next-at" type="date" value={values.nextStepAt} onChange={(event) => set('nextStepAt', event.target.value)} />
        </FormField>
        <div className="sm:col-span-2">
          <FormField label="Keyingi qadam" htmlFor="school-next" hint="Masalan: ota-onalar majlisida taqdimot">
            <Input id="school-next" value={values.nextStep} maxLength={255} onChange={(event) => set('nextStep', event.target.value)} />
          </FormField>
        </div>
        <div className="sm:col-span-2">
          <FormField label="Izoh" htmlFor="school-notes">
            <Textarea id="school-notes" rows={3} maxLength={1000} value={values.notes} onChange={(event) => set('notes', event.target.value)} />
          </FormField>
        </div>
        {school && (
          <div className="sm:col-span-2">
            <Checkbox label="Faol (arxivlangan maktab yangi lid va o‘quvchiga tanlanmaydi)" checked={values.isActive} onChange={(event) => set('isActive', event.target.checked)} />
          </div>
        )}
      </div>
    </Modal>
  );
}
