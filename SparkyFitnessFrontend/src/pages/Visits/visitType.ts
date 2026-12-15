import type { TFunction } from 'i18next';

/**
 * A visit type's name. The shared APPOINTMENT_TYPES names are written for
 * pregnancy ("Prenatal checkup"), so this page has its own. A type an import
 * stored that is not one of them shows as it was stored.
 */
export function visitTypeLabel(t: TFunction, type: string): string {
  switch (type) {
    case 'checkup':
      return t('visits.types.checkup', 'Checkup');
    case 'ultrasound':
      return t('visits.types.ultrasound', 'Ultrasound / scan');
    case 'glucose_test':
      return t('visits.types.glucose_test', 'Glucose test');
    case 'bloodwork':
      return t('visits.types.bloodwork', 'Blood test');
    case 'specialist':
      return t('visits.types.specialist', 'Specialist');
    case 'class':
      return t('visits.types.class', 'Class');
    case 'other':
    case '':
      return t('visits.types.other', 'Other');
    default:
      return type;
  }
}
