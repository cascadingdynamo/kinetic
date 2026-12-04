/* biome-ignore-all lint/correctness/noChildrenProp: createElement needs `children` as a prop */
/**
 * A kit Dialog names its description (`describedBy`) only while it is on the page: a closed
 * dialog renders no content, so a description pointing at it would be empty.
 */
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { t } from "../../src/shared/strings/index.js";
import { Dialog } from "../../src/ui/look/kit/Dialog.js";

const render = (open: boolean, inline = false) =>
  renderToStaticMarkup(
    h(Dialog, {
      open,
      inline,
      title: t("kit.confirm.cancel") as never,
      onClose: () => {},
      describedBy: "why",
      children: h("p", { id: "why" }, "Because."),
    }),
  );

describe("Dialog describedBy", () => {
  it("is not set while the dialog is closed", () => {
    expect(render(false)).not.toContain("aria-describedby");
  });
  it("names its title only while shown", () => {
    expect(render(false)).not.toContain("aria-labelledby");
    expect(render(true, true)).toContain("aria-labelledby=");
  });
  it("is set while the dialog is shown in place", () => {
    expect(render(true, true)).toContain('aria-describedby="why"');
  });
});
