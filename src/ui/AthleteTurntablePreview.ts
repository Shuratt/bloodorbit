import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  type UnitVisualHandle,
  createUnitMesh,
  getClassDefinition,
  getRosterTemplateById,
} from '../entities';
import type { TeamId } from '../types/game';

export interface AthleteTurntablePreviewOptions {
  /** Contenitore DOM dove montare il mini-canvas 3D. */
  container: HTMLElement;
  /** ID dell'atleta nel `ROSTER_POOL` (es. `enforcer_krag_piston`). */
  athleteId: string;
  /** Squadra per i colori emissivi neon (default: `'PLAYER'`). */
  team?: TeamId;
  /** Larghezza CSS in px (se omessa usa `container.clientWidth` o fallback). */
  width?: number;
  /** Altezza CSS in px (se omessa usa `container.clientHeight` o fallback). */
  height?: number;
  /** Velocità di rotazione turntable in radianti/sec (default: `0.72`). */
  autoRotateSpeed?: number;
  /** Consente il trascinamento mouse orizzontale per ruotare manualmente il modello (default: `true`). */
  interactive?: boolean;
}

interface StudioPoolState {
  renderer: THREE.WebGLRenderer;
  envTarget: THREE.WebGLRenderTarget;
  entries: Set<AthleteTurntablePreview>;
  rafId: number | null;
  lastTimestamp: number;
  elapsed: number;
  currentWidth: number;
  currentHeight: number;
}

let studioPool: StudioPoolState | null = null;

function ensureStudioPool(): StudioPoolState {
  if (studioPool) return studioPool;

  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: true,
    powerPreference: 'high-performance',
  });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.18;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(1);
  renderer.setSize(160, 160, false);

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const roomEnv = new RoomEnvironment();
  const envTarget = pmrem.fromScene(roomEnv, 0.04);
  roomEnv.dispose();
  pmrem.dispose();

  studioPool = {
    renderer,
    envTarget,
    entries: new Set(),
    rafId: null,
    lastTimestamp: 0,
    elapsed: 0,
    currentWidth: 160,
    currentHeight: 160,
  };
  return studioPool;
}

function startStudioLoop(pool: StudioPoolState): void {
  if (pool.rafId !== null) return;
  pool.lastTimestamp = performance.now();

  const tick = (now: number) => {
    if (!studioPool || pool.entries.size === 0) {
      pool.rafId = null;
      return;
    }

    const dt = Math.min((now - pool.lastTimestamp) / 1000, 0.08);
    pool.lastTimestamp = now;
    pool.elapsed += dt;

    for (const preview of pool.entries) {
      preview._renderFrame(pool, dt, pool.elapsed);
    }

    pool.rafId = window.requestAnimationFrame(tick);
  };

  pool.rafId = window.requestAnimationFrame(tick);
}

function releaseStudioPoolIfEmpty(): void {
  if (!studioPool || studioPool.entries.size > 0) return;

  if (studioPool.rafId !== null) {
    window.cancelAnimationFrame(studioPool.rafId);
    studioPool.rafId = null;
  }
  studioPool.envTarget.dispose();
  studioPool.renderer.dispose();
  studioPool = null;
}

/**
 * Anteprima 3D riutilizzabile a rotazione turntable con illuminazione da studio dedicata.
 * Condivide un singolo contesto WebGL Studio per evitare esaurimento di contesti WebGL
 * quando vengono mostrati più atleti simultaneamente (es. tutte le 10 card del Draft + HUD).
 */
export class AthleteTurntablePreview {
  public readonly canvas: HTMLCanvasElement;

  private readonly container: HTMLElement;
  private readonly ctx2d: CanvasRenderingContext2D | null;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly turntableGroup: THREE.Group;
  private readonly pedestalGeos: THREE.BufferGeometry[] = [];
  private readonly pedestalMats: THREE.Material[] = [];
  private readonly rimAccentLight: THREE.DirectionalLight;
  private readonly pedestalRingMat: THREE.MeshBasicMaterial;

  private unitHandle: UnitVisualHandle | null = null;
  private currentAthleteId = '';
  private currentTeam: TeamId = 'PLAYER';
  private cssWidth: number;
  private cssHeight: number;
  private readonly autoRotateSpeed: number;
  private readonly interactive: boolean;

  private isDragging = false;
  private dragStartX = 0;
  private dragStartRotY = 0;
  private disposed = false;

