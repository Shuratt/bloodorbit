import * as THREE from 'three';
import type { ElevationLevel, GridCoord, TeamId, TileData } from '../types/game';
import { getProceduralTextures } from '../entities/ProceduralTextures';
import {
  ARENA_COLORS,
  BOARD_HEIGHT,
  BOARD_WIDTH,
  ELEVATION_STEP_HEIGHT,
  LOS_UNIT_EYE_ELEVATION,
  PILLAR_WORLD_HEIGHT,
  TILE_SIZE,
} from './constants';
import { getTile, getTileSurfaceY } from './mapGenerator';
import { gridToWorld, worldToGrid } from './worldCoords';
import type { PathStep } from './pathfinding';
import { coordKey, createSpecialZoneVisual, parseCoordKey } from './specialZones';

export type TileHighlightCategory =
  | 'MOVE'
  | 'MOVE_FALL'
  | 'ATTACK'
  | 'PASS'
  | 'DEPLOY'
  | 'JUMP'
  | 'WARP'
  | 'ORIGIN'
  | 'TARGET';

export interface ArenaViewOptions {
  /** Visibilità iniziale della griglia tattica (default: true). */
  initialGridVisible?: boolean;
  /** Abilita l'hotkey tastiera 'G' per attivare/disattivare la griglia (default: true). */
  bindGridHotkey?: boolean;
}

const HIGHLIGHT_STYLES: Record<
  TileHighlightCategory,
  { color: number; opacity: number; yLift: number }
> = {
  MOVE: { color: ARENA_COLORS.playerNeon, opacity: 0.34, yLift: 0.022 },
  MOVE_FALL: { color: ARENA_COLORS.amberWarn, opacity: 0.42, yLift: 0.024 },
  ATTACK: { color: ARENA_COLORS.aiNeon, opacity: 0.44, yLift: 0.026 },
  PASS: { color: 0xffd54f, opacity: 0.46, yLift: 0.027 },
  DEPLOY: { color: 0x4b93ff, opacity: 0.34, yLift: 0.021 },
  JUMP: { color: ARENA_COLORS.emeraldNeon, opacity: 0.44, yLift: 0.025 },
  WARP: { color: ARENA_COLORS.arcaneViolet, opacity: 0.44, yLift: 0.025 },
  ORIGIN: { color: 0xffffff, opacity: 0.48, yLift: 0.029 },
  TARGET: { color: ARENA_COLORS.amberWarn, opacity: 0.5, yLift: 0.031 },
};

/**
 * Renderer 3D modulare dell'arena BloodOrbit 16x10.
 * Costruisce il diorama sospeso cyber-arcano, i blocchi stratificati (h = 0..3),
 * i pilastri, i piedistalli bandiera, le 5 zone speciali animate, la griglia tattica
 * toggleabile (tasto G / API pubblica) e gli overlay cromatici indipendenti dalla griglia.
 */
export class ArenaView {
  public readonly root = new THREE.Group();
  public board: TileData[][];

  private readonly pickTargets: THREE.Object3D[] = [];
  private readonly tilesGroup = new THREE.Group();
  private readonly gridOverlayGroup = new THREE.Group();
  private readonly highlightsGroup = new THREE.Group();
  private readonly pathPreviewGroup = new THREE.Group();
  private readonly losPreviewGroup = new THREE.Group();
  private readonly hoverGroup = new THREE.Group();

  private readonly animatedUpdaters: Array<(elapsed: number) => void> = [];
  private readonly stadiumUpdaters: Array<(elapsed: number) => void> = [];
  private readonly highlightEntries = new Map<TileHighlightCategory, Set<string>>();
  private readonly gridToggleListeners = new Set<(visible: boolean) => void>();

  private readonly hoverBorderMat: THREE.LineBasicMaterial;
  private readonly hoverFillMat: THREE.MeshBasicMaterial;
  private hoverCoord: GridCoord | null = null;
  private gridVisible: boolean;
  private readonly bindGridHotkey: boolean;
  private disposed = false;

  // Risorse condivise da liberare una sola volta in dispose() (non in refreshBoard())
  private readonly sharedGeometries = new Set<THREE.BufferGeometry>();
  private readonly sharedMaterials = new Set<THREE.Material>();

