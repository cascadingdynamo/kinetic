/** Measure on request. A run can outlive its panel, but never its project session. */
import type { SoundAnswer } from "../shared/bridge.js";
import { changesAnsweredInTime, unsavedCount } from "./history.js";
import { useStore } from "./store.js";

let lastRun = 0;

export async function measureSound(): Promise<void> {
  const { project, sound } = useStore.getState();
  const session = project?.sessionId;
  if (session === undefined || sound?.status === "running") return;
  const run = ++lastRun;
  const state = { run, status: "running" as const, percent: 0, answer: sound?.answer ?? null };
  useStore.setState({ sound: state });
  const active = () => {
    const now = useStore.getState().sound;
    return now?.run === run && now.status === "running";
  };

  let answer: SoundAnswer;
  let off: (() => void) | undefined;
  try {
    // Component code is irrelevant to the mix. Only project writes need to reach disk.
    const answered = await changesAnsweredInTime();
    if (!active()) return;
    if (!answered || unsavedCount() !== 0) answer = { problem: "unsaved" };
    else {
      off = window.kinetic.sound.onProgress((id, done, total) => {
        if (id !== run || !active() || total <= 0) return;
        const percent = Math.floor((100 * done) / total);
        if (percent !== useStore.getState().sound?.percent) {
          useStore.setState({ sound: { ...state, percent } });
        }
      });
      answer = await window.kinetic.sound.measure(session, run);
    }
  } catch {
    answer = { problem: "failed" };
  } finally {
    off?.();
  }
  if (!active()) return;
  useStore.setState({
    sound:
      answer === null ? { ...state, status: "canceled" } : { ...state, status: "done", answer },
  });
}

export async function cancelMeasurement(): Promise<void> {
  const { project, sound } = useStore.getState();
  const session = project?.sessionId;
  if (session === undefined || sound?.status !== "running") return;
  useStore.setState({ sound: { ...sound, status: "canceled" } });
  await window.kinetic.sound.cancel(session, sound.run);
}
