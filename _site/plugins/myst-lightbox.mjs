// Self-contained MyST plugin + AnyWidget that turns document images, figures,
// and inline Mermaid SVG diagrams into an accessible, dependency-free modal
// lightbox with mouse-wheel zoom, drag-to-pan, gallery navigation, and
// automatic Dark/Light mode contrast synchronization.

let pathMod;
let fileURLToPathFn;
if (
  typeof window === 'undefined' &&
  typeof process?.getBuiltinModule === 'function'
) {
  pathMod = process.getBuiltinModule('node:path');
  ({ fileURLToPath: fileURLToPathFn } = process.getBuiltinModule('node:url'));
}

const PLUGIN_PATH = fileURLToPathFn ? fileURLToPathFn(import.meta.url) : '';

const STYLE_ID = 'myst-lightbox-styles';
const DIALOG_ID = 'myst-lightbox-dialog';
const TARGET_CLASS = 'myst-lightbox-target';
const SVG_MIN_DIMENSION = 96;
const IMG_MIN_DIMENSION = 64;
const MIN_SCALE = 0.25;
const MAX_SCALE = 8;
const ZOOM_STEP = 1.25;

const LIGHTBOX_CSS = `
  .${TARGET_CLASS} {
    cursor: zoom-in !important;
    transition: box-shadow 0.18s ease, transform 0.18s ease;
    border-radius: 6px;
  }

  .${TARGET_CLASS}:hover {
    box-shadow: 0 0 0 2px rgba(99, 102, 241, 0.45);
  }

  .${TARGET_CLASS}:focus-visible {
    outline: 2px solid #6366f1;
    outline-offset: 3px;
  }

  dialog.myst-lightbox-dialog {
    padding: 0;
    border: 1px solid rgba(148, 163, 184, 0.25);
    border-radius: 12px;
    width: min(96vw, 1680px);
    height: min(92vh, 1040px);
    max-width: 96vw;
    max-height: 92vh;
    margin: auto;
    background: #ffffff;
    color: #0f172a;
    box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.55);
    overflow: hidden;
  }

  dialog.myst-lightbox-dialog[data-surface="dark"] {
    background: #1c1917;
    color: #f8fafc;
    border-color: rgba(255, 255, 255, 0.14);
  }

  dialog.myst-lightbox-dialog[open] {
    display: flex;
    flex-direction: column;
  }

  dialog.myst-lightbox-dialog:modal {
    overscroll-behavior: contain;
  }

  dialog.myst-lightbox-dialog::backdrop {
    overflow: hidden;
    overscroll-behavior: contain;
    background-color: rgba(9, 11, 17, 0.82);
    backdrop-filter: blur(4px);
  }

  .myst-lightbox-toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    padding: 0.6rem 0.9rem;
    border-bottom: 1px solid rgba(148, 163, 184, 0.22);
    background: rgba(148, 163, 184, 0.08);
    flex-shrink: 0;
    user-select: none;
  }

  .myst-lightbox-heading-group {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    min-width: 0;
    flex: 1;
  }

  .myst-lightbox-title {
    margin: 0;
    font-size: 0.9rem;
    font-weight: 600;
    line-height: 1.3;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .myst-lightbox-counter {
    font-size: 0.78rem;
    opacity: 0.72;
    font-variant-numeric: tabular-nums;
    flex-shrink: 0;
  }

  .myst-lightbox-controls {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    flex-shrink: 0;
  }

  .myst-lightbox-controls form {
    margin: 0;
    display: inline-flex;
  }

  .myst-lightbox-btn {
    appearance: none;
    border: 1px solid rgba(148, 163, 184, 0.32);
    background: rgba(148, 163, 184, 0.12);
    color: inherit;
    border-radius: 6px;
    height: 2rem;
    min-width: 2rem;
    padding: 0 0.5rem;
    font-size: 0.8rem;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition: background 0.15s ease, border-color 0.15s ease;
  }

  .myst-lightbox-btn:hover:not(:disabled) {
    background: rgba(99, 102, 241, 0.18);
    border-color: rgba(99, 102, 241, 0.55);
  }

  .myst-lightbox-btn:disabled {
    opacity: 0.38;
    cursor: not-allowed;
  }

  .myst-lightbox-btn:focus-visible {
    outline: 2px solid #6366f1;
    outline-offset: 2px;
  }

  .myst-lightbox-stage {
    position: relative;
    flex: 1;
    overflow: hidden;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: grab;
    touch-action: none;
    user-select: none;
  }

  .myst-lightbox-stage[data-dragging="true"] {
    cursor: grabbing;
  }

  .myst-lightbox-canvas {
    display: flex;
    align-items: center;
    justify-content: center;
    transform-origin: center center;
    will-change: transform;
  }

  .myst-lightbox-canvas img {
    max-width: none !important;
    max-height: none !important;
    display: block;
    pointer-events: none;
    user-select: none;
  }

  .myst-lightbox-canvas svg {
    max-width: none !important;
    max-height: none !important;
    display: block;
    overflow: visible;
  }

  .myst-lightbox-canvas svg foreignObject {
    overflow: visible;
  }

  .myst-lightbox-footer {
    padding: 0.45rem 0.9rem;
    font-size: 0.78rem;
    opacity: 0.75;
    border-top: 1px solid rgba(148, 163, 184, 0.18);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    flex-shrink: 0;
  }

  .myst-lightbox-caption {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .myst-lightbox-hint {
    flex-shrink: 0;
    font-size: 0.74rem;
    opacity: 0.8;
  }

  @media (max-width: 640px) {
    .myst-lightbox-hint {
      display: none;
    }
  }
`;

