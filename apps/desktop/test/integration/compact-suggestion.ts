import type { AppHarness } from "./app-harness.js";

export async function dismissCompact(a: AppHarness): Promise<void> {
  // Dock arms the suggestion asynchronously. It can cover the lower controls on
  // Windows even when no screenshot is requested. Keep real click hit tests.
  await a.waitFor("window.__kineticCompactHint?.armed === true");
  await a.settle();
  // The Compact suggestion has actions, so it stays until answered. Close only
  // that suggestion, without changing the layout or hiding other messages.
  const offer = `[...document.querySelectorAll(".k-toast-actions button")]
    .find(button => button.textContent === "Use Compact")`;
  if (await a.ui(`!!${offer}`)) {
    await a.ui(`${offer}.closest(".k-toast").querySelector('button[aria-label="Close"]').click()`);
    await a.waitFor(`!${offer}`, { label: "Compact suggestion dismissed" });
    await a.settle();
  }
}
