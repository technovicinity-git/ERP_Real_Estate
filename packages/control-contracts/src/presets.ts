// Starting selections (docs/04 §3.3): editions and starter templates. Keys a release doesn't ship
// are dropped when applied (`selectionFrom`), so templates can name features ahead of their module.

export interface PresetDefinition {
  key: string;
  kind: 'edition' | 'template';
  label: { en: string; bn: string };
  /** Wanted modules/features; '*' = everything in the catalog. Requirements are added. */
  keys: readonly string[] | '*';
}

export const PRESET_DEFINITIONS: readonly PresetDefinition[] = [
  {
    key: 'starter',
    kind: 'edition',
    label: { en: 'Starter', bn: 'স্টার্টার' },
    keys: ['accounting', 'real_estate'],
  },
  {
    key: 'standard',
    kind: 'edition',
    label: { en: 'Standard', bn: 'স্ট্যান্ডার্ড' },
    keys: [
      'accounting',
      'accounting.budgets',
      'real_estate',
      'real_estate.rental',
      'crm',
      'hr_payroll',
      'hr_payroll.attendance',
    ],
  },
  { key: 'enterprise', kind: 'edition', label: { en: 'Enterprise', bn: 'এন্টারপ্রাইজ' }, keys: '*' },
  {
    key: 'apartment_developer',
    kind: 'template',
    label: { en: 'Apartment Developer BD', bn: 'অ্যাপার্টমেন্ট ডেভেলপার' },
    keys: [
      'real_estate',
      'real_estate.apartment',
      'real_estate.landowner',
      'real_estate.agents',
      'crm',
      'accounting.budgets',
      'bd_compliance',
    ],
  },
  {
    key: 'plot_developer',
    kind: 'template',
    label: { en: 'Plot Developer BD', bn: 'প্লট ডেভেলপার' },
    keys: [
      'real_estate',
      'real_estate.plots',
      'real_estate.land_acquisition',
      'real_estate.agents',
      'crm',
      'bd_compliance',
    ],
  },
  {
    key: 'rental_manager',
    kind: 'template',
    label: { en: 'Rental Manager', bn: 'ভাড়া ব্যবস্থাপক' },
    keys: ['real_estate', 'real_estate.rental', 'accounting'],
  },
  {
    key: 'group_housing_developer',
    kind: 'template',
    label: { en: 'Group Housing Developer', bn: 'গ্রুপ হাউজিং ডেভেলপার' },
    keys: [
      'group_housing',
      'group_housing.*',
      'real_estate.apartment',
      'real_estate.landowner',
      'real_estate.land_acquisition',
    ],
  },
];
