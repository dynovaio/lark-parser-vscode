import { PYTHON_MAJOR, PYTHON_MINOR } from './constants';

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
