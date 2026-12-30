import { getActionIconSvg } from './icons';

export type TooltipVariant = 'character' | 'skill' | 'zone' | 'control' | 'stat';

export interface TooltipPayload {
  /** Identificatore univoco stabile del bersaglio (per anti-reset hover e pin a 3s). */
  id: string;
  variant: TooltipVariant;
  accent?: string;
  /** Contenuto HTML già sanificato (escapeHtml). */
  html: string;
}

export type DomTooltipResolver = (el: HTMLElement) => TooltipPayload | null;

const SHOW_DELAY_MS = 160;
const PIN_DURATION_MS = 3000;
const WORLD_DWELL_TOLERANCE_PX = 10;
const VIEWPORT_MARGIN_PX = 12;
const CURSOR_OFFSET_X = 16;
const CURSOR_OFFSET_Y = 18;
const RING_RADIUS = 8;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

/**
 * Gestore unificato dei Tooltip Contestuali (DOM + 3D Raycaster) per BloodOrbit:
 * - ritardo anti-sfarfallio di 160ms
 * - animazione fade/scale-in con auto-clamping ai bordi della viewport
 * - indicatore circolare di progresso che si riempie in 3.0s di stazionamento
 * - stato BLOCCATO (Pinned) con bordo luminoso, icona lucchetto, pulsante × e pointer-events: auto
 * - chiusura su ×, ESC, click esterno, oppure stazionamento di altri 3.0s su un nuovo bersaglio
 */
export class SmartTooltipManager {
  private readonly container: HTMLElement;
  private readonly el: HTMLElement;
  private readonly contentEl: HTMLElement;
  private readonly pinRingEl: SVGCircleElement;
  private readonly pinBadgeEl: HTMLElement;
  private readonly closeBtn: HTMLButtonElement;
  private readonly swapRingHost: HTMLElement;
  private readonly swapRingCircle: SVGCircleElement;
  private readonly domResolvers: DomTooltipResolver[] = [];

  private cursorX = 0;
  private cursorY = 0;
  private pointerOverCanvas = false;

  // Target attivo non-bloccato (può provenire da DOM o da 3D Raycaster)
  private activeSource: 'dom' | 'world' | null = null;
  private activeDomEl: HTMLElement | null = null;
  private activePayload: TooltipPayload | null = null;
  private worldPayload: TooltipPayload | null = null;

  // Stato visibile/pinned
  private visiblePayload: TooltipPayload | null = null;
  private pinnedPayload: TooltipPayload | null = null;
  private pinnedLeft = 0;
  private pinnedTop = 0;

  // Timer e loop animazione progresso 3s
  private showTimerId: number | null = null;
  private dwellRafId: number | null = null;
  private dwellTargetId: string | null = null;
  private dwellStartedAt = 0;
  private dwellAnchorX = 0;
  private dwellAnchorY = 0;
  private dwellIsWorld = false;
  private dwellPayload: TooltipPayload | null = null;
  private disposed = false;

