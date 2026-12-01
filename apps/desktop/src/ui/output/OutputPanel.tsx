/**
 * The Output panel: a log of events over time, oldest first, newest at the bottom. It shows the
 * user's own code and project errors (Live Checks shows what is wrong right now; this keeps what
 * happened). A line is: time, level (icon and word), source, text. A line with detail opens to
 * show it. The view follows new lines only while it is already at the bottom, so reading older
 * lines is never interrupted.
 */
import "./output.css";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { AlertIcon, CloseIcon, CollapseIcon, ExpandIcon, InfoIcon } from "../look/icons.js";
import { Button } from "../look/kit/Button.js";
import { EmptyState } from "../look/kit/EmptyState.js";
import {
  clearOutput,
  formatOutput,
  formatTime,
  listOutput,
  markOutputSeen,
  type OutputEntry,
  type OutputLevel,
  subscribeOutput,
} from "./log.js";

const LEVEL: Record<OutputLevel, { word: string; icon: () => React.JSX.Element }> = {
  info: { word: "Info", icon: InfoIcon },
  warn: { word: "Warning", icon: AlertIcon },
  error: { word: "Error", icon: CloseIcon },
};

/** Within this many pixels of the end counts as "at the bottom". */
const AT_BOTTOM = 8;

function Line({ e, open, toggle }: { e: OutputEntry; open: boolean; toggle: () => void }) {
  const { word, icon: Icon } = LEVEL[e.level];
  const body = (
    <>
      <time className="k-output-time" dateTime={new Date(e.time).toISOString()}>
        {formatTime(e.time)}
      </time>
      <span className={`k-output-level k-output-level--${e.level}`}>
        <Icon />
        <span className="k-output-level-word">{word}</span>
      </span>
      <span className="k-output-source">{e.source}</span>
      <span className="k-output-text">{e.text}</span>
    </>
  );
  const detailId = `k-output-detail-${e.id}`;
  return (
    <li className="k-output-line" data-level={e.level} data-output-line>
      <div className="k-output-row">
        {e.detail ? (
          <button
            type="button"
            className="k-output-chevron k-output-chevron--button"
            aria-label={open ? "Hide details" : "Show details"}
            aria-expanded={open}
            aria-controls={detailId}
            onClick={toggle}
          >
            {open ? <CollapseIcon /> : <ExpandIcon />}
          </button>
        ) : (
          <span className="k-output-chevron" aria-hidden="true" />
        )}
        {body}
      </div>
      {e.detail && open && (
        <pre className="k-output-detail" id={detailId}>
          {e.detail}
        </pre>
      )}
    </li>
  );
}

export function OutputPanel() {
  const list = useSyncExternalStore(subscribeOutput, listOutput);
  const [openIds, setOpenIds] = useState<ReadonlySet<number>>(new Set());
  const [note, setNote] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const top = useRef(0);
  const shown = useRef(false);

  const onScroll = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    top.current = el.scrollTop;
    follow.current = el.scrollHeight - el.scrollTop - el.clientHeight <= AT_BOTTOM;
  }, []);

  // New lines: stay at the bottom only if the reader already was.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the log changes
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && follow.current) el.scrollTop = el.scrollHeight;
  }, [list]);

  // The dock keeps a hidden tab mounted but detaches it, and a detached scroller forgets its
  // position. When the panel is drawn again: put the view back (or at the end, if it was
  // following), and count the errors as seen.
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const sync = () => {
      const visible = el.getClientRects().length > 0;
      if (visible && !shown.current) {
        const sc = scroller.current;
        if (sc) sc.scrollTop = follow.current ? sc.scrollHeight : top.current;
        markOutputSeen();
      }
      shown.current = visible;
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // New errors while the panel is drawn count as seen too.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the log changes
  useEffect(() => {
    if ((root.current?.getClientRects().length ?? 0) > 0) markOutputSeen();
  }, [list]);

  useEffect(() => {
    if (note === "") return;
    const t = setTimeout(() => setNote(""), 2000);
    return () => clearTimeout(t);
  }, [note]);

  const copy = () => {
    window.kinetic.clipboard.writeText(formatOutput(list)).then(
      () => setNote("Copied"),
      () => setNote("Couldn't copy"),
    );
  };
  const toggle = (id: number) =>
    setOpenIds((s) => {
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <div className="k-panel k-output" data-panel-body="output" ref={root}>
      <div className="k-output-toolbar">
        <Button size="sm" variant="ghost" disabled={list.length === 0} onClick={copy}>
          Copy all
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={list.length === 0}
          onClick={() => {
            follow.current = true;
            clearOutput();
          }}
        >
          Clear
        </Button>
        <span className="k-output-note" role="status">
          {note}
        </span>
      </div>
      {list.length === 0 ? (
        <EmptyState
          icon={<InfoIcon />}
          title="Nothing here yet"
          body="Command results and errors appear here."
        />
      ) : (
        <section
          className="k-output-scroll"
          ref={scroller}
          onScroll={onScroll}
          // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling region must be reachable by keyboard
          tabIndex={0}
          aria-label="Output log"
        >
          <ol className="k-output-list">
            {list.map((e) => (
              <Line key={e.id} e={e} open={openIds.has(e.id)} toggle={() => toggle(e.id)} />
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}
