/**
 * Official-compatible HTML sanitizer for Screeps console output.
 *
 * The official Screeps client renders the player's own `console.log()` output
 * via Angular's `$sce.trustAsHtml(t)` (which uses jQuery `.html()`, executing
 * inline `<script>` tags as well as `<img onerror>`, `<svg onload>`,
 * `<style onload>`, and inline `on*` event handlers).
 *
 * Screeps bots rely on these patterns for rich interactive HUDs & combat panels
 * (e.g., populating dynamic `<select>` dropdowns, binding preset buttons, and
 * dispatching commands via Angular `Console.sendCommand`, `Api.post`, `ace`,
 * `fetch`, or `XMLHttpRequest`).
 *
 * We still block external embedding/navigation tags (`<iframe>`, `<object>`,
 * `<embed>`, `<base>`, `<meta>`, `<link>`, external `<script src="...">`) and
 * scope `<style>` blocks inside `.console-html` so bot CSS never breaks app
 * chrome, while preserving inline `<script>` (`data-screeps-script`), init
 * hooks (`data-screeps-init`), and interactive handlers (`data-screeps-on*`)
 * in-place so `Console.svelte` can hydrate and execute them faithfully.
 */

const BLOCKED_TAGS = new Set([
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
  'bdi', 'bdo', 'ruby', 'rt', 'rp',
  'br', 'hr', 'wbr',
  'div', 'p', 'pre', 'code', 'kbd', 'samp', 'var', 'blockquote', 'center',
  'section', 'article', 'header', 'footer', 'nav', 'aside', 'main',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'a', 'img',
  'table', 'caption', 'colgroup', 'col', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th',
  'ul', 'ol', 'li', 'dl', 'dt', 'dd',
  'details', 'summary', 'figure', 'figcaption',
  'progress', 'meter', 'output',
  'form', 'button', 'input', 'select', 'option', 'optgroup', 'datalist',
  'label', 'fieldset', 'legend', 'textarea', 'template',
  'style',
]);

const INTERACTIVE_EVENT_MAP: Record<string, string> = {
  onclick: 'data-screeps-onclick',
  ondblclick: 'data-screeps-ondblclick',
  onsubmit: 'data-screeps-onsubmit',
  onchange: 'data-screeps-onchange',
  oninput: 'data-screeps-oninput',
  onkeydown: 'data-screeps-onkeydown',
  onkeyup: 'data-screeps-onkeyup',
  onmousedown: 'data-screeps-onmousedown',
  onmouseup: 'data-screeps-onmouseup',
  onfocus: 'data-screeps-onfocus',
  onblur: 'data-screeps-onblur',
  ontoggle: 'data-screeps-ontoggle',
};

