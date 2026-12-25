import { defineConfig } from '@vscode/test-cli';

const xunitOutput = process.env.MOCHA_XUNIT_OUTPUT;

export default defineConfig({
    tests: [
        {
            label: 'extension-e2e',
            files: 'out/test/extension.test.js',
            srcDir: 'src',
            launchArgs: ['--disable-extensions', '--disable-gpu', '--disable-dev-shm-usage', '--no-sandbox'],
            mocha: {
                ui: 'tdd',
                timeout: 60000,
                ...(xunitOutput
                    ? {
                          reporter: 'xunit',
                          reporterOptions: {
                              output: xunitOutput,
                              suiteName: 'Lark Extension E2E Test Suite',
                              showRelativePaths: true
                          }
                      }
                    : {})
            }
        }
    ],
    coverage: {
        includeAll: true,
        include: ['**/src/**'],
        exclude: ['**/node_modules/**', '**/.pnpm/**', '**/test/**', '**/*.d.ts'],
        reporter: ['text', 'lcov', 'cobertura'],
        output: './coverage'
    }
});
