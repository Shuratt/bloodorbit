import * as THREE from 'three';

export interface RaycastHit {
  object: THREE.Object3D;
  point: THREE.Vector3;
  distance: number;
  uv?: THREE.Vector2;
  intersection: THREE.Intersection;
}

export type HoverListener = (hit: RaycastHit | null) => void;
export type ClickListener = (hit: RaycastHit) => void;
export type RightClickListener = (hit: RaycastHit | null) => void;

export interface RaycasterManagerOptions {
  camera: THREE.Camera;
  domElement: HTMLElement;
  /** Distanza massima in pixel tra pointerdown e pointerup per considerare un click valido. */
  clickDragThresholdPx?: number;
  /** Se true, esegue raycast ricorsivo nei figli degli oggetti target. */
  recursive?: boolean;
}

/**
 * Gestore centralizzato del raycasting puntatore -> scena 3D.
 * Distingue i click puliti (tasto sinistro e destro) dai drag di OrbitControls e notifica hover/click.
 */
export class RaycasterManager {
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNdc = new THREE.Vector2();
  private readonly camera: THREE.Camera;
  private readonly domElement: HTMLElement;
  private readonly clickDragThresholdSq: number;

  private targets: THREE.Object3D[] = [];
  private recursive: boolean;
  private pointerInside = false;
  private pointerDownPos: { x: number; y: number; button: number } | null = null;
  private lastHoveredObject: THREE.Object3D | null = null;
  private lastHoveredInstanceId: number | undefined = undefined;

  private readonly hoverListeners = new Set<HoverListener>();
  private readonly clickListeners = new Set<ClickListener>();
  private readonly rightClickListeners = new Set<RightClickListener>();
  private disposed = false;

  constructor(options: RaycasterManagerOptions) {
    this.camera = options.camera;
    this.domElement = options.domElement;
    const threshold = options.clickDragThresholdPx ?? 6;
    this.clickDragThresholdSq = threshold * threshold;
    this.recursive = options.recursive ?? true;

    this.domElement.addEventListener('pointermove', this.handlePointerMove);
    this.domElement.addEventListener('pointerdown', this.handlePointerDown);
    this.domElement.addEventListener('pointerup', this.handlePointerUp);
    this.domElement.addEventListener('pointerleave', this.handlePointerLeave);
    this.domElement.addEventListener('contextmenu', this.handleContextMenu);
  }

  public setTargets(targets: THREE.Object3D[]): void {
    this.targets = [...targets];
    if (this.pointerInside) {
      this.evaluateHover();
    }
  }

  public addTarget(target: THREE.Object3D): void {
    if (!this.targets.includes(target)) {
      this.targets.push(target);
    }
  }

  public removeTarget(target: THREE.Object3D): void {
    this.targets = this.targets.filter((item) => item !== target);
    if (this.lastHoveredObject === target) {
      this.lastHoveredObject = null;
      this.lastHoveredInstanceId = undefined;
      this.emitHover(null);
    }
  }

  public setRecursive(recursive: boolean): void {
    this.recursive = recursive;
  }

  public onHover(listener: HoverListener): () => void {
    this.hoverListeners.add(listener);
    return () => {
      this.hoverListeners.delete(listener);
    };
  }

  public onClick(listener: ClickListener): () => void {
    this.clickListeners.add(listener);
    return () => {
      this.clickListeners.delete(listener);
    };
  }

  public onRightClick(listener: RightClickListener): () => void {
    this.rightClickListeners.add(listener);
    return () => {
      this.rightClickListeners.delete(listener);
    };
  }

  /**
   * Esegue un raycast immediato alle coordinate attuali del puntatore.
   */
  public pickCurrent(): RaycastHit | null {
    if (!this.pointerInside || this.targets.length === 0) {
      return null;
    }

    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const hits = this.raycaster.intersectObjects(this.targets, this.recursive);
    const first = hits[0];
    if (!first) {
      return null;
    }

    return {
      object: first.object,
      point: first.point,
      distance: first.distance,
      uv: first.uv,
      intersection: first,
    };
  }

  private updatePointerNdc(event: PointerEvent): void {
    const rect = this.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    this.pointerNdc.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    this.pointerInside = true;
  }

  private evaluateHover(): void {
    const hit = this.pickCurrent();
    this.domElement.style.cursor = hit ? 'pointer' : 'grab';

    const nextObj = hit ? hit.object : null;
    const nextInstanceId = hit ? hit.intersection.instanceId : undefined;
    if (
      nextObj === this.lastHoveredObject &&
      nextInstanceId === this.lastHoveredInstanceId
    ) {
      return;
    }

    this.lastHoveredObject = nextObj;
    this.lastHoveredInstanceId = nextInstanceId;
    this.emitHover(hit);
  }

  private emitHover(hit: RaycastHit | null): void {
    for (const listener of this.hoverListeners) {
      listener(hit);
    }
  }

  private readonly handlePointerMove = (event: PointerEvent): void => {
    if (this.disposed) return;
    this.updatePointerNdc(event);
    this.evaluateHover();
  };

  private readonly handlePointerDown = (event: PointerEvent): void => {
    if (this.disposed) return;
    this.updatePointerNdc(event);
    if (event.button === 0 || event.button === 2) {
      this.pointerDownPos = {
        x: event.clientX,
        y: event.clientY,
        button: event.button,
      };
    }
  };

  private readonly handlePointerUp = (event: PointerEvent): void => {
    if (this.disposed) return;
    this.updatePointerNdc(event);

    if (!this.pointerDownPos || event.button !== this.pointerDownPos.button) {
      this.pointerDownPos = null;
      return;
    }

    const button = this.pointerDownPos.button;
    const dx = event.clientX - this.pointerDownPos.x;
    const dy = event.clientY - this.pointerDownPos.y;
    this.pointerDownPos = null;

    if (dx * dx + dy * dy <= this.clickDragThresholdSq) {
      const hit = this.pickCurrent();
      if (button === 0 && hit) {
        for (const listener of this.clickListeners) {
          listener(hit);
        }
      } else if (button === 2) {
        for (const listener of this.rightClickListeners) {
          listener(hit);
        }
      }
    }
  };

  private readonly handleContextMenu = (event: MouseEvent): void => {
    event.preventDefault();
  };

  private readonly handlePointerLeave = (): void => {
    this.pointerInside = false;
    this.pointerDownPos = null;
    this.domElement.style.cursor = 'default';
    if (this.lastHoveredObject !== null) {
      this.lastHoveredObject = null;
      this.lastHoveredInstanceId = undefined;
      this.emitHover(null);
    }
  };

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    this.domElement.removeEventListener('pointermove', this.handlePointerMove);
    this.domElement.removeEventListener('pointerdown', this.handlePointerDown);
    this.domElement.removeEventListener('pointerup', this.handlePointerUp);
    this.domElement.removeEventListener('pointerleave', this.handlePointerLeave);
    this.domElement.removeEventListener('contextmenu', this.handleContextMenu);

    this.hoverListeners.clear();
    this.clickListeners.clear();
    this.rightClickListeners.clear();
    this.targets = [];
  }
}
