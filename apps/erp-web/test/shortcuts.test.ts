import { describe, expect, it } from 'vitest';

import { isTypingTarget, matchShortcut, shortcutList } from '../src/features/shell/shortcuts';

const key = (k: string, mods: Partial<Record<'ctrlKey' | 'metaKey' | 'altKey', boolean>> = {}) => ({
  key: k,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  ...mods,
});

describe('matchShortcut', () => {
  it('Ctrl+K and ⌘+K open the palette, even while typing', () => {
    expect(matchShortcut(key('k', { ctrlKey: true }), false)).toBe('palette');
    expect(matchShortcut(key('K', { metaKey: true }), true)).toBe('palette');
    expect(matchShortcut(key('k', { ctrlKey: true, altKey: true }), false)).toBeNull();
  });

  it('? and [ work only when not typing and without modifiers', () => {
    expect(matchShortcut(key('?'), false)).toBe('help');
    expect(matchShortcut(key('['), false)).toBe('sidebar');
    expect(matchShortcut(key('?'), true)).toBeNull();
    expect(matchShortcut(key('[', { ctrlKey: true }), false)).toBeNull();
    expect(matchShortcut(key('k'), false)).toBeNull();
  });
});

describe('isTypingTarget', () => {
  it.each([
    ['<input type="text">', true],
    ['<input type="search">', true],
    ['<input type="checkbox">', false],
    ['<textarea></textarea>', true],
    ['<select></select>', true],
    ['<div contenteditable="true"></div>', true],
    ['<button type="button"></button>', false],
    ['<button role="combobox"></button>', false],
    ['<div role="combobox"></div>', true],
    ['<a href="/">x</a>', false],
  ])('%s → %s', (html, expected) => {
    const host = document.createElement('div');
    host.innerHTML = html;
    document.body.append(host);
    const el = host.firstElementChild!;
    // jsdom has no layout, so isContentEditable needs a nudge.
    if (el.getAttribute('contenteditable'))
      Object.defineProperty(el, 'isContentEditable', { value: true });
    expect(isTypingTarget(el)).toBe(expected);
    host.remove();
  });

  it('non-elements are not typing targets', () => {
    expect(isTypingTarget(null)).toBe(false);
    expect(isTypingTarget(window)).toBe(false);
  });
});

describe('shortcutList', () => {
  it('shows the platform modifier and has a translation key for each', () => {
    const list = shortcutList('⌘');
    expect(list[0]!.keys[0]).toEqual(['⌘', 'K']);
    expect(list.every((s) => s.label.startsWith('shell.shortcuts.'))).toBe(true);
  });
});
