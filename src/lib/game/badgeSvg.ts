/**
 * Official Screeps badge SVG generator & palette.
 * Ported directly from `@screeps/backend-local/lib/game/api/badge.js` and
 * official `Top.AccountBadge` so previews & local overrides match server SVGs 1:1.
 */

export interface CustomBadgeShape {
  path1: string;
  path2?: string;
}

export interface BadgeData {
  type: number | CustomBadgeShape;
  color1: string;
  color2: string;
  color3: string;
  param: number;
  flip: boolean;
  /** Optional official badge decoration ID returned by `screeps.com` when a badge skin is equipped. */
  decoration?: string;
}

interface BadgePathDef {
  calc: (param: number) => { path1: string; path2: string };
  flip?: 'rotate180' | 'rotate90' | 'rotate45';
}

export const BADGE_TYPES: number[] = Array.from({ length: 24 }, (_, i) => i + 1);

const BADGE_PATHS: Record<number, BadgePathDef> = {
  1: {
    calc(param) {
      let vert = 0;
      let hor = 0;
      if (param > 0) vert = (param * 30) / 100;
      if (param < 0) hor = (-param * 30) / 100;
      return {
        path1: `M 50 ${100 - vert} L ${hor} 50 H ${100 - hor} Z`,
        path2: `M ${hor} 50 H ${100 - hor} L 50 ${vert} Z`,
      };
    },
  },
  2: {
    calc(param) {
      let x = 0;
      let y = 0;
      if (param > 0) x = (param * 30) / 100;
      if (param < 0) y = (-param * 30) / 100;
      return {
        path1: `M ${x} ${y} L 50 50 L ${100 - x} ${y} V -1 H -1 Z`,
        path2: `M ${x} ${100 - y} L 50 50 L ${100 - x} ${100 - y} V 101 H -1 Z`,
      };
    },
  },
  3: {
    calc(param) {
      const angle = Math.PI / 4 + ((Math.PI / 4) * (param + 100)) / 200;
      const angle1 = -Math.PI / 2;
      const angle2 = Math.PI / 2 + Math.PI / 3;
      const angle3 = Math.PI / 2 - Math.PI / 3;
      return {
        path1: `M 50 50 L ${50 + 100 * Math.cos(angle1 - angle / 2)} ${50 + 100 * Math.sin(angle1 - angle / 2)} L ${50 + 100 * Math.cos(angle1 + angle / 2)} ${50 + 100 * Math.sin(angle1 + angle / 2)} Z`,
        path2: `M 50 50 L ${50 + 100 * Math.cos(angle2 - angle / 2)} ${50 + 100 * Math.sin(angle2 - angle / 2)} L ${50 + 100 * Math.cos(angle2 + angle / 2)} ${50 + 100 * Math.sin(angle2 + angle / 2)} Z
                M 50 50 L ${50 + 100 * Math.cos(angle3 - angle / 2)} ${50 + 100 * Math.sin(angle3 - angle / 2)} L ${50 + 100 * Math.cos(angle3 + angle / 2)} ${50 + 100 * Math.sin(angle3 + angle / 2)}`,
      };
    },
    flip: 'rotate180',
  },
  4: {
    calc(param) {
      const p = param + 100;
      const y1 = 50 - (p * 30) / 200;
      const y2 = 50 + (p * 30) / 200;
      return {
        path1: `M 0 ${y2} H 100 V 100 H 0 Z`,
        path2: p > 0 ? `M 0 ${y1} H 100 V ${y2} H 0 Z` : '',
      };
    },
    flip: 'rotate90',
  },
  5: {
    calc(param) {
      const p = param + 100;
      const x1 = 50 - (p * 10) / 200 - 10;
      const x2 = 50 + (p * 10) / 200 + 10;
      return {
        path1: `M ${x1} 0 H ${x2} V 100 H ${x1} Z`,
        path2: `M 0 ${x1} H 100 V ${x2} H 0 Z`,
      };
    },
    flip: 'rotate45',
  },
  6: {
    calc(param) {
      const width = 5 + ((param + 100) * 8) / 200;
      const x1 = 50;
      const x2 = 20;
      const x3 = 80;
      return {
        path1: `M ${x1 - width} 0 H ${x1 + width} V 100 H ${x1 - width}`,
        path2: `M ${x2 - width} 0 H ${x2 + width} V 100 H ${x2 - width} Z
                M ${x3 - width} 0 H ${x3 + width} V 100 H ${x3 - width} Z`,
      };
    },
    flip: 'rotate90',
  },
  7: {
    calc(param) {
      const w = 20 + (param * 10) / 100;
      return {
        path1: `M 0 50 Q 25 30 50 50 T 100 50 V 100 H 0 Z`,
        path2: `M 0 ${50 - w} Q 25 ${30 - w} 50 ${50 - w} T 100 ${50 - w}
                V ${50 + w} Q 75 ${70 + w} 50 ${50 + w} T 0 ${50 + w} Z`,
      };
    },
    flip: 'rotate90',
  },
  8: {
    calc(param) {
      const y = (param * 20) / 100;
      return {
        path1: `M 0 50 H 100 V 100 H 0 Z`,
        path2: `M 0 50 Q 50 ${y} 100 50 Q 50 ${100 - y} 0 50 Z`,
      };
    },
    flip: 'rotate90',
  },
  9: {
    calc(param) {
      let y1 = 0;
      let y2 = 50;
      const h = 70;
      if (param > 0) y1 += (param / 100) * 20;
      if (param < 0) y2 += (param / 100) * 30;
      return {
        path1: `M 50 ${y1} L 100 ${y1 + h} V 101 H 0 V ${y1 + h} Z`,
        path2: `M 50 ${y1 + y2} L 100 ${y1 + y2 + h} V 101 H 0 V ${y1 + y2 + h} Z`,
      };
    },
    flip: 'rotate180',
  },
  10: {
    calc(param) {
      let r = 30;
      let d = 7;
      if (param > 0) r += (param * 50) / 100;
      if (param < 0) d -= (param * 20) / 100;
      return {
        path1: `M ${50 + d + r} ${50 - r} A ${r} ${r} 0 0 0 ${50 + d + r} ${50 + r} H 101 V ${50 - r} Z`,
        path2: `M ${50 - d - r} ${50 - r} A ${r} ${r} 0 0 1 ${50 - d - r} ${50 + r} H -1 V ${50 - r} Z`,
      };
    },
    flip: 'rotate90',
  },
  11: {
    calc(param) {
      let a1 = 30;
      let a2 = 30;
      const x = 50 - 50 * Math.cos(Math.PI / 4);
      const y = 50 - 50 * Math.sin(Math.PI / 4);
      if (param > 0) {
        a1 += (param * 25) / 100;
        a2 += (param * 25) / 100;
      }
      if (param < 0) {
        a2 -= (param * 50) / 100;
      }
      return {
        path1: `M ${x} ${y} Q ${a1} 50 ${x} ${100 - y} H 0 V ${y} Z
                M ${100 - x} ${y} Q ${100 - a1} 50 ${100 - x} ${100 - y} H 100 V ${y} Z`,
        path2: `M ${x} ${y} Q 50 ${a2} ${100 - x} ${y} V 0 H ${x} Z
                M ${x} ${100 - y} Q 50 ${100 - a2} ${100 - x} ${100 - y} V 100 H ${x} Z`,
      };
    },
    flip: 'rotate90',
  },
  12: {
    calc(param) {
      let a1 = 30;
      let a2 = 35;
      if (param > 0) a1 += (param * 30) / 100;
      if (param < 0) a2 += (param * 15) / 100;
      return {
        path1: `M 0 ${a1} H 100 V 100 H 0 Z`,
        path2: `M 0 ${a1} H ${a2} V 100 H 0 Z
                M 100 ${a1} H ${100 - a2} V 100 H 100 Z`,
      };
    },
    flip: 'rotate180',
  },
  13: {
    calc(param) {
      let r = 30;
      let d = 0;
      if (param > 0) r += (param * 50) / 100;
      if (param < 0) d -= (param * 20) / 100;
      return {
        path1: `M 0 0 H 50 V 100 H 0 Z`,
        path2: `M ${50 - r} ${50 - d - r} A ${r} ${r} 0 0 0 ${50 + r} ${50 - r - d} V 0 H ${50 - r} Z`,
      };
    },
    flip: 'rotate180',
  },
  14: {
    calc(param) {
      const a = Math.PI / 4 + (param * (Math.PI / 4)) / 100;
      const d = 0;
      return {
        path1: `M 50 0 Q 50 ${50 + d} ${50 + 50 * Math.cos(a)} ${50 + 50 * Math.sin(a)} H 100 V 0 H 50 Z`,
        path2: `M 50 0 Q 50 ${50 + d} ${50 - 50 * Math.cos(a)} ${50 + 50 * Math.sin(a)} H 0 V 0 H 50 Z`,
      };
    },
    flip: 'rotate180',
  },
  15: {
    calc(param) {
      const w = 13 + (param * 6) / 100;
      const r1 = 80;
      const r2 = 45;
      const d = 10;
      return {
        path1: `M ${50 - r1 - w} ${100 + d} A ${r1 + w} ${r1 + w} 0 0 1 ${50 + r1 + w} ${100 + d}
                H ${50 + r1 - w} A ${r1 - w} ${r1 - w} 0 1 0 ${50 - r1 + w} ${100 + d}`,
        path2: `M ${50 - r2 - w} ${100 + d} A ${r2 + w} ${r2 + w} 0 0 1 ${50 + r2 + w} ${100 + d}
                H ${50 + r2 - w} A ${r2 - w} ${r2 - w} 0 1 0 ${50 - r2 + w} ${100 + d}`,
      };
    },
    flip: 'rotate180',
  },
  16: {
    calc(param) {
      let a = (30 * Math.PI) / 180;
      let d = 25;
      if (param > 0) a += (((30 * Math.PI) / 180) * param) / 100;
      if (param < 0) d += (param * 25) / 100;
      let path1 = '';
      for (let i = 0; i < 3; i++) {
        const angle1 = (i * Math.PI * 2) / 3 + a / 2 - Math.PI / 2;
        const angle2 = (i * Math.PI * 2) / 3 - a / 2 - Math.PI / 2;
        path1 += `M ${50 + 100 * Math.cos(angle1)} ${50 + 100 * Math.sin(angle1)}
                  L ${50 + 100 * Math.cos(angle2)} ${50 + 100 * Math.sin(angle2)}
                  L ${50 + d * Math.cos(angle2)} ${50 + d * Math.sin(angle2)}
                  A ${d} ${d} 0 0 1 ${50 + d * Math.cos(angle1)} ${50 + d * Math.sin(angle1)} Z`;
      }
      let path2 = '';
      for (let i = 0; i < 3; i++) {
        const angle1 = (i * Math.PI * 2) / 3 + a / 2 + Math.PI / 2;
        const angle2 = (i * Math.PI * 2) / 3 - a / 2 + Math.PI / 2;
        path2 += `M ${50 + 100 * Math.cos(angle1)} ${50 + 100 * Math.sin(angle1)}
                  L ${50 + 100 * Math.cos(angle2)} ${50 + 100 * Math.sin(angle2)}
                  L ${50 + d * Math.cos(angle2)} ${50 + d * Math.sin(angle2)}
                  A ${d} ${d} 0 0 1 ${50 + d * Math.cos(angle1)} ${50 + d * Math.sin(angle1)} Z`;
      }
      return { path1, path2 };
    },
  },
  17: {
    calc(param) {
      let w = 35;
      let h = 45;
      if (param > 0) w += (param * 20) / 100;
      if (param < 0) h -= (param * 30) / 100;
      return {
        path1: `M 50 45 L ${50 - w} ${h + 45} H ${50 + w} Z`,
        path2: `M 50 0 L ${50 - w} ${h} H ${50 + w} Z`,
      };
    },
  },
  18: {
    calc(param) {
      let a = (90 * Math.PI) / 180;
      let d = 10;
      if (param > 0) a -= (((60 / 180) * Math.PI) * param) / 100;
      if (param < 0) d -= (param * 15) / 100;
      let path1 = '';
      let path2 = '';
      for (let i = 0; i < 3; i++) {
        const angle1 = ((Math.PI * 2) / 3) * i + a / 2 - Math.PI / 2;
        const angle2 = ((Math.PI * 2) / 3) * i - a / 2 - Math.PI / 2;
        const path = `M ${50 + 100 * Math.cos(angle1)} ${50 + 100 * Math.sin(angle1)}
                      L ${50 + 100 * Math.cos(angle2)} ${50 + 100 * Math.sin(angle2)}
                      L ${50 + d * Math.cos((angle1 + angle2) / 2)} ${50 + d * Math.sin((angle1 + angle2) / 2)} Z`;
        if (i === 0) path1 += path;
        else path2 += path;
      }
      return { path1, path2 };
    },
    flip: 'rotate180',
  },
  19: {
    calc(param) {
      const w1 = 60 + (param * 20) / 100;
      const w2 = 20 + (param * 20) / 100;
      return {
        path1: `M 50 -10 L ${50 - w1} 100 H ${50 + w1} Z`,
        path2: w2 > 0 ? `M 50 0 L ${50 - w2} 100 H ${50 + w2} Z` : '',
      };
    },
    flip: 'rotate180',
  },
  20: {
    calc(param) {
      let w = 10;
      let h = 20;
      if (param > 0) w += (param * 20) / 100;
      if (param < 0) h += (param * 40) / 100;
      return {
        path1: `M 0 ${50 - h} H ${50 - w} V 100 H 0 Z`,
        path2: `M ${50 + w} 0 V ${50 + h} H 100 V 0 Z`,
      };
    },
    flip: 'rotate90',
  },
  21: {
    calc(param) {
      let w = 40;
      let h = 50;
      if (param > 0) w -= (param * 20) / 100;
      if (param < 0) h += (param * 20) / 100;
      return {
        path1: `M 50 ${h} Q ${50 + w} 0 50 0 T 50 ${h} Z
                M 50 ${100 - h} Q ${50 + w} 100 50 100 T 50 ${100 - h} Z`,
        path2: `M ${h} 50 Q 0 ${50 + w} 0 50 T ${h} 50 Z
                M ${100 - h} 50 Q 100 ${50 + w} 100 50 T ${100 - h} 50 Z`,
      };
    },
    flip: 'rotate45',
  },
  22: {
    calc(param) {
      const w = 20 + (param * 10) / 100;
      const path1 = `M ${50 - w} ${50 - w} H ${50 + w} V ${50 + w} H ${50 - w} Z`;
      let path2 = '';
      for (let i = -4; i < 4; i++) {
        for (let j = -4; j < 4; j++) {
          const a = (i + j) % 2;
          path2 += `M ${50 - w - w * 2 * i} ${50 - w - w * 2 * (j + a)} h ${-w * 2} v ${w * 2} h ${w * 2} Z`;
        }
      }
      return { path1, path2 };
    },
    flip: 'rotate45',
  },
  23: {
    calc(param) {
      let w = 17;
      let h = 25;
      if (param > 0) w += (param * 35) / 100;
      if (param < 0) h -= (param * 23) / 100;
      let path1 = '';
      let path2 = '';
      for (let i = -4; i <= 4; i++) {
        path1 += `M ${50 - w * i * 2} ${50 - h} l ${-w} ${-h} l ${-w} ${h} l ${w} ${h} Z`;
        path2 += `M ${50 - w * i * 2} ${50 + h} l ${-w} ${-h} l ${-w} ${h} l ${w} ${h} Z`;
      }
      return { path1, path2 };
    },
    flip: 'rotate90',
  },
  24: {
    calc(param) {
      let w = 50;
      let h = 45;
      if (param > 0) w += (param * 60) / 100;
      if (param < 0) h += (param * 30) / 100;
      return {
        path1: `M 0 ${h} L 50 70 L 100 ${h} V 100 H 0 Z`,
        path2: `M 50 0 L ${50 + w} 100 H 100 V ${h} L 50 70 L 0 ${h} V 100 H ${50 - w} Z`,
      };
    },
    flip: 'rotate180',
  },
};

