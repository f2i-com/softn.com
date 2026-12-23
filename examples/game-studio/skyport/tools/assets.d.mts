import type { ModelAsset, ShaderProgram } from '@softn/game';

export interface Assets {
  grain: NonNullable<ShaderProgram['texture']>;
  clouds: NonNullable<ShaderProgram['texture']>;
  models: Record<string, ModelAsset>;
  sounds: Record<string, string>;
}
export function assets(): Assets;
