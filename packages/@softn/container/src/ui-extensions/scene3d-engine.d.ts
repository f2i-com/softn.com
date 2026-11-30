export function mountThreeScene(
  hostEl: HTMLElement,
  shadowRoot: ShadowRoot,
  initialConfig: Record<string, unknown>,
  resolveVfsBlobUrl?: (path: string) => string | null
): {
  update(config: Record<string, unknown>): void;
  dispose(): void;
};
