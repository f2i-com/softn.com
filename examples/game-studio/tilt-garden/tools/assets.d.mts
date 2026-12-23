import type { ModelAsset, ShaderProgram } from '@softn/game';

type Picture = NonNullable<ShaderProgram['texture']>;
export interface Assets {
  maps: Picture[][];
  grain: Picture;
  models: Record<string, ModelAsset>;
  sounds: Record<string, string>;
}
export function assets(): Assets;
