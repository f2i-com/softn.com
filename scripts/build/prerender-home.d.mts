/** Puts `markup` into the built page `html`, where React will take it over. */
export function fillHome(html: string, markup: string): string;
/** Every file under `base` that `markup` asks for. */
export function builtFiles(markup: string, base: string): string[];
/** Draws the front page into `siteDist`/index.html. */
export function prerenderHome(siteDist: string, assets?: string): Promise<void>;
