/**
 * New Project (#59): pick a template, a size, a name and a folder, and Create makes the project
 * and opens it. The templates are whatever the Templates registry holds (ADR 0013); this dialog
 * names none. Its layout is the kit's, shared with Settings: the `HeaderRow` over the cards (the
 * label, the search once there are more than `SEARCH_AFTER` templates, the held spot of a later
 * ⋯ menu), the `CardPicker`, then the size row, the name and the folder, and the `DialogFoot`
 * (why a create failed at the left, Cancel and Create at the right).
 * Nothing moves while it is open: the cards' box is as tall as the count at open, and the search
 * field is there or not by that count too (a template added while the dialog is open adds a card
 * but never brings the search in or changes the box); the Custom fields' room is always held;
 * the name's error line and the footer's are always reserved.
 * Searching never changes the choice (new-project-state.ts). In the search field, Down goes to
 * the first card shown and Enter chooses it; Escape empties a query first. The dialog's status
 * line says how many cards a search shows, "No templates match" included (the picker's own empty
 * line is not a live region).
 * Create is never disabled by a name error: pressing it then goes to the name field, whose error
 * line already says what is wrong. While it runs the dialog is busy (presses are ignored, the X
 * and Escape wait); a failure keeps the dialog open: a taken name under the name field, any
 * other reason in the footer, in words chosen by its reason (main's `message` goes to Output).
 */

