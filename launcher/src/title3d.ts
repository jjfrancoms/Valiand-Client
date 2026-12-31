// Título 3D de cada servidor: convierte el nombre en letras de bloque con
// volumen. Todo es propio (letras y texturas se dibujan aquí, sin imágenes),
// así que el título viaja en la red como unas pocas opciones y cada launcher
// lo dibuja en su equipo.

export type TitleStyle = {
  enabled?: boolean; subtitle?: string; letters?: string; texture?: string; depth?: string;
  top?: string; bottom?: string; border?: string; outline?: string | null;
  /** Título ya hecho: ruta en el borrador del Owner; al jugador le llega aparte, como titleImage. */
  image?: unknown;
};
export type FullTitleStyle = { enabled: boolean; subtitle: string; letters: string; texture: string; depth: string; top: string; bottom: string; border: string; outline: string | null };

export const LETTERS: Record<string, string> = { bloque: "Bloque", ancha: "Ancha", cortada: "Esquinas cortadas", inclinada: "Inclinada" };
export const TEXTURES: Record<string, string> = { liso: "Lisa", ladrillo: "Ladrillo", piedra: "Piedra", grietas: "Grietas", madera: "Madera", metal: "Metal", cristal: "Cristal", lava: "Lava", pixeles: "Píxeles" };
export const DEPTHS: Record<string, string> = { poca: "Poca", media: "Media", mucha: "Mucha" };

export const DEFAULT_TITLE: FullTitleStyle = { enabled: true, subtitle: "", letters: "bloque", texture: "liso", depth: "media", top: "#c9f7e2", bottom: "#23906b", border: "#06231b", outline: "#ffffff" };

export const TITLE_PRESETS: Record<string, { label: string; style: TitleStyle }> = {
  esmeralda: { label: "Esmeralda", style: { letters: "bloque", texture: "liso", top: "#c9f7e2", bottom: "#23906b", border: "#06231b", outline: "#ffffff" } },
  oro: { label: "Oro", style: { letters: "bloque", texture: "metal", top: "#ffe9a8", bottom: "#d07a1c", border: "#2a1206", outline: "#ffffff" } },
  hielo: { label: "Hielo", style: { letters: "cortada", texture: "cristal", top: "#f2fbff", bottom: "#4a90dc", border: "#0b1f42", outline: "#ffffff" } },
  lava: { label: "Lava", style: { letters: "bloque", texture: "lava", top: "#ffb347", bottom: "#b3201a", border: "#210606", outline: null } },
  piedra: { label: "Piedra", style: { letters: "ancha", texture: "ladrillo", top: "#d2d0cc", bottom: "#8b8885", border: "#141414", outline: "#ffffff" } },
  neon: { label: "Neón", style: { letters: "inclinada", texture: "liso", top: "#5cf4ff", bottom: "#d53bff", border: "#14062e", outline: "#5cf4ff" } },
  arcade: { label: "Arcade", style: { letters: "cortada", texture: "pixeles", top: "#ffe14d", bottom: "#ff3d6e", border: "#1c0a3a", outline: null } },
  madera: { label: "Madera", style: { letters: "ancha", texture: "madera", top: "#d9a866", bottom: "#8a5527", border: "#26140a", outline: null } },
};

const HEX = /^#[0-9a-f]{6}$/i;

/** Completa y limpia las opciones: lo que falte o no se entienda usa el valor normal. */
export function fullTitleStyle(style: TitleStyle | null | undefined): FullTitleStyle {
  const s = style ?? {};
  const color = (value: unknown, fallback: string) => typeof value === "string" && HEX.test(value) ? value.toLowerCase() : fallback;
  const pick = (value: unknown, options: Record<string, string>, fallback: string) => typeof value === "string" && Object.keys(options).includes(value) ? value : fallback;
  return {
    enabled: s.enabled !== false,
    subtitle: typeof s.subtitle === "string" ? s.subtitle.trim().slice(0, 24) : "",
    letters: pick(s.letters, LETTERS, DEFAULT_TITLE.letters),
    texture: pick(s.texture, TEXTURES, DEFAULT_TITLE.texture),
    depth: pick(s.depth, DEPTHS, DEFAULT_TITLE.depth),
    top: color(s.top, DEFAULT_TITLE.top), bottom: color(s.bottom, DEFAULT_TITLE.bottom), border: color(s.border, DEFAULT_TITLE.border),
    outline: s.outline === null ? null : color(s.outline, "#ffffff"),
  };
}

