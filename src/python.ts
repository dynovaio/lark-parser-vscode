import * as fs from 'fs';
import * as path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { Disposable, ExtensionContext, Uri, workspace, extensions } from 'vscode';
import { PythonExtension as VsCodePythonExtension } from '@vscode/python-extension';

import { extensionLogger } from './logger';
import {
    PYTHON_VERSION,
    PYTHON_MAJOR,
    PYTHON_MINOR,
    PYTHON_EXTENSION_ID,
    PYTHON_EXTENSION_TIMEOUT,
    PYTHON_COMMAND_TIMEOUT,
    PYTHON_CANDIDATES
} from './constants';
import { getLanguageServerInfo } from './settings';

const execFileAsync = promisify(execFile);

const METADATA_CHECK_SNIPPET = [
    'import importlib.metadata as m, json',
    'def ver(pkg):',
    '    try:',
    '        return m.version(pkg)',
    '    except m.PackageNotFoundError:',
    '        return None',
    'print(json.dumps({',
    '    "ls": ver("lark-parser-language-server"),',
    '    "fmt": ver("lark-parser-formatter")',
    '}))'
].join('\n');

export interface IInterpreterDetails {
    path: string;
    resource?: Uri;
}

export function parseSemverTuple(version: string): [number, number, number] | undefined {
    const match = version.trim().match(/^(\d+)\.(\d+)\.(\d+)/);
    if (!match) {
        return undefined;
    }

    return [parseInt(match[1], 10), parseInt(match[2], 10), parseInt(match[3], 10)];
}

export function isSemverCompatible(detected: string, required: string): boolean {
    const det = parseSemverTuple(detected);
    const req = parseSemverTuple(required);

    if (!det || !req) {
        return false;
    }

    const [dMaj, dMin, dPat] = det;
    const [rMaj, rMin, rPat] = req;

    if (dMaj !== rMaj) {
        return false;
    }

    return dMin > rMin || (dMin === rMin && dPat >= rPat);
}

export function isSupportedPythonVersionTuple(major: number, minor: number): boolean {
    return major > PYTHON_MAJOR || (major === PYTHON_MAJOR && minor >= PYTHON_MINOR);
}

async function runPythonCommand(pythonPath: string, args: string[]): Promise<string> {
    const { stdout } = await execFileAsync(pythonPath, args, {
        encoding: 'utf8',
        timeout: PYTHON_COMMAND_TIMEOUT,
        windowsHide: true
    });
    return stdout.trim();
}

export class PythonExtension {
    private _api: VsCodePythonExtension | undefined;

    isInstalled(): boolean {
        return extensions.getExtension(PYTHON_EXTENSION_ID) !== undefined;
    }

    async getApi(): Promise<VsCodePythonExtension | undefined> {
        if (this._api) {
            return this._api;
        }

        if (!this.isInstalled()) {
            extensionLogger.log('Python extension is not installed.');
            return undefined;
        }

        let timer: NodeJS.Timeout | undefined;
        try {
            const timeoutPromise = new Promise<never>((_, reject) => {
                timer = setTimeout(
                    () => reject(new Error('Timeout getting Python extension API')),
                    PYTHON_EXTENSION_TIMEOUT
                );
            });

            this._api = await Promise.race([VsCodePythonExtension.api(), timeoutPromise]);
            return this._api;
        } catch (error) {
            extensionLogger.error(`Failed to get Python extension API: ${error}`);
            return undefined;
        } finally {
            if (timer) {
                clearTimeout(timer);
            }
        }
    }
}

export class PythonInterpreter {
    private _path: string | undefined = undefined;

    constructor(public extension: PythonExtension) {}

    reset(): void {
        this._path = undefined;
    }

