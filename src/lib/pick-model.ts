/** The size in a model's name, in billions: "qwen3:8b" is 8, "mistral:latest" is unknown. */
function sizeInName(name: string): number | null {
  const m = name.toLowerCase().match(/(?:^|[^a-z0-9.])(\d+(?:\.\d+)?)b(?![a-z0-9])/);
  return m ? Number(m[1]) : null;
}

/**
 * The best installed model to grade and attack with when none of the ones I recommend is there.
 * Tiny models write bad tricks and grade badly, and very big ones may not fit, so the biggest up to
 * 14B wins. After that a model that doesn't say its size, then the smallest big one, then a tiny one.
 */
export function bestInstalled(names: string[]): string | undefined {
  const rank = (name: string): [number, number] => {
    const b = sizeInName(name);
    if (/embed/i.test(name)) return [4, 0];
    if (b === null) return [1, 0];
    if (b < 3) return [3, -b];
    return b <= 14 ? [0, -b] : [2, b];
  };
  return [...names].sort((x, y) => {
    const [a, b] = [rank(x), rank(y)];
    return a[0] - b[0] || a[1] - b[1];
  })[0];
}
