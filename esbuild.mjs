import { context } from 'esbuild';
import { resolve } from 'path';
import * as fs from 'fs';

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');

/**
 * @type {import('esbuild').Plugin}
 */
const esbuildProblemMatcherPlugin = {
    name: 'esbuild-problem-matcher',

    setup(build) {
        build.onStart(() => {
            console.log('[watch] build started');
        });
        build.onEnd((result) => {
            result.errors.forEach(({ text, location }) => {
                console.error(`✘ [ERROR] ${text}`);
                if (location) {
                    console.error(`    ${location.file}:${location.line}:${location.column}:`);
                }
            });
            console.log('[watch] build finished');
        });
    }
};

/**
 * @type {import('esbuild').Plugin}
 */
const aliasPlugin = {
    name: 'alias',
    setup(build) {
        build.onResolve({ filter: /^@\// }, (args) => {
            const resolvedPath = resolve(__dirname, 'src', args.path.slice(2));
            const extensions = ['.ts', '.js', '.tsx', '.jsx'];

            if (fs.existsSync(resolvedPath)) {
                return { path: resolvedPath };
            }

            for (const ext of extensions) {
                const pathWithExt = resolvedPath + ext;
                if (fs.existsSync(pathWithExt)) {
                    return { path: pathWithExt };
                }
            }

            return { path: resolvedPath };
        });
    }
};

async function main() {
    const baseConfig = {
        bundle: true,
        minify: production,
        sourcemap: !production,
        sourcesContent: false,
        logLevel: 'silent',
        plugins: [aliasPlugin, esbuildProblemMatcherPlugin]
    };

    const extensionConfig = {
        ...baseConfig,
        entryPoints: ['src/extension.ts'],
        format: 'cjs',
        platform: 'node',
        outfile: 'dist/extension.js',
        external: ['vscode']
    };

    const webviewConfig = {
        ...baseConfig,
        entryPoints: [
            'webview-ui/railroad.ts',
            'webview-ui/graph.ts',
            'webview-ui/playground.ts',
            'webview-ui/sentences.ts'
        ],
        format: 'iife',
        platform: 'browser',
        target: ['es2022'],
        outdir: 'dist/webviews'
    };

    const extensionCtx = await context(extensionConfig);
    const webviewCtx = await context(webviewConfig);

    if (watch) {
        await Promise.all([extensionCtx.watch(), webviewCtx.watch()]);
    } else {
        await Promise.all([extensionCtx.rebuild(), webviewCtx.rebuild()]);
        await Promise.all([extensionCtx.dispose(), webviewCtx.dispose()]);
    }
}

main().catch((e) => {
    console.error(e);
    process.exit(1);
});
