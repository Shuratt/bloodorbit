import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';

export interface SceneManagerOptions {
  container: HTMLElement;
  /** Punto focale iniziale della vista tattica (default: origine). */
  defaultTarget?: THREE.Vector3;
  /** Posizione iniziale della camera tattica. */
  defaultCameraPosition?: THREE.Vector3;
  /** Limiti orizzontali per il pan della camera sul piano XZ. */
  panBounds?: {
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
  };
  /** Velocità panning tastiera WASD in unità mondo al secondo (default: 12). */
  keyboardPanSpeed?: number;
}

export interface CameraFocusOptions {
  distance?: number;
  duration?: number;
  polarDeg?: number;
}

export type FrameUpdateCallback = (deltaSeconds: number, elapsedSeconds: number) => void;

interface CameraTransition {
  startPos: THREE.Vector3;
  endPos: THREE.Vector3;
  startTarget: THREE.Vector3;
  endTarget: THREE.Vector3;
  elapsed: number;
  duration: number;
}

/**
 * Motore 3D principale di BloodOrbit.
 * Gestisce WebGLRenderer con ombre PCFSoftShadowMap, illuminazione cyber-arena,
 * fog atmosferica, OrbitControls vincolati e loop di rendering.
 */
export class SceneManager {
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly renderer: THREE.WebGLRenderer;
  public readonly controls: OrbitControls;

  private readonly container: HTMLElement;
  private readonly defaultTarget: THREE.Vector3;
  private readonly defaultCameraPosition: THREE.Vector3;
  private readonly panBounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  private readonly keyboardPanSpeed: number;
  private readonly clock = new THREE.Clock();
  private readonly updateCallbacks = new Set<FrameUpdateCallback>();
  private readonly pressedPanKeys = new Set<'w' | 'a' | 's' | 'd'>();
  private readonly worldUp = new THREE.Vector3(0, 1, 0);
  private readonly panForward = new THREE.Vector3();
  private readonly panRight = new THREE.Vector3();
  private readonly panMoveDir = new THREE.Vector3();

  private keyboardPanEnabled = true;
  private menuOrbitEnabled = false;
  private menuOrbitAngle = 0.58;
  private animationFrameId: number | null = null;
  private transition: CameraTransition | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private envRenderTarget: THREE.WebGLRenderTarget | null = null;
  private composerTarget: THREE.WebGLRenderTarget;
  private composer: EffectComposer;
  private bloomPass: UnrealBloomPass;
  private smaaPass: SMAAPass | null = null;
  private shakeIntensity = 0;
  private shakeDuration = 0;
  private shakeElapsed = 0;
  private readonly shakeOffset = new THREE.Vector3();
  private contextLost = false;
  private disposed = false;

  constructor(options: SceneManagerOptions) {
    this.container = options.container;
    this.defaultTarget = (options.defaultTarget ?? new THREE.Vector3(0, 0, 0)).clone();
    this.defaultCameraPosition = (
      options.defaultCameraPosition ?? new THREE.Vector3(0, 14.5, 15.5)
    ).clone();
    this.panBounds = options.panBounds ?? {
      minX: -9.5,
      maxX: 9.5,
      minZ: -6.5,
      maxZ: 6.5,
    };
    this.keyboardPanSpeed = options.keyboardPanSpeed ?? 12;

    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x060913);
    this.scene.fog = new THREE.FogExp2(0x060913, 0.017);