function isPageDark() {
  const root = document.documentElement;
  return (
    root.classList.contains('dark') ||
    root.dataset.theme === 'dark' ||
    document.body?.classList.contains('dark')
  );
}

function createButton(label, ariaLabel, onClick) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'myst-lightbox-btn';
  btn.textContent = label;
  btn.setAttribute('aria-label', ariaLabel);
  btn.title = ariaLabel;
  if (onClick) {btn.addEventListener('click', onClick);}
  return btn;
}

function extractMeta(node) {
  const figure = node.closest('figure');
  const captionText =
    figure?.querySelector('figcaption')?.textContent?.trim() || '';
  const altText =
    node.getAttribute('alt')?.trim() ||
    node.getAttribute('aria-label')?.trim() ||
    '';
  const isMermaid =
    node.tagName.toLowerCase() === 'svg' &&
    (node.id?.startsWith('mermaid') ||
      Boolean(node.closest('.mermaid')) ||
      node.classList.contains('flowchart'));
  const fallbackTitle = isMermaid
    ? 'Diagrama de arquitectura'
    : 'Vista ampliada';
  return {
    title: altText || captionText || fallbackTitle,
    caption: captionText && captionText !== altText ? captionText : '',
  };
}

function measureSvg(svg) {
  const vb = svg.viewBox?.baseVal;
  if (vb && vb.width > 0 && vb.height > 0) {
    return { width: vb.width, height: vb.height };
  }
  const rect = svg.getBoundingClientRect();
  return {
    width: Math.max(rect.width, SVG_MIN_DIMENSION),
    height: Math.max(rect.height, SVG_MIN_DIMENSION),
  };
}

function cloneScopedSvg(svg, width, height) {
  const clone = svg.cloneNode(true);
  const computed = window.getComputedStyle(svg);
  if (computed?.fontFamily) {
    clone.style.fontFamily = computed.fontFamily;
  }

  const origId = svg.getAttribute('id');
  if (origId) {
    const nextId = `${origId}-lb`;
    clone.setAttribute('id', nextId);
    clone.querySelectorAll('style').forEach((styleNode) => {
      if (styleNode.textContent) {
        styleNode.textContent = styleNode.textContent.replaceAll(
          origId,
          nextId,
        );
      }
    });
    clone.querySelectorAll('[id]').forEach((elWithId) => {
      const idVal = elWithId.getAttribute('id');
      if (idVal && idVal.includes(origId)) {
        elWithId.setAttribute('id', idVal.replaceAll(origId, nextId));
      }
    });
    const urlAttrs = [
      'marker-end',
      'marker-start',
      'marker-mid',
      'fill',
      'stroke',
      'clip-path',
      'mask',
      'filter',
    ];
    clone.querySelectorAll('*').forEach((child) => {
      for (const attr of urlAttrs) {
        const val = child.getAttribute(attr);
        if (val && val.includes(origId)) {
          child.setAttribute(attr, val.replaceAll(origId, nextId));
        }
      }
    });
  }

  clone.classList.remove(TARGET_CLASS);
  clone.removeAttribute('tabindex');
  clone.style.maxWidth = 'none';
  clone.style.width = `${width}px`;
  clone.style.height = `${height}px`;
  return clone;
}

