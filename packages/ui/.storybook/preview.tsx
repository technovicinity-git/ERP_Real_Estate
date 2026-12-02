import './preview.css';

import type { Decorator, Preview } from '@storybook/react-vite';
import { type ReactNode, useEffect } from 'react';

interface AppSettingsProps {
  locale: 'en' | 'bn';
  theme: 'light' | 'dark';
  density: 'comfortable' | 'compact';
  children: ReactNode;
}

/**
 * Applies the toolbar globals the same way the apps do: <html lang>, the `dark` class
 * (next-themes) and data-density (user preference).
 */
function AppSettings({ locale, theme, density, children }: AppSettingsProps) {
  useEffect(() => {
    const html = document.documentElement;
    html.lang = locale;
    html.classList.toggle('dark', theme === 'dark');
    html.dataset['density'] = density;
  }, [locale, theme, density]);
  return (
    <div lang={locale} className="min-h-screen bg-background p-4 text-foreground">
      {children}
    </div>
  );
}

/** Tests set the globals through the URL: iframe.html?id=…&globals=locale:bn;theme:dark */
const withAppSettings: Decorator = (Story, context) => (
  <AppSettings
    locale={context.globals['locale'] === 'bn' ? 'bn' : 'en'}
    theme={context.globals['theme'] === 'dark' ? 'dark' : 'light'}
    density={context.globals['density'] === 'compact' ? 'compact' : 'comfortable'}
  >
    <Story />
  </AppSettings>
);

const preview: Preview = {
  decorators: [withAppSettings],
  parameters: {
    layout: 'fullscreen',
    // Accessibility panel on every story (docs/14 §8: WCAG 2.2 AA).
    a11y: { options: { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } },
  },
  globalTypes: {
    locale: {
      description: 'Language',
      toolbar: {
        title: 'Language',
        items: [
          { value: 'en', title: 'English' },
          { value: 'bn', title: 'বাংলা' },
        ],
        dynamicTitle: true,
      },
    },
    theme: {
      description: 'Theme',
      toolbar: {
        title: 'Theme',
        items: [
          { value: 'light', title: 'Light' },
          { value: 'dark', title: 'Dark' },
        ],
        dynamicTitle: true,
      },
    },
    density: {
      description: 'Density',
      toolbar: {
        title: 'Density',
        items: [
          { value: 'comfortable', title: 'Comfortable' },
          { value: 'compact', title: 'Compact' },
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: { locale: 'en', theme: 'light', density: 'comfortable' },
};

export default preview;
