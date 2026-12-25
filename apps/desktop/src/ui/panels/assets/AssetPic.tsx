/**
 * What stands in the picture's place of a row: a picture's thumbnail, a sound's waveform, a font's
 * "Ag". Until it is made, and for a file that can't be shown, the kind's icon; for a file that is
 * missing or unreadable, that badge. The place has one size, so nothing moves when it comes. Only decoration: the row's button says everything.
 */
import "./assets.css";
import { type ReactNode, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { LoadAsset } from "../../../worker/protocol.js";
import { ErrorIcon, FileMissingIcon, FontIcon, ImageIcon, SoundIcon } from "../../look/icons.js";
import { Badge } from "../../look/kit/Badge.js";
import { Wave } from "../../look/kit/TimelineClip.js";
import { useStore } from "../../store.js";
import { wavePoints } from "../timeline/waveform/peaks.js";
import { useSpareWave } from "../timeline/waveform/use-wave.js";
import type { AssetRow } from "./assets-view.js";
import { wantThumb } from "./thumbnails.js";

const COLUMNS = 22;

function SoundPic({ id, seen }: { id: string; seen: boolean }) {
  // no wish while the Preview or a sound plays: reading a long one would hold it up
  const playing = useStore((s) => s.playback.playing || s.playingAsset !== null);
  const wave = useSpareWave(id, seen && !playing);
  const heights = useMemo(
    () =>
      wave?.kind === "ready"
        ? wavePoints(wave.peaks, { from: 0, to: wave.peaks.peaks.length }, COLUMNS)
        : null,
    [wave],
  );
  if (!heights) return <SoundIcon />;
  return <Wave fill heights={heights} span={COLUMNS} />;
}

/** `asset`: none while its file isn't loaded. */
function Thumbnail({
  asset,
  seen,
  icon,
}: {
  asset: LoadAsset | undefined;
  seen: boolean;
  icon: ReactNode;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [drawn, setDrawn] = useState(false);
  // before the row is painted, so one that is kept shows no icon first; on a reload what was drawn
  // stays until the new one is there
  useLayoutEffect(() => {
    const c = canvas.current;
    if (!seen || !asset || !c) return;
    let takeBack = () => {};
    const ask = () => {
      takeBack();
      takeBack = wantThumb(asset, (thumb) => {
        if (thumb) {
          c.width = thumb.width;
          c.height = thumb.height;
          c.getContext("2d")?.drawImage(thumb, 0, 0);
        }
        setDrawn(thumb !== null);
      });
    };
    ask();
    // a GPU process that ended took along what the canvas showed
    c.addEventListener("contextrestored", ask);
    return () => {
      c.removeEventListener("contextrestored", ask);
      takeBack();
    };
  }, [asset, seen]);
  return (
    <>
      {!drawn && icon}
      <canvas ref={canvas} hidden={!drawn} />
    </>
  );
}

/** A font's "Ag" in its own letters, for a list of fonts: also one that is no asset yet. */
export function FontPic({ asset }: { asset: LoadAsset | undefined }) {
  return (
    <span className="k-assets-pic" aria-hidden="true">
      <Thumbnail asset={asset} seen icon={<FontIcon />} />
    </span>
  );
}

/** `seen`: the row is in view, so its picture is worth making. */
export function AssetPic({ row, seen }: { row: AssetRow; seen: boolean }) {
  const { id, kind } = row;
  const assets = useStore((s) => s.project?.load.assets);
  const asset = useMemo(
    () => assets?.find((a) => a.id === id && a.kind === kind),
    [assets, id, kind],
  );
  const icon = kind === "image" ? <ImageIcon /> : kind === "font" ? <FontIcon /> : <SoundIcon />;
  return (
    <span className="k-assets-pic" data-asset-pic={kind} aria-hidden="true">
      {row.file === "missing" ? (
        <Badge tone="bad" icon={<FileMissingIcon />} name="asset-missing" />
      ) : row.file === "unreadable" ? (
        <Badge tone="bad" icon={<ErrorIcon />} name="asset-unreadable" />
      ) : row.file === "arriving" ? (
        icon
      ) : kind === "audio" ? (
        <SoundPic id={id} seen={seen} />
      ) : (
        <Thumbnail asset={asset} seen={seen} icon={icon} />
      )}
    </span>
  );
}