// Letras de 5×5: cada grupo de cinco caracteres es una fila.
const GLYPHS: Record<string, string> = {
  A: "01110 10001 11111 10001 10001", B: "11110 10001 11110 10001 11110", C: "01111 10000 10000 10000 01111", D: "11110 10001 10001 10001 11110",
  E: "11111 10000 11110 10000 11111", F: "11111 10000 11110 10000 10000", G: "01111 10000 10011 10001 01111", H: "10001 10001 11111 10001 10001",
  I: "111 010 010 010 111", J: "00111 00010 00010 10010 01100", K: "10001 10010 11100 10010 10001", L: "10000 10000 10000 10000 11111",
  M: "10001 11011 10101 10001 10001", N: "10001 11001 10101 10011 10001", Ñ: "01110 00000 11001 10101 10011", O: "11111 10001 10001 10001 11111",
  P: "11110 10001 11110 10000 10000", Q: "01110 10001 10001 10010 01101", R: "11110 10001 11110 10010 10001", S: "01111 10000 01110 00001 11110",
  T: "11111 00100 00100 00100 00100", U: "10001 10001 10001 10001 01110", V: "10001 10001 10001 01010 00100", W: "10001 10001 10101 11011 10001",
  X: "10001 01010 00100 01010 10001", Y: "10001 01010 00100 00100 00100", Z: "11111 00010 00100 01000 11111",
  0: "01110 10011 10101 11001 01110", 1: "010 110 010 010 111", 2: "11110 00001 01110 10000 11111", 3: "11110 00001 01110 00001 11110",
  4: "10010 10010 11111 00010 00010", 5: "11111 10000 11110 00001 11110", 6: "01110 10000 11110 10001 01110", 7: "11111 00001 00010 00100 00100",
  8: "01110 10001 01110 10001 01110", 9: "01110 10001 01111 00001 01110",
  ".": "0 0 0 0 1", ",": "00 00 00 01 10", "!": "1 1 1 0 1", "?": "1110 0001 0110 0000 0100", "-": "000 000 111 000 000", _: "0000 0000 0000 0000 1111",
  "+": "000 010 111 010 000", ":": "0 1 0 1 0", "'": "1 1 0 0 0", "&": "01100 10010 01101 10010 01101", "#": "01010 11111 01010 11111 01010",
  "/": "001 001 010 100 100", "(": "01 10 10 10 01", ")": "10 01 01 01 10", "[": "11 10 10 10 11", "]": "11 01 01 01 11",
};
const FINE = 4; // cada bloque de la letra se divide en 4×4 píxeles de textura
const ROWS = 5 * FINE;
const TALL = 1.45; // las letras de Minecraft son más altas que anchas