function createLightboxDom(actions) {
  const dialog = document.createElement('dialog');
  dialog.id = DIALOG_ID;
  dialog.className = 'myst-lightbox-dialog';
  dialog.setAttribute('closedby', 'any');
  dialog.setAttribute('aria-labelledby', 'myst-lightbox-title');

  const toolbar = document.createElement('div');
  toolbar.className = 'myst-lightbox-toolbar';

  const headingGroup = document.createElement('div');
  headingGroup.className = 'myst-lightbox-heading-group';

  const titleEl = document.createElement('h1');
  titleEl.id = 'myst-lightbox-title';
  titleEl.className = 'myst-lightbox-title';
  titleEl.textContent = 'Vista ampliada';

  const counterEl = document.createElement('span');
  counterEl.className = 'myst-lightbox-counter';

  headingGroup.append(titleEl, counterEl);

  const controls = document.createElement('div');
  controls.className = 'myst-lightbox-controls';

  const prevBtn = createButton('←', 'Elemento anterior', () =>
    actions.navigate(-1),
  );
  const nextBtn = createButton('→', 'Elemento siguiente', () =>
    actions.navigate(1),
  );
  const zoomOutBtn = createButton('−', 'Reducir zoom', () =>
    actions.zoomBy(1 / ZOOM_STEP),
  );
  const zoomBadgeBtn = createButton('100%', 'Restablecer ajuste a ventana', () =>
    actions.fitToStage(),
  );
  const zoomInBtn = createButton('+', 'Aumentar zoom', () =>
    actions.zoomBy(ZOOM_STEP),
  );
  const actualSizeBtn = createButton('1:1', 'Escala real 100%', () =>
    actions.setScale(1, 0, 0),
  );
  const surfaceBtn = createButton(
    '◐',
    'Alternar contraste de fondo (claro/oscuro)',
    () => {
      dialog.dataset.surface =
        dialog.dataset.surface === 'dark' ? 'light' : 'dark';
    },
  );

  const closeForm = document.createElement('form');
  closeForm.method = 'dialog';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'submit';
  closeBtn.className = 'myst-lightbox-btn';
  closeBtn.autofocus = true;
  closeBtn.textContent = '✕';
  closeBtn.setAttribute('aria-label', 'Cerrar vista ampliada');
  closeBtn.title = 'Cerrar (Esc)';
  closeForm.appendChild(closeBtn);

  controls.append(
    prevBtn,
    nextBtn,
    zoomOutBtn,
    zoomBadgeBtn,
    zoomInBtn,
    actualSizeBtn,
    surfaceBtn,
    closeForm,
  );
  toolbar.append(headingGroup, controls);

  const stage = document.createElement('div');
  stage.className = 'myst-lightbox-stage';
  const canvas = document.createElement('div');
  canvas.className = 'myst-lightbox-canvas';
  stage.appendChild(canvas);

  const footer = document.createElement('div');
  footer.className = 'myst-lightbox-footer';
  const captionEl = document.createElement('div');
  captionEl.className = 'myst-lightbox-caption';
  const hintEl = document.createElement('div');
  hintEl.className = 'myst-lightbox-hint';
  hintEl.textContent =
    'Rueda: zoom · Arrastrar: desplazar · Doble clic: ampliar · Esc: cerrar';
  footer.append(captionEl, hintEl);

  dialog.append(toolbar, stage, footer);
  document.body.appendChild(dialog);

  return {
    dialog,
    titleEl,
    counterEl,
    prevBtn,
    nextBtn,
    zoomBadgeBtn,
    stage,
    canvas,
    captionEl,
  };
}

