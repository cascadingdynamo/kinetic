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

describe("ConfirmDialog body lines (#282 fix round 3)", () => {
  it("a list shows one line each, all of them the dialog's description", async () => {
    const { ConfirmDialog } = await import("../../src/ui/look/kit/ConfirmDialog.js");
    const html = renderToStaticMarkup(
      h(ConfirmDialog, {
        open: true,
        inline: true,
        title: "Rewind?" as never,
        body: ["One." as never, "Two." as never],
        action: "Rewind" as never,
        onConfirm: () => {},
        onCancel: () => {},
      }),
    );
    const id = /aria-describedby="([^"]+)"/.exec(html)?.[1];
    expect(id).toBeDefined();
    expect(html).toContain(
      `<div id="${id}" class="k-confirm-lines"><p class="k-confirm-text">One.</p><p class="k-confirm-text">Two.</p></div>`,
    );
  });
});