  constructor(container: HTMLElement) {
    this.container = container;

    this.el = document.createElement('aside');
    this.el.className = 'smart-tooltip';
    this.el.setAttribute('role', 'tooltip');
    this.el.setAttribute('aria-hidden', 'true');
    this.el.style.display = 'none';

    this.el.innerHTML = `
      <div class="smart-tooltip__chrome">
        <span class="smart-tooltip__progress" title="Rimani fermo 3s per bloccare">
          <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
            <circle class="tt-ring-track" cx="11" cy="11" r="${RING_RADIUS}" stroke-width="2" fill="none"></circle>
            <circle class="tt-ring-fill" cx="11" cy="11" r="${RING_RADIUS}" stroke-width="2" fill="none"
              stroke-dasharray="${RING_CIRCUMFERENCE.toFixed(2)}"
              stroke-dashoffset="${RING_CIRCUMFERENCE.toFixed(2)}"></circle>
          </svg>
        </span>
        <span class="smart-tooltip__pin-badge" aria-label="Tooltip bloccato">
          ${getActionIconSvg('LOCK', 11)}
          <span>PIN</span>
        </span>
        <button type="button" class="smart-tooltip__close" data-tt-close="true" aria-label="Chiudi tooltip" title="Chiudi (ESC)">
          ${getActionIconSvg('CLOSE', 12)}
        </button>
      </div>
      <div class="smart-tooltip__body"></div>
    `;

    this.contentEl = this.el.querySelector<HTMLElement>('.smart-tooltip__body')!;
    this.pinRingEl = this.el.querySelector<SVGCircleElement>('.tt-ring-fill')!;
    this.pinBadgeEl = this.el.querySelector<HTMLElement>('.smart-tooltip__pin-badge')!;
    this.closeBtn = this.el.querySelector<HTMLButtonElement>('.smart-tooltip__close')!;

    this.swapRingHost = document.createElement('div');
    this.swapRingHost.className = 'smart-tt-swap-ring';
    this.swapRingHost.style.display = 'none';
    this.swapRingHost.innerHTML = `
      <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
        <circle class="tt-ring-track" cx="11" cy="11" r="${RING_RADIUS}" stroke-width="2.2" fill="none"></circle>
        <circle class="tt-ring-fill" cx="11" cy="11" r="${RING_RADIUS}" stroke-width="2.2" fill="none"
          stroke-dasharray="${RING_CIRCUMFERENCE.toFixed(2)}"
          stroke-dashoffset="${RING_CIRCUMFERENCE.toFixed(2)}"></circle>
      </svg>
    `;
    this.swapRingCircle = this.swapRingHost.querySelector<SVGCircleElement>('.tt-ring-fill')!;

    this.container.appendChild(this.el);
    this.container.appendChild(this.swapRingHost);

    this.closeBtn.addEventListener('click', this.handleCloseClick);
    document.addEventListener('pointermove', this.handlePointerMove, { passive: true });
    document.addEventListener('pointerleave', this.handleDocumentLeave);
    document.addEventListener('pointerdown', this.handlePointerDown, true);
    window.addEventListener('keydown', this.handleKeyDown, true);
    window.addEventListener('resize', this.handleResize);
  }

  public registerDomResolver(resolver: DomTooltipResolver): () => void {
    this.domResolvers.push(resolver);
    return () => {
      const idx = this.domResolvers.indexOf(resolver);
      if (idx >= 0) this.domResolvers.splice(idx, 1);
    };
  }

  /**
   * Aggiorna il bersaglio 3D corrente intercettato dal Raycaster.
   */
  public setWorldTarget(payload: TooltipPayload | null): void {
    if (this.disposed) return;
    const prevId = this.worldPayload?.id ?? null;
    const nextId = payload?.id ?? null;
    this.worldPayload = payload;

    // Non interferire se il cursore è sopra un elemento DOM dell'interfaccia
    if (this.activeSource === 'dom') return;

    if (!payload) {
      if (this.activeSource === 'world') {
        this.activeSource = null;
        this.activePayload = null;
        this.cancelShowTimer();
        this.stopDwell();
        if (!this.pinnedPayload) {
          this.hideFloating();
        }
      }
      return;
    }

    if (!this.pointerOverCanvas) return;

    if (prevId !== nextId) {
      this.enterTarget(payload, 'world', null);
    } else if (this.visiblePayload && !this.pinnedPayload && this.visiblePayload.id === payload.id) {
      // Aggiorna contenuto live (es. HP o stato) senza riavviare il timer
      this.activePayload = payload;
      this.dwellPayload = payload;
      this.visiblePayload = payload;
      this.applyPayloadContent(payload);
      this.positionTooltip(this.cursorX, this.cursorY);
    }
  }

  /**
   * Svuota tooltip flottanti e/o bloccati (es. cambio schermata Menu -> Draft -> Match).
   */
  public resetAll(): void {
    this.cancelShowTimer();
    this.stopDwell();
    this.activeSource = null;
    this.activeDomEl = null;
    this.activePayload = null;
    this.worldPayload = null;
    this.pinnedPayload = null;
    this.hideFloating();
  }

