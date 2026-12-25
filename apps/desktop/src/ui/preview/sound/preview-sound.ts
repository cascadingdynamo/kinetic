/**
 * The Preview's sound: what the store's project has to hear, given to the one player. While an asset
 * is played by itself (`playingAsset`, the Assets panel) the player has only that; Mute Preview
 * Sound is not for it.
 */
import { resolveSound, SOUND_RATE, type SoundItem } from "@kinetic/engine";
import { audioTrackSchema } from "@kinetic/project";
import { assetName } from "../../../shared/clip-name.js";
import { soundIn } from "../../../shared/export-sound.js";
import { PREVIEW_MUTED_ID } from "../../../shared/settings/core.js";
import type { SoundPiece } from "../../../shared/sound-piece.js";
import { problemOf, SoundFiles } from "../../../shared/sound-reader.js";
import { noOutputProblem, type SoundFailure, soundProblems } from "../../../shared/sound-words.js";
import { t, userText } from "../../../shared/strings/index.js";
import { getValue } from "../../settings/registry.js";
import { type StoreState, useStore } from "../../store.js";
import { openSoundOutput } from "./output.js";
import type { Played } from "./played.js";
import { SoundPlayer } from "./player.js";

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const listOf = (doc: unknown, key: "tracks" | "assets"): unknown[] => {
  const list = isObj(doc) ? doc[key] : undefined;
  return Array.isArray(list) ? list : [];
};

/** A track as the mix takes it, or null for one the project's checks refuse. An edit makes new
    objects only of the tracks it changes. */
const checked = new WeakMap<object, ReturnType<typeof audioTrackSchema.parse> | null>();
function audioTrack(track: unknown) {
  if (!isObj(track) || track.kind !== "audio") return null;
  let known = checked.get(track);
  if (known === undefined) {
    known = audioTrackSchema.safeParse(track).data ?? null;
    checked.set(track, known);
  }
  return known;
}

function itemsOf(doc: unknown, fps: number): SoundItem[] {
  // every track counts for the length, where the mix ends each sound
  const tracks = listOf(doc, "tracks")
    .filter(isObj)
    .map((t) => {
      const track = audioTrack(t);
      if (track) return { ...track, muted: track.muted === true };
      return { kind: String(t.kind), clips: Array.isArray(t.clips) ? t.clips : [], muted: true };
    });
  const settings = isObj(doc) && isObj(doc.settings) ? doc.settings : {};
  return resolveSound({ settings: { ...settings, fps }, tracks });
}

/** Whether an export of these frames of `doc` gets a sound track. */
export const hasSound = (doc: unknown, fps: number, range: { first: number; last: number }) =>
  soundIn(itemsOf(doc, fps), fps, range) !== undefined;

/** The names of the sounds that clips use, heard or not, and of those `tried` by themselves. */
function sourcesOf(
  doc: unknown,
  names: Readonly<Record<string, string>>,
  tried: ReadonlySet<string>,
): Record<string, string> {
  const used = new Set([
    ...listOf(doc, "tracks").flatMap((t) => audioTrack(t)?.clips.map((c) => c.asset) ?? []),
    ...tried,
  ]);
  return Object.fromEntries(Object.entries(names).filter(([asset]) => used.has(asset)));
}

const NONE = { items: [], sources: {} };
/** How long an asset's sound waits for its file and the output: its beginning is to be heard. */
const ASSET_HOLD_MS = 5000;
/** How often it is looked whether an asset's sound has ended. */
const END_MS = 50;