const ALLOWED_ATTRS = new Set([
  // common & layout
  'style', 'class', 'id', 'title', 'dir', 'lang', 'role', 'tabindex', 'hidden', 'draggable',
  'aria-label', 'aria-expanded', 'aria-hidden', 'aria-pressed', 'aria-selected', 'aria-controls',
  'aria-labelledby', 'aria-describedby',
  // legacy formatting & tables (heavily used in Screeps console logs)
  'color', 'size', 'face', 'width', 'height', 'align', 'valign', 'bgcolor',
  'border', 'cellpadding', 'cellspacing', 'colspan', 'rowspan', 'nowrap', 'rules', 'frame',
  // links & media
  'href', 'target', 'rel', 'src', 'alt',
  // forms & meters
  'type', 'name', 'value', 'placeholder', 'min', 'max', 'step', 'low', 'high', 'optimum',
  'checked', 'disabled', 'readonly', 'selected', 'open', 'rows', 'cols', 'start', 'reversed',
  'for', 'maxlength', 'minlength', 'multiple', 'autocomplete', 'spellcheck', 'inputmode',
  'list', 'form', 'pattern', 'required', 'autofocus',
  // SVG presentation & geometry
  'viewbox', 'xmlns', 'preserveaspectratio', 'd', 'fill', 'fill-opacity', 'fill-rule',
  'stroke', 'stroke-width', 'stroke-opacity', 'stroke-dasharray', 'stroke-dashoffset',
  'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit',
  'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'dx', 'dy', 'points',
  'transform', 'opacity', 'font-size', 'font-family', 'font-weight', 'font-style',
  'text-anchor', 'dominant-baseline', 'alignment-baseline', 'letter-spacing',
  'offset', 'stop-color', 'stop-opacity', 'gradientunits', 'gradienttransform',
  'patternunits', 'patterntransform', 'clip-path', 'clip-rule', 'mask', 'vector-effect',
  'xlink:href',
  // console interaction bridges
  'data-screeps-cmd',
  'data-screeps-init',
  'data-screeps-script',
  ...Object.values(INTERACTIVE_EVENT_MAP),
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
    const rawProp = trimmed.slice(0, colonIdx).trim();
    // Preserve exact case for CSS custom properties (`--myVar`)
    const prop = rawProp.startsWith('--') ? rawProp : rawProp.toLowerCase();
    const val = trimmed.slice(colonIdx + 1).trim();
    if (!/^[a-zA-Z0-9_-]+$/.test(prop)) continue;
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
  return cleaned.replace(/(^|[}{\s])([^{}@]+)\{/g, (match, lead, sel) => {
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

function decodeJsPseudoUrl(raw: string): string | null {
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!/^javascript:/i.test(cleaned)) return null;
  let code = cleaned.slice('javascript:'.length).trim();
  try {
    if (/%[0-9a-f]{2}/i.test(code)) code = decodeURIComponent(code);
  } catch {
    /* keep raw */
  }
  if (!code || /^void\s*\(\s*0\s*\)\s*;?$/i.test(code)) return '';
  return code;
}

function sanitizeHref(raw: string, isSvg: boolean): { href: string | null; jsClick?: string } {
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!cleaned) return { href: null };
  if (cleaned.startsWith('#')) return { href: cleaned };
  if (!isSvg && /^https?:\/\//i.test(cleaned)) return { href: cleaned };
  if (!isSvg) {
    const js = decodeJsPseudoUrl(cleaned);
    if (js !== null) {
      return js ? { href: '#', jsClick: js } : { href: '#' };
    }
  }
  return { href: null };
}

function sanitizeSrc(raw: string): string | null {
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!cleaned) return null;
  if (/^https?:\/\//i.test(cleaned)) return cleaned;
  if (/^data:image\/(png|jpeg|jpg|gif|webp|svg\+xml);/i.test(cleaned)) return cleaned;
  return null;
}

function collectSimpleAttrs(el: Element): string {
  const out: string[] = [];
  for (let i = 0; i < el.attributes.length; i++) {
    const a = el.attributes[i];
    const name = a.name.toLowerCase();
    if (name === 'id' || name === 'class' || (name.startsWith('data-') && /^data-[a-z0-9-]+$/.test(name))) {
      out.push(`${name}="${escapeAttr(a.value)}"`);
    }
  }
  return out.length ? ' ' + out.join(' ') : '';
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

  // Inline <script> blocks (used by interactive Screeps console dashboards, executed by official jQuery `.html()`).
  // External `<script src="...">` is still blocked; non-JS data scripts (`application/json`) are preserved as data blocks.
  if (rawTag === 'script') {
    if (el.hasAttribute('src')) return '';
    const type = (el.getAttribute('type') || '').trim().toLowerCase();
    const extraAttrs = collectSimpleAttrs(el);
    const text = el.textContent || '';
    const isExecutableJs =
      !type ||
      type === 'text/javascript' ||
      type === 'application/javascript' ||
      type === 'text/ecmascript' ||
      type === 'application/ecmascript' ||
      type === 'module';
    if (isExecutableJs) {
      const code = text.trim();
      if (!code) return '';
      return `<span data-screeps-script="${escapeAttr(code)}" style="display:none"${extraAttrs}></span>`;
    }
    const safeData = text.replace(/<\/script/gi, '<\\/script');
    return `<script type="${escapeAttr(type)}"${extraAttrs}>${safeData}</script>`;
  }

  if (rawTag === 'style') {
    const css = sanitizeStyleBlock(el.textContent || '');
    const initCode = (el.getAttribute('onload') || el.getAttribute('onerror') || '').trim();
    if (!css && !initCode) return '';
    const extraAttrs = collectSimpleAttrs(el);
    const initAttr = initCode ? ` data-screeps-init="${escapeAttr(initCode)}"` : '';
    return `<style${extraAttrs}${initAttr}>${css}</style>`;
  }

  const isSvg = inSvg || rawTag === 'svg';
  const allowed = isSvg ? SVG_TAGS.has(rawTag) || ALLOWED_HTML_TAGS.has(rawTag) : ALLOWED_HTML_TAGS.has(rawTag);

  let children = '';
  if (rawTag === 'template' && 'content' in el) {
    const frag = (el as HTMLTemplateElement).content;
    for (let child = frag.firstChild; child; child = child.nextSibling) {
      children += serializeNode(child, false);
    }
  } else {
    for (let child = el.firstChild; child; child = child.nextSibling) {
      children += serializeNode(child, isSvg);
    }
  }

  if (!allowed) {
    return children;
  }

  const outTag = isSvg && SVG_TAG_CASE[rawTag] ? SVG_TAG_CASE[rawTag] : rawTag;
  const attrs: string[] = [];
  const events: Record<string, string> = {};
  let initCode: string | null = null;
  let safeStyle = '';
  let hasValidSrc = false;

  for (let i = 0; i < el.attributes.length; i++) {
    const a = el.attributes[i];
    const name = a.name.toLowerCase();
    const val = a.value;

    // Init hooks commonly used by Screeps console HTML (`<img src="x" onerror="...">`, `<svg onload="...">`)
    if (name === 'onload' || name === 'onerror') {
      const trimmed = val.trim();
      if (trimmed) initCode = initCode ? `${initCode};${trimmed}` : trimmed;
      continue;
    }

    const mappedEvent = INTERACTIVE_EVENT_MAP[name];
    if (mappedEvent) {
      const trimmed = val.trim();
      if (trimmed) events[mappedEvent] = trimmed;
      continue;
    }

    if (name.startsWith('on')) continue;

    if (name === 'action' && rawTag === 'form') {
      const js = decodeJsPseudoUrl(val);
      if (js && !events['data-screeps-onsubmit']) {
        events['data-screeps-onsubmit'] = js;
      }
      continue;
    }

    if (name.startsWith('data-') && /^data-[a-z0-9-]+$/.test(name)) {
      attrs.push(`${name}="${escapeAttr(val)}"`);
      continue;
    }

    if (!ALLOWED_ATTRS.has(name)) continue;

    if (name === 'style') {
      safeStyle = sanitizeStyleAttr(val);
      continue;
    }
    if (name === 'href' || name === 'xlink:href') {
      const res = sanitizeHref(val, isSvg);
      if (res.href) {
        attrs.push(`${name}="${escapeAttr(res.href)}"`);
        if (!isSvg && /^https?:\/\//i.test(res.href)) {
          attrs.push('target="_blank"');
          attrs.push('rel="noopener noreferrer"');
        }
      }
      if (res.jsClick && !events['data-screeps-onclick']) {
        events['data-screeps-onclick'] = res.jsClick;
      }
      continue;
    }
    if (name === 'src') {
      const safeSrc = sanitizeSrc(val);
      if (safeSrc) {
        hasValidSrc = true;
        attrs.push(`src="${escapeAttr(safeSrc)}"`);
      }
      continue;
    }
    if (name === 'target' || name === 'rel') continue; // managed with href

    const outName = isSvg && SVG_ATTR_CASE[name] ? SVG_ATTR_CASE[name] : name;
    attrs.push(`${outName}="${escapeAttr(val)}"`);
  }

  // Hide dummy `<img src="x" onerror="...">` bootstrap nodes so they don't display a broken image box
  // while keeping the exact element node in-place for `this.parentElement` / `this.previousElementSibling`.
  if (rawTag === 'img' && initCode && !hasValidSrc) {
    if (!/\bdisplay\s*:/i.test(safeStyle)) {
      safeStyle = safeStyle ? `${safeStyle};display:none` : 'display:none';
    }
  }
  if (safeStyle) {
    attrs.push(`style="${escapeAttr(safeStyle)}"`);
  }

  if (initCode) {
    attrs.push(`data-screeps-init="${escapeAttr(initCode)}"`);
  }
  for (const [attrName, code] of Object.entries(events)) {
    attrs.push(`${attrName}="${escapeAttr(code)}"`);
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
  // Wrap in a container element so leading `<style>` / `<script>` tags stay in body instead of moving to `<head>`
  const doc = cachedParser.parseFromString(`<div>${raw}</div>`, 'text/html');
  const root = doc.body.firstElementChild || doc.body;
  let out = '';
  for (let child = root.firstChild; child; child = child.nextSibling) {
    out += serializeNode(child, false);
  }
  return out;
}