  /** Chiude eventuale tooltip bloccato. */
  public unpin(): void {
    if (!this.pinnedPayload) return;
    this.pinnedPayload = null;
    this.stopDwell();
    this.el.classList.remove('is-pinned');
    this.pinBadgeEl.style.display = 'none';
    this.closeBtn.style.display = 'none';
    this.hideFloating();
  }

  public isPinned(): boolean {
    return this.pinnedPayload !== null;
  }

  private resolveDomTarget(target: EventTarget | null): { el: HTMLElement; payload: TooltipPayload } | null {
    if (!(target instanceof Element)) return null;
    const candidate = target.closest<HTMLElement>('[data-tt-kind]');
    if (!candidate) return null;

    for (let i = this.domResolvers.length - 1; i >= 0; i--) {
      const payload = this.domResolvers[i]!(candidate);
      if (payload) {
        return { el: candidate, payload };
      }
    }
    return null;
  }

  private readonly handlePointerMove = (event: PointerEvent): void => {
    if (this.disposed) return;
    this.cursorX = event.clientX;
    this.cursorY = event.clientY;

    const targetEl = event.target as Element | null;
    const isInsideTooltip = Boolean(targetEl?.closest('.smart-tooltip'));
    if (isInsideTooltip && this.pinnedPayload) {
      this.stopDwell();
      return;
    }

    const isCanvas = Boolean(targetEl && targetEl.tagName === 'CANVAS' && this.container.contains(targetEl));
    this.pointerOverCanvas = isCanvas;

    const resolvedDom = this.resolveDomTarget(event.target);
    if (resolvedDom) {
      const sameDomTarget =
        this.activeSource === 'dom' &&
        this.activeDomEl === resolvedDom.el &&
        this.activePayload?.id === resolvedDom.payload.id;

      if (!sameDomTarget) {
        this.enterTarget(resolvedDom.payload, 'dom', resolvedDom.el);
      } else if (this.visiblePayload && !this.pinnedPayload) {
        this.positionTooltip(this.cursorX, this.cursorY);
      }
      return;
    }

    // Nessun elemento DOM tooltippabile sotto il cursore
    if (this.activeSource === 'dom') {
      this.activeSource = null;
      this.activeDomEl = null;
      this.activePayload = null;
      this.cancelShowTimer();
      this.stopDwell();
      if (!this.pinnedPayload) {
        this.hideFloating();
      }
    }

    if (isCanvas && this.worldPayload) {
      if (this.activeSource !== 'world' || this.activePayload?.id !== this.worldPayload.id) {
        this.enterTarget(this.worldPayload, 'world', null);
      } else {
        // Tolleranza ~10px per i bersagli 3D prima di resettare il timer di stazionamento
        const dx = this.cursorX - this.dwellAnchorX;
        const dy = this.cursorY - this.dwellAnchorY;
        if (dx * dx + dy * dy > WORLD_DWELL_TOLERANCE_PX * WORLD_DWELL_TOLERANCE_PX) {
          this.restartDwell(this.worldPayload, true);
        }
        if (this.visiblePayload && !this.pinnedPayload) {
          this.positionTooltip(this.cursorX, this.cursorY);
        }
      }
    } else if (this.activeSource === 'world') {
      this.activeSource = null;
      this.activePayload = null;
      this.cancelShowTimer();
      this.stopDwell();
      if (!this.pinnedPayload) {
        this.hideFloating();
      }
    }
  };

  private readonly handleDocumentLeave = (): void => {
    this.pointerOverCanvas = false;
    this.activeSource = null;
    this.activeDomEl = null;
    this.activePayload = null;
    this.cancelShowTimer();
    this.stopDwell();
    if (!this.pinnedPayload) {
      this.hideFloating();
    }
  };

  private readonly handlePointerDown = (event: PointerEvent): void => {
    if (!this.pinnedPayload) return;
    const target = event.target as Element | null;
    if (target?.closest('.smart-tooltip')) return;
    this.unpin();
  };

