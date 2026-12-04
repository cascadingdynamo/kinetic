/**
 * Splits test source into statements, line by line, for the scans that read them in order
 * (raw-key-scan.ts, input-read-scan.ts). A line inside a bracket opened on an earlier line (a
 * call's arguments, an object or array literal, a template string) belongs to the statement that
 * opened it, unless a block was opened inside that bracket since: inside a block (a callback's
 * body too) each line may start a statement. A `{` opens a block, not a literal, after `)`, `=>`,
 * `else`, `try`, `finally`, `do`, `;`, another block's `{`, or at the start of a line that is
 * not inside a bracket. Comments are skipped; string and template contents are not read as code.
 *
 * A heuristic, not a parser: a template's `${…}` is read as template text (a `{` or `` ` `` in it
 * is not tracked), and a regex literal is read as code, so a bracket or quote inside one (`/[(]/`)
 * can throw the bracket count off until the file's next balanced point. Test files rarely do
 * either near input; if a scan misreads one, move the regex into a const.
 */

export interface Statement {
  /** Its first line, 0-based. */
  line: number;
  /** Its last line, 0-based. */
  end: number;
  /** How many blocks are open around it. */
  depth: number;
  /** Its lines, joined with newlines (comment-only lines left out). */
  text: string;
}

/** The statements of `text`, in order. */
export function statements(text: string): Statement[] {
  const lines = text.split(/\r?\n/);
  const out: Statement[] = [];
  /** Open brackets: "(", "[", "{" (a literal) or "b" (a block). */
  const stack: string[] = [];
  let inTemplate = false;
  let inBlockComment = false;
  let prev = ""; // the last code character, across lines
  lines.forEach((line, i) => {
    const top = stack.at(-1);
    const continues = inTemplate || inBlockComment || (top !== undefined && top !== "b");
    const commentOnly = !inTemplate && !inBlockComment && /^\s*(\/\/|$)/.test(line);
    const cur = out.at(-1);
    if (continues && cur) {
      cur.end = i;
      if (!commentOnly) cur.text += `\n${line}`;
    } else if (!commentOnly && !inBlockComment) {
      out.push({ line: i, end: i, depth: stack.filter((b) => b === "b").length, text: line });
    }
    for (let k = 0; k < line.length; k++) {
      const c = line[k] as string;
      if (inBlockComment) {
        if (c === "*" && line[k + 1] === "/") {
          inBlockComment = false;
          k++;
        }
        continue;
      }
      if (inTemplate) {
        if (c === "\\") k++;
        else if (c === "`") {
          inTemplate = false;
          prev = c;
        }
        continue;
      }
      if (c === "/" && line[k + 1] === "/") break;
      if (c === "/" && line[k + 1] === "*") {
        inBlockComment = true;
        k++;
        continue;
      }
      if (c === '"' || c === "'") {
        for (k++; k < line.length && line[k] !== c; k++) if (line[k] === "\\") k++;
        prev = c;
        continue;
      }
      if (c === "`") {
        inTemplate = true;
        continue;
      }
      if (c === "(" || c === "[") stack.push(c);
      else if (c === "{") {
        const before = line.slice(0, k).trimEnd();
        const open = stack.at(-1);
        const block =
          (before === "" && (open === undefined || open === "b") && !/[=,(:[?]/.test(prev)) ||
          /(?:\)|=>|\belse|\btry|\bfinally|\bdo)$/.test(before) ||
          prev === ";" ||
          (prev === "{" && open === "b");
        stack.push(block ? "b" : "{");
      } else if (c === ")" || c === "]" || c === "}") stack.pop();
      if (c.trim() !== "") prev = c;
    }
  });
  return out;
}
