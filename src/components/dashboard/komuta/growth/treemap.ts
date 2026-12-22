// Kareye yakın kutularla alan haritası (squarified treemap). Değerler büyükten
// küçüğe sıralı gelmeli; dönen konumlar kap ölçüsü cinsinden.
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function squarify(values: number[], width: number, height: number): Box[] {
  const total = values.reduce((s, v) => s + v, 0);
  if (!(total > 0) || !(width > 0) || !(height > 0)) return [];
  const areas = values.map((v) => (v / total) * width * height);
  const out: Box[] = [];
  let [x, y, w, h] = [0, 0, width, height];
  let i = 0;
  while (i < areas.length) {
    const side = Math.min(w, h);
    // Sıraya kutu ekledikçe en kötü en-boy oranı iyileşiyorsa eklemeye devam et.
    const worst = (row: number[]) => {
      const s = row.reduce((a, b) => a + b, 0);
      return Math.max((side * side * row[0]) / (s * s), (s * s) / (side * side * row[row.length - 1]));
    };
    const row = [areas[i]];
    while (i + row.length < areas.length && worst([...row, areas[i + row.length]]) <= worst(row)) {
      row.push(areas[i + row.length]);
    }
    const thick = row.reduce((a, b) => a + b, 0) / side;
    let pos = 0;
    for (const a of row) {
      const len = a / thick;
      out.push(w >= h ? { x, y: y + pos, w: thick, h: len } : { x: x + pos, y, w: len, h: thick });
      pos += len;
    }
    if (w >= h) [x, w] = [x + thick, w - thick];
    else [y, h] = [y + thick, h - thick];
    i += row.length;
  }
  return out;
}
