'use client';
// Code editor for print templates (wireframe studio-print-template-editor.md §4, P3-11) on
// CodeMirror 6 (MIT; chosen over Monaco: no web workers or CDN loader in the Next build, a
// fraction of the size). HTML/Handlebars highlighting, autocomplete of the template's variables
// and helpers, problems underlined at their line, search (Ctrl+F), comments (Ctrl+/). Tab
// indents; Ctrl+M toggles "Tab moves focus" so keyboard users can leave the editor.
import {
  autocompletion,
  type CompletionContext,
  type CompletionResult,
} from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { html } from '@codemirror/lang-html';
import { bracketMatching, indentOnInput } from '@codemirror/language';
import { type Diagnostic, lintGutter, setDiagnostics } from '@codemirror/lint';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { EditorState } from '@codemirror/state';
import { EditorView, keymap, lineNumbers } from '@codemirror/view';
import { useEffect, useRef } from 'react';

export interface CodeProblem {
  line: number;
  column: number;
  level: 'error' | 'warning';
  message: string;
}

export default function CodeEditor({
  value,
  onChange,
  label,
  completions,
  problems,
  readOnly,
  language = 'html',
  onReady,
}: {
  value: string;
  onChange: (v: string) => void;
  label: string;
  /** Variable paths and helper names offered after `{{`. */
  completions: { label: string; detail?: string }[];
  problems: CodeProblem[];
  readOnly?: boolean;
  language?: 'html' | 'css';
  /** Gives the parent a way to insert text at the cursor (variable explorer). */
  onReady?: (insert: (text: string) => void) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const latest = useRef({ onChange, completions });
  useEffect(() => {
    latest.current = { onChange, completions };
  });

  useEffect(() => {
    const complete = (ctx: CompletionContext): CompletionResult | null => {
      const word = ctx.matchBefore(/\{\{[#/]?[\w.]*$/);
      if (!word) return null;
      const start = word.from + word.text.replace(/[\w.]*$/, '').length;
      return {
        from: start,
        options: latest.current.completions.map((c) => ({ ...c, type: 'variable' })),
      };
    };
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          lineNumbers(),
          history(),
          indentOnInput(),
          bracketMatching(),
          highlightSelectionMatches(),
          lintGutter(),
          ...(language === 'html' ? [html()] : []),
          autocompletion({ override: [complete] }),
          keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab]),
          EditorState.readOnly.of(readOnly === true),
          EditorView.contentAttributes.of({ 'aria-label': label }),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) latest.current.onChange(u.state.doc.toString());
          }),
          EditorView.theme({
            '&': { fontSize: '13px', border: '1px solid var(--color-border)', borderRadius: '6px' },
            '.cm-content': { fontFamily: 'ui-monospace, monospace' },
            '.cm-scroller': { minHeight: '24rem', maxHeight: '36rem' },
          }),
        ],
      }),
    });
    view.current = v;
    // The scroller must be reachable by keyboard (axe scrollable-region-focusable).
    v.scrollDOM.tabIndex = 0;
    onReady?.((text) => {
      const sel = v.state.selection.main;
      v.dispatch({
        changes: { from: sel.from, to: sel.to, insert: text },
        selection: { anchor: sel.from + text.length },
      });
      v.focus();
    });
    return () => v.destroy();
    // the editor is created once; value changes from outside are synced below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [label, language, readOnly]);

  // Outside changes (undo in the designer, restoring base) replace the document.
  useEffect(() => {
    const v = view.current;
    if (v && v.state.doc.toString() !== value) {
      v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } });
    }
  }, [value]);

  useEffect(() => {
    const v = view.current;
    if (!v) return;
    const doc = v.state.doc;
    const diagnostics: Diagnostic[] = problems
      .filter((p) => p.line >= 1 && p.line <= doc.lines)
      .map((p) => {
        const line = doc.line(p.line);
        const from = Math.min(line.from + Math.max(0, p.column - 1), line.to);
        return { from, to: Math.max(from, line.to), severity: p.level, message: p.message };
      });
    v.dispatch(setDiagnostics(v.state, diagnostics));
  }, [problems, value]);

  return <div ref={host} data-testid={`code-${language}`} />;
}