function hsl2rgb(H: number, S: number, L: number): string {
  const C = (1 - Math.abs(2 * L - 1)) * S;
  const H_ = H / 60;
  const X = C * (1 - Math.abs((H_ % 2) - 1));
  let R1 = 0;
  let G1 = 0;
  let B1 = 0;
  if (H_ >= 0 && H_ < 1) {
    R1 = C;
    G1 = X;
  } else if (H_ >= 1 && H_ < 2) {
    R1 = X;
    G1 = C;
  } else if (H_ >= 2 && H_ < 3) {
    G1 = C;
    B1 = X;
  } else if (H_ >= 3 && H_ < 4) {
    G1 = X;
    B1 = C;
  } else if (H_ >= 4 && H_ < 5) {
    R1 = X;
    B1 = C;
  } else if (H_ >= 5 && H_ < 6) {
    R1 = C;
    B1 = X;
  }
  const m = L - C / 2;
  const pad = (v: number) => Math.max(0, Math.min(255, Math.round((v + m) * 255))).toString(16).padStart(2, '0');
  return pad(R1) + pad(G1) + pad(B1);
}

export const BADGE_COLORS: { index: number; rgb: string }[] = (() => {
  const out: { index: number; rgb: string }[] = [];
  let index = 0;
  const rows: [number, number][] = [
    [0.6, 0.8],
    [0.7, 0.5],
    [0.4, 0.3],
    [0.5, 0.1],
  ];
  for (const [sat, lig] of rows) {
    out.push({ index: index++, rgb: '#' + hsl2rgb(0, 0, lig) });
    for (let i = 0; i < 19; i++) {
      out.push({ index: index++, rgb: '#' + hsl2rgb((i * 360) / 19, sat, lig) });
    }
  }
  return out;
})();

