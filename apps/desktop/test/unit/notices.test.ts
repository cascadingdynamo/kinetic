/**
 * The notices' words and their deduplication (`shared/notices.ts`; copy round, fix 1: I4, I5, M4,
 * M5): each names its file, and two notices of one kind about different files are both shown.
 */
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { resetNotice } from "../../src/main/keyed-file.js";
import { lockedNotice, staleNotice } from "../../src/main/pending-file.js";
import { noticeText, sameNotice } from "../../src/shared/notices.js";

describe("notice words", () => {
  it("a held settings file is named, and when its changes save", () => {
    expect(noticeText(lockedNotice(join("cfg", "settings.json")))).toBe(
      "Another program holds settings.json; changes save when it's free",
    );
  });

  it("a settings file changed while held says where the changes made meanwhile went", () => {
    const n = staleNotice(join("cfg", "settings.json"), join("cfg", "settings.json.pending.stale"));
    expect(noticeText(n)).toBe(
      "settings.json changed on disk; changes you made meanwhile are in settings.json.pending.stale",
    );
  });

  it("the project's prefs file says only the project's settings fell back", () => {
    expect(noticeText({ key: "project.local.notice.damaged" })).toBe(
      ".kinetic/prefs.json is damaged; using project defaults",
    );
    expect(noticeText({ key: "project.local.notice.unreadable" })).toBe(
      "Couldn't read .kinetic/prefs.json; using project defaults",
    );
  });

  it("a damaged file's copy kept in another folder (a linked file's target) is named by its path", () => {
    const beside = resetNotice(
      "settings.json",
      join("cfg", "settings.json.corrupt"),
      join("cfg", "settings.json"),
    );
    expect(beside).toMatchObject({ kept: "settings.json.corrupt" });
    const away = join("dotfiles", "kinetic", "settings.json.corrupt");
    expect(resetNotice("settings.json", away, join("cfg", "settings.json"))).toMatchObject({
      kept: away,
    });
  });
});

describe("sameNotice", () => {
  it("is the same kind about the same file", () => {
    const a = resetNotice("settings.json", "settings.json.corrupt", "settings.json");
    const b = resetNotice("state.json", "state.json.corrupt", "state.json");
    expect(sameNotice(a, a)).toBe(true);
    expect(sameNotice(a, b)).toBe(false);
    expect(
      sameNotice({ key: "settings.notice.saveFailed" }, { key: "settings.notice.saveFailed" }),
    ).toBe(true);
  });
});
