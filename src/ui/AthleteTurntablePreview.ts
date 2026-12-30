import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import {
  type UnitVisualHandle,
  createUnitMesh,
  getClassDefinition,
  getProceduralTextures,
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
  /** Velocità di rotazione turntable in radianti/sec (default: `0.62`). */
  autoRotateSpeed?: number;
  /** Consente il trascinamento mouse orizzontale per ruotare manualmente il modello (default: `true`). */
  interactive?: boolean;
}

interface StudioPoolState {
  renderer: THREE.WebGLRenderer;
  envTarget: THREE.WebGLRenderTarget;
  composerTarget: THREE.WebGLRenderTarget;
  composer: EffectComposer;
  renderPass: RenderPass;
  bloomPass: UnrealBloomPass;
  smaaPass: SMAAPass | null;
  dummyScene: THREE.Scene;
  dummyCamera: THREE.PerspectiveCamera;
  entries: Set<AthleteTurntablePreview>;
  rafId: number | null;
  lastTimestamp: number;
  elapsed: number;
  currentWidth: number;
  currentHeight: number;
  contextLost: boolean;
  handleContextLost: (event: Event) => void;
  handleContextRestored: () => void;
}

let studioPool: StudioPoolState | null = null;

function ensureStudioPool(): StudioPoolState {
  if (studioPool) return studioPool;

  const initW = 256;
  const initH = 256;

  const renderer = new THREE.WebGLRenderer({
    antialias: false,
    alpha: false,
    powerPreference: 'high-performance',
  });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setClearColor(0x070c16, 1);
  renderer.setPixelRatio(1);
  renderer.setSize(initW, initH, false);

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const roomEnv = new RoomEnvironment();
  const envTarget = pmrem.fromScene(roomEnv, 0.04);
  roomEnv.dispose();
  pmrem.dispose();

  const isWebGL2 = renderer.capabilities.isWebGL2;
  const composerTarget = new THREE.WebGLRenderTarget(initW, initH, {
    type: THREE.HalfFloatType,
    samples: isWebGL2 ? 4 : 0,
  });
  const dummyScene = new THREE.Scene();
  const dummyCamera = new THREE.PerspectiveCamera(34, 1, 0.1, 20);

  const composer = new EffectComposer(renderer, composerTarget);
  composer.setPixelRatio(1);
  composer.setSize(initW, initH);

  const renderPass = new RenderPass(dummyScene, dummyCamera);
  composer.addPass(renderPass);

  // Bloom calibrato ad alta soglia HDR per eliminare glare su armature e metalli
  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(initW, initH),
    0.22,
    0.34,
    1.24,
  );
  composer.addPass(bloomPass);

  let smaaPass: SMAAPass | null = null;
  if (!isWebGL2) {
    smaaPass = new SMAAPass();
    composer.addPass(smaaPass);
  }

  composer.addPass(new OutputPass());

  const pool: StudioPoolState = {
    renderer,
    envTarget,
    composerTarget,
    composer,
    renderPass,
    bloomPass,
    smaaPass,
    dummyScene,
    dummyCamera,
    entries: new Set(),
    rafId: null,
    lastTimestamp: 0,
    elapsed: 0,
    currentWidth: initW,
    currentHeight: initH,
    contextLost: false,
    handleContextLost: (event: Event) => {
      event.preventDefault();
      pool.contextLost = true;
      if (pool.rafId !== null) {
        window.cancelAnimationFrame(pool.rafId);
        pool.rafId = null;
      }
    },
    handleContextRestored: () => {
      if (!studioPool) return;
      pool.contextLost = false;
      pool.renderer.setPixelRatio(1);
      pool.renderer.setSize(pool.currentWidth, pool.currentHeight, false);
      pool.composer.setPixelRatio(1);
      pool.composer.setSize(pool.currentWidth, pool.currentHeight);
      pool.bloomPass.resolution.set(pool.currentWidth, pool.currentHeight);
      if (pool.entries.size > 0) {
        startStudioLoop(pool);
      }
    },
  };
  renderer.domElement.addEventListener('webglcontextlost', pool.handleContextLost);
  renderer.domElement.addEventListener('webglcontextrestored', pool.handleContextRestored);
  studioPool = pool;
  return studioPool;
}

