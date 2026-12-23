import type { ModelAsset, ShaderProgram } from '@softn/game';

type Picture = NonNullable<ShaderProgram['texture']>;
export interface Assets {
  names: Picture;
  grain: Picture;
  models: Record<string, ModelAsset>;
  sounds: Record<string, string>;
}
export function assets(): Assets;
