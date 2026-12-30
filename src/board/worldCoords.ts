import * as THREE from 'three';
import type { ElevationLevel, GridCoord } from '../types/game';
import { BOARD_HEIGHT, BOARD_WIDTH, TILE_SIZE } from './constants';
import { getTileSurfaceY, isValidCoord } from './mapGenerator';

export function gridToWorld(
  coord: GridCoord,
  elevation: ElevationLevel = 0,
  yOffset = 0,
): THREE.Vector3 {
  return new THREE.Vector3(
    (coord.x - BOARD_WIDTH / 2 + 0.5) * TILE_SIZE,
    getTileSurfaceY(elevation) + yOffset,
    (coord.z - BOARD_HEIGHT / 2 + 0.5) * TILE_SIZE,
  );
}

export function worldToGrid(point: THREE.Vector3): GridCoord | null {
  const gx = Math.floor(point.x / TILE_SIZE + BOARD_WIDTH / 2);
  const gz = Math.floor(point.z / TILE_SIZE + BOARD_HEIGHT / 2);
  const coord = { x: gx, z: gz };
  return isValidCoord(coord) ? coord : null;
}
