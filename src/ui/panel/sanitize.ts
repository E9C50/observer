/**
 * Official-compatible HTML sanitizer for Screeps console output.
 *
 * Screeps bots emit rich HTML in `console.log()` including inline `<style>`,
 * `<svg>` charts/icons, styled `<table>` / `<div>` HUDs, `<progress>` bars,
 * `<details>`, `<font>`, `<button>` / `<input>` controls, and room links
 * (`#!/room/...`).
 *
 * We allow all visual HTML + SVG + scoped `<style>` while blocking script
 * execution (`<script>`, `<iframe>`, `<object>`, `<embed>`, event handlers).
 * For popular Screeps interactive console buttons that use
 * `angular.element(...).injector().get('Console').sendCommand('...')`,
 * we safely extract the command string into `data-screeps-cmd` instead of
 * executing raw JS.
 */

const BLOCKED_TAGS = new Set([
  'script',
  'iframe',
  'frame',
  'frameset',
  'object',
  'embed',
  'applet',
  'base',
  'meta',
  'link',
  'head',
  'noscript',
]);

const VOID_TAGS = new Set(['br', 'hr', 'img', 'input', 'col', 'wbr']);

const SVG_TAGS = new Set([
  'svg',
  'g',
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'text',
  'tspan',
  'defs',
  'lineargradient',
  'radialgradient',
  'stop',
  'clippath',
  'mask',
  'pattern',
  'use',
  'symbol',
  'title',
  'desc',
  'image',
]);

const SVG_TAG_CASE: Record<string, string> = {
  lineargradient: 'linearGradient',
  radialgradient: 'radialGradient',
  clippath: 'clipPath',
};

const SVG_ATTR_CASE: Record<string, string> = {
  viewbox: 'viewBox',
  preserveaspectratio: 'preserveAspectRatio',
  gradientunits: 'gradientUnits',
  gradienttransform: 'gradientTransform',
  patternunits: 'patternUnits',
  patterntransform: 'patternTransform',
  clippathunits: 'clipPathUnits',
  maskunits: 'maskUnits',
};

const ALLOWED_HTML_TAGS = new Set([
  'span', 'font', 'b', 'i', 'u', 's', 'strike', 'del', 'ins', 'mark',
  'strong', 'em', 'small', 'big', 'sub', 'sup', 'abbr', 'cite', 'q', 'time',
  'br', 'hr', 'wbr',
  'div', 'p', 'pre', 'code', 'kbd', 'samp', 'var', 'blockquote', 'center',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'a', 'img',
  'table', 'caption', 'colgroup', 'col', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th',
  'ul', 'ol', 'li', 'dl', 'dt', 'dd',
  'details', 'summary', 'figure', 'figcaption',
  'progress', 'meter',
  'button', 'input', 'select', 'option', 'optgroup', 'label', 'fieldset', 'legend', 'textarea',
  'style',
]);

const ALLOWED_ATTRS = new Set([
  // common & layout
  'style', 'class', 'id', 'title', 'dir', 'lang', 'role', 'tabindex',
  // legacy formatting & tables (heavily used in Screeps console logs)
  'color', 'size', 'face', 'width', 'height', 'align', 'valign', 'bgcolor',
  'border', 'cellpadding', 'cellspacing', 'colspan', 'rowspan', 'nowrap', 'rules', 'frame',
  // links & media
  'href', 'target', 'rel', 'src', 'alt',
  // forms & meters
  'type', 'name', 'value', 'placeholder', 'min', 'max', 'step', 'low', 'high', 'optimum',
  'checked', 'disabled', 'readonly', 'selected', 'open', 'rows', 'cols', 'start', 'reversed',
  // SVG presentation & geometry
  'viewbox', 'xmlns', 'preserveaspectratio', 'd', 'fill', 'fill-opacity', 'fill-rule',
  'stroke', 'stroke-width', 'stroke-opacity', 'stroke-dasharray', 'stroke-dashoffset',
  'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit',
  'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'dx', 'dy', 'points',
  'transform', 'opacity', 'font-size', 'font-family', 'font-weight', 'font-style',
  'text-anchor', 'dominant-baseline', 'alignment-baseline', 'letter-spacing',
  'offset', 'stop-color', 'stop-opacity', 'gradientunits', 'gradienttransform',
  'patternunits', 'patterntransform', 'clip-path', 'clip-rule', 'mask', 'vector-effect',
  'xlink:href', 'data-screeps-cmd',
]);