function bindStageInteractions(stage, state, actions) {
  stage.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.14 : 1 / 1.14;
      actions.zoomBy(factor, e.clientX, e.clientY);
    },
    { passive: false },
  );

  stage.addEventListener('dblclick', (e) => {
    e.preventDefault();
    if (Math.abs(state.scale - state.fitScale) < 0.08) {
      actions.zoomBy(2, e.clientX, e.clientY);
    } else {
      actions.fitToStage();
    }
  });

  stage.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) {return;}
    state.dragging = true;
    state.dragStartX = e.clientX;
    state.dragStartY = e.clientY;
    state.dragOriginTx = state.tx;
    state.dragOriginTy = state.ty;
    stage.dataset.dragging = 'true';
    stage.setPointerCapture(e.pointerId);
  });

  stage.addEventListener('pointermove', (e) => {
    if (!state.dragging) {return;}
    state.tx = state.dragOriginTx + (e.clientX - state.dragStartX);
    state.ty = state.dragOriginTy + (e.clientY - state.dragStartY);
    actions.applyTransform();
  });

  const endDrag = (e) => {
    if (!state.dragging) {return;}
    state.dragging = false;
    delete stage.dataset.dragging;
    if (e && stage.hasPointerCapture?.(e.pointerId)) {
      stage.releasePointerCapture(e.pointerId);
    }
  };
  stage.addEventListener('pointerup', endDrag);
  stage.addEventListener('pointercancel', endDrag);
}

function bindDialogHandlers(dialog, canvas, state, actions) {
  dialog.addEventListener('keydown', (e) => {
    if (e.key === '+' || e.key === '=') {
      e.preventDefault();
      actions.zoomBy(ZOOM_STEP);
    } else if (e.key === '-' || e.key === '_') {
      e.preventDefault();
      actions.zoomBy(1 / ZOOM_STEP);
    } else if (e.key === '0') {
      e.preventDefault();
      actions.fitToStage();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      actions.navigate(-1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      actions.navigate(1);
    }
  });

  dialog.addEventListener('close', () => {
    dialog.returnValue = '';
    canvas.replaceChildren();
  });

  // Fallback for browsers without native HTMLDialogElement.prototype.closedBy support (e.g. Safari)
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    const isOutside = (event) => {
      const rect = dialog.getBoundingClientRect();
      return (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      );
    };
    dialog.addEventListener('pointerdown', (event) => {
      state.pressedOutside = event.target === dialog && isOutside(event);
    });
    dialog.addEventListener('pointerup', (event) => {
      if (state.pressedOutside && event.target === dialog && isOutside(event)) {
        dialog.close();
      }
      state.pressedOutside = false;
    });
  }
}

function createLightboxImage(node, title, state, fitToStage) {
  const img = document.createElement('img');
  img.src = node.currentSrc || node.src;
  img.alt = title;
  const w = node.naturalWidth || node.width || 800;
  const h = node.naturalHeight || node.height || 600;
  state.intrinsicWidth = Math.max(w, IMG_MIN_DIMENSION);
  state.intrinsicHeight = Math.max(h, IMG_MIN_DIMENSION);
  img.style.width = `${state.intrinsicWidth}px`;
  img.style.height = `${state.intrinsicHeight}px`;
  img.addEventListener(
    'load',
    () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        state.intrinsicWidth = img.naturalWidth;
        state.intrinsicHeight = img.naturalHeight;
        img.style.width = `${img.naturalWidth}px`;
        img.style.height = `${img.naturalHeight}px`;
        fitToStage();
      }
    },
    { once: true },
  );
  return img;
}

