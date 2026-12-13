// Design tokens (docs/14 §2): the palette as swatches — review light/dark with the toolbar.
import type { Meta, StoryObj } from '@storybook/react-vite';

import { pick } from './copy.js';

const meta = { title: 'Foundations/Tokens', parameters: { layout: 'fullscreen' } } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const copy = {
  en: {
    semantic: 'Semantic',
    status: 'Unit status',
    surfaces: 'Surfaces and text',
    sample: 'Sample text',
  },
  bn: {
    semantic: 'অর্থবোধক রং',
    status: 'ইউনিটের অবস্থা',
    surfaces: 'পৃষ্ঠতল ও লেখা',
    sample: 'নমুনা লেখা',
  },
};

// Full class names so Tailwind generates them.
const SEMANTIC = [
  [
    'success',
    'bg-success text-success-foreground',
    'bg-success-subtle text-success-subtle-foreground',
  ],
  [
    'warning',
    'bg-warning text-warning-foreground',
    'bg-warning-subtle text-warning-subtle-foreground',
  ],
  ['danger', 'bg-danger text-danger-foreground', 'bg-danger-subtle text-danger-subtle-foreground'],
  ['info', 'bg-info text-info-foreground', 'bg-info-subtle text-info-subtle-foreground'],
] as const;

const STATUS = [
  [
    'available',
    'bg-status-available text-status-available-foreground',
    'bg-status-available-subtle text-status-available-subtle-foreground',
  ],
  [
    'held',
    'bg-status-held text-status-held-foreground',
    'bg-status-held-subtle text-status-held-subtle-foreground',
  ],
  [
    'booked',
    'bg-status-booked text-status-booked-foreground',
    'bg-status-booked-subtle text-status-booked-subtle-foreground',
  ],
  [
    'sold',
    'bg-status-sold text-status-sold-foreground',
    'bg-status-sold-subtle text-status-sold-subtle-foreground',
  ],
  [
    'registered',
    'bg-status-registered text-status-registered-foreground',
    'bg-status-registered-subtle text-status-registered-subtle-foreground',
  ],
  [
    'handed-over',
    'bg-status-handed-over text-status-handed-over-foreground',
    'bg-status-handed-over-subtle text-status-handed-over-subtle-foreground',
  ],
  [
    'blocked',
    'bg-status-blocked text-status-blocked-foreground',
    'bg-status-blocked-subtle text-status-blocked-subtle-foreground',
  ],
  [
    'not-for-sale',
    'bg-status-not-for-sale text-status-not-for-sale-foreground',
    'bg-status-not-for-sale-subtle text-status-not-for-sale-subtle-foreground',
  ],
] as const;

const SURFACES = [
  ['background', 'bg-background text-foreground border'],
  ['surface', 'bg-surface text-foreground border'],
  ['surface-muted', 'bg-surface-muted text-muted-foreground'],
  ['primary', 'bg-primary text-primary-foreground'],
  ['accent', 'bg-accent text-accent-foreground'],
] as const;

function Swatch({ name, className, text }: { name: string; className: string; text: string }) {
  return (
    <div className={`rounded-control px-3 py-2 ${className}`}>
      <div className="text-xs font-medium">{name}</div>
      <div className="text-sm">{text}</div>
    </div>
  );
}

export const Palette: Story = {
  render: (_args, { globals }) => {
    const c = pick(globals, copy);
    return (
      <div className="grid gap-6 p-4">
        <section>
          <h2 className="mb-2 font-semibold">{c.surfaces}</h2>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            {SURFACES.map(([name, cls]) => (
              <Swatch key={name} name={name} className={cls} text={c.sample} />
            ))}
          </div>
        </section>
        {[
          [c.semantic, SEMANTIC],
          [c.status, STATUS],
        ].map(([title, rows]) => (
          <section key={title as string}>
            <h2 className="mb-2 font-semibold">{title as string}</h2>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {(rows as typeof STATUS).map(([name, solid, subtle]) => (
                <div key={name} className="grid gap-1">
                  <Swatch name={name} className={solid} text={c.sample} />
                  <Swatch name={`${name}-subtle`} className={subtle} text={c.sample} />
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>
    );
  },
};