const UNSAFE_CSS_RE = /expression\s*\(|javascript\s*:|vbscript\s*:|@import|behavior\s*:|-moz-binding/i;
const UNSAFE_URL_IN_CSS_RE = /url\s*\(\s*['"]?\s*(?!data:image\/|https?:\/\/|#)/i;

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeAttr(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function sanitizeStyleAttr(raw: string): string {
  const noComments = raw.replace(/\/\*[\s\S]*?\*\//g, '');
  const parts = noComments.split(';');
  const safe: string[] = [];
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    if (UNSAFE_CSS_RE.test(trimmed)) continue;
    if (UNSAFE_URL_IN_CSS_RE.test(trimmed)) continue;
    const colonIdx = trimmed.indexOf(':');
    if (colonIdx <= 0) continue;
    const prop = trimmed.slice(0, colonIdx).trim().toLowerCase();
    const val = trimmed.slice(colonIdx + 1).trim();
    if (!/^[a-z0-9-]+$/.test(prop)) continue;
    if (prop === 'position' && /^fixed$/i.test(val)) continue;
    if (!val) continue;
    safe.push(`${prop}:${val}`);
  }
  return safe.join(';');
}

/** Scope a `<style>` block inside `.console-html` so bot CSS never breaks app chrome. */
function sanitizeStyleBlock(css: string): string {
  const cleaned = css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/@import[^;]*;?/gi, '')
    .replace(/<\/style/gi, '');
  if (UNSAFE_CSS_RE.test(cleaned)) return '';
  // Prefix top-level selectors with `.console-html`
  return cleaned.replace(/(^|[}\s])([^{}@]+)\{/g, (match, lead, sel) => {
    const trimmed = sel.trim();
    if (!trimmed || trimmed.startsWith('@') || trimmed.startsWith('from') || trimmed.startsWith('to') || /^\d+%/.test(trimmed)) {
      return match;
    }
    const scoped = trimmed
      .split(',')
      .map((s: string) => {
        const part = s.trim();
        if (!part) return '';
        if (part.startsWith('.console-html')) return part;
        if (/^(html|body|:root)\b/i.test(part)) return part.replace(/^(html|body|:root)/i, '.console-html');
        return `.console-html ${part}`;
      })
      .filter(Boolean)
      .join(', ');
    return `${lead}${scoped} {`;
  });
}

function sanitizeHref(raw: string, isSvg: boolean): string | null {
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!cleaned) return null;
  if (cleaned.startsWith('#')) return cleaned;
  if (!isSvg && /^https?:\/\//i.test(cleaned)) return cleaned;
  return null;
}

function sanitizeSrc(raw: string): string | null {
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!cleaned) return null;
  if (/^https?:\/\//i.test(cleaned)) return cleaned;
  if (/^data:image\/(png|jpeg|jpg|gif|webp|svg\+xml);/i.test(cleaned)) return cleaned;
  return null;
}

/**
 * Extract safe Screeps console command from common official-client button idioms:
 * e.g. `angular.element('body').injector().get('Console').sendCommand('help()')`
 */
function extractConsoleCommand(onclick: string): string | null {
  const m =
    onclick.match(/sendCommand\(\s*(['"`])([\s\S]*?)\1\s*\)/) ||
    onclick.match(/expression\s*:\s*(['"`])([\s\S]*?)\1/);
  if (!m) return null;
  return m[2].replace(/\\(['"`\\])/g, '$1');
}

function serializeNode(node: Node, inSvg = false): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return escapeHtml(node.nodeValue || '');
  }
  if (node.nodeType !== Node.ELEMENT_NODE) {
    return '';
  }

  const el = node as Element;
  const rawTag = el.tagName.toLowerCase();

  if (BLOCKED_TAGS.has(rawTag)) {
    return '';
  }

  if (rawTag === 'style') {
    const css = sanitizeStyleBlock(el.textContent || '');
    return css ? `<style>${css}</style>` : '';
  }

  const isSvg = inSvg || rawTag === 'svg';
  const allowed = isSvg ? SVG_TAGS.has(rawTag) || ALLOWED_HTML_TAGS.has(rawTag) : ALLOWED_HTML_TAGS.has(rawTag);

  let children = '';
  for (let child = el.firstChild; child; child = child.nextSibling) {
    children += serializeNode(child, isSvg);
  }

  if (!allowed) {
    return children;
  }

  const outTag = isSvg && SVG_TAG_CASE[rawTag] ? SVG_TAG_CASE[rawTag] : rawTag;
  const attrs: string[] = [];
  let extractedCmd: string | null = null;

  for (let i = 0; i < el.attributes.length; i++) {
    const a = el.attributes[i];
    const name = a.name.toLowerCase();
    const val = a.value;

    if (name === 'onclick') {
      extractedCmd = extractConsoleCommand(val);
      continue;
    }
    if (name.startsWith('on')) continue;

    if (name.startsWith('data-') && /^data-[a-z0-9-]+$/.test(name)) {
      attrs.push(`${name}="${escapeAttr(val)}"`);
      continue;
    }

    if (!ALLOWED_ATTRS.has(name)) continue;

    if (name === 'style') {
      const safeStyle = sanitizeStyleAttr(val);
      if (safeStyle) attrs.push(`style="${escapeAttr(safeStyle)}"`);
      continue;
    }
    if (name === 'href' || name === 'xlink:href') {
      const safeHref = sanitizeHref(val, isSvg);
      if (safeHref) {
        attrs.push(`${name}="${escapeAttr(safeHref)}"`);
        if (!isSvg && /^https?:\/\//i.test(safeHref)) {
          attrs.push('target="_blank"');
          attrs.push('rel="noopener noreferrer"');
        }
      }
      continue;
    }
    if (name === 'src') {
      const safeSrc = sanitizeSrc(val);
      if (safeSrc) attrs.push(`src="${escapeAttr(safeSrc)}"`);
      continue;
    }
    if (name === 'target' || name === 'rel') continue; // managed with href

    const outName = isSvg && SVG_ATTR_CASE[name] ? SVG_ATTR_CASE[name] : name;
    attrs.push(`${outName}="${escapeAttr(val)}"`);
  }

  if (extractedCmd) {
    attrs.push(`data-screeps-cmd="${escapeAttr(extractedCmd)}"`);
  }

  const attrStr = attrs.length ? ' ' + attrs.join(' ') : '';
  if (!isSvg && VOID_TAGS.has(rawTag)) {
    return `<${outTag}${attrStr}>`;
  }
  return `<${outTag}${attrStr}>${children}</${outTag}>`;
}

let cachedParser: DOMParser | null = null;

export function sanitizeHtml(raw: string): string {
  if (!raw) return '';
  if (!raw.includes('<')) {
    return escapeHtml(raw);
  }
  if (typeof DOMParser === 'undefined') {
    return escapeHtml(raw);
  }
  if (!cachedParser) cachedParser = new DOMParser();
  // Wrap in a container element so leading `<style>` tags stay in body instead of moving to `<head>`
  const doc = cachedParser.parseFromString(`<div>${raw}</div>`, 'text/html');
  const root = doc.body.firstElementChild || doc.body;
  let out = '';
  for (let child = root.firstChild; child; child = child.nextSibling) {
    out += serializeNode(child, false);
  }
  return out;
}
