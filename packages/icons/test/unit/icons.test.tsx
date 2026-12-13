// @vitest-environment jsdom
import { readdirSync } from 'node:fs';

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { SVG_DIR } from '../../scripts/manifest.ts';
import * as icons from '../../src/index.js';
import { BuildingIcon, Icon } from '../../src/index.js';
import {
  DynamicIcon,
  FALLBACK_ICON,
  ICON_NAMES,
  iconRegistry,
  isIconName,
} from '../../src/registry.js';

afterEach(cleanup);

const svgOf = (container: HTMLElement) => container.querySelector('svg')!;

describe('Icon base', () => {
  it('defaults: 20px, 24×24 viewBox, currentColor stroke, decorative', () => {
    const { container } = render(<BuildingIcon />);
    const svg = svgOf(container);
    expect(svg.getAttribute('width')).toBe('20');
    expect(svg.getAttribute('height')).toBe('20');
    expect(svg.getAttribute('viewBox')).toBe('0 0 24 24');
    expect(svg.getAttribute('stroke')).toBe('currentColor');
    expect(svg.getAttribute('fill')).toBe('none');
    expect(svg.getAttribute('stroke-width')).toBe('2');
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.getAttribute('focusable')).toBe('false');
    expect(svg.getAttribute('role')).toBeNull();
    expect(svg.querySelector('title')).toBeNull();
  });

  it.each([12, 14, 16, 20, 24, 32] as const)('size=%i sets width and height', (size) => {
    const svg = svgOf(render(<BuildingIcon size={size} />).container);
    expect(svg.getAttribute('width')).toBe(String(size));
    expect(svg.getAttribute('height')).toBe(String(size));
  });

  it('with a title it is an image with an accessible name', () => {
    render(<BuildingIcon title="Building" />);
    const img = screen.getByRole('img', { name: 'Building' });
    expect(img.getAttribute('aria-hidden')).toBeNull();
    expect(img.querySelector('title')?.textContent).toBe('Building');
  });

  it('passes className, strokeWidth and other SVG props through', () => {
    const svg = svgOf(
      render(<BuildingIcon className="text-muted-foreground" strokeWidth={1.5} data-x="1" />)
        .container,
    );
    expect(svg.getAttribute('class')).toBe('text-muted-foreground');
    expect(svg.getAttribute('stroke-width')).toBe('1.5');
    expect(svg.getAttribute('data-x')).toBe('1');
  });

  it('can be used directly for custom shapes', () => {
    const svg = svgOf(
      render(
        <Icon title="Dot">
          <circle cx="12" cy="12" r="2" />
        </Icon>,
      ).container,
    );
    expect(svg.querySelector('circle')).not.toBeNull();
  });
});

describe('every generated icon', () => {
  const components = Object.entries(icons).filter(
    ([key]) => /^[A-Z]\w*Icon$/.test(key) && key !== 'Icon',
  );

  it('exists for every SVG source file', () => {
    expect(components).toHaveLength(readdirSync(SVG_DIR).filter((f) => f.endsWith('.svg')).length);
  });

  it.each(components)('%s renders shapes without hard-coded colours', (_key, Component) => {
    const C = Component as typeof BuildingIcon;
    const svg = svgOf(render(<C />).container);
    expect(svg.getAttribute('viewBox')).toBe('0 0 24 24');
    expect(svg.children.length).toBeGreaterThan(0);
    for (const el of svg.querySelectorAll('*')) {
      for (const attr of ['fill', 'stroke', 'color']) {
        const value = el.getAttribute(attr);
        if (value !== null) expect(['none', 'currentColor']).toContain(value);
      }
    }
  });
});

describe('registry', () => {
  // docs/11 §3.5 "domain icon set to include at minimum" + standard UI icons.
  const REQUIRED = [
    'project',
    'building',
    'floor',
    'unit',
    'plot',
    'land',
    'parking',
    'key',
    'booking',
    'contract',
    'installment',
    'money-receipt',
    'cheque',
    'bank',
    'cash',
    'landowner',
    'agent',
    'construction',
    'material',
    'warehouse',
    'employee',
    'payroll',
    'report',
    'dashboard',
    'approval',
    'settings',
    'plus',
    'edit',
    'trash',
    'search',
    'filter',
    'download',
    'upload',
    'print',
    'chevron-up',
    'chevron-down',
    'chevron-left',
    'chevron-right',
    'close',
    'check',
    'alert',
    'info',
  ];

  it('contains every icon required by docs/11 §3.5', () => {
    expect(ICON_NAMES).toEqual(expect.arrayContaining(REQUIRED));
  });

  it('maps every name to a component, and nothing else', () => {
    expect(Object.keys(iconRegistry).sort()).toEqual([...ICON_NAMES].sort());
  });

  it('isIconName accepts known names only', () => {
    expect(isIconName('money-receipt')).toBe(true);
    expect(isIconName('MoneyReceipt')).toBe(false);
    expect(isIconName('toString')).toBe(false); // no prototype leaks
    expect(isIconName(42)).toBe(false);
  });

  it('DynamicIcon renders the named icon with props', () => {
    const svg = svgOf(render(<DynamicIcon name="bank" size={16} title="Bank" />).container);
    expect(svg.getAttribute('data-icon')).toBe('bank');
    expect(svg.getAttribute('width')).toBe('16');
    expect(screen.getByRole('img', { name: 'Bank' })).toBeTruthy();
  });

  it('DynamicIcon falls back (and warns) for an unknown name instead of throwing', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const svg = svgOf(render(<DynamicIcon name="does-not-exist" />).container);
    expect(svg.getAttribute('data-icon')).toBe(FALLBACK_ICON);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('does-not-exist'));
    warn.mockRestore();
  });
});
