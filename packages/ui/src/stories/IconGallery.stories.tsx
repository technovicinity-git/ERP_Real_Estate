// Icon gallery (P0-07): every icon in @nexus/icons with its metadata name and component
// name. Styles are inline because the Tailwind design tokens arrive in P0-08.
import { BuildingIcon, type IconSize, MoneyReceiptIcon } from '@nexus/icons';
import { DynamicIcon, ICON_NAMES } from '@nexus/icons/registry';
import type { Meta, StoryObj } from '@storybook/react-vite';

/** `money-receipt` → `MoneyReceiptIcon` (same rule as the generator). */
const componentName = (name: string) =>
  `${name
    .split('-')
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join('')}Icon`;

interface GalleryProps {
  size: IconSize;
  strokeWidth: number;
  color: string;
}

function Gallery({ size, strokeWidth, color }: GalleryProps) {
  return (
    <div style={{ fontFamily: 'system-ui, sans-serif' }}>
      <p style={{ margin: '0 0 16px', color: '#404040' }}>
        {ICON_NAMES.length} icons. Use <code>{'<BuildingIcon />'}</code> from{' '}
        <code>@nexus/icons</code>, or <code>{'<DynamicIcon name="building" />'}</code> from{' '}
        <code>@nexus/icons/registry</code> when the name comes from metadata.
      </p>
      <ul
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))',
          gap: 12,
          listStyle: 'none',
          margin: 0,
          padding: 0,
        }}
      >
        {ICON_NAMES.map((name) => (
          <li
            key={name}
            style={{
              border: '1px solid #e5e5e5',
              borderRadius: 8,
              padding: 12,
              textAlign: 'center',
            }}
          >
            <span style={{ color, display: 'inline-flex' }}>
              <DynamicIcon name={name} size={size} strokeWidth={strokeWidth} title={name} />
            </span>
            <div style={{ fontSize: 13, marginTop: 8, color: '#171717' }}>{name}</div>
            <code style={{ fontSize: 11, color: '#525252' }}>{componentName(name)}</code>
          </li>
        ))}
      </ul>
    </div>
  );
}

const meta = {
  title: 'Icons/Gallery',
  component: Gallery,
  args: { size: 24, strokeWidth: 2, color: '#171717' },
  argTypes: {
    size: { control: 'select', options: [12, 14, 16, 20, 24, 32] },
    strokeWidth: { control: { type: 'range', min: 1, max: 3, step: 0.25 } },
    color: { control: 'color', description: 'Icons use currentColor: they take the text colour.' },
  },
} satisfies Meta<typeof Gallery>;

export default meta;
type Story = StoryObj<typeof meta>;

export const AllIcons: Story = {};

/** Decorative (next to text, hidden from screen readers) vs meaningful (has a title). */
export const Accessibility: Story = {
  render: () => (
    <div style={{ display: 'grid', gap: 16, fontFamily: 'system-ui, sans-serif' }}>
      <p style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0 }}>
        <MoneyReceiptIcon size={16} />
        Money receipt — decorative: the text already says it, so the icon is aria-hidden.
      </p>
      <p style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0 }}>
        <BuildingIcon size={24} title="Building" />
        Meaningful on its own: pass <code>title</code> → role=&quot;img&quot; with that name.
      </p>
      <p style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0 }}>
        <DynamicIcon name="not-a-real-icon" size={24} title="Unknown icon" />
        Unknown names from metadata fall back to <code>help</code> instead of crashing.
      </p>
    </div>
  ),
};
