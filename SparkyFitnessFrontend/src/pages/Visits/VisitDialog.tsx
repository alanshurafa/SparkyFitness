import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  APPOINTMENT_TYPES,
  localDateTimeToUtc,
  utcToLocalDateTimeInput,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { DateTimeInput } from '@/components/ui/TimeInput';
import { usePreferences } from '@/contexts/PreferencesContext';
import {
  useSaveVisit,
  type HealthAppointment,
  type HealthAppointmentBody,
} from '@/hooks/Visits/useVisits';
import { visitTypeLabel } from './visitType';

interface VisitDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** A saved visit to edit; omit to add a new one. */
  visit?: HealthAppointment | null;
}

/** Text to save. The server reads null as "keep what is stored", so a field
 * emptied while editing is sent as an empty string. */
const textValue = (value: string, stored?: string | null): string | null => {
  const trimmed = value.trim();
  if (trimmed !== '') return trimmed;
  return stored ? '' : null;
};

const VisitDialog = ({ open, onOpenChange, visit }: VisitDialogProps) => {
  const { t } = useTranslation();
  const { timezone } = usePreferences();
  const save = useSaveVisit();

  const [storedWhen] = useState(() =>
    visit ? utcToLocalDateTimeInput(visit.scheduled_at, timezone) : ''
  );
  const [when, setWhen] = useState(storedWhen);
  const [type, setType] = useState(
    visit ? visit.appointment_type || 'other' : 'checkup'
  );
  const [title, setTitle] = useState(visit?.title ?? '');
  const [place, setPlace] = useState(visit?.location ?? '');
  const [notes, setNotes] = useState(visit?.notes ?? '');
  const [error, setError] = useState<string | null>(null);

  // An imported visit keeps its own type, so it stays offered while editing.
  const types: string[] = APPOINTMENT_TYPES.map((option) => option.value);
  if (visit?.appointment_type && !types.includes(visit.appointment_type)) {
    types.push(visit.appointment_type);
  }

  const submit = () => {
    setError(null);
    const instant = when === '' ? null : localDateTimeToUtc(when, timezone);
    if (!instant || Number.isNaN(instant.getTime())) {
      setError(
        t('visits.dateRequired', 'Enter the date and time of the visit.')
      );
      return;
    }
    const body: HealthAppointmentBody = {
      // The field has no seconds: an unchanged time keeps the stored instant.
      scheduled_at:
        visit && when === storedWhen ? undefined : instant.toISOString(),
      appointment_type: type,
      title: textValue(title, visit?.title),
      location: textValue(place, visit?.location),
      notes: textValue(notes, visit?.notes),
    };
    save.mutate(
      { id: visit?.id, body },
      { onSuccess: () => onOpenChange(false) }
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {visit
              ? t('visits.edit', 'Edit visit')
              : t('visits.add', 'Add visit')}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor="visit-title">{t('visits.title', 'Title')}</Label>
            <Input
              id="visit-title"
              value={title}
              maxLength={200}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label id="visit-when-label">
                {t('visits.date', 'Date and time')}
              </Label>
              <DateTimeInput
                aria-labelledby="visit-when-label"
                value={when}
                onChange={setWhen}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="visit-type">{t('visits.type', 'Type')}</Label>
              <Select value={type} onValueChange={setType}>
                <SelectTrigger id="visit-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {types.map((value) => (
                    <SelectItem key={value} value={value}>
                      {visitTypeLabel(t, value)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="visit-place">{t('visits.place', 'Place')}</Label>
            <Input
              id="visit-place"
              value={place}
              maxLength={200}
              onChange={(e) => setPlace(e.target.value)}
            />
          </div>
          <Textarea
            aria-label={t('visits.notes', 'Notes')}
            placeholder={t('visits.notesPlaceholder', 'Add a note (optional)')}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('common.cancel', 'Cancel')}
          </Button>
          <Button onClick={submit} disabled={save.isPending}>
            {save.isPending
              ? t('common.saving', 'Saving...')
              : t('common.save', 'Save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default VisitDialog;