  constructor(options: AthleteTurntablePreviewOptions) {
    this.container = options.container;
    this.cssWidth = Math.max(options.width ?? options.container.clientWidth, 72);
    this.cssHeight = Math.max(options.height ?? options.container.clientHeight, 72);
    this.autoRotateSpeed = options.autoRotateSpeed ?? 0.72;
    this.interactive = options.interactive ?? true;

    const pool = ensureStudioPool();

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'athlete-turntable-canvas';
    this.applyCanvasResolution();
    this.container.appendChild(this.canvas);
    this.ctx2d = this.canvas.getContext('2d');

    this.scene = new THREE.Scene();
    this.scene.environment = pool.envTarget.texture;
    this.scene.environmentIntensity = 0.88;

    this.camera = new THREE.PerspectiveCamera(
      34,
      this.cssWidth / this.cssHeight,
      0.1,
      20,
    );
    this.camera.position.set(0, 0.74, 2.28);
    this.camera.lookAt(0, 0.48, 0);

    // Rig luci dedicato da studio
    const hemi = new THREE.HemisphereLight(0xcbe8ff, 0x222c46, 1.0);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xffffff, 2.2);
    keyLight.position.set(2.3, 3.6, 3.0);
    this.scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0x8ec5ff, 1.05);
    fillLight.position.set(-2.6, 1.8, 2.4);
    this.scene.add(fillLight);

    const coolRim = new THREE.DirectionalLight(0x70ecff, 1.5);
    coolRim.position.set(-2.2, 2.6, -2.8);
    this.scene.add(coolRim);

    this.rimAccentLight = new THREE.DirectionalLight(0x00f0ff, 1.25);
    this.rimAccentLight.position.set(2.4, 2.0, -2.5);
    this.scene.add(this.rimAccentLight);

    this.turntableGroup = new THREE.Group();
    this.scene.add(this.turntableGroup);

    // Mini-piedistallo studio da showroom
    const discGeo = new THREE.CylinderGeometry(0.46, 0.5, 0.045, 28);
    const discMat = new THREE.MeshStandardMaterial({
      color: 0x162238,
      metalness: 0.75,
      roughness: 0.3,
    });
    const ringGeo = new THREE.RingGeometry(0.41, 0.455, 32).rotateX(-Math.PI / 2);
    this.pedestalRingMat = new THREE.MeshBasicMaterial({
      color: 0x00f0ff,
      transparent: true,
      opacity: 0.82,
      side: THREE.DoubleSide,
    });
    this.pedestalGeos.push(discGeo, ringGeo);
    this.pedestalMats.push(discMat, this.pedestalRingMat);

    const disc = new THREE.Mesh(discGeo, discMat);
    disc.position.y = -0.025;
    this.turntableGroup.add(disc);

    const ring = new THREE.Mesh(ringGeo, this.pedestalRingMat);
    ring.position.y = 0.002;
    this.turntableGroup.add(ring);

    this.setAthlete(options.athleteId, options.team ?? 'PLAYER');

    if (this.interactive) {
      this.canvas.addEventListener('pointerdown', this.handlePointerDown);
      window.addEventListener('pointermove', this.handlePointerMove);
      window.addEventListener('pointerup', this.handlePointerUp);
    }

    pool.entries.add(this);
    startStudioLoop(pool);
  }

  /** Aggiorna il modello 3D esposto sul turntable (no-op se identico). */
  public setAthlete(athleteId: string, team: TeamId = 'PLAYER'): void {
    if (this.disposed) return;
    if (this.currentAthleteId === athleteId && this.currentTeam === team && this.unitHandle) {
      return;
    }

    this.currentAthleteId = athleteId;
    this.currentTeam = team;

    if (this.unitHandle) {
      this.turntableGroup.remove(this.unitHandle.root);
      this.unitHandle.dispose();
      this.unitHandle = null;
    }

    const template = getRosterTemplateById(athleteId);
    const classId = template?.classId ?? 'CYBER_ORC_ENFORCER';
    const classAccent = getClassDefinition(classId).accentColorHex;
    const teamColor = team === 'PLAYER' ? 0x00f0ff : 0xff1744;

    this.rimAccentLight.color.setHex(team === 'PLAYER' ? classAccent : teamColor);
    this.pedestalRingMat.color.setHex(teamColor);

    const handle = createUnitMesh(classId, team, {
      athleteId,
      showTacticalDecorations: false,
    });
    // Orientamento frontale verso la camera (con leggera angolazione di tre quarti)
    handle.setFacingDirection(0, 1);
    this.turntableGroup.add(handle.root);
    this.unitHandle = handle;

    // Auto-framing calcolato solo sulle mesh effettivamente visibili
    // (esclude decorazioni tattiche nascoste come readyPip e stendardo bandiera)
    handle.root.updateMatrixWorld(true);
    const box = new THREE.Box3();
    const meshBox = new THREE.Box3();
    const expandVisible = (obj: THREE.Object3D): void => {
      if (!obj.visible) return;
      if (obj instanceof THREE.Mesh) {
        meshBox.setFromObject(obj);
        box.union(meshBox);
      }
      for (const child of obj.children) {
        expandVisible(child);
      }
    };
    expandVisible(handle.root);
    if (box.isEmpty()) {
      box.setFromObject(handle.root);
    }

    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    const maxDim = Math.max(size.y, size.x * 1.15, 0.72);
    const dist = maxDim * 2.15;
    this.camera.position.set(0, center.y + maxDim * 0.22, dist);
    this.camera.lookAt(0, center.y * 0.96, 0);
  }

  public setSize(width: number, height: number): void {
    if (this.disposed) return;
    const nextW = Math.max(Math.round(width), 48);
    const nextH = Math.max(Math.round(height), 48);
    if (nextW === this.cssWidth && nextH === this.cssHeight) return;

    this.cssWidth = nextW;
    this.cssHeight = nextH;
    this.camera.aspect = this.cssWidth / this.cssHeight;
    this.camera.updateProjectionMatrix();
    this.applyCanvasResolution();
  }

  /** Chiamato internamente dal loop condiviso dello StudioPool. */
  public _renderFrame(pool: StudioPoolState, deltaSeconds: number, elapsedSeconds: number): void {
    if (this.disposed || !this.ctx2d || !this.canvas.isConnected) return;
    if (this.container.offsetParent === null) return;

    if (!this.isDragging) {
      this.turntableGroup.rotation.y += deltaSeconds * this.autoRotateSpeed;
    }
    this.unitHandle?.update(deltaSeconds, elapsedSeconds);

    const targetW = this.canvas.width;
    const targetH = this.canvas.height;
    if (targetW <= 0 || targetH <= 0) return;

    if (pool.currentWidth !== targetW || pool.currentHeight !== targetH) {
      pool.renderer.setSize(targetW, targetH, false);
      pool.currentWidth = targetW;
      pool.currentHeight = targetH;
    }

    pool.renderer.render(this.scene, this.camera);
    this.ctx2d.clearRect(0, 0, targetW, targetH);
    this.ctx2d.drawImage(pool.renderer.domElement, 0, 0, targetW, targetH);
  }

  private applyCanvasResolution(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(this.cssWidth * dpr);
    this.canvas.height = Math.round(this.cssHeight * dpr);
    this.canvas.style.width = `${this.cssWidth}px`;
    this.canvas.style.height = `${this.cssHeight}px`;
  }

  private readonly handlePointerDown = (event: PointerEvent): void => {
    this.isDragging = true;
    this.dragStartX = event.clientX;
    this.dragStartRotY = this.turntableGroup.rotation.y;
  };

  private readonly handlePointerMove = (event: PointerEvent): void => {
    if (!this.isDragging) return;
    const dx = event.clientX - this.dragStartX;
    this.turntableGroup.rotation.y = this.dragStartRotY + dx * 0.015;
  };

  private readonly handlePointerUp = (): void => {
    this.isDragging = false;
  };

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    if (this.interactive) {
      this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
      window.removeEventListener('pointermove', this.handlePointerMove);
      window.removeEventListener('pointerup', this.handlePointerUp);
    }

    if (studioPool) {
      studioPool.entries.delete(this);
    }

    if (this.unitHandle) {
      this.turntableGroup.remove(this.unitHandle.root);
      this.unitHandle.dispose();
      this.unitHandle = null;
    }

    for (const g of this.pedestalGeos) g.dispose();
    for (const m of this.pedestalMats) m.dispose();

    this.scene.environment = null;
    this.scene.clear();
    this.canvas.remove();
    releaseStudioPoolIfEmpty();
  }
}
