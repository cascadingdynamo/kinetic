/** Whether the main process passed `--kinetic-test-hooks` (read by the UI preload). */
export function testHooksFromArgv(argv: readonly string[]): boolean {
  return argv.includes("--kinetic-test-hooks");
}