import { type RefObject, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { t, type UiText, userText } from "../../shared/strings/index.js";
import {
  type CreateResult,
  listTemplates,
  NEW_PROJECT_FPS,
  type NewProjectRequest,
  SEARCH_AFTER,
  SIZE_MAX,
  SIZE_MIN,
  SIZE_PRESETS,
  subscribeTemplates,
  type TemplateDef,
  templateText,
} from "../../shared/templates/index.js";
import { registerOverlay } from "../commands/overlay-registry.js";
import { setOverlay } from "../commands/overlays.js";
import { ErrorIcon, FolderIcon } from "../look/icons.js";
import { Button } from "../look/kit/Button.js";
import { CardPicker, type CardPickerItem } from "../look/kit/CardPicker.js";
import { holdClose } from "../look/kit/close-guard.js";
import { Dialog } from "../look/kit/Dialog.js";
import { DialogFoot } from "../look/kit/DialogFoot.js";
import { HeaderRow } from "../look/kit/HeaderRow.js";
import { IconButton } from "../look/kit/IconButton.js";
import { Notice } from "../look/kit/Notice.js";
import { NumberField } from "../look/kit/NumberField.js";
import { SearchField } from "../look/kit/SearchField.js";
import { Select } from "../look/kit/Select.js";
import { TextField } from "../look/kit/TextField.js";
import { Announce, VisuallyHidden } from "../look/kit/VisuallyHidden.js";
import { appendOutput } from "../output/log.js";
import { createProject, failOpenRequest } from "../project.js";
import { sizeText } from "../size-text.js";
import {
  afterTaken,
  chooseTemplate,
  initialForm,
  type NewProjectForm,
  nameError,
  type OtherReason,
  pressCreate,
  reasonMessage,
  setCustomSize,
  setName,
  setParent,
  setQuery,
  setSizeChoice,
  shownTemplates,
  sizeOf,
} from "./new-project-state.js";
import "./new-project.css";

/** The form while the dialog is open, and the count of templates when it opened. */
type Opened = { form: NewProjectForm; count: number };

export function NewProjectDialog({ open }: { open: boolean }) {
  const templates = useSyncExternalStore(subscribeTemplates, listTemplates, listTemplates);
  const [opened, setOpened] = useState<Opened | null>(null);
  const [busy, setBusy] = useState(false);
  // why the last create failed, for the footer (a taken name goes under the name instead)
  const [failed, setFailed] = useState<OtherReason | null>(null);
  // each failure is said again, even in the same words
  const [failures, setFailures] = useState(0);
  const nameBox = useRef<HTMLDivElement>(null);
  // the folder asked about last: an older answer is dropped
  const asked = useRef(0);
  // the folder whose names the form holds: asking again about it would change nothing
  const known = useRef("");
  // which opening of the dialog this is (a create that outlives it leaves the new one alone)
  const opening = useRef(0);
  // a create is running (the render's `busy` can lag a press behind: this cannot)
  const running = useRef(false);

  // Each opening asks main where to start (the last folder used, the names in it), then shows
  // the form filled: the dialog opens whole, never filling in under the user.
  useEffect(() => {
    if (!open) {
      setOpened(null);
      return;
    }
    const n = ++asked.current;
    opening.current++;
    setFailed(null);
    // a create still pending keeps the dialog busy: it is held, so this is only a re-run of the effect
    if (!running.current) setBusy(false);
    void window.kinetic.project.newDefaults().then(
      (d) => {
        if (n !== asked.current) return;
        known.current = d.parent;
        const all = listTemplates();
        setOpened({ form: initialForm(all, d), count: all.length });
      },
      (error: unknown) => {
        if (n !== asked.current) return;
        reportFailed(String(error));
        setOverlay(null);
      },
    );
  }, [open]);

  const form = opened?.form;
  // the form as last drawn: an answer from main is checked against it
  const latest = useRef<NewProjectForm | undefined>(undefined);
  latest.current = form;
  const update = (f: (form: NewProjectForm) => NewProjectForm) =>
    setOpened((o) => (o ? { ...o, form: f(o.form) } : o));
  const defOf = (id: string): TemplateDef | undefined => templates.find((d) => d.id === id);
  const close = () => {
    if (!running.current) setOverlay(null);
  };

  const nameInput = () => nameBox.current?.querySelector<HTMLInputElement>("input");
  const create = async () => {
    if (running.current || !form) return;
    let press = pressCreate(form);
    if ("fixName" in press) {
      nameInput()?.focus();
      return;
    }
    running.current = true;
    const mine = opening.current;
    setBusy(true);
    setFailed(null);
    // while it runs nothing else may replace or close the dialog (Ctrl+, Ctrl+O Ctrl+N, the
    // window's close): the same hold a question takes
    // (not the window's: main may never answer, and the window must still be able to end)
    const release = holdClose(
      () => {
        document.querySelector<HTMLElement>("[data-np-create]")?.focus();
      },
      { window: false },
    );
    try {
      let result = await send(press.send);
      // the user kept the open project: the dialog stays as it was
      if (result === null) return;
      if (!result.ok && result.reason === "taken" && !form.nameTyped) {
        // a name the user did not type: take the next free one, once
        const takenName = press.send.name;
        const again = pressCreate(afterTaken(form, takenName));
        // the shown form keeps what was typed meanwhile: only the name taken joins it
        if (mine === opening.current) update((f) => afterTaken(f, takenName));
        if ("send" in again) {
          press = again;
          result = (await send(again.send)) ?? result;
        }
      }
      release();
      if (mine !== opening.current) return;
      if (result.ok) {
        setOverlay(null);
        return;
      }
      if (result.reason === "openFailed") {
        // made, but it would not open: the open's own failure speaks, as for any failed open
        setOverlay(null);
        failOpenRequest(result.failure);
        return;
      }
      reportFailed(result.message);
      if (result.reason === "taken") {
        // main found the name taken after all: it joins the names the form knows
        const name = press.send.name;
        update((f) => ({ ...f, taken: new Set([...f.taken, name]) }));
        nameInput()?.focus();
      } else {
        setFailed(result.reason);
        setFailures((n) => n + 1);
      }
    } finally {
      release();
      running.current = false;
      setBusy(false);
    }
  };

  // Another folder: main says which names it holds; a name not typed becomes free there. The
  // answer applies only while the field still holds that folder (typing goes on while it is
  // asked), and a folder already known is not asked again.
  const askFolder = (parent: string, chosen = false) => {
    if (chosen) update((f) => ({ ...f, parent }));
    else if (parent === known.current) return;
    const n = ++asked.current;
    void window.kinetic.project.newDefaults(parent).then(
      (d) => {
        if (n !== asked.current || latest.current?.parent !== d.parent) return;
        known.current = d.parent;
        // checked again on the form the update sees (typing may have moved on since the draw)
        update((f) =>
          f.parent === d.parent ? setParent(f, d.parent, d.taken, defOf(f.templateId)) : f,
        );
      },
      () => {},
    );
  };

  return (
    <Dialog
      open={open && opened !== null}
      title={t("newProject.title")}
      onClose={close}
      busy={busy}
      closeDisabled={busy}
      footer={
        <DialogFoot
          said={
            failed && (
              <Notice
                tone="bad"
                icon={<ErrorIcon />}
                text={{ what: reasonMessage(failed, form?.name.trim() ?? "") }}
                live={false}
                truncate
                cutTip
                as="span"
              />
            )
          }
          saidProps={{ "data-np-said": failed ?? undefined }}
        >
          <Button onClick={close} data-np-cancel>
            {t("newProject.cancel")}
          </Button>
          <Button variant="primary" onClick={() => void create()} data-np-create>
            {t("newProject.create")}
          </Button>
        </DialogFoot>
      }
    >
      {opened && form && (
        <NewProjectBody
          nameRef={nameBox}
          form={form}
          count={opened.count}
          templates={templates}
          update={update}
          onCreate={() => void create()}
          onFolder={askFolder}
          defOf={defOf}
        />
      )}
      <Announce urgent nth={failures}>
        {failed ? reasonMessage(failed, form?.name.trim() ?? "") : ""}
      </Announce>
    </Dialog>
  );
}

function NewProjectBody({
  nameRef,
  form,
  count,
  templates,
  update,
  onCreate,
  onFolder,
  defOf,
}: {
  /** The name field's box: Create with a name error puts the focus in its input. */
  nameRef: RefObject<HTMLDivElement | null>;
  form: NewProjectForm;
  /** How many templates there were at open: the cards' box height and whether search shows. */
  count: number;
  templates: readonly TemplateDef[];
  update: (f: (form: NewProjectForm) => NewProjectForm) => void;
  onCreate: () => void;
  onFolder: (parent: string, chosen?: boolean) => void;
  defOf: (id: string) => TemplateDef | undefined;
}) {
  const startId = useId();
  const widthId = useId();
  const heightId = useId();
  const picker = useRef<HTMLDivElement>(null);
  const shown = shownTemplates(templates, form.query);
  const items: CardPickerItem<string>[] = shown.map((d) => ({
    id: d.id,
    // a template's title is a card's name: a label key, or the words a person typed
    name: templateText(d.title) as UiText<"label">,
    shape: d.defaultSize,
  }));
  const choose = (id: string) => {
    const def = defOf(id);
    if (def) update((f) => chooseTemplate(f, def));
  };
  // Down from the search lands on the first card shown, not on the picker's Tab stop (the chosen one)
  const firstShown = (id: string) =>
    picker.current?.querySelector<HTMLElement>(`[role=radio][data-id="${CSS.escape(id)}"]`) ?? null;
  const size = sizeOf(form);
  const custom = "custom" in form.size;
  const error = nameError(form);
  const searching = form.query.trim() !== "";
  return (
    <>
      <div className="k-newproject-start" data-newproject>
        <HeaderRow
          label={t("newProject.startFrom")}
          labelId={startId}
          searchWidth="fixed"
          {...(count > SEARCH_AFTER
            ? {
                search: (
                  <SearchField
                    label={t("newProject.search.label")}
                    placeholder={t("newProject.search")}
                    query={form.query}
                    onQuery={(q) => update((f) => setQuery(f, q))}
                    data-np-search
                    onKeyDown={(e) => {
                      if (e.key !== "ArrowDown" || e.altKey || e.ctrlKey || e.metaKey) return;
                      const first = shown[0];
                      if (!first) return;
                      const card = firstShown(first.id);
                      if (!card) return;
                      e.preventDefault();
                      card.focus({ preventScroll: true });
                    }}
                    onEnter={() => {
                      const first = shown[0];
                      if (first) choose(first.id);
                    }}
                  />
                ),
              }
            : {})}
        />
        <div ref={picker}>
          <CardPicker
            labelledBy={startId}
            items={items}
            value={form.templateId}
            onChange={choose}
            rowsFor={count}
            empty={t("newProject.noMatch")}
            autoFocus
          />
        </div>
      </div>

      {/* The size row: the list (its label above it), Custom's fields, the frame rate */}
      <div className="k-newproject-size">
        <div className="k-newproject-sizelist" data-np-size>
          <Select
            label={t("newProject.size")}
            value={custom ? "custom" : String((form.size as { preset: number }).preset)}
            options={[
              ...SIZE_PRESETS.map((p, i) => ({
                value: String(i),
                label: sizeText(p.width, p.height),
              })),
              { value: "custom", label: t("newProject.size.custom") },
            ]}
            onChange={(v) => update((f) => setSizeChoice(f, v === "custom" ? "custom" : Number(v)))}
          />
        </div>
        {/* Custom's fields: their room is always held, hidden and out of reach until chosen */}
        <div
          className={custom ? "k-newproject-custom" : "k-newproject-custom k-newproject-off"}
          inert={!custom}
          data-np-custom
        >
          <VisuallyHidden id={widthId}>{t("newProject.width")}</VisuallyHidden>
          <VisuallyHidden id={heightId}>{t("newProject.height")}</VisuallyHidden>
          <div className="k-newproject-num">
            <NumberField
              label={t("newProject.width")}
              labelledBy={widthId}
              value={size.width}
              min={SIZE_MIN}
              max={SIZE_MAX}
              onChange={(w) => update((f) => setCustomSize(f, w, sizeOf(f).height))}
            />
          </div>
          <span className="k-newproject-by" aria-hidden="true">
            ×
          </span>
          <div className="k-newproject-num">
            <NumberField
              label={t("newProject.height")}
              labelledBy={heightId}
              value={size.height}
              min={SIZE_MIN}
              max={SIZE_MAX}
              onChange={(h) => update((f) => setCustomSize(f, sizeOf(f).width, h))}
            />
          </div>
        </div>
        <span className="k-newproject-fps">{t("newProject.fps", { fps: NEW_PROJECT_FPS })}</span>
      </div>

      <div ref={nameRef} data-np-name>
        <TextField
          label={t("newProject.name")}
          value={form.name}
          onChange={(name) => update((f) => setName(f, name))}
          error={error ?? undefined}
          reserveError
          maxLength={200}
          onEnter={onCreate}
        />
      </div>

      <div data-np-folder>
        <TextField
          label={t("newProject.folder")}
          value={form.parent}
          onChange={(parent) => update((f) => ({ ...f, parent }))}
          onBlur={() => onFolder(form.parent)}
          onEnter={() => onFolder(form.parent)}
          end={
            <IconButton
              size="sm"
              icon={<FolderIcon size="sm" />}
              label={t("newProject.chooseFolder")}
              data-np-choose-folder
              onClick={() => {
                void window.kinetic.project.chooseParent(form.parent, t("newProject.title")).then(
                  (dir) => {
                    if (dir !== null) onFolder(dir, true);
                  },
                  () => {},
                );
              }}
            />
          }
        />
      </div>
      <Announce>
        {searching
          ? shown.length === 0
            ? t("newProject.noMatch")
            : t("newProject.search.found", { count: shown.length })
          : ""}
      </Announce>
    </>
  );
}

/** The create call, through the leaving gate (null: the user kept the open project); a call
    that throws is an `io` failure. */
async function send(req: NewProjectRequest): Promise<CreateResult | null> {
  try {
    return await createProject(req);
  } catch (error) {
    return { ok: false, reason: "io", message: String(error) };
  }
}

/** A create (or the defaults it needs) that failed: the raw reason goes to Output, in English. */
function reportFailed(message: string): void {
  appendOutput({ level: "error", source: "Project", text: `New project failed: ${message}` });
}

declare module "../commands/overlay-registry.js" {
  interface OverlayIds {
    newProject: true;
  }
}
/** Registers the New Project dialog as the overlay "newProject" (at startup:
    `registerBuiltInOverlays`). */
export function registerNewProjectOverlay(): () => void {
  return registerOverlay({ id: "newProject", component: NewProjectDialog });
}
