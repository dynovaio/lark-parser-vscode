export interface IVsCodeApi {
    postMessage(message: unknown): void;
    getState(): unknown;
    setState(state: unknown): void;
}

declare function acquireVsCodeApi(): IVsCodeApi;

export function getVsCodeApi(): IVsCodeApi {
    return acquireVsCodeApi();
}

export function mountSvg(container: HTMLElement, svgMarkup: string): SVGSVGElement | undefined {
    const parser = new DOMParser();
    const doc = parser.parseFromString(svgMarkup, 'image/svg+xml');
    if (doc.querySelector('parsererror')) {
        const msg = document.createElement('p');
        msg.className = 'empty-state';
        msg.textContent = 'Unable to render SVG markup.';
        container.replaceChildren(msg);
        return undefined;
    }
    const root = doc.documentElement as unknown as SVGSVGElement;
    // Remove embedded <style> tags before mounting inside a CSP-restricted Webview;
    // equivalent styles are provided in the panel's nonced stylesheet.
    for (const styleEl of Array.from(root.querySelectorAll('style'))) {
        styleEl.remove();
    }
    container.replaceChildren(root);
    return root;
}

export function createEl<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className?: string,
    text?: string
): HTMLElementTagNameMap[K] {
    const el = document.createElement(tag);
    if (className) {
        el.className = className;
    }
    if (text !== undefined) {
        el.textContent = text;
    }
    return el;
}

export interface IZoomController {
    apply(svg: SVGSVGElement | undefined): void;
    zoomIn(): void;
    zoomOut(): void;
    reset(): void;
    getScale(): number;
}

export function attachZoomController(stage: HTMLElement): IZoomController {
    let scale = 1;
    let activeSvg: SVGSVGElement | undefined;

    const apply = (svg: SVGSVGElement | undefined): void => {
        activeSvg = svg;
        if (!activeSvg) {
            return;
        }
        const baseW = Number(activeSvg.getAttribute('width') ?? 0);
        const baseH = Number(activeSvg.getAttribute('height') ?? 0);
        if (baseW > 0 && baseH > 0) {
            activeSvg.style.width = `${Math.round(baseW * scale)}px`;
            activeSvg.style.height = `${Math.round(baseH * scale)}px`;
        }
    };

    stage.addEventListener(
        'wheel',
        (event) => {
            if (!event.ctrlKey && !event.metaKey) {
                return;
            }
            event.preventDefault();
            scale = Math.max(0.25, Math.min(3.5, scale + (event.deltaY < 0 ? 0.12 : -0.12)));
            apply(activeSvg);
        },
        { passive: false }
    );

    return {
        apply,
        zoomIn() {
            scale = Math.min(3.5, scale + 0.15);
            apply(activeSvg);
        },
        zoomOut() {
            scale = Math.max(0.25, scale - 0.15);
            apply(activeSvg);
        },
        reset() {
            scale = 1;
            apply(activeSvg);
        },
        getScale() {
            return scale;
        }
    };
}

function bindTabKeyNav(
    tabs: HTMLButtonElement[],
    index: number,
    activate: (tab: HTMLButtonElement, moveFocus: boolean, notify: boolean) => void
): void {
    const tab = tabs[index];
    tab.addEventListener('click', () => activate(tab, false, true));
    tab.addEventListener('keydown', (event) => {
        if (event.key === 'ArrowRight') {
            event.preventDefault();
            activate(tabs[(index + 1) % tabs.length], true, true);
        } else if (event.key === 'ArrowLeft') {
            event.preventDefault();
            activate(tabs[(index - 1 + tabs.length) % tabs.length], true, true);
        } else if (event.key === 'Home') {
            event.preventDefault();
            activate(tabs[0], true, true);
        } else if (event.key === 'End') {
            event.preventDefault();
            activate(tabs[tabs.length - 1], true, true);
        }
    });
}

export function onActivateKey(element: Element, handler: () => void): void {
    element.addEventListener('keydown', (event) => {
        const key = (event as KeyboardEvent).key;
        if (key === 'Enter' || key === ' ') {
            event.preventDefault();
            handler();
        }
    });
}

export function wireAccessibleTabs(
    tablist: HTMLElement,
    onSelect: (tabId: string) => void
): (tabId: string) => void {
    const tabs = Array.from(tablist.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    const panels = tabs
        .map((tab) => document.getElementById(tab.dataset.panel ?? ''))
        .filter((p): p is HTMLElement => Boolean(p));

    const activate = (targetTab: HTMLButtonElement, moveFocus = false, notify = true): void => {
        const activeId = targetTab.id;
        for (const tab of tabs) {
            const selected = tab === targetTab;
            tab.setAttribute('aria-selected', selected ? 'true' : 'false');
            tab.tabIndex = selected ? 0 : -1;
        }
        for (const panel of panels) {
            panel.hidden = panel.getAttribute('aria-labelledby') !== activeId;
        }
        if (moveFocus) {
            targetTab.focus();
        }
        if (notify) {
            onSelect(activeId);
        }
    };

    for (let i = 0; i < tabs.length; i++) {
        bindTabKeyNav(tabs, i, activate);
    }

    return (tabId: string) => {
        const found = tabs.find((t) => t.id === tabId);
        if (found) {
            activate(found, false, false);
        }
    };
}
