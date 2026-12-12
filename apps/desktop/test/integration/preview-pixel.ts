export const previewCanvas = 'document.querySelector("[data-preview-canvas]")';

/** Sample a project pixel from the displayed bitmap, independent of zoom and overlays. */
export const previewPixel = (x: number, y: number) => `(() => {
  const ctx = document.createElement("canvas").getContext("2d");
  ctx.drawImage(${previewCanvas}, ${x}, ${y}, 1, 1, 0, 0, 1, 1);
  return [...ctx.getImageData(0, 0, 1, 1).data];
})()`;
