/** What the Preview's controls show at a width: Export stays in the row while the time fits, and
    Mute is in it only while the four tools are, and folds once for good. */
import { expect, it } from "vitest";
import { fitTransport } from "../../src/ui/panels/preview/transport-fit.js";

const needs = {
  play: 36,
  pair: 64,
  time: 110,
  frame: 150,
  readout: 240,
  mute: 32,
  tools: 200,
  more: 32,
  word: 80,
  icon: 32,
};
const shown = (room: number) => fitTransport(room, needs);

it("shows Export's word before the frame count, then its icon, then lists it in the menu", () => {
  expect(shown(716)).toMatchObject({ export: "word", detail: true });
  expect(shown(715)).toMatchObject({ export: "word", detail: false, tools: true });
  expect(shown(625)).toMatchObject({ export: "icon", tools: true, ends: true });
  for (let room = 338; room < 626; room++)
    if (room < 418 || room >= 514) expect(shown(room).export, `${room}`).toBe("icon");
  expect(shown(337)).toMatchObject({ export: "menu", time: true, steps: true });
  expect(shown(241)).toMatchObject({ export: "menu", time: false, steps: true });
});

it("lists Export in the menu before the step buttons", () => {
  expect(shown(514)).toMatchObject({ export: "icon", steps: true, tools: true });
  for (let room = 482; room < 514; room++)
    expect(shown(room), `${room}`).toMatchObject({ export: "menu", steps: true, tools: true });
  // and leaves it there when they go too: no icon that comes and goes
  expect(shown(481)).toMatchObject({ export: "menu", steps: false, tools: true });
});

it("keeps the four tools in the row as long as it did without Export (#378)", () => {
  for (let room = 418; room < 450; room++)
    expect(shown(room), `${room}`).toMatchObject({ tools: true, export: "menu" });
  expect(shown(417)).toMatchObject({ tools: false, export: "icon" });
});

it("gives Mute room nobody else needs, else a place in More", () => {
  // where More is there without it, all but Mute is as it was. Just above that, there is no room
  // for Mute nor for a More that holds it: the jumps to either end go there a little sooner
  const without = (room: number) => {
    const { mute: _, ...rest } = fitTransport(room, { ...needs, mute: 1e-9 });
    return rest;
  };
  for (let room = 132; room < 546; room++) {
    const { mute: _, ...rest } = shown(room);
    expect(rest, `${room}`).toEqual(without(room));
  }
  for (let room = 418; room < 800; room++) expect(shown(room).tools, `${room}`).toBe(true);
  for (let room = 546; room < 578; room++)
    expect(shown(room), `${room}`).toMatchObject({ mute: true, ends: false, export: "icon" });
});

it("folds Mute exactly once as the row narrows, before the four tools, and never brings it back", () => {
  const folds: number[] = [];
  for (let room = 799; room >= 0; room--) {
    if (shown(room).mute !== shown(room + 1).mute) folds.push(room);
    if (shown(room).mute) expect(shown(room).tools, `${room}`).toBe(true);
  }
  expect(shown(800).mute).toBe(true);
  expect(folds).toEqual([545]);
});

it("shows Mute whenever there is no More to hold it", () => {
  for (let room = 0; room < 800; room++) {
    const f = shown(room);
    if (!f.mute) expect(f.tools && f.ends && f.steps && f.export !== "menu", `${room}`).toBe(false);
  }
});

it("never needs more than there is", () => {
  for (let room = 132; room < 800; room++) {
    const f = shown(room);
    const menu = !f.mute || !f.tools || !f.ends || !f.steps || f.export === "menu";
    const left = f.detail ? needs.readout : f.readout ? needs.frame : f.time ? needs.time : 0;
    const need =
      needs.play +
      (f.steps ? needs.pair : 0) +
      (f.ends ? needs.pair : 0) +
      left +
      (f.mute ? needs.mute : 0) +
      (f.tools ? needs.tools : 0) +
      (f.export === "menu" ? 0 : needs[f.export]) +
      (menu ? needs.more : 0);
    expect(need, `${room}`).toBeLessThanOrEqual(room);
  }
});
