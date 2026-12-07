/**
 * The mixed note: what a screen reader hears for a kit control that shows the mixed mark (several
 * clips with different values; review R5): "Mixed", as a number field's value says. It is a
 * description the control names in its `aria-describedby` (`mixedNoteId`), so the dash on
 * screen and the word agree in every kind of control (TextField, Select, ColorField's hex box).
 */
import { t } from "../../../shared/strings/index.js";
import { VisuallyHidden } from "./VisuallyHidden.js";

/** The note's id for a control whose own id is `id`. */
export const mixedNoteId = (id: string): string => `${id}-mixed`;

/** The note for the control `id`, or nothing when it is not mixed (a part of a control, not a
    primitive of its own). */
export function mixedNote(id: string, mixed: boolean) {
  if (!mixed) return null;
  return (
    <VisuallyHidden id={mixedNoteId(id)} describes>
      {t("kit.mixed")}
    </VisuallyHidden>
  );
}
