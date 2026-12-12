import CodeMirror from '@uiw/react-codemirror';
import { vscodeDarkInit } from '@uiw/codemirror-theme-vscode';
import { python } from '@codemirror/lang-python';
import { javascript } from '@codemirror/lang-javascript';
import { EditorView, keymap } from '@codemirror/view';
import { indentUnit } from '@codemirror/language';
import { useMemo } from 'react';
import { EditorState, Prec, type Extension } from '@codemirror/state';
import { MAX_CODE_CHARACTERS } from '../shared';
import {
  acceptCompletion,
  closeCompletion,
  completionKeymap,
  autocompletion,
} from '@codemirror/autocomplete';

const editorTheme = vscodeDarkInit({
  settings: {
    background: 'var(--mantine-color-dark-8)',
    gutterBackground: 'var(--mantine-color-dark-8)',
    gutterForeground: 'var(--mantine-color-dark-2)',
    caret: 'var(--mantine-primary-color-filled)',
    selection: 'color-mix(in srgb, var(--mantine-primary-color-filled) 22%, transparent)',
    selectionMatch: 'color-mix(in srgb, var(--mantine-primary-color-filled) 14%, transparent)',
  },
});

const font = EditorView.theme({
  '&': { fontSize: '16px' },
  '.cm-scroller': { fontFamily: 'var(--mantine-font-family-monospace)', lineHeight: '24px' },
  '&.cm-focused': { outline: 'none' },
});
const languages: Record<string, Extension> = {
  Python: [python(), indentUnit.of('    ')],
  JavaScript: javascript(),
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
        if (transaction.newDoc.length <= MAX_CODE_CHARACTERS) return true;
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
      theme={editorTheme}
      extensions={extensions}
      editable={!readOnly}
      readOnly={readOnly}
      indentWithTab
      basicSetup={basicSetup}
    />
  );
}
