// The design-system Storybook (docs/11 §3.6): packages/ui components and the
// packages/icons gallery. `pnpm storybook` (dev, :6006) · `pnpm --filter @nexus/ui build-storybook`.
import type { StorybookConfig } from '@storybook/react-vite';

const config: StorybookConfig = {
  framework: '@storybook/react-vite',
  stories: ['../src/**/*.stories.@(ts|tsx)'],
  addons: ['@storybook/addon-docs', '@storybook/addon-a11y'],
  core: { disableTelemetry: true },
  // Tailwind CSS 4 compiles .storybook/preview.css (tokens + utilities) like the apps do.
  viteFinal: async (viteConfig) => {
    const [{ mergeConfig }, { default: tailwindcss }] = await Promise.all([
      import('vite'),
      import('@tailwindcss/vite'),
    ]);
    return mergeConfig(viteConfig, { plugins: [tailwindcss()] });
  },
};

export default config;
