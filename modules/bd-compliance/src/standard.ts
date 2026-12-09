// The standard Bangladesh rates (P8-01, P8-03) loaded on request ("Load standard rates"): VAT
// rates, property VAT by size and VDS / TDS by service code. They are vendor data shipped with the
// module and changed by package each budget; the client edits or adds their own.
// TO BE CHECKED against the VAT and SD Act 2012 schedules / SROs and the Income Tax Act 2023 rules
// in force (and each June's Finance Act) before go-live.

export interface StandardVatRate {
  code: string;
  name: string;
  nameBn: string;
  kind: 'standard' | 'reduced' | 'zero' | 'exempt' | 'property';
  rate: string;
  propertyKind?: 'apartment' | 'plot' | 'commercial' | 'parking';
  areaFrom?: string;
  areaTo?: string;
}

export const STANDARD_VAT_RATES: readonly StandardVatRate[] = [
  { code: 'VAT-15', name: 'Standard rate', nameBn: 'সাধারণ হার', kind: 'standard', rate: '15' },
  {
    code: 'VAT-10',
    name: 'Reduced rate 10%',
    nameBn: 'হ্রাসকৃত হার ১০%',
    kind: 'reduced',
    rate: '10',
  },
  {
    code: 'VAT-7.5',
    name: 'Reduced rate 7.5%',
    nameBn: 'হ্রাসকৃত হার ৭.৫%',
    kind: 'reduced',
    rate: '7.5',
  },
  { code: 'VAT-5', name: 'Reduced rate 5%', nameBn: 'হ্রাসকৃত হার ৫%', kind: 'reduced', rate: '5' },
  {
    code: 'VAT-0',
    name: 'Zero rated (exports)',
    nameBn: 'শূন্য হার (রপ্তানি)',
    kind: 'zero',
    rate: '0',
  },
  { code: 'VAT-EX', name: 'Exempt', nameBn: 'অব্যাহতিপ্রাপ্ত', kind: 'exempt', rate: '0' },
  {
    code: 'PVAT-APT-1100',
    name: 'Apartment up to 1,100 sft',
    nameBn: '১,১০০ বর্গফুট পর্যন্ত অ্যাপার্টমেন্ট',
    kind: 'property',
    rate: '2',
    propertyKind: 'apartment',
    areaFrom: '0',
    areaTo: '1100',
  },
  {
    code: 'PVAT-APT-1600',
    name: 'Apartment 1,101 to 1,600 sft',
    nameBn: '১,১০১ থেকে ১,৬০০ বর্গফুট অ্যাপার্টমেন্ট',
    kind: 'property',
    rate: '4.5',
    propertyKind: 'apartment',
    areaFrom: '1100.01',
    areaTo: '1600',
  },
  {
    code: 'PVAT-APT-1601',
    name: 'Apartment above 1,600 sft',
    nameBn: '১,৬০০ বর্গফুটের বেশি অ্যাপার্টমেন্ট',
    kind: 'property',
    rate: '4.5',
    propertyKind: 'apartment',
    areaFrom: '1600.01',
  },
  {
    code: 'PVAT-PLOT',
    name: 'Developed plot (land development)',
    nameBn: 'উন্নয়নকৃত প্লট (ভূমি উন্নয়ন)',
    kind: 'property',
    rate: '2',
    propertyKind: 'plot',
  },
  {
    code: 'PVAT-COMM',
    name: 'Commercial space',
    nameBn: 'বাণিজ্যিক স্থান',
    kind: 'property',
    rate: '4.5',
    propertyKind: 'commercial',
  },
];

export interface StandardWithholdingRate {
  kind: 'vds' | 'tds';
  code: string;
  name: string;
  nameBn: string;
  appliesTo: 'goods' | 'services' | 'both';
  isDefault?: boolean;
  rate: string;
  rateNoTin?: string;
  slabs?: readonly { from: string; to: string | null; rate: string }[];
}

export const STANDARD_WITHHOLDING_RATES: readonly StandardWithholdingRate[] = [
  {
    kind: 'vds',
    code: 'S004.00',
    name: 'Construction firm',
    nameBn: 'নির্মাণ সংস্থা',
    appliesTo: 'services',
    rate: '7.5',
  },
  {
    kind: 'vds',
    code: 'S007.00',
    name: 'Advertising agency',
    nameBn: 'বিজ্ঞাপনী সংস্থা',
    appliesTo: 'services',
    rate: '15',
  },
  {
    kind: 'vds',
    code: 'S014.00',
    name: 'Indenting firm',
    nameBn: 'ইনডেন্টিং প্রতিষ্ঠান',
    appliesTo: 'services',
    rate: '5',
  },
  {
    kind: 'vds',
    code: 'S024.00',
    name: 'Security service',
    nameBn: 'নিরাপত্তা সেবা',
    appliesTo: 'services',
    rate: '10',
  },
  {
    kind: 'vds',
    code: 'S037.00',
    name: 'Transport contractor',
    nameBn: 'পরিবহন ঠিকাদার',
    appliesTo: 'services',
    rate: '10',
  },
  {
    kind: 'vds',
    code: 'S045.00',
    name: 'Rent of space',
    nameBn: 'স্থান ভাড়া',
    appliesTo: 'services',
    rate: '15',
  },
  {
    kind: 'vds',
    code: 'S065.00',
    name: 'Supply of goods (procurement provider)',
    nameBn: 'পণ্য সরবরাহ (যোগানদার)',
    appliesTo: 'goods',
    isDefault: true,
    rate: '7.5',
  },
  {
    kind: 'vds',
    code: 'S099.20',
    name: 'Other services',
    nameBn: 'অন্যান্য সেবা',
    appliesTo: 'services',
    rate: '15',
  },
  {
    kind: 'tds',
    code: 'ITA-89',
    name: 'Contractors and suppliers (s. 89)',
    nameBn: 'ঠিকাদার ও সরবরাহকারী (ধারা ৮৯)',
    appliesTo: 'both',
    isDefault: true,
    rate: '3',
    slabs: [
      { from: '0', to: '5000000', rate: '3' },
      { from: '5000000.01', to: '20000000', rate: '5' },
      { from: '20000000.01', to: null, rate: '7' },
    ],
  },
  {
    kind: 'tds',
    code: 'ITA-90',
    name: 'Professional and technical services (s. 90)',
    nameBn: 'পেশাগত ও কারিগরি সেবা (ধারা ৯০)',
    appliesTo: 'services',
    rate: '10',
    rateNoTin: '15',
  },
  {
    kind: 'tds',
    code: 'ITA-109',
    name: 'House or office rent (s. 109)',
    nameBn: 'বাড়ি বা অফিস ভাড়া (ধারা ১০৯)',
    appliesTo: 'services',
    rate: '5',
  },
];
