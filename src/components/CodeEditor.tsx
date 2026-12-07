import CodeMirror from '@uiw/react-codemirror';
import { vscodeDark } from '@uiw/codemirror-theme-vscode';
import { python } from '@codemirror/lang-python';
import { javascript } from '@codemirror/lang-javascript';
import { sql, SQLite } from '@codemirror/lang-sql';
import { html } from '@codemirror/lang-html';
import { css } from '@codemirror/lang-css';
import { EditorView, keymap } from '@codemirror/view';
import { indentUnit } from '@codemirror/language';
import { useMemo } from 'react';
import { EditorState, Prec, type Extension } from '@codemirror/state';
import { MAX_CODE_BYTES, MAX_CODE_CHARACTERS } from '../shared';
import {
  acceptCompletion,
  closeCompletion,
  completionKeymap,
  autocompletion,
} from '@codemirror/autocomplete';

const font = EditorView.theme({
  '&': { fontSize: '16px' },
  '.cm-scroller': { fontFamily: 'var(--mantine-font-family-monospace)', lineHeight: '24px' },
  '&.cm-focused': { outline: 'none' },
});
const languages: Record<string, Extension> = {
  Python: [python(), indentUnit.of('    ')],
  JavaScript: javascript(),
  React: javascript({ jsx: true }),
  TypeScript: javascript({ jsx: true, typescript: true }),
  SQL: sql({ dialect: SQLite }),
  HTML: html(),
  CSS: css(),
};
const editingKeys = Prec.highest(
  keymap.of([
    {
      key: 'Escape',
      run: (view) => {
        const closed = closeCompletion(view);
        view.setTabFocusMode(2_000);
        return closed;
      },
    },
    { key: 'Tab', run: acceptCompletion },
    { key: 'Mod-Enter', run: () => true, shift: () => true },
    ...completionKeymap.filter((binding) => binding.key !== 'Escape'),
  ]),
);

const basicSetup = {
  foldGutter: false,
  highlightActiveLine: false,
  highlightActiveLineGutter: false,
  autocompletion: false,
  completionKeymap: false,
  allowMultipleSelections: true,
  tabSize: 4,
};

export default function CodeEditor({
  code,
  onChange,
  language,
  onLimit,
  readOnly = false,
}: {
  code: string;
  onChange?: (code: string) => void;
  language: string;
  onLimit?: () => void;
  readOnly?: boolean;
}) {
  const extensions = useMemo(
    () => [
      font,
      languages[language] ?? [],
      EditorView.contentAttributes.of({
        'aria-label': `${language} solution editor`,
        spellcheck: 'false',
      }),
      // Keep completion mounted while a run makes the editor read-only; its timers still use it.
      autocompletion({
        activateOnTyping: !readOnly,
        defaultKeymap: false,
        ...(readOnly ? { override: [] } : {}),
      }),
      ...(!readOnly ? [editingKeys] : []),
      EditorState.changeFilter.of((transaction) => {
        if (!transaction.docChanged || readOnly) return true;
        const next = transaction.newDoc;
        if (
          next.length <= MAX_CODE_CHARACTERS &&
          new TextEncoder().encode(next.toString()).byteLength <= MAX_CODE_BYTES
        )
          return true;
        queueMicrotask(() => onLimit?.());
        return false;
      }),
    ],
    [language, onLimit, readOnly],
  );
  return (
    <CodeMirror
      value={code}
      onChange={onChange}
      height="100%"
      style={{ height: '100%' }}
      theme={vscodeDark}
      extensions={extensions}
      editable={!readOnly}
      readOnly={readOnly}
      indentWithTab
      basicSetup={basicSetup}
    />
  );
}