/** Mayúsculas sin acentos (la Ñ se conserva) y solo caracteres que se pueden dibujar. */
export function titleText(value: string) {
  return [...value.toUpperCase()].map(char => char === "Ñ" ? char : char.normalize("NFD").replace(/[\u0300-\u036f]/g, ""))
    .join("").replace(/[’´`]/g, "'").replace(/[–—]/g, "-").replace(/[»«"|·]/g, " ")
    .split("").filter(char => char === " " || GLYPHS[char] !== undefined).join("").replace(/\s+/g, " ").trim();
}

// Los nombres largos se reparten en dos o tres filas parecidas, sin partir palabras.
function wrap(text: string) {
  const words = text.split(" ");
  const count = Math.min(words.length, text.length > 26 ? 3 : text.length > 12 ? 2 : 1);
  if (count === 1) return [text];
  let best: string[] = [text];
  const visit = (start: number, left: number, lines: string[]) => {
    if (left === 1) {
      const all = [...lines, words.slice(start).join(" ")];
      if (Math.max(...all.map(line => line.length)) < Math.max(...best.map(line => line.length))) best = all;
      return;
    }
    for (let end = start + 1; end <= words.length - left + 1; end++) visit(end, left - 1, [...lines, words.slice(start, end).join(" ")]);
  };
  visit(0, count, []);
  return best;
}

type Mask = { width: number; at: (x: number, y: number) => boolean };

function lineMask(text: string, letters: string): Mask {
  const block = letters === "ancha" ? FINE + 2 : FINE;
  const cells: boolean[][] = Array.from({ length: ROWS }, () => []);
  let x = 0;
  for (const char of text) {
    if (char === " ") { x += block * 3; continue; }
    const rows = GLYPHS[char].split(" ");
    rows.forEach((bits, row) => [...bits].forEach((bit, column) => {
      if (bit !== "1") return;
      for (let j = 0; j < FINE; j++) for (let i = 0; i < block; i++) cells[row * FINE + j][x + column * block + i] = true;
    }));
    x += rows[0].length * block + FINE;
  }
  const width = Math.max(1, x - FINE);
  const at = (i: number, j: number) => Boolean(cells[j]?.[i]);
  if (letters !== "cortada") return { width, at };
  // Quita el píxel de cada esquina que da hacia fuera.
  const corner = (i: number, j: number) => {
    const l = at(i - 1, j), r = at(i + 1, j), u = at(i, j - 1), d = at(i, j + 1);
    return (!l && !u && r && d) || (!r && !u && l && d) || (!l && !d && r && u) || (!r && !d && l && u);
  };
  const cut = cells.map((row, j) => Array.from({ length: width }, (_, i) => Boolean(row[i]) && !corner(i, j)));
  return { width, at: (i, j) => Boolean(cut[j]?.[i]) };
}

const noise = (x: number, y: number) => { const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return n - Math.floor(n); };

// Cuánto aclara (>1) u oscurece (<1) cada píxel según la textura.
const SHADES: Record<string, (x: number, y: number) => number> = {
  liso: () => 1,
  ladrillo: (x, y) => { const row = Math.floor(y / 5); const joint = y % 5 === 4 || (x + (row % 2) * 5) % 10 === 9; return joint ? .68 : .97 + noise(Math.floor((x + (row % 2) * 5) / 10), row) * .13; },
  piedra: (x, y) => .82 + noise(x >> 1, y >> 1) * .22 + noise(x, y) * .1,
  grietas: (x, y) => { const wave = Math.floor(3 * Math.sin(y * .7) + 2 * Math.sin(y * 1.9)); return (((x + wave) % 13) + 13) % 13 === 0 ? .55 : .96 + noise(x, y) * .08; },
  madera: (x, y) => y % 7 === 6 ? .62 : .88 + noise(x >> 3, y) * .2,
  metal: (x, y) => { const shine = (((x + y) % 26) + 26) % 26; return shine < 3 ? 1.28 : shine < 5 ? 1.12 : y % 2 ? .97 : 1.02; },
  cristal: (x, y) => { const shine = (((x + y) % 18) + 18) % 18; return shine < 2 ? 1.4 : shine === 4 ? 1.22 : .95; },
  lava: (x, y) => { const vein = Math.sin(x * .55 + Math.sin(y * .5) * 2) + Math.sin(y * .8 + x * .2); return vein > 1.05 ? 1.55 : vein > .7 ? 1.2 : .72 + noise(x, y) * .16; },
  pixeles: (x, y) => .8 + noise(x >> 1, y >> 1) * .42,
};

const rgb = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const css = (color: number[], factor: number) => `rgb(${color.map(c => Math.round(Math.max(0, Math.min(255, factor > 1 ? c + (255 - c) * (factor - 1) : c * factor)))).join(",")})`;

type Row = { mask: Mask; size: number; y: number; tilt: number; secondary: boolean };

/** Dibuja el título; null si el nombre no tiene ningún carácter que se pueda dibujar. */
export function renderTitle(name: string, style: TitleStyle | null | undefined): HTMLCanvasElement | null {
  const s = fullTitleStyle(style);
  const text = titleText(name);
  if (!text) return null;
  const depth = { poca: 5, media: 10, mucha: 17 }[s.depth] ?? 10;
  const rows: Row[] = [];
  let y = 0;
  for (const line of wrap(text)) { rows.push({ mask: lineMask(line, s.letters), size: 1, y, tilt: .22, secondary: false }); y += ROWS * TALL + 7 + depth * .45; }
  const subtitle = titleText(s.subtitle);
  if (subtitle) {
    const mask = lineMask(subtitle, s.letters);
    const main = Math.max(...rows.map(row => row.mask.width));
    rows.push({ mask, size: Math.min(.62, Math.max(.4, main * .92 / mask.width)), y: y + 1, tilt: .5, secondary: true });
  }
  const widest = Math.max(...rows.map(row => row.mask.width * row.size));
  const unit = Math.max(2, Math.min(11, 1320 / (widest + 24)));
  const slant = s.letters === "inclinada" ? .22 : 0;
  const last = rows[rows.length - 1];
  const pad = unit * 5 + 6;
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil((widest + (slant ? 10 : 2)) * unit * 1.04 + pad * 2);
  canvas.height = Math.ceil((last.y + ROWS * TALL * last.size + (last.secondary ? 0 : depth * .8)) * unit + pad * 2);
  const center = canvas.width / 2;

  const art = document.createElement("canvas");
  art.width = canvas.width; art.height = canvas.height;
  const g = art.getContext("2d")!;
  const top = rgb(s.top), bottom = rgb(s.bottom);
  const shade = SHADES[s.texture];

  // De abajo hacia arriba: la fila de encima tapa el volumen de la siguiente.
  for (const row of [...rows].reverse()) {
    const { mask, size } = row;
    const height = ROWS * TALL * size;
    // z=0 es la cara delantera; el fondo se encoge hacia un punto que queda por
    // debajo (se ve la parte de abajo de las letras) o, en la segunda línea, arriba.
    const vanish = row.secondary ? row.y - 42 * size : row.y + height + 34;
    // En los nombres largos se limita la inclinación de las letras de los extremos.
    const half = mask.width / 2;
    const narrow = Math.min(row.tilt * .3, 2.5 / half), converge = Math.min(.013, .55 / half);
    const project = (x: number, j: number, z: number): [number, number] => {
      const px = (x - mask.width / 2 + slant * (ROWS / 2 - j)) * size;
      const py = row.y + j * size * TALL;
      const near = 1 - narrow * (j / ROWS);
      const k = 1 - z * .013;
      return [center + px * near * (1 - z * converge) * unit, pad + (vanish + (py - vanish) * k) * unit];
    };
    const back = row.secondary ? depth * size : depth;
    const colorAt = (j: number) => { const t = Math.min(1, Math.max(0, j / (ROWS - 1))); return top.map((c, i) => c + (bottom[i] - c) * t); };
    const quad = (points: [number, number][], fill: string) => {
      g.fillStyle = fill; g.strokeStyle = fill; g.lineWidth = .8;
      g.beginPath(); points.forEach(([px, py], i) => i ? g.lineTo(px, py) : g.moveTo(px, py)); g.closePath(); g.fill(); g.stroke();
    };
    const wall = (x1: number, j1: number, x2: number, j2: number, fill: string) =>
      quad([project(x1, j1, 0), project(x2, j2, 0), project(x2, j2, back), project(x1, j1, back)], fill);
    // Primero las paredes más alejadas del punto de fuga, luego las cercanas.
    const order = Array.from({ length: ROWS }, (_, j) => row.secondary ? ROWS - 1 - j : j);
    const columns = Array.from({ length: mask.width }, (_, i) => i).sort((a, b) => Math.abs(b - mask.width / 2) - Math.abs(a - mask.width / 2));
    for (const j of order) for (const i of columns) {
      if (!mask.at(i, j)) continue;
      const color = colorAt(j);
      if (i >= mask.width / 2 ? !mask.at(i - 1, j) : !mask.at(i + 1, j)) {
        const x = i >= mask.width / 2 ? i : i + 1;
        wall(x, j, x, j + 1, css(color, .42 * Math.min(1, shade(i, j))));
      }
      const edge = row.secondary ? j : j + 1;
      if (!mask.at(i, row.secondary ? j - 1 : j + 1)) wall(i, edge, i + 1, edge, css(color, (row.secondary ? .5 : .32) * Math.min(1, shade(i, j))));
    }
    for (let j = 0; j < ROWS; j++) for (let i = 0; i < mask.width; i++) {
      if (!mask.at(i, j)) continue;
      const color = row.secondary ? colorAt(j).map(c => c + (255 - c) * .45) : colorAt(j);
      quad([project(i, j, 0), project(i + 1, j, 0), project(i + 1, j + 1, 0), project(i, j + 1, 0)], css(color, shade(i, j)));
    }
  }

  // Borde oscuro y contorno: la silueta repetida alrededor, detrás del dibujo.
  const out = canvas.getContext("2d")!;
  const silhouette = (color: string, radius: number) => {
    const shape = document.createElement("canvas");
    shape.width = canvas.width; shape.height = canvas.height;
    const p = shape.getContext("2d")!;
    p.drawImage(art, 0, 0);
    p.globalCompositeOperation = "source-in";
    p.fillStyle = color; p.fillRect(0, 0, shape.width, shape.height);
    for (const r of [radius, radius / 2]) for (let a = 0; a < 32; a++) out.drawImage(shape, Math.cos(a * Math.PI / 16) * r, Math.sin(a * Math.PI / 16) * r);
  };
  if (s.outline) silhouette(s.outline, unit * 1.6 + 5);
  silhouette(s.border, unit * 1.6);
  out.drawImage(art, 0, 0);
  return canvas;
}

const drawn = new WeakMap<HTMLElement, string>();

/** Pone el título en un contenedor (la imagen ya hecha, si hay); solo lo vuelve a dibujar si cambió. Devuelve si se ve. */
export function showTitle(host: HTMLElement, name: string, style: TitleStyle | null | undefined, image?: string | null): boolean {
  const s = fullTitleStyle(style);
  const key = JSON.stringify([name, s, image ?? null]);
  if (drawn.get(host) === key) return !host.hidden;
  drawn.set(host, key);
  if (s.enabled && image) {
    const picture = document.createElement("img");
    picture.alt = name;
    picture.src = image;
    host.hidden = false;
    host.replaceChildren(picture);
    return true;
  }
  const canvas = s.enabled ? renderTitle(name, s) : null;
  host.hidden = !canvas;
  if (canvas) { canvas.setAttribute("role", "img"); canvas.setAttribute("aria-label", s.subtitle ? `${name}, ${s.subtitle}` : name); }
  host.replaceChildren(...(canvas ? [canvas] : []));
  return Boolean(canvas);
}
