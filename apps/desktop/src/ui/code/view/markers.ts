/** Located Live Checks findings for the current text only. CodeMirror hides the
    gutters from assistive tech. Live Checks owns the accessible report. */
import { RangeSet, StateEffect, StateField, type Text } from "@codemirror/state";
import { type EditorView, GutterMarker, lineNumberMarkers } from "@codemirror/view";

export interface LineError {
  line: number;
  message: string;
}

class DiagnosticLineNumber extends GutterMarker {
  constructor(
    readonly line: number,
    readonly title: string,
  ) {
    super();
  }

  override eq(other: DiagnosticLineNumber) {
    return this.line === other.line && this.title === other.title;
  }

  override toDOM(view: EditorView) {
    // A marker replaces the number, so keep the same digits in its place.
    const number = view.dom.ownerDocument.createElement("span");
    number.className = "cm-codeError";
    number.textContent = String(this.line);
    number.title = this.title;
    return number;
  }
}

function markers(doc: Text, errors: readonly LineError[]): RangeSet<GutterMarker> {
  const grouped = new Map<number, string[]>();
  for (const { line, message } of errors) {
    if (!Number.isInteger(line) || line < 1 || line > doc.lines) continue;
    const messages = grouped.get(line);
    if (messages) messages.push(message);
    else grouped.set(line, [message]);
  }
  return RangeSet.of(
    Array.from(grouped, ([line, messages]) =>
      new DiagnosticLineNumber(line, messages.join("\n")).range(doc.line(line).from),
    ),
    true,
  );
}

export const showErrors = StateEffect.define<readonly LineError[]>();
export const errorNumbers = StateField.define<RangeSet<GutterMarker>>({
  create: () => RangeSet.empty,
  update(current, tr) {
    if (tr.docChanged) return RangeSet.empty;
    for (const effect of tr.effects) {
      if (effect.is(showErrors)) return markers(tr.newDoc, effect.value);
    }
    return current;
  },
  provide: (field) => lineNumberMarkers.from(field),
});
