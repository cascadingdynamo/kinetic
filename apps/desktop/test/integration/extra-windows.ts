/**
 * Whether the app's extra windows (ADR 0016) are real windows in this run: on a private display
 * (the runner's kwin or Xvfb mark it with KINETIC_VDISPLAY_ACTIVE=1) or on GitHub's Windows
 * or macOS runner. Anywhere else (a real display, a Windows machine that only has CI set) they stay
 * off-screen, so nothing appears on anyone's screen, and an off-screen extra window in Electron 45
 * has a 0x0 viewport: no layout, input or pixels. One rule for the driver and the tests.
 */
export function realExtraWindows(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): boolean {
  return (
    env.KINETIC_VDISPLAY_ACTIVE === "1" ||
    ((platform === "win32" || platform === "darwin") &&
      Boolean(env.CI) &&
      env.GITHUB_ACTIONS === "true")
  );
}
