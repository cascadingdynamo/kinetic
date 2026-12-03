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
import {
  AlertIcon,
  CollapseIcon,
  ErrorIcon,
  ExpandIcon,
  type IconProps,
  InfoIcon,
} from "../look/icons.js";
import { Badge, type BadgeTone } from "../look/kit/Badge.js";
import { Button } from "../look/kit/Button.js";
import { EmptyState } from "../look/kit/EmptyState.js";
import { IconButton } from "../look/kit/IconButton.js";
import { Notice } from "../look/kit/Notice.js";
import { Tooltip } from "../look/kit/Tooltip.js";
import { VisuallyHidden } from "../look/kit/VisuallyHidden.js";
import { usePanelVisibility } from "../panels/visibility.js";
import { useStore } from "../store.js";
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

const LEVEL: Record<
  OutputLevel,
  { word: string; icon: (props: IconProps) => React.JSX.Element; tone: BadgeTone }
> = {
  info: { word: "Info", icon: InfoIcon, tone: "dim" },
  warn: { word: "Warning", icon: AlertIcon, tone: "warn" },
  error: { word: "Error", icon: ErrorIcon, tone: "bad" },
};

/** Within this many pixels of the end counts as "at the bottom". */
const AT_BOTTOM = 8;
/** How long the "Copied" note stays. */
const NOTE_MS = 2000;

function Line({ e, open, toggle }: { e: OutputEntry; open: boolean; toggle: () => void }) {
  const { word, icon: Icon, tone } = LEVEL[e.level];
  const body = (
    <>
      <time className="k-output-time" dateTime={new Date(e.time).toISOString()}>
        {formatTime(e.time)}
      </time>
      <span className="k-output-level">
        <Tooltip title={word}>
          <Badge name={e.level} tone={tone} icon={<Icon />} />
        </Tooltip>
        <VisuallyHidden>{word}</VisuallyHidden>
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
          <IconButton
            size="row"
            icon={open ? <CollapseIcon size="sm" /> : <ExpandIcon size="sm" />}
            label={open ? "Hide details" : "Show details"}
            aria-expanded={open}
            aria-controls={open ? detailId : undefined}
            onClick={toggle}
          />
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

const atEnd = (el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight <= AT_BOTTOM;

export function OutputPanel() {
  const list = useSyncExternalStore(subscribeOutput, listOutput);
  const [openIds, setOpenIds] = useState<ReadonlySet<number>>(new Set());
  const [note, setNote] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLElement>(null);
  const follow = useRef(true);
  const visibility = usePanelVisibility();
  const visible = useSyncExternalStore(visibility.subscribe, visibility.visible);
  // Behind the start screen the dock is inert: nobody can see Output there.
  const usable = useStore((s) => s.project !== null);

  // Only a scroller on the page has a real place: a late scroll event on a hidden (detached)
  // tab reads 0 everywhere and would look like "at the end".
  const onScroll = useCallback(() => {
    const el = scroller.current;
    if (!el?.isConnected || el.clientHeight === 0) return;
    follow.current = atEnd(el);
  }, []);

  // New lines: stay at the end only if the reader already was.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the log changes
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && follow.current && el.isConnected) el.scrollTop = el.scrollHeight;
  }, [list]);

  // The panel host has put the view back where it was (or at the new end, if it was following:
  // data-keep-scroll="end"); read the place again from there.
  useEffect(
    () =>
      visibility.subscribe(() => {
        const el = scroller.current;
        if (visibility.visible() && el?.isConnected && el.clientHeight > 0) {
          follow.current = atEnd(el);
        }
      }),
    [visibility],
  );

  // Errors count as seen while Output is shown where the user can see it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the log changes
  useEffect(() => {
    if (visible && usable && !root.current?.closest("[inert]")) markOutputSeen();
  }, [list, visible, usable]);

  useEffect(() => {
    if (note === "") return;
    const t = setTimeout(() => setNote(""), NOTE_MS);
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
        <Notice tone="info" as="span" className="k-output-note">
          {note}
        </Notice>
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
          // where the keyboard goes when Output is shown (layout.showPanel)
          data-autofocus
          ref={scroller}
          onScroll={onScroll}
          data-keep-scroll="end"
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