function startStudioLoop(pool: StudioPoolState): void {
  if (pool.rafId !== null || pool.contextLost) return;
  pool.lastTimestamp = performance.now();

  const tick = (now: number) => {
    if (!studioPool || pool.contextLost || pool.entries.size === 0) {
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
  studioPool.renderer.domElement.removeEventListener(
    'webglcontextlost',
    studioPool.handleContextLost,
  );
  studioPool.renderer.domElement.removeEventListener(
    'webglcontextrestored',
    studioPool.handleContextRestored,
  );
  studioPool.bloomPass.dispose();
  studioPool.smaaPass?.dispose();
  studioPool.composer.dispose();
  studioPool.composerTarget.dispose();
  studioPool.envTarget.dispose();
  studioPool.renderer.dispose();
  studioPool = null;
}

/**
 * Anteprima 3D riutilizzabile a rotazione turntable con post-processing selettivo,
 * backdrop ciclorama da studio e piedistallo meccanico-olografico dettagliato.
 * Condivide un singolo contesto WebGL + EffectComposer per evitare limiti di contesto.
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
  private readonly pedestalEmissiveMat: THREE.MeshStandardMaterial;
  private readonly runeRingMat: THREE.MeshBasicMaterial;
  private readonly holoArcMat: THREE.MeshStandardMaterial;
  private readonly runeRingMesh: THREE.Mesh;
  private readonly outerTickGroup: THREE.Group;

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
    this.autoRotateSpeed = options.autoRotateSpeed ?? 0.62;
    this.interactive = options.interactive ?? true;

    const pool = ensureStudioPool();
    const tex = getProceduralTextures();

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'athlete-turntable-canvas';
    this.applyCanvasResolution();
    this.container.appendChild(this.canvas);
    this.ctx2d = this.canvas.getContext('2d');

    this.scene = new THREE.Scene();
    this.scene.background = tex.studioBackdrop;
    this.scene.environment = pool.envTarget.texture;
    this.scene.environmentIntensity = 0.42;

    this.camera = new THREE.PerspectiveCamera(
      34,
      this.cssWidth / this.cssHeight,
      0.1,
      20,
    );
    this.camera.position.set(0, 0.72, 2.26);
    this.camera.lookAt(0, 0.46, 0);

    // Rig luci fotografico calibrato sotto la soglia bloom HDR (1.24)
    const hemi = new THREE.HemisphereLight(0xaad4ff, 0x1a2338, 0.56);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xf6f3ee, 1.12);
    keyLight.position.set(2.4, 3.6, 3.1);
    this.scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0x7fb4f0, 0.56);
    fillLight.position.set(-2.6, 1.6, 2.5);
    this.scene.add(fillLight);

    const coolRim = new THREE.DirectionalLight(0x6ee4ff, 0.74);
    coolRim.position.set(-2.2, 2.6, -2.8);
    this.scene.add(coolRim);

    this.rimAccentLight = new THREE.DirectionalLight(0x00f0ff, 0.62);
    this.rimAccentLight.position.set(2.4, 2.1, -2.5);
    this.scene.add(this.rimAccentLight);

    const hairLight = new THREE.DirectionalLight(0xeef6ff, 0.4);
    hairLight.position.set(0, 3.8, -1.8);
    this.scene.add(hairLight);

    this.turntableGroup = new THREE.Group();
    this.scene.add(this.turntableGroup);

    // Piedistallo meccanico-olografico scuro ad alto contrasto (zero glare sul piano)
    const deckMat = new THREE.MeshPhysicalMaterial({
      color: 0x0d1628,
      metalness: 0.74,
      roughness: 0.78,
      bumpMap: tex.armorBump,
      bumpScale: 0.015,
      roughnessMap: tex.armorRoughness,
      clearcoat: 0.08,
      clearcoatRoughness: 0.6,
    });
    const baseRingMat = new THREE.MeshPhysicalMaterial({
      color: 0x0a101d,
      metalness: 0.8,
      roughness: 0.68,
      bumpMap: tex.brushedBump,
      bumpScale: 0.01,
      roughnessMap: tex.brushedRoughness,
    });
    this.pedestalEmissiveMat = new THREE.MeshStandardMaterial({
      color: 0x00f0ff,
      emissive: 0x00f0ff,
      emissiveIntensity: 1.85,
      roughness: 0.2,
    });
    this.runeRingMat = new THREE.MeshBasicMaterial({
      color: 0x00f0ff,
      alphaMap: tex.runeRingAlpha,
      transparent: true,
      opacity: 0.82,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.holoArcMat = new THREE.MeshStandardMaterial({
      color: 0x00f0ff,
      emissive: 0x00f0ff,
      emissiveIntensity: 1.65,
      transparent: true,
      opacity: 0.78,
      roughness: 0.2,
    });

    const topPlateGeo = new THREE.CylinderGeometry(0.42, 0.46, 0.04, 16);
    const lowerBaseGeo = new THREE.CylinderGeometry(0.5, 0.56, 0.075, 8);
    const glowRingGeo = new THREE.TorusGeometry(0.445, 0.012, 8, 36);
    const runePlaneGeo = new THREE.PlaneGeometry(1.18, 1.18).rotateX(-Math.PI / 2);
    const ribGeo = new THREE.BoxGeometry(0.05, 0.068, 0.14);
    const arcTickGeo = new THREE.BoxGeometry(0.022, 0.018, 0.075);

    this.pedestalGeos.push(
      topPlateGeo,
      lowerBaseGeo,
      glowRingGeo,
      runePlaneGeo,
      ribGeo,
      arcTickGeo,
    );
    this.pedestalMats.push(
      deckMat,
      baseRingMat,
      this.pedestalEmissiveMat,
      this.runeRingMat,
      this.holoArcMat,
    );

    const topPlate = new THREE.Mesh(topPlateGeo, deckMat);
    topPlate.position.y = -0.02;
    this.turntableGroup.add(topPlate);

    const lowerBase = new THREE.Mesh(lowerBaseGeo, baseRingMat);
    lowerBase.position.y = -0.078;
    this.turntableGroup.add(lowerBase);

    const glowRing = new THREE.Mesh(glowRingGeo, this.pedestalEmissiveMat);
    glowRing.rotation.x = Math.PI / 2;
    glowRing.position.y = -0.036;
    this.turntableGroup.add(glowRing);

    // 8 contrafforti/alette meccaniche radiali sulla base del piedistallo
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2;
      const rib = new THREE.Mesh(ribGeo, baseRingMat);
      rib.position.set(Math.sin(ang) * 0.49, -0.06, Math.cos(ang) * 0.49);
      rib.rotation.y = ang;
      this.turntableGroup.add(rib);
    }

    // Anello runico olografico rotante alla base
    this.runeRingMesh = new THREE.Mesh(runePlaneGeo, this.runeRingMat);
    this.runeRingMesh.position.y = 0.004;
    this.scene.add(this.runeRingMesh);

    // Tacche orbitali esterne controrotanti
    this.outerTickGroup = new THREE.Group();
    this.outerTickGroup.position.y = -0.015;
    for (let i = 0; i < 12; i++) {
      if (i % 3 === 0) continue;
      const ang = (i / 12) * Math.PI * 2;
      const tick = new THREE.Mesh(arcTickGeo, this.holoArcMat);
      tick.position.set(Math.sin(ang) * 0.61, 0, Math.cos(ang) * 0.61);
      tick.rotation.y = ang;
      this.outerTickGroup.add(tick);
    }
    this.scene.add(this.outerTickGroup);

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
    this.pedestalEmissiveMat.color.setHex(teamColor);
    this.pedestalEmissiveMat.emissive.setHex(teamColor);
    this.runeRingMat.color.setHex(teamColor);
    this.holoArcMat.color.setHex(classAccent);
    this.holoArcMat.emissive.setHex(classAccent);

    const handle = createUnitMesh(classId, team, {
      athleteId,
      showTacticalDecorations: false,
    });
    // Leggera rotazione di tre quarti per valorizzare silhouette e posa eroica
    handle.setFacingDirection(0.28, 0.96);
    this.turntableGroup.add(handle.root);
    this.unitHandle = handle;

    // Auto-framing calcolato solo sulle mesh effettivamente visibili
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

    const maxDim = Math.max(size.y, size.x * 1.15, 0.78);
    const dist = maxDim * 2.18;
    this.camera.position.set(0, center.y + maxDim * 0.24, dist);
    this.camera.lookAt(0, center.y * 0.92, 0);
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
    this.runeRingMesh.rotation.z = elapsedSeconds * 0.34;
    this.outerTickGroup.rotation.y = -elapsedSeconds * 0.28;
    this.pedestalEmissiveMat.emissiveIntensity = 1.65 + Math.sin(elapsedSeconds * 2.6) * 0.3;
    this.unitHandle?.update(deltaSeconds, elapsedSeconds);

    const targetW = this.canvas.width;
    const targetH = this.canvas.height;
    if (targetW <= 0 || targetH <= 0) return;

    if (pool.currentWidth !== targetW || pool.currentHeight !== targetH) {
      pool.renderer.setSize(targetW, targetH, false);
      pool.composer.setSize(targetW, targetH);
      pool.bloomPass.resolution.set(targetW, targetH);
      pool.currentWidth = targetW;
      pool.currentHeight = targetH;
    }

    // Calibra bloom leggermente più morbido sul ritratto mini dell'HUD
    pool.bloomPass.strength = this.cssWidth >= 180 ? 0.22 : 0.16;
    pool.renderPass.scene = this.scene;
    pool.renderPass.camera = this.camera;
    pool.composer.render();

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

    this.scene.background = null;
    this.scene.environment = null;
    this.scene.clear();
    this.canvas.remove();
    releaseStudioPoolIfEmpty();
  }
}
