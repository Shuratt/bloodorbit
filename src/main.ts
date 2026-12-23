import * as THREE from 'three';
import './style.css';
import { AITurnController } from './ai';
import {
  ArenaView,
  type ReachableTileInfo,
  coordKey,
  findPath,
  getDeployableTiles,
  getTile,
  gridToWorld,
} from './board';
import { RaycasterManager, SceneManager, VfxManager } from './core';
import {
  type FlagVisualHandle,
  type UnitActionStatus,
  type UnitVisualHandle,
  createFlagMesh,
  createUnitMesh,
  getClassDefinition,
} from './entities';
import { getUnitAt, getUnitById, isUnitOnField } from './rules';
import { type MatchAnimationEvent, MatchManager } from './state';
import type { GridCoord, TeamId } from './types/game';
import { DraftOverlay, MatchHud, WorldOverlays } from './ui';

function bootstrap(): () => void {
  const app = document.getElementById('app');
  if (!app) {
    throw new Error('Elemento #app non trovato nel DOM');
  }

  const manager = new MatchManager();
  const unitVisuals = new Map<string, UnitVisualHandle>();
  const animatingUnitIds = new Set<string>();

  const waitForAnimationsIdle = (): Promise<void> => {
    if (animatingUnitIds.size === 0) return Promise.resolve();
    return new Promise((resolve) => {
      const startedAt = performance.now();
      const check = () => {
        if (
          animatingUnitIds.size === 0 ||
          manager.getState().phase !== 'AI_TURN' ||
          performance.now() - startedAt > 4000
        ) {
          resolve();
          return;
        }
        window.requestAnimationFrame(check);
      };
      window.requestAnimationFrame(check);
    });
  };

  const aiController = new AITurnController({
    stepDelayMs: 500,
    waitForIdle: waitForAnimationsIdle,
  });

  const sceneManager = new SceneManager({
    container: app,
    defaultTarget: new THREE.Vector3(0, 0.35, 0),
    defaultCameraPosition: new THREE.Vector3(0, 15.2, 16.4),
  });

  const arenaView = new ArenaView(manager.getState().board, {
    initialGridVisible: true,
  });
  sceneManager.scene.add(arenaView.root);

  const entitiesGroup = new THREE.Group();
  entitiesGroup.name = 'match-entities';
  sceneManager.scene.add(entitiesGroup);

  const vfxManager = new VfxManager();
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

  const draftOverlay = new DraftOverlay(app, manager);
  const worldOverlays = new WorldOverlays(app, manager, sceneManager.camera);
  const matchHud = new MatchHud(app, manager, {
    onToggleGrid: () => arenaView.toggleGrid(),
    onResetCamera: () => sceneManager.resetCamera(),
  });

  let hoveredCoord: GridCoord | null = null;
  let reachableMap: Map<string, ReachableTileInfo> = new Map();
  let aiTurnRunning = false;

  const refreshRaycastTargets = (): void => {
    const unitRoots: THREE.Object3D[] = [];
    for (const visual of unitVisuals.values()) {
      if (visual.root.visible) {
        unitRoots.push(visual.root);
      }
    }
    raycaster.setTargets([...arenaView.getRaycastTargets(), ...unitRoots]);
  };

  const syncUnitVisuals = (): void => {
    const state = manager.getState();
    const activeUnitIds = new Set(state.units.map((u) => u.id));

    for (const [id, visual] of unitVisuals.entries()) {
      if (!activeUnitIds.has(id)) {
        entitiesGroup.remove(visual.root);
        visual.dispose();
        unitVisuals.delete(id);
        animatingUnitIds.delete(id);
      }
    }

    for (const unit of state.units) {
      let visual = unitVisuals.get(unit.id);
      if (!visual) {
        visual = createUnitMesh(unit.classId, unit.team, {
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

      if (state.phase === 'DRAFT') {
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

  const syncBoardHighlights = (): void => {
    const state = manager.getState();
    arenaView.clearHighlights();
    arenaView.setPathPreview(null, null);
    arenaView.setLineOfSightPreview(null, null, true);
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
    } else if (manager.canUnitMove(selected.id)) {
      reachableMap = manager.getReachableForUnit(selected.id);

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

      if (manager.canUnitAct(selected.id)) {
        const blockTargets = manager.getValidBlockTargets(selected.id);
        arenaView.setHighlights(
          'ATTACK',
          blockTargets.map((t) => t.position),
        );
      }
    } else if (manager.canUnitAct(selected.id)) {
      const blockTargets = manager.getValidBlockTargets(selected.id);
      arenaView.setHighlights(
        'ATTACK',
        blockTargets.map((t) => t.position),
      );
    }

    updateHoverPathPreview();
  };

  const updateHoverPathPreview = (): void => {
    const state = manager.getState();
    if (state.phase !== 'PLAYER_TURN' || !hoveredCoord) {
      arenaView.setPathPreview(null, null);
      worldOverlays.setHoveredInfo(hoveredCoord, null, null);
      return;
    }

    const selected = state.selectedUnitId
      ? getUnitById(state.units, state.selectedUnitId)
      : null;
    if (!selected || selected.team !== 'PLAYER' || !manager.canUnitMove(selected.id)) {
      arenaView.setPathPreview(null, null);
      worldOverlays.setHoveredInfo(hoveredCoord, null, selected);
      return;
    }

    const mode = manager.getCommandMode();
    if (mode !== 'MOVE' && mode !== 'DEFAULT') {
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

    const availMov = manager.getUnitAvailableMov(selected.id);
    const runtime = manager.getUnitRuntime(selected.id);
    const pathRes = findPath(state.board, selected.position, hoveredCoord, availMov, {
      rollerBoostUsed: runtime.rollerBoostUsed,
    });
    const steps = pathRes?.path ?? info.path;
    arenaView.setPathPreview(selected.position, steps);
    worldOverlays.setHoveredInfo(hoveredCoord, steps, selected);
  };

  const handleStateChanged = (): void => {
    const state = manager.getState();
    draftOverlay.render();
    matchHud.render();
    syncUnitVisuals();
    syncFlagVisuals();
    syncBoardHighlights();

    if (state.phase === 'DRAFT') {
      aiController.cancel();
      aiTurnRunning = false;
    } else if (state.phase === 'AI_TURN' && !aiTurnRunning) {
      aiTurnRunning = true;
      void aiController.executeTurn(manager).finally(() => {
        aiTurnRunning = false;
      });
    }
  };

  const handleAnimationEvent = (ev: MatchAnimationEvent): void => {
    if (ev.type === 'BOARD_CHANGED') {
      const phase = manager.getState().phase;
      if (phase === 'DRAFT' || phase === 'DEPLOYMENT') {
        vfxManager.clear();
      }
      arenaView.refreshBoard(manager.getState().board);
      syncUnitVisuals();
      syncFlagVisuals();
      syncBoardHighlights();
      return;
    }

    if (ev.type === 'UNIT_MOVED') {
      const visual = unitVisuals.get(ev.unitId);
      if (!visual) return;

      for (const step of ev.steps) {
        const pos = gridToWorld(step.coord, step.elevation, 0);
        if (step.moveKind === 'WARP_CONDUIT') {
          vfxManager.playWarp(pos, 0xb84dff);
        } else if (step.moveKind === 'JUMP_PAD') {
          vfxManager.playZoneTrigger(pos, 0x00ffa3);
        } else if (step.specialZoneTriggered === 'PLASMA_HAZARD') {
          vfxManager.playZoneTrigger(pos, 0xff4d00);
        } else if (step.specialZoneTriggered === 'ROLLER_BOOST') {
          vfxManager.playZoneTrigger(pos, 0x00f0ff);
        }
      }

      animatingUnitIds.add(ev.unitId);
      visual.playMovePath(ev.from, ev.fromElev, ev.steps, () => {
        animatingUnitIds.delete(ev.unitId);
        syncUnitVisuals();
        syncFlagVisuals();
      });
      return;
    }

    if (ev.type === 'UNIT_LEAPED') {
      const visual = unitVisuals.get(ev.unitId);
      if (!visual) return;
      animatingUnitIds.add(ev.unitId);
      const fromWorld = gridToWorld(ev.from, ev.fromElev, 0);
      const toWorld = gridToWorld(ev.to, ev.toElev, 0);
      visual.playLeapTo(fromWorld, toWorld, 0.9, 0.3, () => {
        animatingUnitIds.delete(ev.unitId);
        syncUnitVisuals();
        syncFlagVisuals();
      });
      return;
    }

    if (ev.type === 'ABILITY_CAST') {
      const accent = getClassDefinition(ev.classId).accentColorHex;
      const fromWorld = gridToWorld(ev.from, ev.fromElev, 0);
      const toWorld = gridToWorld(ev.to, ev.toElev, 0);
      if (ev.classId === 'NEON_ELF_STRIKER') {
        vfxManager.playWarp(fromWorld, accent);
        vfxManager.playWarp(toWorld, accent);
      } else {
        vfxManager.playAbility(fromWorld, accent);
        if (ev.to.x !== ev.from.x || ev.to.z !== ev.from.z) {
          vfxManager.playAbility(toWorld, accent);
        }
      }
      return;
    }

    if (ev.type === 'FLAG_PICKED_UP') {
      const world = gridToWorld(ev.coord, ev.elev, 0);
      vfxManager.playFlagCapture(world, ev.team === 'PLAYER' ? 0x00f0ff : 0xff1744);
      return;
    }

    if (ev.type === 'FLAG_PASSED') {
      const fromWorld = gridToWorld(ev.from, ev.fromElev, 0);
      const toWorld = gridToWorld(ev.to, ev.toElev, 0);
      vfxManager.playAbility(fromWorld, 0xffd54f);
      vfxManager.playFlagCapture(toWorld, ev.caught ? 0xffd54f : 0xff9100);
      return;
    }

    if (ev.type === 'ROUND_SCORED') {
      const base = manager.getState().flags[ev.team].homePosition;
      const tile = getTile(manager.getState().board, base);
      const world = gridToWorld(base, tile?.elevation ?? 0, 0);
      vfxManager.playFlagCapture(world, ev.team === 'PLAYER' ? 0x00f0ff : 0xff1744);
      return;
    }

    if (ev.type === 'UNIT_STRUCK') {
      const attackerVis = unitVisuals.get(ev.attackerId);
      const targetVis = unitVisuals.get(ev.targetId);
      const targetWorld = gridToWorld(ev.targetCoord, ev.targetElev, 0);
      vfxManager.playImpact(targetWorld, 0xff4d00);

      if (attackerVis) {
        animatingUnitIds.add(ev.attackerId);
        attackerVis.playStrike(targetWorld, () => {
          animatingUnitIds.delete(ev.attackerId);
        });
      }

      if (targetVis && ev.pushedTo && ev.pushedToElev !== undefined) {
        animatingUnitIds.add(ev.targetId);
        const pushWorld = gridToWorld(ev.pushedTo, ev.pushedToElev, 0);
        targetVis.playHitKnockback(pushWorld, 0.2, () => {
          animatingUnitIds.delete(ev.targetId);
          syncUnitVisuals();
          syncFlagVisuals();
        });
      }
    }
  };

  const unsubState = manager.onStateChange(handleStateChanged);
  const unsubAnim = manager.onAnimationEvent(handleAnimationEvent);
  const unsubGridToggle = arenaView.onGridToggle((visible) => {
    matchHud.setGridVisible(visible);
  });

  const unsubHover = raycaster.onHover((hit) => {
    if (!hit || manager.getState().phase === 'DRAFT') {
      hoveredCoord = null;
      arenaView.setHoveredCoord(null);
      matchHud.setHoveredCoord(null);
      updateHoverPathPreview();
      return;
    }

    const coord = arenaView.resolveHitCoord(hit.object, hit.point);
    hoveredCoord = coord;
    arenaView.setHoveredCoord(coord);
    matchHud.setHoveredCoord(coord);
    updateHoverPathPreview();
  });

  const unsubClick = raycaster.onClick((hit) => {
    const state = manager.getState();
    if (state.phase === 'DRAFT' || state.phase === 'ROUND_END' || state.phase === 'MATCH_OVER') {
      return;
    }

    const coord = arenaView.resolveHitCoord(hit.object, hit.point);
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
        if (manager.blockUnit(selected.id, clickedUnit.id)) {
          return;
        }
      }

      if (
        mode === 'PASS' &&
        clickedUnit &&
        clickedUnit.team === 'PLAYER' &&
        clickedUnit.id !== selected.id
      ) {
        if (manager.passFlag(selected.id, clickedUnit.id)) {
          return;
        }
      }
    }

    // Selezione di un atleta alleato sul campo
    if (clickedUnit && clickedUnit.team === 'PLAYER') {
      manager.selectUnit(clickedUnit.id);
      return;
    }

    // Esecuzione movimento in modalità MOVE/DEFAULT
    if (
      selected &&
      selected.team === 'PLAYER' &&
      manager.canUnitMove(selected.id) &&
      (mode === 'MOVE' || mode === 'DEFAULT')
    ) {
      if (reachableMap.has(coordKey(coord))) {
        manager.moveUnit(selected.id, coord);
        return;
      }
    }

    // Ispezione di un'unità nemica
    if (clickedUnit) {
      manager.selectUnit(clickedUnit.id);
    }
  });

  const handleHotkeys = (event: KeyboardEvent): void => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable)
    ) {
      return;
    }

    const state = manager.getState();
    if (state.phase !== 'PLAYER_TURN') return;

    if (event.code === 'Space' || event.key === ' ') {
      event.preventDefault();
      manager.endActiveTurn();
      return;
    }

    if (!state.selectedUnitId) return;
    const selected = getUnitById(state.units, state.selectedUnitId);
    if (!selected || selected.team !== 'PLAYER') return;

    if (event.key === '1' && manager.canUnitMove(selected.id)) {
      manager.setCommandMode('MOVE');
    } else if (event.key === '2' && manager.canUnitAct(selected.id)) {
      manager.setCommandMode('BLOCK');
    } else if (event.key === '3' && manager.canUnitAct(selected.id) && selected.hasFlag) {
      manager.setCommandMode('PASS');
    } else if (event.key === '4' && manager.canUnitAct(selected.id)) {
      manager.setCommandMode('ABILITY');
    } else if (event.key === '5') {
      if (selected.isKnockedDown && !selected.hasMoved) {
        manager.standUp(selected.id);
      } else if (!manager.isUnitTurnDone(selected)) {
        manager.finishUnitActivation(selected.id);
      }
    }
  };
  window.addEventListener('keydown', handleHotkeys);

  const unsubUpdate = sceneManager.onUpdate((dt, elapsed) => {
    arenaView.update(elapsed);
    vfxManager.update(dt);
    flagVisuals.PLAYER.update(elapsed);
    flagVisuals.AI.update(elapsed);
    for (const uv of unitVisuals.values()) {
      uv.update(dt, elapsed);
    }
    worldOverlays.update(unitVisuals);
  });

  matchHud.setGridVisible(arenaView.isGridVisible());
  handleStateChanged();
  sceneManager.start();

  return () => {
    window.removeEventListener('keydown', handleHotkeys);
    aiController.cancel();
    unsubState();
    unsubAnim();
    unsubGridToggle();
    unsubHover();
    unsubClick();
    unsubUpdate();
    for (const uv of unitVisuals.values()) {
      uv.dispose();
    }
    flagVisuals.PLAYER.dispose();
    flagVisuals.AI.dispose();
    vfxManager.dispose();
    worldOverlays.dispose();
    draftOverlay.dispose();
    matchHud.dispose();
    raycaster.dispose();
    arenaView.dispose();
    sceneManager.dispose();
  };
}

const cleanup = bootstrap();

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    cleanup();
  });
}