  private readonly handleCloseClick = (event: MouseEvent): void => {
    event.stopPropagation();
    this.unpin();
  };

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape' && this.pinnedPayload) {
      event.preventDefault();
      event.stopPropagation();
      this.unpin();
    }
  };

  private readonly handleResize = (): void => {
    if (this.pinnedPayload) {
      this.positionTooltip(this.pinnedLeft - CURSOR_OFFSET_X, this.pinnedTop - CURSOR_OFFSET_Y, true);
    } else if (this.visiblePayload) {
      this.positionTooltip(this.cursorX, this.cursorY);
    }
  };

  private enterTarget(
    payload: TooltipPayload,
    source: 'dom' | 'world',
    domEl: HTMLElement | null,
  ): void {
    this.activeSource = source;
    this.activeDomEl = domEl;
    this.activePayload = payload;
    this.cancelShowTimer();

    // Se un tooltip è già BLOCCATO, NON lo sovrascriviamo al passaggio rapido:
    // tracciamo solo il timer di 3s sul nuovo bersaglio (se diverso da quello bloccato).
    if (this.pinnedPayload) {
      if (this.pinnedPayload.id === payload.id) {
        this.stopDwell();
      } else {
        this.restartDwell(payload, source === 'world');
      }
      return;
    }

    this.restartDwell(payload, source === 'world');

    this.showTimerId = window.setTimeout(() => {
      this.showTimerId = null;
      if (this.disposed || this.pinnedPayload) return;
      if (this.activePayload?.id !== payload.id) return;
      this.showFloating(payload);
    }, SHOW_DELAY_MS);
  }

  private showFloating(payload: TooltipPayload): void {
    this.visiblePayload = payload;
    this.el.classList.remove('is-pinned');
    this.el.setAttribute('aria-hidden', 'false');
    this.pinBadgeEl.style.display = 'none';
    this.closeBtn.style.display = 'none';
    this.applyPayloadContent(payload);
    this.el.style.display = 'block';
    this.positionTooltip(this.cursorX, this.cursorY);

    window.requestAnimationFrame(() => {
      if (!this.disposed && this.visiblePayload?.id === payload.id) {
        this.el.classList.add('is-visible');
      }
    });
  }

  private hideFloating(): void {
    this.visiblePayload = null;
    this.el.classList.remove('is-visible', 'is-pinned');
    this.el.setAttribute('aria-hidden', 'true');
    this.el.style.display = 'none';
    this.setRingProgress(this.pinRingEl, 0);
    this.swapRingHost.style.display = 'none';
  }

  private pinTooltip(payload: TooltipPayload): void {
    this.cancelShowTimer();
    this.stopDwell();
    this.pinnedPayload = payload;
    this.visiblePayload = payload;

    this.applyPayloadContent(payload);
    this.el.style.display = 'block';
    this.el.setAttribute('aria-hidden', 'false');
    this.pinBadgeEl.style.display = 'inline-flex';
    this.closeBtn.style.display = 'inline-flex';
    this.el.classList.add('is-visible', 'is-pinned');
    this.setRingProgress(this.pinRingEl, 1);

    const coords = this.positionTooltip(this.cursorX, this.cursorY);
    this.pinnedLeft = coords.left;
    this.pinnedTop = coords.top;
  }

  private applyPayloadContent(payload: TooltipPayload): void {
    this.el.dataset.ttVariant = payload.variant;
    if (payload.accent) {
      this.el.style.setProperty('--tt-accent', payload.accent);
    } else {
      this.el.style.removeProperty('--tt-accent');
    }
    this.contentEl.innerHTML = payload.html;
  }

  private positionTooltip(
    clientX: number,
    clientY: number,
    keepCurrentOrigin = false,
  ): { left: number; top: number } {
    const rect = this.el.getBoundingClientRect();
    const width = rect.width || 300;
    const height = rect.height || 160;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let left = keepCurrentOrigin ? this.pinnedLeft : clientX + CURSOR_OFFSET_X;
    let top = keepCurrentOrigin ? this.pinnedTop : clientY + CURSOR_OFFSET_Y;

    if (!keepCurrentOrigin) {
      if (left + width > vw - VIEWPORT_MARGIN_PX) {
        left = clientX - width - CURSOR_OFFSET_X;
      }
      if (top + height > vh - VIEWPORT_MARGIN_PX) {
        top = clientY - height - 14;
      }
    }

    left = Math.max(VIEWPORT_MARGIN_PX, Math.min(vw - width - VIEWPORT_MARGIN_PX, left));
    top = Math.max(VIEWPORT_MARGIN_PX, Math.min(vh - height - VIEWPORT_MARGIN_PX, top));

    this.el.style.left = `${Math.round(left)}px`;
    this.el.style.top = `${Math.round(top)}px`;
    return { left, top };
  }

  private restartDwell(payload: TooltipPayload, isWorld: boolean): void {
    this.stopDwell();
    this.dwellTargetId = payload.id;
    this.dwellPayload = payload;
    this.dwellIsWorld = isWorld;
    this.dwellStartedAt = performance.now();
    this.dwellAnchorX = this.cursorX;
    this.dwellAnchorY = this.cursorY;
    this.setRingProgress(this.pinRingEl, 0);
    this.setRingProgress(this.swapRingCircle, 0);

    const tick = (now: number) => {
      if (this.disposed || this.dwellTargetId !== payload.id) {
        this.dwellRafId = null;
        return;
      }
      const elapsed = now - this.dwellStartedAt;
      const ratio = Math.max(0, Math.min(1, elapsed / PIN_DURATION_MS));

      if (this.pinnedPayload) {
        // Mostra un discreto anello flottante vicino al cursore quando si staziona su un NUOVO elemento
        if (elapsed >= SHOW_DELAY_MS) {
          this.swapRingHost.style.display = 'flex';
          this.swapRingHost.style.left = `${Math.round(this.cursorX + 14)}px`;
          this.swapRingHost.style.top = `${Math.round(this.cursorY + 14)}px`;
          this.setRingProgress(this.swapRingCircle, ratio);
        }
      } else {
        this.swapRingHost.style.display = 'none';
        this.setRingProgress(this.pinRingEl, ratio);
      }

      if (ratio >= 1) {
        this.dwellRafId = null;
        const targetPayload = this.dwellPayload ?? payload;
        this.pinTooltip(targetPayload);
        return;
      }

      this.dwellRafId = window.requestAnimationFrame(tick);
    };

    this.dwellRafId = window.requestAnimationFrame(tick);
  }

  private stopDwell(): void {
    if (this.dwellRafId !== null) {
      window.cancelAnimationFrame(this.dwellRafId);
      this.dwellRafId = null;
    }
    this.dwellTargetId = null;
    this.dwellPayload = null;
    this.dwellIsWorld = false;
    this.swapRingHost.style.display = 'none';
    this.setRingProgress(this.swapRingCircle, 0);
    if (!this.pinnedPayload) {
      this.setRingProgress(this.pinRingEl, 0);
    }
  }

  private setRingProgress(circle: SVGCircleElement, ratio: number): void {
    const offset = RING_CIRCUMFERENCE * (1 - Math.max(0, Math.min(1, ratio)));
    circle.setAttribute('stroke-dashoffset', offset.toFixed(2));
  }

  private cancelShowTimer(): void {
    if (this.showTimerId !== null) {
      window.clearTimeout(this.showTimerId);
      this.showTimerId = null;
    }
  }

  public getIsWorldDwell(): boolean {
    return this.dwellIsWorld;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.cancelShowTimer();
    this.stopDwell();
    this.closeBtn.removeEventListener('click', this.handleCloseClick);
    document.removeEventListener('pointermove', this.handlePointerMove);
    document.removeEventListener('pointerleave', this.handleDocumentLeave);
    document.removeEventListener('pointerdown', this.handlePointerDown, true);
    window.removeEventListener('keydown', this.handleKeyDown, true);
    window.removeEventListener('resize', this.handleResize);
    this.el.remove();
    this.swapRingHost.remove();
  }
}
