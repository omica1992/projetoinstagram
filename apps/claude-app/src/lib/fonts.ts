/**
 * Família, peso e estilo de um arquivo de fonte — lidos da própria fonte (tabelas "name" e "OS/2" do TTF/OTF/WOFF)
 * e, se não der, deduzidos do nome do arquivo (ex.: "Montserrat-BlackItalic").
 */
export interface FontMeta { family: string; weight: number; style: "normal" | "italic" }

export const WEIGHT_NAMES: Record<number, string> = {
  100: "Thin", 200: "ExtraLight", 300: "Light", 400: "Regular", 500: "Medium", 600: "SemiBold", 700: "Bold", 800: "ExtraBold", 900: "Black",
};
const WEIGHT_WORDS: [RegExp, number][] = [
  [/hairline|thin/i, 100], [/extra-?light|ultra-?light/i, 200], [/light/i, 300], [/book|regular|normal|roman/i, 400], [/medium/i, 500],
  [/semi-?bold|demi-?bold/i, 600], [/extra-?bold|ultra-?bold/i, 800], [/bold/i, 700], [/black|heavy|ultra/i, 900],
];

export function weightLabel(w: number) { return `${WEIGHT_NAMES[w] ?? w} (${w})`; }

/** Do nome do arquivo: "Montserrat-BlackItalic" → Montserrat, 900, italic. */
export function metaFromName(fileName: string): FontMeta {
  const base = fileName.replace(/\.[^.]+$/, "");
  // O peso vem no fim do nome ("Família-Peso"); assim "Nothing You Could Do" não vira Thin
  const suffix = /[-_ ]/.test(base) ? base.split(/[-_ ]/).pop()! : "";
  const style = /italic|oblique/i.test(suffix) ? "italic" : "normal";
  let weight = 400;
  for (const [re, w] of WEIGHT_WORDS) if (re.test(suffix)) { weight = w; break; }
  const num = base.match(/(?:^|[^0-9])([1-9]00)(?:[^0-9]|$)/);
  if (num) weight = Number(num[1]);
  const family = base
    .replace(/[-_ ]?(variable|vf|var)\b/gi, "")
    .replace(/[-_ ]?(hairline|thin|extra-?light|ultra-?light|light|book|regular|normal|roman|medium|semi-?bold|demi-?bold|extra-?bold|ultra-?bold|bold|black|heavy|ultra|italic|oblique|[1-9]00)+$/gi, "")
    .replace(/[-_]+/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .trim();
  return { family: family || base, weight, style };
}

function readSfnt(buf: ArrayBuffer): FontMeta | null {
  const v = new DataView(buf);
  const tag = (o: number) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  const sig = tag(0);
  if (sig === "wOF2") return null; // WOFF2 é comprimido com brotli: fica com o nome do arquivo
  const woff = sig === "wOFF";
  const numTables = v.getUint16(woff ? 12 : 4);
  const tables = new Map<string, { offset: number; length: number; compressed: boolean }>();
  for (let i = 0; i < numTables; i++) {
    const o = woff ? 44 + i * 20 : 12 + i * 16;
    if (woff) tables.set(tag(o), { offset: v.getUint32(o + 4), length: v.getUint32(o + 12), compressed: v.getUint32(o + 8) !== v.getUint32(o + 12) });
    else tables.set(tag(o), { offset: v.getUint32(o + 8), length: v.getUint32(o + 12), compressed: false });
  }
  const name = tables.get("name");
  if (!name || name.compressed) return null;
  const n = name.offset;
  const count = v.getUint16(n + 2), strOff = n + v.getUint16(n + 4);
  const names: Record<number, string> = {};
  for (let i = 0; i < count; i++) {
    const r = n + 6 + i * 12;
    const platform = v.getUint16(r), lang = v.getUint16(r + 4), id = v.getUint16(r + 6), len = v.getUint16(r + 8), off = strOff + v.getUint16(r + 10);
    if (![1, 2, 16, 17].includes(id)) continue;
    let s = "";
    if (platform === 3 || platform === 0) { for (let j = 0; j < len; j += 2) s += String.fromCharCode(v.getUint16(off + j)); if (platform === 3 && lang !== 0x409 && names[id]) continue; }
    else if (platform === 1) { if (names[id]) continue; for (let j = 0; j < len; j++) s += String.fromCharCode(v.getUint8(off + j)); }
    else continue;
    names[id] = s;
  }
  const family = names[16] || names[1];
  if (!family) return null;
  const sub = names[17] || names[2] || "";
  let weight = metaFromName(sub || "Regular").weight;
  let style: FontMeta["style"] = /italic|oblique/i.test(sub) ? "italic" : "normal";
  const os2 = tables.get("OS/2");
  if (os2 && !os2.compressed && os2.length >= 64) {
    const w = v.getUint16(os2.offset + 4);
    if (w >= 100 && w <= 1000) weight = Math.min(900, Math.round(w / 100) * 100);
    if (v.getUint16(os2.offset + 62) & 1) style = "italic";
  }
  return { family: family.trim(), weight, style };
}

export async function readFontMeta(source: Blob | ArrayBuffer, fileName: string): Promise<FontMeta> {
  try {
    const buf = source instanceof ArrayBuffer ? source : await source.arrayBuffer();
    const m = readSfnt(buf);
    if (m) return m;
  } catch { /* arquivo ilegível: usa o nome */ }
  return metaFromName(fileName);
}
