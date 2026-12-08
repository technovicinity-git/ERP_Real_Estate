// Child table lookups show the looked-up record's title, not its id, in both modes. The API
// keys child-row titles as `<table field>.<lookup field>` (`lines.item_id`).
import { EntityDefinitionSchema } from '@nexus/core-metadata';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { ChildTable } from '../../src/metadata/ChildTable.js';
import { formLabels } from '../../src/stories/metadata-fixture.js';

const t = (en: string, bn: string) => ({ en, bn });
const ITEM = '0190f0b4-0000-7000-8000-00000000c001';

const issueLine = EntityDefinitionSchema.parse({
  key: 'x.issue_line',
  module: 'x',
  table: 'x_issue_line',
  label: t('Line', 'লাইন'),
  labelPlural: t('Lines', 'লাইন'),
  scope: 'company',
  kind: 'child',
  titleField: 'item_id',
  isCustom: true,
  permissionsKey: 'x.issue_line',
  fields: [
    {
      key: 'issue_id',
      type: 'lookup',
      storage: 'column',
      label: t('Issue', 'ইস্যু'),
      lookup: { entity: 'x.issue' },
    },
    {
      key: 'item_id',
      type: 'lookup',
      storage: 'column',
      label: t('Item', 'পণ্য'),
      lookup: { entity: 'x.item' },
    },
  ],
});

describe('ChildTable lookup titles', () => {
  it.each([false, true])('shows the title (editable: %s)', (editable) => {
    render(
      <ChildTable
        fieldKey="lines"
        entity={issueLine}
        columns={[]}
        parentField="issue_id"
        rows={[{ id: 'l1', item_id: ITEM }]}
        onChange={() => undefined}
        editable={editable}
        locale="en"
        labels={formLabels.en}
        errors={{}}
        titles={{ 'lines.item_id': { [ITEM]: 'CEM-OPC · Cement (OPC)' } }}
      />,
    );
    expect(screen.queryByText(ITEM)).toBeNull();
    if (editable) expect(screen.getByDisplayValue('CEM-OPC · Cement (OPC)')).toBeTruthy();
    else expect(screen.getByText('CEM-OPC · Cement (OPC)')).toBeTruthy();
  });
});
