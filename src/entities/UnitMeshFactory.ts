import * as THREE from 'three';
import { ARENA_COLORS, getTileSurfaceY, gridToWorld } from '../board';
import type { PathStep } from '../board';
import type { ClassId, FlagStatus, GridCoord, TeamId, TileData } from '../types/game';
import { buildAthleteSculpture } from './sculptures';
import { getTeamPalette } from './sculptures/types';
import { getProceduralTextures } from './ProceduralTextures';

export interface UnitVisualOptions {
  /** Identificativo univoco dell'atleta nel pool (es. `enforcer_krag_piston`). */
  athleteId?: string;
  coord?: GridCoord;
  elevation?: TileData['elevation'];
  hasFlag?: boolean;
  isKnockedDown?: boolean;
  isKO?: boolean;
  /** Mostra anelli tattici, chevron e pip IGOUGO (default: true; false per anteprima studio). */
  showTacticalDecorations?: boolean;
}

type TweenChannel = 'pose' | 'move';

interface ActiveTween {
  channel: TweenChannel;
  elapsed: number;
  duration: number;
  onUpdate: (t: number) => void;
  onComplete?: () => void;
}

interface MoveSegment {
  from: THREE.Vector3;
  to: THREE.Vector3;
  duration: number;
  arcHeight: number;
  isWarp: boolean;
}

export type UnitActionStatus = 'READY' | 'PARTIAL' | 'EXHAUSTED';

/**
 * Controller procedurale di un modello 3D atleta articolato (mesh + animazioni).
 */
export interface UnitVisualHandle {
  readonly root: THREE.Group;
  readonly pickTarget: THREE.Object3D;
  readonly classId: ClassId;
  readonly athleteId: string | undefined;
  readonly team: TeamId;
  setGridPosition: (coord: GridCoord, elevation: TileData['elevation']) => void;
  setFacingDirection: (dx: number, dz: number) => void;
  setSelected: (selected: boolean) => void;
  setHasFlag: (hasFlag: boolean) => void;
  setKnockedDown: (knockedDown: boolean, immediate?: boolean) => void;
  setActionStatus: (status: UnitActionStatus) => void;
  setExhausted: (exhausted: boolean) => void;
  setKO: (isKO: boolean) => void;
  playMovePath: (
    origin: GridCoord,
    originElevation: TileData['elevation'],
    steps: PathStep[],
    onComplete?: () => void,
  ) => void;
  playLeapTo: (
    fromWorld: THREE.Vector3,
    toWorld: THREE.Vector3,
    arcHeight?: number,
    duration?: number,
    onComplete?: () => void,
  ) => void;
  playStrike: (targetWorldPos: THREE.Vector3, onComplete?: () => void) => void;
  playHitKnockback: (
    toWorldPos: THREE.Vector3,
    fallArc?: number,
    onComplete?: () => void,
  ) => void;
  playAbilityCast: (targetWorldPos?: THREE.Vector3, onComplete?: () => void) => void;
  update: (deltaSeconds: number, elapsedSeconds: number) => void;
  dispose: () => void;
}

/** Controller procedurale di una Bandiera Energetica 3D. */
export interface FlagVisualHandle {
  readonly root: THREE.Group;
  readonly ownerTeam: TeamId;
  setWorldPosition: (pos: THREE.Vector3) => void;
  setStatus: (status: FlagStatus) => void;
  update: (elapsedSeconds: number) => void;
  dispose: () => void;
}

/** Controller procedurale per un Ologramma Esca (Mirage Decoy). */
export interface DecoyVisualHandle {
  readonly root: THREE.Group;
  setGridPosition: (coord: GridCoord, elevation: TileData['elevation']) => void;
  update: (elapsedSeconds: number) => void;
  dispose: () => void;
}

/**
 * Crea la mesh 3D procedurale di una Bandiera Energetica (Ciano per PLAYER, Cremisi per AI).
 */