const HEX_COLOR_RE = /^#[a-f0-9]{6}$/i;

export function getBadgeColor(value: string | number | undefined | null): string {
  if (typeof value === 'string' && value.length === 7 && HEX_COLOR_RE.test(value)) {
    return value.toLowerCase();
  }
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && BADGE_COLORS[value]) {
    return BADGE_COLORS[value].rgb;
  }
  return '#000000';
}

export function badgeSupportsFlip(type: BadgeData['type']): boolean {
  return typeof type === 'number' && Boolean(BADGE_PATHS[type]?.flip);
}

export function normalizeBadge(raw: any): BadgeData {
  if (!raw || typeof raw !== 'object') {
    return {
      type: 1,
      color1: '#000077',
      color2: '#5555dd',
      color3: '#9999ff',
      param: 0,
      flip: false,
    };
  }
  const type =
    typeof raw.type === 'number'
      ? Math.max(1, Math.min(24, Math.round(raw.type)))
      : raw.type &&
          typeof raw.type === 'object' &&
          (typeof raw.type.path1 === 'string' || typeof raw.type.path2 === 'string')
        ? { ...raw.type }
        : 1;
  const paramNum = Number(raw.param);
  const param = Number.isFinite(paramNum) ? Math.max(-100, Math.min(100, Math.round(paramNum))) : 0;
  const out: BadgeData = {
    type,
    color1: getBadgeColor(raw.color1 ?? '#000077'),
    color2: getBadgeColor(raw.color2 ?? '#5555dd'),
    color3: getBadgeColor(raw.color3 ?? '#9999ff'),
    param,
    flip: Boolean(raw.flip),
  };
  if (typeof raw.decoration === 'string' && raw.decoration) {
    out.decoration = raw.decoration;
  }
  return out;
}

