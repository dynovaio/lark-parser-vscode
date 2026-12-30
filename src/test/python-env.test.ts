import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { PythonEnvironment, PythonExtension, PythonInterpreter } from '../python';

function makeContext(extensionPath: string): vscode.ExtensionContext {
    return { extensionPath } as unknown as vscode.ExtensionContext;
}

function createFakePythonExtension(
    installed: boolean,
    api?: unknown
): PythonExtension {
    const ext = new PythonExtension();
    ext.isInstalled = () => installed;
    ext.getApi = async () => api as ReturnType<PythonExtension['getApi']> extends Promise<infer R> ? R : never;
    return ext;
}

suite('Python Environment Coverage Suite', () => {
    suiteTeardown(async () => {
        await vscode.workspace
            .getConfiguration('lark')
            .update('server.pythonPath', undefined, vscode.ConfigurationTarget.Global);
    });

    test('PythonExtension reports installation state and handles missing extension', async () => {
        const ext = new PythonExtension();
        const origGet = vscode.extensions.getExtension;
        try {
            (vscode.extensions as unknown as Record<string, unknown>).getExtension = () => undefined;
            assert.strictEqual(ext.isInstalled(), false);
            assert.strictEqual(await ext.getApi(), undefined);
        } finally {
            (vscode.extensions as unknown as Record<string, unknown>).getExtension = origGet;
        }
    });

    test('PythonInterpreter validates version strings and handles invalid paths', async () => {
        const interp = new PythonInterpreter(createFakePythonExtension(false));
        assert.strictEqual(await interp.isSupportedVersion(undefined), false);
        assert.strictEqual(await interp.isSupportedVersion('/nonexistent/python-xyz'), false);
        assert.strictEqual(await interp.isSupportedVersion('python3'), true);

        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-py-ver-'));
        try {
            const badFormat = path.join(tmpDir, 'badfmt.sh');
            fs.writeFileSync(badFormat, '#!/bin/sh\necho notaversion\n', { mode: 0o755 });
            assert.strictEqual(await interp.isSupportedVersion(badFormat), false);

            const oldPy = path.join(tmpDir, 'oldpy.sh');
            fs.writeFileSync(oldPy, '#!/bin/sh\necho 3.9\n', { mode: 0o755 });
            assert.strictEqual(await interp.isSupportedVersion(oldPy), false);
        } finally {
            fs.rmSync(tmpDir, { recursive: true, force: true });
        }
    });

    test('PythonInterpreter resolves from settings and Python extension API', async () => {
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-py-res-'));
        try {
            const fakePy = path.join(tmpDir, 'python312.sh');
            fs.writeFileSync(fakePy, '#!/bin/sh\necho 3.12\n', { mode: 0o755 });

            await vscode.workspace
                .getConfiguration('lark')
                .update('server.pythonPath', fakePy, vscode.ConfigurationTarget.Global);
            const interpFromSettings = new PythonInterpreter(createFakePythonExtension(false));
            assert.strictEqual(await interpFromSettings.getPath(), fakePy);
            assert.strictEqual(await interpFromSettings.getPath(), fakePy);
            interpFromSettings.reset();

            await vscode.workspace
                .getConfiguration('lark')
                .update('server.pythonPath', '/invalid/py', vscode.ConfigurationTarget.Global);

            let listenerFired = false;
            const fakeApi = {
                environments: {
                    getActiveEnvironmentPath: () => ({ id: 'env', path: fakePy }),
                    resolveEnvironment: async () => ({ executable: { uri: vscode.Uri.file(fakePy) } }),
                    onDidChangeActiveEnvironmentPath: (cb: () => void) => {
                        cb();
                        return new vscode.Disposable(() => {});
                    }
                }
            };
            const pyExt = createFakePythonExtension(true, fakeApi);
            const interpFromExt = new PythonInterpreter(pyExt);
            assert.strictEqual(await interpFromExt.getPath(), fakePy);

            const env = new PythonEnvironment(makeContext(tmpDir), interpFromExt);
            const disp = await env.onDidChangeInterpreter(() => {
                listenerFired = true;
            });
            assert.strictEqual(listenerFired, true);
            disp?.dispose();
        } finally {
            await vscode.workspace
                .getConfiguration('lark')
                .update('server.pythonPath', undefined, vscode.ConfigurationTarget.Global);
            fs.rmSync(tmpDir, { recursive: true, force: true });
        }
    });

    test('PythonInterpreter handles unavailable extension API, missing executable, and errors', async () => {
        const noApi = new PythonInterpreter(createFakePythonExtension(true, undefined));
        assert.ok((await noApi.getPath()).length > 0);

        const noExecApi = {
            environments: {
                getActiveEnvironmentPath: () => ({ id: 'env', path: '' }),
                resolveEnvironment: async () => ({ executable: { uri: undefined } })
            }
        };
        const noExec = new PythonInterpreter(createFakePythonExtension(true, noExecApi));
        assert.ok((await noExec.getPath()).length > 0);

        const errApi = {
            environments: {
                getActiveEnvironmentPath: () => {
                    throw new Error('boom');
                }
            }
        };
        const errInterp = new PythonInterpreter(createFakePythonExtension(true, errApi));
        assert.ok((await errInterp.getPath()).length > 0);
    });

    test('PythonEnvironment evaluates bundled disk presence and environment package versions', async () => {
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lark-py-env-'));
        try {
            const interp = new PythonInterpreter(createFakePythonExtension(false));
            const envNoBundle = new PythonEnvironment(makeContext(tmpDir), interp);
            assert.strictEqual(envNoBundle.hasBundledPackagesOnDisk(), false);
            assert.strictEqual(await envNoBundle.onDidChangeInterpreter(() => {}), undefined);
            await assert.rejects(() => envNoBundle.shouldUseBundledPackages(), /Bundled Lark/);

            const compatScript = path.join(tmpDir, 'compat.sh');
            fs.writeFileSync(
                compatScript,
                '#!/bin/sh\necho \'{"ls":"0.9.1","fmt":"0.4.1"}\'\n',
                { mode: 0o755 }
            );
            const compatInterp = {
                extension: createFakePythonExtension(true, undefined),
                getPath: async () => compatScript,
                reset: () => {}
            } as unknown as PythonInterpreter;
            const compatEnv = new PythonEnvironment(makeContext(tmpDir), compatInterp);
            assert.strictEqual(await compatEnv.areEnvironmentPackagesSupported(), true);
            assert.strictEqual(await compatEnv.shouldUseBundledPackages(), false);
            assert.strictEqual(await compatEnv.shouldUseBundledPackages(), false);
            assert.strictEqual(await compatEnv.onDidChangeInterpreter(() => {}), undefined);

            const incompatScript = path.join(tmpDir, 'incompat.sh');
            fs.writeFileSync(
                incompatScript,
                '#!/bin/sh\necho \'{"ls":"0.9.0","fmt":"0.4.1"}\'\n',
                { mode: 0o755 }
            );
            const incompatInterp = {
                extension: createFakePythonExtension(false),
                getPath: async () => incompatScript,
                reset: () => {}
            } as unknown as PythonInterpreter;
            const incompatEnv = new PythonEnvironment(makeContext(tmpDir), incompatInterp);
            assert.strictEqual(await incompatEnv.areEnvironmentPackagesSupported(), false);
            compatEnv.reset();
        } finally {
            fs.rmSync(tmpDir, { recursive: true, force: true });
        }
    });
});
