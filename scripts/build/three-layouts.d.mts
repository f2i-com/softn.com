export function layoutsOf(list: string): string[];
export function propertyList(object: object): string;
export function propertyLists(roots: object[], beside?: (object: object) => unknown[]): Array<[list: string, count: number]>;
