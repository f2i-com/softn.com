import type { GameNode, ModelAsset, ShaderProgram } from '@softn/game';

type Picture = NonNullable<ShaderProgram['texture']>;
type Terrain = NonNullable<GameNode['terrain']>;
export interface Assets {
  tiles: { x: number; y: number; z: number; heights: number[]; map: Picture }[];
  range: { x: number; y: number; z: number; scale: GameNode['scale']; terrain: Terrain }[];
  grain: Picture;
  lines: Picture;
  models: Record<string, ModelAsset>;
  sounds: Record<string, string>;
}
export function assets(): Assets;
