import * as THREE from 'three';
import type { GridCoord, TileData } from '../types/game';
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
import type { PathStep } from './pathfinding';
import { coordKey, parseCoordKey } from './specialZones';
import { gridToWorld } from './worldCoords';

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

const HIGHLIGHT_ORDER: readonly TileHighlightCategory[] = [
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

const MAX_HIGHLIGHT_INSTANCES = BOARD_WIDTH * BOARD_HEIGHT;
const MAX_PATH_SEGMENTS = 128;
const MAX_PATH_NODES = 64;

interface HighlightCategoryLayer {
  fillMesh: THREE.InstancedMesh;
  fillMat: THREE.MeshBasicMaterial;
  borderLine: THREE.LineSegments;
  borderGeo: THREE.BufferGeometry;
  borderPositions: Float32Array;
  borderMat: THREE.LineBasicMaterial;
}

/**
 * Overlay tattici dell'arena:
 * - Highlight di categoria pre-allocati con `InstancedMesh` (fill) + `LineSegments` batched (bordi),
 *   zero `clone()` e zero allocazioni ad ogni cambio selezione o refresh.
 * - `pathPreview` con `InstancedMesh` per i nodi intermedi, `LineSegments` unico per i segmenti
 *   e freccia/nodo finale riusati senza riallocare `SphereGeometry`.
 * - `losPreview` e `hoverIndicator` completamente riusati.
 */
export class ArenaOverlays {
  public readonly highlightsGroup = new THREE.Group();
  public readonly pathPreviewGroup = new THREE.Group();
  public readonly losPreviewGroup = new THREE.Group();
  public readonly hoverGroup = new THREE.Group();

  private readonly highlightEntries = new Map<TileHighlightCategory, Set<string>>();
  private readonly highlightLayers = new Map<TileHighlightCategory, HighlightCategoryLayer>();
  private readonly highlightPlaneGeo: THREE.BufferGeometry;

  private readonly pathLineGeo: THREE.BufferGeometry;
  private readonly pathLinePositions: Float32Array;
  private readonly pathLineColors: Float32Array;
  private readonly pathLineMat: THREE.LineBasicMaterial;
  private readonly pathLineSegments: THREE.LineSegments;
  private readonly pathNodeGeo: THREE.BufferGeometry;
  private readonly pathNodeMat: THREE.MeshBasicMaterial;
  private readonly pathNodesInstanced: THREE.InstancedMesh;
  private readonly pathEndNodeGeo: THREE.BufferGeometry;
  private readonly pathEndNodeMat: THREE.MeshBasicMaterial;
  private readonly pathEndNodeMesh: THREE.Mesh;
  private readonly pathArrowGeo: THREE.BufferGeometry;
  private readonly pathArrowMat: THREE.MeshBasicMaterial;
  private readonly pathArrowMesh: THREE.Mesh;

  private readonly losLineGeo: THREE.BufferGeometry;
  private readonly losLinePositions: Float32Array;
  private readonly losLineMat: THREE.LineBasicMaterial;
  private readonly losLine: THREE.Line;
  private readonly losMarkerGeo: THREE.BufferGeometry;
  private readonly losMarkerMat: THREE.MeshBasicMaterial;
  private readonly losMarkerFrom: THREE.Mesh;
  private readonly losMarkerTo: THREE.Mesh;

  private readonly hoverFillGeo: THREE.BufferGeometry;
  private readonly hoverFillMat: THREE.MeshBasicMaterial;
  private readonly hoverBorderGeo: THREE.BufferGeometry;
  private readonly hoverBorderMat: THREE.LineBasicMaterial;
  private hoverCoord: GridCoord | null = null;

  private readonly tmpMatrix = new THREE.Matrix4();
  private readonly tmpColor = new THREE.Color();
  private readonly tmpVecA = new THREE.Vector3();
  private readonly tmpVecB = new THREE.Vector3();
  private readonly tmpVecC = new THREE.Vector3();
  private readonly tmpVecD = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();
  private readonly upAxis = new THREE.Vector3(0, 1, 0);

  private disposed = false;

  constructor() {
    this.highlightsGroup.name = 'arena-highlights';
    this.pathPreviewGroup.name = 'arena-path-preview';
    this.losPreviewGroup.name = 'arena-los-preview';
    this.hoverGroup.name = 'tile-hover-indicator';

    // 1. Pre-allocazione layer highlight (fill InstancedMesh + bordi LineSegments per categoria)
    this.highlightPlaneGeo = new THREE.PlaneGeometry(0.88, 0.88).rotateX(-Math.PI / 2);

    for (let catIdx = 0; catIdx < HIGHLIGHT_ORDER.length; catIdx++) {
      const category = HIGHLIGHT_ORDER[catIdx]!;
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
      const fillMesh = new THREE.InstancedMesh(
        this.highlightPlaneGeo,
        fillMat,
        MAX_HIGHLIGHT_INSTANCES,
      );
      fillMesh.count = 0;
      fillMesh.visible = false;
      fillMesh.frustumCulled = false;
      fillMesh.renderOrder = 2;
      this.highlightsGroup.add(fillMesh);

      const borderPositions = new Float32Array(MAX_HIGHLIGHT_INSTANCES * 8 * 3);
      const borderGeo = new THREE.BufferGeometry();
      borderGeo.setAttribute(
        'position',
        new THREE.BufferAttribute(borderPositions, 3),
      );
      borderGeo.setDrawRange(0, 0);
      const borderMat = new THREE.LineBasicMaterial({
        color: style.color,
        transparent: true,
        opacity: Math.min(1, style.opacity + 0.5),
      });
      const borderLine = new THREE.LineSegments(borderGeo, borderMat);
      borderLine.visible = false;
      borderLine.frustumCulled = false;
      borderLine.renderOrder = 3;
      this.highlightsGroup.add(borderLine);

      this.highlightLayers.set(category, {
        fillMesh,
        fillMat,
        borderLine,
        borderGeo,
        borderPositions,
        borderMat,
      });
    }

    // 2. Risorse pre-allocate per pathPreview (zero nuove geometrie su hover)
    this.pathLinePositions = new Float32Array(MAX_PATH_SEGMENTS * 2 * 3);
    this.pathLineColors = new Float32Array(MAX_PATH_SEGMENTS * 2 * 3);
    this.pathLineGeo = new THREE.BufferGeometry();
    this.pathLineGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(this.pathLinePositions, 3),
    );
    this.pathLineGeo.setAttribute(
      'color',
      new THREE.BufferAttribute(this.pathLineColors, 3),
    );
    this.pathLineGeo.setDrawRange(0, 0);
    this.pathLineMat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.95,
    });
    this.pathLineSegments = new THREE.LineSegments(this.pathLineGeo, this.pathLineMat);
    this.pathLineSegments.frustumCulled = false;
    this.pathPreviewGroup.add(this.pathLineSegments);

    this.pathNodeGeo = new THREE.SphereGeometry(0.06, 10, 10);
    this.pathNodeMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.pathNodesInstanced = new THREE.InstancedMesh(
      this.pathNodeGeo,
      this.pathNodeMat,
      MAX_PATH_NODES,
    );
    this.pathNodesInstanced.setColorAt(0, this.tmpColor.setHex(0xffffff));
    this.pathNodesInstanced.count = 0;
    this.pathNodesInstanced.frustumCulled = false;
    this.pathPreviewGroup.add(this.pathNodesInstanced);

    this.pathEndNodeGeo = new THREE.SphereGeometry(0.08, 10, 10);
    this.pathEndNodeMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.pathEndNodeMesh = new THREE.Mesh(this.pathEndNodeGeo, this.pathEndNodeMat);
    this.pathEndNodeMesh.visible = false;
    this.pathPreviewGroup.add(this.pathEndNodeMesh);

    this.pathArrowGeo = new THREE.ConeGeometry(0.13, 0.28, 12);
    this.pathArrowMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.pathArrowMesh = new THREE.Mesh(this.pathArrowGeo, this.pathArrowMat);
    this.pathArrowMesh.visible = false;
    this.pathPreviewGroup.add(this.pathArrowMesh);
    this.pathPreviewGroup.visible = false;

    // 3. Risorse pre-allocate per Line of Sight preview
    this.losLinePositions = new Float32Array(6);
    this.losLineGeo = new THREE.BufferGeometry();
    this.losLineGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(this.losLinePositions, 3),
    );
    this.losLineMat = new THREE.LineBasicMaterial({
      color: ARENA_COLORS.emeraldNeon,
      transparent: true,
      opacity: 0.92,
    });
    this.losLine = new THREE.Line(this.losLineGeo, this.losLineMat);
    this.losLine.frustumCulled = false;
    this.losPreviewGroup.add(this.losLine);

    this.losMarkerGeo = new THREE.SphereGeometry(0.08, 10, 10);
    this.losMarkerMat = new THREE.MeshBasicMaterial({ color: ARENA_COLORS.emeraldNeon });
    this.losMarkerFrom = new THREE.Mesh(this.losMarkerGeo, this.losMarkerMat);
    this.losMarkerTo = new THREE.Mesh(this.losMarkerGeo, this.losMarkerMat);
    this.losPreviewGroup.add(this.losMarkerFrom, this.losMarkerTo);
    this.losPreviewGroup.visible = false;

    // 4. Indicatore hover riutilizzato
    this.hoverFillGeo = new THREE.PlaneGeometry(0.9 * TILE_SIZE, 0.9 * TILE_SIZE).rotateX(-Math.PI / 2);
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
    const hoverFill = new THREE.Mesh(this.hoverFillGeo, this.hoverFillMat);
    hoverFill.renderOrder = 4;
    this.hoverGroup.add(hoverFill);

    const h = 0.47;
    this.hoverBorderGeo = new THREE.BufferGeometry();
    this.hoverBorderGeo.setAttribute(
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
    this.hoverBorderMat = new THREE.LineBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
    });
    this.hoverGroup.add(new THREE.LineSegments(this.hoverBorderGeo, this.hoverBorderMat));
    this.hoverGroup.visible = false;
  }

  public setHoveredCoord(board: TileData[][], coord: GridCoord | null): void {
    this.hoverCoord = coord ? { ...coord } : null;
    if (!coord) {
      this.hoverGroup.visible = false;
      return;
    }

    const tile = getTile(board, coord);
    if (!tile) {
      this.hoverGroup.visible = false;
      return;
    }

    const specialLift = tile.specialZone && !tile.hasPillar ? 0.036 : 0;
    const y = tile.hasPillar
      ? getTileSurfaceY(tile.elevation) + PILLAR_WORLD_HEIGHT + 0.028
      : getTileSurfaceY(tile.elevation) + 0.034 + specialLift;
    this.hoverGroup.position.copy(gridToWorld(coord, 0, y));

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

  public setHighlights(
    board: TileData[][],
    category: TileHighlightCategory,
    coords: GridCoord[],
  ): void {
    if (this.disposed) return;
    const keySet = new Set<string>();
    for (const c of coords) {
      if (getTile(board, c)) {
        keySet.add(coordKey(c));
      }
    }
    if (keySet.size === 0) {
      this.highlightEntries.delete(category);
    } else {
      this.highlightEntries.set(category, keySet);
    }
    this.updateCategoryLayer(board, category);
  }

  public clearHighlights(category?: TileHighlightCategory): void {
    if (this.disposed) return;
    if (category) {
      this.highlightEntries.delete(category);
      const layer = this.highlightLayers.get(category);
      if (layer) {
        layer.fillMesh.count = 0;
        layer.fillMesh.visible = false;
        layer.borderGeo.setDrawRange(0, 0);
        layer.borderLine.visible = false;
      }
    } else {
      this.highlightEntries.clear();
      for (const layer of this.highlightLayers.values()) {
        layer.fillMesh.count = 0;
        layer.fillMesh.visible = false;
        layer.borderGeo.setDrawRange(0, 0);
        layer.borderLine.visible = false;
      }
    }
  }

  public rebuildAllHighlights(board: TileData[][]): void {
    if (this.disposed) return;
    for (const category of HIGHLIGHT_ORDER) {
      this.updateCategoryLayer(board, category);
    }
  }

  public setPathPreview(
    board: TileData[][],
    origin: GridCoord | null,
    steps: PathStep[] | null,
  ): void {
    if (this.disposed) return;
    if (!origin || !steps || steps.length === 0) {
      this.pathPreviewGroup.visible = false;
      this.pathLineGeo.setDrawRange(0, 0);
      this.pathNodesInstanced.count = 0;
      this.pathEndNodeMesh.visible = false;
      this.pathArrowMesh.visible = false;
      return;
    }

    const originTile = getTile(board, origin);
    if (!originTile) {
      this.pathPreviewGroup.visible = false;
      return;
    }

    let segCount = 0;
    let nodeCount = 0;

    const pushSeg = (a: THREE.Vector3, b: THREE.Vector3, colorHex: number): void => {
      if (segCount >= MAX_PATH_SEGMENTS) return;
      this.tmpColor.setHex(colorHex);
      const vIdx = segCount * 6;
      this.pathLinePositions[vIdx] = a.x;
      this.pathLinePositions[vIdx + 1] = a.y;
      this.pathLinePositions[vIdx + 2] = a.z;
      this.pathLinePositions[vIdx + 3] = b.x;
      this.pathLinePositions[vIdx + 4] = b.y;
      this.pathLinePositions[vIdx + 5] = b.z;

      this.pathLineColors[vIdx] = this.tmpColor.r;
      this.pathLineColors[vIdx + 1] = this.tmpColor.g;
      this.pathLineColors[vIdx + 2] = this.tmpColor.b;
      this.pathLineColors[vIdx + 3] = this.tmpColor.r;
      this.pathLineColors[vIdx + 4] = this.tmpColor.g;
      this.pathLineColors[vIdx + 5] = this.tmpColor.b;
      segCount += 1;
    };

    this.tmpVecA.copy(gridToWorld(origin, originTile.elevation, 0.16));
    let prevElev = originTile.elevation;
    let arrowVisible = false;

    for (let i = 0; i < steps.length; i++) {
      const step = steps[i]!;
      this.tmpVecB.copy(gridToWorld(step.coord, step.elevation, 0.16));

      if (step.moveKind === 'JUMP_PAD') {
        this.tmpVecC.copy(this.tmpVecA).lerp(this.tmpVecB, 0.5);
        this.tmpVecC.y = Math.max(this.tmpVecA.y, this.tmpVecB.y) + 0.72;
        pushSeg(this.tmpVecA, this.tmpVecC, ARENA_COLORS.emeraldNeon);
        pushSeg(this.tmpVecC, this.tmpVecB, ARENA_COLORS.emeraldNeon);
      } else if (step.moveKind === 'WARP_CONDUIT') {
        this.tmpVecC.copy(this.tmpVecA);
        this.tmpVecC.y += 0.45;
        this.tmpVecD.copy(this.tmpVecB);
        this.tmpVecD.y += 0.45;
        pushSeg(this.tmpVecA, this.tmpVecC, ARENA_COLORS.arcaneViolet);
        pushSeg(this.tmpVecC, this.tmpVecD, ARENA_COLORS.arcaneViolet);
        pushSeg(this.tmpVecD, this.tmpVecB, ARENA_COLORS.arcaneViolet);
      } else {
        const segmentColor = step.triggersFallRisk
          ? ARENA_COLORS.amberWarn
          : step.specialZoneTriggered === 'PLASMA_HAZARD'
            ? ARENA_COLORS.plasmaOrange
            : step.elevation > prevElev
              ? 0x70f8ff
              : ARENA_COLORS.playerNeon;
        pushSeg(this.tmpVecA, this.tmpVecB, segmentColor);
      }

      const isLast = i === steps.length - 1;
      const nodeColor = step.triggersFallRisk
        ? ARENA_COLORS.amberWarn
        : step.moveKind === 'WARP_CONDUIT'
          ? ARENA_COLORS.arcaneViolet
          : step.moveKind === 'JUMP_PAD'
            ? ARENA_COLORS.emeraldNeon
            : isLast
              ? 0xffffff
              : ARENA_COLORS.playerNeon;

      if (isLast) {
        this.pathEndNodeMat.color.setHex(nodeColor);
        this.pathEndNodeMesh.position.copy(this.tmpVecB);
        this.pathEndNodeMesh.visible = true;

        this.tmpDir.subVectors(this.tmpVecB, this.tmpVecA);
        if (this.tmpDir.lengthSq() > 1e-5) {
          this.tmpDir.normalize();
          this.pathArrowMat.color.setHex(nodeColor);
          this.pathArrowMesh.position.copy(this.tmpVecB).addScaledVector(this.tmpDir, 0.1);
          this.pathArrowMesh.quaternion.setFromUnitVectors(this.upAxis, this.tmpDir);
          arrowVisible = true;
        }
      } else if (nodeCount < MAX_PATH_NODES) {
        this.tmpMatrix.makeTranslation(this.tmpVecB.x, this.tmpVecB.y, this.tmpVecB.z);
        this.pathNodesInstanced.setMatrixAt(nodeCount, this.tmpMatrix);
        this.tmpColor.setHex(nodeColor);
        this.pathNodesInstanced.setColorAt(nodeCount, this.tmpColor);
        nodeCount += 1;
      }

      this.tmpVecA.copy(this.tmpVecB);
      prevElev = step.elevation;
    }

    const posAttr = this.pathLineGeo.getAttribute('position') as THREE.BufferAttribute;
    const colAttr = this.pathLineGeo.getAttribute('color') as THREE.BufferAttribute;
    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
    this.pathLineGeo.setDrawRange(0, segCount * 2);

    this.pathNodesInstanced.count = nodeCount;
    this.pathNodesInstanced.visible = nodeCount > 0;
    this.pathNodesInstanced.instanceMatrix.needsUpdate = true;
    if (this.pathNodesInstanced.instanceColor) {
      this.pathNodesInstanced.instanceColor.needsUpdate = true;
    }

    this.pathArrowMesh.visible = arrowVisible;
    this.pathPreviewGroup.visible = true;
  }

  public setLineOfSightPreview(
    board: TileData[][],
    from: GridCoord | null,
    to: GridCoord | null,
    clear: boolean,
  ): void {
    if (this.disposed) return;
    if (!from || !to) {
      this.losPreviewGroup.visible = false;
      return;
    }

    const fromTile = getTile(board, from);
    const toTile = getTile(board, to);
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
    this.losLineMat.color.setHex(color);
    this.losMarkerMat.color.setHex(color);

    this.losLinePositions[0] = pFrom.x;
    this.losLinePositions[1] = pFrom.y;
    this.losLinePositions[2] = pFrom.z;
    this.losLinePositions[3] = pTo.x;
    this.losLinePositions[4] = pTo.y;
    this.losLinePositions[5] = pTo.z;
    const posAttr = this.losLineGeo.getAttribute('position') as THREE.BufferAttribute;
    posAttr.needsUpdate = true;

    this.losMarkerFrom.position.copy(pFrom);
    this.losMarkerTo.position.copy(pTo);
    this.losPreviewGroup.visible = true;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.highlightEntries.clear();

    for (const layer of this.highlightLayers.values()) {
      layer.fillMesh.dispose();
      layer.fillMat.dispose();
      layer.borderGeo.dispose();
      layer.borderMat.dispose();
    }
    this.highlightLayers.clear();
    this.highlightPlaneGeo.dispose();

    this.pathLineGeo.dispose();
    this.pathLineMat.dispose();
    this.pathNodesInstanced.dispose();
    this.pathNodeGeo.dispose();
    this.pathNodeMat.dispose();
    this.pathEndNodeGeo.dispose();
    this.pathEndNodeMat.dispose();
    this.pathArrowGeo.dispose();
    this.pathArrowMat.dispose();

    this.losLineGeo.dispose();
    this.losLineMat.dispose();
    this.losMarkerGeo.dispose();
    this.losMarkerMat.dispose();

    this.hoverFillGeo.dispose();
    this.hoverFillMat.dispose();
    this.hoverBorderGeo.dispose();
    this.hoverBorderMat.dispose();
  }

  private updateCategoryLayer(board: TileData[][], category: TileHighlightCategory): void {
    const layer = this.highlightLayers.get(category);
    if (!layer) return;

    const coordsSet = this.highlightEntries.get(category);
    if (!coordsSet || coordsSet.size === 0) {
      layer.fillMesh.count = 0;
      layer.fillMesh.visible = false;
      layer.borderGeo.setDrawRange(0, 0);
      layer.borderLine.visible = false;
      return;
    }

    const style = HIGHLIGHT_STYLES[category];
    const h = 0.44;
    let count = 0;

    for (const key of coordsSet) {
      if (count >= MAX_HIGHLIGHT_INSTANCES) break;
      const coord = parseCoordKey(key);
      const tile = getTile(board, coord);
      if (!tile) continue;

      const specialLift = tile.specialZone && !tile.hasPillar ? 0.036 : 0;
      const worldPos = gridToWorld(tile.coord, tile.elevation, style.yLift + specialLift);

      this.tmpMatrix.makeTranslation(worldPos.x, worldPos.y, worldPos.z);
      layer.fillMesh.setMatrixAt(count, this.tmpMatrix);

      const x0 = worldPos.x - h;
      const x1 = worldPos.x + h;
      const z0 = worldPos.z - h;
      const z1 = worldPos.z + h;
      const y = worldPos.y + 0.003;
      const b = count * 24;

      layer.borderPositions[b] = x0;
      layer.borderPositions[b + 1] = y;
      layer.borderPositions[b + 2] = z0;
      layer.borderPositions[b + 3] = x1;
      layer.borderPositions[b + 4] = y;
      layer.borderPositions[b + 5] = z0;

      layer.borderPositions[b + 6] = x1;
      layer.borderPositions[b + 7] = y;
      layer.borderPositions[b + 8] = z0;
      layer.borderPositions[b + 9] = x1;
      layer.borderPositions[b + 10] = y;
      layer.borderPositions[b + 11] = z1;

      layer.borderPositions[b + 12] = x1;
      layer.borderPositions[b + 13] = y;
      layer.borderPositions[b + 14] = z1;
      layer.borderPositions[b + 15] = x0;
      layer.borderPositions[b + 16] = y;
      layer.borderPositions[b + 17] = z1;

      layer.borderPositions[b + 18] = x0;
      layer.borderPositions[b + 19] = y;
      layer.borderPositions[b + 20] = z1;
      layer.borderPositions[b + 21] = x0;
      layer.borderPositions[b + 22] = y;
      layer.borderPositions[b + 23] = z0;

      count += 1;
    }

    layer.fillMesh.count = count;
    layer.fillMesh.visible = count > 0;
    layer.fillMesh.instanceMatrix.needsUpdate = true;

    const borderPosAttr = layer.borderGeo.getAttribute('position') as THREE.BufferAttribute;
    borderPosAttr.needsUpdate = true;
    layer.borderGeo.setDrawRange(0, count * 8);
    layer.borderLine.visible = count > 0;
  }
}