    async isSupportedVersion(pythonPath: string | undefined): Promise<boolean> {
        if (!pythonPath) {
            extensionLogger.error('Python interpreter path is undefined.');
            return false;
        }

        try {
            const result = await runPythonCommand(pythonPath, [
                '-c',
                'import sys; print(f"{sys.version_info.major}.{sys.version_info.minor}")'
            ]);

            const versionParts = result.split('.');
            if (versionParts.length < 2) {
                extensionLogger.error(`Unexpected Python version format: ${result}`);
                return false;
            }

            const major = parseInt(versionParts[0], 10);
            const minor = parseInt(versionParts[1], 10);

            if (
                !Number.isNaN(major) &&
                !Number.isNaN(minor) &&
                isSupportedPythonVersionTuple(major, minor)
            ) {
                return true;
            }

            extensionLogger.error(`Python version ${major}.${minor} is not supported.`);
            extensionLogger.error(`Selected python path: ${pythonPath}`);
            extensionLogger.error(`Supported versions are ${PYTHON_VERSION} and above.`);
            return false;
        } catch (error) {
            extensionLogger.error(
                `Failed to inspect Python interpreter at "${pythonPath}": ${error}`
            );
            return false;
        }
    }

    private getPathFromSettings(): string | undefined {
        const config = workspace.getConfiguration('lark');
        const customPythonPath = config.get<string>('server.pythonPath')?.trim();
        return customPythonPath ? customPythonPath : undefined;
    }

    private async getPathFromEnvironment(): Promise<string | undefined> {
        extensionLogger.log('Checking Python extension for active interpreter...');

        if (!this.extension.isInstalled()) {
            extensionLogger.log('Python extension is not installed, skipping...');
            return undefined;
        }

        const api = await this.extension.getApi();
        if (!api) {
            extensionLogger.warn('Python extension API is not available.');
            return undefined;
        }

        try {
            const activeEnvPath = api.environments.getActiveEnvironmentPath();
            const environment = await api.environments.resolveEnvironment(activeEnvPath);

            const fsPath = environment?.executable.uri?.fsPath;
            if (!fsPath) {
                extensionLogger.warn('No active Python environment executable found.');
                return undefined;
            }

            extensionLogger.log(`Detected Python interpreter from Python extension: ${fsPath}`);
            return fsPath;
        } catch (error) {
            extensionLogger.error(`Error getting Python interpreter from extension: ${error}`);
            return undefined;
        }
    }

    private async getPathFromSystem(): Promise<string | undefined> {
        extensionLogger.log('Checking system PATH for Python executable...');

        for (const candidate of PYTHON_CANDIDATES) {
            try {
                const executablePath = await runPythonCommand(candidate, [
                    '-c',
                    'import sys; print(sys.executable)'
                ]);
                if (executablePath) {
                    return executablePath;
                }
            } catch {
                extensionLogger.debug(
                    `Python candidate "${candidate}" is not available in system PATH.`
                );
            }
        }

        extensionLogger.warn('No Python interpreter candidate found in system PATH.');
        return undefined;
    }

    async getPath(): Promise<string> {
        if (this._path) {
            return this._path;
        }

        extensionLogger.log('Resolving Python interpreter path...');

        const settingsPath = this.getPathFromSettings();
        if (settingsPath) {
            if (await this.isSupportedVersion(settingsPath)) {
                extensionLogger.log(
                    `Using Python interpreter from Lark extension settings: ${settingsPath}`
                );
                this._path = settingsPath;
                return this._path;
            }
            extensionLogger.warn(
                `Configured lark.server.pythonPath "${settingsPath}" is invalid or below Python ${PYTHON_VERSION}. Falling back to auto-detection.`
            );
        }

        const envPath = await this.getPathFromEnvironment();
        if (envPath && (await this.isSupportedVersion(envPath))) {
            extensionLogger.log(`Using Python interpreter from Python extension API: ${envPath}`);
            this._path = envPath;
            return this._path;
        }

        const systemPath = await this.getPathFromSystem();
        if (systemPath && (await this.isSupportedVersion(systemPath))) {
            extensionLogger.log(`Using Python interpreter from system PATH: ${systemPath}`);
            this._path = systemPath;
            return this._path;
        }

        const message = `No suitable Python interpreter found. Please install Python ${PYTHON_VERSION} or above.`;
        extensionLogger.error(message);
        throw new Error(message);
    }
}

