// The design-system Storybook (docs/11 §3.6): packages/ui components and the
// packages/icons gallery. `pnpm storybook` (dev, :6006) · `pnpm --filter @nexus/ui build-storybook`.
import type { StorybookConfig } from '@storybook/react-vite';

const config: StorybookConfig = {
  framework: '@storybook/react-vite',
  stories: ['../src/**/*.stories.@(ts|tsx)'],
  addons: ['@storybook/addon-docs', '@storybook/addon-a11y'],
  core: { disableTelemetry: true },
};

export default config;
