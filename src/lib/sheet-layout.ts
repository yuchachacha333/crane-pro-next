import { readFile } from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';

export type SheetEdges = { left: string; right: string; top: string; bottom: string };

export type SheetRun = { text: string; size: number; bold: boolean };

export type SheetCell = {
  text: string;
  size: number;
  bold: boolean;
  align: string;
  valign: string;
  border: boolean;
  edges: SheetEdges;
  wrap: boolean;
  /** Excelの「縮小して全体を表示」。折り返さず、はみ出すときだけ文字を縮める */
  shrink?: boolean;
  formula: boolean;
  fill?: string;
  color?: string;
  /** セルのフォント名。画面でも同じ書体にして、桁の幅をExcelに近づける */
  font?: string;
  diag?: boolean;
  runs?: SheetRun[];
};

export type SheetDrawing = {
  kind: 'image' | 'text' | 'box';
  src: string;
  lines: string[];
  size: number;
  stroke?: string;
  strokeWidth?: number;
  fill?: string;
  radius?: number;
  x: number; // 表の幅に対する割合 0〜1
  w: number;
  y: number; // 表の上端からの pt
  h: number;
  /** 文字の縦位置。Excelの anchor（t=枠の上、ctr=中央、b=下） */
  anchor?: 't' | 'ctr' | 'b';
  /** 文字の横位置 */
  align?: 'left' | 'center' | 'right';
  // 行に対する位置（行番号・行内オフセット EMU）。画面上の実際の行の位置に合わせるために使う
  r1: number;
  ro1: number;
  r2: number;
  ro2: number;
};

export type SheetLayout = {
  drawings: SheetDrawing[];
  scale: number;
  orientation: string;
  defaultRowHeight: number;
  margin: { top: number; right: number; bottom: number; left: number };
  center?: boolean;
  /** 印鑑などの画像を、Excelで置かれた位置のまま動かさない */
  fixedImages?: boolean;
  cols: number[];
  rows: { n: number; height: number; cells: SheetCell[] }[];
  merges: { r: number; c: number; rows: number; cols: number }[];
};

const FILES = new Set([
  '配車表.xlsx',
  '作業指示書.xlsx',
  '配車依頼書.xlsx',
  '自社請求書.xlsx',
  '自社見積書.xlsx',
  '住友林業ホームエンジニアリング請求書.xlsx',
  '薩摩建設株式会社請求書.xlsx',
  '東栄住宅請求書.xlsx',
]);

function attr(tag: string, name: string) {
  const match = String(tag || '').match(new RegExp(name + '="([^"]*)"'));
  return match ? match[1] : '';
}

