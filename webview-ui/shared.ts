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
    apply(svg?: SVGSVGElement): void;
    zoomIn(): void;
    zoomOut(): void;
    fit(): void;
    reset(): void;
    getScale(): number;
}

export interface IZoomControllerOptions {
    onChange?: (scale: number) => void;
    wheelZoomRequiresModifier?: () => boolean;
}

const MIN_SCALE = 0.05;
const MAX_SCALE = 4.0;
const PAN_THRESHOLD_PX = 4;
const PAN_IGNORE_SELECTOR = 'button, input, select, textarea, a, .gr-node, .pt-ambig-cycle';

function clampScale(value: number): number {
    return Math.max(MIN_SCALE, Math.min(MAX_SCALE, value));
}

function pickPositive(primary: number, fallback: number): number {
    if (Number.isFinite(primary) && primary > 0) {
        return primary;
    }
    return fallback > 0 ? fallback : 0;
}

function getSvgBaseSize(svg: SVGSVGElement): { width: number; height: number } {
    const cachedW = Number(svg.dataset.baseW);
    const cachedH = Number(svg.dataset.baseH);
    if (cachedW > 0 && cachedH > 0) {
        return { width: cachedW, height: cachedH };
    }
    const vb = svg.viewBox?.baseVal;
    const width = pickPositive(Number.parseFloat(svg.getAttribute('width') || ''), vb?.width || 0);
    const height = pickPositive(Number.parseFloat(svg.getAttribute('height') || ''), vb?.height || 0);
    if (width > 0 && height > 0) {
        svg.dataset.baseW = String(width);
        svg.dataset.baseH = String(height);
    }
    return { width, height };
}

function applyScaleToStage(stage: HTMLElement, scale: number): void {
    for (const svg of Array.from(stage.querySelectorAll<SVGSVGElement>('svg'))) {
        const { width, height } = getSvgBaseSize(svg);
        if (width > 0 && height > 0) {
            svg.style.width = `${Math.max(1, Math.round(width * scale))}px`;
            svg.style.height = `${Math.max(1, Math.round(height * scale))}px`;
        }
    }
}

function computeFitScale(stage: HTMLElement): number | undefined {
    const svgs = Array.from(stage.querySelectorAll<SVGSVGElement>('svg'));
    if (svgs.length === 0 || stage.clientWidth <= 0 || stage.clientHeight <= 0) {
        return undefined;
    }
    const availW = Math.max(40, stage.clientWidth - 28);
    const availH = Math.max(40, stage.clientHeight - 28);
    let maxW = 0;
    let maxH = 0;
    for (const svg of svgs) {
        const { width, height } = getSvgBaseSize(svg);
        maxW = Math.max(maxW, width);
        maxH = Math.max(maxH, height);
    }
    if (maxW <= 0 || maxH <= 0) {
        return undefined;
    }
    const ratio = svgs.length === 1 ? Math.min(availW / maxW, availH / maxH) : availW / maxW;
    return clampScale(Math.min(1, ratio));
}

function attachStageDragPan(stage: HTMLElement): void {
    let pointerId: number | null = null;
    let startX = 0;
    let startY = 0;
    let startLeft = 0;
    let startTop = 0;
    let isPanning = false;
    let suppressClick = false;

    const resetDrag = (): void => {
        if (isPanning && pointerId !== null && stage.hasPointerCapture(pointerId)) {
            stage.releasePointerCapture(pointerId);
        }
        pointerId = null;
        isPanning = false;
        stage.classList.remove('is-panning');
    };

    stage.addEventListener(
        'click',
        (event) => {
            if (suppressClick) {
                suppressClick = false;
                event.preventDefault();
                event.stopPropagation();
            }
        },
        true
    );
    stage.addEventListener('pointerdown', (event) => {
        if (event.button !== 0 || (event.target as Element | null)?.closest(PAN_IGNORE_SELECTOR)) {
            return;
        }
        pointerId = event.pointerId;
        startX = event.clientX;
        startY = event.clientY;
        startLeft = stage.scrollLeft;
        startTop = stage.scrollTop;
        isPanning = false;
    });
    stage.addEventListener('pointermove', (event) => {
        if (pointerId === null || event.pointerId !== pointerId) {
            return;
        }
        const dx = event.clientX - startX;
        const dy = event.clientY - startY;
        if (!isPanning) {
            if (Math.hypot(dx, dy) <= PAN_THRESHOLD_PX) {
                return;
            }
            isPanning = true;
            suppressClick = true;
            stage.setPointerCapture(pointerId);
            stage.classList.add('is-panning');
        }
        stage.scrollLeft = startLeft - dx;
        stage.scrollTop = startTop - dy;
    });
    stage.addEventListener('pointerup', resetDrag);
    stage.addEventListener('pointercancel', resetDrag);
}

