import type { GameNode, ModelAsset, ShaderProgram } from '@softn/game';

type Vec3 = GameNode['position'];
type Colliders = NonNullable<NonNullable<GameNode['body']>['colliders']>;
type Picture = NonNullable<ShaderProgram['texture']>;
export interface Assets {
  tiles: { x: number; z: number; heights: number[]; map: Picture }[];
  plain: { size: number; resolution: number; heights: number[] };
  grain: Picture;
  mesas: ModelAsset;
  models: Record<string, ModelAsset>;
  props: [id: string, name: string, model: string, at: Vec3, turn?: number, size?: number][];
  groups: { id: string; name: string; model: ModelAsset; at: Vec3; colliders: Colliders }[];
  start: [x: number, y: number, z: number, turn: number];
  sounds: Record<string, string>;
}
export function assets(): Assets;
