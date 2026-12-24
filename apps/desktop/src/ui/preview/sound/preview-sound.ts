/** The Preview's sound: what the store's project has to hear, given to the one player. */
import { resolveSound, type SoundItem } from "@kinetic/engine";
import { audioTrackSchema } from "@kinetic/project";
import { soundIn } from "../../../shared/export-sound.js";
import { PREVIEW_MUTED_ID } from "../../../shared/settings/core.js";
import { SoundFiles } from "../../../shared/sound-reader.js";
import { noOutputProblem, type SoundFailure, soundProblems } from "../../../shared/sound-words.js";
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

/** The names of the sounds that clips use, heard or not. */
function sourcesOf(doc: unknown, names: Readonly<Record<string, string>>): Record<string, string> {
  const used = new Set(
    listOf(doc, "tracks").flatMap((t) => audioTrack(t)?.clips.map((c) => c.asset) ?? []),
  );
  return Object.fromEntries(Object.entries(names).filter(([asset]) => used.has(asset)));
}

const NONE = { items: [], sources: {} };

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
    setSoundProblems(noOutput && sounds && !muted ? [...files, noOutputProblem()] : files);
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
  let session: { opens: number; id: number | undefined } | undefined;
  let last = { key: JSON.stringify(NONE), doc: undefined as unknown, project: null as unknown };
  const forget = () => {
    session = undefined;
    failures = new Map();
    sources = {};
    last = { key: JSON.stringify(NONE), doc: undefined, project: null };
  };
  return {
    player,
    /** `doc`: the project as the Preview shows it. `played`: what plays of it now, at 1x. */
    sync(s: StoreState, doc: unknown, played: Played | null): void {
      const mute = getValue(PREVIEW_MUTED_ID) === true;
      if (mute !== muted) {
        muted = mute;
        player.setMuted(mute);
        if (noOutput) report();
      }
      const { project } = s;
      if (!project || project.load.readOnly) {
        if (session) player.setFiles(null);
        forget();
        return;
      }
      const id = project.sessionId;
      if (session?.opens !== s.opens || session.id !== id) {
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
      if (last.doc === doc && last.project === project) return;
      sources = sourcesOf(doc, project.waveSources ?? {});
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
      player.close();
      forget();
    },
  };
}