export function attachZoomController(
    stage: HTMLElement,
    onChangeOrOptions?: ((scale: number) => void) | IZoomControllerOptions
): IZoomController {
    const opts: IZoomControllerOptions =
        typeof onChangeOrOptions === 'function' ? { onChange: onChangeOrOptions } : (onChangeOrOptions ?? {});
    let scale = 1;

    const setScale = (next: number, anchor?: { clientX: number; clientY: number }): void => {
        const prev = scale;
        const clamped = clampScale(next);
        if (clamped === prev) {
            return;
        }
        const rect = stage.getBoundingClientRect();
        const offsetX = anchor ? anchor.clientX - rect.left : stage.clientWidth / 2;
        const offsetY = anchor ? anchor.clientY - rect.top : stage.clientHeight / 2;
        const contentX = (stage.scrollLeft + offsetX) / prev;
        const contentY = (stage.scrollTop + offsetY) / prev;

        scale = clamped;
        applyScaleToStage(stage, scale);
        stage.scrollLeft = Math.max(0, contentX * scale - offsetX);
        stage.scrollTop = Math.max(0, contentY * scale - offsetY);
        opts.onChange?.(scale);
    };

    attachStageDragPan(stage);
    stage.addEventListener(
        'wheel',
        (event) => {
            if (event.shiftKey) {
                return;
            }
            const needsMod = opts.wheelZoomRequiresModifier?.() ?? false;
            if (needsMod && !event.ctrlKey && !event.metaKey) {
                return;
            }
            event.preventDefault();
            const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
            setScale(scale * factor, { clientX: event.clientX, clientY: event.clientY });
        },
        { passive: false }
    );

    return {
        apply() {
            applyScaleToStage(stage, scale);
            opts.onChange?.(scale);
        },
        zoomIn: () => setScale(scale * 1.15),
        zoomOut: () => setScale(scale / 1.15),
        fit() {
            const fitted = computeFitScale(stage);
            if (fitted === undefined) {
                return;
            }
            scale = fitted;
            applyScaleToStage(stage, scale);
            stage.scrollLeft = 0;
            stage.scrollTop = 0;
            opts.onChange?.(scale);
        },
        reset() {
            scale = 1;
            applyScaleToStage(stage, scale);
            stage.scrollLeft = 0;
            stage.scrollTop = 0;
            opts.onChange?.(scale);
        },
        getScale: () => scale
    };
}

export function wireDisclosurePopover(button: HTMLElement | null, panel: HTMLElement | null): () => void {
    const close = (): void => {
        if (!button || !panel) {
            return;
        }
        panel.hidden = true;
        button.setAttribute('aria-expanded', 'false');
    };
    if (!button || !panel) {
        return close;
    }
    button.addEventListener('click', (event) => {
        event.stopPropagation();
        const willOpen = panel.hidden;
        panel.hidden = !willOpen;
        button.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    });
    document.addEventListener('click', (event) => {
        if (!panel.hidden && !panel.contains(event.target as Node) && event.target !== button) {
            close();
        }
    });
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && !panel.hidden) {
            close();
            button.focus();
        }
    });
    return close;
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