export function createFlagMesh(ownerTeam: TeamId): FlagVisualHandle {
  const root = new THREE.Group();
  root.name = `flag-${ownerTeam.toLowerCase()}`;

  const color = ownerTeam === 'PLAYER' ? ARENA_COLORS.playerNeon : ARENA_COLORS.aiNeon;
  const tex = getProceduralTextures();
  const geoms: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];

  const emitterGeo = new THREE.CylinderGeometry(0.14, 0.19, 0.09, 8);
  const poleGeo = new THREE.CylinderGeometry(0.024, 0.032, 1.15, 8);
  const bannerGeo = new THREE.PlaneGeometry(0.56, 0.36, 8, 2);
  const gemGeo = new THREE.OctahedronGeometry(0.105, 0);
  const ringGeo = new THREE.RingGeometry(0.24, 0.31, 24).rotateX(-Math.PI / 2);
  geoms.push(emitterGeo, poleGeo, bannerGeo, gemGeo, ringGeo);

  const emitterMat = new THREE.MeshPhysicalMaterial({
    color: 0x354764,
    metalness: 0.84,
    roughness: 0.56,
    bumpMap: tex.armorBump,
    bumpScale: 0.014,
    roughnessMap: tex.armorRoughness,
    clearcoat: 0.35,
  });
  const poleMat = new THREE.MeshPhysicalMaterial({
    color: 0xb6c7de,
    metalness: 0.9,
    roughness: 0.45,
    bumpMap: tex.brushedBump,
    bumpScale: 0.008,
    roughnessMap: tex.brushedRoughness,
    clearcoat: 0.55,
  });
  const bannerMat = new THREE.MeshPhysicalMaterial({
    color,
    emissive: color,
    emissiveMap: tex.arcaneEmissive,
    emissiveIntensity: 2.15,
    transparent: true,
    opacity: 0.88,
    side: THREE.DoubleSide,
    roughness: 0.2,
  });
  const gemMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    emissive: color,
    emissiveIntensity: 2.8,
    roughness: 0.08,
    clearcoat: 1.0,
  });
  const ringMat = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0.55,
    side: THREE.DoubleSide,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  mats.push(emitterMat, poleMat, bannerMat, gemMat, ringMat);

  const floatingGroup = new THREE.Group();
  root.add(floatingGroup);

  const emitter = new THREE.Mesh(emitterGeo, emitterMat);
  emitter.position.y = 0.04;
  emitter.castShadow = true;
  floatingGroup.add(emitter);

  const pole = new THREE.Mesh(poleGeo, poleMat);
  pole.position.y = 0.6;
  pole.castShadow = true;
  floatingGroup.add(pole);

  const banner = new THREE.Mesh(bannerGeo, bannerMat);
  banner.position.set(0.28, 0.92, 0);
  floatingGroup.add(banner);

  const gem = new THREE.Mesh(gemGeo, gemMat);
  gem.position.y = 1.24;
  floatingGroup.add(gem);

  const auraRing = new THREE.Mesh(ringGeo, ringMat);
  auraRing.position.y = 0.03;
  root.add(auraRing);

  const rawPosAttr = bannerGeo.getAttribute('position');
  const posAttr =
    rawPosAttr instanceof THREE.BufferAttribute ? rawPosAttr : null;
  const basePositions = posAttr ? Float32Array.from(posAttr.array) : new Float32Array(0);
  let status: FlagStatus = 'AT_BASE';

  return {
    root,
    ownerTeam,
    setWorldPosition: (pos) => {
      root.position.copy(pos);
    },
    setStatus: (nextStatus) => {
      status = nextStatus;
      root.visible = nextStatus !== 'CARRIED';
      ringMat.opacity = nextStatus === 'DROPPED' ? 0.8 : 0.45;
    },
    update: (elapsed) => {
      if (!root.visible) return;
      floatingGroup.position.y =
        status === 'DROPPED' ? 0.08 + Math.sin(elapsed * 4.2) * 0.05 : Math.sin(elapsed * 2.4) * 0.03;
      floatingGroup.rotation.z = status === 'DROPPED' ? 0.14 : 0;
      gem.rotation.y = elapsed * 2.2;
      auraRing.scale.setScalar(1 + Math.sin(elapsed * 3.8) * 0.08);

      if (posAttr) {
        for (let i = 0; i < posAttr.count; i++) {
          const bx = basePositions[i * 3] ?? 0;
          const wave = Math.sin(elapsed * 6.5 - bx * 7.5) * 0.045 * (bx + 0.27);
          posAttr.setZ(i, wave);
        }
        posAttr.needsUpdate = true;
      }
    },
    dispose: () => {
      for (const g of geoms) g.dispose();
      for (const m of mats) m.dispose();
    },
  };
}

/**
 * Costruisce la scultura 3D procedurale articolata e il controller animazioni
 * univoco per ciascuno dei 10 atleti (mappato tramite `options.athleteId`).
 */