function decodeXml(value: string) {
  return String(value || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#10;/g, '\n')
    .replace(/&amp;/g, '&');
}

function colIndex(ref: string) {
  const letters = String(ref || '').replace(/\d+/g, '');
  if (!letters) return -1;
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function mm(tag: string, name: string, fallback: number) {
  const value = Number(attr(tag, name));
  return value ? Math.round(value * 254) / 10 : fallback;
}

// Excel の標準パレット。東栄住宅の見出しは indexed="22"（銀）、合計は indexed="12"（青）
const INDEXED_COLORS = [
  '000000', 'FFFFFF', 'FF0000', '00FF00', '0000FF', 'FFFF00', 'FF00FF', '00FFFF',
  '000000', 'FFFFFF', 'FF0000', '00FF00', '0000FF', 'FFFF00', 'FF00FF', '00FFFF',
  '800000', '008000', '000080', '808000', '800080', '008080', 'C0C0C0', '808080',
  '9999FF', '993366', 'FFFFCC', 'CCFFFF', '660066', 'FF8080', '0066CC', 'CCCCFF',
  '000080', 'FF00FF', 'FFFF00', '00FFFF', '800080', '800000', '008080', '0000FF',
  '00CCFF', 'CCFFFF', 'CCFFCC', 'FFFF99', '99CCFF', 'FF99CC', 'CC99FF', 'FFCC99',
  '3366FF', '33CCCC', '99CC00', 'FFCC00', 'FF9900', 'FF6600', '666699', '969696',
  '003366', '339966', '003300', '333300', '993300', '993366', '333399', '333333',
];

// セルの theme 番号は 0=lt1, 1=dk1。図形の schemeClr は名前で来る
type WorkbookColors = { index: Record<string, string>; scheme: Record<string, string> };

function blankColors(): WorkbookColors {
  return {
    index: { '0': '#ffffff', '1': '#000000' },
    scheme: { tx1: '#000000', dk1: '#000000', bg1: '#ffffff', lt1: '#ffffff' },
  };
}

function applyTint(hex: string, tint: number) {
  if (!tint || !hex) return hex;
  const n = Number.parseInt(hex.slice(1), 16);
  const rgb = [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  const max = Math.max(...rgb);
  const min = Math.min(...rgb);
  let h = 0;
  let s = 0;
  let l = (max + min) / 2;
  const d = max - min;
  if (d) {
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    const [r, g, b] = rgb;
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h /= 6;
  }
  l = tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint;
  l = Math.min(1, Math.max(0, l));
  const hue = (p: number, q: number, t: number) => {
    let x = t;
    if (x < 0) x += 1;
    if (x > 1) x -= 1;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  let r = l;
  let g = l;
  let b = l;
  if (s) {
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    r = hue(p, q, h + 1 / 3);
    g = hue(p, q, h);
    b = hue(p, q, h - 1 / 3);
  }
  const hex2 = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0');
  return `#${hex2(r)}${hex2(g)}${hex2(b)}`;
}

function colorOf(tag: string, themeIndex: Record<string, string>): string {
  if (!tag) return '';
  let base = '';
  const rgb = tag.match(/rgb="([0-9A-Fa-f]{6,8})"/);
  if (rgb) base = '#' + rgb[1].slice(-6);
  else {
    const theme = tag.match(/theme="(\d+)"/);
    if (theme && themeIndex[theme[1]]) base = themeIndex[theme[1]];
    else {
      const indexed = tag.match(/indexed="(\d+)"/);
      if (indexed) {
        const index = Number(indexed[1]);
        if (index === 64) base = '#000000';
        else if (index === 65) base = '#ffffff';
        else if (INDEXED_COLORS[index]) base = '#' + INDEXED_COLORS[index];
      }
    }
  }
  if (!base) return '';
  const tint = tag.match(/tint="([^"]+)"/);
  return applyTint(base, tint ? Number(tint[1]) : 0);
}

async function loadTheme(zip: JSZip): Promise<WorkbookColors> {
  const colors = blankColors();
  const xml = await zipText(zip, /xl\/theme\/theme\d+\.xml$/i);
  if (!xml) return colors;
  const block = xml.match(/<a:clrScheme[\s\S]*?<\/a:clrScheme>/)?.[0] || '';
  for (const name of ['dk1', 'lt1', 'dk2', 'lt2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink']) {
    const part = block.match(new RegExp(`<a:${name}[\\s>][\\s\\S]*?</a:${name}>`))?.[0] || '';
    const srgb = part.match(/srgbClr val="([0-9A-Fa-f]{6})"/);
    const sys = part.match(/lastClr="([0-9A-Fa-f]{6})"/);
    const hex = (srgb?.[1] || sys?.[1] || '').toLowerCase();
    if (hex) colors.scheme[name] = '#' + hex;
  }
  colors.scheme.tx1 = colors.scheme.dk1 || '#000000';
  colors.scheme.bg1 = colors.scheme.lt1 || '#ffffff';
  ['lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'].forEach((name, index) => {
    if (colors.scheme[name]) colors.index[String(index)] = colors.scheme[name];
  });
  return colors;
}

function fillsOf(styles: string, themeIndex: Record<string, string>) {
  const block = (styles.match(/<fills[\s\S]*?<\/fills>/) || [''])[0];
  return block.split(/<fill>/).slice(1).map((part) => {
    if (!/patternType="solid"/.test(part)) return '';
    return colorOf((part.match(/<fgColor\b[^>]*\/?>/) || [''])[0], themeIndex);
  });
}

function fontsOf(styles: string, themeIndex: Record<string, string>) {
  const block = (styles.match(/<fonts[\s\S]*?<\/fonts>/) || [''])[0];
  return block.split(/<font\b[^>]*>/).slice(1).map((part) => {
    const size = part.match(/<sz[^>]*val="([\d.]+)"/);
    const name = part.match(/<name[^>]*val="([^"]+)"/);
    return {
      size: size ? Number(size[1]) : 11,
      bold: /<b\/>/.test(part) || /<b [^>]*val="(?:1|true)"/.test(part),
      color: colorOf((part.match(/<color\b[^>]*\/?>/) || [''])[0], themeIndex),
      name: name ? name[1] : '',
    };
  });
}

function bordersOf(styles: string, themeIndex: Record<string, string>) {
  const block = (styles.match(/<borders[\s\S]*?<\/borders>/) || [''])[0];
  return block.split(/<border\b[^>]*>/).slice(1).map((part) => {
    const side = (name: string) => {
      const chunk = part.match(new RegExp('<' + name + '\\b[\\s\\S]*?</' + name + '>|<' + name + '\\b[^>]*/>'));
      if (!chunk) return '';
      const style = chunk[0].match(/style="([^"]+)"/);
      if (!style || style[1] === 'none') return '';
      const colorTag = chunk[0].match(/<color\b[^>]*\/?>/);
      const color = colorTag ? colorOf(colorTag[0], themeIndex) : '';
      // 色を一緒に残す。赤枠を黒で描くと、Excelのないパソコンで枠の色が消える
      return color ? `${style[1]}|${color}` : style[1];
    };
    return { left: side('left'), right: side('right'), top: side('top'), bottom: side('bottom'), diag: !!side('diagonal') };
  });
}

function xfsOf(styles: string, themeIndex: Record<string, string>) {
  const borders = bordersOf(styles, themeIndex);
  const fills = fillsOf(styles, themeIndex);
  const block = (styles.match(/<cellXfs[\s\S]*?<\/cellXfs>/) || [''])[0];
  return block.split(/<xf\b/).slice(1).map((part) => {
    const fontId = part.match(/fontId="(\d+)"/);
    const fillId = part.match(/fillId="(\d+)"/);
    const borderId = part.match(/borderId="(\d+)"/);
    const align = part.match(/horizontal="([^"]+)"/);
    const valign = part.match(/vertical="([^"]+)"/);
    const edges = borders[borderId ? Number(borderId[1]) : 0] || { left: '', right: '', top: '', bottom: '' };
    return {
      fontId: fontId ? Number(fontId[1]) : 0,
      fill: fills[fillId ? Number(fillId[1]) : 0] || '',
      diag: !!(borders[borderId ? Number(borderId[1]) : 0] as { diag?: boolean } | undefined)?.diag,
      border: !!(edges.left || edges.right || edges.top || edges.bottom),
      edges,
      align: align ? align[1] : 'left',
      valign: valign ? valign[1] : 'bottom',
      wrap: /wrapText="1"/.test(part),
      shrink: /shrinkToFit="1"/.test(part),
    };
  });
}

