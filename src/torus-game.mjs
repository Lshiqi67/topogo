import {createGoRules} from './rules.mjs';

export const columns = 24;
export const rows = 10;
export const letters = 'ABCDEFGHJKLMNOPQRSTUVWXY';
const wrap = (value, length) => (value % length + length) % length;

export function pointId(u, v) {
  return wrap(v, rows) * columns + wrap(u, columns);
}
export const points = Array.from({length: columns * rows}, (_, j) => [j % columns, Math.floor(j / columns)]);
export const neighbors = points.map(([u, v]) => [
  pointId(u - 1, v), pointId(u + 1, v), pointId(u, v - 1), pointId(u, v + 1)
]);
export const rules = createGoRules(points, neighbors);
export const coordinate = j => letters[points[j][0]] + (points[j][1] + 1);

