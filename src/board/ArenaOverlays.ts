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
  | 'TACKLE_ZONE'
  | 'MOVE'
  | 'MOVE_FALL'
  | 'ATTACK'
  | 'PASS'
  | 'DEPLOY'
  | 'JUMP'
  | 'WARP'
  | 'ORIGIN'
  | 'TARGET';

export interface DisplacementPreviewEntry {
  from: GridCoord;
  to: GridCoord;
  kind: 'PUSH' | 'PULL' | 'LEAP' | 'BLOCKED';
  severity?: 'safe' | 'warn' | 'hazard' | 'ko' | 'blocked';
  arc?: boolean;
}

export interface TectonicPreviewData {
  coord: GridCoord;
  mode: 'RAISE' | 'LOWER' | 'BARRIER';
  resultingElevation: number;
}

const HIGHLIGHT_ORDER: readonly TileHighlightCategory[] = [
  'TACKLE_ZONE',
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
  TACKLE_ZONE: { color: 0xff3b6b, opacity: 0.22, yLift: 0.019 },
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
const MAX_DISPLACEMENTS = 8;
const MAX_DISP_SEGMENTS = MAX_DISPLACEMENTS * 12;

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
  public readonly displacementPreviewGroup = new THREE.Group();
  public readonly tectonicPreviewGroup = new THREE.Group();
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

  private readonly dispLineGeo: THREE.BufferGeometry;
  private readonly dispLinePositions: Float32Array;
  private readonly dispLineColors: Float32Array;
  private readonly dispLineMat: THREE.LineBasicMaterial;
  private readonly dispLineSegments: THREE.LineSegments;
  private readonly dispArrowGeo: THREE.BufferGeometry;
  private readonly dispArrowMat: THREE.MeshBasicMaterial;
  private readonly dispArrowsInstanced: THREE.InstancedMesh;
  private readonly dispMarkerGeo: THREE.BufferGeometry;
  private readonly dispMarkerMat: THREE.MeshBasicMaterial;
  private readonly dispMarkersInstanced: THREE.InstancedMesh;
  private readonly dispBorderGeo: THREE.BufferGeometry;
  private readonly dispBorderPositions: Float32Array;
  private readonly dispBorderColors: Float32Array;
  private readonly dispBorderMat: THREE.LineBasicMaterial;
  private readonly dispBorderSegments: THREE.LineSegments;

  private readonly tectonicBoxGeo: THREE.BufferGeometry;
  private readonly tectonicBoxMat: THREE.MeshBasicMaterial;
  private readonly tectonicBoxMesh: THREE.Mesh;
  private readonly tectonicEdgesGeo: THREE.BufferGeometry;
  private readonly tectonicEdgesMat: THREE.LineBasicMaterial;
  private readonly tectonicEdgesMesh: THREE.LineSegments;

  private readonly tmpMatrix = new THREE.Matrix4();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpScale = new THREE.Vector3();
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
    this.displacementPreviewGroup.name = 'arena-displacement-preview';
    this.tectonicPreviewGroup.name = 'arena-tectonic-preview';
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

    // 5. Risorse pre-allocate per anteprime spinte / pull / balzi (fino a 8 simultanee per Seismic Stomp)
    this.dispLinePositions = new Float32Array(MAX_DISP_SEGMENTS * 2 * 3);
    this.dispLineColors = new Float32Array(MAX_DISP_SEGMENTS * 2 * 3);
    this.dispLineGeo = new THREE.BufferGeometry();
    this.dispLineGeo.setAttribute('position', new THREE.BufferAttribute(this.dispLinePositions, 3));
    this.dispLineGeo.setAttribute('color', new THREE.BufferAttribute(this.dispLineColors, 3));
    this.dispLineGeo.setDrawRange(0, 0);
    this.dispLineMat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.96,
      depthTest: false,
    });
    this.dispLineSegments = new THREE.LineSegments(this.dispLineGeo, this.dispLineMat);
    this.dispLineSegments.renderOrder = 6;
    this.dispLineSegments.frustumCulled = false;
    this.displacementPreviewGroup.add(this.dispLineSegments);

    this.dispArrowGeo = new THREE.ConeGeometry(0.16, 0.34, 12);
    this.dispArrowMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
      depthTest: false,
    });
    this.dispArrowsInstanced = new THREE.InstancedMesh(
      this.dispArrowGeo,
      this.dispArrowMat,
      MAX_DISPLACEMENTS,
    );
    this.dispArrowsInstanced.setColorAt(0, this.tmpColor.setHex(0xffffff));
    this.dispArrowsInstanced.count = 0;
    this.dispArrowsInstanced.renderOrder = 7;
    this.dispArrowsInstanced.frustumCulled = false;
    this.displacementPreviewGroup.add(this.dispArrowsInstanced);

    this.dispMarkerGeo = new THREE.PlaneGeometry(0.84, 0.84).rotateX(-Math.PI / 2);
    this.dispMarkerMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -8,
      polygonOffsetUnits: -8,
    });
    this.dispMarkersInstanced = new THREE.InstancedMesh(
      this.dispMarkerGeo,
      this.dispMarkerMat,
      MAX_DISPLACEMENTS,
    );
    this.dispMarkersInstanced.setColorAt(0, this.tmpColor.setHex(0xffffff));
    this.dispMarkersInstanced.count = 0;
    this.dispMarkersInstanced.renderOrder = 5;
    this.dispMarkersInstanced.frustumCulled = false;
    this.displacementPreviewGroup.add(this.dispMarkersInstanced);

    this.dispBorderPositions = new Float32Array(MAX_DISPLACEMENTS * 8 * 3);
    this.dispBorderColors = new Float32Array(MAX_DISPLACEMENTS * 8 * 3);
    this.dispBorderGeo = new THREE.BufferGeometry();
    this.dispBorderGeo.setAttribute('position', new THREE.BufferAttribute(this.dispBorderPositions, 3));
    this.dispBorderGeo.setAttribute('color', new THREE.BufferAttribute(this.dispBorderColors, 3));
    this.dispBorderGeo.setDrawRange(0, 0);
    this.dispBorderMat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.96,
    });
    this.dispBorderSegments = new THREE.LineSegments(this.dispBorderGeo, this.dispBorderMat);
    this.dispBorderSegments.renderOrder = 6;
    this.dispBorderSegments.frustumCulled = false;
    this.displacementPreviewGroup.add(this.dispBorderSegments);
    this.displacementPreviewGroup.visible = false;

    // 6. Risorse pre-allocate per anteprima olografica Tectonic Holo-Block
    this.tectonicBoxGeo = new THREE.BoxGeometry(0.92, 1, 0.92);
    this.tectonicBoxMat = new THREE.MeshBasicMaterial({
      color: ARENA_COLORS.arcaneViolet,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
    });
    this.tectonicBoxMesh = new THREE.Mesh(this.tectonicBoxGeo, this.tectonicBoxMat);
    this.tectonicBoxMesh.renderOrder = 5;
    this.tectonicEdgesGeo = new THREE.EdgesGeometry(this.tectonicBoxGeo);
    this.tectonicEdgesMat = new THREE.LineBasicMaterial({
      color: ARENA_COLORS.arcaneViolet,
      transparent: true,
      opacity: 0.95,
    });
    this.tectonicEdgesMesh = new THREE.LineSegments(this.tectonicEdgesGeo, this.tectonicEdgesMat);
    this.tectonicEdgesMesh.renderOrder = 6;
    this.tectonicPreviewGroup.add(this.tectonicBoxMesh, this.tectonicEdgesMesh);
    this.tectonicPreviewGroup.visible = false;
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

  public setDisplacementPreviews(
    board: TileData[][],
    entries: DisplacementPreviewEntry[] | null,
  ): void {
    if (this.disposed) return;
    if (!entries || entries.length === 0) {
      this.displacementPreviewGroup.visible = false;
      this.dispLineGeo.setDrawRange(0, 0);
      this.dispBorderGeo.setDrawRange(0, 0);
      this.dispArrowsInstanced.count = 0;
      this.dispMarkersInstanced.count = 0;
      return;
    }

    let segCount = 0;
    let arrowCount = 0;
    let markerCount = 0;

    const resolveColor = (entry: DisplacementPreviewEntry): number => {
      if (entry.severity === 'ko') return 0xff1744;
      if (entry.severity === 'hazard') return ARENA_COLORS.plasmaOrange;
      if (entry.severity === 'warn') return ARENA_COLORS.amberWarn;
      if (entry.severity === 'blocked' || entry.kind === 'BLOCKED') return 0x6ea8ff;
      if (entry.kind === 'PULL') return ARENA_COLORS.arcaneViolet;
      if (entry.kind === 'LEAP') return ARENA_COLORS.emeraldNeon;
      return ARENA_COLORS.playerNeon;
    };

    const pushDispSeg = (a: THREE.Vector3, b: THREE.Vector3, colorHex: number): void => {
      if (segCount >= MAX_DISP_SEGMENTS) return;
      this.tmpColor.setHex(colorHex);
      const i = segCount * 6;
      this.dispLinePositions[i] = a.x;
      this.dispLinePositions[i + 1] = a.y;
      this.dispLinePositions[i + 2] = a.z;
      this.dispLinePositions[i + 3] = b.x;
      this.dispLinePositions[i + 4] = b.y;
      this.dispLinePositions[i + 5] = b.z;
      this.dispLineColors[i] = this.tmpColor.r;
      this.dispLineColors[i + 1] = this.tmpColor.g;
      this.dispLineColors[i + 2] = this.tmpColor.b;
      this.dispLineColors[i + 3] = this.tmpColor.r;
      this.dispLineColors[i + 4] = this.tmpColor.g;
      this.dispLineColors[i + 5] = this.tmpColor.b;
      segCount += 1;
    };

    const pushMarkerBorder = (cx: number, cy: number, cz: number, colorHex: number, idx: number): void => {
      this.tmpColor.setHex(colorHex);
      const h = 0.43;
      const b = idx * 24;
      const y = cy + 0.008;
      const pts: Array<[number, number, number, number]> = [
        [cx - h, cz - h, cx + h, cz - h],
        [cx + h, cz - h, cx + h, cz + h],
        [cx + h, cz + h, cx - h, cz + h],
        [cx - h, cz + h, cx - h, cz - h],
      ];
      for (let k = 0; k < 4; k++) {
        const [x0, z0, x1, z1] = pts[k]!;
        const off = b + k * 6;
        this.dispBorderPositions[off] = x0;
        this.dispBorderPositions[off + 1] = y;
        this.dispBorderPositions[off + 2] = z0;
        this.dispBorderPositions[off + 3] = x1;
        this.dispBorderPositions[off + 4] = y;
        this.dispBorderPositions[off + 5] = z1;
        this.dispBorderColors[off] = this.tmpColor.r;
        this.dispBorderColors[off + 1] = this.tmpColor.g;
        this.dispBorderColors[off + 2] = this.tmpColor.b;
        this.dispBorderColors[off + 3] = this.tmpColor.r;
        this.dispBorderColors[off + 4] = this.tmpColor.g;
        this.dispBorderColors[off + 5] = this.tmpColor.b;
      }
    };

    for (const entry of entries) {
      if (markerCount >= MAX_DISPLACEMENTS) break;
      const fromTile = getTile(board, entry.from);
      const toTile = getTile(board, entry.to);
      if (!fromTile || !toTile) continue;

      const colorHex = resolveColor(entry);
      const specialLiftTo = toTile.specialZone && !toTile.hasPillar ? 0.036 : 0;
      const toWorld = gridToWorld(entry.to, toTile.elevation, 0.042 + specialLiftTo);

      // Marker sulla casella di atterraggio
      this.tmpMatrix.makeTranslation(toWorld.x, toWorld.y, toWorld.z);
      this.dispMarkersInstanced.setMatrixAt(markerCount, this.tmpMatrix);
      this.tmpColor.setHex(colorHex);
      this.dispMarkersInstanced.setColorAt(markerCount, this.tmpColor);
      pushMarkerBorder(toWorld.x, toWorld.y, toWorld.z, colorHex, markerCount);
      markerCount += 1;

      // Se l'unità resta ferma (es. Heavy Chassis o crush su bordo), mostra solo il marker
      if (entry.from.x === entry.to.x && entry.from.z === entry.to.z) {
        continue;
      }

      const startPt = gridToWorld(entry.from, fromTile.elevation, 0.42);
      const endPt = gridToWorld(entry.to, toTile.elevation, 0.42);

      if (entry.arc) {
        const arcSteps = 8;
        const apexY = Math.max(startPt.y, endPt.y) + 1.15;
        this.tmpVecA.copy(startPt);
        for (let s = 1; s <= arcSteps; s++) {
          const t = s / arcSteps;
          this.tmpVecB.lerpVectors(startPt, endPt, t);
          this.tmpVecB.y = startPt.y * (1 - t) + endPt.y * t + Math.sin(t * Math.PI) * (apexY - Math.max(startPt.y, endPt.y));
          pushDispSeg(this.tmpVecA, this.tmpVecB, colorHex);
          if (s === arcSteps) {
            this.tmpDir.subVectors(this.tmpVecB, this.tmpVecA);
          }
          this.tmpVecA.copy(this.tmpVecB);
        }
      } else {
        pushDispSeg(startPt, endPt, colorHex);
        this.tmpDir.subVectors(endPt, startPt);
      }

      if (arrowCount < MAX_DISPLACEMENTS && this.tmpDir.lengthSq() > 1e-5) {
        this.tmpDir.normalize();
        this.tmpQuat.setFromUnitVectors(this.upAxis, this.tmpDir);
        this.tmpScale.set(1, 1, 1);
        this.tmpVecC.copy(endPt).addScaledVector(this.tmpDir, -0.04);
        this.tmpMatrix.compose(this.tmpVecC, this.tmpQuat, this.tmpScale);
        this.dispArrowsInstanced.setMatrixAt(arrowCount, this.tmpMatrix);
        this.tmpColor.setHex(colorHex);
        this.dispArrowsInstanced.setColorAt(arrowCount, this.tmpColor);
        arrowCount += 1;
      }
    }

    (this.dispLineGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (this.dispLineGeo.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
    this.dispLineGeo.setDrawRange(0, segCount * 2);

    (this.dispBorderGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (this.dispBorderGeo.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
    this.dispBorderGeo.setDrawRange(0, markerCount * 8);

    this.dispMarkersInstanced.count = markerCount;
    this.dispMarkersInstanced.visible = markerCount > 0;
    this.dispMarkersInstanced.instanceMatrix.needsUpdate = true;
    if (this.dispMarkersInstanced.instanceColor) {
      this.dispMarkersInstanced.instanceColor.needsUpdate = true;
    }

    this.dispArrowsInstanced.count = arrowCount;
    this.dispArrowsInstanced.visible = arrowCount > 0;
    this.dispArrowsInstanced.instanceMatrix.needsUpdate = true;
    if (this.dispArrowsInstanced.instanceColor) {
      this.dispArrowsInstanced.instanceColor.needsUpdate = true;
    }

    this.displacementPreviewGroup.visible = markerCount > 0;
  }

  public setTectonicPreview(
    board: TileData[][],
    preview: TectonicPreviewData | null,
  ): void {
    if (this.disposed) return;
    if (!preview) {
      this.tectonicPreviewGroup.visible = false;
      return;
    }
    const tile = getTile(board, preview.coord);
    if (!tile) {
      this.tectonicPreviewGroup.visible = false;
      return;
    }

    let boxHeight = ELEVATION_STEP_HEIGHT;
    let centerY = 0;
    let colorHex: number = ARENA_COLORS.arcaneViolet;

    if (preview.mode === 'BARRIER') {
      boxHeight = PILLAR_WORLD_HEIGHT;
      centerY = getTileSurfaceY(tile.elevation) + boxHeight * 0.5;
      colorHex = ARENA_COLORS.arcaneViolet;
    } else if (preview.mode === 'RAISE') {
      boxHeight = ELEVATION_STEP_HEIGHT;
      centerY = getTileSurfaceY(tile.elevation) + boxHeight * 0.5;
      colorHex = ARENA_COLORS.emeraldNeon;
    } else {
      boxHeight = Math.max(0.18, ELEVATION_STEP_HEIGHT * 0.85);
      centerY = getTileSurfaceY(tile.elevation) - ELEVATION_STEP_HEIGHT * 0.45;
      colorHex = ARENA_COLORS.amberWarn;
    }

    const worldCenter = gridToWorld(preview.coord, 0, centerY);
    this.tectonicBoxMesh.position.copy(worldCenter);
    this.tectonicBoxMesh.scale.set(1, boxHeight, 1);
    this.tectonicEdgesMesh.position.copy(worldCenter);
    this.tectonicEdgesMesh.scale.set(1, boxHeight, 1);

    this.tectonicBoxMat.color.setHex(colorHex);
    this.tectonicEdgesMat.color.setHex(colorHex);
    this.tectonicPreviewGroup.visible = true;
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

    this.dispLineGeo.dispose();
    this.dispLineMat.dispose();
    this.dispArrowsInstanced.dispose();
    this.dispArrowGeo.dispose();
    this.dispArrowMat.dispose();
    this.dispMarkersInstanced.dispose();
    this.dispMarkerGeo.dispose();
    this.dispMarkerMat.dispose();
    this.dispBorderGeo.dispose();
    this.dispBorderMat.dispose();

    this.tectonicBoxGeo.dispose();
    this.tectonicBoxMat.dispose();
    this.tectonicEdgesGeo.dispose();
    this.tectonicEdgesMat.dispose();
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
