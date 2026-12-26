import { PYTHON_MAJOR, PYTHON_MINOR } from './constants';

export interface IParsedVersion {
    major: number;
    minor: number;
    patch: number;
    /**
     * Precedence stage within identical (major, minor, patch):
     * 0 = PEP 440 / SemVer dev pre-release (.devN, -dev.N)
     * 1 = Alpha / Beta / RC / other pre-release (-alpha.N, -rc.N, aN, bN, rcN)
     * 2 = Final stable release (X.Y.Z)
     */
    stageRank: number;
    preTag: string;
    preNumber: number;
}

function normalizePreTag(rawTag: string): string {
    const lower = rawTag.toLowerCase();
    if (lower === 'alpha') {
        return 'a';
    }
    if (lower === 'beta') {
        return 'b';
    }
    if (lower === 'c' || lower === 'pre' || lower === 'preview') {
        return 'rc';
    }
    return lower;
}

export function parseVersionInfo(version: string): IParsedVersion | undefined {
    const cleaned = version.trim().split('+')[0];
    const match = cleaned.match(/^(\d+)\.(\d+)\.(\d+)(?:[.-]?([A-Za-z]+)[.-]?(\d+)?)?$/);
    if (!match) {
        return undefined;
    }

    const major = parseInt(match[1], 10);
    const minor = parseInt(match[2], 10);
    const patch = parseInt(match[3], 10);
    const rawTag = match[4];
    const rawPreNum = match[5];

    if (!rawTag) {
        return {
            major,
            minor,
            patch,
            stageRank: 2,
            preTag: '',
            preNumber: 0
        };
    }

    const preTag = normalizePreTag(rawTag);
    const preNumber = rawPreNum !== undefined ? parseInt(rawPreNum, 10) : 0;

    if (preTag === 'dev') {
        return {
            major,
            minor,
            patch,
            stageRank: 0,
            preTag,
            preNumber
        };
    }

    return {
        major,
        minor,
        patch,
        stageRank: 1,
        preTag,
        preNumber
    };
}

export function parseSemverTuple(version: string): [number, number, number] | undefined {
    const parsed = parseVersionInfo(version);
    if (!parsed) {
        return undefined;
    }

    return [parsed.major, parsed.minor, parsed.patch];
}

export function compareParsedVersions(a: IParsedVersion, b: IParsedVersion): number {
    if (a.major !== b.major) {
        return a.major - b.major;
    }
    if (a.minor !== b.minor) {
        return a.minor - b.minor;
    }
    if (a.patch !== b.patch) {
        return a.patch - b.patch;
    }
    if (a.stageRank !== b.stageRank) {
        return a.stageRank - b.stageRank;
    }
    if (a.preTag !== b.preTag) {
        return a.preTag < b.preTag ? -1 : 1;
    }
    return a.preNumber - b.preNumber;
}

export function isSemverCompatible(detected: string, required: string): boolean {
    const det = parseVersionInfo(detected);
    const req = parseVersionInfo(required);

    if (!det || !req) {
        return false;
    }

    if (det.major !== req.major) {
        return false;
    }

    return compareParsedVersions(det, req) >= 0;
}

export function isSupportedPythonVersionTuple(major: number, minor: number): boolean {
    return major > PYTHON_MAJOR || (major === PYTHON_MAJOR && minor >= PYTHON_MINOR);
}
