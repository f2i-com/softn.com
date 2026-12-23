import type { ModelAsset, ShaderProgram } from '@softn/game';

type Picture = NonNullable<ShaderProgram['texture']>;
export interface Assets {
  wave: Picture;
  maps: Picture[];
  board: ModelAsset;
  surfer: ModelAsset;
  headland: ModelAsset;
  island: ModelAsset;
  sounds: Record<string, string>;
}
export function assets(): Assets;
