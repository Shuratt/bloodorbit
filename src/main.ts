import * as THREE from 'three';
import './style.css';
import { AITurnController } from './ai';
import {
  ArenaView,
  type DisplacementPreviewEntry,
  type ReachableTileInfo,
  coordKey,
  findPath,
  getDeployableTiles,
  getTile,
  gridToWorld,
  hasLineOfSight,
} from './board';
import { RaycasterManager, SceneManager, SoundEngine } from './core';
import { VFXManager } from './vfx';
import {
  type DecoyVisualHandle,
  type FlagVisualHandle,
  type UnitActionStatus,
  type UnitVisualHandle,
  createFlagMesh,
  createMirageDecoyMesh,
  createUnitMesh,
  disposeProceduralTextures,
  getClassDefinition,
  getProceduralTextures,
} from './entities';
import {
  buildOccupiedCoordsSet,
  evaluateFlagPass,
  getEffectiveFor,
  getEffectivePlasmaDamage,
  getTackleZoneTiles,
  getUnitAt,
  getUnitById,
  hasPassive,
  isUnitOnField,
  previewAbility,
  previewBlock,
  previewPush,
} from './rules';
import { getUnitActiveAbility } from './entities';
import { type MatchAnimationEvent, MatchManager } from './state';
import type { GridCoord, TeamId } from './types/game';
import {
  DraftOverlay,
  MainMenuOverlay,
  MatchHud,
  SmartTooltipManager,
  WorldOverlays,
  buildAbilityTooltip,
  buildAthleteTemplateTooltip,
  buildControlTooltip,
  buildCoreActionTooltip,
  buildFlagStatusTooltip,
  buildPassiveTooltip,
  buildSpecialZoneTooltip,
  buildStatTooltip,
  buildUnitInstanceTooltip,
  buildWorldTargetTooltip,
  hexToCss,
} from './ui';
import { getRosterTemplateById, getUnitPassive } from './entities';
import type { SpecialZoneType } from './types/game';

