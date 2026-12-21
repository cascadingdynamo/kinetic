import type { VideoSize, ZoneRect } from "@kinetic/project";
import { type CSSProperties, type PointerEvent, useEffect, useState } from "react";
import { t, userText } from "../../../shared/strings/index.js";
import {
  AlertIcon,
  ExpandIcon,
  EyeIcon,
  EyeOffIcon,
  SafeZonesIcon,
  SelectionIcon,
} from "../../look/icons.js";
import { Badge } from "../../look/kit/Badge.js";
import { BadgeGroup } from "../../look/kit/BadgeGroup.js";
import { Button } from "../../look/kit/Button.js";
import { isHTMLElement, useHostWindow } from "../../look/kit/host-window.js";
import { IconButton } from "../../look/kit/IconButton.js";
import { BOX_SCRUB_PX, wireScrub } from "../../look/kit/number-scrub.js";
import { SegmentedControl } from "../../look/kit/SegmentedControl.js";
import { Toggle } from "../../look/kit/Toggle.js";
import { Tooltip } from "../../look/kit/Tooltip.js";
import { useViewport, Viewport } from "../../look/kit/Viewport.js";
import { ZonePicture } from "../ZonePicture.js";
import { addArea, type Handle, moveArea } from "./draft.js";
import { ScreenChoice } from "./Fields.js";
import { preview } from "./preview.js";
import type { EditorSession } from "./session.js";

type Rect = VideoSize & { x: number; y: number };

