/** The starter fonts: the free fonts that come with Kinetic. Copied by main/starter-font.ts. */

/** The fonts and their licences, as a resource's `path` (main/templates/resource-dir.ts). Inter Bold
    isn't here: it is the Example's. */
export const STARTER_FONT_RESOURCE = "fonts";

/** `name`: the font's own, by which the page and agents ask for it. `font` and `licence` are paths
    in the resource `resource` (main/templates/resource-dir.ts), never changed: a licence may reserve the
    name for the unchanged file. */
export interface StarterFont {
  name: string;
  resource: string;
  font: string;
  licence: string;
}

const own = (name: string, font: string, licence: string): StarterFont => ({
  name,
  resource: STARTER_FONT_RESOURCE,
  font,
  licence,
});

/** The one list, in the order it is offered; the first is the one Add Text brings. */
export const STARTER_FONTS: readonly [StarterFont, ...StarterFont[]] = [
  {
    // the Example template's own file, which ships with it: no second copy
    name: "Inter Bold",
    resource: "templates/example",
    font: "assets/fonts/Inter-Bold.ttf",
    licence: "assets/fonts/LICENSE.txt",
  },
  own("Inter Regular", "inter/Inter-Regular.ttf", "inter/LICENSE.txt"),
  own("Anton", "anton/Anton-Regular.ttf", "anton/OFL.txt"),
  own("DM Serif Display", "dmserifdisplay/DMSerifDisplay-Regular.ttf", "dmserifdisplay/OFL.txt"),
  own("Pacifico", "pacifico/Pacifico-Regular.ttf", "pacifico/OFL.txt"),
  own("Space Mono", "spacemono/SpaceMono-Regular.ttf", "spacemono/OFL.txt"),
];