function ensureLightboxController() {
  if (window.__mystLightboxController) {
    return window.__mystLightboxController;
  }

  if (!document.getElementById(STYLE_ID)) {
    const styleEl = document.createElement('style');
    styleEl.id = STYLE_ID;
    styleEl.textContent = LIGHTBOX_CSS;
    document.head.appendChild(styleEl);
  }

  const state = {
    items: [],
    index: 0,
    scale: 1,
    fitScale: 1,
    tx: 0,
    ty: 0,
    intrinsicWidth: 800,
    intrinsicHeight: 600,
    dragging: false,
    dragStartX: 0,
    dragStartY: 0,
    dragOriginTx: 0,
    dragOriginTy: 0,
    pressedOutside: false,
  };

  const actions = {};
  const dom = createLightboxDom(actions);

  actions.applyTransform = () => {
    dom.canvas.style.transform = `translate3d(${state.tx}px, ${state.ty}px, 0) scale(${state.scale})`;
    dom.zoomBadgeBtn.textContent = `${Math.round(state.scale * 100)}%`;
  };

  actions.setScale = (nextScale, tx = state.tx, ty = state.ty) => {
    state.scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, nextScale));
    state.tx = tx;
    state.ty = ty;
    actions.applyTransform();
  };

  actions.fitToStage = () => {
    const rect = dom.stage.getBoundingClientRect();
    const availW = Math.max(rect.width - 40, 240);
    const availH = Math.max(rect.height - 40, 180);
    const computed = Math.min(
      availW / state.intrinsicWidth,
      availH / state.intrinsicHeight,
      2.2,
    );
    state.fitScale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, computed));
    actions.setScale(state.fitScale, 0, 0);
  };

  actions.zoomBy = (factor, clientX, clientY) => {
    const prevScale = state.scale;
    const nextScale = Math.min(
      MAX_SCALE,
      Math.max(MIN_SCALE, prevScale * factor),
    );
    if (nextScale === prevScale) {return;}

    if (typeof clientX === 'number' && typeof clientY === 'number') {
      const rect = dom.stage.getBoundingClientRect();
      const cx = clientX - (rect.left + rect.width / 2);
      const cy = clientY - (rect.top + rect.height / 2);
      const ratio = nextScale / prevScale;
      state.tx = cx - (cx - state.tx) * ratio;
      state.ty = cy - (cy - state.ty) * ratio;
    }
    state.scale = nextScale;
    actions.applyTransform();
  };

  const renderCurrentItem = () => {
    const node = state.items[state.index];
    if (!node) {return;}
    const { title, caption } = extractMeta(node);
    const total = state.items.length;
    dom.titleEl.textContent = title;
    dom.captionEl.textContent = caption;
    dom.counterEl.textContent = total > 1 ? `(${state.index + 1} / ${total})` : '';
    dom.prevBtn.disabled = total <= 1;
    dom.nextBtn.disabled = total <= 1;

    dom.canvas.replaceChildren();
    if (node.tagName.toLowerCase() === 'svg') {
      const { width, height } = measureSvg(node);
      state.intrinsicWidth = width;
      state.intrinsicHeight = height;
      dom.canvas.appendChild(cloneScopedSvg(node, width, height));
    } else {
      dom.canvas.appendChild(
        createLightboxImage(node, title, state, actions.fitToStage),
      );
    }
    actions.fitToStage();
  };

  actions.navigate = (delta) => {
    const total = state.items.length;
    if (total <= 1) {return;}
    state.index = (state.index + delta + total) % total;
    renderCurrentItem();
  };

  bindStageInteractions(dom.stage, state, actions);
  bindDialogHandlers(dom.dialog, dom.canvas, state, actions);

  const controller = {
    open(targetNode, allItems) {
      state.items = allItems.length > 0 ? allItems : [targetNode];
      const idx = state.items.indexOf(targetNode);
      state.index = idx >= 0 ? idx : 0;
      dom.dialog.dataset.surface = isPageDark() ? 'dark' : 'light';
      if (!dom.dialog.open) {
        dom.dialog.showModal();
      }
      requestAnimationFrame(renderCurrentItem);
    },
  };

  window.__mystLightboxController = controller;
  return controller;
}