function place({ x, y, w, h }: Rect, size: VideoSize): CSSProperties {
  return {
    "--zone-x": x / size.w,
    "--zone-y": y / size.h,
    "--zone-w": w / size.w,
    "--zone-h": h / size.h,
  } as CSSProperties;
}
const box = ({ x0, y0, x1, y1 }: Omit<ZoneRect, "id">, size: VideoSize) =>
  place({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, size);

const handles = ["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const;

function Coverage({ view }: { view: ReturnType<typeof preview> }) {
  const { empty, crop } = view;
  const amount = Math.max(crop.x, crop.y);
  const label = empty
    ? t("zoneEditor.noClear")
    : amount >= 0.5
      ? crop.x > crop.y
        ? t("zoneEditor.cropX", { n: Math.round(amount) })
        : t("zoneEditor.cropY", { n: Math.round(amount) })
      : "";
  return (
    <BadgeGroup
      label={label}
      slots="caption"
      place="inline"
      badges={[
        label ? (
          <Badge
            key="crop"
            name="zone-crop"
            tone={empty ? "warn" : "dim"}
            icon={empty ? <AlertIcon /> : <SafeZonesIcon />}
            caption={label}
          />
        ) : null,
      ]}
    />
  );
}

export function Stage({
  editor,
  video,
  draw,
  showing,
  setDraw,
  show,
  activate,
  full,
}: {
  editor: EditorSession;
  video: VideoSize;
  draw: boolean;
  showing: boolean;
  setDraw: (draw: boolean) => void;
  show: (visible: boolean) => void;
  activate: () => void;
  full: boolean;
}) {
  const [avoid, setAvoid] = useState(true);
  const [scale, setScale] = useState<number | "fit">("fit");
  const [center, setCenter] = useState<{ x: number; y: number } | null>(null);
  const d = editor.draft();
  const view = preview(d, video, avoid);
  const { screen: device, areas, drawing, crop, composition: c } = view;
  const port = useViewport({
    axis: "xy",
    content: c?.content ?? device,
    scale,
    onScale: setScale,
    center,
    onCenter: setCenter,
    min: 0.01,
    max: 32,
  });
  const host = useHostWindow();
  useEffect(() => {
    host.addEventListener("blur", editor.interruptDrag);
    return () => {
      host.removeEventListener("blur", editor.interruptDrag);
      editor.interruptDrag();
    };
  }, [host, editor]);

  function press(e: PointerEvent<HTMLDivElement>) {
    if (
      !showing ||
      !c ||
      editor.dragging ||
      e.button !== 0 ||
      !e.isPrimary ||
      !isHTMLElement(e.target)
    )
      return;
    const hit = e.target.closest<HTMLElement>("[data-zone-screen]");
    if (!hit) return;
    const selected = draw
      ? null
      : e.target.closest<HTMLElement>("[data-zone-area]")?.dataset.zoneArea;
    if (!selected && full) return;
    const handle = (e.target.dataset.zoneHandle ?? "move") as Handle;
    e.preventDefault();
    e.currentTarget.focus({ preventScroll: true });
    // Blur can commit new dimensions. Wait for a fresh hit on the re-fitted screen in that case.
    if (editor.draft() !== d) return;
    const bounds = hit.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    if (selected) editor.change((d) => ({ ...d, selected }));
    const drag = editor.beginDrag(() => abort(), true);
    if (!drag) return;
    const base = editor.draft();
    const { clientX, clientY, pointerId } = e;
    const point = (x: number, y: number) => ({
      x: ((x - bounds.left) * device.w) / bounds.width,
      y: ((y - bounds.top) * device.h) / bounds.height,
    });
    const first = point(clientX, clientY);
    if (selected) activate();
    let started = false;
    const abort = wireScrub({
      target: e.currentTarget,
      pointerId,
      scrub: {
        get started() {
          return started;
        },
        move(x, _, y = clientY) {
          if (!started && Math.hypot(x - clientX, y - clientY) < BOX_SCRUB_PX) return;
          started = true;
          const end = point(x, y);
          drag(
            selected
              ? moveArea(base, handle, end.x - first.x, end.y - first.y)
              : addArea(base, first, end),
          );
        },
        end() {
          drag("commit");
          if (started) activate();
        },
        cancel(escaped) {
          if (escaped) drag("cancel");
          else {
            editor.interruptDrag();
            if (started) activate();
          }
          setDraw(false);
        },
      },
    });
  }
  return (
    <section className="k-zone-workspace">
      <div className="k-zone-toolbar">
        <Button
          variant={draw ? "default" : "ghost"}
          size="row"
          icon={<SelectionIcon />}
          aria-pressed={draw}
          tooltip={t("zoneEditor.drawHint")}
          disabled={full || !c}
          onClick={() => {
            setDraw(!draw);
            show(true);
          }}
        >
          {t("zoneEditor.draw")}
        </Button>
        <IconButton
          label={t("zoneEditor.show")}
          pressed={showing}
          icon={showing ? <EyeIcon /> : <EyeOffIcon />}
          onClick={() => {
            show(!showing);
            setDraw(false);
          }}
        />
        <SegmentedControl
          label={t("zoneEditor.fitMode")}
          whenCut="select"
          value={d.set.fit}
          options={[
            { value: "contain", title: t("zoneEditor.fit") },
            { value: "cover", title: t("zoneEditor.cover") },
            { value: "width", title: t("zoneEditor.width") },
            { value: "height", title: t("zoneEditor.height") },
          ]}
          onChange={(fit) => {
            editor.change((now) => ({ ...now, set: { ...now.set, fit } }));
            port.fit();
          }}
        />
      </div>
      {/* A press on text selected elsewhere starts a native drag, which takes the pointer. */}
      <div role="none" className="k-zone-bed" onDragStart={(e) => e.preventDefault()}>
        <Viewport
          view={port}
          focusable
          label={t("zoneEditor.stage")}
          onPress={press}
          onDoubleClick={port.fit}
        >
          {c && (
            <div
              aria-hidden="true"
              className="k-zone-scene"
              style={
                {
                  "--zone-scene-w": c.content.w * port.scale,
                  "--zone-scene-h": c.content.h * port.scale,
                } as CSSProperties
              }
            >
              <div className="k-zone-box k-zone-device" style={place(c.screen, c.content)} />
              <div className="k-zone-box k-zone-video" style={place(c.video, c.content)}>
                <div
                  className="k-zone-box k-zone-shown"
                  style={place(
                    { ...crop, w: video.w - 2 * crop.x, h: video.h - 2 * crop.y },
                    video,
                  )}
                />
                {showing && drawing && (
                  <div className="k-zone-picture">
                    <ZonePicture drawing={drawing} />
                  </div>
                )}
              </div>
              <div
                className="k-zone-box k-zone-screen"
                data-zone-screen=""
                data-draw={draw}
                data-visible={showing}
                style={place(c.screen, c.content)}
              >
                {showing &&
                  areas.map((r) => {
                    const selected = r.id === d.selected;
                    const region = d.set.regions.find((g) => g.id === r.id);
                    if (!region) return null;
                    return (
                      <div
                        key={r.id}
                        className="k-zone-box k-zone-area"
                        style={{ ...box(r, device), display: "grid" }}
                        data-zone-area={r.id}
                        data-selected={selected}
                        data-optional={!!region.sometimes}
                      >
                        <Tooltip title={userText(region.label)} disabled={draw} describe={false}>
                          {selected &&
                            handles.map((handle) => (
                              <span
                                key={handle}
                                className="k-zone-handle"
                                data-zone-handle={handle}
                                style={{ cursor: `${handle}-resize` }}
                              />
                            ))}
                        </Tooltip>
                      </div>
                    );
                  })}
              </div>
            </div>
          )}
        </Viewport>
      </div>
      <div className="k-zone-status">
        <Tooltip title={t("zoneEditor.avoidHint")}>
          <Toggle
            label={t("zoneEditor.avoid")}
            checked={avoid}
            onChange={(active) => {
              setAvoid(active);
              show(true);
            }}
          />
        </Tooltip>
        {c && <Coverage view={view} />}
        <IconButton label={t("zoneEditor.viewFit")} icon={<ExpandIcon />} onClick={port.fit} />
      </div>
      <ScreenChoice editor={editor} />
    </section>
  );
}