function readText(xml: string) {
  let text = '';
  const re = /<t[^>]*>([\s\S]*?)<\/t>/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(xml))) text += decodeXml(match[1]);
  return text;
}

function stringsOf(xml: string) {
  const body = String(xml || '').replace(/<rPh[\s\S]*?<\/rPh>/g, '');
  return body.split(/<si\b[^>]*>/).slice(1).map((part) => {
    const runs = [...part.matchAll(/<r\b[^>]*>([\s\S]*?)<\/r>/g)].map((match) => {
      const run = match[1];
      const size = run.match(/<sz[^>]*val="([\d.]+)"/);
      const bold = /<b\/>/.test(run) || /<b [^>]*val="(?:1|true)"/.test(run);
      return { text: readText(run), size: size ? Number(size[1]) : 0, bold };
    });
    const text = runs.length ? runs.map((run) => run.text).join('') : readText(part);
    return { text, runs: runs.some((run) => run.size > 0) ? runs : [] };
  });
}

function colsOf(sheet: string, count: number) {
  const widths = Array.from({ length: count }, () => 8.43);
  const block = (sheet.match(/<cols>[\s\S]*?<\/cols>/) || [''])[0];
  for (const tag of block.match(/<col\b[^>]*\/?>/g) || []) {
    const min = Number(attr(tag, 'min')) - 1;
    const max = Number(attr(tag, 'max')) - 1;
    const width = Number(attr(tag, 'width')) || 8.43;
    for (let col = min; col <= max && col < widths.length; col++) if (col >= 0) widths[col] = width;
  }
  return widths;
}

