import { describe, expect, it } from 'vitest';

import {
  addCustomEntity,
  basePatch,
  customEntityKeys,
  describeOp,
  isHidden,
  patchBaseField,
  removeCustomEntity,
  removeCustomField,
  setBaseFieldHidden,
  setCustomField,
} from '../src/features/studio/ops';

const field = { key: 'blood_donor', type: 'boolean', label: { en: 'Blood donor', bn: 'রক্তদাতা' } };

describe('Studio draft operations', () => {
  it('adds a custom field to a base entity once, and replaces it on edit', () => {
    let ops = setCustomField([], 'hr_payroll.employee', field);
    expect(ops).toEqual([
      {
        op: 'addField',
        entity: 'hr_payroll.employee',
        field: { key: 'blood_donor', type: 'boolean', storage: 'cf', label: field.label },
      },
    ]);
    ops = setCustomField(ops, 'hr_payroll.employee', { ...field, required: true });
    expect(ops).toHaveLength(1);
    expect((ops[0]!['field'] as { required?: boolean }).required).toBe(true);
    expect(removeCustomField(ops, 'hr_payroll.employee', 'blood_donor')).toEqual([]);
  });

  it('select fields carry their options; lookups their target', () => {
    const ops = setCustomField([], 'e.x', {
      key: 'grade',
      type: 'select',
      label: { en: 'Grade' },
      options: [{ value: 'a', label: { en: 'A' } }],
    });
    expect(ops[0]!['field']).toMatchObject({ options: [{ value: 'a', label: { en: 'A' } }] });
    const lk = setCustomField([], 'e.x', {
      key: 'owner_id',
      type: 'lookup',
      label: { en: 'Owner' },
      lookup: { entity: 'hr_payroll.employee' },
    });
    expect(lk[0]!['field']).toMatchObject({ lookup: { entity: 'hr_payroll.employee' } });
  });

  it('patches base fields in one operation; an empty patch removes it; hide toggles', () => {
    let ops = patchBaseField([], 'hr_payroll.employee', 'phone', { label: { en: 'Mobile' } });
    ops = patchBaseField(ops, 'hr_payroll.employee', 'phone', {
      label: { en: 'Mobile' },
      required: true,
    });
    expect(ops).toEqual([
      {
        op: 'patchField',
        entity: 'hr_payroll.employee',
        field: 'phone',
        patch: { label: { en: 'Mobile' }, required: true },
      },
    ]);
    expect(basePatch(ops, 'hr_payroll.employee', 'phone')).toEqual({
      label: { en: 'Mobile' },
      required: true,
    });
    expect(patchBaseField(ops, 'hr_payroll.employee', 'phone', {})).toEqual([]);
    const hidden = setBaseFieldHidden(ops, 'hr_payroll.employee', 'phone', true);
    expect(isHidden(hidden, 'hr_payroll.employee', 'phone')).toBe(true);
    expect(
      isHidden(
        setBaseFieldHidden(hidden, 'hr_payroll.employee', 'phone', false),
        'hr_payroll.employee',
        'phone',
      ),
    ).toBe(false);
  });

  it('creates a custom entity with x_ table, edits its fields in place, removes it with its operations', () => {
    let ops = addCustomEntity([], {
      name: 'site_visit',
      label: { en: 'Site visit' },
      labelPlural: { en: 'Site visits' },
      titleLabel: { en: 'Visitor' },
      scope: 'company',
    });
    expect(customEntityKeys(ops)).toEqual(['x.site_visit']);
    expect(ops[0]!['entity']).toMatchObject({
      table: 'x_site_visit',
      isCustom: true,
      titleField: 'name',
      permissionsKey: 'x.site_visit',
    });
    ops = setCustomField(ops, 'x.site_visit', {
      key: 'visited_on',
      type: 'date',
      label: { en: 'Date' },
    });
    expect(ops).toHaveLength(1);
    expect(
      (ops[0]!['entity'] as { fields: { key: string; storage: string }[] }).fields.map((f) => [
        f.key,
        f.storage,
      ]),
    ).toEqual([
      ['name', 'column'],
      ['visited_on', 'column'],
    ]);
    ops = removeCustomField(ops, 'x.site_visit', 'visited_on');
    expect((ops[0]!['entity'] as { fields: unknown[] }).fields).toHaveLength(1);
    expect(removeCustomEntity(ops, 'x.site_visit')).toEqual([]);
    expect(describeOp(ops[0])).toBe('addEntity x.site_visit');
  });
});
