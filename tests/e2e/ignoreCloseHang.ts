import type { FullResult, Reporter, Suite, TestError } from '@playwright/test/reporter';

const CLOSE_HANG = /worker-\d+ process did not exit within \d+ms after stop/;

/**
 * On Windows, WebKit sometimes hangs while closing after its tests have passed, and Playwright then
 * fails the whole run. Pass the run if that is the only thing that went wrong.
 */
export default class IgnoreCloseHang implements Reporter {
  private suite?: Suite;
  private readonly errors: string[] = [];

  printsToStdio() {
    return false;
  }

  onBegin(_config: unknown, suite: Suite) {
    this.suite = suite;
  }

  onError(error: TestError) {
    this.errors.push(error.message ?? error.value ?? '');
  }

  async onEnd(result: FullResult) {
    const tests = this.suite?.allTests() ?? [];
    const onlyHungOnClose =
      result.status === 'failed' &&
      this.errors.length > 0 &&
      this.errors.every(message => CLOSE_HANG.test(message)) &&
      tests.length > 0 &&
      tests.every(test => test.ok() && test.results.length > 0);
    if (!onlyHungOnClose) return undefined;
    console.log('Every test passed. Ignoring a browser that did not close.');
    return { status: 'passed' as const };
  }
}
