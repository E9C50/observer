<script lang="ts">
  import { session } from '../lib/state/session.svelte';
  import { ui } from '../lib/state/ui.svelte';
  import { openExternalUrl, proxify } from '../lib/api/http';
  import { isRoomName } from '../lib/game/rooms';
  import { t } from '../lib/i18n/index.svelte';

  const DROP_WITH_CONTENT = new Set([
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
    'form',
    'input',
    'textarea',
    'select',
    'button',
  ]);

  const VOID_TAGS = new Set(['br', 'hr', 'img', 'col', 'wbr']);

  const ALLOWED_TAGS = new Set([
    'span', 'font', 'b', 'i', 'u', 's', 'strike', 'del', 'ins', 'mark',
    'strong', 'em', 'small', 'big', 'sub', 'sup', 'abbr', 'cite', 'q', 'time',
    'br', 'hr', 'wbr',
    'div', 'p', 'pre', 'code', 'kbd', 'samp', 'blockquote', 'center',
    'section', 'article', 'header', 'footer',
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
    'a', 'img',
    'table', 'caption', 'colgroup', 'col', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th',
    'ul', 'ol', 'li', 'dl', 'dt', 'dd',
    'details', 'summary', 'figure', 'figcaption',
    'style',
  ]);

  const ALLOWED_ATTRS = new Set([
    'class',
    'style',
    'title',
    'color',
    'size',
    'face',
    'align',
    'valign',
    'width',
    'height',
    'colspan',
    'rowspan',
    'cellpadding',
    'cellspacing',
    'border',
    'alt',
    'open',
    'start',
    'type',
  ]);

  function escapeAttr(v: string): string {
    return v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function escapeText(v: string): string {
    return v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function sanitizeCss(raw: string): string {
    return raw
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/@import[^;]*;?/gi, '')
      .replace(/expression\s*\([^)]*\)/gi, '')
      .replace(/behavior\s*:[^;"]*;?/gi, '')
      .replace(/url\s*\(\s*['"]?\s*(?:javascript|vbscript|data\s*:\s*text\/html)[^)]*\)/gi, '');
  }

  function scopeStyleBlock(css: string): string {
    const clean = sanitizeCss(css).replace(/<\/style/gi, '');
    return clean.replace(/(^|[}\s])([^{}@][^{}]*)\{/g, (_m, lead, sel) => {
      const scoped = sel
        .split(',')
        .map((s: string) => {
          const t = s.trim();
          if (!t) return '';
          if (t.startsWith('.dlg-world-welcome')) return t;
          return `.dlg-world-welcome .welcome-html ${t}`;
        })
        .filter(Boolean)
        .join(', ');
      return `${lead}${scoped} {`;
    });
  }

  function sanitizeHref(raw: string): string | null {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (/^(?:javascript|vbscript|data):/i.test(trimmed)) return null;
    if (/^(?:https?:|mailto:|#)/i.test(trimmed)) return trimmed;
    if (trimmed.startsWith('/')) return trimmed;
    if (/^[a-z0-9._~/?#&=%+-]+$/i.test(trimmed)) return trimmed;
    return null;
  }

  function sanitizeImgSrc(raw: string, serverBaseUrl: string): string | null {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (/^data:image\/(?:png|jpe?g|gif|webp);base64,[a-z0-9+/=\s]+$/i.test(trimmed)) {
      return trimmed;
    }
    if (/^(?:javascript|vbscript|data):/i.test(trimmed)) return null;
    try {
      const resolved = new URL(trimmed, serverBaseUrl || 'https://screeps.com/').href;
      if (/^https?:\/\//i.test(resolved)) return proxify(resolved);
    } catch {
      /* ignore invalid URL */
    }
    return null;
  }

  function sanitizeWelcomeHtml(raw: string, serverBaseUrl: string): string {
    const parser = new DOMParser();
    const doc = parser.parseFromString(`<div>${raw}</div>`, 'text/html');
    const root = doc.body.firstElementChild;
    if (!root) return escapeText(raw);

    const walk = (node: Node): string => {
      if (node.nodeType === Node.TEXT_NODE) {
        return escapeText(node.textContent || '');
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return '';
      const el = node as Element;
      const tag = el.tagName.toLowerCase();
      if (DROP_WITH_CONTENT.has(tag)) return '';
      if (!ALLOWED_TAGS.has(tag)) {
        let inner = '';
        for (const child of el.childNodes) inner += walk(child);
        return inner;
      }
      if (tag === 'style') {
        const scoped = scopeStyleBlock(el.textContent || '');
        return scoped.trim() ? `<style>${scoped}</style>` : '';
      }

      let attrs = '';
      for (const attr of el.attributes) {
        const name = attr.name.toLowerCase();
        if (name.startsWith('on')) continue;
        if (tag === 'a' && name === 'href') {
          const href = sanitizeHref(attr.value);
          if (href) attrs += ` href="${escapeAttr(href)}" target="_blank" rel="noopener noreferrer"`;
          continue;
        }
        if (tag === 'img' && name === 'src') {
          const src = sanitizeImgSrc(attr.value, serverBaseUrl);
          if (src) attrs += ` src="${escapeAttr(src)}"`;
          continue;
        }
        if (name === 'style') {
          const st = sanitizeCss(attr.value).trim();
          if (st) attrs += ` style="${escapeAttr(st)}"`;
          continue;
        }
        if (ALLOWED_ATTRS.has(name)) {
          attrs += ` ${name}="${escapeAttr(attr.value)}"`;
        }
      }

      if (VOID_TAGS.has(tag)) {
        return `<${tag}${attrs}>`;
      }
      let inner = '';
      for (const child of el.childNodes) inner += walk(child);
      return `<${tag}${attrs}>${inner}</${tag}>`;
    };

    let out = '';
    for (const child of root.childNodes) out += walk(child);
    return out;
  }

  let rawWelcome = $derived(session.welcomeText);
  let hasHtmlTags = $derived(/<[a-z][\s\S]*>/i.test(rawWelcome));
  let safeHtml = $derived(
    rawWelcome ? sanitizeWelcomeHtml(rawWelcome, session.server?.url || '') : '',
  );

  function close() {
    ui.welcomeOpen = false;
  }

  function onBodyClick(e: MouseEvent) {
    const target = e.target as HTMLElement | null;
    const anchor = target?.closest('a[href]') as HTMLAnchorElement | null;
    if (!anchor) return;
    const href = anchor.getAttribute('href')?.trim() || '';
    if (!href) return;
    e.preventDefault();

    // Room link inside welcome announcement (e.g. #!/room/shard0/W1N1 or #!/room/W1N1)
    const roomMatch = /^#!?\/room\/(?:([^/]+)\/)?([WE]\d+[NS]\d+)$/i.exec(href);
    if (roomMatch) {
      const sh = roomMatch[1];
      const rm = roomMatch[2].toUpperCase();
      if (sh && session.shards.some((s) => s.name === sh) && session.shard !== sh) {
        session.setShard(sh);
      }
      if (isRoomName(rm)) {
        ui.page = 'world';
        ui.world?.goToRoom(rm, { roomPx: 650 });
        close();
      }
      return;
    }

    if (/^https?:\/\//i.test(href)) {
      openExternalUrl(href);
      return;
    }
    if (href.startsWith('mailto:')) {
      window.open(href, '_blank', 'noopener,noreferrer');
      return;
    }
    if (!href.startsWith('#') && session.server?.url) {
      try {
        const resolved = new URL(href, session.server.url).href;
        if (/^https?:\/\//i.test(resolved)) openExternalUrl(resolved);
      } catch {
        /* ignore */
      }
    }
  }
</script>

{#if ui.welcomeOpen && rawWelcome}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="welcome-backdrop"
    role="dialog"
    aria-modal="true"
    aria-label={t('welcome.title')}
    tabindex="-1"
    onclick={(e) => {
      if (e.target === e.currentTarget) close();
    }}
    onkeydown={(e) => {
      if (e.key === 'Escape') close();
    }}
  >
    <div class="modal-dialog">
      <div class="modal-content">
        <section class="dlg-world-welcome">
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <div class="modal-body" onclick={onBodyClick}>
            <button type="button" class="close-x" onclick={close} aria-label={t('common.close')} title={t('common.close')}>×</button>
            <div class="welcome-html" class:plain={!hasHtmlTags}>
              {@html safeHtml}
            </div>
          </div>
          <div class="modal-footer">
            <button type="button" class="ok-btn" onclick={close}>{t('common.ok')}</button>
          </div>
        </section>
      </div>
    </div>
  </div>
{/if}

<style>
  .welcome-backdrop {
    position: fixed;
    inset: 0;
    z-index: 220;
    background: rgba(0, 0, 0, 0.58);
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding: 56px 16px 24px;
    overflow-y: auto;
    animation: fade-in 0.14s ease-out;
  }
  @keyframes fade-in {
    from { opacity: 0; }
    to { opacity: 1; }
  }
  .modal-dialog {
    width: 600px;
    max-width: 100%;
    margin: 0 auto;
    animation: pop-in 0.16s ease-out;
  }
  @keyframes pop-in {
    from {
      opacity: 0;
      transform: translateY(-10px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }
  .modal-content {
    color: #dedede;
    background-color: #494949;
    border: 1px solid rgba(0, 0, 0, 0.25);
    border-radius: 6px;
    box-shadow: 0 5px 18px rgba(0, 0, 0, 0.55);
    overflow: hidden;
    font-family: Roboto, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
  }
  .modal-body {
    position: relative;
    padding: 18px 26px 12px 18px;
    max-height: calc(100vh - 190px);
    overflow-y: auto;
    font-size: 14px;
    line-height: 1.48;
    word-break: break-word;
  }
  .close-x {
    position: absolute;
    top: 8px;
    right: 10px;
    width: 24px;
    height: 24px;
    border: none;
    background: transparent;
    color: #bbb;
    font-size: 20px;
    line-height: 1;
    cursor: pointer;
    border-radius: 3px;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0;
  }
  .close-x:hover {
    color: #fff;
    background: rgba(255, 255, 255, 0.1);
  }
  .welcome-html.plain {
    white-space: pre-line;
  }
  .welcome-html :global(p) {
    margin: 0 0 0.5em 0;
  }
  .welcome-html :global(p:last-child) {
    margin-bottom: 0;
  }
  .welcome-html :global(h1),
  .welcome-html :global(h2),
  .welcome-html :global(h3),
  .welcome-html :global(h4),
  .welcome-html :global(h5) {
    color: #fff;
    font-weight: 500;
    margin: 0 0 0.55em 0;
    line-height: 1.3;
  }
  .welcome-html :global(h1) { font-size: 22px; }
  .welcome-html :global(h2) { font-size: 19px; }
  .welcome-html :global(h3) { font-size: 17px; }
  .welcome-html :global(h4) { font-size: 15px; }
  .welcome-html :global(b),
  .welcome-html :global(strong) {
    color: #fff;
    font-weight: 500;
  }
  .welcome-html :global(a) {
    color: #5db4ff;
    text-decoration: none;
    cursor: pointer;
  }
  .welcome-html :global(a:hover) {
    text-decoration: underline;
  }
  .welcome-html :global(img) {
    border: 4px solid #666;
    margin-left: 20px;
    max-width: calc(100% - 20px);
    height: auto;
  }
  .welcome-html :global(pre) {
    background-color: #333;
    color: #a3a3a3;
    border: 0;
    border-radius: 3px;
    padding: 8px 10px;
    margin: 10px 0;
    overflow-x: auto;
    font-size: 12px;
  }
  .welcome-html :global(code) {
    background-color: #5a5a5a;
    color: inherit;
    padding: 1px 4px;
    border-radius: 2px;
    font-family: var(--font-mono, monospace);
    font-size: 0.92em;
  }
  .welcome-html :global(pre code) {
    background: transparent;
    padding: 0;
  }
  .welcome-html :global(ul),
  .welcome-html :global(ol) {
    margin: 0.35em 0 0.65em;
    padding-left: 22px;
  }
  .welcome-html :global(li) {
    margin-bottom: 0.25em;
  }
  .welcome-html :global(blockquote) {
    margin: 8px 0;
    padding: 6px 12px;
    border-left: 3px solid #7986cb;
    background: rgba(0, 0, 0, 0.16);
  }
  .welcome-html :global(hr) {
    border: none;
    border-top: 1px solid rgba(255, 255, 255, 0.14);
    margin: 12px 0;
  }
  .welcome-html :global(table) {
    border-collapse: collapse;
    margin: 8px 0;
    max-width: 100%;
  }
  .welcome-html :global(th),
  .welcome-html :global(td) {
    border: 1px solid rgba(255, 255, 255, 0.15);
    padding: 4px 8px;
  }
  .modal-footer {
    padding: 12px 15px 15px;
    text-align: right;
    border-top: none;
  }
  .ok-btn {
    min-width: 100px;
    padding: 7px 16px;
    border: none;
    border-radius: 3px;
    background: #3f51b5;
    color: #fff;
    font-size: 13px;
    font-weight: 500;
    letter-spacing: 0.4px;
    text-transform: uppercase;
    cursor: pointer;
    box-shadow: 0 2px 5px rgba(0, 0, 0, 0.26);
    transition: background 0.15s;
  }
  .ok-btn:hover {
    background: #4e62cf;
  }
  .ok-btn:active {
    background: #35459e;
  }
  :global(html.is-mobile) .welcome-backdrop {
    padding: calc(var(--sat) + 16px) 10px calc(var(--sab) + 16px);
  }
  :global(html.is-mobile) .modal-body {
    max-height: calc(100dvh - var(--sat) - var(--sab) - 120px);
    padding: 14px 16px 10px;
  }
  :global(html.is-mobile) .welcome-html :global(img) {
    margin-left: 0;
    max-width: 100%;
  }
</style>
