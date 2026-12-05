/**
 * Input from a test that has already ended (issue #172). A test whose body outlives vitest's
 * timeout keeps running, and its late input would land in the next test's app. Each test gets a
 * token (`test-gate-setup.ts`, a beforeEach hook, entered into the async context the body runs
 * in); `onTestFinished` marks it ended. The harness's `input` calls `assertTestLive`, which
 * throws for a body whose token has ended. Code outside a test (beforeAll, afterAll) has no token
 * and is always allowed.
 */
import { AsyncLocalStorage } from "node:async_hooks";

interface Token {
  ended: boolean;
}
const current = new AsyncLocalStorage<Token>();

/** Starts a token for the test that is about to run; returns the call that ends it. */
export function enterTest(): () => void {
  const token: Token = { ended: false };
  current.enterWith(token);
  return () => {
    token.ended = true;
  };
}

/** Throws when the calling code belongs to a test that has ended. */
export function assertTestLive(what: string): void {
  if (current.getStore()?.ended)
    throw new Error(`${what}: input after the test ended (a body that ran past its timeout)`);
}
