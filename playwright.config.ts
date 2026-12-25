import { defineConfig, devices } from '@playwright/test';

// Keep the test server separate from Vite's default preview port.
const port = 14763;
const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  workers: 2,
  expect: {
    timeout: 10_000,
  },
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'pr-chromium',
      testIgnore: '**/*.heavy.spec.ts',
      use: {
        ...devices['Desktop Chrome'],
      },
    },
    {
      name: 'heavy-chromium',
      use: {
        ...devices['Desktop Chrome'],
      },
    },
    {
      name: 'heavy-webkit',
      use: {
        ...devices['Desktop Safari'],
      },
    },
  ],
  webServer: {
    command: `${npmCommand} run dev:vite -- --host 127.0.0.1 --port ${port} --strictPort`,
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: false,
  },
});
