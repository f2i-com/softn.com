/**
 * `make`, remembered by the text it was given. What the canvas draws is read
 * from the same few hundred pieces of text on every draw. Emptied when it has
 * grown past `most`, so typing into a property does not keep every version.
 */
export function cachedByText<T>(make: (text: string) => T, most = 2000): (text: string) => T {
  const before = new Map<string, T>();
  return (text) => {
    const found = before.get(text);
    if (found !== undefined || before.has(text)) return found as T;
    const made = make(text);
    if (before.size >= most) before.clear();
    before.set(text, made);
    return made;
  };
}
