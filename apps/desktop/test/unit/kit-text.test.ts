/**
 * The kit's typed text slots: `Text<S>` is `StrictText<S>`. A literal is refused, `t()` of the
 * right slot is taken, a key of another slot is refused. A source check pins which slot each kit
 * text prop takes.
 */
import { readFileSync } from "node:fs";
import { describe, expect, expectTypeOf, it } from "vitest";
import { t, type UiText, userText } from "../../src/shared/strings/index.js";
import type { ApiText } from "../../src/ui/extension-api/index.js";
import type { EmptyStateProps } from "../../src/ui/look/kit/EmptyState.js";
import type { StrictText, Text } from "../../src/ui/look/kit/text.js";

const emptyState = (p: EmptyStateProps) => p;

describe("kit text slots (types)", () => {
  it("a literal is refused; text of the slot is taken", () => {
    // @ts-expect-error a literal is not UI text
    emptyState({ title: "No clips yet" });
    const title = "" as UiText<"emptyTitle">;
    expect(emptyState({ title }).title).toBe("");
    // the user's own data is shown as is, in any slot
    expect(emptyState({ title: userText("hello-short") }).title).toBe("hello-short");
  });

  it("t() of another slot is refused (a toast is not an empty state's title)", () => {
    // @ts-expect-error "settings.export.done" is a toast
    emptyState({ title: t("settings.export.done") });
    expectTypeOf(t("settings.export.done")).not.toExtend<StrictText<"emptyTitle">>();
    expectTypeOf(t("settings.export.done")).toExtend<StrictText<"toast">>();
    expectTypeOf(t("settings.import.undo")).toExtend<StrictText<"button">>();
  });

  it("an extension's api.t text is taken in any slot; app text of one slot is not API text", () => {
    expectTypeOf<ApiText>().toExtend<StrictText<"emptyTitle">>();
    expectTypeOf<ApiText>().toExtend<StrictText<"toast">>();
    // were app text API text, a toast key would pass as any slot through the ApiText member
    expectTypeOf<UiText<"toast">>().not.toExtend<ApiText>();
  });

  it("Text is StrictText: no plain string", () => {
    expectTypeOf<Text<"title">>().toEqualTypeOf<StrictText<"title">>();
    expectTypeOf<"x">().not.toExtend<Text<"emptyTitle">>();
    expectTypeOf<string>().not.toExtend<Text<"emptyTitle">>();
  });
});