    this.camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 180);
    this.camera.position.copy(this.defaultCameraPosition);

    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
    });
    const pixelRatio = Math.min(window.devicePixelRatio, 2);
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.container.appendChild(this.renderer.domElement);

    // Pipeline cinematografica HDR: RenderPass -> UnrealBloomPass selettivo -> MSAA/SMAA -> OutputPass (ACES)
    const isWebGL2 = this.renderer.capabilities.isWebGL2;
    this.composerTarget = new THREE.WebGLRenderTarget(
      Math.max(1, Math.floor(width * pixelRatio)),
      Math.max(1, Math.floor(height * pixelRatio)),
      {
        type: THREE.HalfFloatType,
        samples: isWebGL2 ? 4 : 0,
      },
    );
    this.composer = new EffectComposer(this.renderer, this.composerTarget);
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);

    const renderPass = new RenderPass(this.scene, this.camera);
    this.composer.addPass(renderPass);

    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(width, height),
      0.30, // strength calibrata: alone netto senza velare l'arena
      0.38, // radius morbido
      1.12, // threshold alta HDR: zero bloom su metalli/ceramiche, solo emissivi puri
    );
    this.composer.addPass(this.bloomPass);

    if (!isWebGL2) {
      this.smaaPass = new SMAAPass();
      this.composer.addPass(this.smaaPass);
    }

    const outputPass = new OutputPass();
    this.composer.addPass(outputPass);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.configureControls();
    this.setupEnvironment();
    this.setupLighting();
    this.bindEvents();
  }

  private configureControls(): void {
    this.controls.target.copy(this.defaultTarget);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;

    // Rotazione completa 360 gradi attorno all'arena
    this.controls.minAzimuthAngle = -Infinity;
    this.controls.maxAzimuthAngle = Infinity;

    // Limiti zoom e angolo polare per impedire di scendere sotto il campo
    this.controls.minDistance = 7.5;
    this.controls.maxDistance = 34;
    this.controls.minPolarAngle = THREE.MathUtils.degToRad(16);
    this.controls.maxPolarAngle = THREE.MathUtils.degToRad(76);

    // Pan strettamente orizzontale sul piano di gioco
    this.controls.enablePan = true;
    this.controls.screenSpacePanning = false;
    this.controls.panSpeed = 0.85;
    this.controls.rotateSpeed = 0.75;
    this.controls.zoomSpeed = 0.95;

    this.controls.update();
  }

  private setupEnvironment(): void {
    const pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    pmremGenerator.compileEquirectangularShader();
    const roomEnv = new RoomEnvironment();
    this.envRenderTarget = pmremGenerator.fromScene(roomEnv, 0.04);
    this.scene.environment = this.envRenderTarget.texture;
    this.scene.environmentIntensity = 0.44;
    roomEnv.dispose();
    pmremGenerator.dispose();
  }

  private setupLighting(): void {
    // Luce ambientale emisferica calibrata sotto la soglia bloom HDR (1.12)
    const hemiLight = new THREE.HemisphereLight(0xa8d4ff, 0x1e2a48, 0.56);
    this.scene.add(hemiLight);

    // Luce principale da stadio (ombra morbida, metalli/ceramiche nitidi senza bruciare)
    const stadiumKey = new THREE.DirectionalLight(0xf2f6ff, 1.36);
    stadiumKey.position.set(8.5, 19, 10.5);
    stadiumKey.castShadow = true;
    stadiumKey.shadow.mapSize.set(2048, 2048);
    stadiumKey.shadow.camera.near = 2;
    stadiumKey.shadow.camera.far = 52;
    stadiumKey.shadow.camera.left = -14;
    stadiumKey.shadow.camera.right = 14;
    stadiumKey.shadow.camera.top = 12;
    stadiumKey.shadow.camera.bottom = -12;
    stadiumKey.shadow.bias = -0.0004;
    stadiumKey.shadow.normalBias = 0.025;
    this.scene.add(stadiumKey);

    // Luce di riempimento frontale/opposta morbida
    const stadiumFill = new THREE.DirectionalLight(0x8cb4f5, 0.58);
    stadiumFill.position.set(-10.5, 12, 11);
    this.scene.add(stadiumFill);

    // Rim Light fredda posteriore-sinistra (stacca silhouette e spigoli metallici)
    const coolRimLight = new THREE.DirectionalLight(0x66dcff, 0.82);
    coolRimLight.position.set(-12, 9.5, -13);
    this.scene.add(coolRimLight);

    // Rim Light calda posteriore-destra (contrasto cromatico su corazze e metalli)
    const warmRimLight = new THREE.DirectionalLight(0xff8e5c, 0.7);
    warmRimLight.position.set(13, 8.5, -12);
    this.scene.add(warmRimLight);

    // Accenti neon Ciano (metà campo PLAYER) e Cremisi (metà campo AI)
    const cyanAccent = new THREE.PointLight(0x00f0ff, 22, 26, 1.5);
    cyanAccent.position.set(-9.5, 5.2, 0);
    this.scene.add(cyanAccent);

    const crimsonAccent = new THREE.PointLight(0xff1744, 22, 26, 1.5);
    crimsonAccent.position.set(9.5, 5.2, 0);
    this.scene.add(crimsonAccent);

    // Luce zenitale morbida sul centro campo per leggere la zona bandiera
    const centerSpot = new THREE.SpotLight(0xeef4ff, 16, 28, Math.PI / 4.8, 0.6, 1.5);
    centerSpot.position.set(0, 14.5, 0);
    centerSpot.target.position.set(0, 0, 0);
    this.scene.add(centerSpot);
    this.scene.add(centerSpot.target);
  }

  private bindEvents(): void {
    this.controls.addEventListener('start', this.handleControlsStart);
    this.renderer.domElement.addEventListener('wheel', this.handleWheel, { passive: true });
    this.renderer.domElement.addEventListener('webglcontextlost', this.handleContextLost);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.handleContextRestored);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleWindowBlur);
    window.addEventListener('resize', this.handleResize);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.handleResize());
      this.resizeObserver.observe(this.container);
    }
  }

  public setKeyboardPanEnabled(enabled: boolean): void {
    this.keyboardPanEnabled = enabled;
    if (!enabled) {
      this.pressedPanKeys.clear();
    }
  }

  public setMenuOrbitMode(enabled: boolean): void {
    if (this.menuOrbitEnabled === enabled) return;
    this.menuOrbitEnabled = enabled;
    this.controls.enabled = !enabled;
    if (enabled) {
      this.pressedPanKeys.clear();
      this.transition = null;
      this.menuOrbitAngle = Math.atan2(
        this.camera.position.x - this.defaultTarget.x,
        this.camera.position.z - this.defaultTarget.z,
      );
      if (!Number.isFinite(this.menuOrbitAngle)) {
        this.menuOrbitAngle = 0.58;
      }
    } else {
      this.resetCamera(0.75);
    }
  }

  private isInputElement(el: Element | null): boolean {
    if (!el || !(el instanceof HTMLElement)) return false;
    return (
      el.tagName === 'INPUT' ||
      el.tagName === 'TEXTAREA' ||
      el.tagName === 'SELECT' ||
      el.isContentEditable
    );
  }

  private readonly handleControlsStart = (): void => {
    // Interrompe l'eventuale animazione di reset/regia se l'utente riprende il controllo
    this.transition = null;
  };

  private readonly handleWheel = (): void => {
    this.transition = null;
  };

  private readonly handleWindowBlur = (): void => {
    this.pressedPanKeys.clear();
  };

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    if (
      this.isInputElement(event.target as Element | null) ||
      this.isInputElement(document.activeElement)
    ) {
      return;
    }

    const lower = event.key.toLowerCase();
    if (lower === 'w' || lower === 'a' || lower === 's' || lower === 'd') {
      if (this.keyboardPanEnabled) {
        this.pressedPanKeys.add(lower);
        this.transition = null;
      }
      return;
    }

    if (lower === 'c' && this.keyboardPanEnabled) {
      this.resetCamera();
    }
  };

  private readonly handleKeyUp = (event: KeyboardEvent): void => {
    const lower = event.key.toLowerCase();
    if (lower === 'w' || lower === 'a' || lower === 's' || lower === 'd') {
      this.pressedPanKeys.delete(lower);
    }
  };

  private readonly handleResize = (): void => {
    if (this.disposed || this.contextLost) return;
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    const pixelRatio = Math.min(window.devicePixelRatio, 2);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height);
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);
    this.bloomPass.resolution.set(width, height);
  };

  private readonly handleContextLost = (event: Event): void => {
    event.preventDefault();
    this.contextLost = true;
    this.stop();
  };

  private readonly handleContextRestored = (): void => {
    if (this.disposed) return;
    this.contextLost = false;
    this.handleResize();
    this.start();
  };

  /**
   * Ripristina con animazione fluida la camera alla vista tattica predefinita.
   */
  public resetCamera(duration = 0.42): void {
    this.pressedPanKeys.clear();
    // Azzera eventuale inerzia residua dei controlli prima dell'animazione di reset
    const prevDamping = this.controls.enableDamping;
    this.controls.enableDamping = false;
    this.controls.update();
    this.controls.enableDamping = prevDamping;

    this.transition = {
      startPos: this.camera.position.clone(),
      endPos: this.defaultCameraPosition.clone(),
      startTarget: this.controls.target.clone(),
      endTarget: this.defaultTarget.clone(),
      elapsed: 0,
      duration: Math.max(duration, 0.01),
    };
  }

  /**
   * Porta dolcemente la camera a inquadrare un punto mondo preservando clamping morbido
   * e azimut corrente. Viene interrotta istantaneamente da drag, rotella o WASD.
   */
  public focusWorldPoint(target: THREE.Vector3, options: CameraFocusOptions = {}): void {
    if (this.disposed || this.menuOrbitEnabled) return;

    const clampedTarget = new THREE.Vector3(
      THREE.MathUtils.clamp(target.x, this.panBounds.minX, this.panBounds.maxX),
      this.defaultTarget.y,
      THREE.MathUtils.clamp(target.z, this.panBounds.minZ, this.panBounds.maxZ),
    );

    const currentOffset = new THREE.Vector3().subVectors(
      this.camera.position,
      this.controls.target,
    );
    const currentDist = Math.max(currentOffset.length(), 0.001);
    const currentAzimuth = Math.atan2(currentOffset.x, currentOffset.z);
    const currentPolar = Math.acos(THREE.MathUtils.clamp(currentOffset.y / currentDist, -1, 1));

    const targetDist = THREE.MathUtils.clamp(
      options.distance ?? currentDist,
      this.controls.minDistance,
      this.controls.maxDistance,
    );
    const rawPolar =
      options.polarDeg !== undefined
        ? THREE.MathUtils.degToRad(options.polarDeg)
        : currentPolar;
    const targetPolar = THREE.MathUtils.clamp(
      rawPolar,
      this.controls.minPolarAngle,
      this.controls.maxPolarAngle,
    );

    const sinPolar = Math.sin(targetPolar);
    const endPos = new THREE.Vector3(
      clampedTarget.x + Math.sin(currentAzimuth) * sinPolar * targetDist,
      clampedTarget.y + Math.cos(targetPolar) * targetDist,
      clampedTarget.z + Math.cos(currentAzimuth) * sinPolar * targetDist,
    );

    const prevDamping = this.controls.enableDamping;
    this.controls.enableDamping = false;
    this.controls.update();
    this.controls.enableDamping = prevDamping;

    this.transition = {
      startPos: this.camera.position.clone(),
      endPos,
      startTarget: this.controls.target.clone(),
      endTarget: clampedTarget,
      elapsed: 0,
      duration: Math.max(options.duration ?? 0.55, 0.08),
    };
  }

  /**
   * Applica un micro camera-shake smorzato (non altera permanentemente OrbitControls).
   */
  public addCameraShake(intensity = 0.22, duration = 0.28): void {
    if (this.disposed) return;
    const clampedIntensity = Math.min(0.65, Math.max(0.02, intensity));
    if (clampedIntensity >= this.shakeIntensity || this.shakeElapsed >= this.shakeDuration) {
      this.shakeIntensity = clampedIntensity;
      this.shakeDuration = Math.max(0.08, duration);
      this.shakeElapsed = 0;
    }
  }

  public onUpdate(callback: FrameUpdateCallback): () => void {
    this.updateCallbacks.add(callback);
    return () => {
      this.updateCallbacks.delete(callback);
    };
  }

  public start(): void {
    if (this.animationFrameId !== null || this.disposed || this.contextLost) return;
    this.clock.start();
    const tick = () => {
      if (this.disposed) return;
      this.animationFrameId = requestAnimationFrame(tick);

      const delta = Math.min(this.clock.getDelta(), 0.1);
      const elapsed = this.clock.elapsedTime;

      if (this.menuOrbitEnabled) {
        this.menuOrbitAngle += delta * 0.14;
        const radius = 19.2 + Math.sin(elapsed * 0.24) * 1.4;
        const height = 10.2 + Math.sin(elapsed * 0.18) * 1.1;
        this.camera.position.set(
          this.defaultTarget.x + Math.sin(this.menuOrbitAngle) * radius,
          height,
          this.defaultTarget.z + Math.cos(this.menuOrbitAngle) * radius,
        );
        this.controls.target.set(this.defaultTarget.x, 0.7, this.defaultTarget.z);
        this.camera.lookAt(this.controls.target);
      } else {
        this.updateKeyboardPan(delta);
        this.updateCameraTransition(delta);
        this.controls.update();
        this.clampPanTarget();
      }

      for (const callback of this.updateCallbacks) {
        callback(delta, elapsed);
      }

      // Micro camera-shake temporaneo applicato solo durante il render frame
      const hasShake = this.shakeElapsed < this.shakeDuration && this.shakeIntensity > 0.001;
      if (hasShake) {
        this.shakeElapsed += delta;
        const progress = Math.min(this.shakeElapsed / Math.max(this.shakeDuration, 0.001), 1);
        const decay = (1 - progress) * (1 - progress);
        const mag = this.shakeIntensity * decay;
        this.shakeOffset.set(
          (Math.random() - 0.5) * 2 * mag,
          (Math.random() - 0.5) * 1.4 * mag,
          (Math.random() - 0.5) * 2 * mag,
        );
        this.camera.position.add(this.shakeOffset);
        this.controls.target.add(this.shakeOffset);
        this.camera.updateMatrixWorld();
      } else {
        this.shakeIntensity = 0;
      }

      this.composer.render();

      if (hasShake) {
        this.camera.position.sub(this.shakeOffset);
        this.controls.target.sub(this.shakeOffset);
        this.camera.updateMatrixWorld();
      }
    };
    tick();
  }

  public stop(): void {
    if (this.animationFrameId !== null) {
      cancelAnimationFrame(this.animationFrameId);
      this.animationFrameId = null;
    }
  }

  private updateKeyboardPan(delta: number): void {
    if (!this.keyboardPanEnabled || this.pressedPanKeys.size === 0) return;
    if (this.isInputElement(document.activeElement)) {
      this.pressedPanKeys.clear();
      return;
    }

    // Vettore forward e right proiettati sul piano orizzontale XZ
    this.camera.getWorldDirection(this.panForward);
    this.panForward.y = 0;
    if (this.panForward.lengthSq() < 1e-6) {
      this.panForward.subVectors(this.controls.target, this.camera.position);
      this.panForward.y = 0;
    }
    if (this.panForward.lengthSq() < 1e-6) {
      this.panForward.set(0, 0, -1);
    } else {
      this.panForward.normalize();
    }

    this.panRight.crossVectors(this.panForward, this.worldUp).normalize();

    this.panMoveDir.set(0, 0, 0);
    if (this.pressedPanKeys.has('w')) this.panMoveDir.add(this.panForward);
    if (this.pressedPanKeys.has('s')) this.panMoveDir.sub(this.panForward);
    if (this.pressedPanKeys.has('d')) this.panMoveDir.add(this.panRight);
    if (this.pressedPanKeys.has('a')) this.panMoveDir.sub(this.panRight);

    if (this.panMoveDir.lengthSq() < 1e-6) return;
    this.panMoveDir.normalize();

    const step = this.keyboardPanSpeed * delta;
    let dx = this.panMoveDir.x * step;
    let dz = this.panMoveDir.z * step;

    // Clamping morbido vicino ai margini dell'arena sul piano XZ
    const softMargin = 1.6;
    if (dx > 0 && this.controls.target.x > this.panBounds.maxX - softMargin) {
      const ratio = THREE.MathUtils.clamp(
        (this.panBounds.maxX - this.controls.target.x) / softMargin,
        0,
        1,
      );
      dx *= ratio;
    } else if (dx < 0 && this.controls.target.x < this.panBounds.minX + softMargin) {
      const ratio = THREE.MathUtils.clamp(
        (this.controls.target.x - this.panBounds.minX) / softMargin,
        0,
        1,
      );
      dx *= ratio;
    }

    if (dz > 0 && this.controls.target.z > this.panBounds.maxZ - softMargin) {
      const ratio = THREE.MathUtils.clamp(
        (this.panBounds.maxZ - this.controls.target.z) / softMargin,
        0,
        1,
      );
      dz *= ratio;
    } else if (dz < 0 && this.controls.target.z < this.panBounds.minZ + softMargin) {
      const ratio = THREE.MathUtils.clamp(
        (this.controls.target.z - this.panBounds.minZ) / softMargin,
        0,
        1,
      );
      dz *= ratio;
    }

    const nextX = THREE.MathUtils.clamp(
      this.controls.target.x + dx,
      this.panBounds.minX,
      this.panBounds.maxX,
    );
    const nextZ = THREE.MathUtils.clamp(
      this.controls.target.z + dz,
      this.panBounds.minZ,
      this.panBounds.maxZ,
    );
    const actualDx = nextX - this.controls.target.x;
    const actualDz = nextZ - this.controls.target.z;

    if (actualDx !== 0 || actualDz !== 0) {
      this.controls.target.x += actualDx;
      this.controls.target.z += actualDz;
      this.camera.position.x += actualDx;
      this.camera.position.z += actualDz;
    }
  }

  private updateCameraTransition(delta: number): void {
    if (!this.transition) return;

    this.transition.elapsed += delta;
    const rawT = Math.min(this.transition.elapsed / this.transition.duration, 1);
    // Smoothstep cubico in uscita per atterraggio morbido
    const easedT = 1 - Math.pow(1 - rawT, 3);

    this.camera.position.lerpVectors(this.transition.startPos, this.transition.endPos, easedT);
    this.controls.target.lerpVectors(
      this.transition.startTarget,
      this.transition.endTarget,
      easedT,
    );

    if (rawT >= 1) {
      this.transition = null;
    }
  }

  private clampPanTarget(): void {
    const prevX = this.controls.target.x;
    const prevZ = this.controls.target.z;

    const clampedX = THREE.MathUtils.clamp(prevX, this.panBounds.minX, this.panBounds.maxX);
    const clampedZ = THREE.MathUtils.clamp(prevZ, this.panBounds.minZ, this.panBounds.maxZ);

    const deltaX = clampedX - prevX;
    const deltaZ = clampedZ - prevZ;

    if (deltaX !== 0 || deltaZ !== 0) {
      this.controls.target.x = clampedX;
      this.controls.target.z = clampedZ;
      this.camera.position.x += deltaX;
      this.camera.position.z += deltaZ;
    }
    this.controls.target.y = this.defaultTarget.y;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stop();

    this.controls.removeEventListener('start', this.handleControlsStart);
    this.renderer.domElement.removeEventListener('wheel', this.handleWheel);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLost);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.handleContextRestored);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleWindowBlur);
    window.removeEventListener('resize', this.handleResize);
    this.resizeObserver?.disconnect();

    this.updateCallbacks.clear();
    this.controls.dispose();
    this.bloomPass.dispose();
    this.smaaPass?.dispose();
    this.composer.dispose();
    this.composerTarget.dispose();
    this.scene.environment = null;
    this.envRenderTarget?.dispose();
    this.envRenderTarget = null;
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
