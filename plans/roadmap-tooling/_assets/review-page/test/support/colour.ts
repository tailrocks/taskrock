// Computed colours and styles as the journeys read them from a real browser.
import type { App } from "../journey";

export type Rgba = readonly [number, number, number, number];

/** A computed colour (`rgb()`, `rgba()` or `color(srgb ...)`) as 0-255 channels and an alpha. */
export function parseColor(text: string): Rgba {
  const nums = (text.match(/-?\d*\.?\d+(?:e-?\d+)?/g) ?? []).map(Number);
  if (text.startsWith("color(")) return [(nums[0] ?? 0) * 255, (nums[1] ?? 0) * 255, (nums[2] ?? 0) * 255, nums[3] ?? 1];
  return [nums[0] ?? 0, nums[1] ?? 0, nums[2] ?? 0, nums[3] ?? 1];
}
export const over = (top: Rgba, under: Rgba): Rgba => {
  const a = top[3] + under[3] * (1 - top[3]);
  const ch = (i: 0 | 1 | 2): number => (a === 0 ? 0 : (top[i] * top[3] + under[i] * under[3] * (1 - top[3])) / a);
  return [ch(0), ch(1), ch(2), a];
};
const lum = (c: Rgba): number => {
  const f = (v: number): number => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
};
export const contrast = (a: Rgba, b: Rgba): number => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
};
/** One computed property of the first element matching `sel`. */
export const style = async (a: App, sel: string, prop: string): Promise<string> => a.str(`getComputedStyle(document.querySelector(${JSON.stringify(sel)})).${prop}`);