function cellStyle(
  index: number,
  xfs: ReturnType<typeof xfsOf>,
  fonts: ReturnType<typeof fontsOf>,
  text: string
): SheetCell {
  const xf = xfs[index] || {
    fontId: 0,
    fill: '',
    diag: false,
    border: false,
    edges: { left: '', right: '', top: '', bottom: '' },
    align: 'left',
    valign: 'bottom',
    wrap: false,
    shrink: false,
  };
  const font = fonts[xf.fontId] || { size: 11, bold: false, color: '', name: '' };
  return {
    text,
    size: font.size,
    bold: !!font.bold,
    align: xf.align || 'left',
    valign: xf.valign || 'bottom',
    border: !!xf.border,
    edges: xf.edges || { left: '', right: '', top: '', bottom: '' },
    wrap: !!xf.wrap,
    shrink: !!(xf as { shrink?: boolean }).shrink,
    formula: false,
    fill: (xf as { fill?: string }).fill || '',
    color: font.color || '',
    font: font.name || '',
    diag: !!(xf as { diag?: boolean }).diag,
  };
}

function cellsOf(
  rowXml: string,
  strings: ReturnType<typeof stringsOf>,
  xfs: ReturnType<typeof xfsOf>,
  fonts: ReturnType<typeof fontsOf>,
  count: number,
  rowStyle: string
) {
  const fallback = rowStyle === '' || rowStyle == null ? 0 : Number(rowStyle);
  const grid = Array.from({ length: count }, () => cellStyle(fallback, xfs, fonts, ''));
  for (const part of String(rowXml || '').split(/<c\b/).slice(1)) {
    const head = part.slice(0, part.indexOf('>'));
    const col = colIndex(attr(head, 'r'));
    if (col < 0 || col >= count) continue;
    const kind = attr(head, 't');
    const styleIndex = attr(head, 's');
    const formula = /<f[\s>]/.test(part);
    let text = '';
    let runs: SheetRun[] = [];
    if (kind === 's') {
      const shared = part.match(/<v>([\s\S]*?)<\/v>/);
      const item = strings[shared ? Number(shared[1]) : -1];
      text = item?.text || '';
      runs = item?.runs || [];
    } else if (kind === 'inlineStr') {
      const inline = part.match(/<t[^>]*>([\s\S]*?)<\/t>/);
      text = inline ? decodeXml(inline[1]) : '';
    } else {
      const value = part.match(/<v>([\s\S]*?)<\/v>/);
      text = value ? value[1] : '';
    }
    const styled = cellStyle(styleIndex === '' ? 0 : Number(styleIndex), xfs, fonts, text);
    styled.formula = formula;
    if (runs.length) styled.runs = runs;
    grid[col] = styled;
  }
  return grid;
}

function mergesOf(sheet: string) {
  const tags = sheet.match(/<mergeCell\b[^>]*\/?>/g) || [];
  const merges: SheetLayout['merges'] = [];
  for (const tag of tags) {
    const pair = attr(tag, 'ref').split(':');
    if (pair.length !== 2) continue;
    const c1 = colIndex(pair[0]);
    const c2 = colIndex(pair[1]);
    const r1 = Number(String(pair[0]).replace(/[A-Z]/g, ''));
    const r2 = Number(String(pair[1]).replace(/[A-Z]/g, ''));
    if (c1 < 0 || c2 < c1 || !r1 || r2 < r1) continue;
    merges.push({ r: r1 - 1, c: c1, rows: r2 - r1 + 1, cols: c2 - c1 + 1 });
  }
  return merges;
}