export function createPreviewSound() {
  let failures: ReadonlyMap<string, SoundFailure> = new Map();
  let noOutput = false;
  let muted = false;
  let sources: Record<string, string> = {};
  const report = () => {
    const { project, problems, setSoundProblems } = useStore.getState();
    const assets = listOf(project?.load.project, "assets").map((a) => ({
      id: isObj(a) ? String(a.id) : "",
      path: isObj(a) ? String(a.path) : "",
    }));
    const files = soundProblems(assets, sources, failures, problems);
    // muted, nobody expects to hear it
    setSoundProblems(
      noOutput && (sounds || tried.size > 0) && !muted ? [...files, noOutputProblem()] : files,
    );
  };
  const player = new SoundPlayer(
    (changed) => openSoundOutput(window.kinetic.app.testHooks === true, changed),
    () => performance.now(),
    (next, missing) => {
      failures = next;
      noOutput = missing;
      report();
    },
  );
  /** The project has something to hear. */
  let sounds = false;
  /** The asset played by itself; `timer` once it sounds. */
  let trial: { asset: string; name: string; timer?: ReturnType<typeof setInterval> } | null = null;
  /** Those played so in this project: what is wrong with one is told as of a clip's sound. */
  const tried = new Set<string>();
  const stopTrial = () => useStore.getState().playAsset(null);
  const sayBrokeOff = (asset: string) => {
    const { project, toast } = useStore.getState();
    const found = listOf(project?.load.project, "assets").find((a) => isObj(a) && a.id === asset);
    const what = t("assets.play.brokeOff.what", {
      file: userText(isObj(found) ? assetName(found) : asset),
    });
    toast(t("app.error.toast", { what, fix: t("assets.play.brokeOff.fix") }), "bad");
  };
  /** What main says of a file: its length, or why it can't be read. */
  const pieceOf = (name: string, id: number) =>
    window.kinetic.project.soundPiece(name, 0, 0, id).catch((): SoundPiece => ({ reason: "read" }));
  /** Plays asset `asset` from its start to its end, or to where it breaks. */
  const begin = async (asset: string, name: string, id: number | undefined) => {
    const mine: NonNullable<typeof trial> = { asset, name };
    trial = mine;
    const [facts, piece] = await Promise.all([
      player.factsOf(name),
      id === undefined ? null : pieceOf(name, id),
    ]);
    if (trial !== mine) return;
    // without `facts` the player has told why already
    if (facts && piece && "reason" in piece)
      player.fail(name, { problem: problemOf(piece.reason) });
    const end = facts && piece && "seconds" in piece ? Math.ceil(piece.seconds * SOUND_RATE) : 0;
    if (end === 0) {
      stopTrial();
      return;
    }
    const item = { clipId: asset, asset, start: 0, end, contentStart: 0, volume: 1 };
    player.setSound({ items: [item], sources: { [asset]: name } }, null);
    // a frame for each sample, so it ends at its last one
    const all = { frame: 0, lo: 0, hi: end - 1, loop: false, fps: SOUND_RATE };
    player.anchor(all, ASSET_HOLD_MS);
    mine.timer = setInterval(() => {
      const failure = failures.get(name);
      const { at = 0, rate = SOUND_RATE } = failure ?? {};
      const until = failure && failure.problem !== "slow" ? at / rate : end / SOUND_RATE;
      if (player.elapsed() < until * 1000) return;
      stopTrial();
      // one that is gone or unreadable has its badge in the panel, and a changed one is read anew
      if (failure?.at !== undefined) sayBrokeOff(asset);
    }, END_MS);
  };
  const endTrial = () => {
    clearInterval(trial?.timer);
    trial = null;
  };
  let session: { opens: number; id: number | undefined } | undefined;
  let last = { key: JSON.stringify(NONE), doc: undefined as unknown, project: null as unknown };
  /** The files main found when it last read the project. */
  let read: unknown;
  /** After main read the project again: a file no clip uses may be well now, and while it counts as
      lost nobody can play it to find out. One that a clip uses is asked for at the next Play, and
      one that breaks off has its Play. */
  const retryUnused = (doc: unknown, names: Readonly<Record<string, string>>, id: number) => {
    const used = new Set(Object.values(sourcesOf(doc, names, new Set())));
    const lost = (name: string) => failures.has(name) && failures.get(name)?.at === undefined;
    for (const name of new Set(Object.values(names)))
      if (!used.has(name) && lost(name))
        void pieceOf(name, id).then((piece) => {
          // another project may be open by now
          if (piece && "seconds" in piece && lost(name)) void player.retry(name);
        });
  };
  const forget = () => {
    session = undefined;
    tried.clear();
    failures = new Map();
    sources = {};
    last = { key: JSON.stringify(NONE), doc: undefined, project: null };
  };
  return {
    player,
    /** `doc`: the project as the Preview shows it. `played`: what plays of it now, at 1x. */
    sync(s: StoreState, doc: unknown, played: Played | null): void {
      const { project, playingAsset } = s;
      const id = project?.sessionId;
      const sameProject = session !== undefined && session.opens === s.opens && session.id === id;
      if (playingAsset !== null && (!project || !sameProject)) {
        stopTrial();
        return;
      }
      const turned = playingAsset !== (trial?.asset ?? null);
      if (turned) {
        endTrial();
        // the project's sound is given anew after it
        last = { key: "", doc: undefined, project: null };
        // before the mute goes: nothing of the project is heard then
        player.anchor(null);
      }
      const mute = playingAsset === null && getValue(PREVIEW_MUTED_ID) === true;
      if (mute !== muted) {
        muted = mute;
        player.setMuted(mute);
        if (noOutput) report();
      }
      if (!project) {
        if (session) player.setFiles(null);
        forget();
        return;
      }
      if (!sameProject) {
        forget();
        session = { opens: s.opens, id };
        player.setFiles(
          id === undefined
            ? null
            : new SoundFiles((name, at, length) =>
                window.kinetic.project.soundPiece(name, at, length, id),
              ),
        );
      }
      // of a newer Kinetic's project only an asset is played
      if (project.load.readOnly) doc = undefined;
      if (last.doc === doc && last.project === project && !turned) return;
      if (read !== project.waveSources) {
        read = project.waveSources;
        if (id !== undefined) retryUnused(doc, project.waveSources ?? {}, id);
      }
      if (playingAsset !== null) tried.add(playingAsset);
      sources = sourcesOf(doc, project.waveSources ?? {}, tried);
      if (playingAsset !== null) {
        const name = sources[playingAsset];
        // its file went, or is another one now
        if (name === undefined || (trial && trial.name !== name)) {
          stopTrial();
          return;
        }
        if (!trial) void begin(playingAsset, name, id);
        last = { ...last, doc, project };
        if (failures.size > 0 || noOutput) report();
        return;
      }
      const sounding = { items: itemsOf(doc, project.fps), sources };
      // most edits change nothing that is heard; the length matters while it plays
      const key = JSON.stringify([sounding, project.length]);
      const changed = key !== last.key;
      last = { key, doc, project };
      sounds = sounding.items.length > 0;
      if (changed) player.setSound(sounding, played);
      if (failures.size > 0 || noOutput) report();
    },
    close(): void {
      endTrial();
      player.close();
      forget();
    },
  };
}