  constructor(board: TileData[][], options: ArenaViewOptions = {}) {
    this.board = board;
    this.root.name = 'bloodorbit-arena';
    this.gridVisible = options.initialGridVisible ?? true;
    this.bindGridHotkey = options.bindGridHotkey ?? true;

    this.hoverFillMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -6,
      polygonOffsetUnits: -6,
    });
    this.hoverBorderMat = new THREE.LineBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
    });
    this.sharedMaterials.add(this.hoverFillMat);
    this.sharedMaterials.add(this.hoverBorderMat);

    this.tilesGroup.name = 'arena-tiles';
    this.buildDioramaChassis();
    this.buildOrbitalStadiumFrame();
    this.buildTilesAndFeatures();
    this.buildTacticalGridOverlay();
    this.buildHoverIndicator();

    this.gridOverlayGroup.visible = this.gridVisible;
    this.root.add(this.tilesGroup);
    this.root.add(this.gridOverlayGroup);
    this.root.add(this.highlightsGroup);
    this.root.add(this.pathPreviewGroup);
    this.root.add(this.losPreviewGroup);
    this.root.add(this.hoverGroup);

    if (this.bindGridHotkey) {
      window.addEventListener('keydown', this.handleKeyDown);
    }
  }

  /**
   * Rigenera i blocchi 3D dell'arena e la griglia tattica dopo modifiche dinamiche
   * (es. Tectonic Holo-Block, scadenza barriere o reset tra round).
   */
  public refreshBoard(nextBoard?: TileData[][]): void {
    if (this.disposed) return;
    if (nextBoard) {
      this.board = nextBoard;
    }

    this.disposeGroupChildren(this.tilesGroup);
    this.disposeGroupChildren(this.gridOverlayGroup);
    this.pickTargets.length = 0;
    this.animatedUpdaters.length = 0;

    this.buildTilesAndFeatures();
    this.buildTacticalGridOverlay();
    this.rebuildHighlightMeshes();
    this.setHoveredCoord(this.hoverCoord);
  }

  public getRaycastTargets(): THREE.Object3D[] {
    return this.pickTargets;
  }

  /**
   * Risolve la coordinata griglia colpita da un raycast.
   * Legge prima `userData.coord` del blocco 3D colpito (accurato a qualsiasi elevazione),
   * con fallback su proiezione mondo -> griglia.
   */
  public resolveHitCoord(
    hitObject: THREE.Object3D | null | undefined,
    hitPoint?: THREE.Vector3,
  ): GridCoord | null {
    let cursor: THREE.Object3D | null | undefined = hitObject;
    while (cursor) {
      const coord = cursor.userData.coord as GridCoord | undefined;
      if (coord) {
        return { x: coord.x, z: coord.z };
      }
      cursor = cursor.parent;
    }
    return hitPoint ? worldToGrid(hitPoint) : null;
  }

  /** Imposta la visibilità della griglia tattica (metodo pubblico per HUD). */
  public setGridVisible(visible: boolean): void {
    if (this.gridVisible === visible) return;
    this.gridVisible = visible;
    this.gridOverlayGroup.visible = visible;
    for (const listener of this.gridToggleListeners) {
      listener(visible);
    }
  }

  public isGridVisible(): boolean {
    return this.gridVisible;
  }

  /** Alterna visibilità della griglia tattica e restituisce il nuovo stato. */
  public toggleGrid(): boolean {
    this.setGridVisible(!this.gridVisible);
    return this.gridVisible;
  }

  public onGridToggle(listener: (visible: boolean) => void): () => void {
    this.gridToggleListeners.add(listener);
    return () => {
      this.gridToggleListeners.delete(listener);
    };
  }

  public setHoveredCoord(coord: GridCoord | null): void {
    this.hoverCoord = coord ? { ...coord } : null;
    if (!coord) {
      this.hoverGroup.visible = false;
      return;
    }

    const tile = getTile(this.board, coord);
    if (!tile) {
      this.hoverGroup.visible = false;
      return;
    }

    const specialLift = tile.specialZone && !tile.hasPillar ? 0.036 : 0;
    const y = tile.hasPillar
      ? getTileSurfaceY(tile.elevation) + PILLAR_WORLD_HEIGHT + 0.028
      : getTileSurfaceY(tile.elevation) + 0.034 + specialLift;
    const pos = gridToWorld(coord, 0, y);
    this.hoverGroup.position.copy(pos);

    if (tile.hasPillar) {
      this.hoverFillMat.color.setHex(ARENA_COLORS.aiNeon);
      this.hoverBorderMat.color.setHex(ARENA_COLORS.aiNeon);
    } else if (tile.specialZone === 'PLASMA_HAZARD') {
      this.hoverFillMat.color.setHex(ARENA_COLORS.plasmaOrange);
      this.hoverBorderMat.color.setHex(ARENA_COLORS.amberWarn);
    } else {
      this.hoverFillMat.color.setHex(ARENA_COLORS.playerNeon);
      this.hoverBorderMat.color.setHex(0xffffff);
    }

    this.hoverGroup.visible = true;
  }

  public getHoveredCoord(): GridCoord | null {
    return this.hoverCoord ? { ...this.hoverCoord } : null;
  }

  /**
   * Evidenzia un insieme di caselle con una categoria semantica cromatica.
   * Rimane visibile anche quando la griglia tattica è nascosta.
   */
  public setHighlights(category: TileHighlightCategory, coords: GridCoord[]): void {
    const keySet = new Set<string>();
    for (const c of coords) {
      if (getTile(this.board, c)) {
        keySet.add(coordKey(c));
      }
    }
    if (keySet.size === 0) {
      this.highlightEntries.delete(category);
    } else {
      this.highlightEntries.set(category, keySet);
    }
    this.rebuildHighlightMeshes();
  }

  public clearHighlights(category?: TileHighlightCategory): void {
    if (category) {
      this.highlightEntries.delete(category);
    } else {
      this.highlightEntries.clear();
    }
    this.rebuildHighlightMeshes();
  }

  /** Mostra il percorso 3D A* calcolato sopra i dislivelli dell'arena. */
  public setPathPreview(origin: GridCoord | null, steps: PathStep[] | null): void {
    this.disposeGroupChildren(this.pathPreviewGroup);

    if (!origin || !steps || steps.length === 0) {
      this.pathPreviewGroup.visible = false;
      return;
    }

    const originTile = getTile(this.board, origin);
    if (!originTile) {
      this.pathPreviewGroup.visible = false;
      return;
    }

    this.pathPreviewGroup.visible = true;
    const points: THREE.Vector3[] = [
      gridToWorld(origin, originTile.elevation, 0.16),
    ];

    let prevElev = originTile.elevation;
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i]!;
      const p = gridToWorld(step.coord, step.elevation, 0.16);

      if (step.moveKind === 'JUMP_PAD') {
        const prevPoint = points[points.length - 1]!;
        const mid = prevPoint.clone().lerp(p, 0.5);
        mid.y = Math.max(prevPoint.y, p.y) + 0.72;
        this.addPathSegment(prevPoint, mid, ARENA_COLORS.emeraldNeon);
        this.addPathSegment(mid, p, ARENA_COLORS.emeraldNeon);
      } else if (step.moveKind === 'WARP_CONDUIT') {
        const prevPoint = points[points.length - 1]!;
        const liftA = prevPoint.clone().add(new THREE.Vector3(0, 0.45, 0));
        const liftB = p.clone().add(new THREE.Vector3(0, 0.45, 0));
        this.addPathSegment(prevPoint, liftA, ARENA_COLORS.arcaneViolet);
        this.addPathSegment(liftA, liftB, ARENA_COLORS.arcaneViolet);
        this.addPathSegment(liftB, p, ARENA_COLORS.arcaneViolet);
      } else {
        const prevPoint = points[points.length - 1]!;
        const segmentColor = step.triggersFallRisk
          ? ARENA_COLORS.amberWarn
          : step.specialZoneTriggered === 'PLASMA_HAZARD'
            ? ARENA_COLORS.plasmaOrange
            : step.elevation > prevElev
              ? 0x70f8ff
              : ARENA_COLORS.playerNeon;
        this.addPathSegment(prevPoint, p, segmentColor);
      }

      // Marker nodo lungo il percorso
      const nodeColor = step.triggersFallRisk
        ? ARENA_COLORS.amberWarn
        : step.moveKind === 'WARP_CONDUIT'
          ? ARENA_COLORS.arcaneViolet
          : step.moveKind === 'JUMP_PAD'
            ? ARENA_COLORS.emeraldNeon
            : i === steps.length - 1
              ? 0xffffff
              : ARENA_COLORS.playerNeon;

      const nodeGeo = new THREE.SphereGeometry(
        i === steps.length - 1 ? 0.08 : 0.06,
        10,
        10,
      );
      const nodeMat = new THREE.MeshBasicMaterial({ color: nodeColor });
      const node = new THREE.Mesh(nodeGeo, nodeMat);
      node.position.copy(p);
      this.pathPreviewGroup.add(node);

      if (i === steps.length - 1) {
        const prevPoint = points[points.length - 1]!;
        const dir = p.clone().sub(prevPoint);
        if (dir.lengthSq() > 1e-5) {
          dir.normalize();
          const arrowGeo = new THREE.ConeGeometry(0.13, 0.28, 12);
          const arrowMat = new THREE.MeshBasicMaterial({ color: nodeColor });
          const arrow = new THREE.Mesh(arrowGeo, arrowMat);
          arrow.position.copy(p).addScaledVector(dir, 0.1);
          arrow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
          this.pathPreviewGroup.add(arrow);
        }
      }

      points.push(p);
      prevElev = step.elevation;
    }
  }

  /** Visualizza il raggio 3D di Linea di Vista tra due caselle. */
  public setLineOfSightPreview(
    from: GridCoord | null,
    to: GridCoord | null,
    clear: boolean,
  ): void {
    this.disposeGroupChildren(this.losPreviewGroup);

    if (!from || !to) {
      this.losPreviewGroup.visible = false;
      return;
    }

    const fromTile = getTile(this.board, from);
    const toTile = getTile(this.board, to);
    if (!fromTile || !toTile) {
      this.losPreviewGroup.visible = false;
      return;
    }

    const pFrom = gridToWorld(
      from,
      fromTile.elevation,
      LOS_UNIT_EYE_ELEVATION * ELEVATION_STEP_HEIGHT,
    );
    const pTo = gridToWorld(
      to,
      toTile.elevation,
      LOS_UNIT_EYE_ELEVATION * ELEVATION_STEP_HEIGHT,
    );

    const color = clear ? ARENA_COLORS.emeraldNeon : ARENA_COLORS.aiNeon;
    this.addLineToGroup(this.losPreviewGroup, pFrom, pTo, color, 0.92);

    const markerGeo = new THREE.SphereGeometry(0.08, 10, 10);
    const markerMat = new THREE.MeshBasicMaterial({ color });
    for (const point of [pFrom, pTo]) {
      const m = new THREE.Mesh(markerGeo.clone(), markerMat.clone());
      m.position.copy(point);
      this.losPreviewGroup.add(m);
    }
    markerGeo.dispose();
    markerMat.dispose();

    this.losPreviewGroup.visible = true;
  }

  /** Aggiorna animazioni procedurali di zone speciali, piedistalli e stadio orbitale. */
  public update(elapsedSeconds: number): void {
    for (const fn of this.stadiumUpdaters) {
      fn(elapsedSeconds);
    }
    for (const fn of this.animatedUpdaters) {
      fn(elapsedSeconds);
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    if (this.bindGridHotkey) {
      window.removeEventListener('keydown', this.handleKeyDown);
    }

    this.gridToggleListeners.clear();
    this.highlightEntries.clear();
    this.disposeGroupChildren(this.highlightsGroup);
    this.disposeGroupChildren(this.pathPreviewGroup);
    this.disposeGroupChildren(this.losPreviewGroup);

    this.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments || obj instanceof THREE.Line || obj instanceof THREE.Points) {
        if (!this.sharedGeometries.has(obj.geometry)) {
          obj.geometry.dispose();
        }
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (!this.sharedMaterials.has(m)) {
            m.dispose();
          }
        }
      }
    });

    for (const geo of this.sharedGeometries) {
      geo.dispose();
    }
    for (const mat of this.sharedMaterials) {
      mat.dispose();
    }
    this.sharedGeometries.clear();
    this.sharedMaterials.clear();
  }

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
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

    if (event.key === 'g' || event.key === 'G') {
      this.toggleGrid();
    }
  };

  private buildDioramaChassis(): void {
    const chassisGroup = new THREE.Group();
    chassisGroup.name = 'diorama-chassis';
    const tex = getProceduralTextures();

    // Piattaforma principale cyber-metallica con pannellatura PBR
    const deckGeo = new THREE.BoxGeometry(BOARD_WIDTH + 0.78, 0.26, BOARD_HEIGHT + 0.78);
    const deckMat = new THREE.MeshPhysicalMaterial({
      color: 0x0b1324,
      metalness: 0.8,
      roughness: 0.56,
      bumpMap: tex.armorBump,
      bumpScale: 0.014,
      roughnessMap: tex.armorRoughness,
      clearcoat: 0.25,
    });
    const deckMesh = new THREE.Mesh(deckGeo, deckMat);
    deckMesh.position.y = -0.15;
    deckMesh.receiveShadow = true;
    chassisGroup.add(deckMesh);

    // Chiglia inferiore smussata del diorama sospeso
    const underHullGeo = new THREE.BoxGeometry(BOARD_WIDTH - 0.5, 0.46, BOARD_HEIGHT - 0.5);
    const underHullMat = new THREE.MeshPhysicalMaterial({
      color: ARENA_COLORS.chassisDark,
      metalness: 0.84,
      roughness: 0.54,
      bumpMap: tex.brushedBump,
      bumpScale: 0.01,
      roughnessMap: tex.brushedRoughness,
    });
    const underHull = new THREE.Mesh(underHullGeo, underHullMat);
    underHull.position.y = -0.5;
    chassisGroup.add(underHull);

    // Fascia runica luminosa sotto-bordo lungo tutto il perimetro sospeso
    const coreBandGeo = new THREE.BoxGeometry(BOARD_WIDTH + 0.52, 0.06, BOARD_HEIGHT + 0.52);
    const coreBandMat = new THREE.MeshStandardMaterial({
      color: 0x164a85,
      emissive: 0x2a88e0,
      emissiveMap: tex.arcaneEmissive,
      emissiveIntensity: 1.65,
      metalness: 0.4,
      roughness: 0.25,
    });
    const coreBand = new THREE.Mesh(coreBandGeo, coreBandMat);
    coreBand.position.y = -0.29;
    chassisGroup.add(coreBand);

    // Bordi laterali Ciano (PLAYER, x < 0) e Cremisi (AI, x > 0)
    const halfW = BOARD_WIDTH / 2;
    const halfH = BOARD_HEIGHT / 2;

    const endRailGeo = new THREE.BoxGeometry(0.15, 0.16, BOARD_HEIGHT + 0.82);
    const cyanEndRail = new THREE.Mesh(
      endRailGeo,
      new THREE.MeshStandardMaterial({
        color: ARENA_COLORS.playerNeon,
        emissive: ARENA_COLORS.playerNeon,
        emissiveIntensity: 2.25,
      }),
    );
    cyanEndRail.position.set(-halfW - 0.39, -0.02, 0);
    chassisGroup.add(cyanEndRail);

    const crimsonEndRail = new THREE.Mesh(
      endRailGeo,
      new THREE.MeshStandardMaterial({
        color: ARENA_COLORS.aiNeon,
        emissive: ARENA_COLORS.aiNeon,
        emissiveIntensity: 2.25,
      }),
    );
    crimsonEndRail.position.set(halfW + 0.39, -0.02, 0);
    chassisGroup.add(crimsonEndRail);

    // Bordi laterali Nord/Sud divisi a metà tra PLAYER (Ciano) e AI (Cremisi)
    const halfSideRailGeo = new THREE.BoxGeometry(halfW + 0.32, 0.1, 0.12);
    const cyanSideMat = new THREE.MeshStandardMaterial({
      color: ARENA_COLORS.playerNeon,
      emissive: ARENA_COLORS.playerNeon,
      emissiveIntensity: 1.9,
    });
    const crimsonSideMat = new THREE.MeshStandardMaterial({
      color: ARENA_COLORS.aiNeon,
      emissive: ARENA_COLORS.aiNeon,
      emissiveIntensity: 1.9,
    });

    for (const zSide of [-halfH - 0.37, halfH + 0.37]) {
      const leftSide = new THREE.Mesh(halfSideRailGeo, cyanSideMat);
      leftSide.position.set(-halfW / 2 - 0.16, -0.03, zSide);
      chassisGroup.add(leftSide);

      const rightSide = new THREE.Mesh(halfSideRailGeo, crimsonSideMat);
      rightSide.position.set(halfW / 2 + 0.16, -0.03, zSide);
      chassisGroup.add(rightSide);
    }

    // Linea mediana centrale (metà campo) sottile luminosa
    const midLineGeo = new THREE.BoxGeometry(0.055, 0.012, BOARD_HEIGHT + 0.2);
    const midLineMat = new THREE.MeshStandardMaterial({
      color: 0xaad4ff,
      emissive: 0x4da6ff,
      emissiveIntensity: 1.75,
    });
    const midLine = new THREE.Mesh(midLineGeo, midLineMat);
    midLine.position.set(0, 0.004, 0);
    chassisGroup.add(midLine);

    // Stabilizzatori runici ai 4 angoli del diorama sospeso
    const finGeo = new THREE.BoxGeometry(0.54, 0.68, 0.54);
    const finMat = new THREE.MeshPhysicalMaterial({
      color: 0x111e38,
      metalness: 0.82,
      roughness: 0.5,
      bumpMap: tex.armorBump,
      bumpScale: 0.014,
      roughnessMap: tex.armorRoughness,
    });
    const finGlowGeo = new THREE.BoxGeometry(0.24, 0.08, 0.24);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const fin = new THREE.Mesh(finGeo, finMat);
        fin.position.set(sx * (halfW + 0.32), -0.38, sz * (halfH + 0.32));
        chassisGroup.add(fin);

        const glowMat = new THREE.MeshStandardMaterial({
          color: sx < 0 ? ARENA_COLORS.playerNeon : ARENA_COLORS.aiNeon,
          emissive: sx < 0 ? ARENA_COLORS.playerNeon : ARENA_COLORS.aiNeon,
          emissiveIntensity: 2.3,
        });
        const finGlow = new THREE.Mesh(finGlowGeo, glowMat);
        finGlow.position.set(sx * (halfW + 0.32), -0.74, sz * (halfH + 0.32));
        chassisGroup.add(finGlow);
      }
    }

    this.root.add(chassisGroup);
  }

  /**
   * Cornice architettonica "Stadio Orbitale" cyber-fantasy non cliccabile dal raycaster:
   * - tralicci metallici inclinati sotto la scocca
   * - reattore/anello energetico pulsante sotto il campo
   * - 4 piloni riflettori angolari con fasci di luce volumetrica additivi
   * - barriere perimetrali olografiche basse
   * - anelli/archi di colosseo orbitale e detriti/polvere su più piani di profondità
   */
  private buildOrbitalStadiumFrame(): void {
    const stadium = new THREE.Group();
    stadium.name = 'orbital-stadium-backdrop';
    const tex = getProceduralTextures();

    const halfW = BOARD_WIDTH / 2;
    const halfH = BOARD_HEIGHT / 2;

    const steelMat = new THREE.MeshPhysicalMaterial({
      color: 0x162236,
      metalness: 0.84,
      roughness: 0.56,
      bumpMap: tex.brushedBump,
      bumpScale: 0.012,
      roughnessMap: tex.brushedRoughness,
      clearcoat: 0.22,
    });
    const darkHullMat = new THREE.MeshPhysicalMaterial({
      color: 0x0b1222,
      metalness: 0.78,
      roughness: 0.62,
      bumpMap: tex.armorBump,
      bumpScale: 0.018,
      roughnessMap: tex.armorRoughness,
    });
    const cyanEmissiveMat = new THREE.MeshStandardMaterial({
      color: ARENA_COLORS.playerNeon,
      emissive: ARENA_COLORS.playerNeon,
      emissiveMap: tex.arcaneEmissive,
      emissiveIntensity: 2.1,
    });
    const crimsonEmissiveMat = new THREE.MeshStandardMaterial({
      color: ARENA_COLORS.aiNeon,
      emissive: ARENA_COLORS.aiNeon,
      emissiveMap: tex.arcaneEmissive,
      emissiveIntensity: 2.1,
    });
    const violetEmissiveMat = new THREE.MeshStandardMaterial({
      color: ARENA_COLORS.arcaneViolet,
      emissive: ARENA_COLORS.arcaneViolet,
      emissiveIntensity: 1.9,
    });

    this.sharedMaterials.add(steelMat);
    this.sharedMaterials.add(darkHullMat);
    this.sharedMaterials.add(cyanEmissiveMat);
    this.sharedMaterials.add(crimsonEmissiveMat);
    this.sharedMaterials.add(violetEmissiveMat);

    // 1. Tralicci metallici inclinati sotto la scocca + anello culla inferiore
    const strutGeo = new THREE.BoxGeometry(0.32, 4.4, 0.36);
    this.sharedGeometries.add(strutGeo);
    const strutAnchors: Array<[number, number]> = [
      [-6.8, -4.7], [-2.4, -4.7], [2.4, -4.7], [6.8, -4.7],
      [-6.8, 4.7], [-2.4, 4.7], [2.4, 4.7], [6.8, 4.7],
      [-7.9, -2.1], [-7.9, 2.1], [7.9, -2.1], [7.9, 2.1],
    ];
    const up = new THREE.Vector3(0, 1, 0);
    for (const [ax, az] of strutAnchors) {
      const topPt = new THREE.Vector3(ax, -0.58, az);
      const radialLen = Math.hypot(ax, az);
      const botPt = new THREE.Vector3(
        (ax / radialLen) * 5.1,
        -3.55,
        (az / radialLen) * 3.8,
      );
      const strut = new THREE.Mesh(strutGeo, steelMat);
      strut.position.copy(topPt).lerp(botPt, 0.5);
      const dir = topPt.clone().sub(botPt);
      strut.scale.y = dir.length() / 4.4;
      strut.quaternion.setFromUnitVectors(up, dir.normalize());
      stadium.add(strut);
    }

    const cradleRingGeo = new THREE.TorusGeometry(6.1, 0.32, 10, 48);
    cradleRingGeo.rotateX(Math.PI / 2);
    const cradleRing = new THREE.Mesh(cradleRingGeo, darkHullMat);
    cradleRing.scale.set(1.16, 1, 0.86);
    cradleRing.position.y = -3.55;
    stadium.add(cradleRing);

    // 2. Reattore / Anello Energetico pulsante sotto il campo
    const reactorOuterMat = new THREE.MeshStandardMaterial({
      color: 0x2ec8ff,
      emissive: 0x00bfff,
      emissiveIntensity: 2.25,
    });
    const reactorInnerMat = new THREE.MeshStandardMaterial({
      color: 0xb84dff,
      emissive: 0xb84dff,
      emissiveMap: tex.arcaneEmissive,
      emissiveIntensity: 2.45,
    });
    const reactorOuter = new THREE.Mesh(
      new THREE.TorusGeometry(5.55, 0.14, 10, 64).rotateX(Math.PI / 2),
      reactorOuterMat,
    );
    reactorOuter.scale.set(1.14, 1, 0.84);
    reactorOuter.position.y = -2.65;
    stadium.add(reactorOuter);

    const reactorInner = new THREE.Mesh(
      new THREE.TorusGeometry(3.3, 0.18, 12, 32).rotateX(Math.PI / 2),
      reactorInnerMat,
    );
    reactorInner.position.y = -3.25;
    stadium.add(reactorInner);

    const reactorCore = new THREE.Mesh(
      new THREE.CylinderGeometry(2.15, 1.4, 1.05, 8),
      steelMat,
    );
    reactorCore.position.y = -3.45;
    stadium.add(reactorCore);

    const reactorOrb = new THREE.Mesh(
      new THREE.IcosahedronGeometry(1.1, 1),
      reactorOuterMat,
    );
    reactorOrb.position.y = -3.05;
    stadium.add(reactorOrb);

    // 3. Gradinate / Anello Colosseo Orbitale e Archi Endzone
    const apronSegGeo = new THREE.BoxGeometry(3.8, 0.9, 2.2);
    const tierLightGeo = new THREE.BoxGeometry(3.4, 0.08, 0.14);
    this.sharedGeometries.add(apronSegGeo);
    this.sharedGeometries.add(tierLightGeo);

    const tierCount = 24;
    for (let i = 0; i < tierCount; i++) {
      const ang = (i / tierCount) * Math.PI * 2;
      const rx = 13.8;
      const rz = 10.6;
      const px = Math.cos(ang) * rx;
      const pz = Math.sin(ang) * rz;

      const block = new THREE.Mesh(apronSegGeo, darkHullMat);
      block.position.set(px, -1.65, pz);
      block.lookAt(0, -0.4, 0);
      block.rotateX(0.35);
      stadium.add(block);

      const isPlayerSide = px < -0.5;
      const isMid = Math.abs(px) <= 0.5;
      const lightMat = isMid
        ? violetEmissiveMat
        : isPlayerSide
          ? cyanEmissiveMat
          : crimsonEmissiveMat;

      const strip = new THREE.Mesh(tierLightGeo, lightMat);
      strip.position.set(px * 0.92, -1.12, pz * 0.92);
      strip.lookAt(0, -0.4, 0);
      stadium.add(strip);
    }

    // Due grandi archi energetici alle spalle delle Endzone
    for (const [side, glowMat] of [
      [-1, cyanEmissiveMat],
      [1, crimsonEmissiveMat],
    ] as const) {
      const archGeo = new THREE.TorusGeometry(6.8, 0.28, 10, 40, Math.PI);
      const arch = new THREE.Mesh(archGeo, steelMat);
      arch.rotation.y = Math.PI / 2;
      arch.position.set(side * (halfW + 4.8), -1.8, 0);
      stadium.add(arch);

      const archGlow = new THREE.Mesh(
        new THREE.TorusGeometry(6.48, 0.09, 8, 40, Math.PI),
        glowMat,
      );
      archGlow.rotation.y = Math.PI / 2;
      archGlow.position.set(side * (halfW + 4.72), -1.8, 0);
      stadium.add(archGlow);
    }

    // 4. 4 Piloni Riflettori Angolari con Fasci Volumetrici Simulati
    const pylonBodyGeo = new THREE.CylinderGeometry(0.24, 0.42, 7.6, 6);
    const pylonCollarGeo = new THREE.CylinderGeometry(0.46, 0.46, 0.22, 6);
    const pylonHeadGeo = new THREE.BoxGeometry(0.95, 0.44, 0.56);
    const beamConeGeo = new THREE.ConeGeometry(3.2, 11.5, 20, 1, true);
    beamConeGeo.translate(0, -5.75, 0); // Apice al riflettore
    this.sharedGeometries.add(pylonBodyGeo);
    this.sharedGeometries.add(pylonCollarGeo);
    this.sharedGeometries.add(pylonHeadGeo);
    this.sharedGeometries.add(beamConeGeo);

    const volumetricBeams: THREE.MeshBasicMaterial[] = [];
    for (const sx of [-1, 1] as const) {
      for (const sz of [-1, 1] as const) {
        const pylonGroup = new THREE.Group();
        const px = sx * (halfW + 1.95);
        const pz = sz * (halfH + 1.85);
        pylonGroup.position.set(px, 0, pz);

        const accentMat = sx < 0 ? cyanEmissiveMat : crimsonEmissiveMat;
        const beamColor = sx < 0 ? 0x62e8ff : 0xff5a7a;

        const basePlinth = new THREE.Mesh(
          new THREE.CylinderGeometry(0.62, 0.8, 0.8, 6),
          darkHullMat,
        );
        basePlinth.position.y = -0.5;
        pylonGroup.add(basePlinth);

        const tower = new THREE.Mesh(pylonBodyGeo, steelMat);
        tower.position.set(0, 3.1, 0);
        tower.rotation.z = sx * 0.08;
        tower.rotation.x = sz * -0.06;
        pylonGroup.add(tower);

        for (const cy of [1.6, 3.8, 6.0]) {
          const collar = new THREE.Mesh(pylonCollarGeo, accentMat);
          collar.position.set(-sx * (cy * 0.075), cy, -sz * (cy * 0.055));
          pylonGroup.add(collar);
        }

        const headPos = new THREE.Vector3(-sx * 0.56, 6.95, -sz * 0.42);
        const targetPos = new THREE.Vector3(sx * 1.4, 0, sz * 0.5);
        const headGroup = new THREE.Group();
        headGroup.position.copy(headPos);
        headGroup.lookAt(targetPos);

        const lampBox = new THREE.Mesh(pylonHeadGeo, steelMat);
        headGroup.add(lampBox);

        const lens = new THREE.Mesh(
          new THREE.PlaneGeometry(0.76, 0.28),
          accentMat,
        );
        lens.position.z = 0.29;
        headGroup.add(lens);

        // Fascio volumetrico additivo ultra-morbido rivolto verso il campo
        const beamMat = new THREE.MeshBasicMaterial({
          color: beamColor,
          alphaMap: tex.beamGradient,
          transparent: true,
          opacity: 0.085,
          side: THREE.DoubleSide,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        });
        volumetricBeams.push(beamMat);
        const beam = new THREE.Mesh(beamConeGeo, beamMat);
        beam.rotation.x = -Math.PI / 2;
        headGroup.add(beam);

        pylonGroup.add(headGroup);
        stadium.add(pylonGroup);
      }
    }

    // 5. Barriere Perimetrali Olografiche Basse (non bloccano mai visuale o click)
    const holoPostGeo = new THREE.BoxGeometry(0.08, 0.48, 0.08);
    this.sharedGeometries.add(holoPostGeo);
    const makeHoloFence = (
      x: number,
      z: number,
      length: number,
      rotY: number,
      colorHex: number,
    ): void => {
      const fMat = new THREE.MeshStandardMaterial({
        color: colorHex,
        emissive: colorHex,
        emissiveMap: tex.arcaneEmissive,
        emissiveIntensity: 1.55,
        transparent: true,
        opacity: 0.26,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const panel = new THREE.Mesh(new THREE.PlaneGeometry(length, 0.36), fMat);
      panel.position.set(x, 0.22, z);
      panel.rotation.y = rotY;
      stadium.add(panel);
    };

    // Lato Ovest (Player Cyan) & Est (AI Crimson)
    makeHoloFence(-halfW - 0.42, 0, BOARD_HEIGHT + 0.64, Math.PI / 2, ARENA_COLORS.playerNeon);
    makeHoloFence(halfW + 0.42, 0, BOARD_HEIGHT + 0.64, Math.PI / 2, ARENA_COLORS.aiNeon);

    // Lati Nord & Sud spezzati a metà campo
    for (const zEdge of [-halfH - 0.42, halfH + 0.42]) {
      makeHoloFence(-halfW / 2 - 0.16, zEdge, halfW + 0.24, 0, ARENA_COLORS.playerNeon);
      makeHoloFence(halfW / 2 + 0.16, zEdge, halfW + 0.24, 0, ARENA_COLORS.aiNeon);

      for (const px of [-halfW - 0.36, -halfW * 0.5, 0, halfW * 0.5, halfW + 0.36]) {
        const post = new THREE.Mesh(holoPostGeo, steelMat);
        post.position.set(px, 0.2, zEdge);
        stadium.add(post);
      }
    }

    // 6. Detriti / Frammenti Architettonici Orbitali e Polvere su più piani di profondità
    const debrisNearGroup = new THREE.Group();
    const debrisFarGroup = new THREE.Group();
    const shardGeo = new THREE.OctahedronGeometry(1, 0);
    this.sharedGeometries.add(shardGeo);

    for (let i = 0; i < 28; i++) {
      const far = i >= 12;
      const group = far ? debrisFarGroup : debrisNearGroup;
      const angle = (i / (far ? 16 : 12)) * Math.PI * 2 + (far ? 0.3 : 0);
      const radius = far ? 22 + (i % 5) * 2.8 : 15.6 + (i % 3) * 1.4;
      const y = far ? -5.5 + ((i * 7) % 14) : -4.2 + ((i * 5) % 8);

      const shard = new THREE.Mesh(
        shardGeo,
        i % 4 === 0 ? steelMat : darkHullMat,
      );
      shard.position.set(Math.cos(angle) * radius, y, Math.sin(angle) * radius);
      shard.scale.set(
        0.35 + (i % 4) * 0.28,
        0.22 + (i % 3) * 0.2,
        0.4 + ((i + 1) % 4) * 0.26,
      );
      shard.rotation.set(i * 0.4, i * 0.9, i * 0.25);
      group.add(shard);
    }
    stadium.add(debrisNearGroup, debrisFarGroup);

    // Particelle orbitali su 2 fasce di profondità (atmosfera stadio)
    const dustCount = 320;
    const dustPos = new Float32Array(dustCount * 3);
    const dustCol = new Float32Array(dustCount * 3);
    const cCyan = new THREE.Color(0x00e5ff);
    const cCrimson = new THREE.Color(0xff2c55);
    const cViolet = new THREE.Color(0x9b5cff);
    for (let i = 0; i < dustCount; i++) {
      const layerFar = i % 2 === 0;
      const r = layerFar ? 18 + (i % 19) * 0.9 : 11 + (i % 13) * 0.7;
      const ang = (i * 2.39996) % (Math.PI * 2);
      dustPos[i * 3] = Math.cos(ang) * r;
      dustPos[i * 3 + 1] = layerFar ? -6 + ((i * 3) % 15) : -2.2 + ((i * 5) % 9);
      dustPos[i * 3 + 2] = Math.sin(ang) * r;

      const pick = i % 3 === 0 ? cCyan : i % 3 === 1 ? cCrimson : cViolet;
      dustCol[i * 3] = pick.r;
      dustCol[i * 3 + 1] = pick.g;
      dustCol[i * 3 + 2] = pick.b;
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
    dustGeo.setAttribute('color', new THREE.BufferAttribute(dustCol, 3));
    const dustMat = new THREE.PointsMaterial({
      size: 0.24,
      map: tex.particleGlow,
      alphaTest: 0.01,
      vertexColors: true,
      transparent: true,
      opacity: 0.7,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const dustField = new THREE.Points(dustGeo, dustMat);
    stadium.add(dustField);

    this.stadiumUpdaters.push((elapsed) => {
      reactorOuter.rotation.z = elapsed * 0.18;
      reactorInner.rotation.z = -elapsed * 0.42;
      reactorOrb.rotation.y = elapsed * 0.55;
      reactorOrb.rotation.x = Math.sin(elapsed * 0.4) * 0.25;
      const pulse = 0.5 + 0.5 * Math.sin(elapsed * 2.3);
      reactorOuterMat.emissiveIntensity = 1.65 + pulse * 1.15;
      reactorInnerMat.emissiveIntensity = 1.8 + (1 - pulse) * 1.1;

      debrisNearGroup.rotation.y = elapsed * 0.035;
      debrisFarGroup.rotation.y = -elapsed * 0.018;
      dustField.rotation.y = elapsed * 0.012;

      volumetricBeams.forEach((bMat, idx) => {
        bMat.opacity = 0.068 + 0.025 * Math.sin(elapsed * 1.15 + idx * 1.57);
      });
    });

    this.root.add(stadium);
  }

  private buildTilesAndFeatures(): void {
    const tilesGroup = this.tilesGroup;
    const tex = getProceduralTextures();

    // Geometrie condivise per i blocchi stratificati stile Santorini cyber-arcano con bordi smussati
    const chamferCapShape = new THREE.Shape();
    const s = 0.44;
    const ch = 0.06;
    chamferCapShape.moveTo(-s + ch, -s);
    chamferCapShape.lineTo(s - ch, -s);
    chamferCapShape.lineTo(s, -s + ch);
    chamferCapShape.lineTo(s, s - ch);
    chamferCapShape.lineTo(s - ch, s);
    chamferCapShape.lineTo(-s + ch, s);
    chamferCapShape.lineTo(-s, s - ch);
    chamferCapShape.lineTo(-s, -s + ch);
    chamferCapShape.closePath();

    const basePlateGeo = new THREE.BoxGeometry(0.95, 0.04, 0.95);
    const tierBodyGeo = new THREE.BoxGeometry(0.93, ELEVATION_STEP_HEIGHT - 0.048, 0.93);
    const tierSeamGeo = new THREE.BoxGeometry(0.968, 0.032, 0.968);
    const capPlateGeo = new THREE.ExtrudeGeometry(chamferCapShape, {
      depth: 0.036,
      bevelEnabled: true,
      bevelSegments: 2,
      bevelSize: 0.016,
      bevelThickness: 0.01,
    });
    capPlateGeo.rotateX(Math.PI / 2);
    capPlateGeo.translate(0, 0.018, 0);
    capPlateGeo.computeVertexNormals();

    const runeInlayGeo = new THREE.RingGeometry(0.24, 0.295, 4).rotateX(-Math.PI / 2);

    this.sharedGeometries.add(basePlateGeo);
    this.sharedGeometries.add(tierBodyGeo);
    this.sharedGeometries.add(tierSeamGeo);
    this.sharedGeometries.add(capPlateGeo);
    this.sharedGeometries.add(runeInlayGeo);

    const tierSideMat = new THREE.MeshPhysicalMaterial({
      color: ARENA_COLORS.tierSideDark,
      metalness: 0.72,
      roughness: 0.58,
      bumpMap: tex.armorBump,
      bumpScale: 0.016,
      roughnessMap: tex.armorRoughness,
      clearcoat: 0.16,
    });
    const tierSeamMat = new THREE.MeshStandardMaterial({
      color: ARENA_COLORS.tierSeamGlow,
      emissive: 0x3b8fff,
      emissiveMap: tex.arcaneEmissive,
      emissiveIntensity: 1.55,
      metalness: 0.35,
      roughness: 0.22,
    });
    this.sharedMaterials.add(tierSideMat);
    this.sharedMaterials.add(tierSeamMat);

    const topMaterials: Record<ElevationLevel, THREE.MeshPhysicalMaterial> = {
      0: this.createTopMaterial(0),
      1: this.createTopMaterial(1),
      2: this.createTopMaterial(2),
      3: this.createTopMaterial(3),
    };
    const rimMaterials: Record<ElevationLevel, THREE.MeshStandardMaterial> = {
      0: this.createRimMaterial(0),
      1: this.createRimMaterial(1),
      2: this.createRimMaterial(2),
      3: this.createRimMaterial(3),
    };

    for (const row of this.board) {
      for (const tile of row) {
        const tileGroup = new THREE.Group();
        const worldPos = gridToWorld(tile.coord, 0, 0);
        tileGroup.position.set(worldPos.x, 0, worldPos.z);

        // 1. Piastra base o strati impilati h = 0..3 con cornici smussate e fessure emissive
        if (tile.elevation === 0) {
          const plate = new THREE.Mesh(basePlateGeo, topMaterials[0]);
          plate.position.y = -0.02;
          plate.receiveShadow = true;
          plate.userData.coord = tile.coord;
          tileGroup.add(plate);
          this.pickTargets.push(plate);
        } else {
          for (let tier = 1; tier <= tile.elevation; tier++) {
            const tierBottom = (tier - 1) * ELEVATION_STEP_HEIGHT;

            const body = new THREE.Mesh(tierBodyGeo, tierSideMat);
            body.position.y = tierBottom + (ELEVATION_STEP_HEIGHT - 0.048) / 2;
            body.castShadow = true;
            body.receiveShadow = true;
            tileGroup.add(body);

            const seam = new THREE.Mesh(
              tierSeamGeo,
              tier === tile.elevation ? rimMaterials[tile.elevation] : tierSeamMat,
            );
            seam.position.y = tierBottom + ELEVATION_STEP_HEIGHT - 0.036;
            seam.receiveShadow = true;
            tileGroup.add(seam);
          }

          const cap = new THREE.Mesh(capPlateGeo, topMaterials[tile.elevation]);
          cap.position.y = getTileSurfaceY(tile.elevation) - 0.028;
          cap.castShadow = true;
          cap.receiveShadow = true;
          cap.userData.coord = tile.coord;
          tileGroup.add(cap);
          this.pickTargets.push(cap);
        }

        const surfaceY = getTileSurfaceY(tile.elevation);

        // 2. Intarsio runico luminoso su blocchi elevati h >= 2
        if (
          tile.elevation >= 2 &&
          !tile.hasPillar &&
          !tile.specialZone &&
          !tile.flagBaseTeam
        ) {
          const runeMat = new THREE.MeshBasicMaterial({
            color: ARENA_COLORS.elevationRim[tile.elevation],
            transparent: true,
            opacity: 0.62,
            side: THREE.DoubleSide,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
            polygonOffset: true,
            polygonOffsetFactor: -1,
            polygonOffsetUnits: -1,
          });
          const rune = new THREE.Mesh(runeInlayGeo, runeMat);
          rune.position.y = surfaceY + 0.008;
          rune.rotation.y = Math.PI / 4;
          tileGroup.add(rune);
        }

        // 3. Strisce Goal Zone (Endzone x = 0 / x = 15)
        if (tile.goalTeam && !tile.flagBaseTeam) {
          this.attachGoalZoneAccent(tileGroup, tile.goalTeam, surfaceY);
        }

        // 4. Piedistallo Base Bandiera
        if (tile.flagBaseTeam) {
          this.attachFlagPedestal(tileGroup, tile.flagBaseTeam, surfaceY);
        }

        // 5. Pilastro scolpito invalicabile (blocca movimento e LoS)
        if (tile.hasPillar) {
          const pillarHitMesh = this.attachPillar(tileGroup, tile, surfaceY);
          this.pickTargets.push(pillarHitMesh);
        }

        // 6. Zone Speciali procedurali animate
        if (tile.specialZone && !tile.hasPillar) {
          const visual = createSpecialZoneVisual(tile.specialZone);
          visual.group.position.y = surfaceY;
          tileGroup.add(visual.group);
          this.animatedUpdaters.push(visual.update);
        }

        tilesGroup.add(tileGroup);
      }
    }
  }

  private createTopMaterial(elevation: ElevationLevel): THREE.MeshPhysicalMaterial {
    const tex = getProceduralTextures();
    const mat = new THREE.MeshPhysicalMaterial({
      color: ARENA_COLORS.elevationTop[elevation],
      metalness: 0.44 + elevation * 0.06,
      roughness: 0.72 - elevation * 0.05,
      bumpMap: tex.arenaDeckBump,
      bumpScale: 0.015,
      roughnessMap: tex.arenaDeckRoughness,
      clearcoat: 0.14 + elevation * 0.06,
      clearcoatRoughness: 0.42,
    });
    this.sharedMaterials.add(mat);
    return mat;
  }

  private createRimMaterial(elevation: ElevationLevel): THREE.MeshStandardMaterial {
    const tex = getProceduralTextures();
    const mat = new THREE.MeshStandardMaterial({
      color: ARENA_COLORS.elevationRim[elevation],
      emissive: ARENA_COLORS.elevationRim[elevation],
      emissiveMap: tex.arcaneEmissive,
      emissiveIntensity: 1.15 + elevation * 0.25,
      metalness: 0.4,
      roughness: 0.25,
    });
    this.sharedMaterials.add(mat);
    return mat;
  }

  private attachGoalZoneAccent(
    tileGroup: THREE.Group,
    team: TeamId,
    surfaceY: number,
  ): void {
    const color = team === 'PLAYER' ? ARENA_COLORS.playerNeon : ARENA_COLORS.aiNeon;
    const stripGeo = new THREE.PlaneGeometry(0.84, 0.84).rotateX(-Math.PI / 2);
    const stripMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const fill = new THREE.Mesh(stripGeo, stripMat);
    fill.position.y = surfaceY + 0.008;
    tileGroup.add(fill);

    const barGeo = new THREE.BoxGeometry(0.08, 0.018, 0.88);
    const barMat = new THREE.MeshStandardMaterial({
      color,
      emissive: color,
      emissiveIntensity: 1.45,
    });
    const bar = new THREE.Mesh(barGeo, barMat);
    bar.position.set(team === 'PLAYER' ? -0.4 : 0.4, surfaceY + 0.014, 0);
    tileGroup.add(bar);
  }

  private attachFlagPedestal(
    tileGroup: THREE.Group,
    team: TeamId,
    surfaceY: number,
  ): void {
    const color = team === 'PLAYER' ? ARENA_COLORS.playerNeon : ARENA_COLORS.aiNeon;

    const plinth = new THREE.Mesh(
      new THREE.CylinderGeometry(0.36, 0.44, 0.12, 8),
      new THREE.MeshStandardMaterial({
        color: 0x16223c,
        metalness: 0.78,
        roughness: 0.24,
      }),
    );
    plinth.position.y = surfaceY + 0.06;
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    tileGroup.add(plinth);

    const beaconRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.31, 0.03, 10, 24),
      new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 1.9,
      }),
    );
    beaconRing.rotation.x = Math.PI / 2;
    beaconRing.position.y = surfaceY + 0.13;
    tileGroup.add(beaconRing);

    // Sottile asta + ologramma bandiera al piedistallo
    const pole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.025, 0.032, 0.85, 8),
      new THREE.MeshStandardMaterial({
        color: 0xd0e3ff,
        metalness: 0.85,
        roughness: 0.2,
      }),
    );
    pole.position.y = surfaceY + 0.54;
    pole.castShadow = true;
    tileGroup.add(pole);

    const crestMat = new THREE.MeshStandardMaterial({
      color,
      emissive: color,
      emissiveIntensity: 2.1,
      roughness: 0.15,
    });
    const flagCrest = new THREE.Mesh(new THREE.OctahedronGeometry(0.16, 0), crestMat);
    flagCrest.position.y = surfaceY + 0.92;
    flagCrest.scale.set(0.85, 1.35, 0.85);
    tileGroup.add(flagCrest);

    this.animatedUpdaters.push((elapsed) => {
      flagCrest.rotation.y = elapsed * 1.4;
      flagCrest.position.y = surfaceY + 0.92 + Math.sin(elapsed * 2.4) * 0.04;
    });
  }

  private attachPillar(
    tileGroup: THREE.Group,
    tile: TileData,
    surfaceY: number,
  ): THREE.Mesh {
    const tex = getProceduralTextures();
    const pillarGroup = new THREE.Group();
    pillarGroup.position.y = surfaceY;

    const stoneMat = new THREE.MeshPhysicalMaterial({
      color: ARENA_COLORS.pillarBody,
      metalness: 0.78,
      roughness: 0.52,
      bumpMap: tex.armorBump,
      bumpScale: 0.018,
      roughnessMap: tex.armorRoughness,
      clearcoat: 0.28,
    });
    const trimMat = new THREE.MeshPhysicalMaterial({
      color: 0x1e2c4a,
      metalness: 0.85,
      roughness: 0.44,
      bumpMap: tex.brushedBump,
      bumpScale: 0.01,
      roughnessMap: tex.brushedRoughness,
    });

    // Basamento scalinato ottagonale
    const plinthLow = new THREE.Mesh(
      new THREE.CylinderGeometry(0.46, 0.51, 0.09, 8).rotateY(Math.PI / 8),
      trimMat,
    );
    plinthLow.position.y = 0.045;
    plinthLow.castShadow = true;
    plinthLow.receiveShadow = true;
    pillarGroup.add(plinthLow);

    const plinthTop = new THREE.Mesh(
      new THREE.CylinderGeometry(0.39, 0.45, 0.08, 8).rotateY(Math.PI / 8),
      stoneMat,
    );
    plinthTop.position.y = 0.13;
    plinthTop.castShadow = true;
    plinthTop.receiveShadow = true;
    pillarGroup.add(plinthTop);

    // Fusto monolite ottagonale rastremato scolpito
    const shaftHeight = PILLAR_WORLD_HEIGHT - 0.34;
    const shaft = new THREE.Mesh(
      new THREE.CylinderGeometry(0.32, 0.38, shaftHeight, 8).rotateY(Math.PI / 8),
      stoneMat,
    );
    shaft.position.y = 0.17 + shaftHeight / 2;
    shaft.castShadow = true;
    shaft.receiveShadow = true;
    shaft.userData.coord = tile.coord;
    pillarGroup.add(shaft);

    // 4 costole metalliche e rune verticali emissive con Arcane Circuit Map
    const slitMat = new THREE.MeshStandardMaterial({
      color: ARENA_COLORS.pillarRune,
      emissive: ARENA_COLORS.pillarRune,
      emissiveMap: tex.arcaneEmissive,
      emissiveIntensity: 2.25,
    });
    const ribGeo = new THREE.BoxGeometry(0.09, shaftHeight - 0.06, 0.09);
    const slitGeo = new THREE.BoxGeometry(0.048, shaftHeight - 0.22, 0.048);
    for (let i = 0; i < 4; i++) {
      const ang = (i * Math.PI) / 2 + Math.PI / 4;
      const rx = Math.cos(ang) * 0.33;
      const rz = Math.sin(ang) * 0.33;
      const rib = new THREE.Mesh(ribGeo, trimMat);
      rib.position.set(rx * 0.94, 0.17 + shaftHeight / 2, rz * 0.94);
      rib.rotation.y = -ang;
      pillarGroup.add(rib);

      const slit = new THREE.Mesh(slitGeo, slitMat);
      slit.position.set(rx * 1.04, 0.17 + shaftHeight / 2, rz * 1.04);
      slit.rotation.y = -ang;
      pillarGroup.add(slit);
    }

    // Capitello scalinato con fascia runica superiore
    const capCollar = new THREE.Mesh(
      new THREE.TorusGeometry(0.355, 0.025, 8, 8).rotateX(Math.PI / 2),
      slitMat,
    );
    capCollar.position.y = PILLAR_WORLD_HEIGHT - 0.17;
    pillarGroup.add(capCollar);

    const cap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.45, 0.35, 0.15, 8).rotateY(Math.PI / 8),
      trimMat,
    );
    cap.position.y = PILLAR_WORLD_HEIGHT - 0.075;
    cap.castShadow = true;
    cap.userData.coord = tile.coord;
    pillarGroup.add(cap);

    tileGroup.add(pillarGroup);
    return shaft;
  }

  private buildTacticalGridOverlay(): void {
    this.gridOverlayGroup.name = 'tactical-grid-overlay';
    const positions: number[] = [];
    const half = 0.492;

    for (const row of this.board) {
      for (const tile of row) {
        const center = gridToWorld(tile.coord, tile.elevation, 0.014);
        const y = center.y;
        const x0 = center.x - half;
        const x1 = center.x + half;
        const z0 = center.z - half;
        const z1 = center.z + half;

        positions.push(
          x0, y, z0, x1, y, z0,
          x1, y, z0, x1, y, z1,
          x1, y, z1, x0, y, z1,
          x0, y, z1, x0, y, z0,
        );
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    const mat = new THREE.LineBasicMaterial({
      color: ARENA_COLORS.gridLine,
      transparent: true,
      opacity: 0.68,
    });

    this.gridOverlayGroup.add(new THREE.LineSegments(geo, mat));
  }

  private buildHoverIndicator(): void {
    this.hoverGroup.name = 'tile-hover-indicator';
    this.hoverGroup.visible = false;

    const fill = new THREE.Mesh(
      new THREE.PlaneGeometry(0.9 * TILE_SIZE, 0.9 * TILE_SIZE).rotateX(-Math.PI / 2),
      this.hoverFillMat,
    );
    fill.renderOrder = 4;
    this.hoverGroup.add(fill);

    const h = 0.47;
    const borderGeo = new THREE.BufferGeometry();
    borderGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(
        [
          -h, 0.004, -h, h, 0.004, -h,
          h, 0.004, -h, h, 0.004, h,
          h, 0.004, h, -h, 0.004, h,
          -h, 0.004, h, -h, 0.004, -h,
        ],
        3,
      ),
    );
    const border = new THREE.LineSegments(borderGeo, this.hoverBorderMat);
    this.hoverGroup.add(border);
  }

  private rebuildHighlightMeshes(): void {
    this.disposeGroupChildren(this.highlightsGroup);

    const order: TileHighlightCategory[] = [
      'DEPLOY',
      'MOVE',
      'JUMP',
      'WARP',
      'MOVE_FALL',
      'PASS',
      'ATTACK',
      'TARGET',
      'ORIGIN',
    ];

    const planeGeo = new THREE.PlaneGeometry(0.88, 0.88).rotateX(-Math.PI / 2);

    for (let catIdx = 0; catIdx < order.length; catIdx++) {
      const category = order[catIdx]!;
      const coordsSet = this.highlightEntries.get(category);
      if (!coordsSet || coordsSet.size === 0) continue;

      const style = HIGHLIGHT_STYLES[category];
      const fillMat = new THREE.MeshBasicMaterial({
        color: style.color,
        transparent: true,
        opacity: style.opacity,
        side: THREE.DoubleSide,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2 - catIdx,
        polygonOffsetUnits: -2 - catIdx,
      });
      const borderMat = new THREE.LineBasicMaterial({
        color: style.color,
        transparent: true,
        opacity: Math.min(1, style.opacity + 0.5),
      });

      const h = 0.44;
      const borderGeo = new THREE.BufferGeometry();
      borderGeo.setAttribute(
        'position',
        new THREE.Float32BufferAttribute(
          [
            -h, 0.003, -h, h, 0.003, -h,
            h, 0.003, -h, h, 0.003, h,
            h, 0.003, h, -h, 0.003, h,
            -h, 0.003, h, -h, 0.003, -h,
          ],
          3,
        ),
      );

      for (const key of coordsSet) {
        const coord = parseCoordKey(key);
        const tile = getTile(this.board, coord);
        if (!tile) continue;

        const specialLift = tile.specialZone && !tile.hasPillar ? 0.036 : 0;
        const worldPos = gridToWorld(tile.coord, tile.elevation, style.yLift + specialLift);
        const fill = new THREE.Mesh(planeGeo.clone(), fillMat.clone());
        fill.position.copy(worldPos);
        fill.renderOrder = 2;
        this.highlightsGroup.add(fill);

        const border = new THREE.LineSegments(borderGeo.clone(), borderMat.clone());
        border.position.copy(worldPos);
        border.renderOrder = 3;
        this.highlightsGroup.add(border);
      }

      fillMat.dispose();
      borderMat.dispose();
      borderGeo.dispose();
    }

    planeGeo.dispose();
  }

  private addPathSegment(start: THREE.Vector3, end: THREE.Vector3, color: number): void {
    this.addLineToGroup(this.pathPreviewGroup, start, end, color, 0.95);
  }

  private addLineToGroup(
    group: THREE.Group,
    start: THREE.Vector3,
    end: THREE.Vector3,
    color: number,
    opacity: number,
  ): void {
    const geo = new THREE.BufferGeometry().setFromPoints([start, end]);
    const mat = new THREE.LineBasicMaterial({
      color,
      transparent: opacity < 1,
      opacity,
    });
    group.add(new THREE.Line(geo, mat));
  }

  private disposeGroupChildren(group: THREE.Group): void {
    while (group.children.length > 0) {
      const child = group.children[0]!;
      group.remove(child);
      child.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.LineSegments || obj instanceof THREE.Points) {
          if (!this.sharedGeometries.has(obj.geometry)) {
            obj.geometry.dispose();
          }
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            if (!this.sharedMaterials.has(m)) {
              m.dispose();
            }
          }
        }
      });
    }
  }
}