/** Each kit file, the text props it declares and the slots they take. */
const SLOTS: Record<string, [prop: string, type: string][]> = {
  "Button.tsx": [["tooltip", 'Text<"tooltip" | "menu">']],
  "IconButton.tsx": [
    ["label", 'Text<"button" | "menu" | "aria">'],
    ["caption", 'Text<"label">'],
    ["text", 'Text<"label">'],
  ],
  "Dialog.tsx": [["title", 'Text<"title" | "confirm">']],
  "ConfirmDialog.tsx": [
    ["title", 'Text<"confirm">'],
    ["body", 'Text<"description">'],
    ["action", 'Text<"button">'],
  ],
  "EmptyState.tsx": [
    ["title", 'Text<"emptyTitle">'],
    ["hint", 'Text<"emptyHint">'],
  ],
  "Toast.tsx": [
    ["label", 'Text<"button">'],
    ["label", 'Text<"aria">'],
    ["text", 'Text<"toast">'],
  ],
  "Notice.tsx": [
    ["text", 'Text<"notice" | "toast">'],
    ["what", 'Text<"errorWhat">'],
    ["fix", 'Text<"errorFix">'],
    ["title", 'Text<"tooltip">'],
  ],
  "Tooltip.tsx": [["title", "Text<TipSlot>"]],
  "TextField.tsx": [
    ["label", 'Text<"label" | "aria">'],
    ["placeholder", 'Text<"placeholder">'],
    ["hint", 'Text<"description">'],
    ["error", 'Text<"errorWhat" | "errorFix">'],
  ],
  "NumberField.tsx": [
    ["label", 'Text<"label">'],
    ["unit", 'Text<"label">'],
    ["hint", 'Text<"description">'],
  ],
  "Slider.tsx": [
    ["label", 'Text<"label">'],
    ["name", 'Text<"aria">'],
    ["hint", 'Text<"description">'],
    ["valueText", 'Text<"aria" | "label">'],
  ],
  "Select.tsx": [
    ["label", 'Text<"label">'],
    ["label", 'Text<"label" | "aria">'],
    ["hint", 'Text<"description">'],
  ],
  "Checkbox.tsx": [
    ["label", 'Text<"label">'],
    ["title", 'Text<"tooltip">'],
  ],
  "Toggle.tsx": [["label", 'Text<"label">']],
  "Fieldset.tsx": [["legend", 'Text<"title">']],
  "Menu.tsx": [
    ["label", 'Text<"menu" | "title">'],
    ["label", 'Text<"menu" | "aria">'],
    ["badge", 'label: Text<"tooltip" | "status">'],
    ["remove", 'label: Text<"button" | "aria">'],
    ["hint", 'Text<"tooltip" | "description">'],
    ["group", 'Text<"title">'],
  ],
  "MoreButton.tsx": [["label", 'Text<"tooltip" | "aria">']],
  "SegmentedControl.tsx": [
    ["label", 'Text<"aria">'],
    ["title", 'Text<"label">'],
    ["disabledReason", 'Text<"tooltip">'],
  ],
  "BadgeGroup.tsx": [["label", 'Text<"status">']],
  // a caption shows the group's words (its label), so it is of the same slot
  "Badge.tsx": [["caption", 'Text<"status">']],
  "CardPicker.tsx": [
    ["label", 'Text<"label">'],
    ["name", 'Text<"label">'],
    ["empty", 'Text<"emptyTitle">'],
  ],
  "HeaderRow.tsx": [["label", 'Text<"label">']],
  "SearchField.tsx": [
    ["label", 'Text<"aria">'],
    ["placeholder", 'Text<"placeholder">'],
  ],
  "SectionList.tsx": [
    ["label", 'Text<"aria">'],
    ["title", 'Text<"title">'],
    ["words", 'Text<"status">'],
  ],
  "RowButton.tsx": [
    ["label", 'Text<"aria">'],
    ["title", 'Text<"tooltip">'],
  ],
  "ColorField.tsx": [["name", 'Text<"label">']],
  "error-tip.tsx": [
    ["what", 'Text<"errorWhat">'],
    ["fix", 'Text<"errorFix">'],
  ],
  "Scrubber.tsx": [["label", 'Text<"aria">']],
  "InlineNumber.tsx": [
    ["valueLabel", 'Text<"aria">'],
    ["label", 'Text<"aria">'],
    ["hint", 'Text<"tooltip">'],
    ["error", 'what: Text<"errorWhat">; fix: Text<"errorFix">'],
    ["name", 'Text<"label">'],
    ["unit", 'Text<"label">'],
  ],
};

describe("kit text slots (props)", () => {
  for (const [file, props] of Object.entries(SLOTS))
    it(`${file}: each text prop takes its slot`, () => {
      const src = readFileSync(new URL(`../../src/ui/look/kit/${file}`, import.meta.url), "utf8");
      for (const [prop, type] of props) {
        const decl = new RegExp(`\\b${prop}\\??: [^\\n]*${type.replace(/[|()]/g, "\\$&")}`);
        expect(src, `${file} ${prop}`).toMatch(decl);
      }
    });

  it("Tooltip.tsx: its title's slots are a tooltip, a name, a badge's words, a cut title or label, a description", () => {
    const src = readFileSync(
      new URL("../../src/ui/look/kit/Tooltip.tsx", import.meta.url),
      "utf8",
    ).replace(/\s+/g, " ");
    expect(src).toContain(
      'type TipSlot = | "tooltip" | "menu" | "button" | "aria" | "status" | "title" | "label" | "description";',
    );
  });

  it("no kit prop says plain `string` where shown text goes", () => {
    for (const file of Object.keys(SLOTS)) {
      const src = readFileSync(new URL(`../../src/ui/look/kit/${file}`, import.meta.url), "utf8");
      for (const [prop] of SLOTS[file] ?? [])
        expect(src, `${file} ${prop}`).not.toMatch(new RegExp(`\\b${prop}\\??: string;`));
    }
  });
});
