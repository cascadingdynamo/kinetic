/**
 * The Inspector's Modifiers section (plan Task 32; look pick I3 A): one clip's modifiers as
 * stacked blocks in their drawing order, each a sub-header (the kit's FoldHeader, level 2) with
 * its on/off switch and a ⋯ menu (Move Up, Move Down, Reset, Remove), then its values as rows.
 * Add Modifier at the end lists every modifier type under a "Find a modifier" field (review I9:
 * typing narrows the list, Enter adds the first one shown).
 * Every action is one batch through the history, as yours.
 *
 * A block folds like a section, on its own (review M2); its type's last fold is where a new
 * block of that type starts, for the session. Alt+click folds or opens every block. Shown for one visual clip only: modifiers are each clip's
 * own list, so several clips have no list in common.
 */
import { modifierTypes } from "@kinetic/engine";
import { useId } from "react";
import { t } from "../../../shared/strings/index.js";
import type { ApiSection } from "../../extension-api/index.js";
import { MoreIcon, PlusIcon } from "../../look/icons.js";
import { Button } from "../../look/kit/Button.js";
import { FoldHeader } from "../../look/kit/FoldHeader.js";
import { IconButton } from "../../look/kit/IconButton.js";
import { Menu } from "../../look/kit/Menu.js";
import { Quiet } from "../../look/kit/Quiet.js";
import { Toggle } from "../../look/kit/Toggle.js";
import type { Text } from "../../look/kit/text.js";
import { VisuallyHidden } from "../../look/kit/VisuallyHidden.js";
import { modifierWords } from "../../prop-words.js";
import { type MenuAt, type RowContext, under, ValueRows } from "./fields.js";
import { inspectorFolds } from "./fold-memory.js";
import { commitCalls } from "./inspector-edit.js";
import { clipsOwner, useMenuFor } from "./menu-for.js";
import {
  addCall,
  enableCall,
  type ListedModifier,
  modifiersOf,
  moveCall,
  removeCall,
  resetCalls,
} from "./modifiers-model.js";

/** A modifier type's fold, remembered for the session. */
export const modifierFoldKey = (type: string) => `inspector.modifier.${type}`;
/** One block's own fold: its clip's and its id. */
const blockFoldKey = (clip: string, id: string) =>
  `inspector.modifier.${JSON.stringify([clip, id])}`;

type At = MenuAt;

function ModifierBlock({
  source,
  m,
  section,
  list,
  ctx,
  kinds,
}: {
  source: RowContext["clips"][number]["clip"];
  m: ListedModifier;
  section: ApiSection | undefined;
  list: readonly ListedModifier[];
  ctx: RowContext;
  kinds: readonly string[];
}) {
  const clip = source.id;
  const bodyId = useId();
  const nameId = useId();
  const [menu, setMenu] = useMenuFor<At>(clipsOwner(ctx.clips));
  const kind = modifierFoldKey(m.type);
  const key = blockFoldKey(clip, m.id);
  const open = !inspectorFolds.folded(key, kind);
  const title = (section?.words.title ?? m.type) as Text<"title">;
  const up = moveCall(clip, list, m.id, -1);
  const down = moveCall(clip, list, m.id, 1);
  const extra = (
    <>
      <VisuallyHidden id={nameId}>{title}</VisuallyHidden>
      <Toggle
        label={title as unknown as Text<"label">}
        labelledBy={nameId}
        checked={m.enabled}
        onChange={(on) => commitCalls([enableCall(clip, m.id, on)])}
      />
      <IconButton
        icon={<MoreIcon />}
        size="sm"
        label={t("inspector.modifier.more", { name: title })}
        aria-haspopup="menu"
        aria-expanded={menu !== null}
        onClick={(e) => setMenu(under(e.currentTarget))}
      />
    </>
  );
  return (
    <div className="k-insp-mod" data-modifier={m.id}>
      <FoldHeader
        level={2}
        title={title}
        open={open}
        controls={bodyId}
        extra={extra}
        onToggle={(all) => {
          if (all) inspectorFolds.setAll(kinds, open);
          else inspectorFolds.toggle(key, kind);
        }}
      />
      <div id={bodyId} className="k-insp-modbody" hidden={!open}>
        {/* switched off: quieter, still editable (review I9, R4) */}
        <Quiet on={!m.enabled}>
          {open &&
            (section?.fields ?? []).map((f) => (
              <ValueRows key={JSON.stringify(f.path)} def={f} prop={f.path} ctx={ctx} />
            ))}
        </Quiet>
      </div>
      {menu && (
        <Menu
          at={menu}
          align="end"
          label={t("inspector.modifier.more", { name: title })}
          onClose={() => setMenu(null)}
          items={[
            {
              label: t("inspector.modifier.moveUp"),
              disabled: up === undefined,
              onSelect: () => up && commitCalls([up]),
            },
            {
              label: t("inspector.modifier.moveDown"),
              disabled: down === undefined,
              onSelect: () => down && commitCalls([down]),
            },
            {
              label: t("inspector.modifier.reset"),
              onSelect: () =>
                commitCalls(resetCalls(source, section?.fields ?? [], ctx.playhead())),
            },
            {
              label: t("inspector.modifier.remove"),
              onSelect: () => commitCalls([removeCall(clip, m.id)]),
            },
          ]}
        />
      )}
    </div>
  );
}

/** The section's body for one visual clip: its blocks, then Add Modifier. */
export function ModifiersBody({
  ctx,
  sections,
}: {
  ctx: RowContext;
  /** The clip's modifier sections (`clipSectionsOf`), by modifier id. */
  sections: readonly ApiSection[];
}) {
  const [adding, setAdding] = useMenuFor<At>(clipsOwner(ctx.clips));
  const only = ctx.clips[0];
  if (!only) return null;
  const clip = only.clip.id;
  const list = modifiersOf(only.clip);
  // Alt+click: every block here, and their types (where a new block starts)
  const kinds = [
    ...new Set(list.flatMap((m) => [blockFoldKey(clip, m.id), modifierFoldKey(m.type)])),
  ];
  return (
    <>
      {list.map((m) => (
        <ModifierBlock
          key={m.id}
          source={only.clip}
          m={m}
          section={sections.find((s) => s.id === m.id)}
          list={list}
          ctx={ctx}
          kinds={kinds}
        />
      ))}
      <div className="k-insp-modadd">
        <Button
          size="sm"
          variant="ghost"
          icon={<PlusIcon />}
          aria-haspopup="menu"
          aria-expanded={adding !== null}
          onClick={(e) => setAdding(under(e.currentTarget))}
        >
          {t("inspector.modifier.add")}
        </Button>
      </div>
      {adding && (
        <Menu
          at={adding}
          align="end"
          label={t("inspector.modifier.list")}
          filter={{
            label: t("inspector.modifier.findLabel"),
            placeholder: t("inspector.modifier.find"),
            noMatch: t("inspector.modifier.noMatch"),
            found: (count) => t("inspector.modifier.found", { count }),
          }}
          onClose={() => setAdding(null)}
          items={modifierTypes().map((type) => {
            const w = modifierWords(type);
            return {
              id: type,
              label: w.title as Text<"menu">,
              ...(w.description ? { hint: w.description as Text<"tooltip"> } : {}),
              onSelect: () => commitCalls([addCall(clip, type)]),
            };
          })}
        />
      )}
    </>
  );
}
