'use client';
// Toast host (sonner), shadcn-style. Takes the theme as a prop so this package does not
// depend on any theme library. Uses sonner's built-in icons: shadcn's default lucide icons
// are not allowed (AGENTS.md §2); domain icons come from @nexus/icons.
import type { CSSProperties } from 'react';
import { Toaster as Sonner, type ToasterProps as SonnerProps } from 'sonner';

export type ToasterProps = Omit<SonnerProps, 'theme'> & {
  theme?: 'light' | 'dark' | 'system';
};

export function Toaster({ theme = 'system', ...props }: ToasterProps) {
  return (
    <Sonner
      theme={theme}
      // 14 §6: toasts bottom-right, 4 s.
      position="bottom-right"
      duration={4000}
      className="toaster group"
      style={
        {
          '--normal-bg': 'var(--popover)',
          '--normal-text': 'var(--popover-foreground)',
          '--normal-border': 'var(--border)',
        } as CSSProperties
      }
      {...props}
    />
  );
}
