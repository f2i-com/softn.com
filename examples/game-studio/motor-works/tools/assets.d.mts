import type { ModelAsset, PolygonMesh, ShaderProgram } from '@softn/game';

type Picture = NonNullable<ShaderProgram['texture']>;
export interface Assets {
  tiles: { x: number; z: number; art: Picture; lamps: Picture }[];
  whole: Picture;
  picture: Picture;
  cap: PolygonMesh;
  models: Record<string, ModelAsset>;
  sounds: Record<string, string>;
}
export function assets(): Assets;
