import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const rootDir = '/Users/gagik/.gemini/antigravity/scratch/sirovartsakhits';
const rawDir = path.join(rootDir, 'raw-export');
const siteDir = path.join(rootDir, 'site');

const dump = JSON.parse(fs.readFileSync(path.join(rawDir, 'full_weebly_dump.json'), 'utf8'));

// Decode HTML entities into clean UTF-8 characters (whilst keeping HTML tags intact when used on markup)
function decodeNumericEntities(str) {
  if (!str) return '';
  return str
    .replace(/&#8203;/g, '')
    .replace(/\u200B/g, '')
    .replace(/&#(\d+);/g, (_, code) => {
      const n = Number(code);
      if (n === 38 || n === 60 || n === 62 || n === 34 || n === 39) return _;
      return String.fromCodePoint(n);
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const n = parseInt(hex, 16);
      if (n === 38 || n === 60 || n === 62 || n === 34 || n === 39) return _;
      return String.fromCodePoint(n);
    });
}

function decodePlainText(str) {
  return decodeNumericEntities(str)
    .replace(/&rsquo;/g, '’')
    .replace(/&lsquo;/g, '‘')
    .replace(/&ldquo;/g, '“')
    .replace(/&rdquo;/g, '”')
    .replace(/&egrave;/g, 'è')
    .replace(/&eacute;/g, 'é')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .trim();
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Armenian -> Latin transliteration for clean human-readable URL slugs
const hyMap = {
  'ա':'a','բ':'b','գ':'g','դ':'d','ե':'e','զ':'z','է':'e','ը':'y','թ':'t','ժ':'zh','ի':'i','լ':'l','խ':'kh',
  'ծ':'ts','կ':'k','հ':'h','ձ':'dz','ղ':'gh','ճ':'ch','մ':'m','յ':'y','ն':'n','շ':'sh','ո':'o','չ':'ch',
  'պ':'p','ջ':'j','ռ':'r','ս':'s','վ':'v','տ':'t','ր':'r','ց':'ts','ւ':'u','փ':'p','ք':'k','օ':'o','ֆ':'f',
  'և':'ev'
};

const manualSlugs = {
  '203178938711975800': 'index',
  '625311510807554477': 'categories',
  '733448820128567938': 'handmade',
  '561750411226925951': 'food',
  '873592298513737426': 'services',
  '973993239844929790': 'accessories',
  '780160980446689760': 'stationery',
  '915621547200095109': 'submit-business',
  '850937830111386567': 'about'
};

function makeCleanSlug(title, fallbackId) {
  const lower = decodePlainText(title).toLowerCase();
  let out = '';
  for (const ch of lower) {
    if (hyMap[ch]) out += hyMap[ch];
    else if (/[a-z0-9]/.test(ch)) out += ch;
    else if (ch === 'è' || ch === 'é') out += 'e';
    else if (ch === ' ' || ch === '_' || ch === '-' || ch === '.') out += '-';
  }
  out = out.replace(/-+/g, '-').replace(/^-|-$/g, '');
  return out || `page-${fallbackId}`;
}

// Assign clean unique slugs to all 57 pages
const usedSlugs = new Set();
const pageById = {};
for (const p of dump.pages) {
  p.cleanTitle = decodePlainText(p.meta.title);
  let base = manualSlugs[p.id] || makeCleanSlug(p.cleanTitle, p.id);
  let candidate = base;
  let n = 2;
  while (usedSlugs.has(candidate)) {
    candidate = `${base}-${n++}`;
  }
  usedSlugs.add(candidate);
  p.cleanSlug = candidate;
  p.href = candidate === 'index' ? 'index.html' : `${candidate}.html`;
  pageById[p.id] = p;
}

function getProp(cf, refOrCfpid) {
  if (!cf || !Array.isArray(cf.properties)) return undefined;
  const hit = cf.properties.find(p => p.reference_property === refOrCfpid || String(p.cfpid) === String(refOrCfpid));
  return hit ? hit.property_result : undefined;
}

function rewriteLinksAndAssets(html) {
  if (!html) return '';
  let out = decodeNumericEntities(html);
  // Remove contentEditable & editor-only wrappers
  out = out.replace(/\s*contentEditable="true"/gi, '');
  out = out.replace(/\s*editable-text/gi, '');
  out = out.replace(/<weebly[^>]*>[\s\S]*?<\/weebly>/gi, '');

  // Rewrite http://weebly-link/<id>[weeblylink_new_window]
  out = out.replace(/https?:\/\/weebly-link\/(\d+)(?:weeblylink_new_window)?/g, (_, targetId) => {
    const target = pageById[targetId];
    return target ? target.href : '#';
  });

  // Normalize /uploads/...?query -> uploads/... (relative so it works under any subpath or root!)
  out = out.replace(/(?:https?:)?\/\/[^/"']+\/uploads\/([^\s"'?<>]+)(?:\?[0-9]+)?/g, 'uploads/$1');
  out = out.replace(/\/uploads\/([^\s"'?<>]+)(?:\?[0-9]+)?/g, 'uploads/$1');

  // Remove empty Weebly placeholder image blocks (na.png) and no-op javascript:; hrefs
  out = out.replace(/<div class="wsite-image[^"]*"[^>]*>\s*<a>\s*<img[^>]*weebly\.com\/weebly\/images\/na\.png[^>]*>\s*<\/a>[\s\S]*?<\/div>/gi, '');
  out = out.replace(/<img[^>]*weebly\.com\/weebly\/images\/na\.png[^>]*>/gi, '');
  out = out.replace(/href="javascript:;"/gi, 'role="button" aria-disabled="true"');

  // Fix invalid width:430 without px in inline style
  out = out.replace(/width:(\d+);/g, 'width:$1px;');
  return out;
}

function renderElement(el) {
  if (!el) return '';
  const eid = String(el.eid);
  const cfs = el.content_fields || [];
  const cf0 = cfs[0] || {};

  // 1. Multicolumn layout (51424376)
  if (eid === '51424376' && Array.isArray(el.columns)) {
    let widths = null;
    const rawData = getProp(cf0, '<!DATA!>');
    if (rawData) {
      try { widths = JSON.parse(rawData).widths; } catch {}
    }
    const spacing = getProp(cf0, '<!SPACING!>') || '20px';
    const colsHtml = el.columns.map((colEls, idx) => {
      const pct = widths && widths[idx] ? `${(widths[idx] * 100).toFixed(2)}%` : `${(100 / el.columns.length).toFixed(2)}%`;
      const inner = (colEls || [])
        .slice()
        .sort((a, b) => Number(a.page_element_order || 0) - Number(b.page_element_order || 0))
        .map(renderElement)
        .join('\n');
      return `<div class="sa-col" style="--col-w:${pct}">${inner}</div>`;
    }).join('\n');
    return `<div class="sa-Columns" style="--col-gap:${escapeHtml(spacing)}">${colsHtml}</div>`;
  }

  // 2. Photo Gallery (18362204)
  if (eid === '18362204') {
    const cols = Number(getProp(cf0, '<!COLUMNS!>') || 3);
    const spacing = getProp(cf0, '<!SPACING!>') || '8px';
    const cropping = String(getProp(cf0, '<!CROPPING!>') || '0');
    let images = [];
    const rawSet = getProp(cf0, '<!IMAGESET!>');
    if (rawSet && rawSet.trim()) {
      try {
        images = JSON.parse(rawSet);
      } catch {
        try {
          const parsed = vm.runInNewContext(`(${rawSet})`, Object.create(null), { timeout: 100 });
          if (Array.isArray(parsed)) images = parsed;
        } catch {}
      }
    }
    if (!images.length) return '';
    const aspectClass = cropping === '2' ? 'sa-gallery-square' : cropping === '1' ? 'sa-gallery-rect' : 'sa-gallery-natural';
    const items = images.map((img, i) => {
      const relUrl = String(img.url || '').replace(/^\/?uploads\//, '').replace(/^\//, '').split('?')[0];
      const src = `uploads/${relUrl}`;
      const caption = img.caption ? decodePlainText(img.caption) : '';
      let resolvedLink = null;
      let isExternal = false;
      if (img.link && typeof img.link === 'string' && img.link.trim()) {
        const rawLink = img.link.trim().replace(/weeblylink_new_window$/i, '');
        const weeblyMatch = rawLink.match(/^https?:\/\/weebly-link\/(\d+)$/i);
        if (weeblyMatch) {
          const target = pageById[weeblyMatch[1]];
          if (target) resolvedLink = target.href;
        } else if (/^https?:\/\//i.test(rawLink)) {
          resolvedLink = rawLink;
          isExternal = true;
        }
      }

      if (resolvedLink) {
        return `<figure class="sa-gallery-item sa-gallery-card">
        <a href="${escapeHtml(resolvedLink)}" class="sa-gallery-card-link"${isExternal ? ' target="_blank" rel="noopener noreferrer"' : ''}>
          <img src="${escapeHtml(src)}" alt="${escapeHtml(caption || 'Business ' + (i + 1))}" loading="lazy" />
          ${caption ? `<figcaption>${escapeHtml(caption)}</figcaption>` : ''}
        </a>
      </figure>`;
      }

      return `<figure class="sa-gallery-item">
        <a href="${escapeHtml(src)}" class="sa-lightbox-trigger" data-caption="${escapeHtml(caption)}">
          <img src="${escapeHtml(src)}" alt="${escapeHtml(caption || 'Gallery photo ' + (i + 1))}" loading="lazy" />
        </a>
        ${caption ? `<figcaption>${escapeHtml(caption)}</figcaption>` : ''}
      </figure>`;
    }).join('\n');
    return `<div class="sa-gallery ${aspectClass}" style="--gallery-cols:${cols};--gallery-gap:${escapeHtml(spacing)}">${items}</div>`;
  }

  // 3. Map (42844424) — replace Weebly's proprietary generateMap.php with working Google Maps iframe
  if (eid === '42844424') {
    const lat = getProp(cf0, '<!LAT!>') || '40.1559544';
    const lng = getProp(cf0, '<!LONG!>') || '44.5095289';
    const addr = decodePlainText(getProp(cf0, '<!ADDRESS!>') || '');
    const zoom = getProp(cf0, '24806707') || '15';
    const height = getProp(cf0, '95385031') || '280px';
    const q = encodeURIComponent(`${lat},${lng}`);
    return `<div class="sa-map-wrap">
      <iframe
        title="${escapeHtml(addr || 'Map location')}"
        loading="lazy"
        referrerpolicy="no-referrer-when-downgrade"
        style="width:100%;height:${escapeHtml(height)};border:0;border-radius:10px;"
        src="https://maps.google.com/maps?q=${q}&z=${encodeURIComponent(zoom)}&output=embed">
      </iframe>
      ${addr ? `<div class="sa-map-caption">${escapeHtml(addr)}</div>` : ''}
    </div>`;
  }

  // 4. Social Icons (35527740) — wire real URLs from <!DATA!>
  if (eid === '35527740') {
    const align = getProp(cf0, '21619302') || 'left';
    const rawData = getProp(cf0, '<!DATA!>');
    let badges = {};
    let order = [];
    if (rawData) {
      try {
        const parsed = JSON.parse(rawData);
        badges = parsed.badges || {};
        order = parsed.badge_order || Object.keys(badges);
      } catch {}
    }
    const icons = {
      instagram: `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="2" width="20" height="20" rx="5"/><circle cx="12" cy="12" r="4.5"/><circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none"/></svg>`,
      facebook: `<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M13.5 21v-8.2h2.8l.4-3.2h-3.2V7.5c0-.9.3-1.6 1.6-1.6h1.7V3.1c-.3 0-1.3-.1-2.5-.1-2.5 0-4.2 1.5-4.2 4.3v2.3H7.3v3.2h2.8V21h3.4z"/></svg>`,
      mail: `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg>`,
      linkedin: `<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M6.9 8.5H3.6V20h3.3V8.5zM5.3 3.5a1.9 1.9 0 1 0 0 3.8 1.9 1.9 0 0 0 0-3.8zM20.4 13.4c0-3.2-1.7-4.7-4-4.7-1.8 0-2.7 1-3.1 1.7V8.5H10V20h3.3v-6c0-1.6.3-3.1 2.2-3.1 1.9 0 1.9 1.8 1.9 3.2V20h3v-6.6z"/></svg>`
    };
    const links = [];
    for (const key of order) {
      const b = badges[key];
      if (!b || !b.active || !b.url || b.url === true) continue;
      let url = String(b.url).trim();
      if (key === 'mail' && !url.startsWith('mailto:')) url = `mailto:${url}`;
      else if (!/^https?:\/\/|^mailto:/i.test(url)) url = `https://${url}`;
      links.push(`<a class="sa-social-btn" href="${escapeHtml(url)}" ${url.startsWith('mailto:') ? '' : 'target="_blank" rel="noopener noreferrer"'} aria-label="${escapeHtml(key)}">${icons[key] || escapeHtml(key)}</a>`);
    }
    if (!links.length) return '';
    return `<div class="sa-socials" style="justify-content:${align === 'center' ? 'center' : align === 'right' ? 'flex-end' : 'flex-start'}">${links.join('')}</div>`;
  }

  // 5. Advanced Contact / Business Submission Form (7423607)
  if (eid === '7423607') {
    const recipient = getProp(cf0, '970734017912988') || 'nazelib@hiddenroadinitiative.org';
    const submitLabel = decodePlainText(getProp(cf0, '843640094264461') || 'Submit');
    const confirmMsg = decodePlainText(getProp(cf0, '693737017417606279') || 'Thank you. Your information has been submitted.');

    const fieldsHtml = (el.children || [])
      .slice()
      .sort((a, b) => Number(a.page_element_order || 0) - Number(b.page_element_order || 0))
      .map(child => {
        const cEid = String(child.eid);
        const cCf = (child.content_fields || [])[0] || {};
        if (cEid === '27280689') return `<div style="height:10px"></div>`;
        if (cEid === '45156614') {
          const label = decodePlainText(getProp(cCf, '28794170') || 'Անուն Ազգանուն');
          return `<div class="sa-form-group">
            <label class="sa-form-label">${escapeHtml(label)} <span class="sa-req">*</span></label>
            <div class="sa-form-row-2">
              <input type="text" name="first_name" placeholder="Անուն / First" required class="sa-input" />
              <input type="text" name="last_name" placeholder="Ազգանուն / Last" required class="sa-input" />
            </div>
          </div>`;
        }
        if (cEid === '74487785') {
          const label = decodePlainText(getProp(cCf, '70470611') || 'Հեռախոսահամար');
          return `<div class="sa-form-group">
            <label class="sa-form-label">${escapeHtml(label)} <span class="sa-req">*</span></label>
            <input type="tel" name="phone" required class="sa-input" />
          </div>`;
        }
        if (cEid === '82645192') {
          const label = decodePlainText(getProp(cCf, '681860015167930') || 'Email');
          return `<div class="sa-form-group">
            <label class="sa-form-label">${escapeHtml(label)} <span class="sa-req">*</span></label>
            <input type="email" name="email" required class="sa-input" />
          </div>`;
        }
        if (cEid === '87366396') {
          const label = decodePlainText(getProp(cCf, '931904857560376') || 'Field');
          const fieldName = label.toLowerCase().includes('հղում') ? 'social_url' : 'business_name';
          return `<div class="sa-form-group">
            <label class="sa-form-label">${escapeHtml(label)} <span class="sa-req">*</span></label>
            <input type="text" name="${fieldName}" required class="sa-input" />
          </div>`;
        }
        return '';
      }).join('\n');

    return `<form class="sa-form" name="business-submission" method="POST" data-netlify="true" action="https://formsubmit.co/${escapeHtml(recipient)}" data-recipient="${escapeHtml(recipient)}" data-confirm="${escapeHtml(confirmMsg)}">
      <input type="hidden" name="form-name" value="business-submission" />
      <input type="hidden" name="_subject" value="New Business Submission — Sirov Artsakhits" />
      ${fieldsHtml}
      <button type="submit" class="sa-btn sa-btn-primary">${escapeHtml(submitLabel)}</button>
      <p class="sa-form-status" hidden></p>
    </form>`;
  }

  // 6. Image + Text composite element (94464494) or standard elements (Title, Text, Image, Button, Spacer, Divider)
  return cfs.map(cf => rewriteLinksAndAssets(cf.content || '')).join('\n');
}

function renderSection(secMeta, elements) {
  let props = {};
  if (secMeta && secMeta.properties) {
    try { props = JSON.parse(secMeta.properties); } catch {}
  }
  const styles = [];
  const bg = props.background || {};
  let hasDarkBg = false;
  if (bg.type === 'image_editor' && bg.image_editor?.image?.url) {
    const cleanUrl = bg.image_editor.image.url.replace(/^\/?uploads\//, 'uploads/').split('?')[0];
    styles.push(`background-image:url('${cleanUrl}')`);
    styles.push(`background-size:cover`);
    styles.push(`background-position:${bg.image_editor.backgroundPosition || 'center center'}`);
    hasDarkBg = true;
  } else if (bg.type === 'color' && bg.color?.['background-color']) {
    styles.push(`background-color:${bg.color['background-color']}`);
  }
  if (props.base_style?.height && props.base_style.height !== 'auto') {
    styles.push(`min-height:${props.base_style.height}`);
    styles.push(`display:flex;align-items:center`);
  }

  const sorted = (elements || [])
    .slice()
    .sort((a, b) => Number(a.page_element_order || 0) - Number(b.page_element_order || 0));

  const innerHtml = sorted.map(renderElement).join('\n');
  if (!innerHtml.trim() && !hasDarkBg) return '';

  return `<section class="sa-section${hasDarkBg ? ' sa-section-bg' : ''}"${styles.length ? ` style="${styles.join(';')}"` : ''}>
    <div class="sa-container">
      ${innerHtml}
    </div>
  </section>`;
}

// Build Navigation Tree from top-level non-hidden pages
function buildNavTree(nodes) {
  const items = [];
  for (const n of (nodes || [])) {
    if (Number(n.hidden) === 1) continue;
    const p = pageById[n.id];
    if (!p) continue;
    const children = buildNavTree(n.children || []);
    items.push({ id: p.id, title: p.cleanTitle, href: p.href, children });
  }
  return items;
}

const navTree = buildNavTree(dump.hierarchy);

function renderNav(activeId) {
  return `<ul class="sa-nav-list">
    ${navTree.map(item => {
      const isActive = item.id === activeId || item.children.some(c => c.id === activeId);
      if (item.children.length > 0) {
        return `<li class="sa-nav-item sa-has-dropdown${isActive ? ' is-active' : ''}">
          <a href="${item.href}" class="sa-nav-link">${escapeHtml(item.title)} <span class="sa-caret">▾</span></a>
          <ul class="sa-dropdown">
            ${item.children.map(ch => `<li><a href="${ch.href}" class="sa-dropdown-link${ch.id === activeId ? ' is-active' : ''}">${escapeHtml(ch.title)}</a></li>`).join('')}
          </ul>
        </li>`;
      }
      return `<li class="sa-nav-item${isActive ? ' is-active' : ''}">
        <a href="${item.href}" class="sa-nav-link">${escapeHtml(item.title)}</a>
      </li>`;
    }).join('\n')}
  </ul>`;
}

// Prepare output directory
fs.rmSync(siteDir, { recursive: true, force: true });
fs.mkdirSync(siteDir, { recursive: true });

// Copy all downloaded uploads into site/uploads
fs.cpSync(path.join(rawDir, 'assets', 'uploads'), path.join(siteDir, 'uploads'), { recursive: true });

// Write clean modern stylesheet
const css = `/* Sirov Artsakhits — Clean Static Site Stylesheet */
:root {
  --sa-crimson: #8d2424;
  --sa-crimson-dark: #6e1a1a;
  --sa-gold: #c8ae79;
  --sa-ink: #1e2022;
  --sa-muted: #5c6468;
  --sa-bg: #ffffff;
  --sa-warm-bg: #faf7f2;
  --sa-border: #eae4dc;
  --sa-max-w: 1120px;
}

*, *::before, *::after {
  box-sizing: border-box;
}

html {
  scroll-behavior: smooth;
  -webkit-text-size-adjust: 100%;
}

body {
  margin: 0;
  font-family: 'Noto Sans Armenian', 'Open Sans', -apple-system, BlinkMacSystemFont, sans-serif;
  font-size: 17px;
  line-height: 1.75;
  color: var(--sa-ink);
  background: var(--sa-bg);
}

img {
  max-width: 100%;
  height: auto;
}

a {
  color: var(--sa-crimson);
  text-decoration: none;
  transition: color 0.18s ease, opacity 0.18s ease;
}

a:hover {
  color: var(--sa-crimson-dark);
}

/* Header & Navigation */
.sa-header {
  position: sticky;
  top: 0;
  z-index: 100;
  background: rgba(255, 255, 255, 0.97);
  backdrop-filter: blur(8px);
  border-bottom: 1px solid var(--sa-border);
}

.sa-header-inner {
  max-width: var(--sa-max-w);
  margin: 0 auto;
  padding: 16px 24px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
}

.sa-brand {
  font-family: 'Patua One', 'Noto Serif Armenian', Georgia, serif;
  font-size: 25px;
  letter-spacing: 2px;
  text-transform: uppercase;
  color: #080a0c;
  white-space: nowrap;
}

.sa-brand:hover {
  color: var(--sa-crimson);
}

.sa-menu-toggle {
  display: none;
  background: none;
  border: 1px solid var(--sa-border);
  border-radius: 6px;
  padding: 8px 12px;
  font-size: 20px;
  cursor: pointer;
  color: var(--sa-ink);
}

.sa-nav-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  align-items: center;
  gap: 28px;
}

.sa-nav-item {
  position: relative;
}

.sa-nav-link {
  font-family: 'Montserrat', 'Noto Sans Armenian', sans-serif;
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 1px;
  color: #2b2b2b;
  padding: 8px 2px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border-bottom: 2px solid transparent;
}

.sa-nav-item.is-active > .sa-nav-link,
.sa-nav-link:hover {
  color: var(--sa-crimson);
  border-bottom-color: var(--sa-crimson);
}

.sa-dropdown {
  display: none;
  position: absolute;
  top: 100%;
  left: 0;
  min-width: 220px;
  background: #ffffff;
  border: 1px solid var(--sa-border);
  border-radius: 8px;
  box-shadow: 0 12px 28px rgba(0, 0, 0, 0.09);
  list-style: none;
  margin: 0;
  padding: 8px 0;
  z-index: 120;
}

.sa-has-dropdown:hover .sa-dropdown,
.sa-has-dropdown:focus-within .sa-dropdown {
  display: block;
}

.sa-dropdown-link {
  display: block;
  padding: 9px 18px;
  font-size: 14px;
  font-weight: 500;
  color: var(--sa-ink);
}

.sa-dropdown-link:hover,
.sa-dropdown-link.is-active {
  background: var(--sa-warm-bg);
  color: var(--sa-crimson);
}

/* Hero / Header Banner */
.sa-hero {
  padding: 24px 0 8px;
  background: #ffffff;
}

/* Sections & Container */
.sa-section {
  padding: 44px 0;
}

.sa-section-bg {
  position: relative;
}

.sa-container {
  max-width: var(--sa-max-w);
  margin: 0 auto;
  padding: 0 24px;
  width: 100%;
}

/* Typography & Weebly Migrated Content Classes */
.wsite-content-title,
h1, h2, h3 {
  font-family: 'Noto Serif Armenian', 'Patua One', Georgia, serif;
  line-height: 1.35;
  margin: 0.4em 0 0.55em;
  color: #141618;
  word-break: break-word;
}

h2.wsite-content-title {
  font-size: 30px;
  text-transform: uppercase;
  letter-spacing: 1px;
}

.paragraph {
  margin: 0.5em 0 1em;
  color: #33383b;
}

font[size="6"] { font-size: 2rem; line-height: 1.3; }
font[size="5"] { font-size: 1.45rem; line-height: 1.35; }
font[size="4"] { font-size: 1.2rem; }
font[size="3"] { font-size: 1rem; }
font[size="2"] { font-size: 0.875rem; }

/* Multicolumn Responsive Grid */
.sa-Columns {
  display: flex;
  flex-wrap: nowrap;
  gap: var(--col-gap, 20px);
  align-items: flex-start;
  margin: 12px 0;
}

.sa-col {
  flex: 1 1 var(--col-w, 50%);
  max-width: var(--col-w, 50%);
  min-width: 0;
}

/* Images */
.wsite-image {
  margin: 8px 0;
}

.wsite-image img,
.galleryImageBorder {
  border-radius: 8px;
  display: inline-block;
}

.wsite-image a[href] img,
a[href] .galleryImageBorder {
  transition: transform 0.22s ease, box-shadow 0.22s ease;
}

.wsite-image a[href]:hover img,
a[href]:hover .galleryImageBorder {
  transform: translateY(-3px);
  box-shadow: 0 10px 24px rgba(0, 0, 0, 0.12);
}

/* Buttons */
.wsite-button,
.sa-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 12px 26px;
  border-radius: 6px;
  background: var(--sa-crimson);
  color: #ffffff !important;
  font-family: 'Noto Sans Armenian', 'Montserrat', sans-serif;
  font-size: 15px;
  font-weight: 600;
  letter-spacing: 0.5px;
  border: none;
  cursor: pointer;
  transition: background 0.18s ease, transform 0.15s ease;
  text-decoration: none !important;
}

.wsite-button-small {
  padding: 9px 20px;
  font-size: 14px;
  min-width: 150px;
}

.wsite-button:hover,
.sa-btn:hover {
  background: var(--sa-crimson-dark);
  transform: translateY(-1px);
}

.wsite-button-inner {
  color: #ffffff;
}

/* Dividers & Spacers */
hr.styled-hr {
  border: 0;
  height: 1px;
  background: var(--sa-border);
  margin: 24px 0;
}

/* Photo Galleries */
.sa-gallery {
  display: grid;
  grid-template-columns: repeat(var(--gallery-cols, 3), minmax(0, 1fr));
  gap: var(--gallery-gap, 10px);
  margin: 16px 0;
}

.sa-gallery-item {
  margin: 0;
  overflow: hidden;
  border-radius: 8px;
  background: var(--sa-warm-bg);
}

.sa-gallery-item a {
  display: block;
  overflow: hidden;
}

.sa-gallery-item img {
  width: 100%;
  display: block;
  transition: transform 0.25s ease;
}

.sa-gallery-square .sa-gallery-item img {
  aspect-ratio: 1 / 1;
  object-fit: cover;
}

.sa-gallery-rect .sa-gallery-item img {
  aspect-ratio: 4 / 3;
  object-fit: cover;
}

.sa-gallery-item a:hover img {
  transform: scale(1.04);
}

.sa-gallery-item figcaption {
  padding: 10px 10px;
  font-size: 15px;
  font-weight: 600;
  text-align: center;
  color: var(--sa-ink);
}

.sa-gallery-card {
  border: 1px solid var(--sa-border);
  transition: transform 0.2s ease, box-shadow 0.2s ease, border-color 0.2s ease;
}

.sa-gallery-card:hover {
  transform: translateY(-3px);
  box-shadow: 0 10px 24px rgba(0, 0, 0, 0.1);
  border-color: var(--sa-gold);
}

.sa-gallery-card:hover figcaption {
  color: var(--sa-crimson);
}

/* Social Buttons */
.sa-socials {
  display: flex;
  gap: 10px;
  margin: 12px 0;
}

.sa-social-btn {
  width: 40px;
  height: 40px;
  border-radius: 50%;
  background: var(--sa-warm-bg);
  border: 1px solid var(--sa-border);
  color: var(--sa-ink);
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.sa-social-btn:hover {
  background: var(--sa-crimson);
  border-color: var(--sa-crimson);
  color: #ffffff;
}

/* Map */
.sa-map-wrap {
  margin: 12px 0;
}

.sa-map-caption {
  font-size: 13px;
  color: var(--sa-muted);
  margin-top: 6px;
  text-align: center;
}

/* Form */
.sa-form {
  background: var(--sa-warm-bg);
  padding: 28px;
  border-radius: 12px;
  border: 1px solid var(--sa-border);
}

.sa-form-group {
  margin-bottom: 16px;
}

.sa-form-label {
  display: block;
  font-weight: 600;
  font-size: 14px;
  margin-bottom: 6px;
}

.sa-req {
  color: var(--sa-crimson);
}

.sa-form-row-2 {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}

.sa-input {
  width: 100%;
  padding: 10px 12px;
  border: 1px solid #d5cec4;
  border-radius: 6px;
  font-size: 15px;
  font-family: inherit;
  background: #ffffff;
}

.sa-input:focus {
  outline: 2px solid var(--sa-crimson);
  border-color: transparent;
}

.sa-form-status {
  margin-top: 12px;
  font-size: 14px;
  color: #1f6f43;
  font-weight: 600;
}

/* Breadcrumb on subpages */
.sa-breadcrumb {
  background: var(--sa-warm-bg);
  border-bottom: 1px solid var(--sa-border);
  padding: 10px 0;
  font-size: 14px;
  color: var(--sa-muted);
}

.sa-breadcrumb a {
  color: var(--sa-crimson);
  font-weight: 500;
}

/* Footer */
.sa-footer {
  margin-top: 56px;
  background: #1b1918;
  color: #e8e2d9;
  padding: 44px 0 32px;
}

.sa-footer-inner {
  max-width: var(--sa-max-w);
  margin: 0 auto;
  padding: 0 24px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 20px;
  text-align: center;
}

.sa-footer-links {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 24px;
  list-style: none;
  margin: 0;
  padding: 0;
}

.sa-footer-links a {
  color: #e8e2d9;
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 0.8px;
}

.sa-footer-links a:hover {
  color: var(--sa-gold);
}

.sa-footer-meta {
  font-size: 13px;
  color: #a39b90;
}

/* Lightbox Modal */
.sa-lightbox {
  position: fixed;
  inset: 0;
  background: rgba(12, 12, 14, 0.92);
  z-index: 999;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}

.sa-lightbox[hidden] {
  display: none;
}

.sa-lightbox img {
  max-width: min(92vw, 1100px);
  max-height: 86vh;
  border-radius: 6px;
  box-shadow: 0 20px 50px rgba(0, 0, 0, 0.5);
}

.sa-lightbox-close,
.sa-lightbox-prev,
.sa-lightbox-next {
  position: absolute;
  background: rgba(255, 255, 255, 0.14);
  color: #ffffff;
  border: none;
  border-radius: 50%;
  width: 44px;
  height: 44px;
  font-size: 22px;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
}

.sa-lightbox-close:hover,
.sa-lightbox-prev:hover,
.sa-lightbox-next:hover {
  background: rgba(255, 255, 255, 0.28);
}

.sa-lightbox-close { top: 20px; right: 20px; }
.sa-lightbox-prev { left: 20px; top: 50%; transform: translateY(-50%); }
.sa-lightbox-next { right: 20px; top: 50%; transform: translateY(-50%); }

/* Responsive Mobile Layout */
@media (max-width: 820px) {
  .sa-menu-toggle {
    display: inline-flex;
  }

  .sa-nav {
    display: none;
    position: absolute;
    top: 100%;
    left: 0;
    right: 0;
    background: #ffffff;
    border-bottom: 1px solid var(--sa-border);
    padding: 12px 24px 20px;
    box-shadow: 0 12px 24px rgba(0, 0, 0, 0.08);
  }

  .sa-nav.is-open {
    display: block;
  }

  .sa-nav-list {
    flex-direction: column;
    align-items: flex-start;
    gap: 10px;
  }

  .sa-dropdown {
    display: block;
    position: static;
    border: 0;
    box-shadow: none;
    padding: 4px 0 4px 14px;
  }

  .sa-Columns {
    flex-direction: column;
  }

  .sa-col {
    max-width: 100%;
    width: 100%;
  }

  .sa-gallery {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .sa-form-row-2 {
    grid-template-columns: 1fr;
  }

  h2.wsite-content-title {
    font-size: 24px;
  }
}
`;

fs.writeFileSync(path.join(siteDir, 'styles.css'), css);

// Write clean interactive JS (mobile menu + gallery lightbox)
const js = `document.addEventListener('DOMContentLoaded', () => {
  // Mobile menu toggle
  const btn = document.querySelector('.sa-menu-toggle');
  const nav = document.querySelector('.sa-nav');
  if (btn && nav) {
    btn.addEventListener('click', () => {
      const open = nav.classList.toggle('is-open');
      btn.setAttribute('aria-expanded', String(open));
    });
  }

  // Lightbox for galleries
  const triggers = Array.from(document.querySelectorAll('.sa-lightbox-trigger'));
  if (triggers.length > 0) {
    const modal = document.getElementById('sa-lightbox');
    const modalImg = modal.querySelector('img');
    let idx = 0;

    const show = (i) => {
      idx = (i + triggers.length) % triggers.length;
      modalImg.src = triggers[idx].getAttribute('href');
      modalImg.alt = triggers[idx].dataset.caption || '';
      modal.hidden = false;
      document.body.style.overflow = 'hidden';
    };

    const close = () => {
      modal.hidden = true;
      modalImg.src = '';
      document.body.style.overflow = '';
    };

    triggers.forEach((t, i) => {
      t.addEventListener('click', (e) => {
        e.preventDefault();
        show(i);
      });
    });

    modal.querySelector('.sa-lightbox-close').addEventListener('click', close);
    modal.querySelector('.sa-lightbox-prev').addEventListener('click', () => show(idx - 1));
    modal.querySelector('.sa-lightbox-next').addEventListener('click', () => show(idx + 1));
    modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
    document.addEventListener('keydown', (e) => {
      if (modal.hidden) return;
      if (e.key === 'Escape') close();
      if (e.key === 'ArrowLeft') show(idx - 1);
      if (e.key === 'ArrowRight') show(idx + 1);
    });
  }
});
`;

fs.writeFileSync(path.join(siteDir, 'site.js'), js);

// Render every page
const siteTitle = dump.siteSettings.title || 'SIROV ARTSAKHITS';
const siteDesc = decodePlainText(dump.siteSettings.meta_description || '');
const siteKeywords = dump.siteSettings.meta_keywords || '';

function buildBreadcrumb(p) {
  if (p.cleanSlug === 'index') return '';
  const chain = [];
  let cur = p;
  const guard = new Set();
  while (cur && cur.meta.parent_id && pageById[cur.meta.parent_id] && !guard.has(cur.id)) {
    guard.add(cur.id);
    cur = pageById[cur.meta.parent_id];
    chain.unshift(cur);
  }
  // If hidden business page at root without parent_id, link Categories for easy browsing
  if (chain.length === 0 && Number(p.meta.hidden) === 1 && pageById['625311510807554477']) {
    chain.push(pageById['625311510807554477']);
  }
  const crumbs = [
    `<a href="index.html">Գլխավոր էջ</a>`,
    ...chain.map(c => `<a href="${c.href}">${escapeHtml(c.cleanTitle)}</a>`),
    `<span>${escapeHtml(p.cleanTitle)}</span>`
  ];
  return `<nav class="sa-breadcrumb" aria-label="Breadcrumb"><div class="sa-container">${crumbs.join(' &rsaquo; ')}</div></nav>`;
}

const redirects = [];

for (const p of dump.pages) {
  const areas = p.render?.areas || [];
  const headerArea = areas.find(a => a.name === '__header_section');
  const mainArea = areas.find(a => a.type === 'content' && a.name === '');

  let heroHtml = '';
  if (headerArea && Array.isArray(headerArea.elements) && headerArea.elements.length > 0) {
    const inner = headerArea.elements
      .slice()
      .sort((a, b) => Number(a.page_element_order || 0) - Number(b.page_element_order || 0))
      .map(renderElement)
      .join('\n');
    heroHtml = `<div class="sa-hero"><div class="sa-container">${inner}</div></div>`;
  }

  let sectionsHtml = '';
  const sectionOrderList = (p.render?.sections || [])
    .slice()
    .sort((a, b) => Number(a.section_order || 0) - Number(b.section_order || 0));

  if (mainArea && mainArea.sections && sectionOrderList.length > 0) {
    sectionsHtml = sectionOrderList.map(secMeta => {
      const els = mainArea.sections[secMeta.section_id] || [];
      return renderSection(secMeta, els);
    }).join('\n');
  } else if (mainArea && mainArea.sections) {
    sectionsHtml = Object.entries(mainArea.sections).map(([secId, els]) => {
      return renderSection({ section_id: secId }, els);
    }).join('\n');
  }

  const pageTitle = p.cleanSlug === 'index'
    ? `${siteTitle} — Արցախյան բիզնեսների հարթակ`
    : `${p.cleanTitle} — ${siteTitle}`;

  const desc = decodePlainText(p.meta.description || '') || siteDesc;

  const html = `<!DOCTYPE html>
<html lang="hy">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(pageTitle)}</title>
  <meta name="description" content="${escapeHtml(desc)}" />
  ${siteKeywords ? `<meta name="keywords" content="${escapeHtml(siteKeywords)}" />` : ''}
  <link rel="icon" href="uploads/1/5/5/6/155671681/350412400291229839/favpreview.gif" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Montserrat:wght@500;600;700&family=Noto+Sans+Armenian:wght@400;500;600;700&family=Noto+Serif+Armenian:wght@600;700&family=Patua+One&display=swap" rel="stylesheet" />
  <link rel="stylesheet" href="styles.css" />
</head>
<body>
  <header class="sa-header">
    <div class="sa-header-inner">
      <a href="index.html" class="sa-brand">${escapeHtml(siteTitle)}</a>
      <button class="sa-menu-toggle" aria-label=" Բացել մենյուն" aria-expanded="false">☰</button>
      <nav class="sa-nav" aria-label="Main navigation">
        ${renderNav(p.id)}
      </nav>
    </div>
  </header>

  ${buildBreadcrumb(p)}

  <main>
    ${heroHtml}
    ${sectionsHtml}
  </main>

  <footer class="sa-footer">
    <div class="sa-footer-inner">
      <ul class="sa-footer-links">
        ${navTree.map(n => `<li><a href="${n.href}">${escapeHtml(n.title)}</a></li>`).join('\n        ')}
      </ul>
      <div class="sa-footer-meta">
        Tigran Mets Ave 80, Impact Hub &bull; (097) 760670 &bull; <a href="mailto:nazelib@hiddenroadinitiative.org" style="color:inherit;text-decoration:underline;">nazelib@hiddenroadinitiative.org</a>
      </div>
      <div class="sa-footer-meta">&copy; ${new Date().getFullYear()} ${escapeHtml(siteTitle)}</div>
    </div>
  </footer>

  <div id="sa-lightbox" class="sa-lightbox" hidden role="dialog" aria-modal="true" aria-label="Photo viewer">
    <button type="button" class="sa-lightbox-close" aria-label="Close">&times;</button>
    <button type="button" class="sa-lightbox-prev" aria-label="Previous">&lsaquo;</button>
    <img src="" alt="" />
    <button type="button" class="sa-lightbox-next" aria-label="Next">&rsaquo;</button>
  </div>

  <script src="site.js"></script>
</body>
</html>
`;

  fs.writeFileSync(path.join(siteDir, p.href), html);

  if (p.slug && p.slug !== p.cleanSlug) {
    redirects.push(`/${p.slug}.html /${p.href} 301`);
    redirects.push(`/${p.slug} /${p.href} 301`);
  }
}

fs.writeFileSync(path.join(siteDir, '_redirects'), redirects.join('\n') + '\n');
fs.writeFileSync(path.join(siteDir, '.nojekyll'), '');

// Also write a clean page map JSON for easy inspection
fs.writeFileSync(
  path.join(rootDir, 'pages_index.json'),
  JSON.stringify(
    dump.pages.map(p => ({
      id: p.id,
      title: p.cleanTitle,
      oldWeeblySlug: p.slug,
      newFile: p.href,
      inTopNav: Number(p.meta.hidden) === 0
    })),
    null,
    2
  )
);

console.log(`Built ${dump.pages.length} clean static HTML pages into ${siteDir}`);