export function createUnitMesh(
  classId: ClassId,
  team: TeamId,
  options: UnitVisualOptions = {},
): UnitVisualHandle {
  const root = new THREE.Group();
  root.name = `unit-${team.toLowerCase()}-${options.athleteId ?? classId.toLowerCase()}`;

  const rig = new THREE.Group();
  root.add(rig);

  const geoms: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const palette = getTeamPalette(team);

  const skeleton = buildAthleteSculpture(
    options.athleteId,
    classId,
    team,
    geoms,
    mats,
  );
  rig.add(skeleton.pelvis);

  // Auto-grounding preciso degli stivali/pattini rispetto al piano y = 0 (niente piedini sospesi o affondati)
  skeleton.pelvis.updateMatrixWorld(true);
  const legsBox = new THREE.Box3();
  const legBox = new THREE.Box3();
  legBox.setFromObject(skeleton.leftLeg);
  legsBox.union(legBox);
  legBox.setFromObject(skeleton.rightLeg);
  legsBox.union(legBox);
  if (Number.isFinite(legsBox.min.y)) {
    const groundOffset = 0.008 - legsBox.min.y;
    skeleton.pelvis.position.y += groundOffset;
    skeleton.basePose.pelvisY = skeleton.pelvis.position.y;
  }

  const showDecorations = options.showTacticalDecorations ?? true;
  const tex = getProceduralTextures();

  // Hitbox cilindrica invisibile dedicata per raycasting leggero (evita traversata multi-snodo)
  const pickProxyGeo = new THREE.CylinderGeometry(0.41, 0.41, 1.32, 8);
  const pickProxyMat = new THREE.MeshBasicMaterial({
    colorWrite: false,
    depthWrite: false,
  });
  geoms.push(pickProxyGeo);
  mats.push(pickProxyMat);
  const pickProxy = new THREE.Mesh(pickProxyGeo, pickProxyMat);
  pickProxy.name = 'unit-pick-proxy';
  pickProxy.position.y = 0.66;
  pickProxy.userData.pickProxy = true;
  pickProxy.visible = showDecorations;
  root.add(pickProxy);

  // Ombra di contatto morbida sotto ogni unità (anche nello Studio Preview)
  const contactShadowGeo = new THREE.PlaneGeometry(0.84, 0.84).rotateX(-Math.PI / 2);
  const contactShadowMat = new THREE.MeshBasicMaterial({
    map: tex.contactShadow,
    transparent: true,
    opacity: 0.62,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  geoms.push(contactShadowGeo);
  mats.push(contactShadowMat);
  const contactShadow = new THREE.Mesh(contactShadowGeo, contactShadowMat);
  contactShadow.position.y = 0.014;
  contactShadow.renderOrder = 1;
  root.add(contactShadow);

  // Basetta olografica tattica sottile con tacche runiche + freccia frontale
  const baseRingGeo = new THREE.RingGeometry(0.32, 0.355, 36).rotateX(-Math.PI / 2);
  const holoTickGeo = new THREE.PlaneGeometry(0.88, 0.88).rotateX(-Math.PI / 2);
  const selectionRingGeo = new THREE.RingGeometry(0.39, 0.445, 36).rotateX(-Math.PI / 2);
  const facingChevronGeo = new THREE.ConeGeometry(0.056, 0.125, 3).rotateX(Math.PI / 2);
  const facingTailGeo = new THREE.BoxGeometry(0.032, 0.008, 0.08);
  geoms.push(baseRingGeo, holoTickGeo, selectionRingGeo, facingChevronGeo, facingTailGeo);

  const baseRingMat = new THREE.MeshBasicMaterial({
    color: palette.neon,
    transparent: true,
    opacity: 0.78,
    side: THREE.DoubleSide,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  const holoTickMat = new THREE.MeshBasicMaterial({
    color: palette.neon,
    alphaMap: tex.runeRingAlpha,
    transparent: true,
    opacity: 0.46,
    side: THREE.DoubleSide,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  const selectionRingMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.94,
    side: THREE.DoubleSide,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -5,
    polygonOffsetUnits: -5,
  });
  const facingMat = new THREE.MeshStandardMaterial({
    color: palette.neon,
    emissive: palette.neon,
    emissiveIntensity: 1.9,
    roughness: 0.2,
  });
  mats.push(baseRingMat, holoTickMat, selectionRingMat, facingMat);

  const baseRing = new THREE.Mesh(baseRingGeo, baseRingMat);
  baseRing.position.y = 0.024;
  baseRing.visible = showDecorations;
  root.add(baseRing);

  const holoTickRing = new THREE.Mesh(holoTickGeo, holoTickMat);
  holoTickRing.position.y = 0.021;
  holoTickRing.visible = showDecorations;
  root.add(holoTickRing);

  const selectionRing = new THREE.Mesh(selectionRingGeo, selectionRingMat);
  selectionRing.position.y = 0.027;
  selectionRing.visible = false;
  root.add(selectionRing);

  const facingGroup = new THREE.Group();
  facingGroup.visible = showDecorations;
  const facingChevron = new THREE.Mesh(facingChevronGeo, facingMat);
  facingChevron.position.set(0, 0.03, 0.415);
  facingChevron.scale.set(1, 0.35, 1);
  const facingTail = new THREE.Mesh(facingTailGeo, facingMat);
  facingTail.position.set(0, 0.028, 0.355);
  facingGroup.add(facingChevron, facingTail);
  rig.add(facingGroup);

  // Stendardo e aura olografica per Portatore di Bandiera
  const flagMount = new THREE.Group();
  flagMount.visible = false;
  rig.add(flagMount);

  const holoPoleGeo = new THREE.CylinderGeometry(0.018, 0.022, 0.72, 6);
  const holoBannerGeo = new THREE.PlaneGeometry(0.42, 0.25);
  const holoAuraGeo = new THREE.RingGeometry(0.38, 0.46, 28).rotateX(-Math.PI / 2);
  geoms.push(holoPoleGeo, holoBannerGeo, holoAuraGeo);

  const holoBannerMat = new THREE.MeshStandardMaterial({
    color: palette.enemyNeon,
    emissive: palette.enemyNeon,
    emissiveIntensity: 2.0,
    transparent: true,
    opacity: 0.88,
    side: THREE.DoubleSide,
  });
  const holoAuraMat = new THREE.MeshBasicMaterial({
    color: palette.enemyNeon,
    transparent: true,
    opacity: 0.7,
    side: THREE.DoubleSide,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -5,
    polygonOffsetUnits: -5,
  });
  mats.push(holoBannerMat, holoAuraMat);

  const holoPole = new THREE.Mesh(holoPoleGeo, holoBannerMat);
  holoPole.position.set(-0.14, 0.94, -0.2);
  flagMount.add(holoPole);

  const holoBanner = new THREE.Mesh(holoBannerGeo, holoBannerMat);
  holoBanner.position.set(0.08, 1.15, -0.2);
  flagMount.add(holoBanner);

  const holoAura = new THREE.Mesh(holoAuraGeo, holoAuraMat);
  holoAura.position.y = 0.03;
  root.add(holoAura);
  holoAura.visible = false;

  // Indicatore di stato attivazione IGOUGO
  const readyPipGeo = new THREE.OctahedronGeometry(0.065, 0);
  geoms.push(readyPipGeo);
  const readyPipMat = new THREE.MeshStandardMaterial({
    color: palette.neon,
    emissive: palette.neon,
    emissiveIntensity: 1.9,
    roughness: 0.2,
  });
  mats.push(readyPipMat);
  const readyPip = new THREE.Mesh(readyPipGeo, readyPipMat);
  readyPip.position.set(0, 1.28, 0);
  readyPip.visible = showDecorations;
  root.add(readyPip);

  // Stato animazione articolata
  let isSelected = false;
  let isKnockedDown = Boolean(options.isKnockedDown);
  let actionStatus: UnitActionStatus = 'READY';
  let isExhausted = false;
  let isKO = Boolean(options.isKO);
  let hasFlag = Boolean(options.hasFlag);

  let runBlend = 0;
  let runCyclePhase = 0;

  const activeTweens: ActiveTween[] = [];
  const moveQueue: MoveSegment[] = [];
  let currentMoveSegment: { segment: MoveSegment; elapsed: number } | null = null;
  let moveCompleteCallback: (() => void) | undefined;

  const hasTweenOnChannel = (channel: TweenChannel): boolean =>
    activeTweens.some((tw) => tw.channel === channel);

  const cancelChannelTweens = (channel: TweenChannel): void => {
    const cancelled: ActiveTween[] = [];
    for (let i = activeTweens.length - 1; i >= 0; i--) {
      if (activeTweens[i]!.channel === channel) {
        cancelled.push(activeTweens.splice(i, 1)[0]!);
      }
    }
    for (const tw of cancelled) {
      tw.onComplete?.();
    }
  };

  const cancelMoveQueue = (): void => {
    moveQueue.length = 0;
    if (currentMoveSegment) {
      currentMoveSegment = null;
      rig.scale.setScalar(1);
    }
    const cb = moveCompleteCallback;
    moveCompleteCallback = undefined;
    cb?.();
  };

  const resetCastGlow = (): void => {
    skeleton.teamNeonMat.emissiveIntensity = 2.15;
    skeleton.accentMat.emissiveIntensity = 1.75;
    skeleton.visorMat.emissiveIntensity = 2.75;
    skeleton.bladeMat.emissiveIntensity = 2.6;
  };

  const base = skeleton.basePose;

  const resetLimbsToBasePose = (): void => {
    skeleton.pelvis.position.set(0, base.pelvisY, 0);
    skeleton.pelvis.rotation.set(base.pelvisRotX, base.pelvisRotY, 0);
    skeleton.torso.rotation.set(base.torsoRotX, base.torsoRotY, base.torsoRotZ);
    skeleton.head.rotation.set(base.headRotX, base.headRotY, 0);
    skeleton.leftArm.rotation.set(base.leftArmRotX, 0, base.leftArmRotZ);
    skeleton.rightArm.rotation.set(base.rightArmRotX, 0, base.rightArmRotZ);
    skeleton.leftElbow.rotation.x = base.leftElbowRotX;
    skeleton.rightElbow.rotation.x = base.rightElbowRotX;
    skeleton.leftLeg.rotation.set(base.leftLegRotX, 0, base.leftLegRotZ);
    skeleton.rightLeg.rotation.set(base.rightLegRotX, 0, base.rightLegRotZ);
    skeleton.leftKnee.rotation.x = base.leftKneeRotX;
    skeleton.rightKnee.rotation.x = base.rightKneeRotX;
  };

  const syncFlagVisibility = (): void => {
    const show = showDecorations && hasFlag && !isKO;
    flagMount.visible = show;
    holoAura.visible = show;
  };

  const syncReadyIndicator = (): void => {
    if (!showDecorations) {
      readyPip.visible = false;
      baseRing.visible = false;
      holoTickRing.visible = false;
      facingGroup.visible = false;
      return;
    }

    if (isKO || isKnockedDown || actionStatus === 'EXHAUSTED') {
      readyPip.visible = false;
    } else {
      readyPip.visible = true;
      const pipColor = actionStatus === 'PARTIAL' ? ARENA_COLORS.amberWarn : palette.neon;
      readyPipMat.color.setHex(pipColor);
      readyPipMat.emissive.setHex(pipColor);
    }
    const ringHex =
      actionStatus === 'EXHAUSTED'
        ? 0x4b5c78
        : actionStatus === 'PARTIAL'
          ? ARENA_COLORS.amberWarn
          : palette.neon;
    baseRingMat.color.setHex(ringHex);
    baseRingMat.opacity = actionStatus === 'EXHAUSTED' ? 0.28 : 0.86;
    holoTickMat.color.setHex(ringHex);
    holoTickMat.opacity = actionStatus === 'EXHAUSTED' ? 0.16 : 0.48;
    facingMat.color.setHex(ringHex);
    facingMat.emissive.setHex(ringHex);
  };

  const applyImmediateKnockdownPose = (down: boolean): void => {
    rig.rotation.x = down ? -Math.PI * 0.45 : 0;
    rig.position.y = down ? 0.14 : 0;
    if (down) {
      skeleton.leftArm.rotation.z = -0.72;
      skeleton.rightArm.rotation.z = 0.72;
      skeleton.leftArm.rotation.x = -0.42;
      skeleton.rightArm.rotation.x = -0.42;
      skeleton.leftElbow.rotation.x = -0.25;
      skeleton.rightElbow.rotation.x = -0.25;
      skeleton.leftLeg.rotation.z = -0.18;
      skeleton.rightLeg.rotation.z = 0.18;
      skeleton.leftKnee.rotation.x = 0.28;
      skeleton.rightKnee.rotation.x = 0.18;
      skeleton.head.rotation.x = 0.22;
    } else {
      resetLimbsToBasePose();
    }
  };

  const setGridPosition = (coord: GridCoord, elevation: TileData['elevation']): void => {
    const world = gridToWorld(coord, elevation, 0);
    root.position.copy(world);
    root.userData.coord = { x: coord.x, z: coord.z };
    pickProxy.userData.coord = { x: coord.x, z: coord.z };
  };

  const setFacingDirection = (dx: number, dz: number): void => {
    if (dx === 0 && dz === 0) return;
    rig.rotation.y = Math.atan2(dx, dz);
  };

  if (options.coord) {
    setGridPosition(options.coord, options.elevation ?? 0);
  }
  setFacingDirection(team === 'PLAYER' ? 1 : -1, 0);
  syncFlagVisibility();
  syncReadyIndicator();
  applyImmediateKnockdownPose(isKnockedDown);
  root.visible = !isKO;

  const pushTween = (
    channel: TweenChannel,
    duration: number,
    onUpdate: (t: number) => void,
    onComplete?: () => void,
  ): void => {
    activeTweens.push({
      channel,
      elapsed: 0,
      duration: Math.max(duration, 0.01),
      onUpdate,
      onComplete,
    });
  };

  return {
    root,
    pickTarget: pickProxy,
    classId,
    athleteId: options.athleteId,
    team,
    setGridPosition,
    setFacingDirection,
    setSelected: (selected) => {
      isSelected = selected;
      selectionRing.visible = showDecorations && selected && !isKO;
    },
    setHasFlag: (carrying) => {
      hasFlag = carrying;
      syncFlagVisibility();
    },
    setKnockedDown: (down, immediate = false) => {
      if (isKnockedDown === down && !immediate) return;
      isKnockedDown = down;
      syncReadyIndicator();
      cancelChannelTweens('pose');
      if (immediate) {
        applyImmediateKnockdownPose(down);
        return;
      }

      const startRotX = rig.rotation.x;
      const endRotX = down ? -Math.PI * 0.45 : 0;
      const startY = rig.position.y;
      const endY = down ? 0.14 : 0;

      const startLArmZ = skeleton.leftArm.rotation.z;
      const startRArmZ = skeleton.rightArm.rotation.z;
      const startLArmX = skeleton.leftArm.rotation.x;
      const startRArmX = skeleton.rightArm.rotation.x;
      const startLLegZ = skeleton.leftLeg.rotation.z;
      const startRLegZ = skeleton.rightLeg.rotation.z;

      const endLArmZ = down ? -0.68 : base.leftArmRotZ;
      const endRArmZ = down ? 0.68 : base.rightArmRotZ;
      const endLArmX = down ? -0.45 : base.leftArmRotX;
      const endRArmX = down ? -0.45 : base.rightArmRotX;
      const endLLegZ = down ? -0.18 : 0;
      const endRLegZ = down ? 0.18 : 0;

      pushTween(
        'pose',
        0.28,
        (rawT) => {
          const t = 1 - Math.pow(1 - rawT, 3);
          rig.rotation.x = THREE.MathUtils.lerp(startRotX, endRotX, t);
          rig.position.y = THREE.MathUtils.lerp(startY, endY, t);
          skeleton.leftArm.rotation.z = THREE.MathUtils.lerp(startLArmZ, endLArmZ, t);
          skeleton.rightArm.rotation.z = THREE.MathUtils.lerp(startRArmZ, endRArmZ, t);
          skeleton.leftArm.rotation.x = THREE.MathUtils.lerp(startLArmX, endLArmX, t);
          skeleton.rightArm.rotation.x = THREE.MathUtils.lerp(startRArmX, endRArmX, t);
          skeleton.leftLeg.rotation.z = THREE.MathUtils.lerp(startLLegZ, endLLegZ, t);
          skeleton.rightLeg.rotation.z = THREE.MathUtils.lerp(startRLegZ, endRLegZ, t);
        },
        () => {
          if (!down && !hasTweenOnChannel('move')) resetLimbsToBasePose();
        },
      );
    },
    setActionStatus: (status) => {
      actionStatus = status;
      isExhausted = status === 'EXHAUSTED';
      syncReadyIndicator();
    },
    setExhausted: (exhausted) => {
      actionStatus = exhausted ? 'EXHAUSTED' : 'READY';
      isExhausted = exhausted;
      syncReadyIndicator();
    },
    setKO: (ko) => {
      isKO = ko;
      root.visible = !ko;
      selectionRing.visible = showDecorations && isSelected && !ko;
      syncFlagVisibility();
      syncReadyIndicator();
    },
    playMovePath: (origin, originElevation, steps, onComplete) => {
      cancelMoveQueue();
      cancelChannelTweens('move');
      moveCompleteCallback = onComplete;

      if (steps.length === 0) {
        onComplete?.();
        return;
      }

      let prevPos = gridToWorld(origin, originElevation, 0);
      let prevElev = originElevation;

      for (const step of steps) {
        const nextPos = gridToWorld(step.coord, step.elevation, 0);
        const elevDelta = Math.abs(step.elevation - prevElev);
        const isWarp = step.moveKind === 'WARP_CONDUIT';
        const isJump = step.moveKind === 'JUMP_PAD';
        const arcHeight = isJump
          ? 1.05 + elevDelta * 0.2
          : isWarp
            ? 0
            : elevDelta > 0
              ? 0.32 + elevDelta * 0.16
              : 0.08;
        const duration = isJump ? 0.34 : isWarp ? 0.2 : 0.18 + elevDelta * 0.04;

        moveQueue.push({
          from: prevPos,
          to: nextPos,
          duration,
          arcHeight,
          isWarp,
        });
        prevPos = nextPos;
        prevElev = step.elevation;
      }
    },
    playLeapTo: (fromWorld, toWorld, arcHeight = 1.05, duration = 0.34, onComplete) => {
      cancelMoveQueue();
      cancelChannelTweens('move');
      cancelChannelTweens('pose');
      root.position.copy(fromWorld);
      setFacingDirection(toWorld.x - fromWorld.x, toWorld.z - fromWorld.z);
      pushTween(
        'move',
        duration,
        (t) => {
          const arc = Math.sin(t * Math.PI);
          root.position.lerpVectors(fromWorld, toWorld, t);
          root.position.y += arc * arcHeight;
          skeleton.torso.rotation.x = base.torsoRotX + arc * 0.36;
          skeleton.leftArm.rotation.x = base.leftArmRotX - arc * 0.95;
          skeleton.rightArm.rotation.x = base.rightArmRotX - arc * 0.95;
          skeleton.leftElbow.rotation.x = base.leftElbowRotX - arc * 0.35;
          skeleton.rightElbow.rotation.x = base.rightElbowRotX - arc * 0.35;
          skeleton.leftLeg.rotation.x = base.leftLegRotX - arc * 0.45;
          skeleton.leftKnee.rotation.x = base.leftKneeRotX + arc * 0.65;
          skeleton.rightLeg.rotation.x = base.rightLegRotX + arc * 0.35;
          skeleton.rightKnee.rotation.x = base.rightKneeRotX + arc * 0.4;
        },
        () => {
          if (!isKnockedDown && !hasTweenOnChannel('pose')) resetLimbsToBasePose();
          onComplete?.();
        },
      );
    },
    playStrike: (targetWorldPos, onComplete) => {
      cancelChannelTweens('pose');
      const originPos = root.position.clone();
      const dx = targetWorldPos.x - originPos.x;
      const dz = targetWorldPos.z - originPos.z;
      setFacingDirection(dx, dz);

      const dir = new THREE.Vector3(dx, 0, dz);
      if (dir.lengthSq() > 1e-5) {
        dir.normalize().multiplyScalar(0.32);
      }

      pushTween(
        'pose',
        0.3,
        (t) => {
          let punch = 0;
          let windup = 0;
          if (t < 0.3) {
            windup = t / 0.3;
          } else if (t < 0.55) {
            const p = (t - 0.3) / 0.25;
            windup = 1 - p;
            punch = p;
          } else {
            punch = 1 - (t - 0.55) / 0.45;
          }

          skeleton.pelvis.position.set(dir.x * punch, base.pelvisY - punch * 0.025, dir.z * punch);
          skeleton.pelvis.rotation.y = base.pelvisRotY + windup * -0.28 + punch * 0.32;
          skeleton.torso.rotation.x = base.torsoRotX - windup * 0.2 + punch * 0.38;
          skeleton.torso.rotation.y = base.torsoRotY + windup * -0.42 + punch * 0.52;
          skeleton.rightArm.rotation.x = base.rightArmRotX - windup * 0.85 - punch * 1.18;
          skeleton.rightElbow.rotation.x = base.rightElbowRotX + punch * 0.48 - windup * 0.22;
          skeleton.leftArm.rotation.x = base.leftArmRotX + punch * 0.52;
          skeleton.leftElbow.rotation.x = base.leftElbowRotX - windup * 0.2;
          skeleton.leftLeg.rotation.x = base.leftLegRotX - punch * 0.32;
          skeleton.leftKnee.rotation.x = base.leftKneeRotX + punch * 0.3;
          skeleton.rightLeg.rotation.x = base.rightLegRotX + punch * 0.28;
        },
        () => {
          skeleton.pelvis.position.set(0, base.pelvisY, 0);
          if (!isKnockedDown && !hasTweenOnChannel('move')) resetLimbsToBasePose();
          onComplete?.();
        },
      );
    },
    playHitKnockback: (toWorldPos, fallArc = 0.22, onComplete) => {
      cancelMoveQueue();
      cancelChannelTweens('move');
      const fromPos = root.position.clone();
      pushTween(
        'move',
        0.3,
        (rawT) => {
          const eased = 1 - Math.pow(1 - rawT, 2);
          const arc = Math.sin(rawT * Math.PI);
          root.position.lerpVectors(fromPos, toWorldPos, eased);
          root.position.y += arc * fallArc;
          if (!hasTweenOnChannel('pose')) {
            skeleton.torso.rotation.x = base.torsoRotX - arc * 0.35;
            skeleton.torso.rotation.z = Math.sin(rawT * Math.PI * 3) * 0.14;
            skeleton.leftArm.rotation.z = base.leftArmRotZ - arc * 0.6;
            skeleton.rightArm.rotation.z = base.rightArmRotZ + arc * 0.6;
          }
        },
        () => {
          if (!isKnockedDown && !hasTweenOnChannel('pose')) resetLimbsToBasePose();
          onComplete?.();
        },
      );
    },
    playAbilityCast: (targetWorldPos, onComplete) => {
      cancelChannelTweens('pose');
      if (targetWorldPos) {
        const dx = targetWorldPos.x - root.position.x;
        const dz = targetWorldPos.z - root.position.z;
        if (dx * dx + dz * dz > 1e-4) {
          setFacingDirection(dx, dz);
        }
      }
      pushTween(
        'pose',
        0.44,
        (t) => {
          const flare = Math.sin(t * Math.PI);
          skeleton.pelvis.position.y = base.pelvisY + flare * 0.075;
          skeleton.torso.rotation.x = base.torsoRotX - flare * 0.18;
          skeleton.head.rotation.x = base.headRotX - flare * 0.2;
          skeleton.leftArm.rotation.x = base.leftArmRotX - flare * 0.92;
          skeleton.leftArm.rotation.z = base.leftArmRotZ - flare * 0.48;
          skeleton.leftElbow.rotation.x = base.leftElbowRotX + flare * 0.32;
          skeleton.rightArm.rotation.x = base.rightArmRotX - flare * 1.12;
          skeleton.rightArm.rotation.z = base.rightArmRotZ + flare * 0.48;
          skeleton.rightElbow.rotation.x = base.rightElbowRotX + flare * 0.38;
          skeleton.teamNeonMat.emissiveIntensity = 2.15 + flare * 1.85;
          skeleton.accentMat.emissiveIntensity = 1.75 + flare * 1.65;
          skeleton.visorMat.emissiveIntensity = 2.75 + flare * 1.75;
          skeleton.bladeMat.emissiveIntensity = 2.6 + flare * 1.9;
        },
        () => {
          resetCastGlow();
          if (!isKnockedDown && !hasTweenOnChannel('move')) resetLimbsToBasePose();
          onComplete?.();
        },
      );
    },
    update: (deltaSeconds, elapsedSeconds) => {
      if (isKO) return;

      // 1. Avanzamento percorso passo-passo
      if (!currentMoveSegment && moveQueue.length > 0) {
        const nextSeg = moveQueue.shift()!;
        currentMoveSegment = { segment: nextSeg, elapsed: 0 };
        setFacingDirection(
          nextSeg.to.x - nextSeg.from.x,
          nextSeg.to.z - nextSeg.from.z,
        );
      }

      const isMoving = Boolean(currentMoveSegment && !currentMoveSegment.segment.isWarp);
      if (currentMoveSegment) {
        currentMoveSegment.elapsed += deltaSeconds;
        const { segment } = currentMoveSegment;
        const rawT = Math.min(currentMoveSegment.elapsed / segment.duration, 1);

        if (segment.isWarp) {
          if (rawT < 0.5) {
            root.position.copy(segment.from);
            rig.scale.setScalar(Math.max(0.05, 1 - rawT * 2));
          } else {
            root.position.copy(segment.to);
            rig.scale.setScalar(Math.max(0.05, (rawT - 0.5) * 2));
          }
        } else {
          root.position.lerpVectors(segment.from, segment.to, rawT);
          root.position.y += Math.sin(rawT * Math.PI) * segment.arcHeight;
        }

        if (rawT >= 1) {
          root.position.copy(segment.to);
          rig.scale.setScalar(1);
          currentMoveSegment = null;
          if (moveQueue.length === 0) {
            const cb = moveCompleteCallback;
            moveCompleteCallback = undefined;
            cb?.();
          }
        }
      }

      // 2. Tween attivi
      for (let i = activeTweens.length - 1; i >= 0; i--) {
        const tween = activeTweens[i]!;
        tween.elapsed += deltaSeconds;
        const t = Math.min(tween.elapsed / tween.duration, 1);
        tween.onUpdate(t);
        if (t >= 1) {
          activeTweens.splice(i, 1);
          tween.onComplete?.();
        }
      }

      // 3. Animazioni procedurali articolate (Corsa + Idle + Rig dorsale)
      const targetBlend = isMoving ? 1 : 0;
      runBlend = THREE.MathUtils.lerp(runBlend, targetBlend, Math.min(1, deltaSeconds * 14));
      if (isMoving || runBlend > 0.02) {
        runCyclePhase += deltaSeconds * 15;
      }

      if (!isKnockedDown && !hasTweenOnChannel('pose') && !hasTweenOnChannel('move')) {
        const breathSpeed = isExhausted ? 1.6 : 2.85;
        const breathAmp = isExhausted ? 0.01 : 0.022;
        const breath = Math.sin(elapsedSeconds * breathSpeed);

        const stride = Math.sin(runCyclePhase);
        const strideCos = Math.cos(runCyclePhase);
        const bounce = Math.abs(stride) * 0.036 * runBlend;

        skeleton.pelvis.position.y = base.pelvisY + breath * breathAmp * (1 - runBlend) + bounce;
        skeleton.pelvis.rotation.x = base.pelvisRotX + runBlend * 0.16;
        skeleton.pelvis.rotation.y =
          base.pelvisRotY * (1 - runBlend) + stride * -0.1 * runBlend;

        skeleton.torso.rotation.x =
          base.torsoRotX + runBlend * 0.24 + breath * 0.028 * (1 - runBlend);
        skeleton.torso.rotation.y =
          base.torsoRotY * (1 - runBlend) + stride * 0.18 * runBlend;
        skeleton.torso.rotation.z =
          base.torsoRotZ * (1 - runBlend) + strideCos * 0.045 * runBlend;

        skeleton.head.rotation.y =
          base.headRotY * (1 - runBlend) + Math.sin(elapsedSeconds * 1.15) * 0.09 * (1 - runBlend);
        skeleton.head.rotation.x = base.headRotX - runBlend * 0.16;

        // Gambe e ginocchia alternate in corsa + leggera molleggiatura idle
        const idleKneePulse = breath * 0.035 * (1 - runBlend);
        skeleton.leftLeg.rotation.x =
          base.leftLegRotX * (1 - runBlend) + stride * 0.68 * runBlend;
        skeleton.rightLeg.rotation.x =
          base.rightLegRotX * (1 - runBlend) - stride * 0.68 * runBlend;

        skeleton.leftKnee.rotation.x =
          base.leftKneeRotX * (1 - runBlend) +
          idleKneePulse +
          Math.max(0, -stride + 0.35) * 0.62 * runBlend;
        skeleton.rightKnee.rotation.x =
          base.rightKneeRotX * (1 - runBlend) +
          idleKneePulse +
          Math.max(0, stride + 0.35) * 0.62 * runBlend;

        // Braccia e gomiti con swing energetico opposto alle gambe
        const idleArmSway = Math.sin(elapsedSeconds * breathSpeed + 0.5) * 0.055 * (1 - runBlend);
        skeleton.leftArm.rotation.x =
          base.leftArmRotX - stride * 0.6 * runBlend + idleArmSway;
        skeleton.rightArm.rotation.x =
          base.rightArmRotX + stride * 0.6 * runBlend - idleArmSway;
        skeleton.leftElbow.rotation.x =
          base.leftElbowRotX - (Math.max(0, -stride) * 0.38 + 0.16) * runBlend;
        skeleton.rightElbow.rotation.x =
          base.rightElbowRotX - (Math.max(0, stride) * 0.38 + 0.16) * runBlend;

        for (const updater of skeleton.ambientUpdaters) {
          updater(elapsedSeconds, isMoving);
        }
      }

      // 4. Decorazioni tattiche
      if (showDecorations) {
        if (readyPip.visible) {
          readyPip.rotation.y = elapsedSeconds * 2.6;
          readyPip.position.y = 1.28 + Math.sin(elapsedSeconds * 4.0) * 0.04;
        }
        if (holoTickRing.visible) {
          holoTickRing.rotation.z = elapsedSeconds * 0.35;
        }
        if (isSelected) {
          selectionRing.scale.setScalar(1 + Math.sin(elapsedSeconds * 5.2) * 0.06);
        }
        if (hasFlag) {
          holoAura.scale.setScalar(1 + Math.sin(elapsedSeconds * 4.5) * 0.08);
          holoBanner.rotation.y = Math.sin(elapsedSeconds * 4.2) * 0.16;
        }
      }
    },
    dispose: () => {
      activeTweens.length = 0;
      moveQueue.length = 0;
      currentMoveSegment = null;
      moveCompleteCallback = undefined;
      for (const g of geoms) g.dispose();
      for (const m of mats) m.dispose();
    },
  };
}

export function getUnitWorldSurfaceY(elevation: TileData['elevation']): number {
  return getTileSurfaceY(elevation);
}

/**
 * Crea la silhouette olografica semitrasparente per l'abilità Mirage Decoy.
 */
export function createMirageDecoyMesh(team: TeamId): DecoyVisualHandle {
  const root = new THREE.Group();
  root.name = `mirage-decoy-${team.toLowerCase()}`;
  const color = team === 'PLAYER' ? ARENA_COLORS.playerNeon : ARENA_COLORS.aiNeon;

  const geoms: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];

  const ringGeo = new THREE.RingGeometry(0.3, 0.39, 24).rotateX(-Math.PI / 2);
  const bodyGeo = new THREE.CapsuleGeometry(0.14, 0.44, 6, 10);
  const headGeo = new THREE.OctahedronGeometry(0.14, 0);
  const bladeGeo = new THREE.BoxGeometry(0.05, 0.38, 0.11);
  geoms.push(ringGeo, bodyGeo, headGeo, bladeGeo);

  const ringMat = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0.68,
    side: THREE.DoubleSide,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  const holoMat = new THREE.MeshPhysicalMaterial({
    color,
    emissive: color,
    emissiveMap: getProceduralTextures().arcaneEmissive,
    emissiveIntensity: 2.15,
    transparent: true,
    opacity: 0.5,
    roughness: 0.18,
    clearcoat: 0.6,
  });
  const wireMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.32,
    wireframe: true,
  });
  mats.push(ringMat, holoMat, wireMat);

  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.position.y = 0.026;
  root.add(ring);

  const figure = new THREE.Group();
  root.add(figure);

  const body = new THREE.Mesh(bodyGeo, holoMat);
  body.position.y = 0.42;
  figure.add(body);

  const bodyWire = new THREE.Mesh(bodyGeo, wireMat);
  bodyWire.position.y = 0.42;
  bodyWire.scale.setScalar(1.03);
  figure.add(bodyWire);

  const head = new THREE.Mesh(headGeo, holoMat);
  head.position.y = 0.92;
  figure.add(head);

  const finL = new THREE.Mesh(bladeGeo, holoMat);
  finL.position.set(-0.22, 0.56, 0);
  finL.rotation.z = 0.22;
  figure.add(finL);

  const finR = new THREE.Mesh(bladeGeo, holoMat);
  finR.position.set(0.22, 0.56, 0);
  finR.rotation.z = -0.22;
  figure.add(finR);

  return {
    root,
    setGridPosition: (coord, elevation) => {
      root.position.copy(gridToWorld(coord, elevation, 0));
      root.userData.coord = { x: coord.x, z: coord.z };
    },
    update: (elapsed) => {
      const flicker = 0.38 + Math.sin(elapsed * 11) * 0.09 + Math.sin(elapsed * 23) * 0.05;
      holoMat.opacity = flicker;
      figure.position.y = Math.sin(elapsed * 3.5) * 0.04;
      figure.rotation.y = elapsed * 0.9;
      ring.scale.setScalar(1 + Math.sin(elapsed * 4.5) * 0.06);
    },
    dispose: () => {
      for (const g of geoms) g.dispose();
      for (const m of mats) m.dispose();
    },
  };
}