function layoutOf(sheet: string, styles: string, stringsXml: string, themeIndex: Record<string, string>): SheetLayout {
  const fonts = fontsOf(styles, themeIndex);
  const xfs = xfsOf(styles, themeIndex);
  const strings = stringsOf(stringsXml);
  const dim = (sheet.match(/<dimension[^>]*ref="[^"]*"/) || [''])[0];
  const end = dim.match(/:([A-Z]+)/);
  let count = end ? colIndex(end[1] + '1') + 1 : 7;
  if (count < 1) count = 7;
  const format = (sheet.match(/<sheetFormatPr\b[^>]*\/?>/) || [''])[0];
  const defaultHeight = Number(attr(format, 'defaultRowHeight')) || 18;
  const endRow = dim.match(/:([A-Z]+)(\d+)/);
  const rowRe = /<row\b([^>]*)\/>|<row\b([^>]*)>([\s\S]*?)<\/row>/g;
  const byNumber: Record<number, SheetLayout['rows'][number]> = {};
  let maxRow = endRow ? Number(endRow[2]) : 0;
  let rowMatch: RegExpExecArray | null;
  while ((rowMatch = rowRe.exec(sheet))) {
    const attrs = rowMatch[1] != null ? rowMatch[1] : rowMatch[2];
    const inner = rowMatch[1] != null ? '' : rowMatch[3];
    let rowNo = Number(attr(attrs, 'r')) || 0;
    if (!rowNo) rowNo = maxRow + 1;
    if (rowNo > maxRow) maxRow = rowNo;
    const height = attr(attrs, 'ht');
    const rowStyle = attr(attrs, 's');
    byNumber[rowNo] = {
      n: rowNo,
      height: height ? Number(height) : 0,
      cells: cellsOf(inner, strings, xfs, fonts, count, rowStyle),
    };
  }
  const rows: SheetLayout['rows'] = [];
  for (let rowNo = 1; rowNo <= maxRow; rowNo++) {
    rows.push(byNumber[rowNo] || { n: rowNo, height: defaultHeight, cells: cellsOf('', strings, xfs, fonts, count, '') });
  }
  const setup = (sheet.match(/<pageSetup\b[^>]*\/?>/) || [''])[0];
  const margins = (sheet.match(/<pageMargins\b[^>]*\/?>/) || [''])[0];
  return {
    scale: Number(attr(setup, 'scale')) || 100,
    orientation: attr(setup, 'orientation') || 'portrait',
    defaultRowHeight: defaultHeight,
    margin: {
      top: mm(margins, 'top', 19),
      right: mm(margins, 'right', 6),
      bottom: mm(margins, 'bottom', 16),
      left: mm(margins, 'left', 6),
    },
    cols: colsOf(sheet, count),
    rows,
    merges: mergesOf(sheet),
    drawings: [],
  };
}

// Excel の列幅(文字数)→ EMU
function colEmu(width: number) {
  const px = Math.trunc(((256 * width + Math.trunc(128 / 7)) / 256) * 7);
  return px * 9525;
}

type Anchor = { col: number; colOff: number; row: number; rowOff: number };

function anchorOf(block: string, tag: 'from' | 'to'): Anchor | null {
  const m = block.match(
    new RegExp(
      `<xdr:${tag}><xdr:col>(\\d+)</xdr:col><xdr:colOff>(-?\\d+)</xdr:colOff><xdr:row>(\\d+)</xdr:row><xdr:rowOff>(-?\\d+)</xdr:rowOff></xdr:${tag}>`
    )
  );
  if (!m) return null;
  return { col: Number(m[1]), colOff: Number(m[2]), row: Number(m[3]), rowOff: Number(m[4]) };
}

// 図形（テキストボックス）と画像（印鑑など）を読み取る
async function drawingsOf(zip: JSZip, layout: SheetLayout, fileName: string, scheme: Record<string, string>) {
  const xml = await zipText(zip, /xl\/drawings\/drawing\d+\.xml$/i);
  if (!xml) return [];
  const relsXml = await zipText(zip, /xl\/drawings\/_rels\/drawing\d+\.xml\.rels$/i);
  const targets: Record<string, string> = {};
  for (const tag of relsXml.match(/<Relationship\b[^>]*\/?>/g) || []) targets[attr(tag, 'Id')] = attr(tag, 'Target');

  const widths = layout.cols.map(colEmu);
  const totalWidth = widths.reduce((sum, w) => sum + w, 0) || 1;
  const heights = layout.rows.map((row) => (row.height || layout.defaultRowHeight) * 12700);
  const xAt = (a: Anchor) => {
    let sum = 0;
    for (let c = 0; c < a.col && c < widths.length; c++) sum += widths[c];
    return sum + a.colOff;
  };
  const yAt = (a: Anchor) => {
    let sum = 0;
    for (let r = 0; r < a.row; r++) sum += heights[r] ?? layout.defaultRowHeight * 12700;
    return sum + a.rowOff;
  };

  const out: SheetDrawing[] = [];
  // 経理使用欄のように、終点を持たず幅と高さだけを持つ図形もある
  const blocks = xml.split(/<xdr:(?:twoCellAnchor|oneCellAnchor)\b[^>]*>/).slice(1);
  for (const block of blocks) {
    const from = anchorOf(block, 'from');
    if (!from) continue;
    let to = anchorOf(block, 'to');
    if (!to) {
      const cx = Number(block.match(/<xdr:ext\b[^>]*\bcx="(-?\d+)"/)?.[1] || 0);
      const cy = Number(block.match(/<xdr:ext\b[^>]*\bcy="(-?\d+)"/)?.[1] || 0);
      if (!cx && !cy) continue;
      to = { col: from.col, colOff: from.colOff + cx, row: from.row, rowOff: from.rowOff + cy };
    }
    const y = yAt(from) / 12700;
    const h = Math.max(0, yAt(to) - yAt(from)) / 12700;
    const geometry = {
      x: xAt(from) / totalWidth,
      w: Math.max(0, xAt(to) - xAt(from)) / totalWidth,
      y,
      h,
      r1: from.row,
      ro1: from.rowOff,
      r2: to.row,
      ro2: to.rowOff,
    };
    const paint = shapePaint(block, scheme);
    if (/<xdr:pic>/.test(block)) {
      const rid = block.match(/r:embed="([^"]+)"/)?.[1] || '';
      const target = targets[rid] || '';
      const ext = target.split('.').pop()?.toLowerCase() || '';
      const base = fileName.replace(/\.xlsx$/i, '');
      let bytes: Buffer | null = null;
      let mime = 'image/png';
      if (ext === 'png' || ext === 'jpg' || ext === 'jpeg') {
        const entry = zip.file('xl/' + target.replace(/^\.\.\//, ''));
        if (entry) bytes = await entry.async('nodebuffer');
        mime = ext === 'png' ? 'image/png' : 'image/jpeg';
      } else {
        // EMF/WMF はブラウザで表示できないため、あらかじめ PNG にしたものを templates に置く
        try {
          bytes = await readFile(path.join(process.cwd(), 'templates', `${base}-stamp.png`));
        } catch {
          bytes = null;
        }
      }
      if (bytes) out.push({ kind: 'image', src: `data:${mime};base64,${bytes.toString('base64')}`, lines: [], size: 0, ...geometry });
    } else if (/<xdr:sp\b/.test(block)) {
      const body = block.match(/<xdr:txBody>([\s\S]*?)<\/xdr:txBody>/)?.[1] || '';
      const lines = (body.match(/<a:p>[\s\S]*?<\/a:p>|<a:p\/>/g) || []).map((p) =>
        decodeXml([...p.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((m) => m[1]).join(''))
      );
      while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
      const size = Number(body.match(/\bsz="(\d+)"/)?.[1] || 1000) / 100;
      if (!lines.length && !paint.stroke && !paint.fill) continue;
      const anchor = (body.match(/<a:bodyPr\b[^>]*\banchor="(t|ctr|b)"/)?.[1] || 't') as 't' | 'ctr' | 'b';
      const alignRaw = body.match(/\balgn="(l|ctr|r)"/)?.[1];
      const align = alignRaw === 'ctr' ? 'center' : alignRaw === 'r' ? 'right' : 'left';
      // 高さが無い「印」は、アンカーの点より上に文字全体を乗せる。0だと上端だけが用紙の下に残る
      if (lines.length && geometry.h < size) {
        geometry.y = Math.max(0, geometry.y + geometry.h - size);
        geometry.h = size;
      }
      out.push({
        kind: lines.length ? 'text' : 'box',
        src: '',
        lines,
        size,
        anchor,
        align,
        ...paint,
        ...geometry,
      });
    }
  }
  return out;
}

function schemeColor(value: string, scheme: Record<string, string>) {
  return scheme[value] || '';
}

function paintColor(xml: string, scheme: Record<string, string>) {
  const rgb = xml.match(/srgbClr val="([0-9A-Fa-f]{6})"/);
  if (rgb) return '#' + rgb[1];
  const named = xml.match(/schemeClr val="([^"]+)"/);
  return named ? schemeColor(named[1], scheme) : '';
}

function shapePaint(block: string, scheme: Record<string, string>) {
  const sp = block.match(/<xdr:spPr>([\s\S]*?)<\/xdr:spPr>/)?.[1] || '';
  const body = sp.replace(/<a:ln\b[\s\S]*?<\/a:ln>/g, '');
  const fillXml = body.match(/<a:solidFill>[\s\S]*?<\/a:solidFill>/)?.[0] || '';
  const fill = /<a:noFill\/>/.test(body) ? '' : paintColor(fillXml, scheme);
  const line = sp.match(/<a:ln\b([^>]*)>([\s\S]*?)<\/a:ln>/);
  const lineXml = line?.[2] || '';
  // 線の太さを書いていない図形は、Excelでは標準の細い線で描かれる
  const width = line ? Number(line[1].match(/\bw="(\d+)"/)?.[1] || 12700) : 0;
  const stroke = line && !/<a:noFill\/>/.test(lineXml) && width > 0 ? paintColor(lineXml, scheme) || '#000000' : '';
  const adj = Number(sp.match(/name="adj" fmla="val (\d+)"/)?.[1] || 0);
  return {
    stroke,
    strokeWidth: stroke ? Math.max(1, width / 12700) : 0,
    fill,
    radius: adj ? Math.round(adj / 1000) : 0,
  };
}

async function zipText(zip: JSZip, pattern: RegExp) {
  const found = zip.file(pattern);
  if (!found.length) return '';
  return found[0].async('string');
}

export async function readPrintLayout(fileName: string): Promise<SheetLayout> {
  if (!FILES.has(fileName)) throw new Error('ひな形の指定が不正です');
  const filePath = path.join(process.cwd(), 'templates', fileName);
  let bytes: Buffer;
  try {
    bytes = await readFile(filePath);
  } catch {
    throw new Error(`ひな形「${fileName}」が templates フォルダにありません`);
  }
  const zip = await JSZip.loadAsync(bytes);
  const colors = await loadTheme(zip);
  const sheet = await zipText(zip, /sheet1\.xml$/i);
  const styles = await zipText(zip, /styles\.xml$/i);
  const strings = await zipText(zip, /sharedStrings\.xml$/i);
  if (!sheet || !styles) throw new Error('ひな形のシートが見つかりません');
  const layout = layoutOf(sheet, styles, strings, colors.index);
  try {
    layout.drawings = await drawingsOf(zip, layout, fileName, colors.scheme);
  } catch {
    layout.drawings = [];
  }
  return layout;
}

/** 記入済みのExcelを、画面表示・PDF化できる版面にする。シートごとに1枚。 */
export async function layoutsFromXlsx(
  xlsx: Buffer,
  templateFile: string,
  format: {
    money: string[];
    date?: { cell: string; iso: string };
    datesBySheet?: { cell: string; iso: string }[][];
  }
): Promise<SheetLayout[]> {
  const zip = await JSZip.loadAsync(xlsx);
  const styles = await zipText(zip, /styles\.xml$/i);
  const strings = await zipText(zip, /sharedStrings\.xml$/i);
  if (!styles) throw new Error('請求書のシートが見つかりません');
  const names = Object.keys(zip.files)
    .map((name) => ({ name, match: name.match(/^xl\/worksheets\/sheet(\d+)\.xml$/) }))
    .filter((item): item is { name: string; match: RegExpMatchArray } => Boolean(item.match))
    .sort((a, b) => Number(a.match[1]) - Number(b.match[1]));
  let drawings: SheetDrawing[] = [];
  let templateScale = 0;
  let templateMargins = '';
  try {
    const template = await JSZip.loadAsync(await readFile(path.join(process.cwd(), 'templates', templateFile)));
    const templateColors = await loadTheme(template);
    const templateSheet = await zipText(template, /sheet1\.xml$/i);
    const templateSetup = (templateSheet.match(/<pageSetup\b[^>]*\/?>/) || [''])[0];
    templateScale = Number(attr(templateSetup, 'scale')) || 0;
    templateMargins = (templateSheet.match(/<pageMargins\b[^>]*\/?>/) || [''])[0];
    const probe = layoutOf(
      templateSheet,
      await zipText(template, /styles\.xml$/i),
      await zipText(template, /sharedStrings\.xml$/i),
      templateColors.index
    );
    drawings = await drawingsOf(template, probe, templateFile, templateColors.scheme);
  } catch {
    drawings = [];
  }
  const colors = await loadTheme(zip);
  const place = (address: string) => ({ col: colIndex(address), row: Number(address.replace(/[A-Z]/g, '')) - 1 });
  const layouts: SheetLayout[] = [];
  for (const item of names) {
    const sheet = await zip.file(item.name)!.async('string');
    const layout = layoutOf(sheet, styles, strings, colors.index);
    layout.drawings = drawings.map((drawing) => ({ ...drawing }));
    // 印刷用に縮尺や余白を変えても、画面はひな形の横幅と上位置のままにする
    if (templateScale) layout.scale = templateScale;
    if (templateMargins) {
      layout.margin = {
        ...layout.margin,
        top: mm(templateMargins, 'top', layout.margin.top),
        bottom: Math.max(mm(templateMargins, 'bottom', layout.margin.bottom), 15.2),
      };
    } else {
      layout.margin = { ...layout.margin, bottom: Math.max(layout.margin.bottom, 15.2) };
    }
    for (const address of format.money) {
      const { col, row } = place(address);
      const cell = layout.rows[row]?.cells[col];
      if (cell && /^-?\d+(\.\d+)?$/.test(cell.text)) {
        cell.text = Number(cell.text).toLocaleString('ja-JP');
        cell.align = 'right';
      }
    }
    const writeDate = (cellAddress: string, iso: string) => {
      const { col, row } = place(cellAddress);
      const cell = layout.rows[row]?.cells[col];
      const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
      if (cell && match) cell.text = `${match[1]}年${Number(match[2])}月${Number(match[3])}日`;
    };
    if (format.date) writeDate(format.date.cell, format.date.iso);
    for (const item of format.datesBySheet?.[layouts.length] ?? []) writeDate(item.cell, item.iso);
    // 行の高さと余白を足して用紙の中に収める。下余白を無視すると、合計の行が用紙の外に出る
    const naturalPx = layout.cols.reduce(
      (sum, width) => sum + Math.trunc(((256 * width + Math.trunc(128 / 7)) / 256) * 7),
      0
    );
    const pageW = layout.orientation === 'landscape' ? 297 : 210;
    const pageH = layout.orientation === 'landscape' ? 210 : 297;
    const designed = layout.scale || 100;
    const points = layout.rows.reduce((sum, row) => sum + (Number(row.height) || layout.defaultRowHeight || 18), 0);
    const widthAt100 = naturalPx * (25.4 / 96);
    const heightAt100 = points * (25.4 / 72);
    const widthBudget = Math.max(20, pageW - layout.margin.left - layout.margin.right);
    // 罫線の端数が用紙の外に出ないよう、高さは少しだけ余らせる
    const heightBudget = Math.max(20, pageH - layout.margin.top - layout.margin.bottom - 0.4);
    const heightScale = heightAt100 > 0 ? (heightBudget / heightAt100) * 100 : designed;
    const widthScale = widthAt100 > 0 ? (widthBudget / widthAt100) * 100 : designed;
    // 高さだけ縮める。横幅はExcelの縮尺のままにしないと、左右の余白が広がりすぎる
    const horizontal = Math.min(designed, widthScale);
    layout.scale = Math.max(30, Math.floor(Math.min(designed, heightScale) * 10) / 10);
    const contentMm = (naturalPx * horizontal) / 100 * (25.4 / 96);
    const side = Math.max(0, Math.round(((pageW - contentMm) / 2) * 10) / 10);
    layout.margin = { ...layout.margin, left: side, right: side };
    layout.fixedImages = true;
    layouts.push(layout);
  }
  return layouts;
}
