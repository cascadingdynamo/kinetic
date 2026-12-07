/**
 * What the Code Editor window has open over its code: the Go to File list, or the name dialog of
 * New Code File or Rename Code File. Its commands open them (`commands.ts`), the window draws
 * them (`CodeEditorView.tsx`). Page memory, one window.
 */
export type NameAsk = { kind: "new" } | { kind: "rename"; file: string };

export interface EditorAsks {
  files: boolean;
  name: NameAsk | null;
}

let asks: EditorAsks = { files: false, name: null };
const listeners = new Set<() => void>();

export const editorAsks = {
  get: (): EditorAsks => asks,
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  /** Opens one ask (the other closes: one at a time), or closes both with `{}`. */
  set(next: Partial<EditorAsks>): void {
    asks = { files: next.files ?? false, name: next.name ?? null };
    for (const fn of [...listeners]) fn();
  },
};
