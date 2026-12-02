// Icon gallery (P0-07): every icon in @nexus/icons with its metadata name and component
// name. Uses the design tokens, so it is readable in light and dark.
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
  /** Any CSS colour; empty = the text colour (icons use currentColor). */
  color: string;
}

function Gallery({ size, strokeWidth, color }: GalleryProps) {
  return (
    <div className="p-4">
      <p className="mb-4 text-muted-foreground">
        {ICON_NAMES.length} icons. Use <code>{'<BuildingIcon />'}</code> from{' '}
        <code>@nexus/icons</code>, or <code>{'<DynamicIcon name="building" />'}</code> from{' '}
        <code>@nexus/icons/registry</code> when the name comes from metadata.
      </p>
      <ul className="grid list-none grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3 p-0">
        {ICON_NAMES.map((name) => (
          <li key={name} className="rounded-card border bg-surface p-3 text-center">
            <span className="inline-flex" style={color ? { color } : undefined}>
              <DynamicIcon name={name} size={size} strokeWidth={strokeWidth} title={name} />
            </span>
            <div className="mt-2 text-label">{name}</div>
            <code className="text-xs text-muted-foreground">{componentName(name)}</code>
          </li>
        ))}
      </ul>
    </div>
  );
}

const meta = {
  title: 'Icons/Gallery',
  component: Gallery,
  args: { size: 24, strokeWidth: 2, color: '' },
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
    <div className="grid gap-4 p-4">
      <p className="m-0 flex items-center gap-2">
        <MoneyReceiptIcon size={16} />
        Money receipt — decorative: the text already says it, so the icon is aria-hidden.
      </p>
      <p className="m-0 flex items-center gap-2">
        <BuildingIcon size={24} title="Building" />
        Meaningful on its own: pass <code>title</code> → role=&quot;img&quot; with that name.
      </p>
      <p className="m-0 flex items-center gap-2">
        <DynamicIcon name="not-a-real-icon" size={24} title="Unknown icon" />
        Unknown names from metadata fall back to <code>help</code> instead of crashing.
      </p>
    </div>
  ),
};