export class PythonEnvironment {
    private _useBundledPackages: boolean | undefined = undefined;

    constructor(
        private context: ExtensionContext,
        private interpreter: PythonInterpreter
    ) {}

    reset(): void {
        this.interpreter.reset();
        this._useBundledPackages = undefined;
    }

    async getInterpreterPath(): Promise<string> {
        return this.interpreter.getPath();
    }

    async getExtensionAPI(): Promise<VsCodePythonExtension | undefined> {
        return await this.interpreter.extension.getApi();
    }

    async onDidChangeInterpreter(listener: () => void): Promise<Disposable | undefined> {
        if (!this.interpreter.extension.isInstalled()) {
            return undefined;
        }

        const api = await this.getExtensionAPI();
        if (!api) {
            return undefined;
        }

        return api.environments.onDidChangeActiveEnvironmentPath(() => {
            listener();
        });
    }

    hasBundledPackagesOnDisk(): boolean {
        const libsDir = path.join(this.context.extensionPath, 'bundled', 'libs');
        return (
            fs.existsSync(path.join(libsDir, 'lark_parser_language_server')) &&
            fs.existsSync(path.join(libsDir, 'lark_parser_formatter'))
        );
    }

    async areEnvironmentPackagesSupported(): Promise<boolean> {
        const info = getLanguageServerInfo();
        const requiredLsVersion = info.package.version;
        const requiredFmtVersion = info.formatterPackage.version;

        try {
            const pythonPath = await this.getInterpreterPath();
            const rawJson = await runPythonCommand(pythonPath, ['-c', METADATA_CHECK_SNIPPET]);
            const parsed = JSON.parse(rawJson) as {
                ls: string | null;
                fmt: string | null;
            };

            if (!parsed.ls || !parsed.fmt) {
                extensionLogger.log(
                    `Environment packages incomplete (lark-parser-language-server=${parsed.ls ?? 'missing'}, lark-parser-formatter=${parsed.fmt ?? 'missing'}).`
                );
                return false;
            }

            const lsOk = isSemverCompatible(parsed.ls, requiredLsVersion);
            const fmtOk = isSemverCompatible(parsed.fmt, requiredFmtVersion);

            if (lsOk && fmtOk) {
                extensionLogger.log(
                    `Detected compatible environment packages: lark-parser-language-server=${parsed.ls} (>=${requiredLsVersion}), lark-parser-formatter=${parsed.fmt} (>=${requiredFmtVersion}).`
                );
                return true;
            }

            extensionLogger.log(
                `Environment package versions not compatible: lark-parser-language-server=${parsed.ls} (requires >=${requiredLsVersion}), lark-parser-formatter=${parsed.fmt} (requires >=${requiredFmtVersion}).`
            );
            return false;
        } catch (error) {
            extensionLogger.warn(`Failed to query environment Python packages: ${error}`);
            return false;
        }
    }

    async shouldUseBundledPackages(): Promise<boolean> {
        if (this._useBundledPackages !== undefined) {
            return this._useBundledPackages;
        }

        if (await this.areEnvironmentPackagesSupported()) {
            this._useBundledPackages = false;
            return false;
        }

        if (!this.hasBundledPackagesOnDisk()) {
            throw new Error(
                'Bundled Lark Python libraries were not found in the extension installation.'
            );
        }

        extensionLogger.log('Using pre-bundled Lark Python libraries shipped with the extension.');
        this._useBundledPackages = true;
        return true;
    }

    async isLarkLanguageServerInstalled(): Promise<boolean> {
        return !(await this.shouldUseBundledPackages());
    }

    async isLarkLanguageServerVersionSupported(): Promise<boolean> {
        return !(await this.shouldUseBundledPackages());
    }

    async installLarkLanguageServer(): Promise<void> {
        // Pre-bundled at build time; retained temporarily until language-server.ts is updated in Commit 2.2.
    }

    async remove(): Promise<void> {
        // Pre-bundled at build time; retained temporarily until commands.ts is updated in Commit 2.4.
    }
}
