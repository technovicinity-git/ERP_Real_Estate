// packages/ui never imports a router. Components that render links take a
// `linkComponent` (default: a plain <a>); apps pass next/link's Link.
import type { ComponentType, ReactNode } from 'react';

export interface LinkLikeProps {
  href: string;
  className?: string;
  children?: ReactNode;
  'aria-current'?: 'page' | undefined;
  title?: string;
}

export type LinkComponent = ComponentType<LinkLikeProps> | 'a';
