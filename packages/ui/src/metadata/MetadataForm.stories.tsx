import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';

import { storyLocale } from '../stories/copy.js';
import {
  formLabels,
  searchEmployees,
  siteVisit,
  siteVisitForm,
  visitLine,
} from '../stories/metadata-fixture.js';
import { MetadataForm } from './MetadataForm.js';

const meta = { title: 'Metadata/MetadataForm', component: MetadataForm } satisfies Meta<
  typeof MetadataForm
>;
export default meta;
type Story = StoryObj<typeof meta>;

const ctx = { today: '2026-12-04' };

function Live({
  locale,
  mode,
  initial,
}: {
  locale: 'en' | 'bn';
  mode: 'create' | 'view';
  initial: Record<string, unknown>;
}) {
  const [record, setRecord] = useState(initial);
  return (
    <div className="max-w-3xl">
      <MetadataForm
        entity={siteVisit}
        form={siteVisitForm}
        children={{ lines: visitLine }}
        record={record}
        onChange={setRecord}
        mode={mode}
        ctx={ctx}
        locale={locale}
        labels={formLabels[locale]}
        search={searchEmployees}
        titles={{ host_id: { '0190f0b4-0000-7000-8000-000000000001': 'Karim Ahmed' } }}
      />
    </div>
  );
}

const args = {
  entity: siteVisit,
  form: siteVisitForm,
  record: {},
  onChange: () => undefined,
  mode: 'create' as const,
  ctx,
  locale: 'en' as const,
  labels: formLabels.en,
};

export const Create: Story = {
  args,
  render: (_a, { globals }) => (
    <Live locale={storyLocale(globals)} mode="create" initial={{ mode: 'cheque' }} />
  ),
};

export const View: Story = {
  args,
  render: (_a, { globals }) => (
    <Live
      locale={storyLocale(globals)}
      mode="view"
      initial={{
        visitor: 'Abdur Rahman',
        visited_on: '2026-12-01',
        mode: 'cheque',
        cheque_no: 'CHQ-0042',
        budget: '125000.50',
        host_id: '0190f0b4-0000-7000-8000-000000000001',
        notes: 'Interested in a south-facing 3-bed unit.',
      }}
    />
  ),
};
