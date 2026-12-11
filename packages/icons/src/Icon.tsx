// Base for every icon (docs/11 §3.5). Generated icons render their shapes inside <Icon>.
// No hooks, so icons also work in React Server Components.
import type { ReactNode, SVGProps } from 'react';

export type IconSize = 12 | 14 | 16 | 20 | 24 | 32;

export type IconProps = Omit<SVGProps<SVGSVGElement>, 'children' | 'width' | 'height'> & {
  /** Pixel size (square). Default 20. */
  size?: IconSize;
  /**
   * Accessible name. With a title the icon is announced (`role="img"`); without one it is
   * decorative and hidden from screen readers — use that when visible text says the same.
   */
  title?: string;
  /** Default 2 (matches the 24×24 artwork). */
  strokeWidth?: number;
};

export function Icon({
  size = 20,
  title,
  strokeWidth = 2,
  children,
  ...rest
}: IconProps & { children: ReactNode }) {
  const a11y = title
    ? ({ role: 'img', 'aria-label': title } as const)
    : ({ 'aria-hidden': true, focusable: 'false' } as const);
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...a11y}
      {...rest}
    >
      {title ? <title>{title}</title> : null}
      {children}
    </svg>
  );
}
