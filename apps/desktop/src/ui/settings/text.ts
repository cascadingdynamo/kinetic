/**
 * What the Settings dialog shows of a setting, from its declaration: which ones have a row, their
 * words (every title, description and option title through `extensionText`, Kinetic's and an
 * extension's alike: a key whose text is gone gives undefined, and the row is left out), and a
 * value in words ("100%", "On", "English") for the reset button.
 */
import { ownerOf } from "../../shared/settings/define.js";
import type { AnySettingDef, SectionDef, Tab } from "../../shared/settings/types.js";
import { currentLocale, t, type UiText, userText } from "../../shared/strings/index.js";
import { extensionText, settingHasText } from "../extension-api/host.js";
import type { ApiText } from "../extension-api/index.js";

/** The control a setting's row gets, from its kind (spec §3.2). `json` has none: no row. */
export type ControlKind = "toggle" | "segmented" | "select" | "number" | "text" | "none";

/** Language: always a select (its options are the build's language files). */
const LANGUAGE_ID = "kinetic.appearance.language";

export function controlKind(def: AnySettingDef): ControlKind {
  switch (def.kind.type) {
    case "boolean":
      return "toggle";
    case "number":
      return "number";
    case "string":
      return "text";
    case "enum":
      // two to four choices all in view; one, five or more, or a list of languages that grows
      // with the build: a select
      return def.id !== LANGUAGE_ID && def.kind.options.length >= 2 && def.kind.options.length <= 4
        ? "segmented"
        : "select";
    case "json":
      return "none";
  }
}

/** True when the setting has a row: a control, and every word it shows still exists. */
export function hasRow(def: AnySettingDef): boolean {
  return controlKind(def) !== "none" && settingHasText(def);
}

/** The settings of `section` that have a row, in registration order. */
export function rowsOf(section: string, defs: readonly AnySettingDef[]): AnySettingDef[] {
  return defs.filter((d) => d.section === section && hasRow(d));
}

/**
 * The sections of `tab` that show anything, by order: a section with no row is hidden (the
 * App tab's Layout holds only the presets, a `json` setting managed from the Layout menu).
 * `always` keeps sections whose rows are not settings (the Project tab's Video).
 */
export function visibleSections(
  sections: readonly SectionDef[],
  defs: readonly AnySettingDef[],
  always: readonly string[] = [],
): SectionDef[] {
  return sections.filter(
    (s) =>
      extensionText(s.title) !== undefined &&
      (always.includes(s.id) || s.actions !== undefined || rowsOf(s.id, defs).length > 0),
  );
}

/** The tab a setting's section is on (undefined: no such section). */
export function tabOf(def: AnySettingDef, sections: readonly SectionDef[]): Tab | undefined {
  return sections.find((s) => s.id === def.section)?.tab;
}

/**
 * A declared key's text in the current language (Kinetic's or an extension's); "" when it is
 * gone. The key comes from a setting's or a section's declaration, so its slot is the
 * declaration's (a title is a label, a description a description), checked where it was
 * registered: the text passes as any slot, as an extension's `api.t` text does.
 */
export function keyText(key: string): ApiText {
  return (extensionText(key) ?? "") as ApiText;
}

/** True for a setting an extension added (its id's owner is not `kinetic`). */
export function fromExtension(def: AnySettingDef): boolean {
  return ownerOf(def.id) !== "kinetic";
}

const number = (n: number, style?: "percent") =>
  new Intl.NumberFormat(currentLocale(), style ? { style } : {}).format(n);

/** The unit after a percent field: the language's own percent sign ("%", "٪"), from the number
    formatter, never a fixed "%". */
export function percentUnit(): UiText<"data"> {
  const parts = new Intl.NumberFormat(currentLocale(), { style: "percent" }).formatToParts(1);
  return userText(parts.find((p) => p.type === "percentSign")?.value ?? "%");
}

/** A number of a number setting as shown: 125% (a `%` value is a fraction), 2 MB, 10. */
export function numberText(def: AnySettingDef, n: number): UiText<"data"> | UiText<"label"> {
  if (def.kind.type !== "number") return userText(number(n));
  if (def.kind.unit === "%") return userText(number(n, "percent"));
  if (def.kind.unit === "MB") return t("settings.value.mb", { value: n });
  return userText(number(n));
}

/** A setting's value in words: "100%", "On", "English", "Empty", or a text as it is. */
export function valueText(def: AnySettingDef, value: unknown): string {
  switch (def.kind.type) {
    case "boolean":
      return value ? t("settings.value.on") : t("settings.value.off");
    case "number":
      return typeof value === "number" ? numberText(def, value) : "";
    case "enum": {
      const o = def.kind.options.find((x) => x.value === value);
      if (!o) return userText(String(value));
      return o.name !== undefined ? userText(o.name) : keyText(o.title);
    }
    case "string":
      return value === "" ? t("settings.value.empty") : userText(String(value));
    case "json":
      return "";
  }
}
