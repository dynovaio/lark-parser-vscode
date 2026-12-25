import { defineConfig } from '@vscode/test-cli';

export default defineConfig({
    tests: [
        {
            label: 'extension-e2e',
            files: 'out/test/extension.test.js',
            srcDir: 'src',
            launchArgs: ['--disable-extensions', '--disable-gpu', '--disable-dev-shm-usage', '--no-sandbox'],
            mocha: {
                ui: 'tdd',
                timeout: 60000
            }
        }
    ],
    coverage: {
        includeAll: true,
        exclude: ['**/node_modules/**', '**/test/**', '**/*.d.ts'],
        reporter: ['text', 'lcov', 'cobertura'],
        output: './coverage'
    }
});
