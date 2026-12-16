// 颜色工具：hex / rgb(a) / hsl(a) 统一解析后调整。
// 之前的问题：
// - 3 位 hex 在 darken/lighten 里被 parseInt 当 6 位拆，算错颜色；
// - 8 位 hex 的 alpha 被 hexToRgba 忽略；
// - rgba 输入 darken/lighten 直接原样返回（乌贼鳍色是 rgba，
//   finAlpha 完全不生效，鳍渐变两端同色）；
// - hsl 正则不认小数/负色相，解析失败时 darken 返回纯黑、lighten 纯白，
//   一条鱼会突然变黑/变白。
// 现在解析失败一律返回原色。结果按输入字符串 memoize：
// 品种颜色是静态的，每帧每条鱼重复解析纯属浪费。

interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number; // 0-1
}

interface Hsla {
  h: number;
  s: number; // 0-100
  l: number; // 0-100
  a: number; // 0-1
}

type ParsedColor = { kind: 'rgb'; value: Rgba } | { kind: 'hsl'; value: Hsla };

function clamp255(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function parseColor(color: string): ParsedColor | null {
  const c = color.trim();

  // hex：#rgb / #rgba / #rrggbb / #rrggbbaa
  const hexMatch = c.match(/^#([0-9a-fA-F]{3,8})$/);
  if (hexMatch) {
    const hex = hexMatch[1];
    if (hex.length === 3 || hex.length === 4) {
      return {
        kind: 'rgb',
        value: {
          r: parseInt(hex[0] + hex[0], 16),
          g: parseInt(hex[1] + hex[1], 16),
          b: parseInt(hex[2] + hex[2], 16),
          a: hex.length === 4 ? parseInt(hex[3] + hex[3], 16) / 255 : 1,
        },
      };
    }
    if (hex.length === 6 || hex.length === 8) {
      return {
        kind: 'rgb',
        value: {
          r: parseInt(hex.slice(0, 2), 16),
          g: parseInt(hex.slice(2, 4), 16),
          b: parseInt(hex.slice(4, 6), 16),
          a: hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1,
        },
      };
    }
    return null;
  }

  // rgb() / rgba()，分量允许小数
  const rgbMatch = c.match(
    /^rgba?\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*(?:,\s*(-?[\d.]+)\s*)?\)$/
  );
  if (rgbMatch) {
    return {
      kind: 'rgb',
      value: {
        r: clamp255(parseFloat(rgbMatch[1])),
        g: clamp255(parseFloat(rgbMatch[2])),
        b: clamp255(parseFloat(rgbMatch[3])),
        a: rgbMatch[4] !== undefined ? clamp01(parseFloat(rgbMatch[4])) : 1,
      },
    };
  }

  // hsl() / hsla()，色相允许小数和负数
  const hslMatch = c.match(
    /^hsla?\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)%\s*,\s*(-?[\d.]+)%\s*(?:,\s*(-?[\d.]+)\s*)?\)$/
  );
  if (hslMatch) {
    return {
      kind: 'hsl',
      value: {
        h: parseFloat(hslMatch[1]),
        s: Math.max(0, Math.min(100, parseFloat(hslMatch[2]))),
        l: Math.max(0, Math.min(100, parseFloat(hslMatch[3]))),
        a: hslMatch[4] !== undefined ? clamp01(parseFloat(hslMatch[4])) : 1,
      },
    };
  }

  return null;
}

function formatRgba({ r, g, b, a }: Rgba): string {
  return `rgba(${clamp255(r)}, ${clamp255(g)}, ${clamp255(b)}, ${clamp01(a)})`;
}

function formatHsla({ h, s, l, a }: Hsla): string {
  return a >= 1
    ? `hsl(${h}, ${s}%, ${l}%)`
    : `hsla(${h}, ${s}%, ${l}%, ${clamp01(a)})`;
}

// ── memoize：上限 512 条，超了整表清空（颜色种类很少，正常不会触发） ──
const CACHE_LIMIT = 512;
const colorCache = new Map<string, string>();

function memoize(key: string, compute: () => string): string {
  const hit = colorCache.get(key);
  if (hit !== undefined) return hit;
  const result = compute();
  if (colorCache.size >= CACHE_LIMIT) colorCache.clear();
  colorCache.set(key, result);
  return result;
}

// 把任意颜色转成带指定透明度的 rgba/hsla 字符串，供鳍膜渐变等场合使用。
// 颜色本身带 alpha 时与传入 alpha 相乘（8 位 hex、rgba 输入都尊重），
// 这样 finAlpha 对 rgba 鳍色也生效。
export function hexToRgba(color: string, alpha: number): string {
  return memoize(`rgba|${color}|${alpha}`, () => {
    const parsed = parseColor(color);
    if (!parsed) return color;
    if (parsed.kind === 'rgb') {
      return formatRgba({ ...parsed.value, a: parsed.value.a * alpha });
    }
    return formatHsla({ ...parsed.value, a: parsed.value.a * alpha });
  });
}

function shiftLightness(color: string, percent: number): string {
  const parsed = parseColor(color);
  if (!parsed) return color; // 解析失败返回原色，不再变黑/变白
  if (parsed.kind === 'hsl') {
    const l = Math.max(0, Math.min(100, parsed.value.l + percent));
    return formatHsla({ ...parsed.value, l });
  }
  const amt = Math.round(2.55 * percent);
  const { r, g, b, a } = parsed.value;
  const shifted: Rgba = { r: r + amt, g: g + amt, b: b + amt, a };
  if (a < 1) return formatRgba(shifted);
  const toHex = (v: number) => clamp255(v).toString(16).padStart(2, '0');
  return `#${toHex(shifted.r)}${toHex(shifted.g)}${toHex(shifted.b)}`;
}

export function darkenColor(color: string, percent: number): string {
  return memoize(`darken|${color}|${percent}`, () => shiftLightness(color, -percent));
}

export function lightenColor(color: string, percent: number): string {
  return memoize(`lighten|${color}|${percent}`, () => shiftLightness(color, percent));
}
