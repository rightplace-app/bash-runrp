import { useEffect, useRef } from "react";
import * as monaco from "monaco-editor";

export interface MonacoEditorProps {
  value: string;
  onChange?: (next: string) => void;
  language?: string;
  theme?: string;
  readOnly?: boolean;
  fontSize?: number;
  minimap?: boolean;
  lineNumbers?: "on" | "off" | "relative" | "interval";
  wordWrap?: "on" | "off" | "wordWrapColumn" | "bounded";
  automaticLayout?: boolean;
  tabSize?: number;
  className?: string;
  options?: monaco.editor.IStandaloneEditorConstructionOptions;
  onMount?: (editor: monaco.editor.IStandaloneCodeEditor, monaco: typeof import("monaco-editor")) => void;
  beforeMount?: (monaco: typeof import("monaco-editor")) => void;
}

export default function MonacoEditor({
  value,
  onChange,
  language = "plaintext",
  theme = "vs-dark",
  readOnly = false,
  fontSize = 13,
  minimap = false,
  lineNumbers = "on",
  wordWrap = "on",
  automaticLayout = true,
  tabSize = 2,
  className,
  options,
  onMount,
  beforeMount,
}: MonacoEditorProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  
  const onMountRef = useRef(onMount);
  onMountRef.current = onMount;
  
  const valueRef = useRef(value);
  valueRef.current = value;

  // 1. Initial creation (and teardown for Activity/Unmount)
  useEffect(() => {
    const host = containerRef.current;
    if (!host) return;

    if (beforeMount) {
      beforeMount(monaco);
    }

    const editor = monaco.editor.create(host, {
      value: valueRef.current,
      language,
      theme,
      readOnly,
      fontSize,
      minimap: { enabled: minimap },
      lineNumbers,
      scrollBeyondLastLine: false,
      wordWrap,
      tabSize,
      automaticLayout,
      ...options,
    });
    editorRef.current = editor;

    if (onMountRef.current) {
      onMountRef.current(editor, monaco);
    }

    const changeSub = editor.onDidChangeModelContent(() => {
      const next = editor.getValue();
      if (next === valueRef.current) return;
      onChangeRef.current?.(next);
    });

    return () => {
      changeSub.dispose();
      editor.dispose();
      editorRef.current = null;
    };
    // We intentionally only run this on mount/unmount (or Activity hide/show).
    // Props updates are handled by subsequent effects.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 2. Sync value
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    if (editor.getValue() === value) return;
    
    // Using setValue is simpler for this generic component.
    // If cursor preservation is needed, we could use executeEdits.
    editor.setValue(value);
  }, [value]);

  // 3. Sync language
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    const model = editor.getModel();
    if (model) {
      monaco.editor.setModelLanguage(model, language);
    }
  }, [language]);

  // 4. Sync theme
  useEffect(() => {
    monaco.editor.setTheme(theme);
  }, [theme]);

  // 5. Sync other options
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.updateOptions({
      readOnly,
      fontSize,
      minimap: { enabled: minimap },
      lineNumbers,
      wordWrap,
      tabSize,
      automaticLayout,
      ...options,
    });
  }, [readOnly, fontSize, minimap, lineNumbers, wordWrap, tabSize, automaticLayout, options]);

  return <div ref={containerRef} className={className} style={{ width: "100%", height: "100%" }} />;
}