function bootstrap(): () => void {
  const app = document.getElementById('app');
  if (!app) {
    throw new Error('Elemento #app non trovato nel DOM');
  }

  const manager = new MatchManager();
  const soundEngine = new SoundEngine();

  const AUTO_CAM_STORAGE_KEY = 'bloodorbit.camera.auto';
  const SIGNATURE_CAM_ABILITIES = new Set([
    'sky_dive_tackle',
    'hydraulic_slam',
    'mag_cannon_pass',
    'phase_swap',
    'seismic_stomp',
  ]);
  const readAutoCamFromStorage = (): boolean => {
    try {
      const raw = window.localStorage.getItem(AUTO_CAM_STORAGE_KEY);
      if (raw === null) return true;
      return raw !== '0' && raw !== 'false';
    } catch {
      return true;
    }
  };
  let autoCameraEnabled = readAutoCamFromStorage();
  const toggleAutoCamera = (): void => {
    autoCameraEnabled = !autoCameraEnabled;
    try {
      window.localStorage.setItem(AUTO_CAM_STORAGE_KEY, autoCameraEnabled ? '1' : '0');
    } catch {
      // Ignora errori storage
    }
    matchHud.setAutoCameraEnabled(autoCameraEnabled);
    soundEngine.playUiClick();
  };
  const toggleMute = (): void => {
    soundEngine.toggleMute();
  };

  const unitVisuals = new Map<string, UnitVisualHandle>();
  const decoyVisuals = new Map<string, DecoyVisualHandle>();
  const animatingUnitIds = new Set<string>();
  const unitAnimCounts = new Map<string, number>();
  const pendingAbilityImpacts = new Map<string, Array<() => void>>();
  const pendingTimers = new Set<number>();
  let idleCheckRafId: number | null = null;
  let aiRunSeq = 0;

  const clearPendingTimers = (): void => {
    for (const tid of pendingTimers) {
      window.clearTimeout(tid);
    }
    pendingTimers.clear();
  };

  const beginUnitAnim = (unitId: string): (() => void) => {
    unitAnimCounts.set(unitId, (unitAnimCounts.get(unitId) ?? 0) + 1);
    animatingUnitIds.add(unitId);
    let finished = false;
    return () => {
      if (finished) return;
      finished = true;
      const next = (unitAnimCounts.get(unitId) ?? 1) - 1;
      if (next <= 0) {
        unitAnimCounts.delete(unitId);
        animatingUnitIds.delete(unitId);
        syncUnitVisuals();
        syncFlagVisuals();
      } else {
        unitAnimCounts.set(unitId, next);
      }
    };
  };

  const vfxManager = new VFXManager({
    overlayContainer: app,
  });

  const waitForAnimationsIdle = (): Promise<void> => {
    if (animatingUnitIds.size === 0 && !vfxManager.hasActiveBlockingEffects()) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const startedAt = performance.now();
      const check = () => {
        idleCheckRafId = null;
        const phase = manager.getState().phase;
        if (
          (animatingUnitIds.size === 0 && !vfxManager.hasActiveBlockingEffects()) ||
          phase !== 'AI_TURN' ||
          performance.now() - startedAt > 4000
        ) {
          resolve();
          return;
        }
        idleCheckRafId = window.requestAnimationFrame(check);
      };
      idleCheckRafId = window.requestAnimationFrame(check);
    });
  };

  manager.setWaitBeforeAutoEnd(() => vfxManager.whenIdle(1200));

  const aiController = new AITurnController({
    stepDelayMs: 500,
    waitForIdle: waitForAnimationsIdle,
  });

  const sceneManager = new SceneManager({
    container: app,
    defaultTarget: new THREE.Vector3(0, 0.35, 0),
    defaultCameraPosition: new THREE.Vector3(0, 15.2, 16.4),
  });
  vfxManager.setCameraShakeCallback((intensity, duration) => {
    sceneManager.addCameraShake(intensity, duration);
  });

  const arenaView = new ArenaView(manager.getState().board, {
    initialGridVisible: true,
  });
  sceneManager.scene.add(arenaView.root);

  const entitiesGroup = new THREE.Group();
  entitiesGroup.name = 'match-entities';
  sceneManager.scene.add(entitiesGroup);

  sceneManager.scene.add(vfxManager.root);

  const flagVisuals: Record<TeamId, FlagVisualHandle> = {
    PLAYER: createFlagMesh('PLAYER'),
    AI: createFlagMesh('AI'),
  };
  entitiesGroup.add(flagVisuals.PLAYER.root, flagVisuals.AI.root);

  const raycaster = new RaycasterManager({
    camera: sceneManager.camera,
    domElement: sceneManager.renderer.domElement,
  });

  const mainMenuOverlay = new MainMenuOverlay(app, manager, {
    onToggleMute: toggleMute,
    initialMuted: soundEngine.isMuted(),
  });
  const draftOverlay = new DraftOverlay(app, manager);
  const worldOverlays = new WorldOverlays(app, manager, sceneManager.camera);
  const tooltipManager = new SmartTooltipManager(app);

  const SPECIAL_ZONE_KEYS = new Set<string>([
    'ROLLER_BOOST',
    'WARP_CONDUIT',
    'JUMP_PAD',
    'PLASMA_HAZARD',
    'ARCANE_NODE',
  ]);

  const unsubTooltipResolver = tooltipManager.registerDomResolver((el) => {
    const kind = el.dataset.ttKind;
    const state = manager.getState();

    if (kind === 'athlete') {
      const id = el.dataset.ttAthlete;
      const athlete = id ? getRosterTemplateById(id) : null;
      return athlete ? buildAthleteTemplateTooltip(athlete) : null;
    }

    if (kind === 'unit') {
      const id = el.dataset.ttUnit;
      const unit = id ? getUnitById(state.units, id) : null;
      return unit ? buildUnitInstanceTooltip(unit, state) : null;
    }

    if (kind === 'ability') {
      if (el.dataset.ttAthlete) {
        const athlete = getRosterTemplateById(el.dataset.ttAthlete);
        if (!athlete) return null;
        const def = getClassDefinition(athlete.classId);
        const ab = athlete.abilities[0] ?? def.activeAbility;
        return buildAbilityTooltip(ab, {
          accent: hexToCss(def.accentColorHex),
          idPrefix: `ab-${athlete.id}`,
        });
      }
      if (el.dataset.ttUnit) {
        const unit = getUnitById(state.units, el.dataset.ttUnit);
        if (!unit) return null;
        const def = getClassDefinition(unit.classId);
        const ab = getUnitActiveAbility(unit);
        return buildAbilityTooltip(ab, {
          accent: hexToCss(def.accentColorHex),
          currentCooldown: unit.cooldowns[ab.id] ?? 0,
          idPrefix: `ab-u-${unit.id}`,
        });
      }
      return null;
    }

    if (kind === 'passive') {
      if (el.dataset.ttAthlete) {
        const athlete = getRosterTemplateById(el.dataset.ttAthlete);
        return athlete ? buildPassiveTooltip(athlete.passive, `pas-${athlete.id}`) : null;
      }
      if (el.dataset.ttUnit) {
        const unit = getUnitById(state.units, el.dataset.ttUnit);
        return unit ? buildPassiveTooltip(getUnitPassive(unit), `pas-u-${unit.id}`) : null;
      }
      return null;
    }

    if (kind === 'action') {
      const actionId = el.dataset.ttAction;
      return actionId ? buildCoreActionTooltip(actionId) : null;
    }

    if (kind === 'stat') {
      const statKey = el.dataset.ttStat;
      return statKey ? buildStatTooltip(statKey) : null;
    }

    if (kind === 'zone') {
      const zoneKey = el.dataset.ttZone;
      if (zoneKey && SPECIAL_ZONE_KEYS.has(zoneKey)) {
        return buildSpecialZoneTooltip(zoneKey as SpecialZoneType, {
          isOverdrive: state.isOverdriveActive,
        });
      }
      return null;
    }

    if (kind === 'control') {
      const ctrlId = el.dataset.ttControl;
      return ctrlId ? buildControlTooltip(ctrlId) : null;
    }

    if (kind === 'flag') {
      const team = el.dataset.ttFlag === 'AI' ? 'AI' : el.dataset.ttFlag === 'PLAYER' ? 'PLAYER' : null;
      return team ? buildFlagStatusTooltip(state.flags[team], state) : null;
    }

    return null;
  });

  const syncWorldTooltip = (coord: GridCoord | null): void => {
    const state = manager.getState();
    if (!coord || state.phase === 'MAIN_MENU' || state.phase === 'DRAFT') {
      tooltipManager.setWorldTarget(null);
      return;
    }
    const payload = buildWorldTargetTooltip(coord, state, (unit) =>
      state.phase !== 'DEPLOYMENT' || unit.team === 'AI' || manager.isUnitDeployed(unit.id),
    );
    tooltipManager.setWorldTarget(payload);
  };
  let tackleZonesVisible = false;
  const toggleTackleZones = (): void => {
    tackleZonesVisible = !tackleZonesVisible;
    matchHud.setTackleZonesVisible(tackleZonesVisible);
    syncBoardHighlights();
  };

  const matchHud = new MatchHud(app, manager, {
    onToggleGrid: () => arenaView.toggleGrid(),
    onResetCamera: () => sceneManager.resetCamera(),
    onToggleTackleZones: toggleTackleZones,
    onToggleMute: toggleMute,
    onToggleAutoCamera: toggleAutoCamera,
    initialMuted: soundEngine.isMuted(),
    initialAutoCameraEnabled: autoCameraEnabled,
  });

  const unsubSoundSettings = soundEngine.onChange((settings) => {
    mainMenuOverlay.setMuted(settings.muted);
    matchHud.setMuted(settings.muted);
  });

  const handleUiClickAudio = (event: MouseEvent): void => {
    const target = event.target as HTMLElement | null;
    if (!target) return;
    if (target.closest('[data-hud-util="mute"], [data-menu-action="toggle-mute"]')) {
      return;
    }
    if (target.closest('[data-cancel-mode]')) {
      soundEngine.playUiCancel();
      return;
    }
    if (target.closest('[data-cmd-mode]')) {
      soundEngine.playUiArm();
      return;
    }
    if (target.closest('[data-codex-tab], [data-role-filter], [data-tectonic]')) {
      soundEngine.playUiTab();
      return;
    }
    if (target.closest('.hud-btn--primary, .menu-btn--primary, [data-deploy-action="start"], [data-modal-action]')) {
      soundEngine.playUiConfirm();
      return;
    }
    if (target.closest('button, .quick-roster__pill, .bench-unit')) {
      soundEngine.playUiClick();
    }
  };
  app.addEventListener('click', handleUiClickAudio);

  // Diorama 3D vivo per la schermata MAIN_MENU (atleti in posa + particelle fluttuanti)
  const menuDioramaGroup = new THREE.Group();
  menuDioramaGroup.name = 'main-menu-diorama';
  sceneManager.scene.add(menuDioramaGroup);

  const menuPosedHandles: UnitVisualHandle[] = [];
  const menuShowcaseSpecs: Array<{
    athleteId: string;
    classId: Parameters<typeof createUnitMesh>[0];
    team: TeamId;
    coord: GridCoord;
    facing: [number, number];
  }> = [
    { athleteId: 'striker_kaelen_volt', classId: 'NEON_ELF_STRIKER', team: 'PLAYER', coord: { x: 5, z: 3 }, facing: [1, 0.25] },
    { athleteId: 'enforcer_krag_piston', classId: 'CYBER_ORC_ENFORCER', team: 'PLAYER', coord: { x: 6, z: 5 }, facing: [1, 0] },
    { athleteId: 'blitzer_freya_apex', classId: 'VALKYRIE_JET_BLITZER', team: 'PLAYER', coord: { x: 4, z: 7 }, facing: [1, -0.3] },
    { athleteId: 'warden_bram_anvil', classId: 'CHROME_DWARF_WARDEN', team: 'AI', coord: { x: 10, z: 4 }, facing: [-1, 0.2] },
    { athleteId: 'enforcer_vexx_gore', classId: 'CYBER_ORC_ENFORCER', team: 'AI', coord: { x: 9, z: 6 }, facing: [-1, 0] },
    { athleteId: 'qb_mox_sprocket', classId: 'SYNTH_GOBLIN_QB', team: 'AI', coord: { x: 11, z: 2 }, facing: [-1, 0.4] },
  ];

  const initialBoard = manager.getState().board;
  for (const spec of menuShowcaseSpecs) {
    const tile = getTile(initialBoard, spec.coord);
    const elev = tile?.elevation ?? 0;
    const handle = createUnitMesh(spec.classId, spec.team, {
      athleteId: spec.athleteId,
      coord: spec.coord,
      elevation: elev,
      showTacticalDecorations: false,
    });
    handle.setFacingDirection(spec.facing[0], spec.facing[1]);
    menuPosedHandles.push(handle);
    menuDioramaGroup.add(handle.root);
  }

  // Particelle atmosferiche neon fluttuanti sopra l'arena
  const particleCount = 180;
  const particlePositions = new Float32Array(particleCount * 3);
  const particleColors = new Float32Array(particleCount * 3);
  const particlePhases = new Float32Array(particleCount);
  const cyanCol = new THREE.Color(0x00f0ff);
  const crimsonCol = new THREE.Color(0xff2d55);
  const violetCol = new THREE.Color(0xb84dff);
  for (let i = 0; i < particleCount; i++) {
    const px = (Math.random() - 0.5) * 26;
    const py = 0.6 + Math.random() * 8.5;
    const pz = (Math.random() - 0.5) * 18;
    particlePositions[i * 3] = px;
    particlePositions[i * 3 + 1] = py;
    particlePositions[i * 3 + 2] = pz;
    particlePhases[i] = Math.random() * Math.PI * 2;
    const pick = i % 3 === 0 ? cyanCol : i % 3 === 1 ? crimsonCol : violetCol;
    particleColors[i * 3] = pick.r;
    particleColors[i * 3 + 1] = pick.g;
    particleColors[i * 3 + 2] = pick.b;
  }
  const ambientParticlesGeo = new THREE.BufferGeometry();
  ambientParticlesGeo.setAttribute('position', new THREE.BufferAttribute(particlePositions, 3));
  ambientParticlesGeo.setAttribute('color', new THREE.BufferAttribute(particleColors, 3));
  const ambientParticlesMat = new THREE.PointsMaterial({
    size: 0.22,
    map: getProceduralTextures().particleGlow,
    alphaTest: 0.01,
    vertexColors: true,
    transparent: true,
    opacity: 0.74,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const ambientParticles = new THREE.Points(ambientParticlesGeo, ambientParticlesMat);
  menuDioramaGroup.add(ambientParticles);

  let hoveredCoord: GridCoord | null = null;
  let reachableMap: Map<string, ReachableTileInfo> = new Map();
  let aiTurnRunning = false;

  const refreshRaycastTargets = (): void => {
    const unitProxies: THREE.Object3D[] = [];
    for (const visual of unitVisuals.values()) {
      if (visual.root.visible) {
        unitProxies.push(visual.pickTarget);
      }
    }
    raycaster.setTargets([...arenaView.getRaycastTargets(), ...unitProxies]);
  };

  const syncUnitVisuals = (): void => {
    const state = manager.getState();
    const activeUnitIds = new Set(state.units.map((u) => u.id));

    for (const [id, visual] of unitVisuals.entries()) {
      if (!activeUnitIds.has(id)) {
        entitiesGroup.remove(visual.root);
        visual.dispose();
        unitVisuals.delete(id);
        unitAnimCounts.delete(id);
        animatingUnitIds.delete(id);
      }
    }

    for (const unit of state.units) {
      let visual = unitVisuals.get(unit.id);
      if (!visual) {
        visual = createUnitMesh(unit.classId, unit.team, {
          athleteId: unit.templateId,
          coord: unit.position,
          elevation: unit.elevation,
          hasFlag: unit.hasFlag,
          isKnockedDown: unit.isKnockedDown,
          isKO: unit.koTimer > 0,
        });
        visual.root.userData.unitId = unit.id;
        unitVisuals.set(unit.id, visual);
        entitiesGroup.add(visual.root);
      }

      if (state.phase === 'DRAFT' || state.phase === 'MAIN_MENU') {
        visual.root.visible = false;
        continue;
      }

      if (state.phase === 'DEPLOYMENT') {
        const deployed = unit.team === 'AI' || manager.isUnitDeployed(unit.id);
        visual.setKO(!deployed);
        if (deployed) {
          visual.setGridPosition(unit.position, unit.elevation);
          visual.setFacingDirection(unit.team === 'PLAYER' ? 1 : -1, 0);
        }
        visual.setSelected(state.selectedUnitId === unit.id && deployed);
        visual.setHasFlag(false);
        visual.setKnockedDown(false, true);
        visual.setActionStatus('READY');
        continue;
      }

      const isKO = unit.koTimer > 0 || unit.stats.hp <= 0;
      visual.setKO(isKO);

      if (!isKO && !animatingUnitIds.has(unit.id)) {
        visual.setGridPosition(unit.position, unit.elevation);
      }

      visual.setSelected(state.selectedUnitId === unit.id && !isKO);
      visual.setHasFlag(unit.hasFlag);
      visual.setKnockedDown(unit.isKnockedDown);

      let status: UnitActionStatus = 'READY';
      if (state.phase === 'PLAYER_TURN' && unit.team === 'PLAYER') {
        if (manager.isUnitTurnDone(unit)) {
          status = 'EXHAUSTED';
        } else if (unit.hasMoved || unit.hasActed) {
          status = 'PARTIAL';
        }
      } else if (state.phase === 'AI_TURN' && unit.team === 'AI') {
        if (manager.isUnitTurnDone(unit)) {
          status = 'EXHAUSTED';
        } else if (unit.hasMoved || unit.hasActed) {
          status = 'PARTIAL';
        }
      }
      visual.setActionStatus(status);
    }

    refreshRaycastTargets();
  };

  const syncFlagVisuals = (): void => {
    const state = manager.getState();
    const showFlags = state.phase !== 'DRAFT';

    for (const team of ['PLAYER', 'AI'] as const) {
      const flag = state.flags[team];
      const visual = flagVisuals[team];
      if (!showFlags) {
        visual.root.visible = false;
        continue;
      }
      const tile = getTile(state.board, flag.position);
      visual.setWorldPosition(gridToWorld(flag.position, tile?.elevation ?? 0, 0));
      visual.setStatus(flag.status);
    }
  };

  const syncDecoyVisuals = (): void => {
    const state = manager.getState();
    const activeIds = new Set(
      state.phase === 'DRAFT' || state.phase === 'MAIN_MENU'
        ? []
        : state.decoys.map((d) => d.id),
    );

    for (const [id, visual] of decoyVisuals.entries()) {
      if (!activeIds.has(id)) {
        entitiesGroup.remove(visual.root);
        visual.dispose();
        decoyVisuals.delete(id);
      }
    }

    if (state.phase === 'DRAFT' || state.phase === 'MAIN_MENU') return;
    for (const decoy of state.decoys) {
      if (decoy.remainingTurns <= 0) continue;
      let visual = decoyVisuals.get(decoy.id);
      if (!visual) {
        visual = createMirageDecoyMesh(decoy.ownerTeam);
        decoyVisuals.set(decoy.id, visual);
        entitiesGroup.add(visual.root);
      }
      visual.setGridPosition(decoy.coord, decoy.elevation);
    }
  };

  const syncBoardHighlights = (): void => {
    const state = manager.getState();
    arenaView.clearHighlights();
    arenaView.setPathPreview(null, null);
    arenaView.setLineOfSightPreview(null, null, true);
    arenaView.setDisplacementPreviews(null);
    arenaView.setTectonicPreview(null);
    reachableMap = new Map();

    if (state.phase === 'DEPLOYMENT') {
      const playerDeploy = getDeployableTiles(state.board, 'PLAYER').map((t) => t.coord);
      arenaView.setHighlights('DEPLOY', playerDeploy);

      if (state.selectedUnitId && manager.isUnitDeployed(state.selectedUnitId)) {
        const selected = getUnitById(state.units, state.selectedUnitId);
        if (selected) {
          arenaView.setHighlights('ORIGIN', [selected.position]);
        }
      }
      return;
    }

    if (state.phase === 'AI_TURN') {
      const selectedAi = state.selectedUnitId
        ? getUnitById(state.units, state.selectedUnitId)
        : null;
      if (selectedAi && isUnitOnField(selectedAi)) {
        arenaView.setHighlights('ATTACK', [selectedAi.position]);
      }
      return;
    }

    if (state.phase !== 'PLAYER_TURN') {
      return;
    }

    const selected = state.selectedUnitId
      ? getUnitById(state.units, state.selectedUnitId)
      : null;
    if (!selected || !isUnitOnField(selected)) return;

    arenaView.setHighlights('ORIGIN', [selected.position]);
    if (selected.team !== 'PLAYER') return;

    const mode = manager.getCommandMode();
    if (mode === 'BLOCK') {
      const targets = manager.getValidBlockTargets(selected.id);
      arenaView.setHighlights(
        'ATTACK',
        targets.map((t) => t.position),
      );
    } else if (mode === 'ABILITY') {
      const targets = manager.getValidAbilityTargetsForUnit(selected.id);
      arenaView.setHighlights('TARGET', targets);
    } else if (mode === 'PASS') {
      const targets = manager.getValidPassTargets(selected.id);
      arenaView.setHighlights(
        'PASS',
        targets.map((t) => t.unit.position),
      );
    } else if (
      (mode === 'MOVE' && manager.canUnitMove(selected.id)) ||
      (mode === 'SPRINT' && manager.canUnitAct(selected.id))
    ) {
      reachableMap = manager.getReachableForUnit(selected.id, mode === 'SPRINT');

      const normalCoords: GridCoord[] = [];
      const fallCoords: GridCoord[] = [];
      const jumpCoords: GridCoord[] = [];
      const warpCoords: GridCoord[] = [];

      for (const info of reachableMap.values()) {
        if (info.hasFallRisk) fallCoords.push(info.coord);
        else if (info.viaJumpPad) jumpCoords.push(info.coord);
        else if (info.viaWarpConduit) warpCoords.push(info.coord);
        else normalCoords.push(info.coord);
      }

      arenaView.setHighlights('MOVE', normalCoords);
      arenaView.setHighlights('JUMP', jumpCoords);
      arenaView.setHighlights('WARP', warpCoords);
      arenaView.setHighlights('MOVE_FALL', fallCoords);

      if (tackleZonesVisible) {
        const tzCoords = getTackleZoneTiles(state.board, state.units, 'AI', state.decoys);
        arenaView.setHighlights('TACKLE_ZONE', tzCoords);
      }
    }
    // In modalità 'DEFAULT' (stato neutro di attesa comando), viene mostrato solo 'ORIGIN'.

    updateHoverPathPreview();
  };

  const updateHoverPathPreview = (): void => {
    const state = manager.getState();
    arenaView.setLineOfSightPreview(null, null, true);
    arenaView.setDisplacementPreviews(null);
    arenaView.setTectonicPreview(null);

    if (state.phase !== 'PLAYER_TURN' || !hoveredCoord) {
      arenaView.setPathPreview(null, null);
      worldOverlays.setHoveredInfo(hoveredCoord, null, null);
      return;
    }

    const selected = state.selectedUnitId
      ? getUnitById(state.units, state.selectedUnitId)
      : null;
    if (!selected || selected.team !== 'PLAYER' || !isUnitOnField(selected)) {
      arenaView.setPathPreview(null, null);
      worldOverlays.setHoveredInfo(hoveredCoord, null, selected);
      return;
    }

    const mode = manager.getCommandMode();
    const hoveredUnit = getUnitAt(state.units, hoveredCoord);

    // 1. Anteprima 3D BLOCK (spinta, caduta, plasma, crush, KO, Heavy Chassis)
    if (mode === 'BLOCK' && hoveredUnit && hoveredUnit.team === 'AI') {
      arenaView.setPathPreview(null, null);
      const blkPrev = previewBlock(
        state.units,
        selected,
        hoveredUnit,
        state.flags,
        state.isOverdriveActive,
      );
      if (blkPrev.valid) {
        const simDef = {
          ...hoveredUnit,
          stats: {
            ...hoveredUnit.stats,
            hp: Math.max(0, hoveredUnit.stats.hp - blkPrev.expectedDamage),
          },
        };
        const pushPrev =
          simDef.stats.hp > 0
            ? previewPush(state.board, state.units, selected.position, simDef, {
                stepsCount: 1,
                attackerEffectiveFor: getEffectiveFor(selected, state.flags),
                decoys: state.decoys,
                flags: state.flags,
                isOverdrive: state.isOverdriveActive,
              })
            : null;
        const totalDmg =
          blkPrev.expectedDamage +
          (pushPrev ? pushPrev.fallDamage + pushPrev.crushDamage + pushPrev.plasmaDamage : 0);
        const willKO = totalDmg >= hoveredUnit.stats.hp;

        let severity: DisplacementPreviewEntry['severity'] = 'safe';
        if (blkPrev.heavyChassisBlocksPush) severity = 'blocked';
        else if (willKO) severity = 'ko';
        else if (pushPrev && pushPrev.plasmaDamage > 0) severity = 'hazard';
        else if (pushPrev && (pushPrev.fallDamage > 0 || pushPrev.crushDamage > 0)) severity = 'warn';

        const destCoord =
          pushPrev && pushPrev.stepsCompleted > 0 ? pushPrev.finalCoord : hoveredUnit.position;
        arenaView.setDisplacementPreviews([
          {
            from: hoveredUnit.position,
            to: destCoord,
            kind: blkPrev.heavyChassisBlocksPush ? 'BLOCKED' : 'PUSH',
            severity,
          },
        ]);
      }
      worldOverlays.setHoveredInfo(hoveredCoord, null, selected);
      return;
    }

    // 2. Anteprima 3D PASS (Linea di Vista)
    if (mode === 'PASS' && hoveredUnit && hoveredUnit.team === 'PLAYER' && hoveredUnit.id !== selected.id) {
      arenaView.setPathPreview(null, null);
      const passEval = evaluateFlagPass(state.board, state.units, selected, hoveredUnit, {
        decoys: state.decoys,
      });
      const clearLoS =
        passEval.isHandoff || hasLineOfSight(state.board, selected.position, hoveredUnit.position);
      arenaView.setLineOfSightPreview(selected.position, hoveredUnit.position, clearLoS);
      worldOverlays.setHoveredInfo(hoveredCoord, null, selected);
      return;
    }

    // 3. Anteprima 3D ABILITY (LoS, spinte/pull multiple, balzi, Tectonic Holo-Block)
    if (mode === 'ABILITY') {
      arenaView.setPathPreview(null, null);
      const ability = getUnitActiveAbility(selected);
      const abPrev = previewAbility(state.board, state.units, state.flags, selected, {
        targetCoord: hoveredCoord,
        targetUnit: hoveredUnit,
        tectonicMode: manager.getTectonicMode(),
        decoys: state.decoys,
        isOverdrive: state.isOverdriveActive,
      });

      const needsLoS =
        ability.id === 'mag_cannon_pass' ||
        ability.id === 'gravity_grapple' ||
        ability.id === 'photon_lance' ||
        ability.id === 'phase_swap';

      if (needsLoS && hoveredUnit && hoveredUnit.id !== selected.id) {
        const clearLoS = hasLineOfSight(state.board, selected.position, hoveredUnit.position);
        arenaView.setLineOfSightPreview(selected.position, hoveredUnit.position, clearLoS);
      }

      if (abPrev.valid) {
        if (abPrev.abilityId === 'tectonic_holo_block' && abPrev.resultingElevation !== undefined) {
          arenaView.setTectonicPreview({
            coord: hoveredCoord,
            mode: abPrev.tectonicMode ?? manager.getTectonicMode(),
            resultingElevation: abPrev.resultingElevation,
          });
        } else if (abPrev.abilityId === 'seismic_stomp' || abPrev.abilityId === 'hydraulic_slam' || abPrev.abilityId === 'photon_lance') {
          const entries: DisplacementPreviewEntry[] = abPrev.targets.map((tp) => {
            let severity: DisplacementPreviewEntry['severity'] = 'safe';
            if (tp.heavyChassisBlocked) severity = 'blocked';
            else if (tp.willKO) severity = 'ko';
            else if (tp.plasmaDamage > 0) severity = 'hazard';
            else if (tp.fallDamage > 0 || tp.crushDamage > 0) severity = 'warn';
            return {
              from: tp.originCoord,
              to: tp.pushedTo ?? tp.originCoord,
              kind: tp.heavyChassisBlocked ? 'BLOCKED' : 'PUSH',
              severity,
            };
          });
          arenaView.setDisplacementPreviews(entries);
        } else if (abPrev.abilityId === 'gravity_grapple') {
          const tp = abPrev.targets[0];
          if (tp) {
            const severity: DisplacementPreviewEntry['severity'] = tp.heavyChassisBlocked
              ? 'blocked'
              : tp.willKO
                ? 'ko'
                : tp.plasmaDamage > 0
                  ? 'hazard'
                  : tp.fallDamage > 0
                    ? 'warn'
                    : 'safe';
            arenaView.setDisplacementPreviews([
              {
                from: tp.originCoord,
                to: tp.pushedTo ?? tp.originCoord,
                kind: tp.heavyChassisBlocked ? 'BLOCKED' : 'PULL',
                severity,
              },
            ]);
          }
        } else if (abPrev.abilityId === 'sky_dive_tackle' && abPrev.landingCoord) {
          arenaView.setDisplacementPreviews([
            {
              from: selected.position,
              to: abPrev.landingCoord,
              kind: 'LEAP',
              severity: abPrev.casterPlasmaDamage > 0 ? 'hazard' : abPrev.willKO ? 'ko' : 'safe',
              arc: true,
            },
          ]);
        } else if (abPrev.abilityId === 'blink_skate' && abPrev.landingCoord) {
          arenaView.setDisplacementPreviews([
            {
              from: selected.position,
              to: abPrev.landingCoord,
              kind: 'LEAP',
              severity: abPrev.casterPlasmaDamage > 0 ? 'hazard' : 'safe',
              arc: true,
            },
          ]);
        } else if (abPrev.abilityId === 'phase_swap' && abPrev.landingCoord && abPrev.pushedTo) {
          arenaView.setDisplacementPreviews([
            {
              from: selected.position,
              to: abPrev.landingCoord,
              kind: 'PULL',
              severity: abPrev.casterPlasmaDamage > 0 ? 'hazard' : 'safe',
              arc: true,
            },
            {
              from: abPrev.landingCoord,
              to: abPrev.pushedTo,
              kind: 'LEAP',
              severity: abPrev.plasmaDamage > 0 ? 'hazard' : 'safe',
              arc: true,
            },
          ]);
        }
      }

      worldOverlays.setHoveredInfo(hoveredCoord, null, selected);
      return;
    }

    // 4. Anteprima 3D MOVE / SPRINT (percorso A* effettivo)
    const canPreviewMove =
      (mode === 'MOVE' && manager.canUnitMove(selected.id)) ||
      (mode === 'SPRINT' && manager.canUnitAct(selected.id));
    if (!canPreviewMove) {
      arenaView.setPathPreview(null, null);
      worldOverlays.setHoveredInfo(hoveredCoord, null, selected);
      return;
    }

    const info = reachableMap.get(coordKey(hoveredCoord));
    if (!info) {
      arenaView.setPathPreview(null, null);
      worldOverlays.setHoveredInfo(hoveredCoord, null, selected);
      return;
    }

    const availMov = manager.getUnitAvailableMov(selected.id, mode === 'SPRINT');
    const runtime = manager.getUnitRuntime(selected.id);
    const occupied = buildOccupiedCoordsSet(state.units, selected.id, state.decoys);
    const pathRes = findPath(state.board, selected.position, hoveredCoord, availMov, {
      occupiedCoords: occupied,
      rollerBoostUsed: runtime.rollerBoostUsed,
      ignoreClimbPenalty: hasPassive(selected, 'feather_step'),
      plasmaDamageOverride: getEffectivePlasmaDamage(state.isOverdriveActive),
    });
    const steps = pathRes?.path ?? info.path;
    arenaView.setPathPreview(selected.position, steps);
    worldOverlays.setHoveredInfo(hoveredCoord, steps, selected);
  };

  let lastTooltipPhase = manager.getState().phase;
  const handleStateChanged = (): void => {
    const state = manager.getState();
    if (state.phase !== lastTooltipPhase) {
      lastTooltipPhase = state.phase;
      tooltipManager.resetAll();
    }
    const isMenu = state.phase === 'MAIN_MENU';
    menuDioramaGroup.visible = isMenu;
    sceneManager.setMenuOrbitMode(isMenu);
    sceneManager.setKeyboardPanEnabled(
      !isMenu && state.phase !== 'DRAFT' && state.phase !== 'ROUND_END' && state.phase !== 'MATCH_OVER',
    );
    mainMenuOverlay.render();
    draftOverlay.render();
    matchHud.render();
    syncUnitVisuals();
    syncFlagVisuals();
    syncDecoyVisuals();
    syncBoardHighlights();
    syncWorldTooltip(hoveredCoord);

    if (state.phase === 'DRAFT' || state.phase === 'MAIN_MENU') {
      aiRunSeq += 1;
      aiController.cancel();
      aiTurnRunning = false;
    } else if (state.phase === 'AI_TURN' && !aiTurnRunning) {
      aiTurnRunning = true;
      const runId = ++aiRunSeq;
      void aiController.executeTurn(manager).finally(() => {
        if (aiRunSeq === runId) {
          aiTurnRunning = false;
        }
      });
    }
  };

  const handleAnimationEvent = (ev: MatchAnimationEvent): void => {
    if (ev.type === 'BOARD_CHANGED') {
      const phase = manager.getState().phase;
      if (phase === 'DRAFT' || phase === 'DEPLOYMENT' || phase === 'MAIN_MENU') {
        clearPendingTimers();
        pendingAbilityImpacts.clear();
        vfxManager.clear();
      }
      arenaView.refreshBoard(manager.getState().board);
      syncUnitVisuals();
      syncFlagVisuals();
      syncBoardHighlights();
      return;
    }

    if (ev.type === 'ARCANE_NODE_TRIGGERED') {
      const world = gridToWorld(ev.coord, ev.elev, 0);
      soundEngine.playArcaneNode();
      vfxManager.playZoneTrigger(world, 0x38f9d7);
      const parts: string[] = [];
      if (ev.hpRestored > 0) parts.push(`+${ev.hpRestored} HP`);
      if (ev.cooldownReduced > 0) parts.push(`-${ev.cooldownReduced} CD`);
      if (parts.length > 0) {
        vfxManager.spawnFloatingText(world, parts.join(' / '), {
          variant: 'heal',
          offsetY: 1.72,
        });
      }
      return;
    }

    if (ev.type === 'UNIT_MOVED') {
      const visual = unitVisuals.get(ev.unitId);
      if (!visual) return;

      const teamColor = ev.team === 'PLAYER' ? 0x00f0ff : 0xff2d55;
      const startWorld = gridToWorld(ev.from, ev.fromElev, 0);
      const trajPositions: THREE.Vector3[] = [startWorld];
      const trajElevations: number[] = [ev.fromElev];

      if (ev.isSprint) {
        soundEngine.playSprint();
      } else {
        soundEngine.playStep();
      }
      for (const step of ev.steps) {
        const pos = gridToWorld(step.coord, step.elevation, 0);
        trajPositions.push(pos);
        trajElevations.push(step.elevation);

        if (step.moveKind === 'WARP_CONDUIT') {
          soundEngine.playWarpConduit();
          vfxManager.playWarp(pos, 0xb84dff);
        } else if (step.moveKind === 'JUMP_PAD') {
          soundEngine.playJumpPad();
          vfxManager.playZoneTrigger(pos, 0x00ffa3);
        } else if (step.specialZoneTriggered === 'PLASMA_HAZARD') {
          soundEngine.playPlasmaHazard();
          vfxManager.playElectricCloud(pos, 0xff4d00);
        } else if (step.specialZoneTriggered === 'ROLLER_BOOST') {
          vfxManager.playZoneTrigger(pos, 0x00f0ff);
        }
      }

      if (autoCameraEnabled && manager.getState().phase === 'AI_TURN' && ev.team === 'AI') {
        const destWorld = trajPositions[trajPositions.length - 1] ?? startWorld;
        sceneManager.focusWorldPoint(destWorld, { duration: 0.55 });
      }

      void vfxManager.playMoveTrajectory({
        positions: trajPositions,
        elevations: trajElevations,
        colorHex: teamColor,
        isSprint: ev.isSprint,
      });

      if (ev.isSprint) {
        vfxManager.spawnFloatingText(startWorld, '+2 MOV', { variant: 'sprint', offsetY: 1.65 });
      }
      if ((ev.succeededDodgeCount ?? 0) > 0 && !ev.failedDodge) {
        const destWorld = trajPositions[trajPositions.length - 1] ?? startWorld;
        soundEngine.playDodge();
        vfxManager.spawnFloatingText(destWorld, 'SCHIVATA!', { variant: 'dodge', offsetY: 1.72 });
      }
      if (ev.failedDodge && ev.failedDodgeCoord) {
        const failWorld = gridToWorld(ev.failedDodgeCoord, ev.failedDodgeElev ?? ev.fromElev, 0);
        soundEngine.playKnockdown();
        vfxManager.playElectricCloud(failWorld, 0xff1744);
        vfxManager.spawnFloatingText(failWorld, 'KNOCKDOWN!', { variant: 'knockdown', offsetY: 1.78 });
      }
      if ((ev.plasmaDamage ?? 0) > 0) {
        const lastWorld = trajPositions[trajPositions.length - 1] ?? startWorld;
        soundEngine.playPlasmaHazard();
        vfxManager.spawnFloatingText(lastWorld, `-${ev.plasmaDamage} PLASMA`, {
          variant: 'plasma',
          offsetY: 1.5,
        });
      }
      if (ev.triggeredKO) {
        const lastWorld = trajPositions[trajPositions.length - 1] ?? startWorld;
        soundEngine.playKO();
        vfxManager.spawnFloatingText(lastWorld, 'KO!', { variant: 'ko', offsetY: 2.02, scale: 1.2 });
      }

      visual.playMovePath(ev.from, ev.fromElev, ev.steps, beginUnitAnim(ev.unitId));
      return;
    }

    if (ev.type === 'UNIT_LEAPED') {
      const visual = unitVisuals.get(ev.unitId);
      if (!visual) return;
      soundEngine.playJumpPad();
      const fromWorld = gridToWorld(ev.from, ev.fromElev, 0);
      const toWorld = gridToWorld(ev.to, ev.toElev, 0);
      visual.playLeapTo(fromWorld, toWorld, 0.9, 0.3, beginUnitAnim(ev.unitId));
      return;
    }

    if (ev.type === 'ABILITY_CAST') {
      const accent = getClassDefinition(ev.classId).accentColorHex;
      const fromWorld = gridToWorld(ev.from, ev.fromElev, 0);
      const toWorld = gridToWorld(ev.to, ev.toElev, 0);
      soundEngine.playAbility(ev.abilityId);
      if (autoCameraEnabled) {
        const isSignature = SIGNATURE_CAM_ABILITIES.has(ev.abilityId);
        const isAiAction = manager.getState().phase === 'AI_TURN' && ev.team === 'AI';
        if (isSignature) {
          const focusPoint = new THREE.Vector3().addVectors(fromWorld, toWorld).multiplyScalar(0.5);
          sceneManager.focusWorldPoint(focusPoint, {
            distance: 13.5,
            polarDeg: 44,
            duration: 0.6,
          });
        } else if (isAiAction) {
          sceneManager.focusWorldPoint(toWorld, { duration: 0.5 });
        }
      }
      const landingPos = ev.landingCoord
        ? gridToWorld(ev.landingCoord, ev.landingElev ?? ev.fromElev, 0)
        : undefined;
      const pushedTo = ev.pushedTo
        ? gridToWorld(ev.pushedTo, ev.pushedToElev ?? ev.toElev, 0)
        : undefined;
      const casterVis = unitVisuals.get(ev.casterId);
      if (casterVis) {
        casterVis.playAbilityCast(toWorld, beginUnitAnim(ev.casterId));
      }

      const impactQueue: Array<() => void> = [];
      const hasDelayedImpact =
        ev.abilityId === 'hydraulic_slam' ||
        ev.abilityId === 'seismic_stomp' ||
        ev.abilityId === 'gravity_grapple' ||
        ev.abilityId === 'sky_dive_tackle' ||
        ev.abilityId === 'photon_lance';
      if (hasDelayedImpact) {
        pendingAbilityImpacts.set(ev.casterId, impactQueue);
      }

      if (ev.abilityId === 'phase_swap' && ev.swappedTargetIsAlly) {
        // Dopo lo swap l'alleato riceve +1 ARM sulla nuova posizione (ex partenza caster)
        vfxManager.spawnFloatingText(fromWorld, '+1 ARM', { variant: 'buff', offsetY: 1.75 });
      } else if (ev.abilityId === 'mirage_decoy') {
        vfxManager.spawnFloatingText(fromWorld, 'MIRAGE!', { variant: 'ability', offsetY: 1.65 });
      } else if (ev.abilityId === 'blink_skate') {
        vfxManager.spawnFloatingText(landingPos ?? toWorld, 'BLINK!', { variant: 'sprint', offsetY: 1.65 });
      }

      void vfxManager.playSignatureAbility({
        abilityId: ev.abilityId,
        from: fromWorld,
        to: toWorld,
        landingPos,
        pushedTo,
        tectonicMode: ev.tectonicMode,
        isAllyTarget: ev.swappedTargetIsAlly,
        teamColorHex: accent,
        onImpact: () => {
          pendingAbilityImpacts.delete(ev.casterId);
          while (impactQueue.length > 0) {
            const cb = impactQueue.shift();
            cb?.();
          }
          if (ev.abilityId === 'photon_lance') {
            vfxManager.spawnFloatingText(toWorld, '-2 MOV', { variant: 'knockdown', offsetY: 1.4 });
          }
        },
      });
      return;
    }

    if (ev.type === 'FLAG_PICKED_UP') {
      const world = gridToWorld(ev.coord, ev.elev, 0);
      const color = ev.team === 'PLAYER' ? 0x00f0ff : 0xff1744;
      if (ev.returnedToBase || ev.isIntercept) {
        soundEngine.playFlagIntercept();
      } else {
        soundEngine.playFlagPickup();
      }
      vfxManager.playFlagPickup(world, color);
      vfxManager.spawnFloatingText(world, ev.returnedToBase ? 'INTERCETTO!' : 'BANDIERA!', {
        variant: ev.returnedToBase ? 'intercept' : 'flag',
        offsetY: 1.72,
      });
      return;
    }

    if (ev.type === 'FLAG_PASSED') {
      const fromWorld = gridToWorld(ev.from, ev.fromElev, 0);
      const toWorld = gridToWorld(ev.to, ev.toElev, 0);
      soundEngine.playFlagPass();
      const showOutcomeText = () => {
        if (ev.isIntercept) {
          soundEngine.playFlagIntercept();
          vfxManager.spawnFloatingText(toWorld, 'INTERCETTO!', { variant: 'intercept', offsetY: 1.78 });
        } else if (ev.caught) {
          soundEngine.playFlagPickup();
          vfxManager.spawnFloatingText(toWorld, ev.isMagCannon ? 'MAG-CANNON!' : 'PRESO!', {
            variant: 'flag',
            offsetY: 1.72,
          });
        } else {
          soundEngine.playFlagBounce();
          const dropWorld = ev.scatteredTo
            ? gridToWorld(ev.scatteredTo, ev.scatteredToElev ?? ev.toElev, 0)
            : toWorld;
          vfxManager.spawnFloatingText(dropWorld, 'RIMBALZO!', { variant: 'knockdown', offsetY: 1.62 });
        }
      };

      if (ev.isMagCannon) {
        const tid = window.setTimeout(() => {
          pendingTimers.delete(tid);
          showOutcomeText();
        }, 380);
        pendingTimers.add(tid);
      } else {
        void vfxManager.playFlagPass({
          from: fromWorld,
          to: toWorld,
          colorHex: 0xffd54f,
          caught: ev.caught,
          isIntercept: ev.isIntercept,
          onImpact: showOutcomeText,
        });
      }
      return;
    }

    if (ev.type === 'ROUND_SCORED') {
      const base = manager.getState().flags[ev.team].homePosition;
      const tile = getTile(manager.getState().board, base);
      const world = gridToWorld(base, tile?.elevation ?? 0, 0);
      const color = ev.team === 'PLAYER' ? 0x00f0ff : 0xff1744;
      soundEngine.playRoundScored(ev.team);
      if (ev.matchOver) {
        const tid = window.setTimeout(() => {
          pendingTimers.delete(tid);
          soundEngine.playMatchOver(ev.team === 'PLAYER');
        }, 520);
        pendingTimers.add(tid);
      }
      if (autoCameraEnabled) {
        sceneManager.focusWorldPoint(world, {
          distance: 11.8,
          polarDeg: 40,
          duration: 0.85,
        });
      }
      void vfxManager.playScoreWave(world, color);
      vfxManager.spawnFloatingText(world, 'PUNTO!', {
        variant: 'flag',
        offsetY: 2.1,
        duration: 1.4,
        scale: 1.45,
      });
      return;
    }

    if (ev.type === 'UNIT_STRUCK') {
      const attackerVis = unitVisuals.get(ev.attackerId);
      const targetVis = unitVisuals.get(ev.targetId);
      const fromWorld = ev.fromCoord ? gridToWorld(ev.fromCoord, ev.fromElev ?? ev.targetElev, 0) : undefined;
      const targetWorld = gridToWorld(ev.targetCoord, ev.targetElev, 0);
      const isHeavy = Boolean(ev.knockedDown || ev.triggeredKO || (ev.fallDistance ?? 0) >= 2 || (ev.damageDealt ?? 0) >= 4);

      const triggerFeedback = () => {
        soundEngine.playBlockImpact({ isHeavy, fallDistance: ev.fallDistance });
        if ((ev.damageDealt ?? 0) > 0) {
          vfxManager.spawnFloatingText(targetWorld, `-${ev.damageDealt}`, {
            variant: isHeavy ? 'crit' : 'damage',
            offsetY: 1.65,
          });
        }
        if (ev.heavyChassisBlocked) {
          vfxManager.spawnFloatingText(targetWorld, 'ANCORATO!', {
            variant: 'buff',
            offsetY: 1.92,
          });
        }
        if (ev.knockedDown) {
          soundEngine.playKnockdown();
          vfxManager.spawnFloatingText(targetWorld, 'KNOCKDOWN!', {
            variant: 'knockdown',
            offsetY: 1.96,
          });
        }
        if (ev.triggeredKO) {
          soundEngine.playKO();
          vfxManager.spawnFloatingText(targetWorld, 'KO!', {
            variant: 'ko',
            offsetY: 2.2,
            scale: 1.25,
          });
        }
        if ((ev.plasmaDamage ?? 0) > 0 && ev.pushedTo) {
          const pWorld = gridToWorld(ev.pushedTo, ev.pushedToElev ?? ev.targetElev, 0);
          soundEngine.playPlasmaHazard();
          vfxManager.playElectricCloud(pWorld, 0xff4d00);
          vfxManager.spawnFloatingText(pWorld, `PLASMA!`, {
            variant: 'plasma',
            offsetY: 1.55,
          });
        }
        if ((ev.reflectedDamage ?? 0) > 0 && fromWorld) {
          soundEngine.playReactivePlating();
          vfxManager.spawnFloatingText(fromWorld, `-${ev.reflectedDamage} RIFL`, {
            variant: 'plasma',
            offsetY: 1.72,
          });
        }

        if (targetVis && ev.pushedTo && ev.pushedToElev !== undefined) {
          const pushWorld = gridToWorld(ev.pushedTo, ev.pushedToElev, 0);
          targetVis.playHitKnockback(
            pushWorld,
            (ev.fallDistance ?? 0) >= 2 ? 0.36 : 0.2,
            beginUnitAnim(ev.targetId),
          );
        }
      };

      const queuedImpact = ev.isAbilityFollowup ? pendingAbilityImpacts.get(ev.attackerId) : undefined;
      if (queuedImpact) {
        queuedImpact.push(() => {
          if (ev.knockedDown || (ev.plasmaDamage ?? 0) > 0) {
            vfxManager.playElectricCloud(targetWorld, (ev.plasmaDamage ?? 0) > 0 ? 0xff4d00 : 0x00f0ff);
          }
          if ((ev.fallDistance ?? 0) >= 2) {
            sceneManager.addCameraShake(0.32, 0.28);
          }
          triggerFeedback();
        });
        return;
      }

      if (attackerVis && !ev.isAbilityFollowup) {
        attackerVis.playStrike(targetWorld, beginUnitAnim(ev.attackerId));
      }

      if (ev.isAbilityFollowup) {
        if (ev.knockedDown || (ev.plasmaDamage ?? 0) > 0) {
          vfxManager.playElectricCloud(targetWorld, (ev.plasmaDamage ?? 0) > 0 ? 0xff4d00 : 0x00f0ff);
        }
        triggerFeedback();
      } else {
        void vfxManager.playBlockImpact({
          from: fromWorld,
          targetPos: targetWorld,
          colorHex: 0xff5a1f,
          isHeavy,
          fallDistance: ev.fallDistance,
          knockedDown: ev.knockedDown,
          plasmaHit: (ev.plasmaDamage ?? 0) > 0,
          onImpact: triggerFeedback,
        });
      }
    }
  };

  const unsubState = manager.onStateChange(handleStateChanged);
  const unsubAnim = manager.onAnimationEvent(handleAnimationEvent);
  const unsubGridToggle = arenaView.onGridToggle((visible) => {
    matchHud.setGridVisible(visible);
  });

  const isSameCoord = (a: GridCoord | null, b: GridCoord | null): boolean => {
    if (a === null && b === null) return true;
    if (a === null || b === null) return false;
    return a.x === b.x && a.z === b.z;
  };

  const unsubHover = raycaster.onHover((hit) => {
    const phase = manager.getState().phase;
    const nextCoord =
      !hit || phase === 'DRAFT' || phase === 'MAIN_MENU'
        ? null
        : arenaView.resolveHitCoord(hit.object, hit.point, hit.intersection.instanceId);

    if (isSameCoord(hoveredCoord, nextCoord)) {
      return;
    }

    hoveredCoord = nextCoord;
    arenaView.setHoveredCoord(nextCoord);
    updateHoverPathPreview();
    syncWorldTooltip(nextCoord);
  });

  const unsubClick = raycaster.onClick((hit) => {
    const state = manager.getState();
    if (
      state.phase === 'MAIN_MENU' ||
      state.phase === 'DRAFT' ||
      state.phase === 'ROUND_END' ||
      state.phase === 'MATCH_OVER'
    ) {
      return;
    }

    const coord = arenaView.resolveHitCoord(hit.object, hit.point, hit.intersection.instanceId);
    if (!coord) return;
    const tile = getTile(state.board, coord);
    if (!tile || tile.hasPillar) return;

    if (state.phase === 'DEPLOYMENT') {
      const clickedPlayerUnit = state.units.find(
        (u) =>
          u.team === 'PLAYER' &&
          manager.isUnitDeployed(u.id) &&
          u.position.x === coord.x &&
          u.position.z === coord.z,
      );

      if (clickedPlayerUnit) {
        manager.selectUnit(clickedPlayerUnit.id);
        return;
      }

      if (state.selectedUnitId && tile.deploymentTeam === 'PLAYER') {
        manager.placeOrMoveDeploymentUnit(state.selectedUnitId, coord);
      }
      return;
    }

    if (state.phase !== 'PLAYER_TURN') return;

    const selected = state.selectedUnitId
      ? getUnitById(state.units, state.selectedUnitId)
      : null;
    const clickedUnit = getUnitAt(state.units, coord);
    const mode = manager.getCommandMode();

    if (selected && selected.team === 'PLAYER' && isUnitOnField(selected)) {
      if (mode === 'ABILITY') {
        const validTargets = manager.getValidAbilityTargetsForUnit(selected.id);
        const isTarget = validTargets.some((c) => c.x === coord.x && c.z === coord.z);
        if (isTarget) {
          manager.useAbility(selected.id, {
            targetCoord: coord,
            targetUnit: clickedUnit,
          });
          return;
        }
      }

      if (mode === 'BLOCK' && clickedUnit && clickedUnit.team === 'AI') {
        const isBlockTarget = manager
          .getValidBlockTargets(selected.id)
          .some((t) => t.id === clickedUnit.id);
        if (isBlockTarget && manager.blockUnit(selected.id, clickedUnit.id)) {
          return;
        }
      }

      if (
        mode === 'PASS' &&
        clickedUnit &&
        clickedUnit.team === 'PLAYER' &&
        clickedUnit.id !== selected.id
      ) {
        const isPassTarget = manager
          .getValidPassTargets(selected.id)
          .some((t) => t.unit.id === clickedUnit.id);
        if (isPassTarget && manager.passFlag(selected.id, clickedUnit.id)) {
          return;
        }
      }
    }

    // Selezione di un atleta alleato pronto sul campo (annulla eventuali modalità pendenti)
    if (clickedUnit && clickedUnit.team === 'PLAYER') {
      manager.selectUnit(clickedUnit.id);
      return;
    }

    // Esecuzione movimento solo in modalità MOVE o SPRINT (mai in DEFAULT neutro)
    if (selected && selected.team === 'PLAYER' && reachableMap.has(coordKey(coord))) {
      if (mode === 'MOVE' && manager.canUnitMove(selected.id)) {
        manager.moveUnit(selected.id, coord);
        return;
      }
      if (mode === 'SPRINT' && manager.canUnitAct(selected.id)) {
        manager.confirmSprintMove(selected.id, coord);
        return;
      }
    }

    // Ispezione di un'unità nemica
    if (clickedUnit) {
      manager.selectUnit(clickedUnit.id);
    }
  });

  const unsubRightClick = raycaster.onRightClick(() => {
    const state = manager.getState();
    if (state.phase === 'PLAYER_TURN' && manager.getCommandMode() !== 'DEFAULT') {
      soundEngine.playUiCancel();
      manager.cancelCommandMode();
    }
  });

  const handleHotkeys = (event: KeyboardEvent): void => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target as HTMLElement | null;
    const activeEl = document.activeElement as HTMLElement | null;
    const isInput = (el: HTMLElement | null) =>
      Boolean(
        el &&
          (el.tagName === 'INPUT' ||
            el.tagName === 'TEXTAREA' ||
            el.tagName === 'SELECT' ||
            el.isContentEditable),
      );
    if (isInput(target) || isInput(activeEl)) {
      return;
    }

    if (event.key === 'm' || event.key === 'M') {
      toggleMute();
      return;
    }

    const state = manager.getState();
    if (state.phase !== 'PLAYER_TURN') return;

    if (event.key === 't' || event.key === 'T') {
      toggleTackleZones();
      return;
    }

    if (event.key === 'Escape') {
      if (manager.getCommandMode() !== 'DEFAULT') {
        event.preventDefault();
        soundEngine.playUiCancel();
        manager.cancelCommandMode();
      }
      return;
    }

    if (event.code === 'Space' || event.key === ' ') {
      event.preventDefault();
      manager.endActiveTurn();
      return;
    }

    if (!state.selectedUnitId) return;
    const selected = getUnitById(state.units, state.selectedUnitId);
    if (!selected || selected.team !== 'PLAYER') return;

    if (event.key === '1' && manager.canUnitMove(selected.id)) {
      manager.toggleCommandMode('MOVE');
    } else if (
      event.key === '2' &&
      manager.canUnitAct(selected.id) &&
      manager.getValidBlockTargets(selected.id).length > 0
    ) {
      manager.toggleCommandMode('BLOCK');
    } else if (
      event.key === '3' &&
      manager.canUnitAct(selected.id) &&
      selected.hasFlag &&
      manager.getValidPassTargets(selected.id).length > 0
    ) {
      manager.toggleCommandMode('PASS');
    } else if (event.key === '4') {
      const ability = getUnitActiveAbility(selected);
      const cd = selected.cooldowns[ability.id] ?? 0;
      if (cd > 0) {
        matchHud.notifyAbilityCooldown(cd, ability.name);
      } else if (
        manager.canUnitAct(selected.id) &&
        manager.getValidAbilityTargetsForUnit(selected.id).length > 0
      ) {
        manager.toggleCommandMode('ABILITY');
      }
    } else if (event.key === '5') {
      if (selected.isKnockedDown && !selected.hasMoved) {
        manager.standUp(selected.id);
      } else if (!manager.isUnitTurnDone(selected)) {
        manager.finishUnitActivation(selected.id);
      }
    } else if ((event.key === '6' || event.key === '+') && manager.canUnitAct(selected.id)) {
      manager.toggleCommandMode('SPRINT');
    }
  };
  window.addEventListener('keydown', handleHotkeys);

  const unsubUpdate = sceneManager.onUpdate((dt, elapsed) => {
    arenaView.update(elapsed);
    vfxManager.update(dt, sceneManager.camera);
    flagVisuals.PLAYER.update(elapsed);
    flagVisuals.AI.update(elapsed);
    for (const uv of unitVisuals.values()) {
      uv.update(dt, elapsed);
    }
    for (const dv of decoyVisuals.values()) {
      dv.update(elapsed);
    }
    if (menuDioramaGroup.visible) {
      for (const mh of menuPosedHandles) {
        mh.update(dt, elapsed);
      }
      const posAttr = ambientParticlesGeo.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < particleCount; i++) {
        const py = posAttr.getY(i) + dt * (0.28 + (i % 5) * 0.05);
        posAttr.setY(i, py > 9.4 ? 0.5 : py);
        posAttr.setX(i, posAttr.getX(i) + Math.sin(elapsed * 0.5 + particlePhases[i]!) * dt * 0.14);
      }
      posAttr.needsUpdate = true;
    }
    worldOverlays.update(unitVisuals);
  });

  matchHud.setGridVisible(arenaView.isGridVisible());
  handleStateChanged();
  sceneManager.start();

  return () => {
    clearPendingTimers();
    pendingAbilityImpacts.clear();
    if (idleCheckRafId !== null) {
      window.cancelAnimationFrame(idleCheckRafId);
      idleCheckRafId = null;
    }
    unitAnimCounts.clear();
    animatingUnitIds.clear();
    window.removeEventListener('keydown', handleHotkeys);
    app.removeEventListener('click', handleUiClickAudio);
    unsubSoundSettings();
    manager.setWaitBeforeAutoEnd(null);
    aiRunSeq += 1;
    aiController.cancel();
    unsubState();
    unsubAnim();
    unsubGridToggle();
    unsubHover();
    unsubClick();
    unsubRightClick();
    unsubUpdate();
    for (const uv of unitVisuals.values()) {
      uv.dispose();
    }
    for (const dv of decoyVisuals.values()) {
      dv.dispose();
    }
    flagVisuals.PLAYER.dispose();
    flagVisuals.AI.dispose();
    for (const mh of menuPosedHandles) {
      mh.dispose();
    }
    ambientParticlesGeo.dispose();
    ambientParticlesMat.dispose();
    vfxManager.dispose();
    unsubTooltipResolver();
    tooltipManager.dispose();
    worldOverlays.dispose();
    mainMenuOverlay.dispose();
    draftOverlay.dispose();
    matchHud.dispose();
    raycaster.dispose();
    arenaView.dispose();
    sceneManager.dispose();
    soundEngine.dispose();
    disposeProceduralTextures();
  };
}

const cleanup = bootstrap();

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    cleanup();
  });
}