const EXCLUDED_CONTAINERS =
  'a[href], button, dialog, nav, header, footer, aside, .myst-outline, .myst-primary-sidebar, .myst-footer-links, .sb-image-header-wrapper, .no-lightbox, [data-no-lightbox]';

function isEligibleImage(img) {
  if (img.closest(EXCLUDED_CONTAINERS)) {return false;}
  const rect = img.getBoundingClientRect();
  const w = img.naturalWidth || rect.width;
  const h = img.naturalHeight || rect.height;
  if (w > 0 && h > 0 && w < IMG_MIN_DIMENSION && h < IMG_MIN_DIMENSION) {
    return false;
  }
  return true;
}

function isEligibleSvg(svg) {
  if (svg.closest(EXCLUDED_CONTAINERS)) {return false;}
  const rect = svg.getBoundingClientRect();
  if (rect.width < SVG_MIN_DIMENSION && rect.height < SVG_MIN_DIMENSION) {
    return false;
  }
  return true;
}

async function render({ el }) {
  el.style.display = 'none';
  const controller = ensureLightboxController();
  const scope =
    el.closest('.article.content, article.article, article') ||
    document.querySelector('.article.content, article.article, article') ||
    document.body;

  const collectTargets = () => {
    const items = [];
    scope.querySelectorAll('img, svg').forEach((node) => {
      const tag = node.tagName.toLowerCase();
      const eligible =
        tag === 'img' ? isEligibleImage(node) : isEligibleSvg(node);
      if (!eligible) {return;}
      if (!node.classList.contains(TARGET_CLASS)) {
        node.classList.add(TARGET_CLASS);
        node.setAttribute('tabindex', '0');
        if (!node.getAttribute('title')) {
          node.setAttribute('title', 'Clic para ampliar');
        }
      }
      items.push(node);
    });
    return items;
  };

  collectTargets();

  const onClick = (event) => {
    const candidate = event.target.closest?.(`.${TARGET_CLASS}`);
    if (!candidate || !scope.contains(candidate)) {return;}
    // Do not hijack clicks on interactive links inside a diagram if any exist
    if (event.target.closest?.('a[href]')) {return;}
    event.preventDefault();
    const items = collectTargets();
    controller.open(candidate, items);
  };

  const onKeyDown = (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') {return;}
    const active = event.target;
    if (!active?.classList?.contains(TARGET_CLASS)) {return;}
    if (!scope.contains(active)) {return;}
    event.preventDefault();
    const items = collectTargets();
    controller.open(active, items);
  };

  scope.addEventListener('click', onClick);
  scope.addEventListener('keydown', onKeyDown);

  const observer = new MutationObserver(() => {
    collectTargets();
  });
  observer.observe(scope, { childList: true, subtree: true });

  return () => {
    observer.disconnect();
    scope.removeEventListener('click', onClick);
    scope.removeEventListener('keydown', onKeyDown);
  };
}

const injectLightboxWidgetTransform = {
  name: 'myst-lightbox-inject-widget',
  doc: 'Injects a zero-dependency AnyWidget lightbox for images, figures, and Mermaid diagrams.',
  stage: 'document',
  plugin: (_, utils) => (tree, file) => {
    const hasVisuals =
      utils.selectAll('image', tree).length > 0 ||
      utils.selectAll('container[kind="figure"]', tree).length > 0 ||
      utils.selectAll('mermaid', tree).length > 0 ||
      utils
        .selectAll('html', tree)
        .some((node) => /<(img|svg)\b/i.test(node.value || ''));
    if (!hasVisuals) {return;}

    const relEsm = pathMod
      .relative(pathMod.dirname(file.path), PLUGIN_PATH)
      .split(pathMod.sep)
      .join('/');

    tree.children.push({
      type: 'block',
      children: [
        {
          type: 'anywidget',
          esm: relEsm,
          model: {},
          id: `myst-lightbox-${crypto.randomUUID()}`,
        },
      ],
    });
  },
};

export default {
  name: 'MyST Lightbox (Images & Mermaid Diagrams)',
  transforms: [injectLightboxWidgetTransform],
  render,
};