/** Exact official contrast-aware random badge generator (matching Top.AccountBadge.randomize). */
export function randomBadge(): BadgeData {
  const type = Math.floor(Math.random() * 24) + 1;
  let color1: string;
  let color2: string;
  let color3: string;
  if (Math.random() > 0.5) {
    color1 = BADGE_COLORS[Math.floor(Math.random() * 20)].rgb;
    color2 = BADGE_COLORS[Math.floor(Math.random() * 60) + 20].rgb;
    color3 = BADGE_COLORS[Math.floor(Math.random() * 60) + 20].rgb;
  } else {
    color1 = BADGE_COLORS[Math.floor(Math.random() * 20) + 60].rgb;
    color2 = BADGE_COLORS[Math.floor(Math.random() * 60)].rgb;
    color3 = BADGE_COLORS[Math.floor(Math.random() * 60)].rgb;
  }
  return {
    type,
    color1,
    color2,
    color3,
    param: Math.floor(Math.random() * 201) - 100,
    flip: Math.random() > 0.5,
  };
}

function escapeAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Generates the exact official Screeps badge SVG markup. */
export function getBadgeSvg(badgeInfo: BadgeData, border = false): string {
  const b = normalizeBadge(badgeInfo);
  const color1 = getBadgeColor(b.color1);
  const color2 = getBadgeColor(b.color2);
  const color3 = getBadgeColor(b.color3);

  let path1 = '';
  let path2 = '';
  let rotate = 0;

  if (typeof b.type === 'number') {
    const def = BADGE_PATHS[b.type] || BADGE_PATHS[1];
    const res = def.calc(b.param);
    path1 = res.path1;
    path2 = res.path2;
    if (b.flip) {
      if (def.flip === 'rotate180') rotate = 180;
      else if (def.flip === 'rotate90') rotate = 90;
      else if (def.flip === 'rotate45') rotate = 45;
    }
  } else {
    path1 = b.type.path1 || '';
    path2 = b.type.path2 || '';
  }

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 100 100" preserveAspectRatio="xMidYMid meet" shape-rendering="geometricPrecision">`;
  svg += `<defs><clipPath id="clip"><circle cx="50" cy="50" r="${border ? 48 : 52}" /></clipPath></defs>`;
  svg += `<g transform="rotate(${rotate} 50 50)">`;
  svg += `<rect x="0" y="0" width="100" height="100" fill="${color1}" clip-path="url(#clip)"/>`;
  if (path1) {
    svg += `<path d="${escapeAttr(path1)}" fill="${color2}" clip-path="url(#clip)"/>`;
  }
  if (path2) {
    svg += `<path d="${escapeAttr(path2)}" fill="${color3}" clip-path="url(#clip)"/>`;
  }
  if (border) {
    svg += `<circle cx="50" cy="50" r="47.5" fill="transparent" stroke="#000" stroke-width="5"></circle>`;
  }
  svg += `</g></svg>`;
  return svg;
}

export function badgeToDataUrl(badgeInfo: BadgeData, border = true): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(getBadgeSvg(badgeInfo, border))}`;
}
