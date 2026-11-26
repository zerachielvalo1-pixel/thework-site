const SUPABASE_URL = 'https://fgojhhgqpvnwtcqkornz.supabase.co';
const SUPABASE_KEY = 'sb_publishable_UiH_F3V2tFE1doecIb337w__hYVQIQf';

(function(){
'use strict';

const sb = (window.supabase && SUPABASE_URL.startsWith('https://'))
  ? window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY)
  : null;

const $ = (s,c) => (c||document).querySelector(s);
const $$ = (s,c) => Array.from((c||document).querySelectorAll(s));
const esc = s => String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : 'a'+Date.now().toString(36)+Math.random().toString(36).slice(2,10));

/* ---------- Credits normalizer ----------
   Articles can carry credits in two places:
     - The new `credits` JSONB column, which supports unlimited writers,
       photographers, layout artists, etc.
     - The legacy fixed columns (author, author2, photojournalist,
       photojournalist_2, layout_by, layout_by_2, graphics_by, photo_courtesy)
       used by articles created before the JSONB column existed.

   Every read site calls this helper instead of touching either directly, so
   old and new articles render through the exact same code path. If the JSONB
   column is missing or empty for an article, the legacy columns fill in.
   Arrays are always returned, never null, so callers can iterate freely. */
function getCredits(article) {
  if (!article) {
    return { authors: [], photojournalists: [], layout: [], graphics: [], courtesy: [] };
  }
  const c = (article.credits && typeof article.credits === 'object') ? article.credits : {};
  const norm = (v) => Array.isArray(v) ? v.map(String).filter(Boolean) : [];
  const authors = norm(c.authors);
  const photojournalists = norm(c.photojournalists);
  const layout = norm(c.layout);
  const graphics = norm(c.graphics);
  const courtesy = norm(c.courtesy);
  return {
    authors:          authors.length          ? authors          : [article.author, article.author2].filter(Boolean),
    photojournalists: photojournalists.length ? photojournalists : [article.photojournalist, article.photojournalist_2].filter(Boolean),
    layout:           layout.length           ? layout           : [article.layout_by, article.layout_by_2].filter(Boolean),
    graphics:         graphics.length         ? graphics         : [article.graphics_by].filter(Boolean),
    courtesy:         courtesy.length         ? courtesy         : [article.photo_courtesy].filter(Boolean)
  };
}

function staffByline(article) {
  return getCredits(article).authors.join(', ') || 'The Work Staff';
}

/* True when the signed-in user is credited as an author on this article.
   Compares the article's credits.authors against every byline variant on
   the user's profile (profiles.byline_names), all normalised through
   normalizePersonName() so punctuation, spacing and case differences do
   not block a match. Returns false when byline_names is empty — that
   means the profile has not been configured, not that no articles match. */
function articleMatchesMe(article) {
  if (!currentBylineNames.length || !article) return false;
  const mine = currentBylineNames.map(normalizePersonName);
  const authors = getCredits(article).authors.map(normalizePersonName);
  return authors.some(a => mine.includes(a));
}

/* Estimated reading time. 200 wpm, rounded to the nearest minute,
   minimum "1 min". Empty string for empty input so a byline with no
   body stays bare. Strips the markdown subset renderArticleBody()
   understands so its markers (*, #, >, `, _, ~) and link URLs do not
   get counted as words, and treats Filipino and English the same -
   both split on whitespace. Mirrored byte-for-byte in
   workers/prerender.js so a story shows the same figure whether it
   was prerendered or rendered by the SPA. */
function estimateReadTime(text) {
  const raw = String(text || '');
  if (!raw.trim()) return '';
  const clean = raw
    .replace(/!\[[^\]]*\]\([^)]+\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[*#>`_~]/g, ' ');
  const words = clean.split(/\s+/).filter(Boolean).length;
  if (!words) return '';
  return Math.max(1, Math.round(words / 200)) + ' min';
}

/* Word count for the editor meter. Keep the markdown-stripping rules aligned
   with estimateReadTime() so the live count and read-time hint agree. */
function countWords(text) {
  const raw = String(text || '');
  if (!raw.trim()) return 0;
  const clean = raw
    .replace(/!\[[^\]]*\]\([^)]+\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[*#>`_~]/g, ' ');
  return clean.split(/\s+/).filter(Boolean).length;
}

function updateWordMeter() {
  const countEl = document.getElementById('wordCount');
  const readEl = document.getElementById('readTimeHint');
  const formReadEl = document.getElementById('fRead');
  const body = document.getElementById('fBody');
  if (!body) return;
  const words = countWords(body.value);
  const readTime = words === 0 ? '' : Math.max(1, Math.round(words / 200)) + ' min';
  if (countEl) countEl.textContent = words === 1 ? '1 word' : words.toLocaleString() + ' words';
  if (readEl) readEl.textContent = words === 0 ? '—' : '~' + readTime + ' read';
  if (formReadEl) formReadEl.value = readTime;
}

/* Live preview of the social link card. Keep the URL and image behavior
   aligned with the published story and socialCardUrl() helpers. */
function updateSharePreview() {
  const panel = document.getElementById('sharePreviewPanel');
  if (!panel) return;
  const imgEl = document.getElementById('sharePreviewImg');
  const domainEl = document.getElementById('sharePreviewDomain');
  const titleEl = document.getElementById('sharePreviewTitle');
  const excerptEl = document.getElementById('sharePreviewExcerpt');
  const urlEl = document.getElementById('sharePreviewUrl');
  if (!imgEl || !domainEl || !titleEl || !excerptEl || !urlEl) return;

  const title = ($('#fTitle').value || '').trim() || 'Untitled story';
  const excerpt = ($('#fExcerpt').value || '').trim();
  const fakeArticle = { id: editingId || 'preview', title };
  const path = storyUrl(fakeArticle);
  const domain = location.host || 'thework.tw78.workers.dev';

  domainEl.textContent = domain;
  titleEl.textContent = title;
  excerptEl.textContent = excerpt || 'Add an excerpt to show a description here…';
  excerptEl.classList.toggle('placeholder', !excerpt);
  urlEl.textContent = 'https://' + domain + path;

  const existing = editingId
    ? (safeAllArticles().find(x => String(x.id) === String(editingId)) || null)
    : null;
  const thumb = pendingThumbnail || (existing && existing.thumbnail) || '';
  const src = thumb
    ? (thumb.indexOf('data:') === 0 ? thumb : imgUrl(thumb, 600))
    : '';
  if (imgEl.dataset.src === src) return;
  imgEl.dataset.src = src;
  if (src) {
    imgEl.classList.remove('empty');
    imgEl.innerHTML = '<img src="' + esc(src) + '" alt="" decoding="async">';
  } else {
    imgEl.classList.add('empty');
    imgEl.innerHTML = '<span class="share-preview-placeholder">No image</span>';
  }
}

/* ---------- Article body renderer (mirror of workers/prerender.js) ----------
   Converts the plain-text body column into HTML. Storage stays plain text
   with light markdown syntax; this is the only place that turns it into
   tags. Order matters: esc() first (XSS impossible), then regex. Must
   stay in sync with renderArticleBody() in workers/prerender.js. */
function renderInlineFormatting(escaped) {
  let out = escaped;
  out = out.replace(
    /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
    '<a href="$2" target="_blank" rel="noopener">$1</a>'
  );
  out = out.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/(^|\s)\*([^*\n\s][^*\n]*?)\*(\s|$|[.,!?;:])/g, '$1<em>$2</em>$3');
  return out;
}

/* ---------- Block image allowlist ----------
   Only https:// URLs from these hosts are rendered as <figure> images in
   article bodies. Anything else falls through to the text renderer, so a
   malformed or hostile URL shows up as visible text rather than a broken
   image tag. The Supabase project host is the only one accepted because
   every uploaded thumbnail lives in its `thumbnails` bucket. */
const ALLOWED_IMG_ORIGINS = [
  'https://fgojhhgqpvnwtcqkornz.supabase.co'
];

function isAllowedImageUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && ALLOWED_IMG_ORIGINS.indexOf(url.origin) !== -1;
  } catch (e) {
    return false;
  }
}

function renderArticleBody(text) {
  const raw = String(text || '');
  const parts = raw.split(/\n\s*\n/).filter(p => p.trim());
  if (!parts.length) return '';
  return parts.map(part => {
    const trimmed = part.trim();
    /* Block image: a paragraph that is exactly `![alt](url)`. Must be
       checked BEFORE the paragraph fallback, and BEFORE the link regex
       inside renderInlineFormatting would half-match `[alt](url)` and
       emit `!<a ...>alt</a>`. Strict allowlist + https check; on any
       failure the block falls through to text so a bad URL is visible
       instead of silently broken. */
    const im = trimmed.match(/^!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)$/);
    if (im && isAllowedImageUrl(im[2])) {
      const altText = im[1] || '';
      const safeAlt = esc(altText);
      const src = im[2];
      const inner = src.indexOf(IMG_OBJECT_PATH) !== -1
        ? imgTag(src, [600, 1200], SIZES.hero, ' alt="' + safeAlt + '" loading="lazy" decoding="async"')
        : '<img src="' + esc(src) + '" alt="' + safeAlt + '" loading="lazy" decoding="async">';
      const caption = altText ? '<figcaption>' + safeAlt + '</figcaption>' : '';
      return '<figure class="article-image">' + inner + caption + '</figure>';
    }
    if (/^>\s?/.test(trimmed)) {
      const inner = trimmed.replace(/^>\s?/gm, '');
      return `<blockquote>${renderInlineFormatting(esc(inner)).replace(/\n/g, '<br>')}</blockquote>`;
    }
    const hm = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (hm) {
      const level = Math.min(4, hm[1].length + 1);
      return `<h${level}>${renderInlineFormatting(esc(hm[2]))}</h${level}>`;
    }
    return `<p>${renderInlineFormatting(esc(trimmed)).replace(/\n/g, '<br>')}</p>`;
  }).join('');
}

/* ---------- Responsive image delivery ----------
   Thumbnails in the Storage bucket are full-resolution uploads. Served from
   /storage/v1/object/public/ they are both huge (measured: one JPEG at 4.5 MB,
   one PNG at 552 KB) and uncacheable, because that endpoint answers
   `Cache-Control: no-cache` and forces a revalidation on every page view.

   Supabase also exposes an on-the-fly renderer at /storage/v1/render/image/,
   which resizes and re-encodes server-side and replies with
   `Cache-Control: max-age=31536000`. Routing thumbnails through it with a
   display-appropriate width and an explicit webp output (PNG sources otherwise
   stay PNG and stay enormous) removes 75-95% of the bytes.

   Non-Supabase URLs - external embeds and pasted links - pass through as-is. */
const IMG_OBJECT_PATH = '/storage/v1/object/public/';
const IMG_RENDER_PATH = '/storage/v1/render/image/public/';
const IMG_QUALITY = 68;

function imgUrl(url, width) {
  const src = String(url == null ? '' : url);
  if (!src || src.indexOf(IMG_OBJECT_PATH) === -1) return src;
  const sep = src.indexOf('?') === -1 ? '?' : '&';
  /* resize=contain is required, not cosmetic. With only `width` and no resize
     mode the renderer *stretches* the image to that width and leaves the height
     alone - a 1400x1400 upload came back as 640x1400. `contain` scales
     proportionally, which is what object-fit:cover in the CSS then crops.

     Routed through /api/image-proxy (same-origin Worker) so Cloudflare's edge
     cache absorbs repeat requests instead of every page view hitting Supabase
     Storage. This is what makes the egress fix actually count for the SPA -
     without it, only prerendered /stories/ pages benefit from the cache. */
  const supabaseUrl = src.replace(IMG_OBJECT_PATH, IMG_RENDER_PATH) + sep +
    'width=' + width + '&resize=contain&quality=' + IMG_QUALITY + '&format=webp';
  return '/api/image-proxy?url=' + encodeURIComponent(supabaseUrl);
}

/* Emits <img> with srcset so phones fetch the small variant and wide screens
   fetch the larger one. Falls back to a plain tag for untransformable URLs. */
function imgTag(url, widths, sizes, attrs) {
  const src = String(url == null ? '' : url);
  const extra = attrs || '';
  if (!src) return '';
  if (src.indexOf(IMG_OBJECT_PATH) === -1) {
    return `<img src="${esc(src)}"${extra}>`;
  }
  const largest = widths[widths.length - 1];
  const set = widths.map(w => `${imgUrl(src, w)} ${w}w`).join(', ');
  const sizeAttr = sizes ? ` sizes="${esc(sizes)}"` : '';
  return `<img src="${esc(imgUrl(src, largest))}" srcset="${esc(set)}"${sizeAttr}${extra}>`;
}

/* Link-preview card. Mirrors socialCardUrl() in workers/prerender.js so the
   client-rendered and server-prerendered versions of a story agree.
   Note there is no `format` argument: that makes the renderer transcode the
   .webp uploads to JPEG, which is what the social crawlers can actually read.
   No size is declared either, because the renderer never upscales and so the
   output is not reliably 1200x630. */
function socialCardUrl(url) {
  const src = String(url == null ? '' : url);
  let owned = false;
  try {
    const parsed = new URL(src, location.origin);
    owned = parsed.protocol === 'https:' && (
      parsed.origin === new URL(SUPABASE_URL).origin || parsed.origin === location.origin
    );
  } catch (_) {}
  if (!owned || src.indexOf(IMG_OBJECT_PATH) === -1) return location.origin + '/logo-tw.png';
  const sep = src.indexOf('?') === -1 ? '?' : '&';
  /* Route through the same-origin Worker proxy so Facebook, Messenger,
     X, Google, LinkedIn, Discord, Slack and WhatsApp all fetch the card
     from Cloudflare's edge cache - never from Supabase. Before this, every
     social share triggered a fresh Supabase render request (cached egress
     counted even on Supabase's own CDN HIT). This is the last remaining
     image leak after twWirePrefetch() was fixed. */
  const supabaseUrl = src.replace(IMG_OBJECT_PATH, IMG_RENDER_PATH) + sep +
    'width=1200&height=630&resize=cover&quality=80';
  return location.origin + '/api/image-proxy?url=' + encodeURIComponent(supabaseUrl);
}

/* Common `sizes` hints, kept in one place so layouts stay in sync. */
const SIZES = {
  lead:    '(max-width: 900px) 100vw, 700px',
  card:    '(max-width: 580px) 100vw, (max-width: 900px) 50vw, 380px',
  video:   '(max-width: 560px) 100vw, (max-width: 900px) 50vw, 380px',
  preview: '(max-width: 480px) 100vw, (max-width: 900px) 50vw, 380px',
  hero:    '(max-width: 900px) 100vw, 900px',
  modal:   '(max-width: 780px) 100vw, 720px'
};

/* ---------- Overlay scroll lock ----------
   Every full-screen overlay needs the page behind it to stop scrolling. The
   previous approach set `body.style.overflow` directly, which had two faults:
   iOS Safari largely ignores it, and closing one overlay released the lock even
   when another (article modal opened from the board profile, say) was still
   open. A counter plus a class on <html> - which Safari does honour - fixes
   both, and keeps the CSS overflow guard on <body> intact. */
let twScrollLocks = 0;
function lockScroll() {
  twScrollLocks++;
  if (twScrollLocks === 1) document.documentElement.classList.add('tw-locked');
}
function unlockScroll() {
  if (twScrollLocks === 0) return;
  twScrollLocks--;
  if (twScrollLocks === 0) document.documentElement.classList.remove('tw-locked');
}
const todayISO = () => new Date().toISOString().slice(0,10);
const fmtDate = iso => { if(!iso) return '—'; const d=new Date(iso+'T00:00:00'); return isNaN(d)?iso:d.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'}); };
const fmtDateLong = iso => { if(!iso) return '—'; const d=new Date(iso+'T00:00:00'); return isNaN(d)?iso:d.toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric',year:'numeric'}); };
const PUBLIC_META_SEPARATOR = ' | ';
const fmtDateTimeLive = d => d.toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric',year:'numeric'}) + PUBLIC_META_SEPARATOR + d.toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit',hour12:true});
const timeAgo = ts => { if(!ts) return '—'; const diff=Date.now()-new Date(ts).getTime(); if(diff<60000) return 'just now'; const m=Math.floor(diff/60000); if(m<60) return m+'m ago'; const h=Math.floor(m/60); if(h<24) return h+'h ago'; return Math.floor(h/24)+'d ago'; };
const toLocalDateTimeInput = iso => { if(!iso) return ''; const d=new Date(iso); if(isNaN(d)) return ''; const p=n=>String(n).padStart(2,'0'); return d.getFullYear()+'-'+p(d.getMonth()+1)+'-'+p(d.getDate())+'T'+p(d.getHours())+':'+p(d.getMinutes()); };

/* ---------- Scheduling detection ----------
   An article is "scheduled" when its status is published but publish_at
   is a moment in the future. The public site already hides it (the
   fetchArticles() query filters on publish_at <= now()), so this is
   purely how the admin tells scheduled rows apart from already-live
   ones. */
function isScheduled(a) {
  if (!a || a.status !== 'published') return false;
  if (!a.publish_at) return false;
  return new Date(a.publish_at).getTime() > Date.now();
}

/* Manille-local formatter for the badge label. Uses the browser's own
   timezone — the editors are in the Philippines, so this resolves to
   Philippine time on their machines without a hardcoded offset. */
function fmtScheduleLabel(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d)) return '';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
    + ' at '
    + d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
}

/* Rendered under the title wherever an article appears. Returns '' when
   the row is not scheduled, so callers can append unconditionally. */
function scheduleBadgeHtml(a) {
  if (!isScheduled(a)) return '';
  return `<span class="badge scheduled" title="Hidden from the public site until this time">Scheduled for ${esc(fmtScheduleLabel(a.publish_at))}</span>`;
}
// ---------- subtle entrance animations ----------
const TW_FADE_TARGETS = '.article,.lead-story,.sidebar-item,.board-card,.release-card,.video-card,.memoriam-item,.panel,.stat-card';
let twFadeObs = null;
function twPrefersReducedMotion() {
  return typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
function twInitFade() {
  if (twPrefersReducedMotion() || !('IntersectionObserver' in window)) {
    document.documentElement.classList.remove('tw-motion-ready');
    return;
  }
  document.documentElement.classList.add('tw-motion-ready');
  twFadeObs = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        entry.target.classList.add('in');
        twFadeObs.unobserve(entry.target);
      }
    });
  }, { threshold: 0.06, rootMargin: '0px 0px -30px 0px' });
}
function twApplyFade() {
  const els = document.querySelectorAll(TW_FADE_TARGETS);
  if (twPrefersReducedMotion()) {
    els.forEach((el) => {
      el.classList.add('in');
      el.style.removeProperty('transition-delay');
    });
    return;
  }
  if (!twFadeObs) return;
  let i = 0;
  els.forEach((el) => {
    if (el.classList.contains('tw-fade')) return;
    el.classList.add('tw-fade');
    el.style.transitionDelay = Math.min((i % 8) * 45, 315) + 'ms';
    twFadeObs.observe(el);
    i++;
  });
}
let twFadePending = false;
function twScheduleFade() {
  if (twFadePending) return;
  twFadePending = true;
  requestAnimationFrame(() => {
    twFadePending = false;
    twApplyFade();
  });
}
const CAT_LABELS = { news:'News', opinion:'Opinion', features:'Features', literary:'Literary', sports:'Sports', devcom:'DevCom', entertainment:'Entertainment' };
const SECTION_ORDER = ['news','opinion','features','literary','devcom','sports','entertainment'];
const SUBCAT_OPTIONS = {
  news: [
    { id:'university', label:'University' },
    { id:'local',      label:'Local' },
    { id:'national',   label:'National' },
    { id:'politics',   label:'Politics' }
  ],
  opinion: [
    { id:'editorial',   label:'Editorial' },
    { id:'column',      label:'Column' },
    { id:'standpoints', label:'Standpoints' }
  ]
};
const SUBCAT_LABELS = {};
Object.values(SUBCAT_OPTIONS).forEach(arr => arr.forEach(o => { SUBCAT_LABELS[o.id] = o.label; }));
const RELEASE_CATEGORIES = [
  { id:'magazine',   label:'Magazine',       example:'Metanoia' },
  { id:'tabloid',    label:'Tabloid',        example:'' },
  { id:'newsletter', label:'Newsletter',     example:'' },
  { id:'literary',   label:'Literary Folio', example:'Obra' },
  { id:'minizine',   label:'Zine',            example:'' }
];
const RELEASE_CAT_LABELS = Object.fromEntries(RELEASE_CATEGORIES.map(c => [c.id, c.label]));
const BOARD = [
  { group:'Editorial Board', subgroup:null, name:'Clarisse T. Fajardo',          role:'Editor-in-Chief',                    program:'Bachelor of Science in Education Major in English',              initials:'CF' },
  { group:'Editorial Board', subgroup:null, name:'Allan P. Tipon Jr.',           role:'Associate Editor-in-Chief',          program:'Bachelor of Science in Mechanical Engineering',                   initials:'AT' },
  { group:'Editorial Board', subgroup:null, name:'Ivan Kerht P. Manguera',       role:'Managing Editor',                    program:'Bachelor of Science in Chemistry',                                initials:'IK' },
  { group:'Editorial Board', subgroup:null, name:'Renz Joshua D.T. De Vera',     role:'Associate Managing Editor',          program:'Bachelor of Science in Mathematics',                              initials:'RJ' },
  { group:'Editorial Board', subgroup:null, name:'Andrei P. Opeña',              role:'News Editor',                        program:'Bachelor of Public Administration',                               initials:'AO' },
  { group:'Editorial Board', subgroup:null, name:'Warren B. Altre',              role:'Opinion-Editorial (Op-Ed) Editor',   program:'Bachelor of Science in Accountancy',                              initials:'WA' },
  { group:'Editorial Board', subgroup:null, name:'Kate Aira L. Mendoza',         role:'Features Editor',                    program:'Bachelor of Arts in Psychology',                                  initials:'KA' },
  { group:'Editorial Board', subgroup:null, name:'Melissa O. Yuson',             role:'Literary and Culture Editor',        program:'Bachelor of Science in Chemistry',                                initials:'MY' },
  { group:'Editorial Board', subgroup:null, name:'Wildred G. Lamintao',          role:'Development Communication Editor',   program:'Bachelor of Science in Accountancy',                              initials:'WL' },
  { group:'Editorial Board', subgroup:null, name:'Lord Baron F. Barcia',         role:'Sports Editor',                      program:'Bachelor of Science in Civil Engineering Major in Structural Engineering', initials:'LB' },
  { group:'Editorial Board', subgroup:null, name:'Ian Luiz R. Escamos',          role:'Senior Cartoonist',                  program:'Bachelor of Science in Mechanical Engineering',                   initials:'IL' },
  { group:'Editorial Board', subgroup:null, name:'Gwend G. Magbalot',            role:'Graphics Editor',                    program:'Bachelor of Science in Architecture',                             initials:'GM' },
  { group:'Editorial Board', subgroup:null, name:'Alyssa L. Cerezo',             role:'Senior Photojournalist',             program:'Bachelor of Science in Architecture',                             initials:'AC' },
  { group:'Editorial Board', subgroup:null, name:'Rhian Justine A.D. Dela Cruz', role:'Layout Editor',                      program:'Bachelor of Science in Information Technology Major in Web and Mobile Application', initials:'RJ' },
  { group:'Editorial Board', subgroup:null, name:'Sheena C. Panelo',             role:'Multimedia Editor',                  program:'Bachelor of Science in Computer Science',                         initials:'SP' },
  { group:'Editorial Board', subgroup:null, name:'Roberto Luiz G. Macapagal',    role:'Broadcast Director',                 program:'Bachelor of Arts in Communication',                               initials:'RL' },

  { group:'Writing Department', subgroup:'Senior Correspondents', name:'Patricia Liana G. Lomboy',      role:'Senior Correspondent', program:'Bachelor of Science in Accountancy',                                   initials:'PL' },
  { group:'Writing Department', subgroup:'Senior Correspondents', name:'Alelie Jade J. Mallari',        role:'Senior Correspondent', program:'Bachelor of Arts in Psychology',                                       initials:'AJ' },
  { group:'Writing Department', subgroup:'Senior Correspondents', name:'Nicolle C. Garcia',             role:'Senior Correspondent', program:'Bachelor of Science in Chemistry',                                     initials:'NC' },
  { group:'Writing Department', subgroup:'Senior Correspondents', name:'Janeth G. Gamboa',              role:'Senior Correspondent', program:'Bachelor of Science in Information Technology Major in Networking and Administration', initials:'JG' },
  { group:'Writing Department', subgroup:'Senior Correspondents', name:'Joshua Adrian N. Castro',       role:'Senior Correspondent', program:'Bachelor of Arts in Psychology',                                       initials:'JC' },
  { group:'Writing Department', subgroup:'Senior Correspondents', name:'Leanne Chrizelle C. Sarmiento', role:'Senior Correspondent', program:'Bachelor of Arts in English Language Studies',                         initials:'LC' },
  { group:'Writing Department', subgroup:'Senior Correspondents', name:'Danica L. Burce',               role:'Senior Correspondent', program:'Bachelor of Science in Accounting Information System',                 initials:'DB' },
  { group:'Writing Department', subgroup:'Senior Correspondents', name:'Vincent Jayne B. Pallasigui',   role:'Senior Correspondent', program:'Bachelor of Arts in English Language Studies',                         initials:'VP' },
  { group:'Writing Department', subgroup:'Writers',               name:'Trixie L. Galulu',              role:'Writer',               program:'Bachelor of Secondary Education Major in English',                     initials:'TG' },
  { group:'Writing Department', subgroup:'Writers',               name:'Vhenus Abigail T. Bagay',       role:'Writer',               program:'Bachelor of Arts in Communication',                                    initials:'VA' },
  { group:'Writing Department', subgroup:'Trainee Writer',        name:'Jhermel B. Dagalea',            role:'Trainee Writer',       program:'Bachelor of Science in Architecture',                                  initials:'JB' },

  { group:'Art Department', subgroup:'Cartoonists/Graphic Artists', name:'Benny Dick D. Paraso',        role:'Graphic Artist', program:'—',                                                              initials:'BP' },
  { group:'Art Department', subgroup:'Cartoonists/Graphic Artists', name:'Reina Jyneh L. Sapigao',     role:'Graphic Artist', program:'Bachelor of Science in Architecture',                            initials:'RJ' },
  { group:'Art Department', subgroup:'Cartoonists/Graphic Artists', name:'Nikka I. Salamanca',         role:'Graphic Artist', program:'Bachelor of Science in Environmental Science',                   initials:'NS' },
  { group:'Art Department', subgroup:'Cartoonists/Graphic Artists', name:'Stephaney Joy C. Sarmiento', role:'Artist',         program:'Bachelor of Science in Business Administration',                 initials:'SJ' },
  { group:'Art Department', subgroup:'Trainee Artist',  name:'John Hermie M. Sarceda',     role:'Trainee Artist', program:'Bachelor of Science in Information Technology Major in Web and Mobile Applications', initials:'JH' },

  { group:'Layout Department', subgroup:'Layout Artists', name:'Nathaniel P. Tintero',  role:'Layout Artist', program:'Bachelor of Science in Accountancy',                                 initials:'NP' },
  { group:'Layout Department', subgroup:'Layout Artists', name:'Noah Justin B. Pascua', role:'Layout Artist', program:'Bachelor of Science in Civil Engineering Major in Structural Engineering', initials:'NJ' },

  { group:'Lens Department', subgroup:'Photojournalists',        name:'Clarisse R. Ekstrom',        role:'Photojournalist',         program:'Bachelor of Science in Civil Engineering',  initials:'CE' },
  { group:'Lens Department', subgroup:'Photojournalists',        name:'Alejandro C. Enjambre',      role:'Photojournalist',         program:'Bachelor of Public Administration',         initials:'AE' },
  { group:'Lens Department', subgroup:'Photojournalists',        name:'Trisha Lorraine B. Capala',  role:'Photojournalist',         program:'Bachelor of Arts in Psychology',            initials:'TC' },
  { group:'Lens Department', subgroup:'Photojournalists',        name:'Genesis Gale D. Noe',        role:'Photojournalist',         program:'Bachelor of Science in Nursing',            initials:'GG' },
  { group:'Lens Department', subgroup:'Photojournalists',        name:'Ariza Reyn P. Pascual',      role:'Photojournalist',         program:'Bachelor of Science in Nursing',            initials:'AP' },
  { group:'Lens Department', subgroup:'Trainee Photojournalist', name:'John Albert Kyle M. Pineda', role:'Trainee Photojournalist', program:'Bachelor of Arts in Psychology',            initials:'JP' },

  { group:'Broadcast Department', subgroup:'Broadcaster',          name:'Andrea Jeanel M. Mandap',   role:'Broadcaster',         program:'Bachelor of Arts in Communication',       initials:'AJ' },
  { group:'Broadcast Department', subgroup:'Trainee Broadcasters', name:'Kestan Rafael L. Oniate',   role:'Trainee Broadcaster', program:'Bachelor of Arts in Communication',       initials:'KO' },
  { group:'Broadcast Department', subgroup:'Trainee Broadcasters', name:'Paulene Vhenice S. Flores', role:'Trainee Broadcaster', program:'Bachelor of Science in Architecture',     initials:'PV' },
  { group:'Broadcast Department', subgroup:'Trainee Broadcasters', name:'Khen P. Diaz',              role:'Trainee Broadcaster', program:'Bachelor of Arts in Psychology',          initials:'KD' },
  { group:'Broadcast Department', subgroup:'Technical Producer',   name:'Mark Adrianne M. Capulong', role:'Technical Producer',  program:'Bachelor of Science in Computer Science', initials:'MC' },

  { group:'Adviser', subgroup:null, name:'Gladie Natherine G. Cabanizas', role:'Adviser', program:'Faculty Adviser', initials:'DC' }
];

/* ---------- Site credits ----------
   Who built the website is a fact about the site, not a property of the
   editorial roster, so it lives here rather than in board_members. That also
   means it survives a member being renamed, re-grouped or re-sorted in the
   admin panel.

   Matching is deliberately forgiving: names are compared with case, punctuation
   and spacing stripped, so "Mark Adrianne M. Capulong" still matches
   "Mark Adrianne Capulong" or "mark capulong". The row id is accepted as a
   second key in case the display name is ever edited.

   To credit someone else, add an entry here. */
const BOARD_CREDITS = [
  {
    names: [
      'Mark Adrianne M. Capulong',
      'Mark Adrianne Capulong',
      'Mark Capulong'
    ],
    ids: ['c1703be1-8e65-47a7-87fb-38453ee31816'],
    label: 'Built this website',
    short: 'Website'
  }
];

const normalizePersonName = (s) => String(s == null ? '' : s)
  .toLowerCase()
  .replace(/[^a-z0-9 ]+/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

function boardCreditFor(member) {
  if (!member) return null;
  const name = normalizePersonName(member.name);
  const id = member.id ? String(member.id) : '';
  return BOARD_CREDITS.find(c =>
    (id && (c.ids || []).indexOf(id) !== -1) ||
    (name && (c.names || []).some(n => normalizePersonName(n) === name))
  ) || null;
}

let articles = [];
let releases = [];
let boardMembers = BOARD.slice();
const appCache = { publishedArticles: null, allArticles: null };
let session = null;
let currentRole = null;
/* Byline variants for the signed-in user, pulled from profiles.byline_names.
   Used by articleMatchesMe() to filter the member dashboard. Empty for
   non-members and for anyone whose profile has not been configured yet. */
let currentBylineNames = [];
let activeFilter = 'all';
let searchTerm = '';
let editingId = null;
let pendingThumbnail = null;
let searchQuery = '';
let statusFilter = '';
let catFilter = '';
let confirmCb = null;
let lastFocused = null;
let articleReturnUrl = '';
let articleModalSeo = false;
let boardPhotos = {};
let boardPhotosPromise = null;
let boardMembersPromise = null;
let releasesPreviewPromise = null;
let sessionReady = Promise.resolve();
let pendingBoardUpload = null;
let boardProfileOpen = false;
let modalOpen = false;
let editingReleaseId = null;
let pendingReleaseCover = null;
let editingVideoId = null;
let pendingVideoThumb = null;
let videoThumbMode = 'auto';   // 'auto' | 'upload'
let releaseProvider = 'heyzine';
let archiveFilter = 'all';
let videoCatFilter = 'all';
let homeSort = 'recent';
let newsSubcat = 'all';
let editingMemoriamId = null;
let pendingMemoriamPhoto = null;
let draftTimer = null;
let selectedIds = new Set();
let importParsedArticle = null;
let importLastFocused = null;

/* ---------- Editor identity (sub-profile attribution) ----------
   When several people share one eb@ or staff@ login, each session needs
   a name attached to everything it saves. The name lives in
   sessionStorage so it does not survive a browser close (a shared
   device should prompt the next person). A separate localStorage flag
   suppresses the proactive prompt across tabs, so opening a second tab
   does not nag. Real enforcement is at save time: no name → no save. */
const TW_EDITOR_KEY = 'tw_editor_name';
const TW_EDITOR_PROMPT_KEY = 'tw_editor_prompted';
let editorIdentityCallback = null;

/* The admin list only needs article metadata. Bodies are fetched when an
   editor opens a row, which keeps the dashboard query small without changing
   the public article list or modal behavior. */
const ADMIN_ARTICLE_COLUMNS = 'id,title,excerpt,thumbnail,date,cat,subcat,status,author,author2,read,views,featured,updated,publish_at,photojournalist,photojournalist_2,photo_courtesy,layout_by,layout_by_2,graphics_by,credits,created_by,last_edited_by';
const ADMIN_RELEASE_COLUMNS = 'id,title,volume,issue_date,status,category,heyzine_url,cover_url,updated';
const ADMIN_VIDEO_COLUMNS = 'id,title,video_url,thumbnail_url,platform,published,description,status,sort_order,broadcasters,broadcaster_2,technicians,videojournalist,videojournalist_2,videojournalist_3,video_courtesy,video_courtesy_2,director,director_2,writer,writer_2,writer_3,animator,animator_2,editor,subcategory,orientation,updated';

/* ---------- Revision history ----------
   Every successful article save inserts a JSONB snapshot into
   article_revisions. A DB trigger keeps only the newest 20 per article.
   Restoring fills the form; it does not write to the DB — the editor must
   press Save, which is what actually creates the next revision. */
const REVISION_SNAPSHOT_FIELDS = [
  'title', 'cat', 'subcat', 'credits', 'date', 'read', 'publish_at',
  'excerpt', 'body', 'status', 'featured', 'thumbnail'
];

function twBuildRevisionSnapshot(payload) {
  const out = {};
  REVISION_SNAPSHOT_FIELDS.forEach(k => { if (k in payload) out[k] = payload[k]; });
  return out;
}

function twFormatRevisionWhen(ts) {
  if (!ts) return '—';
  const diff = Date.now() - new Date(ts).getTime();
  if (diff < 60000) return 'just now';
  const m = Math.floor(diff / 60000);
  if (m < 60) return m + 'm ago';
  const h = Math.floor(m / 60);
  if (h < 24) return h + 'h ago';
  const d = Math.floor(h / 24);
  if (d < 30) return d + 'd ago';
  return new Date(ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

async function refreshPublicArticleState() {
  const [published, all] = await Promise.all([
    Data.listPublished().catch(err => {
      console.warn('[The Work] Could not refresh published articles', err);
      return [];
    }),
    Data.listAll().catch(err => {
      console.warn('[The Work] Could not refresh all articles', err);
      return [];
    })
  ]);
  articles = Array.isArray(published) ? published : [];
  window.__allArticles = Array.isArray(all) ? all : [];
}

function safeAllArticles() {
  if (!Array.isArray(window.__allArticles)) window.__allArticles = [];
  return window.__allArticles;
}

function safePendingThumbFile() {
  if (window.__pendingThumbFile instanceof File) return window.__pendingThumbFile;
  if (window.__pendingThumbFile && typeof window.__pendingThumbFile === 'object' && typeof window.__pendingThumbFile.name === 'string') return window.__pendingThumbFile;
  window.__pendingThumbFile = null;
  return null;
}

window.__allArticles = safeAllArticles();
window.__pendingThumbFile = safePendingThumbFile();

function twDraftScope() {
  const userId = session && session.user && session.user.id;
  if (!userId) return '';
  const identity = typeof twGetEditorFromStorage === 'function' ? twGetEditorFromStorage() : '';
  const scope = identity || (typeof twNeedsEditorPicker === 'function' && twNeedsEditorPicker() ? 'unassigned' : 'account');
  return `${String(userId).replace(/[^a-zA-Z0-9_-]/g, '_')}_${String(scope).replace(/[^a-zA-Z0-9_-]/g, '_')}`;
}

function twDraftKey(id = 'new') {
  const scope = twDraftScope();
  return scope ? `tw_article_draft_${scope}_${String(id || 'new')}` : '';
}

function twCollectDraft() {
  const form = $('#articleForm');
  if (!form) return null;
  return {
    id: editingId || 'new',
    title: $('#fTitle').value.trim(),
    cat: $('#fCat').value,
    credits: collectAllCredits(),
    date: $('#fDate').value || todayISO(),
    read: $('#fRead').value.trim() || '1 min',
    publish_at: $('#fPublishAt').value || '',
    excerpt: $('#fExcerpt').value.trim(),
    body: $('#fBody').value.trim(),
    status: $('#fStatus').value,
    featured: $('#fFeatured').checked,
    thumbnail: pendingThumbnail || null,
    updated: new Date().toISOString()
  };
}

let twAutosaveLastAt = 0;
let twAutosaveTickTimer = null;
let twLastDraftKey = '';
let twLastDraftComparable = '';

function twUpdateAutosaveIndicator() {
  const el = document.getElementById('editorAutosave');
  if (!el) return;
  if (!twAutosaveLastAt) { el.textContent = ''; el.classList.remove('show'); return; }
  el.classList.add('show');
  el.textContent = 'Draft saved ' + twFormatRevisionWhen(twAutosaveLastAt);
}

function twStartAutosaveTicker() {
  if (twAutosaveTickTimer) clearInterval(twAutosaveTickTimer);
  /* Refresh the relative label every 10s while the editor is open. */
  twAutosaveTickTimer = setInterval(twUpdateAutosaveIndicator, 10000);
}

function twStopAutosaveTicker() {
  if (twAutosaveTickTimer) { clearInterval(twAutosaveTickTimer); twAutosaveTickTimer = null; }
}

function twSaveDraft() {
  const draft = twCollectDraft();
  if (typeof twNeedsEditorPicker === 'function' && twNeedsEditorPicker() && !twGetEditorFromStorage()) return;
  const key = twDraftKey(draft && draft.id);
  if (!draft || !key) return;
  const comparable = JSON.stringify({ ...draft, updated: '' });
  if (key === twLastDraftKey && comparable === twLastDraftComparable) {
    twUpdateAutosaveIndicator();
    return;
  }
  localStorage.setItem(key, JSON.stringify(draft));
  twLastDraftKey = key;
  twLastDraftComparable = comparable;
  twAutosaveLastAt = Date.now();
  twUpdateAutosaveIndicator();
}

function twLoadDraft(id = editingId || 'new') {
  try {
    const key = twDraftKey(id);
    if (!key) return null;
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch (err) {
    console.warn('[The Work] Draft parse failed', err);
    return null;
  }
}

function twClearDraft(id = editingId || 'new') {
  const key = twDraftKey(id);
  if (key) localStorage.removeItem(key);
}

function twApplyDraft(draft) {
  if (!draft || !$('#articleForm')) return;
  editingId = draft.id && draft.id !== 'new' ? draft.id : null;
  $('#fId').value = editingId || '';
  $('#fTitle').value = draft.title || '';
  $('#fCat').value = draft.cat || '';
  if (draft.credits && typeof draft.credits === 'object') {
    setCreditValues('authors', draft.credits.authors || []);
    setCreditValues('photojournalists', draft.credits.photojournalists || []);
    setCreditValues('courtesy', draft.credits.courtesy || []);
    setCreditValues('layout', draft.credits.layout || []);
    setCreditValues('graphics', draft.credits.graphics || []);
  } else {
    /* Old drafts (saved before Phase 3) still carry the flat fields.
       Fold them into the pickers so nothing is lost. */
    setCreditValues('authors', [draft.author, draft.author2].filter(Boolean));
    setCreditValues('photojournalists', [draft.photojournalist, draft.photojournalist_2].filter(Boolean));
    setCreditValues('courtesy', [draft.photo_courtesy].filter(Boolean));
    setCreditValues('layout', [draft.layout_by, draft.layout_by_2].filter(Boolean));
    setCreditValues('graphics', [draft.graphics_by].filter(Boolean));
  }
  $('#fDate').value = draft.date || todayISO();
  $('#fPublishAt').value = draft.publish_at || '';
  $('#fExcerpt').value = draft.excerpt || '';
  $('#fBody').value = draft.body || '';
  /* Read time is derived; prefer whatever the draft already had, else
     recompute from the body it just restored. */
  $('#fRead').value = draft.read || estimateReadTime(draft.body) || '';
  $('#fStatus').value = draft.status || 'published';
  $('#fFeatured').checked = !!draft.featured;
  $('#editorTitle').textContent = editingId ? 'Edit article' : 'New article';
  $('#deleteBtn').style.display = editingId ? 'inline-flex' : 'none';
  setThumbnail(draft.thumbnail || null, draft.thumbnail ? 'saved-draft.jpg' : '');
  if (typeof updateBodyMeter === 'function') updateBodyMeter();
  if (typeof updateWordMeter === 'function') updateWordMeter();
  if (typeof updateSharePreview === 'function') updateSharePreview();
  if (typeof renderNotesPanel === 'function') renderNotesPanel();
}

function twOfferDraft(id = editingId || 'new') {
  const draft = twLoadDraft(id);
  if (!draft || !$('#articleForm')) return;
  const hasCurrent = $('#fTitle').value.trim() || $('#fBody').value.trim() || $('#fExcerpt').value.trim();
  if (hasCurrent && !id) return;
  if (hasCurrent && id !== 'new' && editingId && editingId === id) return;
  twApplyDraft(draft);
  toast('Unsaved draft restored');
}

function twStartDraftTimer() {
  twStopDraftTimer();
  draftTimer = setInterval(() => {
    if (document.getElementById('articleForm')) twSaveDraft();
  }, 1800);
}

function twStopDraftTimer() {
  if (draftTimer) {
    clearInterval(draftTimer);
    draftTimer = null;
  }
}

/* Same-origin REST proxy helper. Every Supabase REST query for the
   articles table goes through /api/articles so Cloudflare's edge cache
   can absorb the repeats. Without this, every SPA page load triggered
   a fresh Supabase query - measured 127 MB/day PostgREST egress on
   Oct 4, which was 89% of total usage. */
async function rest(query) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query || {})) {
    if (v == null) continue;
    params.set(k, String(v));
  }
  /* Attach the signed-in user's JWT so the Worker can forward it to
     Supabase. The `articles_auth_read_all` RLS policy exposes drafts and
     future-scheduled articles to authenticated callers only; without
     this header every request runs as anon and is filtered down to
     publicly-visible rows, which is why the admin table never saw a
     scheduled article before. */
  const headers = { Accept: 'application/json' };
  if (sb) {
    try {
      const { data } = await sb.auth.getSession();
      const token = data && data.session && data.session.access_token;
      if (token) headers.Authorization = `Bearer ${token}`;
    } catch (_) { /* non-fatal: falls back to anon */ }
  }
  const res = await fetch('/api/articles?' + params.toString(), { headers });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error('Articles API ' + res.status + (body ? ': ' + body.slice(0, 200) : ''));
  }
  return res.json();
}

/* Authenticated article writes stay same-origin. Reads already use
   /api/articles, and routing saves through the Worker keeps browsers with
   strict privacy controls from failing on a direct Supabase write. The
   Worker forwards this JWT to Supabase, so RLS still decides whether the
   signed-in editor may write. */
async function twArticleMutation(method, id, payload) {
  if (!sb) throw new Error('Not connected');
  let retried = false;
  while (true) {
    let authData = null;
    try { authData = await sb.auth.getSession(); } catch (_) { /* use the last known session below */ }
    const token = (authData && authData.data && authData.data.session && authData.data.session.access_token)
      || (session && session.access_token)
      || '';
    if (!token) {
      twHandleExpiredSession();
      throw new Error('Your session expired. Sign in again.');
    }
    const headers = { Accept: 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (payload != null) headers['Content-Type'] = 'application/json';
    const query = id ? `?id=${encodeURIComponent('eq.' + id)}` : '';
    let response;
    try {
      response = await fetch('/api/articles' + query, {
        method,
        headers,
        body: payload == null ? undefined : JSON.stringify(payload)
      });
    } catch (err) {
      throw new Error('Article request failed. Check the connection and try again.');
    }
    if (response.status === 401 && !retried) {
      retried = true;
      if (await twTryRefreshSession()) continue;
      twHandleExpiredSession();
    }
    if (!response.ok) {
      const body = await response.text().catch(() => '');
      throw new Error('Articles API ' + response.status + (body ? ': ' + body.slice(0, 200) : ''));
    }
    if (response.status === 204) return null;
    const text = await response.text();
    if (!text) return null;
    try {
      const data = JSON.parse(text);
      return Array.isArray(data) ? (data[0] || null) : data;
    } catch (_) {
      return null;
    }
  }
}

async function twArticleBatchMutation(ids, patch) {
  if (!sb) throw new Error('Not connected');
  let retried = false;
  while (true) {
    let authData = null;
    try { authData = await sb.auth.getSession(); } catch (_) { /* use the last known session below */ }
    const token = (authData && authData.data && authData.data.session && authData.data.session.access_token)
      || (session && session.access_token)
      || '';
    if (!token) {
      twHandleExpiredSession();
      throw new Error('Your session expired. Sign in again.');
    }
    const response = await fetch('/api/articles/batch', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ ids, patch })
    });
    if (response.status === 401 && !retried) {
      retried = true;
      if (await twTryRefreshSession()) continue;
      twHandleExpiredSession();
    }
    if (!response.ok) {
      const body = await response.text().catch(() => '');
      throw new Error('Article batch API ' + response.status + (body ? ': ' + body.slice(0, 200) : ''));
    }
    return response.json().catch(() => []);
  }
}

async function twRevalidatePublicCaches(targets, storyIds) {
  if (!sb) return;
  try {
    const { data } = await sb.auth.getSession();
    const token = (data && data.session && data.session.access_token)
      || (session && session.access_token)
      || '';
    if (!token) return;
    const response = await fetch('/api/revalidate', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ targets, storyIds: storyIds || [] })
    });
    if (!response.ok) console.warn('[The Work] Public cache revalidation failed', response.status);
  } catch (err) {
    /* A write that reached Supabase must stay successful if cache cleanup fails. */
    console.warn('[The Work] Public cache revalidation failed', err);
  }
}

async function twAdminMutation(resource, method, key, payload) {
  if (!sb) throw new Error('Not connected');
  const { data } = await sb.auth.getSession();
  const token = (data && data.session && data.session.access_token)
    || (session && session.access_token)
    || '';
  if (!token) {
    twHandleExpiredSession();
    throw new Error('Your session expired. Sign in again.');
  }
  const query = new URLSearchParams({ resource });
  if (key != null) query.set('key', String(key));
  const response = await fetch('/api/admin-data?' + query.toString(), {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
      ...(payload == null ? {} : { 'Content-Type': 'application/json' })
    },
    body: payload == null ? undefined : JSON.stringify(payload)
  });
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error('Admin API ' + response.status + (body ? ': ' + body.slice(0, 200) : ''));
  }
  if (response.status === 204) return null;
  const text = await response.text();
  if (!text) return null;
  try {
    const parsed = JSON.parse(text);
    return Array.isArray(parsed) ? (parsed[0] || null) : parsed;
  } catch (_) {
    return null;
  }
}

const Data = {
  async publicResource(resource, options) {
    const fresh = !!(options && options.fresh);
    const headers = { Accept: 'application/json' };
    if (fresh && sb) {
      try {
        const { data } = await sb.auth.getSession();
        const token = data && data.session && data.session.access_token;
        if (token) headers.Authorization = `Bearer ${token}`;
      } catch (_) {}
    }
    const query = new URLSearchParams({ resource });
    if (fresh) query.set('refresh', '1');
    const response = await fetch('/api/public-data?' + query.toString(), { headers });
    if (!response.ok) throw new Error('Public data ' + response.status);
    const data = await response.json();
    return Array.isArray(data) ? data : [];
  },
  async listPublished() {
    if (appCache.publishedArticles) return appCache.publishedArticles.slice();
    if (!sb) {
      const result = JSON.parse(localStorage.getItem('tw_articles') || '[]').filter(a => a.status === 'published' && !a.deleted_at);
      appCache.publishedArticles = result;
      return result.slice();
    }
    /* `status` must stay in this list. Without it every public article has
       status === undefined, which silently broke three things that test for
       'published': the related-articles list in the modal, the view counter,
       and articleModalSeo - the flag that pushes /stories/<slug>/<id> into the
       address bar and updates the og:/canonical tags. */
    /* `select` is deliberately the same column list the direct query used.
       `status`, `deleted_at` and `publish_at` are passed as PostgREST
       filter operators (`eq.`, `is.`, `lte.`) in the query string, so the
       Worker can pass them straight through to Supabase without parsing. */
    const PUBLISHED_COLUMNS = 'id,title,excerpt,thumbnail,date,cat,subcat,status,author,author2,read,views,featured,updated,publish_at,photojournalist,photojournalist_2,photo_courtesy,layout_by,layout_by_2,graphics_by,credits';
    const nowIso = new Date().toISOString();
    let data;
    try {
      data = await rest({
        select: PUBLISHED_COLUMNS,
        status: 'eq.published',
        deleted_at: 'is.null',
        or: `(publish_at.is.null,publish_at.lte.${nowIso})`,
        order: 'date.desc.nullslast'
      });
    } catch (err) { console.error(err); return []; }
    appCache.publishedArticles = Array.isArray(data) ? data : [];
    return appCache.publishedArticles.slice();
  },
  async listAll(options) {
    const throwOnError = !!(options && options.throwOnError);
    if (appCache.allArticles) return appCache.allArticles.slice();
    if (!sb) {
      const result = JSON.parse(localStorage.getItem('tw_articles') || '[]')
        .filter(a => !a.deleted_at)
        .map(a => {
          const metadata = { ...a };
          delete metadata.body;
          return metadata;
        });
      appCache.allArticles = result;
      return result.slice();
    }
    let data;
    try {
      data = await rest({
        select: ADMIN_ARTICLE_COLUMNS,
        deleted_at: 'is.null',
        order: 'updated.desc',
        /* Cache-buster. The /api/articles proxy caches responses for 5
           minutes (cache-control: public, max-age=300) so the public
           site does not hammer Supabase. But the admin table must reflect
           saves immediately — a stale publish_at means the Scheduled
           badge never appears, and deleted rows linger. A unique `_`
           query param defeats both the browser HTTP cache and the
           Worker's Cache API entry, because both key off the full URL.
           Only the admin path (listAll) pays this cost; listPublished
           keeps its cache. */
        _: Date.now()
      });
    } catch (err) {
      console.error(err);
      if (throwOnError) throw err;
      return [];
    }
    appCache.allArticles = Array.isArray(data) ? data : [];
    return appCache.allArticles.slice();
  },
  async upsert(article) {
    if (!sb) {
      const list = JSON.parse(localStorage.getItem('tw_articles') || '[]');
      const idx = list.findIndex(x => x.id === article.id);
      if (idx >= 0) list[idx] = article; else list.unshift(article);
      localStorage.setItem('tw_articles', JSON.stringify(list));
      appCache.publishedArticles = null;
      appCache.allArticles = null;
      return article;
    }
    const data = await twArticleMutation('POST', null, article);
    appCache.publishedArticles = null;
    appCache.allArticles = null;
    return data;
  },
  async remove(id) {
    if (!sb) {
      const list = JSON.parse(localStorage.getItem('tw_articles') || '[]');
      const idx = list.findIndex(x => x.id === id);
      if (idx >= 0) list[idx].deleted_at = new Date().toISOString();
      localStorage.setItem('tw_articles', JSON.stringify(list));
      appCache.publishedArticles = null;
      appCache.allArticles = null;
      return;
    }
    await twArticleMutation('PATCH', id, { deleted_at: new Date().toISOString() });
    appCache.publishedArticles = null;
    appCache.allArticles = null;
  },
  async restore(id) {
    if (sb) twRequireRole('eb', 'dev');
    if (!sb) {
      const list = JSON.parse(localStorage.getItem('tw_articles') || '[]');
      const idx = list.findIndex(x => x.id === id);
      if (idx >= 0) delete list[idx].deleted_at;
      localStorage.setItem('tw_articles', JSON.stringify(list));
      appCache.publishedArticles = null;
      appCache.allArticles = null;
      return;
    }
    await twArticleMutation('PATCH', id, { deleted_at: null });
    appCache.publishedArticles = null;
    appCache.allArticles = null;
  },
  async hardRemove(id) {
    if (sb) twRequireRole('dev');
    if (!sb) {
      const list = JSON.parse(localStorage.getItem('tw_articles') || '[]').filter(x => x.id !== id);
      localStorage.setItem('tw_articles', JSON.stringify(list));
      appCache.publishedArticles = null;
      appCache.allArticles = null;
      return;
    }
    await twArticleMutation('DELETE', id, null);
    appCache.publishedArticles = null;
    appCache.allArticles = null;
  },
  async listBoardMembers() {
    if (!sb) return BOARD.slice();
    try {
      const data = await Data.publicResource('board-members', { fresh: location.hash.startsWith('#/admin') });
      return (data || []).map(r => ({
        id: r.id,
        name: r.name,
        role: r.role,
        program: r.program,
        group: r.member_group,
        subgroup: r.subgroup,
        initials: r.initials,
        sort_order: r.sort_order
      }));
    } catch (error) {
      /* Falling back silently to the hardcoded BOARD array loses the row ids,
         which turns every subsequent edit into an INSERT and duplicates the
         member. Say so out loud. */
      console.warn('[The Work] board_members fetch failed', error);
      toast('Could not load the EB roster — edits may duplicate members.', true);
      return BOARD.slice();
    }
  },
  async upsertBoardMember(m) {
    if (sb) twRequireRole('eb', 'dev');
    if (!sb) throw new Error('Offline');
    /* Articles and board_photos key off the member's name as a plain string,
       so a rename must rewrite those references or it orphans their photo and
       every byline/credit that mentioned the old name. */
    let oldName = null;
    if (m.id) {
      const { data: existing } = await sb.from('board_members').select('name').eq('id', m.id).maybeSingle();
      if (existing && existing.name && existing.name !== m.name) oldName = existing.name;
    }
    /* A row loaded from the hardcoded fallback has no id. If a member with the
       same name already exists in the table, adopt its id instead of inserting
       a duplicate row. */
    let resolvedId = m.id || null;
    if (!resolvedId && m.name) {
      const { data: byName } = await sb.from('board_members').select('id').eq('name', m.name).maybeSingle();
      if (byName && byName.id) resolvedId = byName.id;
    }
    const payload = {
      id: resolvedId || undefined,
      name: m.name,
      role: m.role,
      program: m.program || null,
      member_group: m.group,
      subgroup: m.subgroup || null,
      initials: m.initials || null,
      sort_order: m.sort_order || 100,
      updated: new Date().toISOString()
    };
    const data = await twAdminMutation('board-members', 'POST', null, payload);
    if (oldName) await Data.renameMemberReferences(oldName, m.name);
    if (oldName) await twRevalidatePublicCaches(['home', 'articles', 'board', 'videos']);
    return data;
  },
  async renameMemberReferences(oldName, newName) {
    if (!sb || !oldName || !newName || oldName === newName) return;

    /* --- board_photos: photo row is keyed by name. Move the key. --- */
    try {
      try {
        await twAdminMutation('board-photos', 'PATCH', oldName, { name: newName, updated: new Date().toISOString() });
      } catch (renameErr) {
        /* If `name` is a PK and RLS blocks UPDATE, fall back to delete+insert. */
        const { data: row } = await sb.from('board_photos').select('name,photo_url').eq('name', oldName).maybeSingle();
        if (row) {
          await twAdminMutation('board-photos', 'DELETE', oldName, null);
          await twAdminMutation('board-photos', 'POST', null, { name: newName, photo_url: row.photo_url, updated: new Date().toISOString() });
        }
      }
    } catch (e) { console.warn('[The Work] Photo rename failed', e); }

    /* --- articles --- */
    const articleFields = ['author', 'author2', 'photojournalist', 'photojournalist_2', 'layout_by', 'layout_by_2', 'graphics_by'];
    for (const field of articleFields) await Data._cascadeName('articles', field, oldName, newName);

    /* --- videos (some fields may hold comma-separated names) --- */
    const videoFields = ['broadcasters', 'broadcaster_2', 'technicians',
      'videojournalist', 'videojournalist_2', 'videojournalist_3',
      'director', 'director_2', 'writer', 'writer_2', 'writer_3',
      'animator', 'animator_2', 'editor'];
    for (const field of videoFields) await Data._cascadeName('videos', field, oldName, newName);

    /* Client caches hold the old name until invalidated. */
    appCache.publishedArticles = null;
    appCache.allArticles = null;
  },
  async _cascadeName(table, field, oldName, newName) {
    if (!sb) return;
    try {
      /* ilike finds the row regardless of surrounding text; the split/compare
         below then only rewrites whole-token matches, so "John Doe" inside
         "John Doe, Jane Smith" is replaced but "John Doeson" is left alone. */
      const { data: rows, error } = await sb.from(table).select('id,' + field).ilike(field, '%' + oldName + '%');
      if (error || !rows || !rows.length) return;
      for (const row of rows) {
        const raw = String(row[field] || '');
        const parts = raw.split(',').map(s => s.trim());
        let changed = false;
        for (let i = 0; i < parts.length; i++) {
          if (parts[i] === oldName) { parts[i] = newName; changed = true; }
        }
        if (changed) {
          try {
            if (table === 'articles') await twArticleMutation('PATCH', row.id, { [field]: parts.join(', ') });
            else await twAdminMutation('videos', 'PATCH', row.id, { [field]: parts.join(', ') });
          } catch (upErr) {
            console.warn('[The Work] Cascade update failed', table, field, safeErrorText(upErr));
          }
        }
      }
    } catch (e) { console.warn('[The Work] Cascade failed for ' + table + '.' + field, e); }
  },
  async removeBoardMember(id) {
    if (sb) twRequireRole('eb', 'dev');
    if (!sb) throw new Error('Offline');
    /* board_photos is keyed by name, not by member id. Delete the member row
       first to fetch the name, then drop the photo so a future member with the
       same name cannot inherit it. */
    const { data: row } = await sb.from('board_members').select('name').eq('id', id).maybeSingle();
    await twAdminMutation('board-members', 'DELETE', id, null);
    if (row && row.name) {
      await twAdminMutation('board-photos', 'DELETE', row.name, null);
    }
  },
  async listTrashed() {
    if (!sb) return JSON.parse(localStorage.getItem('tw_articles') || '[]').filter(a => a.deleted_at);
    const { data, error } = await sb.from('articles').select(ADMIN_ARTICLE_COLUMNS).not('deleted_at', 'is', null).order('deleted_at', { ascending: false });
    if (error) return [];
    return data || [];
  },
  async fetchBody(id) {
    if (!sb) {
      const list = JSON.parse(localStorage.getItem('tw_articles') || '[]');
      const found = list.find(a => a.id === id);
      return found ? (found.body || '') : '';
    }
    let rows;
    try {
      rows = await rest({ select: 'body', id: `eq.${id}`, limit: '1' });
    } catch (err) { return ''; }
    const row = Array.isArray(rows) ? rows[0] : null;
    return row ? (row.body || '') : '';
  },
  async uploadThumb(fileOrDataUrl) {
    if (!sb) {
      /* Demo mode: if it is already a data URL, just hand it back. */
      if (typeof fileOrDataUrl === 'string' && fileOrDataUrl.startsWith('data:')) {
        return fileOrDataUrl;
      }
      return await resizeImage(fileOrDataUrl, 900, 0.82);
    }
    /* Accepts either a File (freshly selected) or a data URL (cached from
       an earlier read). A data URL goes straight to a Blob with no
       FileReader pass, so the stale-file NotReadableError cannot recur. */
    let blob;
    if (typeof fileOrDataUrl === 'string' && fileOrDataUrl.startsWith('data:')) {
      const res = await fetch(fileOrDataUrl);
      blob = await res.blob();
    } else {
      blob = await resizeImageToBlob(fileOrDataUrl, 1400, 0.85);
    }
    const ext = blob.type === 'image/webp' ? 'webp' : 'jpg';
    const path = Date.now() + '-' + Math.random().toString(36).slice(2,8) + '.' + ext;

    /* Upload via our own Worker (same origin as the site) rather than hitting
       Supabase Storage directly. Browsers with strict privacy defaults -
       Brave Shields, Firefox ETP Strict, Safari ITP - classify a direct
       request to *.supabase.co as third-party and strip the Authorization
       header, which surfaces as an opaque ProgressEvent with no status.
       Proxying through the Worker makes the request same-origin, so the auth
       header arrives intact.

       Falls back to an inline data URL if the proxy is unavailable, so an
       article can still be saved. */
    try {
      /* Force a fresh session first - a stale JWT is a second, unrelated
         reason uploads can 401. */
      try { await sb.auth.getSession(); } catch (_) { /* non-fatal */ }
      const { data: { session } } = await sb.auth.getSession();
      const token = (session && session.access_token) || '';

      const res = await fetch('/api/upload-thumb?path=' + encodeURIComponent(path), {
        method: 'POST',
        headers: {
          'Authorization': token ? `Bearer ${token}` : '',
          'Content-Type': blob.type
        },
        body: blob
      });

      if (!res.ok) {
        const body = await res.text().catch(() => '');
        /* 401 from the proxy means the JWT this tab attached is no
           longer accepted upstream. The session watcher may not have
           fired yet (it polls every 20s), so nudge it here: try a
           silent refresh once, then fall through to the sign-in modal
           if it fails. Thumbnail uploads are the one flow that writes
           directly with the tab's current token, which is why this
           detection lives here rather than in the watcher. */
        if (res.status === 401) {
          const ok = await twTryRefreshSession();
          if (!ok) twHandleExpiredSession();
        }
        throw new Error('Upload ' + res.status + (body ? ': ' + body.slice(0, 200) : ''));
      }

      const { data } = sb.storage.from('thumbnails').getPublicUrl(path);
      if (data && data.publicUrl) return data.publicUrl;
      throw new Error('Upload returned no public URL.');
    } catch (err) {
      console.error('[The Work] Thumbnail upload failed:', err);
      /* Never fall back to a base64 data URL — social crawlers cannot fetch
         `data:` URLs, so any article saved that way silently loses its link
         preview on Facebook, X, and Messenger. Fail loudly so the editor
         retries instead of publishing a broken preview. */
      toast('Image upload failed. Check your connection and try again.', true);
      return '';
    }
  },
  async loadBoardPhotos() {
    if (!sb) { try { return JSON.parse(localStorage.getItem('tw_board_photos') || '{}'); } catch(e) { return {}; } }
    const map = {};
    try {
      const data = await Data.publicResource('board-photos', { fresh: location.hash.startsWith('#/admin') });
      (data || []).forEach(r => { map[r.name] = r.photo_url; });
    } catch (_) {}
    return map;
  },
  async saveBoardPhoto(name, url) {
    if (sb) twRequireRole('eb', 'dev');
    if (!sb) {
      const map = JSON.parse(localStorage.getItem('tw_board_photos') || '{}');
      map[name] = url;
      localStorage.setItem('tw_board_photos', JSON.stringify(map));
      return;
    }
    await twAdminMutation('board-photos', 'POST', null, { name, photo_url: url, updated: new Date().toISOString() });
  },
  async deleteBoardPhoto(name) {
    if (sb) twRequireRole('eb', 'dev');
    if (!sb) {
      const map = JSON.parse(localStorage.getItem('tw_board_photos') || '{}');
      delete map[name];
      localStorage.setItem('tw_board_photos', JSON.stringify(map));
      return;
    }
    await twAdminMutation('board-photos', 'DELETE', name, null);
  },
  async uploadBoardPhoto(blob) {
    if (sb) twRequireRole('eb', 'dev');
    if (!sb) {
      return await new Promise(resolve => {
        const r = new FileReader();
        r.onload = ev => resolve(ev.target.result);
        r.readAsDataURL(blob);
      });
    }
    /* Keep every browser upload on the same-origin Worker path. Direct
       Supabase Storage uploads are vulnerable to privacy extensions stripping
       the Authorization header and violate the site's upload boundary. */
    const url = await Data.uploadThumb(blob);
    if (!url) throw new Error('Board photo upload failed.');
    return url;
  },
  async listPublishedReleases() {
    if (!sb) return JSON.parse(localStorage.getItem('tw_releases') || '[]').filter(i => i.status === 'published');
    try { return await Data.publicResource('releases', { fresh: location.hash.startsWith('#/admin') }); }
    catch (_) { return []; }
  },
  async listAllReleases() {
    if (!sb) return JSON.parse(localStorage.getItem('tw_releases') || '[]');
    const { data, error } = await sb.from('issues').select(ADMIN_RELEASE_COLUMNS).order('updated',{ascending:false});
    if (error) return [];
    return data || [];
  },
  async upsertRelease(release) {
    if (sb) twRequireRole('eb', 'dev');
    if (!sb) {
      const list = JSON.parse(localStorage.getItem('tw_releases') || '[]');
      const idx = list.findIndex(x => x.id === release.id);
      if (idx >= 0) list[idx] = release; else list.unshift(release);
      localStorage.setItem('tw_releases', JSON.stringify(list));
      return release;
    }
    const data = await twAdminMutation('releases', 'POST', null, release);
    return data;
  },
  async removeRelease(id) {
    if (sb) twRequireRole('eb', 'dev');
    if (!sb) {
      const list = JSON.parse(localStorage.getItem('tw_releases') || '[]').filter(x => x.id !== id);
      localStorage.setItem('tw_releases', JSON.stringify(list));
      return;
    }
    await twAdminMutation('releases', 'DELETE', id, null);
  },
  async listAllVideos() {
    if (!sb) return JSON.parse(localStorage.getItem('tw_videos') || '[]');
    const { data, error } = await sb.from('videos').select(ADMIN_VIDEO_COLUMNS).order('sort_order',{ascending:true});
    if (error) return [];
    return data || [];
  },
  async listVideos() {
    if (!sb) return JSON.parse(localStorage.getItem('tw_videos') || '[]').filter(v => v.status === 'published');
    try { return await Data.publicResource('videos', { fresh: location.hash.startsWith('#/admin') }); }
    catch (_) { return []; }
  },
  async upsertVideo(video) {
    if (!sb) {
      const list = JSON.parse(localStorage.getItem('tw_videos') || '[]');
      const idx = list.findIndex(x => x.id === video.id);
      if (idx >= 0) list[idx] = video; else list.unshift(video);
      localStorage.setItem('tw_videos', JSON.stringify(list));
      return video;
    }
    const data = await twAdminMutation('videos', 'POST', null, video);
    return data;
  },
  async removeVideo(id) {
    if (!sb) {
      const list = JSON.parse(localStorage.getItem('tw_videos') || '[]').filter(x => x.id !== id);
      localStorage.setItem('tw_videos', JSON.stringify(list));
      return;
    }
    await twAdminMutation('videos', 'DELETE', id, null);
  },
  async listMemoriam() {
    if (!sb) return JSON.parse(localStorage.getItem('tw_memoriam') || '[]');
    try { return await Data.publicResource('memoriam', { fresh: location.hash.startsWith('#/admin') }); }
    catch (_) { return []; }
  },
  async upsertMemoriam(item) {
    if (sb) twRequireRole('eb', 'dev');
    if (!sb) {
      const list = JSON.parse(localStorage.getItem('tw_memoriam') || '[]');
      const idx = list.findIndex(x => x.id === item.id);
      if (idx >= 0) list[idx] = item; else list.unshift(item);
      localStorage.setItem('tw_memoriam', JSON.stringify(list));
      return item;
    }
    const data = await twAdminMutation('memoriam', 'POST', null, item);
    return data;
  },
  async removeMemoriam(id) {
    if (sb) twRequireRole('eb', 'dev');
    if (!sb) {
      const list = JSON.parse(localStorage.getItem('tw_memoriam') || '[]').filter(x => x.id !== id);
      localStorage.setItem('tw_memoriam', JSON.stringify(list));
      return;
    }
    await twAdminMutation('memoriam', 'DELETE', id, null);
  }
};

function ensureBoardMembers() {
  if (!boardMembersPromise) {
    boardMembersPromise = Data.listBoardMembers().then(loaded => {
      if (Array.isArray(loaded) && loaded.length) boardMembers = loaded;
      populateBoardNames();
      if ($('#view-board')?.classList.contains('active')) renderBoard();
      if ($('#panel-board')?.classList.contains('active')) renderBoardAdmin();
      if ($('#panel-roster')?.classList.contains('active')) renderRosterAdmin();
      return boardMembers;
    }).catch(err => {
      boardMembersPromise = null;
      console.warn('[The Work] Could not load board members', err);
      return boardMembers;
    });
  }
  return boardMembersPromise;
}

function ensureBoardPhotos() {
  if (!boardPhotosPromise) {
    boardPhotosPromise = Data.loadBoardPhotos().then(map => {
      boardPhotos = map || {};
      if ($('#view-board').classList.contains('active')) renderBoard();
      const boardPanel = $('#panel-board');
      if (boardPanel && boardPanel.classList.contains('active')) renderBoardAdmin();
    }).catch(err => {
      boardPhotosPromise = null;
      console.warn('[The Work] Could not load board photos', err);
    });
  }
  return boardPhotosPromise;
}

function ensureReleasesPreview() {
  if (!releasesPreviewPromise) {
    releasesPreviewPromise = renderReleasesPreview().catch(err => {
      releasesPreviewPromise = null;
      console.warn('[The Work] Could not load releases preview', err);
    });
  }
  return releasesPreviewPromise;
}

async function getSession() {
  if (!sb) return null;
  const { data } = await sb.auth.getSession();
  return data.session;
}
async function signIn(email, password) {
  if (!sb) return { ok: false, error: 'Connection error. Reload the page.' };
  const { data, error } = await sb.auth.signInWithPassword({ email, password });
  if (error) return { ok: false, error: error.message };
  return { ok: true, session: data.session };
}
async function signOut() {
  if (!sb) return;
  await sb.auth.signOut();
}

/* ---------- Session expiry resilience ----------
   Supabase's own client refreshes tokens silently, but it can fail: the
   network drops mid-refresh, the device is asleep for hours, or the
   project revokes the token. When that happens the session dies without
   warning and the next save 401s. The helpers below surface it early
   and give the editor a way back without losing the article they have
   open.

   The autosave in twSaveDraft() already keeps the current form on this
   device, so nothing is actually lost when the session expires. What
   these helpers add is (a) warning before it happens, (b) a silent
   refresh attempt, (c) a re-login modal that returns to the same admin
   panel instead of dumping the editor on the dashboard, and (d) a
   cleanup of stale drafts on sign-out so a shared machine doesn't leak
   the previous writer's work. */

let twSessionWatchTimer = null;
let twSessionWarningEl = null;
/* Where to send the browser after a successful re-login. Set when the
   login modal is opened from the session watcher; cleared by the login
   handler so a normal Sign In still lands on the dashboard. */
let twLoginReturnHash = '';

function twShowSessionWarning(secondsLeft) {
  if (!twSessionWarningEl) {
    twSessionWarningEl = document.createElement('div');
    twSessionWarningEl.id = 'twSessionWarning';
    twSessionWarningEl.className = 'tw-session-warning';
    twSessionWarningEl.setAttribute('role', 'status');
    twSessionWarningEl.setAttribute('aria-live', 'polite');
    document.body.appendChild(twSessionWarningEl);
  }
  twSessionWarningEl.textContent = 'Session expires in ' + Math.max(0, Math.round(secondsLeft)) + 's — saving your draft…';
  twSessionWarningEl.classList.add('show');
}

function twHideSessionWarning() {
  if (twSessionWarningEl) twSessionWarningEl.classList.remove('show');
}

async function twTryRefreshSession() {
  if (!sb) return false;
  try {
    const { data, error } = await sb.auth.refreshSession();
    if (error || !data || !data.session) return false;
    session = data.session;
    updateAuthUI();
    return true;
  } catch (e) {
    return false;
  }
}

/* Called when the token is truly dead and a silent refresh has already
   failed. Saves the current draft, opens the login overlay, and — via
   the login handler's twLoginReturnHash — returns to the same admin
   panel after a successful sign-in. */
function twHandleExpiredSession() {
  twHideSessionWarning();
  if (document.getElementById('articleForm') && document.getElementById('fBody')) {
    try { twSaveDraft(); } catch (e) { /* non-fatal */ }
  }
  twLoginReturnHash = location.hash || '#/admin';
  const el = document.getElementById('loginError');
  if (el) {
    el.textContent = 'Your session expired. Sign in again — your draft is saved on this device.';
    el.classList.add('show');
  }
  const loginOverlay = document.getElementById('loginOverlay');
  if (loginOverlay && !loginOverlay.classList.contains('open')) {
    loginOverlay.classList.add('open');
    setTimeout(() => {
      const emailField = document.getElementById('loginEmail');
      if (emailField) emailField.focus();
    }, 80);
  }
}

async function twCheckSession() {
  if (!session || !session.expires_at) { twHideSessionWarning(); return; }
  const secondsLeft = session.expires_at - Math.floor(Date.now() / 1000);

  /* Expired and refresh already failed (onAuthStateChange would have
     fired SIGNED_OUT by then). Bounce to re-login. */
  if (secondsLeft <= 0) {
    const refreshed = await twTryRefreshSession();
    if (!refreshed) twHandleExpiredSession();
    return;
  }
  /* Close to expiry: warn once and try a proactive refresh. On success,
     the new token is installed on `session` and the warning hides on
     the next tick. */
  if (secondsLeft <= 120) {
    twShowSessionWarning(secondsLeft);
    if (secondsLeft <= 60) {
      const refreshed = await twTryRefreshSession();
      if (refreshed) twHideSessionWarning();
    }
    return;
  }
  twHideSessionWarning();
}

/* Local-only escape hatch for testing the session watcher from DevTools.
   Normal visitors never receive this global. */
if (typeof window !== 'undefined' &&
    (location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
  window.__twSession = {
    get: () => session,
    expireIn: (seconds) => {
      if (!session) return false;
      session.expires_at = Math.floor(Date.now() / 1000) + Number(seconds || 0);
      if (typeof twCheckSession === 'function') twCheckSession();
      return true;
    },
    check: () => (typeof twCheckSession === 'function' ? twCheckSession() : null)
  };
}

function twStartSessionWatcher() {
  if (twSessionWatchTimer) clearInterval(twSessionWatchTimer);
  /* 20s cadence: fine-grained enough to catch the 60s threshold, cheap
     enough to not matter. */
  twSessionWatchTimer = setInterval(twCheckSession, 20000);
  twCheckSession();
}

/* Clear every scoped or legacy draft saved to this device. Called on sign-out
   and auth expiry so a shared machine does not hand the next writer the
   previous one's unsaved work. */
function twClearAllDrafts() {
  try {
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.indexOf('tw_article_draft_') === 0) keys.push(k);
    }
    keys.forEach(k => localStorage.removeItem(k));
  } catch (e) { /* private mode / quota — non-fatal */ }
}

function twClearPrivateArticleState() {
  appCache.allArticles = null;
  window.__allArticles = [];
  selectedIds.clear();
}

// ---------- Role-based access ----------
const ROLE_LABELS = { dev: 'Developer', eb: 'Editorial Board', member: 'Member' };

const ROLE_PERMISSIONS = {
  articles:    { dev: 'Full',      eb: 'Full',      member: 'Full' },
  videos:      { dev: 'Full',      eb: 'Full',      member: 'Full' },
  releases:    { dev: 'Full',      eb: 'Full',      member: '—' },
  memoriam:    { dev: 'Full',      eb: 'Full',      member: '—' },
  boardPhotos: { dev: 'Full',      eb: 'Full',      member: '—' },
  ebRoster:    { dev: 'Full',      eb: 'Full',      member: '—' },
  trash:       { dev: 'Full',      eb: 'Restore',   member: 'Hidden' },
  purge:       { dev: 'Yes',       eb: 'No',        member: 'No' },
  settings:    { dev: 'Full',      eb: 'Full',      member: 'Full' },
  users:       { dev: 'Full',      eb: 'Full',      member: '—' }
};

function twRoleAllowed(...roles) {
  return !sb || roles.includes(currentRole);
}

function twRequireRole(...roles) {
  if (!twRoleAllowed(...roles)) throw new Error('This action requires ' + roles.join(' or ') + ' access.');
}

async function loadRole() {
  if (!sb) { currentRole = null; currentBylineNames = []; return; }
  if (!session || !session.user) { currentRole = null; currentBylineNames = []; return; }
  try {
    const { data, error } = await sb.from('profiles')
      .select('role,byline_names')
      .eq('id', session.user.id)
      .single();
    if (error || !data) {
      currentRole = 'member';
      currentBylineNames = [];
    } else {
      currentRole = data.role || 'member';
      currentBylineNames = Array.isArray(data.byline_names)
        ? data.byline_names.map(String).filter(Boolean)
        : [];
    }
  } catch (e) {
    currentRole = 'member';
    currentBylineNames = [];
  }
  applyRoleUI();
}

function canAccess(panel) {
  const r = currentRole || 'member';
  if (r === 'dev') return true;
  if (panel === 'releases' || panel === 'memoriam' || panel === 'board' || panel === 'roster') return r === 'eb';
  if (panel === 'trash') return r === 'eb';
  if (panel === 'users') return r === 'eb'; // dev + eb; role changes are blocked by a DB trigger
  return true; // dashboard, articles, new, videos, settings, permissions
}

function applyRoleUI() {
  const r = currentRole;
  // Sidebar
  document.querySelectorAll('.admin-nav button[data-panel]').forEach(btn => {
    const p = btn.dataset.panel;
    if (p === 'back') return;
    btn.style.display = canAccess(p) ? '' : 'none';
  });
  // Purge buttons in trash (only dev)
  document.querySelectorAll('[data-trash-purge]').forEach(btn => {
    btn.style.display = (r === 'dev') ? '' : 'none';
  });
  // Role badge in settings
  const roleEl = document.getElementById('acRole');
  if (roleEl) roleEl.textContent = ROLE_LABELS[r] || r || '—';
}

function safeErrorText(err) {
  if (!err) return 'Unknown error';
  if (typeof err === 'string') return err;
  if (err && typeof err === 'object') {
    const direct = err.message || err.error?.message || err.target?.error?.message;
    if (typeof direct === 'string' && direct.trim() && direct !== '[object ProgressEvent]' && direct !== '[object Event]') return direct;
    if (typeof err.type === 'string' && err.type.trim()) return err.type;
    const stringVal = String(err);
    if (stringVal && stringVal !== '[object Object]' && stringVal !== '[object ProgressEvent]' && stringVal !== '[object Event]') return stringVal;
    if (err.name) return err.name;
  }
  return 'Request failed';
}

function toast(msg, isError) {
  $('#toastText').textContent = msg;
  const live = $('#adminLiveStatus');
  if (live && document.getElementById('view-admin')?.classList.contains('active')) live.textContent = msg;
  $('#toast').classList.toggle('error', !!isError);
  $('#toast').classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => $('#toast').classList.remove('show'), 3200);
}

/* ---------- Safe article import ----------
   Imported files and pasted text stay as plain text/markdown. The preview uses
   renderArticleBody(), which escapes content before applying the editor's small
   markdown subset, so pasted HTML is displayed as text rather than executed. */
function parseImportedArticle(source) {
  const normalized = String(source || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  while (lines.length && !lines[0].trim()) lines.shift();
  if (!lines.length) return null;

  const first = lines.shift().trim();
  const heading = first.match(/^#\s+(.+)$/);
  const title = (heading ? heading[1] : first).trim();
  while (lines.length && !lines[0].trim()) lines.shift();

  let excerpt = '';
  const excerptMatch = lines.length ? lines[0].trim().match(/^Excerpt:\s*(.*)$/i) : null;
  if (excerptMatch) {
    excerpt = excerptMatch[1].trim();
    lines.shift();
    while (lines.length && !lines[0].trim()) lines.shift();
  }

  return {
    title: title.slice(0, 160),
    excerpt: excerpt.slice(0, 280),
    body: lines.join('\n').trim()
  };
}

function setImportStatus(message, state) {
  const el = document.getElementById('importStatus');
  if (!el) return;
  el.textContent = message;
  el.className = 'import-status' + (state ? ' is-' + state : '');
}

function renderImportPreview(parsed) {
  const preview = document.getElementById('importPreview');
  const apply = document.getElementById('importApplyBtn');
  if (!preview || !apply) return;
  importParsedArticle = parsed;
  if (!parsed) {
    preview.hidden = true;
    apply.disabled = true;
    setImportStatus('Paste text or choose a supported file to see a preview.');
    return;
  }
  document.getElementById('importPreviewTitle').textContent = parsed.title || 'Untitled story';
  document.getElementById('importPreviewExcerpt').textContent = parsed.excerpt || '';
  document.getElementById('importPreviewBody').innerHTML = parsed.body ? renderArticleBody(parsed.body) : '';
  preview.hidden = false;
  apply.disabled = !parsed.title;
  setImportStatus(parsed.body ? 'Preview ready. Check the imported text before applying it.' : 'Title found, but the body is empty. You can add the body after applying the import.', 'ready');
}

function resetImportDialog() {
  const text = document.getElementById('importArticleText');
  const file = document.getElementById('importArticleFile');
  const name = document.getElementById('importFileName');
  if (text) text.value = '';
  if (file) file.value = '';
  if (name) name.textContent = 'No file selected';
  renderImportPreview(null);
}

function openImportArticle() {
  const overlay = document.getElementById('importOverlay');
  if (!overlay) return;
  importLastFocused = document.activeElement;
  resetImportDialog();
  overlay.classList.add('open');
  lockScroll();
  setTimeout(() => document.getElementById('importArticleText')?.focus(), 60);
}

function closeImportArticle(restoreFocus = true) {
  const overlay = document.getElementById('importOverlay');
  if (!overlay) return;
  overlay.classList.remove('open');
  unlockScroll();
  if (restoreFocus && importLastFocused && typeof importLastFocused.focus === 'function') importLastFocused.focus();
  importLastFocused = null;
}

function importHasActiveDraft() {
  const panel = document.getElementById('panel-new');
  const formHasContent = panel && panel.classList.contains('active') &&
    ['fTitle', 'fExcerpt', 'fBody'].some(id => (document.getElementById(id)?.value || '').trim());
  if (formHasContent) return true;
  const draft = twLoadDraft(editingId || 'new');
  return !!(draft && [draft.title, draft.excerpt, draft.body].some(value => String(value || '').trim()));
}

function applyImportedArticle() {
  const parsed = importParsedArticle;
  if (!parsed) return;
  const apply = () => {
    if (!document.getElementById('panel-new')?.classList.contains('active')) setPanel('new');
    document.getElementById('fTitle').value = parsed.title;
    document.getElementById('fExcerpt').value = parsed.excerpt;
    document.getElementById('fBody').value = parsed.body;
    document.getElementById('fBody').dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('fTitle').dispatchEvent(new Event('input', { bubbles: true }));
    twSaveDraft();
    closeImportArticle(false);
    toast('Import applied to the article form');
    setTimeout(() => document.getElementById('fTitle')?.focus(), 60);
  };
  if (importHasActiveDraft()) {
    openConfirm('Replace current draft?', 'Applying this import will replace the current title, excerpt, and body in the article form. Other fields will stay as they are.', apply, {
      okLabel: 'Replace draft',
      cancelLabel: 'Keep draft',
      okClass: 'btn-danger'
    });
    return;
  }
  apply();
}

document.addEventListener('click', e => {
  if (e.target.closest('[data-import-article]')) { openImportArticle(); return; }
  if (e.target.closest('#importClose, #importCancelBtn')) { closeImportArticle(); return; }
  if (e.target.closest('#importApplyBtn')) { applyImportedArticle(); return; }
});

document.getElementById('importArticleText')?.addEventListener('input', e => {
  const raw = e.target.value;
  const file = document.getElementById('importArticleFile');
  const name = document.getElementById('importFileName');
  if (file && file.value) file.value = '';
  if (name) name.textContent = raw.trim() ? 'Pasted text' : 'No file selected';
  if (!raw.trim()) { renderImportPreview(null); return; }
  renderImportPreview(parseImportedArticle(raw));
});

document.getElementById('importArticleFile')?.addEventListener('change', e => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  if (!/\.(?:md|markdown|txt)$/i.test(file.name || '')) {
    renderImportPreview(null);
    document.getElementById('importFileName').textContent = 'No file selected';
    setImportStatus('That file type is not supported. Choose a .md, .markdown, or .txt file.', 'error');
    e.target.value = '';
    return;
  }
  renderImportPreview(null);
  setImportStatus('Reading ' + file.name + '…', 'loading');
  const reader = new FileReader();
  reader.onload = event => {
    const text = String(event.target.result || '');
    document.getElementById('importArticleText').value = text;
    document.getElementById('importFileName').textContent = file.name;
    if (!text.trim()) {
      renderImportPreview(null);
      setImportStatus('The selected file is empty. Choose another file or paste article text.', 'error');
      return;
    }
    renderImportPreview(parseImportedArticle(text));
  };
  reader.onerror = () => {
    renderImportPreview(null);
    setImportStatus('Could not read that file. Try choosing it again or paste the text instead.', 'error');
  };
  reader.readAsText(file);
});

document.getElementById('importOverlay')?.addEventListener('click', e => {
  if (e.target === document.getElementById('importOverlay')) closeImportArticle();
});
function resizeImageToBlob(file, maxW, quality) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = e => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, (maxW || 1400) / img.width);
        const w = Math.round(img.width * scale);
        const h = Math.round(img.height * scale);
        const c = document.createElement('canvas');
        c.width = w; c.height = h;
        c.getContext('2d').drawImage(img, 0, 0, w, h);
        c.toBlob(blob => {
          if (!blob) { reject(new Error('Could not encode image')); return; }
          if (blob.type === 'image/webp' || blob.type === 'image/jpeg') {
            resolve(blob);
          } else {
            c.toBlob(b => resolve(b || blob), 'image/jpeg', quality || 0.85);
          }
        }, 'image/webp', quality || 0.85);
      };
      img.onerror = reject;
      img.src = e.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function resizeImage(file, maxW, quality) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = e => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, (maxW||900)/img.width);
        const w = Math.round(img.width*scale), h = Math.round(img.height*scale);
        const c = document.createElement('canvas');
        c.width=w; c.height=h;
        c.getContext('2d').drawImage(img,0,0,w,h);
        resolve(c.toDataURL('image/jpeg', quality||0.82));
      };
      img.onerror = reject;
      img.src = e.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}
/* Options:
     okLabel / cancelLabel — button text (default: "Confirm" / "Cancel")
     okClass               — full btn class for the OK button
                             (default: "btn-danger"; pass "btn-primary"
                             for non-destructive actions). */
function openConfirm(title, msg, cb, opts) {
  opts = opts || {};
  $('#confirmTitle').textContent = title;
  $('#confirmMsg').textContent = msg;
  confirmCb = cb;
  const okBtn = $('#confirmOk');
  const cancelBtn = $('#confirmCancel');
  if (okBtn) {
    okBtn.textContent = opts.okLabel || 'Confirm';
    okBtn.className = 'btn ' + (opts.okClass || 'btn-danger');
  }
  if (cancelBtn) cancelBtn.textContent = opts.cancelLabel || 'Cancel';
  $('#confirmOverlay').classList.add('open');
  setTimeout(() => $('#confirmCancel')?.focus(), 0);
}
function closeConfirm() { $('#confirmOverlay').classList.remove('open'); confirmCb = null; }
$('#confirmCancel').addEventListener('click', closeConfirm);
$('#confirmOverlay').addEventListener('click', e => { if (e.target === $('#confirmOverlay')) closeConfirm(); });
$('#confirmOk').addEventListener('click', () => { if (confirmCb) confirmCb(); closeConfirm(); });

/* The head ships prefers-color-scheme variants of theme-color. Once the user
   picks a theme by hand the OS preference is no longer the source of truth, so
   append a media-less meta - last in <head> wins - and keep it updated. */
function syncThemeColor(t) {
  let m = document.getElementById('themeColorMeta');
  if (!m) {
    m = document.createElement('meta');
    m.id = 'themeColorMeta';
    document.head.appendChild(m);
  }
  m.removeAttribute('media');
  m.setAttribute('name', 'theme-color');
  m.setAttribute('content', t === 'dark' ? '#0D0720' : '#FAF8FF');
}

function applyTheme(t) {
  document.documentElement.setAttribute('data-theme', t);
  $('#iconSun').style.display = t==='dark'?'none':'block';
  $('#iconMoon').style.display = t==='dark'?'block':'none';
  syncThemeColor(t);
  try { localStorage.setItem('tw_theme', t); } catch(e){}
}
$('#themeToggle').addEventListener('click', () => {
  const cur = document.documentElement.getAttribute('data-theme');
  applyTheme(cur === 'dark' ? 'light' : 'dark');
});
(function initSortToggle(){
  const sortStrip = document.querySelector('.sort-strip');
  const btn = document.getElementById('sortToggle');
  if (!sortStrip || !btn) return;
  const saved = localStorage.getItem('tw_sort_visible');
  const visible = saved === null ? true : saved === '1';
  sortStrip.style.display = visible ? '' : 'none';
  btn.style.opacity = visible ? '1' : '0.5';
  btn.addEventListener('click', () => {
    const isVisible = sortStrip.style.display !== 'none';
    sortStrip.style.display = isVisible ? 'none' : '';
    btn.style.opacity = isVisible ? '0.5' : '1';
    try { localStorage.setItem('tw_sort_visible', isVisible ? '0' : '1'); } catch(e) {}
  });
})();
/* Single owner of the mobile menu so the burger, the links and the router can
   never disagree about its state - or about the scroll lock that goes with it. */
function setNavMenu(open) {
  const nav = $('#navSections');
  const burger = $('#burger');
  if (!nav) return;
  if (nav.classList.contains('open') === open) return;
  nav.classList.toggle('open', open);
  if (burger) burger.setAttribute('aria-expanded', String(open));
  if (open) lockScroll(); else unlockScroll();
}
$('#burger').addEventListener('click', () => {
  setNavMenu(!$('#navSections').classList.contains('open'));
});
$('#navSections').addEventListener('click', e => {
  if (e.target.tagName === 'A') setNavMenu(false);
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && $('#navSections')?.classList.contains('open')) setNavMenu(false);
});
const navDesktopQuery = window.matchMedia('(min-width:1141px)');
const closeNavOnDesktop = e => { if (e.matches) setNavMenu(false); };
if (navDesktopQuery.addEventListener) navDesktopQuery.addEventListener('change', closeNavOnDesktop);
else if (navDesktopQuery.addListener) navDesktopQuery.addListener(closeNavOnDesktop);
window.addEventListener('scroll', () => {
  $('#nav').classList.toggle('stuck', window.scrollY > 6);
  const h = document.documentElement.scrollHeight - window.innerHeight;
  $('#progress').style.width = h > 0 ? (window.scrollY/h*100)+'%' : '0';
}, { passive: true });

function updateAuthUI() {
  const logged = !!session;
  $('#loginBtn').style.display = logged ? 'none' : 'inline-flex';
  $('#logoutBtn').style.display = logged ? 'inline-flex' : 'none';
  $('#userChip').style.display = logged ? 'inline-flex' : 'none';
  if (logged) {
    const email = session.user?.email || session.email || 'admin';
    $('#userName').textContent = email.split('@')[0];
    $('#userAvatar').textContent = email.charAt(0).toUpperCase();
    if ($('#acWho')) $('#acWho').textContent = email;
  }
}
$('#loginBtn').addEventListener('click', () => {
  $('#loginError').classList.remove('show');
  $('#loginForm').reset();
  $('#loginOverlay').classList.add('open');
  setTimeout(() => $('#loginEmail').focus(), 80);
});
$('#loginClose').addEventListener('click', () => $('#loginOverlay').classList.remove('open'));
$('#loginOverlay').addEventListener('click', e => { if (e.target === $('#loginOverlay')) $('#loginOverlay').classList.remove('open'); });
$('#loginForm').addEventListener('submit', async e => {
  e.preventDefault();
  $('#loginError').classList.remove('show');
  const btn = e.target.querySelector('button[type=submit]');
  btn.disabled = true; btn.textContent = 'Signing in…';
  try {
    const r = await signIn($('#loginEmail').value.trim(), $('#loginPw').value);
    if (!r.ok) {
      const el = $('#loginError');
      el.textContent = r.error;
      el.classList.add('show');
      return;
    }
    session = r.session;
    $('#loginOverlay').classList.remove('open');
    updateAuthUI();
    await loadRole();
    /* Restart the expiry watcher against the fresh token. */
    twStartSessionWatcher();
    /* If the login was opened by the session watcher, land back on the
       panel the editor was working on. Normal Sign In still goes to the
       dashboard. */
    if (twLoginReturnHash) {
      const target = twLoginReturnHash;
      twLoginReturnHash = '';
      location.hash = target;
      toast('Signed in — back to your draft');
    } else {
      location.hash = '#/admin';
      toast('Welcome back');
    }
  } finally {
    btn.disabled = false; btn.textContent = 'Sign In';
  }
});

/* ---------- Editor identity helpers ---------- */

function twGetEditorFromStorage() {
  try { return sessionStorage.getItem(TW_EDITOR_KEY) || ''; } catch (e) { return ''; }
}

function twSetEditorInStorage(name) {
  try { sessionStorage.setItem(TW_EDITOR_KEY, String(name || '').trim()); } catch (e) {}
}

function twClearEditorIdentity() {
  try { sessionStorage.removeItem(TW_EDITOR_KEY); } catch (e) {}
  try { localStorage.removeItem(TW_EDITOR_PROMPT_KEY); } catch (e) {}
}

/* Whether the signed-in user needs to pick a name. Dev accounts and
   individual accounts (anyone with profiles.byline_names set) skip the
   picker entirely. Only shared eb/staff logins go through it. */
function twNeedsEditorPicker() {
  if (currentRole === 'dev') return false;
  if (Array.isArray(currentBylineNames) && currentBylineNames.length > 0) return false;
  return true;
}

/* The name that should be recorded on a save. For dev and individual
   accounts this resolves automatically; for shared accounts it is
   whatever the current session has picked, or empty. */
function twGetEffectiveEditor() {
  if (currentRole === 'dev') {
    return (session && session.user && session.user.email) || 'Developer';
  }
  if (Array.isArray(currentBylineNames) && currentBylineNames.length > 0) {
    return currentBylineNames[0];
  }
  return twGetEditorFromStorage();
}

function twCloseEditorIdentityModal() {
  const el = document.getElementById('editorIdentityOverlay');
  if (el) el.classList.remove('open');
  unlockScroll();
}

async function twShowEditorIdentityModal(callback) {
  await ensureBoardMembers();
  const overlay = document.getElementById('editorIdentityOverlay');
  const select = document.getElementById('editorIdentitySelect');
  if (!overlay || !select) return;
  editorIdentityCallback = typeof callback === 'function' ? callback : null;
  const err = document.getElementById('editorIdentityError');
  if (err) err.classList.remove('show');
  const manual = document.getElementById('editorIdentityManual');
  if (manual) manual.value = '';
  /* The dropdown is populated fresh from board_members, so a roster edit
     shows up on the next prompt without a rebuild. */
  const opts = (Array.isArray(boardMembers) ? boardMembers : [])
    .filter(m => m && m.name)
    .map(m => `<option value="${esc(m.name)}">${esc(m.name)}${m.role ? ' — ' + esc(m.role) : ''}</option>`)
    .join('');
  select.innerHTML = '<option value="">Choose…</option>' + opts;
  select.value = '';
  overlay.classList.add('open');
  lockScroll();
  setTimeout(() => select.focus(), 80);
}

function twRenderIdentityChip() {
  const chip = document.getElementById('adminIdentity');
  const nameEl = document.getElementById('adminIdentityName');
  if (!chip || !nameEl) return;
  /* Dev sees the chip too, with their email — useful context but no
     Switch button since there's nothing to switch to. */
  const name = twGetEffectiveEditor();
  if (!name) { chip.hidden = true; return; }
  chip.hidden = false;
  nameEl.textContent = name;
  const btn = document.getElementById('adminIdentityBtn');
  if (btn) btn.title = currentRole === 'dev' ? 'Signed in as developer' : 'Switch user';
}

function twRefreshMemberDashboard() {
  if (currentRole === 'member' && document.getElementById('panel-dashboard')?.classList.contains('active')) {
    renderAdmin();
  }
}

/* Shown proactively when the admin panel opens. Suppressed by a
   localStorage flag so a second tab does not nag — save-time enforcement
   in the article form is the actual gate. */
function twMaybePromptEditorIdentity() {
  if (!twNeedsEditorPicker()) return;
  if (twGetEditorFromStorage()) { twRenderIdentityChip(); return; }
  try {
    if (localStorage.getItem(TW_EDITOR_PROMPT_KEY) === '1') return;
    localStorage.setItem(TW_EDITOR_PROMPT_KEY, '1');
  } catch (e) {}
  twShowEditorIdentityModal((name) => {
    if (name) {
      twSetEditorInStorage(name);
      twRenderIdentityChip();
      twRefreshMemberDashboard();
      toast('Signed as ' + name);
    }
  });
}

/* Modal buttons. Wired once at load. */
(function initEditorIdentityModal() {
  const overlay = document.getElementById('editorIdentityOverlay');
  const save = document.getElementById('editorIdentitySave');
  const cancel = document.getElementById('editorIdentityCancel');
  const select = document.getElementById('editorIdentitySelect');
  const manual = document.getElementById('editorIdentityManual');
  if (!overlay || !save || !cancel) return;

  function commit() {
    const typed = manual ? manual.value.trim() : '';
    const picked = select ? select.value.trim() : '';
    const name = typed || picked;
    if (!name) {
      const err = document.getElementById('editorIdentityError');
      if (err) {
        err.textContent = 'Please pick or type a name.';
        err.classList.add('show');
      }
      return;
    }
    twCloseEditorIdentityModal();
    const cb = editorIdentityCallback;
    editorIdentityCallback = null;
    if (cb) cb(name);
  }

  function bail() {
    twCloseEditorIdentityModal();
    const cb = editorIdentityCallback;
    editorIdentityCallback = null;
    if (cb) cb('');
  }

  save.addEventListener('click', commit);
  cancel.addEventListener('click', bail);
  overlay.addEventListener('click', e => { if (e.target === overlay) bail(); });
  if (manual) {
    manual.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); commit(); } });
  }
  if (select) {
    select.addEventListener('change', () => {
      if (select.value && manual) manual.value = '';
      const err = document.getElementById('editorIdentityError');
      if (err) err.classList.remove('show');
    });
  }
})();

/* Sidebar chip: click reopens the picker. Dev sees the chip but the click
   is a no-op (nothing to switch). */
document.getElementById('adminIdentityBtn')?.addEventListener('click', () => {
  if (currentRole === 'dev') return;
  twShowEditorIdentityModal((name) => {
    if (name) {
      twSetEditorInStorage(name);
      twRenderIdentityChip();
      twRefreshMemberDashboard();
      toast('Switched to ' + name);
    }
  });
});

/* ---------- Revision history ---------- */

function twUpdateHistoryButton() {
  const btn = document.getElementById('historyBtn');
  if (!btn) return;
  /* Only meaningful for an already-saved article (has a real id). */
  btn.style.display = editingId ? '' : 'none';
}

/* ---------- Notes on drafts ---------- */
const twNotesCache = { byArticleId: {}, at: {} };
const TW_NOTES_TTL = 30000;

async function twLoadNotes(articleId) {
  if (!sb || !articleId) return [];
  const now = Date.now();
  const cached = twNotesCache.byArticleId[articleId];
  if (cached && now - (twNotesCache.at[articleId] || 0) < TW_NOTES_TTL) return cached;
  const { data, error } = await sb.from('article_notes')
    .select('id,author_id,author_email,body,created_at')
    .eq('article_id', articleId)
    .order('created_at', { ascending: true })
    .limit(200);
  if (error) { console.warn('[The Work] Could not load notes', error); return []; }
  const list = Array.isArray(data) ? data : [];
  twNotesCache.byArticleId[articleId] = list;
  twNotesCache.at[articleId] = now;
  return list;
}

function twInvalidateNotesCache(articleId) {
  if (!articleId) return;
  delete twNotesCache.byArticleId[articleId];
  delete twNotesCache.at[articleId];
}

function twEscapeNoteBody(text) {
  return esc(String(text || '')).replace(/\n/g, '<br>');
}

async function renderNotesPanel() {
  const panel = document.getElementById('notesPanel');
  const listEl = document.getElementById('notesList');
  const countEl = document.getElementById('notesCount');
  if (!panel || !listEl) return;
  if (!editingId) {
    panel.hidden = true;
    listEl.innerHTML = '';
    if (countEl) countEl.textContent = '· 0';
    return;
  }
  panel.hidden = false;
  listEl.innerHTML = '<div class="notes-empty">Loading…</div>';
  const notes = await twLoadNotes(editingId);
  if (countEl) countEl.textContent = '· ' + notes.length;
  if (!notes.length) {
    listEl.innerHTML = '<div class="notes-empty">No notes yet. Add one below to start a thread.</div>';
    return;
  }
  const currentUserId = (session && session.user && session.user.id) || '';
  listEl.innerHTML = notes.map(n => {
    const mine = n.author_id && String(n.author_id) === String(currentUserId);
    const canDelete = mine || currentRole === 'dev';
    const shortName = String(n.author_email || 'Unknown').split('@')[0];
    const del = canDelete
      ? '<button type="button" class="note-delete" data-note-del="' + esc(n.id) + '" aria-label="Delete note" title="Delete">×</button>'
      : '';
    return '<div class="note-item' + (mine ? ' mine' : '') + '">'
      + '<div class="note-meta"><span class="note-author">' + esc(shortName) + '</span>'
      + '<span class="note-sep">·</span><span class="note-when">' + esc(twFormatRevisionWhen(n.created_at)) + '</span>'
      + del + '</div><div class="note-body">' + twEscapeNoteBody(n.body) + '</div></div>';
  }).join('');
}

async function twPostNote() {
  const compose = document.getElementById('noteCompose');
  const btn = document.getElementById('noteSubmit');
  if (!compose || !editingId || !sb) return;
  const body = compose.value.trim();
  if (!body) { toast('Note is empty', true); return; }
  if (!session || !session.user) { toast('Please sign in first.', true); return; }
  btn.disabled = true;
  btn.textContent = 'Posting…';
  try {
    await twAdminMutation('article-notes', 'POST', null, {
      article_id: editingId,
      author_id: session.user.id,
      author_email: session.user.email || '',
      body
    });
    compose.value = '';
    twInvalidateNotesCache(editingId);
    await renderNotesPanel();
    toast('Note posted');
  } catch (err) {
    toast('Could not post note: ' + safeErrorText(err), true);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Post note';
  }
}

async function twDeleteNote(noteId) {
  if (!sb || !noteId) return;
  openConfirm('Delete note?', 'This note will be removed permanently.', async () => {
    try {
      await twAdminMutation('article-notes', 'DELETE', noteId, null);
      twInvalidateNotesCache(editingId);
      await renderNotesPanel();
      toast('Note deleted');
    } catch (err) {
      toast('Could not delete note: ' + safeErrorText(err), true);
    }
  });
}

document.getElementById('noteSubmit')?.addEventListener('click', twPostNote);
document.getElementById('notesList')?.addEventListener('click', e => {
  const btn = e.target.closest('[data-note-del]');
  if (btn) twDeleteNote(btn.dataset.noteDel);
});
document.getElementById('noteCompose')?.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
    e.preventDefault();
    twPostNote();
  }
});

async function twLoadRevisions(articleId) {
  if (!sb || !articleId) return [];
  const { data, error } = await sb.from('article_revisions')
    .select('id, snapshot, saved_by, created_at')
    .eq('article_id', articleId)
    .order('created_at', { ascending: false })
    .limit(20);
  if (error) { console.warn('[The Work] Could not load revisions', error); return []; }
  return Array.isArray(data) ? data : [];
}

async function twOpenHistoryModal() {
  if (!editingId) return;
  const overlay = document.getElementById('historyOverlay');
  const list = document.getElementById('historyList');
  if (!overlay || !list) return;
  list.innerHTML = '<div class="tw-error"><strong>Loading…</strong></div>';
  overlay.classList.add('open');
  lockScroll();
  const revisions = await twLoadRevisions(editingId);
  if (!revisions.length) {
    list.innerHTML = '<div class="tw-error"><strong>No revisions yet</strong>Revisions appear after the first save of an edit.</div>';
    return;
  }
  list.innerHTML = revisions.map((r, i) => {
    const snap = r.snapshot || {};
    const title = String(snap.title || '(untitled)');
    const excerpt = String(snap.body || snap.excerpt || '').slice(0, 90);
    const who = r.saved_by || 'Unknown';
    const when = twFormatRevisionWhen(r.created_at);
    const isLatest = i === 0;
    return `<div class="revision-item${isLatest ? ' latest' : ''}" data-revision-id="${esc(r.id)}">
      <div class="revision-meta">
        <span class="revision-when">${esc(when)}</span>
        <span class="revision-sep">·</span>
        <span class="revision-who">${esc(who)}</span>
        ${isLatest ? '<span class="revision-badge">current</span>' : ''}
      </div>
      <div class="revision-title">${esc(title)}</div>
      ${excerpt ? `<div class="revision-excerpt">${esc(excerpt)}${excerpt.length >= 90 ? '…' : ''}</div>` : ''}
      <div class="revision-actions">
        <button type="button" class="btn btn-ghost btn-sm" data-revision-restore="${esc(r.id)}">Restore into form</button>
      </div>
    </div>`;
  }).join('');
  list.querySelectorAll('[data-revision-restore]').forEach(btn => {
    btn.addEventListener('click', () => {
      const rev = revisions.find(x => String(x.id) === String(btn.dataset.revisionRestore));
      if (!rev) return;
      twApplyRevisionToForm(rev.snapshot || {});
      document.getElementById('historyOverlay').classList.remove('open');
      unlockScroll();
      toast('Restored — press Save to apply');
    });
  });
}

function twApplyRevisionToForm(snap) {
  if (!snap || !$('#articleForm')) return;
  if ('title' in snap) $('#fTitle').value = snap.title || '';
  if ('cat' in snap) $('#fCat').value = snap.cat || '';
  if ('subcat' in snap && $('#fSubcat')) {
    $('#fSubcat').value = snap.subcat || '';
    if (typeof updateBodyMeter === 'function') updateBodyMeter();
  }
  if ('credits' in snap && snap.credits && typeof snap.credits === 'object') {
    setCreditValues('authors', snap.credits.authors || []);
    setCreditValues('photojournalists', snap.credits.photojournalists || []);
    setCreditValues('courtesy', snap.credits.courtesy || []);
    setCreditValues('layout', snap.credits.layout || []);
    setCreditValues('graphics', snap.credits.graphics || []);
  }
  if ('date' in snap) $('#fDate').value = snap.date || '';
  if ('read' in snap) $('#fRead').value = snap.read || '';
  if ('publish_at' in snap) {
    $('#fPublishAt').value = snap.publish_at ? toLocalDateTimeInput(snap.publish_at) : '';
  }
  if ('excerpt' in snap) $('#fExcerpt').value = snap.excerpt || '';
  if ('body' in snap) $('#fBody').value = snap.body || '';
  if ('status' in snap) $('#fStatus').value = snap.status || 'published';
  if ('featured' in snap) $('#fFeatured').checked = !!snap.featured;
  if ('thumbnail' in snap) {
    setThumbnail(snap.thumbnail || null, snap.thumbnail ? 'restored.jpg' : '');
  }
  if (typeof updateSharePreview === 'function') updateSharePreview();
  if (typeof updateWordMeter === 'function') updateWordMeter();
  twSaveDraft();
}

document.getElementById('historyBtn')?.addEventListener('click', twOpenHistoryModal);
document.getElementById('historyClose')?.addEventListener('click', () => {
  document.getElementById('historyOverlay').classList.remove('open');
  unlockScroll();
});
document.getElementById('historyOverlay')?.addEventListener('click', e => {
  if (e.target === document.getElementById('historyOverlay')) {
    document.getElementById('historyOverlay').classList.remove('open');
    unlockScroll();
  }
});

async function twDoSignOut() {
  /* Stop the session watcher first so it cannot race the manual sign-out
     and re-open the login modal on the way to the homepage. */
  if (twSessionWatchTimer) { clearInterval(twSessionWatchTimer); twSessionWatchTimer = null; }
  twHideSessionWarning();
  await signOut();
  session = null;
  currentRole = null;
  twLoginReturnHash = '';
  /* Shared-machine hygiene: don't leave the previous writer's unsaved
     article behind for the next login. */
  twClearAllDrafts();
  twClearPrivateArticleState();
  /* Same reasoning for the identity chip — next login should prompt
     fresh. Clears both sessionStorage name and the proactive-prompt
     suppression flag. */
  twClearEditorIdentity();
  twRenderIdentityChip();
  updateAuthUI();
  location.hash = '#/';
  toast('Signed out');
}
$('#logoutBtn').addEventListener('click', twDoSignOut);
$('#signOutBtn').addEventListener('click', twDoSignOut);
$('#userChip').addEventListener('click', () => location.hash = '#/admin');

function setView(v) {
  $$('.view').forEach(el => el.classList.remove('active'));
  const el = $('#view-' + v);
  if (el) el.classList.add('active');
  const skipLink = $('.skip-link');
  if (skipLink) skipLink.href = '#view-' + v;
  $$('.nav-sections a').forEach(a => a.classList.toggle('active', a.dataset.route === v));
  if (typeof twSetStoryControlsVisible === 'function') twSetStoryControlsVisible(v === 'story');
}

function twSetStoryControlsVisible(visible) {
  const wrap = document.getElementById('twStoryControls');
  if (!wrap) return;
  wrap.hidden = !visible;
  if (!visible) {
    const panel = document.getElementById('twStoryControlsPanel');
    const toggle = document.getElementById('twStoryControlsToggle');
    if (panel) panel.hidden = true;
    if (toggle) toggle.setAttribute('aria-expanded', 'false');
  }
}

(function initStoryControls() {
  const wrap = document.getElementById('twStoryControls');
  const toggle = document.getElementById('twStoryControlsToggle');
  const panel = document.getElementById('twStoryControlsPanel');
  if (!wrap || !toggle || !panel) return;
  const root = document.documentElement;
  let currentSize = root.getAttribute('data-story-text-size') || 'md';
  let currentWidth = root.getAttribute('data-story-width') || 'narrow';
  const syncButtons = () => {
    panel.querySelectorAll('[data-size]').forEach(btn => btn.setAttribute('aria-pressed', String(btn.dataset.size === currentSize)));
    panel.querySelectorAll('[data-width]').forEach(btn => btn.setAttribute('aria-pressed', String(btn.dataset.width === currentWidth)));
  };
  const closePanel = () => {
    panel.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
  };
  toggle.addEventListener('click', e => {
    e.stopPropagation();
    panel.hidden = !panel.hidden;
    toggle.setAttribute('aria-expanded', String(!panel.hidden));
    if (!panel.hidden) panel.querySelector('.tw-story-controls-opt')?.focus();
  });
  panel.addEventListener('click', e => {
    const opt = e.target.closest('.tw-story-controls-opt');
    if (!opt) return;
    if (opt.dataset.size) {
      currentSize = opt.dataset.size;
      root.setAttribute('data-story-text-size', currentSize);
      try { localStorage.setItem('tw_story_text_size', currentSize); } catch (e) {}
    } else if (opt.dataset.width) {
      currentWidth = opt.dataset.width;
      root.setAttribute('data-story-width', currentWidth);
      try { localStorage.setItem('tw_story_width', currentWidth); } catch (e) {}
    }
    syncButtons();
  });
  document.addEventListener('click', e => {
    if (!panel.hidden && !wrap.contains(e.target)) closePanel();
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !panel.hidden) {
      closePanel();
      toggle.focus();
    }
  });
  syncButtons();
})();

function slugifyStoryTitle(title) {
  return String(title || 'story').normalize('NFKD').toLowerCase()
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 70) || 'story';
}

/* ---------- Reading progress ---------- */
const TW_READING_KEY = 'tw_reading_progress';
const TW_READING_MAX = 100;
const TW_READING_FINISHED_PCT = 90;
const TW_READING_MIN_START_PCT = 5;
const TW_READING_RECENT_MS = 30 * 24 * 60 * 60 * 1000;
const TW_READING_THROTTLE_MS = 500;

function twGetReadingMap() {
  try {
    const raw = localStorage.getItem(TW_READING_KEY);
    const map = raw ? JSON.parse(raw) : {};
    return map && typeof map === 'object' && !Array.isArray(map) ? map : {};
  } catch (e) { return {}; }
}

function twSetReadingMap(map) {
  const keys = Object.keys(map);
  if (keys.length > TW_READING_MAX) {
    keys.sort((a, b) => (map[a].ts || 0) - (map[b].ts || 0));
    keys.slice(0, keys.length - TW_READING_MAX).forEach(key => delete map[key]);
  }
  try { localStorage.setItem(TW_READING_KEY, JSON.stringify(map)); } catch (e) {}
}

function twGetArticleProgress(id) {
  if (!id) return null;
  return twGetReadingMap()[String(id)] || null;
}

function twSaveArticleProgress(id, pct) {
  if (!id) return;
  const map = twGetReadingMap();
  const key = String(id);
  const existing = map[key] || { pct: 0, ts: 0, dismissed: false };
  map[key] = {
    pct: Math.max(existing.pct || 0, Math.min(100, Math.max(0, Number(pct) || 0))),
    ts: Date.now(),
    dismissed: false
  };
  twSetReadingMap(map);
}

function twDismissContinue(id) {
  if (!id) return;
  const map = twGetReadingMap();
  if (map[String(id)]) {
    map[String(id)].dismissed = true;
    map[String(id)].ts = Date.now();
    twSetReadingMap(map);
  }
}

function twIsArticleFinished(id) {
  const progress = twGetArticleProgress(id);
  return !!(progress && progress.pct >= TW_READING_FINISHED_PCT);
}

function twComputeReadingPct() {
  const content = document.querySelector('#view-story .story-content');
  if (!content) {
    const total = document.documentElement.scrollHeight - window.innerHeight;
    return total > 0 ? Math.min(100, Math.max(0, window.scrollY / total * 100)) : 0;
  }
  const rect = content.getBoundingClientRect();
  const contentTop = rect.top + window.scrollY;
  const viewBottom = window.scrollY + window.innerHeight;
  return Math.min(100, Math.max(0, (viewBottom - contentTop) / rect.height * 100));
}

let twReadingCurrentId = null;
let twReadingLastSave = 0;
let twReadingBound = false;

function twWireReadingListeners() {
  if (twReadingBound) return;
  twReadingBound = true;
  document.addEventListener('scroll', () => {
    if (!twReadingCurrentId || Date.now() - twReadingLastSave < TW_READING_THROTTLE_MS) return;
    twReadingLastSave = Date.now();
    twSaveArticleProgress(twReadingCurrentId, twComputeReadingPct());
  }, { passive: true });
  window.addEventListener('beforeunload', () => {
    if (twReadingCurrentId) twSaveArticleProgress(twReadingCurrentId, twComputeReadingPct());
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && twReadingCurrentId) twSaveArticleProgress(twReadingCurrentId, twComputeReadingPct());
  });
}

function twRemoveContinueBar() {
  document.getElementById('twContinueBar')?.remove();
}

function twShowContinueBar(articleId) {
  twRemoveContinueBar();
  const progress = twGetArticleProgress(articleId);
  if (!progress || progress.dismissed || progress.pct < TW_READING_MIN_START_PCT ||
      progress.pct >= TW_READING_FINISHED_PCT ||
      Date.now() - (progress.ts || 0) > TW_READING_RECENT_MS) return;

  const bar = document.createElement('div');
  bar.id = 'twContinueBar';
  bar.className = 'tw-continue-bar';
  bar.setAttribute('role', 'status');
  bar.setAttribute('aria-live', 'polite');
  bar.innerHTML = '<div class="tw-continue-text"><strong>Continue where you left off</strong>' +
    '<span>You stopped at ' + Math.round(progress.pct) + '% of this story.</span></div>' +
    '<div class="tw-continue-actions"><button type="button" class="btn btn-primary btn-sm" id="twContinueResume">Resume</button>' +
    '<button type="button" class="tw-continue-close" id="twContinueDismiss" aria-label="Dismiss">×</button></div>';
  document.body.appendChild(bar);
  requestAnimationFrame(() => bar.classList.add('show'));
  document.getElementById('twContinueResume').addEventListener('click', () => {
    const content = document.querySelector('#view-story .story-content');
    const targetTop = content
      ? content.getBoundingClientRect().top + window.scrollY + content.getBoundingClientRect().height * progress.pct / 100 - window.innerHeight * .3
      : (document.documentElement.scrollHeight - window.innerHeight) * progress.pct / 100;
    window.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
    bar.classList.remove('show');
    setTimeout(twRemoveContinueBar, 320);
  });
  document.getElementById('twContinueDismiss').addEventListener('click', () => {
    twDismissContinue(articleId);
    bar.classList.remove('show');
    setTimeout(twRemoveContinueBar, 320);
  });
}

function storyUrl(article) {
  return `/stories/${slugifyStoryTitle(article.title)}/${encodeURIComponent(article.id)}`;
}

/* Mirrors the credit block shown in the article modal (openArticle), but
   for the dedicated story page. Authors live in .story-byline; this helper
   handles the rest: Photos, Courtesy, Graphics, Layout. Returns empty
   string if none are present, so articles with only a byline don't get an
   empty box. */
function renderStoryCredits(article) {
  const c = getCredits(article);
  const lines = [];
  /* Author is always rendered, even when the article has no byline in the
     legacy columns - we fall back to "The Work Staff" so the box is never
     empty. This is the same fallback used in the modal, so both paths show
     the same Writer row. */
  lines.push({ label: 'Writer', value: c.authors.length ? c.authors.join(', ') : 'The Work Staff' });
  if (c.photojournalists.length) lines.push({ label: 'Photos',   value: c.photojournalists.join(' & ') });
  if (c.courtesy.length)         lines.push({ label: 'Courtesy', value: c.courtesy.join(', ') });
  if (c.graphics.length)         lines.push({ label: 'Graphics', value: c.graphics.join(' & ') });
  if (c.layout.length)           lines.push({ label: 'Layout',   value: c.layout.join(' & ') });
  return `<div class="article-credits">${lines.map(l =>
    `<div class="credit-row"><span class="credit-label">${esc(l.label)}</span><span>${esc(l.value)}</span></div>`
  ).join('')}</div>`;
}

function storyRouteId() {
  const match = location.pathname.match(/^\/stories\/[^/]+\/([^/]+)\/?$/);
  if (!match) return null;
  try { return decodeURIComponent(match[1]); } catch (e) { return null; }
}

function renderStoryPage(article) {
  /* Prefer the stored value; fall back to estimating from the body for
     articles whose read column is still empty. */
  const readTime = article.read || estimateReadTime(article.body);
  let main = $('#view-story');
  if (!main) {
    main = document.createElement('main');
    main.id = 'view-story';
    main.className = 'view';
    $('#view-home').before(main);
  }
  main.dataset.serverStory = 'true';
  main.innerHTML = `
    <article class="story-page">
      <div class="wrap story-page-inner">
        <div class="story-back-row">
          <a class="story-back" href="/#/">← All stories</a>
          <a class="story-back story-back-site" href="/">Back to site →</a>
        </div>
        <div class="story-category">${esc(CAT_LABELS[article.cat] || article.cat || 'Story')}</div>
        <h1>${esc(article.title)}</h1>
        ${article.excerpt ? `<p class="story-deck">${esc(article.excerpt)}</p>` : ''}
        <div class="story-byline">${article.date ? esc(fmtDateLong(article.date)) : ''}${article.date && readTime ? ' | ' : ''}${readTime ? esc(readTime) + ' read' : ''}</div>
        ${renderStoryCredits(article)}
        ${article.thumbnail ? `<figure class="story-hero">${imgTag(article.thumbnail, [600, 1200], SIZES.hero, ' alt="" fetchpriority="high" decoding="async"')}</figure>` : ''}
        <div class="story-content">${renderArticleBody(article.body) || `<p>${esc(article.excerpt || '')}</p>`}</div>
        <div id="storyShare" class="modal-share story-page-share"></div>
      </div>
    </article>`;
  const storyShare = main.querySelector('#storyShare');
  if (storyShare) twRenderShareTo(storyShare, article);
  const navHost = twEnsureStoryNavHost();
  if (navHost) twRenderStoryNav(article, navHost);
}

/* ---------- Story navigation (prev / next in section + more from author) ----------
   Rendered client-side only. The Worker's storyMarkup() deliberately does
   NOT include this block, so crawlers get a clean prerendered page and
   never pay for the extra DOM. On the SPA path, renderStoryPage() calls
   this after rendering. On the Worker path, route() calls it after the
   page has hydrated.

   Section paging is by date only (WordPress convention):
     prev  = chronologically older (published before)
     next  = chronologically newer (published after)
   "More from author" is matched on the first credit of the article's
   credits.authors, with the fallback to legacy author columns handled by
   getCredits(). Anonymous staff pieces produce no such block. */
function twEnsureStoryNavHost() {
  const storyView = document.querySelector('#view-story');
  if (!storyView) return null;
  let navHost = storyView.querySelector('#storyNav');
  if (!navHost) {
    navHost = document.createElement('div');
    navHost.id = 'storyNav';
    navHost.className = 'story-nav-host';
    const inner = storyView.querySelector('.story-page-inner');
    if (!inner) return null;
    inner.appendChild(navHost);
  }
  return navHost;
}

function twRenderStoryNav(article, hostEl) {
  if (!hostEl || !article) return;
  const pool = Array.isArray(articles) ? articles : [];

  /* Same section, excluding current, published only. */
  const sameSection = pool
    .filter(a => a && String(a.id) !== String(article.id)
      && a.cat === article.cat
      && a.status === 'published'
      && !a.deleted_at)
    .sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));

  const currentTs = new Date(article.date || 0).getTime();
  const newer = sameSection.filter(a => new Date(a.date || 0).getTime() > currentTs);
  const older = sameSection.filter(a => new Date(a.date || 0).getTime() < currentTs);

  /* sameSection is sorted desc by date, so:
       older[0]            = closest story older than current  → prev
       newer[newer.length-1] = closest story newer than current → next */
  const prev = older[0] || null;
  const next = newer.length ? newer[newer.length - 1] : null;

  /* "More from author" needs a real first-author name. Anonymous staff
     pieces (no credits) skip the block entirely. */
  const c = getCredits(article);
  const firstAuthor = (c.authors || [])[0] || '';
  const moreByAuthor = firstAuthor
    ? pool
        .filter(a => a && String(a.id) !== String(article.id)
          && a.status === 'published'
          && !a.deleted_at)
        .filter(a => (getCredits(a).authors || []).indexOf(firstAuthor) !== -1)
        .sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0))
        .slice(0, 3)
    : [];

  if (!prev && !next && !moreByAuthor.length) {
    hostEl.innerHTML = '';
    hostEl.hidden = true;
    return;
  }
  hostEl.hidden = false;

  const sectionLabel = CAT_LABELS[article.cat] || article.cat || 'Story';

  let pagerHtml = '';
  if (prev || next) {
    const single = !prev || !next;
    pagerHtml = `<div class="story-nav-pager${single ? ' single' : ''}">
      ${prev ? `
        <a class="story-nav-link prev" href="${esc(storyUrl(prev))}" data-story-link>
          <span class="story-nav-dir">← Older in ${esc(sectionLabel)}</span>
          <span class="story-nav-link-title">${esc(prev.title)}</span>
        </a>` : ''}
      ${next ? `
        <a class="story-nav-link next" href="${esc(storyUrl(next))}" data-story-link>
          <span class="story-nav-dir">Newer in ${esc(sectionLabel)} →</span>
          <span class="story-nav-link-title">${esc(next.title)}</span>
        </a>` : ''}
    </div>`;
  }

  const moreHtml = moreByAuthor.length
    ? `<div class="story-nav-more">
        <div class="story-nav-section-title">More from ${esc(firstAuthor)}</div>
        <div class="related-list">
          ${moreByAuthor.map(r => `
            <a class="related-item" href="${esc(storyUrl(r))}" data-story-link>
              <div class="related-thumb">${r.thumbnail
                ? imgTag(r.thumbnail, [160], '', ' alt="" loading="lazy" decoding="async"')
                : esc((CAT_LABELS[r.cat] || '?').charAt(0))}</div>
              <div class="related-info">
                <div class="related-title">${esc(r.title)}</div>
                <div class="related-meta">${esc(CAT_LABELS[r.cat] || r.cat || 'Story')}${PUBLIC_META_SEPARATOR}${esc(fmtDate(r.date))}</div>
              </div>
            </a>
          `).join('')}
        </div>
      </div>`
    : '';

  hostEl.innerHTML = `<nav class="story-nav" aria-label="More stories">
    ${pagerHtml}
    ${moreHtml}
  </nav>`;
}

function updateArticleMeta(article) {
  const title = article ? `${article.title} — The Work` : 'The Work — Tarlac State University';
  const description = article
    ? (article.excerpt || (article.body || '').slice(0, 160))
    : 'The official student publication of Tarlac State University. Founded 1948.';
  const canonicalUrl = article ? new URL(storyUrl(article), location.origin).href : `${location.origin}/`;
  document.title = title;
  const meta = (selector, value, attr = 'content') => {
    let el = document.querySelector(selector);
    if (!el) {
      /* Opening a story from the list never reloads the page, so tags the
         prerender worker would have injected do not exist yet. Create them,
         otherwise the SPA silently advertises nothing. */
      const parsed = selector.match(/^meta\[(name|property)="([^"]+)"\]$/);
      if (!parsed) return;
      el = document.createElement('meta');
      el.setAttribute(parsed[1], parsed[2]);
      document.head.appendChild(el);
    }
    el.setAttribute(attr, value || '');
  };
  meta('meta[name="description"]', description);
  meta('meta[property="og:type"]', article ? 'article' : 'website');
  meta('meta[property="og:title"]', title);
  meta('meta[property="og:description"]', description);
  meta('meta[property="og:url"]', canonicalUrl);
  const cardImage = article && article.thumbnail
    ? socialCardUrl(article.thumbnail)
    : `${location.origin}/logo-tw.png`;
  meta('meta[property="og:image"]', cardImage);
  meta('meta[property="og:image:secure_url"]', cardImage);
  meta('meta[property="og:image:alt"]', article ? article.title : 'The Work');
  meta('meta[name="twitter:card"]', 'summary_large_image');
  meta('meta[name="twitter:image"]', cardImage);
  meta('meta[name="twitter:image:alt"]', article ? article.title : 'The Work');
  meta('link[rel="canonical"]', canonicalUrl, 'href');
}

function fmtViews(n) {
  const v = Number(n) || 0;
  if (v === 0) return '';
  if (v < 1000) return v + ' ' + (v === 1 ? 'view' : 'views');
  if (v < 1000000) return (v / 1000).toFixed(v < 10000 ? 1 : 0).replace(/\.0$/, '') + 'k views';
  return (v / 1000000).toFixed(1).replace(/\.0$/, '') + 'M views';
}

function twWireCardKeyboard(el, activate) {
  el.addEventListener('keydown', e => {
    /* Nested links and save buttons own their keyboard interaction. */
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      activate();
    }
  });
}

function buildArticleCard(a) {
  const thumbHtml = a.thumbnail
    ? imgTag(a.thumbnail, [320, 640], SIZES.card, ' alt="" loading="lazy" decoding="async"')
    : `<div class="article-thumb-text">${esc((CAT_LABELS[a.cat]||'?').charAt(0))}</div>`;
  /* Use the global SUBCAT_LABELS map (built from SUBCAT_OPTIONS) instead of
     a locally-declared news-only copy. This makes opinion sub-categories
     (Editorial, Column, Standpoints) render the same top-right badge as
     news sub-categories (University, Local, National, Politics). The badge
     fires for any article whose subcat has a known label. */
  const subcatLabel = a.subcat ? SUBCAT_LABELS[a.subcat] : '';
  const subcatBadge = subcatLabel
    ? `<span class="article-subcat">${esc(subcatLabel)}</span>`
    : '';
  const readMark = a.thumbnail && twIsArticleFinished(a.id)
    ? '<span class="article-read-mark" title="Finished reading" aria-label="Finished reading"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg></span>'
    : '';
  const byline = staffByline(a);
  return `
    <div class="article-thumb">${thumbHtml}<span class="article-cat">${esc(CAT_LABELS[a.cat]||a.cat)}</span>${subcatBadge}${readMark}</div>
    <div class="article-body">
      <h3 class="article-title"><a data-story-link href="${esc(storyUrl(a))}">${esc(a.title)}</a></h3>
      <p class="article-excerpt">${esc(a.excerpt||(a.body||'').split('\n\n')[0]||'')}</p>
      <div class="article-foot">
        <span class="article-author">${esc(byline)}</span>
         <span>${esc(fmtDate(a.date))}${a.read ? PUBLIC_META_SEPARATOR + esc(a.read) : ''}</span>
      </div>
    </div>
    ${twSavedButtonHtml(a.id)}
  `;
}

/* ---------- Hero carousel ----------
   Replaces the old lead-story slot. The visible slide advances on a timer;
   the circular ring inside each thumbnail fills over the same interval so the
   reader can see how long is left and which story is next. Pauses on hover,
   focus, and touch interaction, and disables itself under prefers-reduced-motion. */
const TW_CAROUSEL = {
  duration: 5500,
  maxSlides: 5,
  /* Ring lives in a 64×64 viewBox, r=30, so circumference = 2π·30. */
  ringCircumference: 2 * Math.PI * 30
};
let twCarousel = {
  index: 0,
  timer: null,
  ringAnim: null,
  items: [],
  paused: false,
  hovered: false,
  focused: false,
  touchPaused: false,
  touchResumeTimer: null,
  playOverride: false
};
let twCarouselMotionQuery = null;
let twCarouselMotionListenerReady = false;

function twCarouselPrefersReducedMotion() {
  if (!twCarouselMotionQuery) twCarouselMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  return twCarouselMotionQuery.matches;
}

function twCarouselCanAutoplay() {
  return twCarousel.items.length > 1 &&
    !twCarousel.paused &&
    (!twCarousel.hovered || twCarousel.playOverride) &&
    (!twCarousel.focused || twCarousel.playOverride) &&
    !twCarousel.touchPaused &&
    !document.hidden &&
    !twCarouselPrefersReducedMotion();
}

function twCarouselUpdatePauseButton() {
  const root = document.getElementById('twCarousel');
  const button = root && root.querySelector('.tw-carousel-pause');
  if (!button) return;

  const reduced = twCarouselPrefersReducedMotion();
  const unavailable = reduced || twCarousel.items.length < 2;
  const paused = twCarousel.paused;
  const label = unavailable
    ? (reduced ? 'Autoplay disabled because reduced motion is enabled' : 'Autoplay unavailable for one featured story')
    : (paused ? 'Play featured stories' : 'Pause featured stories');

  button.hidden = twCarousel.items.length < 2;
  button.disabled = unavailable;
  button.setAttribute('aria-disabled', String(unavailable));
  button.setAttribute('aria-pressed', unavailable ? 'false' : String(paused));
  button.setAttribute('aria-label', label);
  button.title = label;
  button.dataset.state = reduced ? 'reduced' : paused ? 'paused' : 'playing';
  button.innerHTML = paused && !unavailable
    ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5l11 7-11 7V5z"></path></svg><span class="sr-only">Play featured stories</span>'
    : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14M16 5v14"></path></svg><span class="sr-only">Pause featured stories</span>';
}

function twCarouselClearTouchTimer() {
  if (twCarousel.touchResumeTimer) {
    clearTimeout(twCarousel.touchResumeTimer);
    twCarousel.touchResumeTimer = null;
  }
}

function twCarouselPauseForTouch() {
  twCarousel.touchPaused = true;
  twCarousel.playOverride = false;
  twCarouselClearTouchTimer();
  twCarouselClearTimer();
}

function twCarouselScheduleTouchResume() {
  twCarouselClearTouchTimer();
  twCarousel.touchResumeTimer = setTimeout(() => {
    twCarousel.touchPaused = false;
    twCarousel.touchResumeTimer = null;
    twCarouselResumeIfAllowed();
  }, 3200);
}

function twCarouselResumeIfAllowed() {
  twCarouselUpdatePauseButton();
  if (!twCarouselCanAutoplay()) {
    twCarouselClearTimer();
    return;
  }
  twCarouselSetActive(twCarousel.index, { animate: true });
  twCarouselScheduleNext();
}

function twCarouselApplyMotionPreference() {
  const root = document.getElementById('twCarousel');
  const reduced = twCarouselPrefersReducedMotion();
  if (root) {
    root.dataset.reducedMotion = reduced ? 'true' : 'false';
    root.querySelectorAll('.tw-slide-bg').forEach(img => {
      if (reduced) {
        img.style.transition = 'none';
        img.style.transform = 'none';
      } else {
        img.style.removeProperty('transition');
        img.style.removeProperty('transform');
      }
    });
    root.querySelectorAll('.tw-slide-content > *').forEach(el => {
      el.style.animation = reduced ? 'none' : '';
    });
  }
  twCarouselUpdatePauseButton();
  if (reduced) {
    twCarouselClearTimer();
    if (root) twCarouselSetActive(twCarousel.index, { animate: false });
  } else if (root && twCarousel.items.length > 1) {
    twCarouselResumeIfAllowed();
  }
}

function twInitCarouselMotionListener() {
  if (twCarouselMotionListenerReady) return;
  twCarouselMotionListenerReady = true;
  const query = twCarouselMotionQuery || (twCarouselMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)'));
  const onChange = () => twCarouselApplyMotionPreference();
  if (typeof query.addEventListener === 'function') query.addEventListener('change', onChange);
  else if (typeof query.addListener === 'function') query.addListener(onChange);
}

function twBuildCarousel(items) {
  const root = document.getElementById('twCarousel');
  if (!root) return;
  twCarouselStop();
  twCarousel.index = 0;
  twCarousel.paused = false;
  twCarousel.hovered = false;
  twCarousel.focused = false;
  twCarousel.touchPaused = false;
  twCarousel.playOverride = false;
  twCarousel.items = (items || []).slice(0, TW_CAROUSEL.maxSlides);
  if (!twCarousel.items.length) { root.style.display = 'none'; return; }
  root.style.display = '';

  const track = root.querySelector('.tw-carousel-track');
  const thumbs = root.querySelector('.tw-carousel-thumbs');

  track.innerHTML = twCarousel.items.map((a, i) => {
    const cat = CAT_LABELS[a.cat] || a.cat;
    const byline = staffByline(a);
    const bg = a.thumbnail ? imgUrl(a.thumbnail, 1200) : '';
    return `
      <div class="tw-slide${i === 0 ? ' active' : ''}" data-index="${i}" data-article-id="${esc(a.id)}">
        ${bg ? `<img class="tw-slide-bg" src="${esc(bg)}" alt="" loading="${i === 0 ? 'eager' : 'lazy'}" decoding="async"${i === 0 ? ' fetchpriority="high"' : ''}>` : ''}
        <div class="tw-slide-shade"></div>
        <div class="tw-slide-content">
          <span class="tw-slide-cat">${esc(cat)}</span>
          <h2 class="tw-slide-title"><a data-story-link href="${esc(storyUrl(a))}">${esc(a.title)}</a></h2>
          ${a.excerpt ? `<p class="tw-slide-excerpt">${esc(a.excerpt)}</p>` : ''}
           <div class="tw-slide-meta">By ${esc(byline)}${PUBLIC_META_SEPARATOR}${esc(fmtDateLong(a.date))}</div>
        </div>
      </div>`;
  }).join('');

  twInitCarouselMotionListener();

  /* pathLength="100" turns the rect's perimeter into a 0-100 scale, so
     stroke-dasharray/dashoffset are plain percentages and don't need to
     track the exact geometry. */
  thumbs.innerHTML = twCarousel.items.map((a, i) => {
    const thumb = a.thumbnail ? imgUrl(a.thumbnail, 200) : '';
    const cat = CAT_LABELS[a.cat] || a.cat;
    return `
      <button class="tw-thumb${i === 0 ? ' active' : ''}" type="button" data-index="${i}" role="tab" aria-selected="${i === 0}" aria-label="${esc(a.title)}">
        <span class="tw-thumb-img">
          ${thumb ? `<img src="${esc(thumb)}" alt="" loading="lazy" decoding="async">` : `<span class="tw-thumb-fallback">${esc((cat||'?').charAt(0))}</span>`}
        </span>
        <svg class="tw-thumb-ring" viewBox="0 0 100 100" aria-hidden="true">
          <rect x="3" y="3" width="94" height="94" rx="18" fill="none" stroke="rgba(255,255,255,.28)" stroke-width="4"/>
          <rect class="tw-thumb-progress" x="3" y="3" width="94" height="94" rx="18" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" pathLength="100" stroke-dasharray="100" stroke-dashoffset="100"/>
        </svg>
      </button>`;
  }).join('');

  if (twCarousel.items.length < 2) {
    root.querySelectorAll('.tw-carousel-arrow').forEach(b => b.style.display = 'none');
    thumbs.style.display = 'none';
  }

  const pauseButton = root.querySelector('.tw-carousel-pause');
  if (pauseButton && pauseButton.dataset.carouselPauseBound !== 'true') {
    pauseButton.dataset.carouselPauseBound = 'true';
    pauseButton.addEventListener('click', (e) => {
      e.stopPropagation();
      if (pauseButton.disabled) return;
      twCarousel.paused = !twCarousel.paused;
      twCarousel.playOverride = !twCarousel.paused;
      if (twCarousel.paused) {
        twCarouselClearTimer();
      } else {
        twCarousel.touchPaused = false;
        twCarouselClearTouchTimer();
        twCarouselResumeIfAllowed();
      }
      twCarouselUpdatePauseButton();
    });
  }

  root.querySelectorAll('.tw-carousel-arrow').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const dir = btn.classList.contains('next') ? 1 : -1;
      twCarouselGo(twCarousel.index + dir);
    });
  });
  thumbs.querySelectorAll('.tw-thumb').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      twCarouselGo(parseInt(btn.dataset.index, 10) || 0);
    });
  });

  if (root.dataset.carouselInteractionsBound !== 'true') {
    root.dataset.carouselInteractionsBound = 'true';
    root.addEventListener('mouseenter', () => {
      twCarousel.hovered = true;
      twCarousel.playOverride = false;
      twCarouselClearTimer();
    });
    root.addEventListener('mouseleave', () => {
      twCarousel.hovered = false;
      twCarousel.playOverride = false;
      twCarouselResumeIfAllowed();
    });
    root.addEventListener('focusin', () => {
      twCarousel.focused = true;
      twCarousel.playOverride = false;
      twCarouselClearTimer();
    });
    root.addEventListener('focusout', (e) => {
      if (e.relatedTarget && root.contains(e.relatedTarget)) return;
      twCarousel.focused = false;
      twCarousel.playOverride = false;
      twCarouselResumeIfAllowed();
    });

    /* Swipe gestures for touch. passive:true so vertical page scroll still
       works; horizontal swipes with |dx| > |dy| and a minimum distance win. */
    let tStartX = 0, tStartY = 0, tStartT = 0, tTracking = false;
    root.addEventListener('touchstart', (e) => {
      if (!e.touches || e.touches.length !== 1) return;
      twCarouselPauseForTouch();
      tStartX = e.touches[0].clientX;
      tStartY = e.touches[0].clientY;
      tStartT = Date.now();
      tTracking = true;
    }, { passive: true });
    root.addEventListener('touchend', (e) => {
      if (!tTracking) return;
      tTracking = false;
      const t = e.changedTouches && e.changedTouches[0];
      if (!t) {
        twCarouselScheduleTouchResume();
        return;
      }
      const dx = t.clientX - tStartX;
      const dy = t.clientY - tStartY;
      const dt = Date.now() - tStartT;
      if (dt <= 700 && Math.abs(dx) >= 40 && Math.abs(dy) <= Math.abs(dx)) {
        twCarouselGo(twCarousel.index + (dx < 0 ? 1 : -1));
      }
      twCarouselScheduleTouchResume();
    }, { passive: true });
    root.addEventListener('touchcancel', () => {
      tTracking = false;
      twCarouselScheduleTouchResume();
    }, { passive: true });
  }

  /* Reduced-motion readers get a static carousel: no autoplay, progress
     animation, or Ken Burns transform. */
  twCarouselApplyMotionPreference();
  twCarouselSetActive(0, { animate: !twCarouselPrefersReducedMotion() });
  twCarouselScheduleNext();
}

function twCarouselClearTimer() {
  if (twCarousel.timer) { clearTimeout(twCarousel.timer); twCarousel.timer = null; }
  if (twCarousel.ringAnim) { try { twCarousel.ringAnim.cancel(); } catch (_) {} twCarousel.ringAnim = null; }
}

function twCarouselScheduleNext() {
  if (twCarousel.timer) {
    clearTimeout(twCarousel.timer);
    twCarousel.timer = null;
  }
  if (!twCarouselCanAutoplay()) return;
  twCarousel.timer = setTimeout(() => {
    twCarouselGo(twCarousel.index + 1);
  }, TW_CAROUSEL.duration);
}

function twCarouselGo(index) {
  const n = twCarousel.items.length;
  if (!n) return;
  const next = ((index % n) + n) % n;
  twCarouselSetActive(next, { animate: true });
  twCarouselScheduleNext();
}

function twCarouselSetActive(index, opts) {
  opts = opts || {};
  const root = document.getElementById('twCarousel');
  if (!root) return;
  twCarousel.index = index;

  root.querySelectorAll('.tw-slide').forEach(el => {
    el.classList.toggle('active', parseInt(el.dataset.index, 10) === index);
  });
  root.querySelectorAll('.tw-thumb').forEach(el => {
    const isActive = parseInt(el.dataset.index, 10) === index;
    el.classList.toggle('active', isActive);
    el.setAttribute('aria-selected', String(isActive));
  });

  const activeRing = root.querySelector('.tw-thumb.active .tw-thumb-progress');
  if (!activeRing) return;
  /* Every progress rect uses pathLength="100" so dash values are percentages.
     Cancel any in-flight animation first — fill:'forwards' pins the rect at
     its end value and would beat the inline style otherwise. */
  root.querySelectorAll('.tw-thumb-progress').forEach(r => {
    if (r.getAnimations) {
      try { r.getAnimations().forEach(a => a.cancel()); } catch (_) {}
    }
    r.style.strokeDashoffset = '100';
  });
  if (twCarousel.items.length < 2) {
    activeRing.style.strokeDashoffset = '0';
    return;
  }
  const shouldAnimate = opts.animate !== false && twCarouselCanAutoplay();
  activeRing.style.strokeDashoffset = shouldAnimate ? '100' : '0';
  if (shouldAnimate && typeof activeRing.animate === 'function') {
    try {
      twCarousel.ringAnim = activeRing.animate(
        [{ strokeDashoffset: 100 }, { strokeDashoffset: 0 }],
        { duration: TW_CAROUSEL.duration, easing: 'linear', fill: 'forwards' }
      );
    } catch (_) {}
  } else {
    activeRing.style.transition = 'stroke-dashoffset ' + TW_CAROUSEL.duration + 'ms linear';
    activeRing.style.strokeDashoffset = '0';
  }
}

function twCarouselStop() {
  twCarouselClearTimer();
  twCarouselClearTouchTimer();
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) twCarouselClearTimer();
  else twCarouselResumeIfAllowed();
});

function readServerHomeData() {
  const grid = document.getElementById('frontpageGrid');
  const dataEl = document.getElementById('tw-home-data');
  if (!grid || !dataEl || grid.dataset.serverHome !== 'true') return null;
  try {
    const parsed = JSON.parse(dataEl.textContent || 'null');
    dataEl.remove();
    return Array.isArray(parsed) ? parsed : null;
  } catch (err) {
    dataEl.remove();
    console.warn('[The Work] Server homepage data was invalid', err);
    return null;
  }
}

function splitHomeStories(list) {
  const source = Array.isArray(list) ? list : [];
  const carouselCount = Math.min(TW_CAROUSEL.maxSlides, Math.max(1, Math.ceil(source.length / 2)));
  return {
    carouselItems: source.slice(0, carouselCount),
    sidebar: source.slice(carouselCount, carouselCount + 6)
  };
}

async function renderHome(options) {
  const initial = options && Array.isArray(options.initial) ? options.initial : null;
  const fpGrid = $('#frontpageGrid');
  if (!initial && !appCache.publishedArticles) fpGrid.innerHTML = twSkelHome();

  let published = [];
  try {
    /* The Worker intentionally omits status from HOME_COLUMNS. Reconstruct the
       invariant locally before sharing hydrated rows with the existing story,
       related-article, and view-counter code paths. */
    const hydrated = initial ? initial.map(article => ({ ...article, status: 'published' })) : null;
    published = hydrated || await Data.listPublished();
  } catch (err) {
    twShowError(fpGrid, 'Could not load stories.', () => renderHome());
    return;
  }
  if (!published.length && !navigator.onLine) {
    twShowError(fpGrid, 'No connection.', () => renderHome());
    return;
  }
  articles = published;

  // Dynamic subcat strip for sections with SUBCAT_OPTIONS
  const subcatStrip = document.getElementById('subcatStrip');
  const subcatInner = document.getElementById('subcatStripInner');
  const subcatOpts = SUBCAT_OPTIONS[activeFilter] || [];
  if (subcatStrip && subcatInner) {
    if (subcatOpts.length) {
      if (newsSubcat === 'all' || !subcatOpts.some(o => o.id === newsSubcat)) newsSubcat = 'all';
      subcatInner.innerHTML = `<span class="subcat-label">${esc(CAT_LABELS[activeFilter] || activeFilter)}</span>` +
        `<button class="subcat-tab ${newsSubcat === 'all' ? 'active' : ''}" data-subcat="all" type="button">All</button>` +
        subcatOpts.map(o => `<button class="subcat-tab ${newsSubcat === o.id ? 'active' : ''}" data-subcat="${o.id}" type="button">${esc(o.label)}</button>`).join('');
      subcatStrip.style.display = 'block';
      subcatInner.querySelectorAll('.subcat-tab').forEach(t => {
        t.addEventListener('click', () => {
          newsSubcat = t.dataset.subcat || 'all';
          renderHome();
        });
      });
    } else {
      subcatStrip.style.display = 'none';
      newsSubcat = 'all';
    }
  }

  let list = activeFilter === 'all' ? published : published.filter(a => a.cat === activeFilter);
  if (newsSubcat !== 'all' && subcatOpts.length) {
    list = list.filter(a => (a.subcat || '') === newsSubcat);
  }
  if (searchTerm) {
    list = list.filter(a => {
      const c = getCredits(a);
      const hay = [
        a.title, a.excerpt, CAT_LABELS[a.cat] || a.cat,
        ...c.authors, ...c.photojournalists, ...c.layout, ...c.graphics, ...c.courtesy
      ].filter(Boolean).join(' ').toLowerCase();
      return hay.includes(searchTerm);
    });
  }

  // Apply homepage sort
  if (homeSort === 'viewed') {
    list = list.slice().sort((a, b) => (b.views || 0) - (a.views || 0));
  } else if (homeSort === 'featured') {
    list = list.slice().sort((a, b) => {
      const fa = a.featured ? 1 : 0;
      const fb = b.featured ? 1 : 0;
      if (fb !== fa) return fb - fa;
      return new Date(b.date || 0) - new Date(a.date || 0);
    });
  }
  // else 'recent' — data already sorted by date desc from Data.listPublished()

  if (!list.length) {
    if (searchTerm) {
      fpGrid.innerHTML = `<div class="search-empty" style="grid-column:1/-1"><strong>No results for "${esc(searchTerm)}"</strong>Try a different word.</div>`;
    } else {
      fpGrid.innerHTML = `<div class="frontpage-empty" style="grid-column:1/-1"><h3>No stories yet</h3><p>Check back soon.</p></div>`;
    }
    $('#moreStories').style.display = 'none';
    $('#sectionPreviews').innerHTML = '';
    return;
  }

  /* Stories 0-4 rotate in the hero carousel; the sidebar shows the next six.
     The section previews claim a small, fresh set of stories before the
     remaining grid is built, so one story is not repeated across every
     homepage treatment. */
  const { carouselItems, sidebar } = splitHomeStories(list);
  const previewIds = new Set([...carouselItems, ...sidebar].map(a => String(a.id)));
  const previewPlan = [];

  if (!searchTerm && homeSort === 'recent' && published.length > 0) {
    const previewCats = (activeFilter === 'all')
      ? SECTION_ORDER.filter(cat => published.some(a => a.cat === cat)).slice(0, 3)
      : [activeFilter];

    previewCats.forEach(cat => {
      const source = activeFilter === 'all'
        ? published.filter(a => a.cat === cat)
        : list;
      const items = source.filter(a => !previewIds.has(String(a.id))).slice(0, 3);
      if (!items.length) return;
      items.forEach(a => previewIds.add(String(a.id)));
      previewPlan.push({ cat, items });
    });
  }

  const gridArticles = list.filter(a => !previewIds.has(String(a.id)));

  const sidebarHtml = sidebar.map(a => `
    <div class="sidebar-item" data-article-id="${esc(a.id)}">
      <div class="sidebar-item-thumb">
        ${a.thumbnail ? imgTag(a.thumbnail, [240], '', ' alt="" loading="lazy" decoding="async"') : esc((CAT_LABELS[a.cat]||'?').charAt(0))}
      </div>
      <div class="sidebar-item-content">
        <span class="sidebar-item-cat">${esc(CAT_LABELS[a.cat]||a.cat)}</span>
        <a class="sidebar-item-title" data-story-link href="${esc(storyUrl(a))}">${esc(a.title)}</a>
         <div class="sidebar-item-meta">${esc(a.author||'Staff')}${PUBLIC_META_SEPARATOR}${esc(fmtDate(a.date))}</div>
      </div>
    </div>
  `).join('');

  fpGrid.innerHTML = `
    <div class="tw-carousel" id="twCarousel" role="region" aria-roledescription="carousel" aria-label="Featured stories">
      <button class="tw-carousel-pause" type="button" aria-label="Pause featured stories" aria-pressed="false" title="Pause featured stories">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14M16 5v14"></path></svg>
      </button>
      <div class="tw-carousel-track"></div>
      <button class="tw-carousel-arrow prev" type="button" aria-label="Previous story">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5M12 19l-7-7 7-7"/></svg>
      </button>
      <button class="tw-carousel-arrow next" type="button" aria-label="Next story">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M12 5l7 7-7 7"/></svg>
      </button>
      <div class="tw-carousel-thumbs" role="tablist" aria-label="Choose story"></div>
    </div>
    <aside>
       <div class="sidebar-section-title">Latest</div>
      <div class="sidebar-list">${sidebarHtml || '<p style="color:var(--ink-3);font-family:var(--sans);font-size:.85rem">No other stories yet.</p>'}</div>
    </aside>
  `;
  twBuildCarousel(carouselItems);

  fpGrid.querySelectorAll('[data-article-id]').forEach(el => {
    el.addEventListener('click', e => {
      if (e.target.closest('a[data-story-link]')) e.preventDefault();
      if (e.target.closest('.tw-save-btn')) return;
      const article = articles.find(x => String(x.id) === String(el.dataset.articleId));
      if (article) window.location.assign(storyUrl(article));
    });
  });
  twWireSaveButtons(fpGrid);
  twWirePrefetch(fpGrid);

  const moreSection = $('#moreStories');
  const grid = $('#articleGrid');
  if (gridArticles.length) {
    moreSection.style.display = 'block';
    grid.innerHTML = '';
    gridArticles.forEach(a => {
      const el = document.createElement('article');
      el.className = 'article';
      el.innerHTML = buildArticleCard(a);
      el.addEventListener('click', e => {
        if (e.target.closest('a[data-story-link]')) e.preventDefault();
        if (e.target.closest('.tw-save-btn')) return;
        window.location.assign(storyUrl(a));
      });
      grid.appendChild(el);
    });
    twWireSaveButtons(grid);
    twWirePrefetch(grid);
  } else {
    moreSection.style.display = 'none';
  }

  const previewContainer = $('#sectionPreviews');
  previewContainer.innerHTML = '';
  if (previewPlan.length) {
    previewPlan.forEach(({ cat, items }) => {
      const section = document.createElement('section');
      section.className = 'section-preview';
      const showAllLabel = activeFilter === 'all'
        ? `See all ${esc(CAT_LABELS[cat])} →`
        : `More ${esc(CAT_LABELS[cat])} stories`;
      section.innerHTML = `
        <div class="wrap">
          <div class="section-preview-head">
            <h2><span class="cat-dot"></span>${esc(CAT_LABELS[cat])}</h2>
            ${activeFilter === 'all' ? `<button class="see-all" data-jump="${esc(cat)}">${showAllLabel}</button>` : `<span class="section-preview-muted">${showAllLabel}</span>`}
          </div>
          <div class="preview-grid"></div>
        </div>
      `;
      const pGrid = section.querySelector('.preview-grid');
      items.forEach(a => {
        const el = document.createElement('article');
        el.className = 'article';
        el.innerHTML = buildArticleCard(a);
        el.addEventListener('click', e => {
          if (e.target.closest('a[data-story-link]')) e.preventDefault();
          if (e.target.closest('.tw-save-btn')) return;
          window.location.assign(storyUrl(a));
        });
        pGrid.appendChild(el);
      });
      twWireSaveButtons(section);
      twWirePrefetch(section);
      previewContainer.appendChild(section);
    });
    if (activeFilter === 'all') {
      previewContainer.querySelectorAll('.see-all').forEach(btn => {
        btn.addEventListener('click', () => {
          const cat = btn.dataset.jump;
          const tab = document.querySelector(`.section-tab[data-filter="${cat}"]`);
          if (tab) { tab.click(); window.scrollTo({ top: 0, behavior: 'smooth' }); }
        });
      });
    }
  }
}

const PROVIDERS = {
  heyzine: {
    label: 'Heyzine',
    fieldLabel: 'Heyzine flipbook URL',
    placeholder: 'https://heyzine.com/flip-book/XXXXXXXXXX.html',
    hint: 'Paste the share link from your Heyzine flip-book — e.g. <code>https://heyzine.com/flip-book/abc123.html</code>'
  },
  issuu: {
    label: 'Issuu',
    fieldLabel: 'Issuu publication URL',
    placeholder: 'https://issuu.com/username/docs/publication-name',
    hint: 'Paste the Issuu publication link — it is converted to an embed automatically — e.g. <code>https://issuu.com/myuser/docs/my-zine</code>'
  }
};

function detectProvider(url) {
  const u = String(url || '').trim();
  if (!u) return null;
  if (/issuu\.com/i.test(u)) return 'issuu';
  if (/heyzine\.com/i.test(u)) return 'heyzine';
  return null;
}

function issuuEmbedUrl(url) {
  const u = String(url || '').trim();
  if (!u) return u;
  if (/e\.issuu\.com\/embed/i.test(u)) return u;
  const m = u.match(/issuu\.com\/([^\/]+)\/docs\/([^\/\?#]+)/i);
  if (!m) return u;
  return 'https://e.issuu.com/embed.html?d=' + encodeURIComponent(m[2]) + '&u=' + encodeURIComponent(m[1]);
}

function flipbookEmbedUrl(url) {
  const u = String(url || '').trim();
  if (!u) return '';
  return detectProvider(u) === 'issuu' ? issuuEmbedUrl(u) : u;
}

function setReleaseProvider(provider, opts) {
  opts = opts || {};
  releaseProvider = PROVIDERS[provider] ? provider : 'heyzine';
  $$('#releaseProviderToggle .provider-opt').forEach(btn => {
    const on = btn.dataset.provider === releaseProvider;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', String(on));
  });
  const cfg = PROVIDERS[releaseProvider];
  const label = $('#releaseUrlLabel');
  if (label) label.innerHTML = esc(cfg.fieldLabel) + ' <span class="hint">*</span>';
  const input = $('#releaseFlipUrl');
  if (input) {
    input.placeholder = cfg.placeholder;
    if (!opts.keepValue) input.value = '';
  }
  const hint = $('#releaseUrlHint');
  if (hint) hint.innerHTML = cfg.hint;
}

async function renderReleasesPreview() {
  const grid = $('#releasesPreviewGrid');
  if (!grid) return;
  releases = await Data.listPublishedReleases();
  const list = releases.slice(0, 4);
  const section = $('#releasesPreview');
  if (!list.length) { section.style.display = 'none'; return; }
  section.style.display = 'block';
  grid.innerHTML = list.map(releaseCardHtml).join('');
  wireReleaseCards(grid);
}

let aboutReleaseState = { items: [], index: 0, ready: false, scrollFrame: 0 };
let aboutReleasePromise = null;

function aboutReleaseStatus(text) {
  const status = document.getElementById('aboutReleaseStatus');
  if (status) status.textContent = text || '';
}

function aboutReleaseMeta(issue) {
  return [issue.volume || '', issue.issue_date ? fmtDate(issue.issue_date) : ''].filter(Boolean).join(PUBLIC_META_SEPARATOR);
}

function aboutReleaseCardHtml(issue, index, clone, slot) {
  const cover = issue.cover_url
    ? imgTag(issue.cover_url, [240, 480], '196px', ` alt="${esc(issue.title || 'Release cover')}" loading="lazy" decoding="async"`)
    : `<span class="about-release-cover-fallback">${esc((issue.title || '?').charAt(0))}</span>`;
  return `<button class="about-release-card" type="button" role="option" aria-selected="false" data-about-release-index="${index}" data-about-release-clone="${clone || 'real'}" data-about-release-slot="${slot}" aria-label="${esc(issue.title || 'Release')}" tabindex="-1">
    <span class="about-release-cover">${cover}</span>
    <span class="about-release-card-title">${esc(issue.title || 'Untitled release')}</span>
    <span class="about-release-card-meta">${esc(aboutReleaseMeta(issue))}</span>
  </button>`;
}

function aboutReleaseRenderCards() {
  const track = document.getElementById('aboutReleaseTrack');
  if (!track) return;
  const items = aboutReleaseState.items;
  if (!items.length) return;
  const cards = [
    { issue: items[items.length - 1], index: items.length - 1, clone: 'leading' },
    ...items.map((issue, index) => ({ issue, index, clone: 'real' })),
    { issue: items[0], index: 0, clone: 'trailing' }
  ];
  track.innerHTML = cards.map(({ issue, index, clone }, slot) => aboutReleaseCardHtml(issue, index, clone, slot)).join('');
  track.querySelectorAll('[data-about-release-index]').forEach(card => {
    card.addEventListener('click', () => {
      const index = Number(card.dataset.aboutReleaseIndex);
      const issue = aboutReleaseState.items[index];
      if (!issue || !issue.id) return;
      /* Every visible cover is a real release link. Selecting a side preview
         and opening its reader happen in one click; browsing remains available
         through drag, swipe, wheel, and the arrow controls. */
      aboutReleaseSetActive(index);
      releases = aboutReleaseState.items.slice();
      openReader(issue.id);
    });
  });
}

function aboutReleaseApplyClasses() {
  const track = document.getElementById('aboutReleaseTrack');
  if (!track) return;
  const activeIndex = aboutReleaseState.index;
  const lastIndex = aboutReleaseState.items.length - 1;
  track.querySelectorAll('[data-about-release-index]').forEach(card => {
    const cardIndex = Number(card.dataset.aboutReleaseIndex);
    const clone = card.dataset.aboutReleaseClone;
    const active = clone === 'real' && cardIndex === activeIndex;
    const side = !active && (
      (clone === 'real' && (cardIndex === activeIndex - 1 || cardIndex === activeIndex + 1)) ||
      (clone === 'leading' && activeIndex === 0) ||
      (clone === 'trailing' && activeIndex === lastIndex)
    );
    card.classList.toggle('active', active);
    card.classList.toggle('side', side);
    card.classList.toggle('remote', !active && !side);
    card.setAttribute('aria-selected', String(active));
    card.title = 'Open release reader';
    card.tabIndex = active ? 0 : -1;
  });
}

function aboutReleaseScrollToCard(card, behavior) {
  const viewport = document.getElementById('aboutReleaseViewport');
  if (!viewport || !card) return;
  const left = Math.max(0, card.offsetLeft - (viewport.clientWidth - card.offsetWidth) / 2);
  viewport.scrollTo({ left, behavior: behavior || 'auto' });
}

function aboutReleaseSetActive(index, options) {
  const items = aboutReleaseState.items;
  if (!items.length) return;
  const opts = options || {};
  const next = Math.max(0, Math.min(index, items.length - 1));
  aboutReleaseState.index = next;
  const track = document.getElementById('aboutReleaseTrack');
  const viewport = document.getElementById('aboutReleaseViewport');
  if (!track) return;
  aboutReleaseState.index = Math.max(0, Math.min(next, items.length - 1));
  aboutReleaseApplyClasses();
  const prev = document.getElementById('aboutReleasePrev');
  const nextButton = document.getElementById('aboutReleaseNext');
  if (prev) prev.disabled = aboutReleaseState.index <= 0;
  if (nextButton) nextButton.disabled = aboutReleaseState.index >= items.length - 1;
  const caption = document.getElementById('aboutReleaseCaption');
  if (caption) {
    const issue = items[aboutReleaseState.index];
    caption.innerHTML = `<strong>${esc(issue.title || 'Untitled release')}</strong>${aboutReleaseMeta(issue) ? PUBLIC_META_SEPARATOR + esc(aboutReleaseMeta(issue)) : ''}`;
  }
  if (!opts.skipScroll) {
    const activeCard = track.querySelector(`[data-about-release-clone="real"][data-about-release-index="${aboutReleaseState.index}"]`);
    if (activeCard) aboutReleaseScrollToCard(activeCard, window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');
  }
}

function aboutReleaseWire() {
  const viewport = document.getElementById('aboutReleaseViewport');
  const track = document.getElementById('aboutReleaseTrack');
  const prev = document.getElementById('aboutReleasePrev');
  const next = document.getElementById('aboutReleaseNext');
  if (!viewport || !track || !prev || !next) return;
  prev.addEventListener('click', () => aboutReleaseSetActive(aboutReleaseState.index - 1));
  next.addEventListener('click', () => aboutReleaseSetActive(aboutReleaseState.index + 1));
  viewport.addEventListener('keydown', event => {
    if (event.key === 'ArrowLeft') { event.preventDefault(); aboutReleaseSetActive(aboutReleaseState.index - 1); }
    if (event.key === 'ArrowRight') { event.preventDefault(); aboutReleaseSetActive(aboutReleaseState.index + 1); }
  });
  let wheelDelta = 0;
  let wheelLockedUntil = 0;
  viewport.addEventListener('wheel', event => {
    const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
    if (Math.abs(delta) < 1) return;
    event.preventDefault();
    if (Date.now() < wheelLockedUntil) return;
    wheelDelta += delta;
    if (Math.abs(wheelDelta) < 12) return;
    const direction = wheelDelta > 0 ? 1 : -1;
    wheelDelta = 0;
    wheelLockedUntil = Date.now() + 560;
    aboutReleaseSetActive(aboutReleaseState.index + direction);
  }, { passive: false });

  let dragStartX = 0;
  let dragStartScroll = 0;
  let dragging = false;
  let dragPointerId = null;
  let suppressClick = false;
  viewport.addEventListener('pointerdown', event => {
    if (event.pointerType !== 'mouse' || event.button !== 0) return;
    dragging = true;
    dragPointerId = event.pointerId;
    suppressClick = false;
    dragStartX = event.clientX;
    dragStartScroll = viewport.scrollLeft;
  });
  viewport.addEventListener('pointermove', event => {
    if (!dragging || event.pointerId !== dragPointerId || event.buttons !== 1) return;
    const dx = event.clientX - dragStartX;
    if (Math.abs(dx) > 6) {
      suppressClick = true;
      /* Capture only after the pointer has moved far enough to be a drag.
         Capturing on pointerdown retargets a normal button click to the
         viewport, so the active release card never receives its click. */
      viewport.setPointerCapture?.(event.pointerId);
    }
    if (suppressClick) viewport.scrollLeft = dragStartScroll - dx;
  });
  viewport.addEventListener('pointerup', event => {
    if (!dragging || event.pointerId !== dragPointerId) return;
    dragging = false;
    if (viewport.hasPointerCapture?.(event.pointerId)) viewport.releasePointerCapture(event.pointerId);
    dragPointerId = null;
  });
  viewport.addEventListener('pointercancel', event => {
    if (event.pointerId !== dragPointerId) return;
    dragging = false;
    if (viewport.hasPointerCapture?.(event.pointerId)) viewport.releasePointerCapture(event.pointerId);
    dragPointerId = null;
  });
  viewport.addEventListener('click', event => {
    if (!suppressClick) return;
    event.preventDefault();
    event.stopPropagation();
    suppressClick = false;
  }, true);

  viewport.addEventListener('scroll', () => {
    if (aboutReleaseState.scrollFrame) return;
    aboutReleaseState.scrollFrame = requestAnimationFrame(() => {
      aboutReleaseState.scrollFrame = 0;
      const cards = [...viewport.querySelectorAll('[data-about-release-index]')];
      if (!cards.length) return;
      const center = viewport.getBoundingClientRect().left + viewport.clientWidth / 2;
      let nearest = cards[0];
      let distance = Infinity;
      cards.forEach(card => {
        const box = card.getBoundingClientRect();
        const current = Math.abs((box.left + box.width / 2) - center);
        if (current < distance) { distance = current; nearest = card; }
      });
      const index = Number(nearest.dataset.aboutReleaseIndex);
      if (index !== aboutReleaseState.index) aboutReleaseSetActive(index, { skipScroll: true });
      if (nearest.dataset.aboutReleaseClone !== 'real') {
        requestAnimationFrame(() => {
          const real = track.querySelector(`[data-about-release-clone="real"][data-about-release-index="${index}"]`);
          if (real) aboutReleaseScrollToCard(real, 'auto');
        });
      }
    });
  }, { passive: true });
}

async function renderAboutReleaseCarousel() {
  const root = document.getElementById('aboutReleaseCarousel');
  if (!root || aboutReleaseState.ready) return;
  root.hidden = false;
  aboutReleaseStatus('Loading releases…');
  let list;
  try {
    if (!sb) {
      list = JSON.parse(localStorage.getItem('tw_releases') || '[]').filter(issue => issue.status === 'published');
    } else {
      list = await Data.publicResource('releases');
    }
  } catch (_) {
    aboutReleaseStatus('Could not load releases.');
    return;
  }
  aboutReleaseState.items = Array.isArray(list) ? list.filter(issue => issue && (issue.cover_url || issue.title)) : [];
  releases = aboutReleaseState.items.slice();
  if (!aboutReleaseState.items.length) {
    aboutReleaseStatus('No public releases yet.');
    return;
  }
  aboutReleaseState.ready = true;
  aboutReleaseState.index = 0;
  aboutReleaseStatus('');
  aboutReleaseRenderCards();
  aboutReleaseWire();
  aboutReleaseSetActive(0);
}

function ensureAboutReleases() {
  if (!document.getElementById('aboutReleaseCarousel') || aboutReleasePromise) return;
  aboutReleasePromise = renderAboutReleaseCarousel().finally(() => {
    aboutReleasePromise = null;
  });
}

function releaseCardHtml(issue) {
  const cover = issue.cover_url || '';
  const coverHtml = cover
    ? imgTag(cover, [280, 560], '(max-width: 480px) 100vw, (max-width: 900px) 50vw, 280px', ' alt="" loading="lazy" decoding="async"')
    : `<div class="release-cover-text">${esc((issue.title||'?').charAt(0))}</div>`;
  const prov = detectProvider(issue.heyzine_url);
  const catLabel = RELEASE_CAT_LABELS[issue.category] || 'Magazine';
  return `
    <div class="release-card" data-release-id="${esc(issue.id)}" data-release-cat="${esc(issue.category||'magazine')}" role="button" tabindex="0">
      <div class="release-cover">
        ${coverHtml}
        <span class="release-cat-badge">${esc(catLabel)}</span>
      </div>
      <div class="release-info">
        <h3>${esc(issue.title)}</h3>
        <div class="release-meta">${esc(issue.volume || '')}${issue.volume && issue.issue_date ? PUBLIC_META_SEPARATOR : ''}${esc(fmtDate(issue.issue_date))}</div>
        ${prov ? `<div style="margin-top:6px"><span class="platform-tag">${esc(PROVIDERS[prov].label)}</span></div>` : ''}
        <div class="release-open-hint">Open reader →</div>
      </div>
    </div>
  `;
}

function wireReleaseCards(container) {
  container.querySelectorAll('[data-release-id]').forEach(el => {
    el.addEventListener('click', () => openReader(el.dataset.releaseId));
    twWireCardKeyboard(el, () => openReader(el.dataset.releaseId));
  });
  twWirePrefetch(container);
}

async function renderReleasesPage() {
  const grid = $('#releasesGrid');
  grid.innerHTML = twSkelGrid(8);
  try {
    releases = await Data.listPublishedReleases();
  } catch (err) {
    twShowError(grid, 'Could not load archives.', () => renderReleasesPage());
    return;
  }
  if (!releases.length) {
    grid.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:60px 20px;color:var(--ink-3)"><h3 style="font-family:var(--serif);color:var(--ink-2);font-weight:500">No archives yet</h3><p style="font-family:var(--sans);font-size:.85rem">Issues will appear here as they are uploaded.</p></div>';
    return;
  }
  const filtered = archiveFilter === 'all' ? releases : releases.filter(r => (r.category||'magazine') === archiveFilter);
  if (!filtered.length) {
    grid.innerHTML = `<div style="grid-column:1/-1;text-align:center;padding:60px 20px;color:var(--ink-3)"><h3 style="font-family:var(--serif);color:var(--ink-2);font-weight:500">No ${esc(RELEASE_CAT_LABELS[archiveFilter]||archiveFilter)} issues yet</h3></div>`;
    return;
  }
  grid.innerHTML = filtered.map(releaseCardHtml).join('');
  wireReleaseCards(grid);
}

async function renderVideosPage() {
  const grid = $('#videoGrid');
  if (!grid) return;
  grid.innerHTML = twSkelGrid(6);
  let list = [];
  try {
    list = await Data.listVideos();
  } catch (err) {
    twShowError(grid, 'Could not load videos.', () => renderVideosPage());
    return;
  }
  if (!list.length) {
    grid.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:60px 20px;color:var(--ink-3)"><h3 style="font-family:var(--serif);color:var(--ink-2);font-weight:500">No videos yet</h3><p style="font-family:var(--sans);font-size:.85rem">Broadcast segments and reels will appear here.</p></div>';
    return;
  }
  // filter by chosen sub-category (videoCatFilter), defaulting stored subcategory to 'tvb'
  const filtered = list.filter(v => {
    const sub = (v.subcategory || 'tvb');
    return videoCatFilter === 'all' || sub === videoCatFilter;
  });

  const SUBCAT_LABELS = { tvb:'News Broadcast', mojo:'MoJo', reels:'Reels', animations:'Animations' };
  grid.innerHTML = filtered.map(v => {
    const thumb = v.thumbnail_url || youtubeThumb(v);
    const credits = [];
    const j = (arr) => arr.filter(Boolean).join(', ');
    const vj = j([v.videojournalist, v.videojournalist_2, v.videojournalist_3]);
    const bc = j([v.broadcasters, v.broadcaster_2]);
    const ct = j([v.video_courtesy, v.video_courtesy_2]);
    const dr = j([v.director, v.director_2]);
    const wr = j([v.writer, v.writer_2, v.writer_3]);
    const an = j([v.animator, v.animator_2]);
    if (vj) credits.push('VJ: ' + esc(vj));
    if (bc) credits.push('Broadcaster: ' + esc(bc));
    if (dr) credits.push('Director: ' + esc(dr));
    if (wr) credits.push('Writer: ' + esc(wr));
    if (an) credits.push('Animator: ' + esc(an));
    if (v.editor) credits.push('Editor: ' + esc(v.editor));
    if (v.technicians) credits.push('Technical: ' + esc(v.technicians));
    if (ct) credits.push('Courtesy: ' + esc(ct));
    const isPortrait = (v.orientation || 'landscape') === 'portrait';
    const subLabel = SUBCAT_LABELS[v.subcategory || 'tvb'] || 'TVB';
    return `
      <div class="video-card${isPortrait ? ' portrait' : ''}" data-video-id="${esc(v.id)}" role="button" tabindex="0">
        <div class="video-thumb">
          ${thumb ? imgTag(thumb, [320, 640], SIZES.video, ' alt="" loading="lazy" decoding="async"') : ''}
          <span class="video-cat-badge">${esc(subLabel)}</span>
          <div class="video-play"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg></div>
        </div>
        <div class="video-body">
          <h3>${esc(v.title)}</h3>
          ${credits.length ? `<div class="video-credits">${credits.join(PUBLIC_META_SEPARATOR)}</div>` : ''}
        </div>
      </div>`;
  }).join('');

  grid.querySelectorAll('[data-video-id]').forEach(el => {
    el.addEventListener('click', () => openVideo(el.dataset.videoId, filtered));
    el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openVideo(el.dataset.videoId, filtered); } });
  });
  window.__videosCache = filtered;
  twWirePrefetch(grid);
}

async function renderMemoriamPage() {
  const list = $('#memoriamList');
  if (!list) return;
  list.innerHTML = twSkelGrid(4);
  let items = [];
  try {
    items = await Data.listMemoriam();
  } catch (err) {
    twShowError(list, 'Could not load Look Back.', () => renderMemoriamPage());
    return;
  }
  if (!items.length) {
    list.innerHTML = '<div style="text-align:center;padding:60px 20px;color:var(--ink-3)"><h3 style="font-family:var(--serif);color:var(--ink-2);font-weight:500">No terms yet</h3><p style="font-family:var(--sans);font-size:.85rem">Past editorial boards will appear here.</p></div>';
    return;
  }
  list.innerHTML = items.map(m => `
    <div class="memoriam-item" data-memoriam-id="${esc(m.id)}" role="button" tabindex="0">
      <div class="memoriam-photo">
        ${m.photo_url ? imgTag(m.photo_url, [400], '(max-width: 420px) 100vw, (max-width: 720px) 50vw, 260px', ' alt="" loading="lazy" decoding="async"') : `<div class="memoriam-fallback">${esc((m.school_year||'?').slice(0,4))}</div>`}
      </div>
      <div class="memoriam-body">
        <div class="memoriam-year">${esc(m.school_year||'')}</div>
        ${m.term_label ? `<div class="memoriam-term">${esc(m.term_label)}</div>` : ''}
      </div>
    </div>
  `).join('');
  list.querySelectorAll('[data-memoriam-id]').forEach(el => {
    el.addEventListener('click', () => openMemoriam(el.dataset.memoriamId, items));
    el.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openMemoriam(el.dataset.memoriamId, items); }
    });
  });
}

function openMemoriam(id, list) {
  const m = list.find(x => x.id === id);
  if (!m) return;
  lastFocused = document.activeElement;
  const photo = document.getElementById('memoriamModalPhoto');
  photo.innerHTML = m.photo_url
    ? imgTag(m.photo_url, [480, 960], '(max-width: 780px) 100vw, 520px', ' alt="" loading="lazy" decoding="async"')
    : `<div class="memoriam-fallback">${esc((m.school_year||'?').slice(0,4))}</div>`;
  document.getElementById('memoriamModalYear').textContent = m.school_year || '';
  document.getElementById('memoriamModalTerm').textContent = m.term_label || '';
  const cap = document.getElementById('memoriamModalCaption');
  if (m.caption) { cap.textContent = m.caption; cap.style.display = 'block'; }
  else { cap.textContent = ''; cap.style.display = 'none'; }
  document.getElementById('memoriamOverlay').classList.add('open');
  lockScroll();
}
function closeMemoriam() {
  document.getElementById('memoriamOverlay').classList.remove('open');
  unlockScroll();
  if (lastFocused) lastFocused.focus();
}

function openReader(releaseId) {
  const issue = releases.find(i => i.id === releaseId);
  if (!issue) return;
  if (window.umami) window.umami.track('Release Opened', { title: issue.title || '' });
  const embed = flipbookEmbedUrl(issue.heyzine_url);
  if (!embed) { toast('No flipbook for this release yet', true); return; }
  lastFocused = document.activeElement;
  $('#readerTitle').textContent = issue.title || 'Release';
  $('#readerSub').textContent = (issue.volume ? issue.volume + PUBLIC_META_SEPARATOR : '') + fmtDate(issue.issue_date);
  const ext = $('#readerExtLink');
  ext.classList.remove('show');
  ext.href = '#';
  const stage = $('#readerStage');
  stage.innerHTML = '<div class="reader-loading"><div class="spinner"></div>Loading flipbook…</div>';
  $('#readerOverlay').classList.add('open');
  lockScroll();
  const iframe = document.createElement('iframe');
  iframe.src = embed;
  iframe.setAttribute('allowfullscreen', 'allowfullscreen');
  iframe.setAttribute('allow', 'autoplay; fullscreen; clipboard-write');
  iframe.className = 'fp-iframe';
  iframe.addEventListener('load', () => {
    const loader = stage.querySelector('.reader-loading');
    if (loader) loader.remove();
  });
  stage.appendChild(iframe);
}

function closeReader() {
  $('#readerOverlay').classList.remove('open');
  unlockScroll();
  $('#readerStage').innerHTML = '';
  if (lastFocused) lastFocused.focus();
}
$('#readerClose').addEventListener('click', closeReader);

function extractYouTubeId(url) {
  if (!url) return '';
  const u = String(url).trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(u)) return u;
  const patterns = [
    /youtu\.be\/([A-Za-z0-9_-]{11})/,
    /[?&]v=([A-Za-z0-9_-]{11})/,
    /\/embed\/([A-Za-z0-9_-]{11})/,
    /\/shorts\/([A-Za-z0-9_-]{11})/,
    /\/live\/([A-Za-z0-9_-]{11})/,
    /\/v\/([A-Za-z0-9_-]{11})/
  ];
  for (const p of patterns) {
    const m = u.match(p);
    if (m) return m[1];
  }
  return '';
}

function youtubeThumb(v) {
  if (!v || !v.video_url) return '';
  const id = extractYouTubeId(v.video_url);
  return id ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : '';
}

function isFacebookUrl(u) {
  return /facebook\.com|fb\.watch/i.test(String(u || ''));
}

function toEmbedUrl(url, platform) {
  const u = String(url || '').trim();
  if (!u) return '';
  platform = platform || (/youtu/i.test(u) ? 'youtube' : (/facebook|fb\.watch/i.test(u) ? 'facebook' : 'vimeo'));
  if (platform === 'youtube') {
    const id = extractYouTubeId(u);
    return id ? `https://www.youtube.com/embed/${id}?autoplay=1&rel=0&modestbranding=1` : u;
  }
  if (platform === 'vimeo') {
    const m = u.match(/vimeo\.com\/(\d+)/);
    return m ? `https://player.vimeo.com/video/${m[1]}?autoplay=1` : u;
  }
  return u;
}

function openVideo(id, list) {
  const v = list.find(x => x.id === id);
  if (!v) return;
  if (window.umami) window.umami.track('Video Opened', { title: v.title || '', platform: v.platform || '' });
  lastFocused = document.activeElement;
  $('#readerTitle').textContent = v.title || 'Video';
  $('#readerSub').textContent = v.published ? fmtDate(v.published) : '';

  const stage = $('#readerStage');
  const ext = $('#readerExtLink');

  if (isFacebookUrl(v.video_url)) {
    const thumb = v.thumbnail_url || '';
    stage.innerHTML = `
      <div class="fb-fallback-wrap">
        <div class="fb-fallback-inner">
          ${thumb ? imgTag(thumb, [400], '(max-width: 640px) 90vw, 400px', ' class="fb-fallback-img" alt="" decoding="async"') : ''}
          <div class="fb-fallback-label">Facebook video</div>
          <h3 class="fb-fallback-title">${esc(v.title||'')}</h3>
          ${v.description ? `<p class="fb-fallback-desc">${esc(v.description)}</p>` : ''}
          <a href="${esc(v.video_url)}" target="_blank" rel="noopener" class="btn btn-primary fb-fallback-btn">
            Watch on Facebook
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" style="width:14px;height:14px"><path d="M7 17 17 7M9 7h8v8"/></svg>
          </a>
          <div class="fb-fallback-note">Facebook doesn't allow embedding this video. It will open in a new tab.</div>
        </div>
      </div>`;
    ext.classList.remove('show');
    $('#readerOverlay').classList.add('open');
    lockScroll();
    return;
  }

  const embed = toEmbedUrl(v.video_url, v.platform);
  if (!embed) { toast('Cannot embed this video', true); return; }
  if (v.video_url) { ext.href = v.video_url; ext.classList.add('show'); }
  else { ext.classList.remove('show'); ext.href = '#'; }
  stage.innerHTML = '<div class="reader-loading"><div class="spinner"></div>Loading video…</div>';
  $('#readerOverlay').classList.add('open');
  lockScroll();
  const iframe = document.createElement('iframe');
  iframe.src = embed;
  iframe.setAttribute('allowfullscreen','allowfullscreen');
  iframe.setAttribute('allow','autoplay; fullscreen; picture-in-picture');
  iframe.className = 'fp-iframe';
  iframe.addEventListener('load', () => { const l = stage.querySelector('.reader-loading'); if (l) l.remove(); });
  stage.appendChild(iframe);
}

function renderBoard() {
  const grid = $('#boardGrid');
  if (!grid) return;
  grid.innerHTML = '';

  const totalEl = document.getElementById('boardTotalCount');
  if (totalEl) totalEl.textContent = String(boardMembers.length);

  const seenDepts = new Set();
  boardMembers.forEach(p => {
    const dept = p.group;
    if (seenDepts.has(dept)) return;
    seenDepts.add(dept);

    const deptMembers = boardMembers.filter(x => x.group === dept);

    const deptHead = document.createElement('div');
    const isFirst = seenDepts.size === 1;
    deptHead.style.cssText = `grid-column:1/-1;margin:${isFirst?'0':'28px'} 0 6px;padding-top:${isFirst?'0':'22px'};${isFirst?'':'border-top:1px solid var(--line)'}`;
    deptHead.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:baseline;gap:12px;flex-wrap:wrap"><h3 style="font-family:var(--serif);font-size:1.4rem;font-weight:900;margin:0;letter-spacing:-.02em;color:var(--ink)">${esc(dept)}</h3><span style="font-family:var(--sans);font-size:.7rem;font-weight:750;letter-spacing:.14em;text-transform:uppercase;color:var(--ink-4)">${deptMembers.length} ${deptMembers.length === 1 ? 'member' : 'members'}</span></div>`;
    grid.appendChild(deptHead);

    const seenSubs = new Set();
    deptMembers.forEach(m => {
      const sg = m.subgroup || null;
      if (seenSubs.has(sg)) return;
      seenSubs.add(sg);

      const members = deptMembers.filter(x => (x.subgroup || null) === sg);

      if (sg) {
        const sgHead = document.createElement('div');
        sgHead.style.cssText = 'grid-column:1/-1;margin:12px 0 2px';
        sgHead.innerHTML = `<span style="font-family:var(--sans);font-size:.66rem;font-weight:750;letter-spacing:.16em;text-transform:uppercase;color:var(--accent)">${esc(sg)}</span>`;
        grid.appendChild(sgHead);
      }

      members.forEach(m => {
        const el = document.createElement('div');
        el.className = 'board-card';
        el.setAttribute('tabindex','0');
        el.setAttribute('role','button');
        const photo = boardPhotos[m.name];
        const avatarHtml = photo ? imgTag(photo, [160], '', ' alt="" loading="lazy" decoding="async"') : esc(m.initials);
        const credit = boardCreditFor(m);
        // A small marker on the card too, so the credit is discoverable without
        // having to open the profile first.
        const creditMark = credit
          ? `<span class="board-credit-mark" title="${esc(credit.label)}" aria-label="${esc(credit.label)}">
               <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m8 6-6 6 6 6"/><path d="m16 6 6 6-6 6"/></svg>
             </span>`
          : '';
        el.innerHTML = `<div class="board-avatar">${avatarHtml}</div><h3>${esc(m.name)}${creditMark}</h3><div class="board-role">${esc(m.role)}</div><div class="board-program" style="font-family:var(--sans);font-size:.68rem;color:var(--ink-4);margin-top:6px;line-height:1.35">${esc(m.program||'')}</div>`;
        el.addEventListener('click', () => openBoardProfile(m.name));
        twWireCardKeyboard(el, () => openBoardProfile(m.name));
        grid.appendChild(el);
      });
    });
  });
}

function renderBoardAdmin() {
  const grid = $('#boardAdminGrid');
  if (!grid) return;
  // (Board data is static, no loading needed — just render immediately)
  grid.innerHTML = boardMembers.map(p => {
    const photo = boardPhotos[p.name];
    const avatarHtml = photo ? imgTag(photo, [160], '', ' alt="" loading="lazy" decoding="async"') : esc(p.initials);
    return `
      <div class="board-admin-card">
        <div class="board-admin-photo">${avatarHtml}</div>
        <h4>${esc(p.name)}</h4>
        <small>${esc(p.role)}</small>
        ${p.program && p.program !== '—' ? `<small style="opacity:.75">${esc(p.program)}</small>` : ''}
        <div class="board-admin-actions">
          <button class="btn btn-ghost btn-sm" data-upload-board="${esc(p.name)}">${photo ? 'Change' : 'Upload'}</button>
          ${photo ? `<button class="btn btn-ghost btn-sm" data-remove-board="${esc(p.name)}">Remove</button>` : ''}
        </div>
      </div>
    `;
  }).join('');
}

function populateBoardNames() {
  const dl = document.getElementById('boardNames');
  if (!dl) return;
  dl.innerHTML = boardMembers.map(p => `<option value="${esc(p.name)}">${esc(p.role)}</option>`).join('');
}

async function openBoardProfile(name) {
  const member = boardMembers.find(m => m.name === name);
  if (!member) return;
  lastFocused = document.activeElement;
  const published = await Data.listPublished();
  published.sort((a, b) => {
    const fa = a.featured ? 1 : 0;
    const fb = b.featured ? 1 : 0;
    return fb - fa;
  });
  articles = published;

  /* Credits live in the JSONB column for new articles and in the legacy
     fixed columns for old ones. getCredits() normalises both, so a board
     member sees every piece they are credited on regardless of when the
     article was published. */
  const byAuthor   = published.filter(a => getCredits(a).authors.includes(name));
  const byPhoto    = published.filter(a => getCredits(a).photojournalists.includes(name));
  const byLayout   = published.filter(a => getCredits(a).layout.includes(name));
  const byGraphics = published.filter(a => getCredits(a).graphics.includes(name));

  let allVideos = [];
  try { allVideos = await Data.listVideos(); } catch (e) { allVideos = []; }
  const nameLower = name.toLowerCase();
  const matchField = (val) => {
    if (!val) return false;
    return String(val).toLowerCase().split(',').map(s => s.trim()).includes(nameLower);
  };
  const hasAny = (v, keys) => keys.some(k => matchField(v[k]));
  const videoBroadcast = allVideos.filter(v => hasAny(v, ['broadcasters', 'broadcaster_2']));
  const videoTech      = allVideos.filter(v => matchField(v.technicians));
  const videoVJ        = allVideos.filter(v => hasAny(v, ['videojournalist', 'videojournalist_2', 'videojournalist_3']));
  const videoDirector  = allVideos.filter(v => hasAny(v, ['director', 'director_2']));
  const videoWriter    = allVideos.filter(v => hasAny(v, ['writer', 'writer_2', 'writer_3']));
  const videoAnimator  = allVideos.filter(v => hasAny(v, ['animator', 'animator_2']));
  const videoEditor    = allVideos.filter(v => matchField(v.editor));

  const photo = boardPhotos[name];
  $('#bpAvatar').innerHTML = photo ? imgTag(photo, [200], '', ' alt="" decoding="async"') : esc(member.initials);
  $('#bpName').textContent = member.name;
  $('#bpRole').textContent = member.role;
  if (member.program && member.program !== '—') {
    $('#bpGroup').textContent = member.group + PUBLIC_META_SEPARATOR + member.program;
  } else {
    $('#bpGroup').textContent = member.group;
  }

  /* Credit badge, shown only for members listed in BOARD_CREDITS. Cleared here
     rather than on close so switching straight from a credited profile to an
     uncredited one cannot leave a stale badge behind. */
  const credit = boardCreditFor(member);
  const creditEl = $('#bpCredit');
  if (creditEl) {
    creditEl.innerHTML = credit
      ? `<span class="bp-credit-badge" title="${esc(credit.label)}">
           <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m8 6-6 6 6 6"/><path d="m16 6 6 6-6 6"/></svg>
           <span>${esc(credit.label)}</span>
         </span>`
      : '';
  }

  const sections = [];
  if (byAuthor.length) sections.push({ label: 'As Author', items: byAuthor });
  if (byPhoto.length) sections.push({ label: 'As Photojournalist', items: byPhoto });
  if (byGraphics.length) sections.push({ label: 'As Graphics Artist', items: byGraphics });
  if (byLayout.length) sections.push({ label: 'As Layout Artist', items: byLayout });
  if (videoBroadcast.length) sections.push({ label: 'As Broadcaster', items: videoBroadcast, isVideo: true });
  if (videoVJ.length)        sections.push({ label: 'As Video Journalist', items: videoVJ, isVideo: true });
  if (videoDirector.length)  sections.push({ label: 'As Director', items: videoDirector, isVideo: true });
  if (videoWriter.length)    sections.push({ label: 'As Writer', items: videoWriter, isVideo: true });
  if (videoAnimator.length)  sections.push({ label: 'As Animator', items: videoAnimator, isVideo: true });
  if (videoEditor.length)    sections.push({ label: 'As Editor', items: videoEditor, isVideo: true });
  if (videoTech.length)      sections.push({ label: 'As Technical', items: videoTech, isVideo: true });

  if (!sections.length) {
    $('#bpBody').innerHTML = `<div class="bp-empty">No published works yet.</div>`;
  } else {
    $('#bpBody').innerHTML = sections.map(sec => `
      <div class="bp-section">
        <div class="bp-section-title">${esc(sec.label)} <span class="bp-section-count">| ${sec.items.length}</span></div>
        ${sec.items.map(a => {
          const isVideo = sec.isVideo;
          const thumbSrc = isVideo ? (a.thumbnail_url || youtubeThumb(a)) : a.thumbnail;
          const thumbHtml = thumbSrc ? imgTag(thumbSrc, [480, 960], SIZES.modal, ' alt="" decoding="async"') : esc(((isVideo ? a.title : (CAT_LABELS[a.cat]||'?'))||'?').charAt(0));
          const metaText = isVideo
            ? 'Video' + PUBLIC_META_SEPARATOR + esc(fmtDate(a.published || a.updated))
            : esc(CAT_LABELS[a.cat]||a.cat) + PUBLIC_META_SEPARATOR + esc(fmtDate(a.date));
          return `
            <div class="bp-article" ${isVideo ? `data-video-id="${esc(a.id)}"` : `data-article-id="${esc(a.id)}"`}>
              <div class="bp-article-thumb">${thumbHtml}</div>
              <div class="bp-article-info">
                <div class="bp-article-title">${esc(a.title)}</div>
                <div class="bp-article-meta">${metaText}</div>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `).join('');
    $$('#bpBody [data-article-id]').forEach(el => {
      el.addEventListener('click', () => { closeBoardProfile(); openArticle(el.dataset.articleId); });
    });
    $$('#bpBody [data-video-id]').forEach(el => {
      el.addEventListener('click', () => {
        closeBoardProfile();
        const v = allVideos.find(x => String(x.id) === String(el.dataset.videoId));
        if (v) openVideo(v.id, allVideos);
      });
    });
  }

  $('#boardProfileOverlay').classList.add('open');
  boardProfileOpen = true;
  lockScroll();
}

function closeBoardProfile() {
  $('#boardProfileOverlay').classList.remove('open');
  boardProfileOpen = false;
  unlockScroll();
  if (lastFocused) lastFocused.focus();
}
$('#boardProfileClose').addEventListener('click', closeBoardProfile);
$('#boardProfileOverlay').addEventListener('click', e => { if (e.target === $('#boardProfileOverlay')) closeBoardProfile(); });
$('#memoriamClose').addEventListener('click', closeMemoriam);
$('#memoriamOverlay').addEventListener('click', e => { if (e.target === $('#memoriamOverlay')) closeMemoriam(); });

function twGetShareUrl(a) {
  /* Derived from the current origin rather than a hardcoded workers.dev host, so
     shared links keep working on a custom domain (and in local testing). The
     path form matters: crawlers ignore #fragments, so a hash route would always
     preview the generic homepage card. */
  return location.origin + storyUrl(a);
}
function twRenderRelated(a) {
  const el = document.getElementById('modalRelated');
  if (!el) return;
  const pool = Array.isArray(articles) && articles.length > 1 ? articles : [];
  const related = pool
    .filter(x => x && x.id !== a.id && x.cat === a.cat && x.status === 'published' && !x.deleted_at)
    .sort((x, y) => new Date(y.date || 0) - new Date(x.date || 0))
    .slice(0, 3);
  if (!related.length) { el.innerHTML = ''; el.style.display = 'none'; return; }
  el.style.display = 'block';
  el.innerHTML = `
    <div class="related-label">More from ${esc(CAT_LABELS[a.cat] || a.cat || 'The Work')}</div>
    <div class="related-list">
      ${related.map(r => `
        <div class="related-item" data-related-id="${esc(r.id)}" role="button" tabindex="0">
          <div class="related-thumb">${r.thumbnail ? imgTag(r.thumbnail, [160], '', ' alt="" loading="lazy" decoding="async"') : esc((CAT_LABELS[r.cat]||'?').charAt(0))}</div>
          <div class="related-info">
            <div class="related-title">${esc(r.title)}</div>
            <div class="related-meta">${esc(r.author || 'Staff')}${PUBLIC_META_SEPARATOR}${esc(fmtDate(r.date))}</div>
          </div>
        </div>
      `).join('')}
    </div>
  `;
  el.querySelectorAll('[data-related-id]').forEach(item => {
    item.addEventListener('click', () => openArticle(item.dataset.relatedId));
    item.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openArticle(item.dataset.relatedId); }
    });
  });
}
/* Wrapper for the article-modal path. Delegates to twRenderShareTo so the
   modal and the story page share one implementation and one button order. */
function twRenderShare(a) {
  const el = document.getElementById('modalShare');
  if (!el) return;
  twRenderShareTo(el, a);
}

/* Canonical share-section renderer. Used by:
     - the article modal (via twRenderShare)
     - the SPA-rendered story page (via renderStoryPage)
     - the client-side re-render of worker-prerendered story pages (via route())
   Order is fixed here so all three paths produce identical markup:
     [Share (mobile)] · Messenger · Facebook · X · Copy link */
function twRenderShareTo(el, a) {
  if (!el) return;
  const url = twGetShareUrl(a);
  const enc = encodeURIComponent(url);
  const encTitle = encodeURIComponent(a.title || 'The Work');
  const isMobile = /android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent);
  const hasNativeShare = typeof navigator.share === 'function';

  el.innerHTML = `
    <div class="modal-share-label">Share this story</div>
    <div class="modal-share-buttons">
      ${hasNativeShare ? `
        <button class="share-btn" data-share="native" type="button">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><path d="M16 6l-4-4-4 4"/><path d="M12 2v13"/></svg>
          <span>Share</span>
        </button>
      ` : ''}
      <button class="share-btn" data-share="messenger" type="button">
        <svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2C6.5 2 2 6.1 2 11.2c0 2.9 1.4 5.5 3.7 7.2V22l3.4-1.9c.9.3 1.9.4 2.9.4 5.5 0 10-4.1 10-9.2S17.5 2 12 2zm1 12.4l-2.6-2.7-5 2.7L8.2 11l2.6 2.7 4.9-2.7-2.7 3.4z"/></svg>
        <span>Messenger</span>
      </button>
      <button class="share-btn" data-share="facebook" type="button">
        <svg viewBox="0 0 24 24" fill="currentColor"><path d="M22 12a10 10 0 1 0-11.6 9.9v-7H7.9V12h2.5V9.8c0-2.5 1.5-3.9 3.8-3.9 1.1 0 2.2.2 2.2.2v2.5h-1.3c-1.2 0-1.6.8-1.6 1.6V12h2.8l-.4 2.9h-2.4v7A10 10 0 0 0 22 12z"/></svg>
        <span>Facebook</span>
      </button>
      <button class="share-btn" data-share="x" type="button">
        <svg viewBox="0 0 24 24" fill="currentColor"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg>
        <span>X</span>
      </button>
      <button class="share-btn" data-share="copy" type="button">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
        <span>Copy link</span>
      </button>
    </div>
  `;

  el.querySelectorAll('[data-share]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const type = btn.dataset.share;
      if (type === 'copy') {
        try {
          await navigator.clipboard.writeText(url);
          toast('Link copied');
        } catch (e) {
          const ta = document.createElement('textarea');
          ta.value = url; ta.style.position = 'fixed'; ta.style.opacity = '0';
          document.body.appendChild(ta); ta.select();
          try { document.execCommand('copy'); toast('Link copied'); }
          catch (err) { toast('Could not copy link', true); }
          document.body.removeChild(ta);
        }
        return;
      }
      if (type === 'native') {
        try {
          await navigator.share({ title: a.title || 'The Work', text: a.excerpt || '', url: url });
        } catch (e) { /* user cancelled */ }
        return;
      }
      if (type === 'messenger') {
        if (isMobile) { window.location.href = 'fb-messenger://share?link=' + enc; }
        else { window.open('https://www.facebook.com/dialog/send?link=' + enc + '&redirect_uri=' + enc, '_blank', 'noopener,noreferrer,width=600,height=500'); }
        return;
      }
      if (type === 'facebook') {
        window.open('https://www.facebook.com/sharer/sharer.php?u=' + enc, '_blank', 'noopener,noreferrer,width=600,height=500');
        return;
      }
      if (type === 'x') {
        window.open('https://twitter.com/intent/tweet?url=' + enc + '&text=' + encTitle, '_blank', 'noopener,noreferrer,width=600,height=500');
        return;
      }
    });
  });
}

/* ---------- Image lightbox ----------
   Opened by clicking a story hero or an article-modal hero. The story hero
   caps at 70vh and the modal hero caps at 60vh, so this is where the reader
   can actually see a full-size infographic. */
let twLightboxOpen = false;
let twLightboxReturnFocus = null;

function twOpenLightbox(src, alt) {
  if (!src) return;
  const overlay = document.getElementById('twLightbox');
  const img = document.getElementById('twLightboxImg');
  if (!overlay || !img) return;
  twLightboxReturnFocus = document.activeElement;
  img.src = src;
  img.alt = alt || '';
  overlay.classList.add('open');
  twLightboxOpen = true;
  lockScroll();
  const closeBtn = document.getElementById('twLightboxClose');
  if (closeBtn) closeBtn.focus();
}

function twCloseLightbox() {
  const overlay = document.getElementById('twLightbox');
  if (!overlay || !twLightboxOpen) return;
  overlay.classList.remove('open');
  const img = document.getElementById('twLightboxImg');
  if (img) { img.removeAttribute('src'); img.alt = ''; }
  twLightboxOpen = false;
  unlockScroll();
  if (twLightboxReturnFocus && typeof twLightboxReturnFocus.focus === 'function') {
    try { twLightboxReturnFocus.focus(); } catch (_) {}
  }
  twLightboxReturnFocus = null;
}

document.addEventListener('click', (e) => {
  if (!twLightboxOpen) return;
  if (e.target === document.getElementById('twLightbox')) {
    twCloseLightbox();
    return;
  }
});
document.getElementById('twLightboxClose')?.addEventListener('click', twCloseLightbox);

/* Delegated listener so the images injected by renderStoryPage() and by the
   article modal both pick this up without re-wiring on every render. */
document.addEventListener('click', (e) => {
  const heroImg = e.target.closest('.story-hero img, .modal-hero img');
  if (heroImg) {
    const src = heroImg.currentSrc || heroImg.getAttribute('src');
    twOpenLightbox(src, heroImg.getAttribute('alt') || '');
    return;
  }
  /* Clicking the padding around a contained image also opens it. */
  const heroBox = e.target.closest('.story-hero, .modal-hero');
  if (heroBox && !e.target.closest('a, button')) {
    const inner = heroBox.querySelector('img');
    if (inner) {
      const src = inner.currentSrc || inner.getAttribute('src');
      twOpenLightbox(src, inner.getAttribute('alt') || '');
    }
  }
});


let articleOpenToken = 0;
async function openArticle(id) {
  /* The body fetch below is awaited while the modal is already opening. Click
     card A then card B quickly and A's body can land inside B's modal. Each
     open takes a token; if a newer open has started, bail before writing. */
  const myToken = ++articleOpenToken;
  const a = articles.find(x => x.id === id);
  if (!a) return;
  // Reading a story is the strongest signal that this is worth installing.
  window.dispatchEvent(new CustomEvent('tw:article-open'));
  if (window.umami) window.umami.track('Article Read', { title: a.title || '', cat: a.cat || '' });

  // Fetch body on demand if not already loaded (list query no longer includes it)
  if (!a.body && sb) {
    try { a.body = await Data.fetchBody(a.id); } catch (e) { a.body = ''; }
    if (myToken !== articleOpenToken) return;
  }

  // Fire-and-forget view counter, deduped per browser for 6 hours
  if (sb && a.status === 'published') {
    try {
      const key = 'tw_viewed_' + a.id;
      const last = parseInt(localStorage.getItem(key) || '0', 10);
      const now = Date.now();
      if (now - last > 6 * 60 * 60 * 1000) {
        sb.rpc('increment_article_views', { article_id: a.id })
          .then(() => { try { localStorage.setItem(key, String(now)); } catch(e) {} })
          .catch(() => {});
      }
    } catch(e) {}
  }

  lastFocused = document.activeElement;
  articleModalSeo = a.status === 'published' && !location.hash.startsWith('#/admin');
  if (articleModalSeo) {
    articleReturnUrl = location.pathname + location.search + location.hash;
    if (location.pathname !== storyUrl(a)) history.pushState({ twStoryId: a.id }, '', storyUrl(a));
    updateArticleMeta(a);
  }
  $('#modalCat').textContent = CAT_LABELS[a.cat] || a.cat;
  $('#modalTitle').textContent = a.title;
  $('#modalTitle').dataset.articleId = String(a.id);
  document.querySelector('[data-current-story-id]')?.setAttribute('data-current-story-id', String(a.id));
  const excerptEl = document.getElementById('modalExcerpt');
  if (excerptEl) {
    const exc = String(a.excerpt || '').trim();
    const bodyLower = String(a.body || '').replace(/\s+/g, ' ').toLowerCase();
    const excLower = exc.replace(/\s+/g, ' ').toLowerCase();
    // Hide excerpt if its opening ~80 chars already appear in the body's first 250 chars
    const isDup = excLower && bodyLower && bodyLower.slice(0, 250).indexOf(excLower.slice(0, 80)) !== -1;
    if (exc && !isDup) { excerptEl.textContent = exc; excerptEl.style.display = 'block'; }
    else { excerptEl.textContent = ''; excerptEl.style.display = 'none'; }
  }

  const c = getCredits(a);
  const creditLines = [];
  /* A missing byline is normal for staff-written pieces (news, editorial,
     standpoints), so fall back to the publication rather than dropping the
     Writer row entirely - readers expect to see *someone* attributed. */
  const authorValue = c.authors.length ? c.authors.join(' & ') : 'The Work Staff';
  const authorNames = c.authors.length ? c.authors : [];
  creditLines.push({ label: 'Writer', value: authorValue, names: authorNames });
  if (c.photojournalists.length) creditLines.push({ label: 'Photos',   value: c.photojournalists.join(' & '), names: c.photojournalists });
  if (c.courtesy.length)         creditLines.push({ label: 'Courtesy', value: c.courtesy.join(', '),          names: [] });
  if (c.graphics.length)         creditLines.push({ label: 'Graphics', value: c.graphics.join(' & '),         names: c.graphics });
  if (c.layout.length)           creditLines.push({ label: 'Layout',   value: c.layout.join(' & '),           names: c.layout });

  const metaBits = [];
  if (a.date) metaBits.push(fmtDate(a.date));
  if (a.read) metaBits.push(a.read + ' read');

  $('#modalMeta').innerHTML = `
    <div class="modal-credits">
      ${creditLines.map(c => `<div class="modal-credit-row"><span class="modal-credit-label">${esc(c.label)}</span><span class="modal-credit-value">${esc(c.value)}</span></div>`).join('')}
    </div>
    ${metaBits.length ? `<div style="width:100%;font-size:.72rem;color:var(--ink-4);margin-top:10px">${esc(metaBits.join(PUBLIC_META_SEPARATOR))}</div>` : ''}
  `;

  const letter = esc((CAT_LABELS[a.cat]||'?').charAt(0));
  $('#modalHero').innerHTML = a.thumbnail
    ? `<div class="modal-hero-bg" style="background-image:url('${esc(imgUrl(a.thumbnail, 160))}')"></div>${imgTag(a.thumbnail, [480, 1080], SIZES.modal, ' alt="" loading="lazy" decoding="async"')}`
    : `<span class="modal-hero-text">${letter}</span>`;
  $('#modalContent').innerHTML = renderArticleBody(a.body) || `<p>${esc(a.excerpt||'')}</p>`;
  twRenderRelated(a);
  twRenderShare(a);

  try {
    const schema = {
      '@context': 'https://schema.org',
      '@type': 'NewsArticle',
      headline: a.title,
      description: a.excerpt || (a.body || '').slice(0, 160),
      datePublished: a.date || undefined,
      dateModified: a.updated || a.date || undefined,
      articleSection: CAT_LABELS[a.cat] || a.cat,
      author: {
        '@type': 'Person',
        name: a.author2 ? (a.author + ' & ' + a.author2) : a.author
      },
      publisher: {
        '@type': 'Organization',
        name: 'The Work',
        logo: {
          '@type': 'ImageObject',
          url: 'https://thework.tw78.workers.dev/logo-tw.png'
        }
      },
      /* Route through the same-origin proxy: search engines and social
         crawlers fetch JSON-LD image values directly, so leaving the raw
         Supabase URL here was a cached egress leak - every crawl = 1
         Supabase render request, on top of the og:image one. */
      image: a.thumbnail ? socialCardUrl(a.thumbnail) : undefined,
      mainEntityOfPage: {
        '@type': 'WebPage',
        '@id': new URL(storyUrl(a), location.origin).href
      }
    };
    let ld = document.getElementById('tw-article-jsonld');
    if (!ld) {
      ld = document.createElement('script');
      ld.id = 'tw-article-jsonld';
      ld.type = 'application/ld+json';
      document.head.appendChild(ld);
    }
    ld.textContent = JSON.stringify(schema);
  } catch (e) { /* silent */ }

  $('#modalOverlay').classList.add('open');
  modalOpen = true;
  lockScroll();
  $('#modalClose').focus();
}
function closeArticle(syncUrl = true) {
  $('#modalOverlay').classList.remove('open');
  modalOpen = false;
  unlockScroll();
  if (articleModalSeo) {
    if (syncUrl && storyRouteId()) history.replaceState(null, '', articleReturnUrl || '/#/');
    updateArticleMeta(null);
  }
  articleReturnUrl = '';
  articleModalSeo = false;
  if (lastFocused) lastFocused.focus();
}
$('#modalClose').addEventListener('click', closeArticle);
const modalGoArticleBtn = document.getElementById('modalGoArticle');
if (modalGoArticleBtn) {
  modalGoArticleBtn.addEventListener('click', () => {
    const titleEl = document.getElementById('modalTitle');
    const id = (titleEl && titleEl.dataset && titleEl.dataset.articleId)
      ? String(titleEl.dataset.articleId)
      : '';
    if (!id) return;
    /* Look up the full story so the slug in the URL matches the title.
       Fall back to a generic slug if the list is out of sync - the worker
       only uses the id portion of the path to fetch the article, so the
       slug is purely cosmetic. */
    const story = Array.isArray(articles)
      ? articles.find(x => String(x.id) === String(id))
      : null;
    const slug = story ? slugifyStoryTitle(story.title) : 'story';
    window.location.assign(`/stories/${slug}/${encodeURIComponent(id)}`);
  });
}
$('#modalOverlay').addEventListener('click', e => { if (e.target === $('#modalOverlay')) closeArticle(); });

document.addEventListener('keydown', e => {
  const openDialogs = Array.from(document.querySelectorAll('.modal-overlay.open, .reader-overlay.open'));
  const dialog = openDialogs[openDialogs.length - 1];
  if (e.key === 'Tab' && dialog) {
    const focusable = Array.from(dialog.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'))
      .filter(el => el.getClientRects().length > 0);
    if (!focusable.length) { e.preventDefault(); return; }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (e.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) {
      e.preventDefault(); last.focus();
    } else if (!e.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) {
      e.preventDefault(); first.focus();
    }
    return;
  }
  if (e.key !== 'Escape') return;
  if (twLightboxOpen) { twCloseLightbox(); return; }
  if ($('#historyOverlay').classList.contains('open')) {
    $('#historyOverlay').classList.remove('open');
    unlockScroll();
    return;
  }
  if ($('#importOverlay').classList.contains('open')) { closeImportArticle(); return; }
  if ($('#readerOverlay').classList.contains('open')) { closeReader(); return; }
  if ($('#cropOverlay').classList.contains('open')) { closeCropModal(); return; }
  if ($('#memoriamOverlay').classList.contains('open')) { closeMemoriam(); return; }
  if (boardProfileOpen) closeBoardProfile();
  else if (modalOpen) closeArticle();
  else if ($('#loginOverlay').classList.contains('open')) $('#loginOverlay').classList.remove('open');
  else if ($('#confirmOverlay').classList.contains('open')) closeConfirm();
});

const crop = { img:null, natW:0, natH:0, baseScale:1, zoom:1, offsetX:0, offsetY:0, name:null, dragging:false, startX:0, startY:0, origOffsetX:0, origOffsetY:0 };

function openCropModal(file, name) {
  if (!file || !file.type.startsWith('image/')) { toast('Not an image', true); return; }
  const reader = new FileReader();
  reader.onload = e => {
    const img = new Image();
    img.onload = () => {
      crop.img = img; crop.natW = img.width; crop.natH = img.height;
      crop.name = name; crop.zoom = 1; crop.offsetX = 0; crop.offsetY = 0;
      const imgEl = document.getElementById('cropImg');
      imgEl.src = e.target.result;
      document.getElementById('cropZoom').value = 1;
      document.getElementById('cropOverlay').classList.add('open');
      lockScroll();
      requestAnimationFrame(() => requestAnimationFrame(() => {
        const stage = document.getElementById('cropStage');
        const rect = stage.getBoundingClientRect();
        if (rect.width && rect.height) {
          const bs = Math.max(rect.width / crop.natW, rect.height / crop.natH);
          const imgH = crop.natH * bs;
          const overflowY = Math.max(0, imgH - rect.height);
          crop.offsetY = overflowY * 0.15;
        }
        applyCropTransform();
      }));
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
}

function applyCropTransform(retries) {
  retries = retries || 0;
  if (!crop.img) return;
  const stage = document.getElementById('cropStage');
  const imgEl = document.getElementById('cropImg');
  const rect = stage.getBoundingClientRect();
  if ((!rect.width || !rect.height) && retries < 10) { setTimeout(() => applyCropTransform(retries + 1), 30); return; }
  if (!rect.width || !rect.height) return;
  const bs = Math.max(rect.width / crop.natW, rect.height / crop.natH);
  const s = bs * crop.zoom;
  imgEl.style.width = crop.natW + 'px';
  imgEl.style.height = crop.natH + 'px';
  imgEl.style.transform = `translate(calc(-50% + ${crop.offsetX}px), calc(-50% + ${crop.offsetY}px)) scale(${s})`;
  drawCropPreview();
}

function drawCropPreview() {
  if (!crop.img) return;
  const canvas = document.getElementById('cropPreview');
  if (!canvas) return;
  const stage = document.getElementById('cropStage');
  const rect = stage.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const OUT = canvas.width;
  const k = OUT / rect.width;
  const bs = Math.max(rect.width / crop.natW, rect.height / crop.natH);
  const s = bs * crop.zoom * k;
  const dw = crop.natW * s;
  const dh = crop.natH * s;
  const cx = OUT / 2 + crop.offsetX * k;
  const cy = OUT / 2 + crop.offsetY * k;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, OUT, OUT);
  ctx.save();
  ctx.beginPath();
  ctx.arc(OUT/2, OUT/2, OUT/2 - 1, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, OUT, OUT);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(crop.img, cx - dw/2, cy - dh/2, dw, dh);
  ctx.restore();
}

function closeCropModal() {
  document.getElementById('cropOverlay').classList.remove('open');
  unlockScroll();
  crop.img = null; crop.name = null;
}

async function saveCrop() {
  if (!crop.img || !crop.name) return;
  const stage = document.getElementById('cropStage');
  const rect = stage.getBoundingClientRect();
  const OUT = 600;
  const k = OUT / rect.width;
  const bs = Math.max(rect.width / crop.natW, rect.height / crop.natH);
  const s = bs * crop.zoom * k;
  const dw = crop.natW * s, dh = crop.natH * s;
  const cx = OUT / 2 + crop.offsetX * k;
  const cy = OUT / 2 + crop.offsetY * k;
  const canvas = document.createElement('canvas');
  canvas.width = OUT; canvas.height = OUT;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#000';
  ctx.fillRect(0,0,OUT,OUT);
  ctx.drawImage(crop.img, cx - dw/2, cy - dh/2, dw, dh);
  const blob = await new Promise(res => canvas.toBlob(b => res(b), 'image/jpeg', 0.9));
  if (!blob) { toast('Could not process image', true); return; }
  const name = crop.name;
  closeCropModal();
  try {
    toast('Uploading…');
    const url = await Data.uploadBoardPhoto(blob);
    await Data.saveBoardPhoto(name, url);
    boardPhotos[name] = url;
    renderBoardAdmin(); renderBoard();
    toast('Photo saved');
  } catch (err) { toast('Upload failed: ' + safeErrorText(err), true); }
}

document.getElementById('cropCancel').addEventListener('click', closeCropModal);
document.getElementById('cropSave').addEventListener('click', saveCrop);
document.getElementById('cropOverlay').addEventListener('click', e => { if (e.target === document.getElementById('cropOverlay')) closeCropModal(); });
document.getElementById('cropZoom').addEventListener('input', e => { crop.zoom = parseFloat(e.target.value); applyCropTransform(); });

document.getElementById('cropCenter').addEventListener('click', () => {
  if (!crop.img) return;
  const stage = document.getElementById('cropStage');
  const rect = stage.getBoundingClientRect();
  const bs = Math.max(rect.width / crop.natW, rect.height / crop.natH);
  const imgH = crop.natH * bs;
  const overflowY = Math.max(0, imgH - rect.height);
  crop.zoom = 1;
  crop.offsetX = 0;
  crop.offsetY = overflowY * 0.15;
  document.getElementById('cropZoom').value = 1;
  applyCropTransform();
});

(function initCropDrag(){
  const stage = document.getElementById('cropStage');
  stage.addEventListener('pointerdown', e => {
    if (!crop.img) return;
    crop.dragging = true;
    crop.startX = e.clientX; crop.startY = e.clientY;
    crop.origOffsetX = crop.offsetX; crop.origOffsetY = crop.offsetY;
    stage.classList.add('dragging');
    try { stage.setPointerCapture(e.pointerId); } catch(_) {}
  });
  stage.addEventListener('pointermove', e => {
    if (!crop.dragging) return;
    crop.offsetX = crop.origOffsetX + (e.clientX - crop.startX);
    crop.offsetY = crop.origOffsetY + (e.clientY - crop.startY);
    applyCropTransform();
  });
  const end = e => { if (!crop.dragging) return; crop.dragging = false; stage.classList.remove('dragging'); try { stage.releasePointerCapture(e.pointerId); } catch(_) {} };
  stage.addEventListener('pointerup', end);
  stage.addEventListener('pointercancel', end);
})();

async function renderReleasesAdmin() {
  const list = await Data.listAllReleases();
  const el = $('#releaseList');
  if (!list.length) {
    el.innerHTML = '<div style="text-align:center;padding:56px 24px;color:var(--ink-3);font-family:var(--sans);font-size:.88rem">No releases yet. Click <strong>New Release</strong> to add one.</div>';
    return;
  }
  el.innerHTML = list.map(r => {
    const cover = r.cover_url || '';
    const coverHtml = cover ? imgTag(cover, [280, 560], '(max-width: 480px) 100vw, (max-width: 900px) 50vw, 280px', ' alt="" loading="lazy" decoding="async"') : '';
    const prov = detectProvider(r.heyzine_url);
    return `
      <div class="release-list-item">
        <div class="release-list-cover">${coverHtml}</div>
        <div class="release-list-info">
          <h4>${esc(r.title)}</h4>
                    <small>${esc(RELEASE_CAT_LABELS[r.category]||'Magazine')} · ${esc(r.volume || '—')} · ${esc(fmtDate(r.issue_date))} · <span class="badge ${r.status==='published'?'published':'draft'}">${r.status}</span>${prov ? ' · ' + esc(PROVIDERS[prov].label) : ''}</small>  
        </div>
        <div class="release-list-actions">
          <button class="icon-action" data-release-edit="${esc(r.id)}" title="Edit">✎</button>
          <button class="icon-action danger" data-release-del="${esc(r.id)}" title="Delete">✕</button>
        </div>
      </div>
    `;
  }).join('');
}

function renderReleaseCoverPreview() {
  const uploader = $('#releaseCoverUploader');
  const empty = $('#releaseCoverEmpty');
  const preview = $('#releaseCoverPreview');
  const img = $('#releaseCoverImg');
  const actions = $('#releaseCoverActions');
  const nameEl = $('#releaseCoverName');
  if (pendingReleaseCover) {
    const src = pendingReleaseCover.existing ? pendingReleaseCover.url : pendingReleaseCover.dataUrl;
    img.src = src;
    preview.style.display = 'grid';
    empty.style.display = 'none';
    uploader.classList.add('has-image');
    actions.style.display = 'flex';
    nameEl.textContent = pendingReleaseCover.existing ? 'Current cover' : (pendingReleaseCover.file?.name || 'cover.jpg');
  } else {
    img.src = '';
    preview.style.display = 'none';
    empty.style.display = 'flex';
    uploader.classList.remove('has-image');
    actions.style.display = 'none';
  }
}

function showReleaseForm(release) {
  $('#releaseFormPanel').style.display = 'block';
  $('#newReleaseBtn').style.display = 'none';
  if (release) {
    editingReleaseId = release.id;
    $('#releaseId').value = release.id;
    $('#releaseTitle').value = release.title || '';
    $('#releaseVolume').value = release.volume || '';
    $('#releaseDate').value = release.issue_date || todayISO();
    $('#releaseStatus').value = release.status || 'draft';
    $('#releaseCategory').value = release.category || 'magazine';
    $('#releaseFlipUrl').value = release.heyzine_url || '';
    setReleaseProvider(detectProvider(release.heyzine_url) || 'heyzine', { keepValue: true });
    $('#releaseFormTitle').textContent = 'Edit release';
    if (release.cover_url) {
      pendingReleaseCover = { existing: true, url: release.cover_url };
    } else {
      pendingReleaseCover = null;
    }
  } else {
    editingReleaseId = null;
    $('#releaseForm').reset();
    $('#releaseCategory').value = 'magazine';
    $('#releaseDate').value = todayISO();
    $('#releaseStatus').value = 'draft';
    $('#releaseCategory').value = 'magazine';
    $('#releaseFormTitle').textContent = 'New release';
    pendingReleaseCover = null;
    setReleaseProvider('heyzine', { keepValue: true });
  }
  renderReleaseCoverPreview();
  setTimeout(() => $('#releaseTitle').focus(), 60);
}

function hideReleaseForm() {
  $('#releaseFormPanel').style.display = 'none';
  $('#newReleaseBtn').style.display = 'inline-flex';
  editingReleaseId = null;
  pendingReleaseCover = null;
  $('#releaseForm').reset();
  $('#releaseCoverFile').value = '';
  setReleaseProvider('heyzine', { keepValue: true });
  renderReleaseCoverPreview();
}

$('#newReleaseBtn').addEventListener('click', () => showReleaseForm(null));
$('#releaseCancelBtn').addEventListener('click', hideReleaseForm);

$('#releaseProviderToggle').addEventListener('click', e => {
  const btn = e.target.closest('.provider-opt');
  if (!btn || btn.dataset.provider === releaseProvider) return;
  setReleaseProvider(btn.dataset.provider, { keepValue: true });
  $('#releaseFlipUrl').focus();
});

$('#releaseFlipUrl').addEventListener('input', e => {
  const det = detectProvider(e.target.value);
  if (det && det !== releaseProvider) setReleaseProvider(det, { keepValue: true });
});

$('#releaseCoverUploader').addEventListener('click', e => {
  if (e.target.closest('#releaseCoverChange') || e.target.closest('#releaseCoverRemove')) return;
  if ($('#releaseCoverUploader').classList.contains('has-image')) return;
  $('#releaseCoverFile').click();
});
$('#releaseCoverChange').addEventListener('click', e => { e.stopPropagation(); $('#releaseCoverFile').click(); });
$('#releaseCoverRemove').addEventListener('click', e => {
  e.stopPropagation();
  pendingReleaseCover = null;
  $('#releaseCoverFile').value = '';
  renderReleaseCoverPreview();
});
$('#releaseCoverFile').addEventListener('change', async e => {
  const file = e.target.files[0];
  if (!file) return;
  if (!file.type.startsWith('image/')) { toast('Not an image', true); return; }
  try {
    const dataUrl = await resizeImage(file, 800, 0.85);
    pendingReleaseCover = { file, dataUrl };
    renderReleaseCoverPreview();
  } catch (err) {
    toast('Could not process image', true);
  }
  e.target.value = '';
});

$('#releaseForm').addEventListener('submit', async e => {
  e.preventDefault();
  if (!session) { toast('Please sign in first.', true); return; }
  const title = $('#releaseTitle').value.trim();
  const flipUrl = $('#releaseFlipUrl').value.trim();
  if (!title || !flipUrl) { toast('Title and flipbook URL are required', true); return; }
  if (!/^https?:\/\//i.test(flipUrl)) { toast('Flipbook URL must start with http:// or https://', true); return; }

  const btn = $('#releaseSaveBtn');
  btn.disabled = true; btn.textContent = 'Saving…';

  try {
    let cover_url = null;
    if (pendingReleaseCover) {
      if (pendingReleaseCover.existing) {
        cover_url = pendingReleaseCover.url;
      } else if (pendingReleaseCover.file) {
        btn.textContent = 'Uploading cover…';
        cover_url = await Data.uploadThumb(pendingReleaseCover.file);
      }
    }

    const payload = {
      id: editingReleaseId || uid(),
      title,
      volume: $('#releaseVolume').value.trim() || null,
      issue_date: $('#releaseDate').value || todayISO(),
      status: $('#releaseStatus').value,
      category: $('#releaseCategory').value || 'magazine',
      heyzine_url: flipUrl,
      cover_url: cover_url,
      updated: new Date().toISOString()
    };

    await Data.upsertRelease(payload);
    toast(editingReleaseId ? 'Release updated' : 'Release created');
    hideReleaseForm();
    await renderReleasesAdmin();
    await renderReleasesPreview();
    await renderReleasesPage();
  } catch (err) {
    console.error(err);
    toast('Save failed: ' + safeErrorText(err), true);
  } finally {
    btn.disabled = false; btn.textContent = 'Save release';
  }
});

document.addEventListener('click', async e => {
  const ed = e.target.closest('[data-release-edit]');
  if (ed) {
    const list = await Data.listAllReleases();
    const r = list.find(x => x.id === ed.dataset.releaseEdit);
    if (r) showReleaseForm(r);
    return;
  }
  const dl = e.target.closest('[data-release-del]');
  if (dl) {
    openConfirm('Delete release?', 'This release will be removed.', async () => {
      try {
        await Data.removeRelease(dl.dataset.releaseDel);
        await renderReleasesAdmin();
        await renderReleasesPreview();
        await renderReleasesPage();
        toast('Release deleted');
      } catch (err) { toast('Failed: ' + safeErrorText(err), true); }
    });
  }
});

async function renderVideosAdmin() {
  const el = $('#videoAdminList');
  if (!el) return;
  const list = await Data.listAllVideos();
  if (!list.length) {
    el.innerHTML = '<div style="text-align:center;padding:56px 24px;color:var(--ink-3);font-family:var(--sans);font-size:.88rem">No videos yet. Click <strong>New video</strong> to add one.</div>';
    return;
  }
  el.innerHTML = list.map(v => {
    const thumb = v.thumbnail_url || youtubeThumb(v);
    const thumbHtml = thumb ? imgTag(thumb, [320, 640], SIZES.video, ' alt="" loading="lazy" decoding="async"') : '';
    return `
      <div class="release-list-item">
        <div class="release-list-cover">${thumbHtml}</div>
        <div class="release-list-info">
          <h4>${esc(v.title)}</h4>
          <small>${esc(({tvb:'News Broadcast',mojo:'MoJo',reels:'Reels',animations:'Animations'})[v.subcategory || 'tvb'] || 'News Broadcast')} · ${esc(v.platform || '—')} · ${esc(v.published ? fmtDate(v.published) : '—')} · <span class="badge ${v.status==='published'?'published':'draft'}">${v.status}</span></small>
        </div>
        <div class="release-list-actions">
          <button class="icon-action" data-video-edit="${esc(v.id)}" title="Edit">✎</button>
          <button class="icon-action danger" data-video-del="${esc(v.id)}" title="Delete">✕</button>
        </div>
      </div>
    `;
  }).join('');
}

function renderVideoThumbPreview() {
  const uploader = $('#videoThumbUploader');
  const empty = $('#videoThumbEmpty');
  const preview = $('#videoThumbPreview');
  const img = $('#videoThumbImg');
  const actions = $('#videoThumbActions');
  const nameEl = $('#videoThumbName');
  const emptyText = $('#videoThumbEmptyText');
  const emptyHint = $('#videoThumbEmptyHint');
  if (!uploader) return;

  /* Auto mode: always reflect the URL. The DB stores thumbnail_url:null so the
     renderer falls back to youtubeThumb() at read time — nothing to upload. */
  if (videoThumbMode === 'auto') {
    const auto = youtubeThumb({ video_url: $('#videoUrl').value });
    if (auto) {
      img.src = auto;
      preview.style.display = 'grid';
      empty.style.display = 'none';
      uploader.classList.add('has-image');
    } else {
      img.src = '';
      preview.style.display = 'none';
      empty.style.display = 'flex';
      uploader.classList.remove('has-image');
      if (emptyText) emptyText.textContent = 'Paste a YouTube or Vimeo URL to auto-fill a thumbnail';
      if (emptyHint) emptyHint.textContent = 'Facebook links cannot be auto-thumbnailed — switch to Upload custom';
    }
    if (actions) actions.style.display = 'none';
    return;
  }

  /* Upload mode. */
  if (pendingVideoThumb) {
    const src = pendingVideoThumb.existing ? pendingVideoThumb.url : pendingVideoThumb.dataUrl;
    img.src = src;
    preview.style.display = 'grid';
    empty.style.display = 'none';
    uploader.classList.add('has-image');
    if (actions) actions.style.display = 'flex';
    if (nameEl) nameEl.textContent = pendingVideoThumb.existing ? 'Current thumbnail' : (pendingVideoThumb.file?.name || 'thumbnail.jpg');
    return;
  }

  img.src = '';
  preview.style.display = 'none';
  empty.style.display = 'flex';
  uploader.classList.remove('has-image');
  if (actions) actions.style.display = 'none';
  if (emptyText) emptyText.textContent = 'Click to upload a custom thumbnail';
  if (emptyHint) emptyHint.textContent = 'JPG, PNG, or WebP';
}

function setVideoThumbMode(mode) {
  videoThumbMode = mode === 'upload' ? 'upload' : 'auto';
  const toggle = document.getElementById('videoThumbModeToggle');
  if (toggle) {
    toggle.querySelectorAll('.thumb-mode-opt').forEach(btn => {
      const on = btn.dataset.mode === videoThumbMode;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-pressed', String(on));
    });
  }
  renderVideoThumbPreview();
}

function showVideoForm(v) {
  $('#videoFormPanel').style.display = 'block';
  $('#newVideoBtn').style.display = 'none';
  if (v) {
    editingVideoId = v.id;
    $('#videoId').value = v.id;
    $('#videoTitle').value = v.title || '';
    $('#videoUrl').value = v.video_url || '';
    $('#videoPlatform').value = v.platform || 'youtube';
    $('#videoPublished').value = v.published || todayISO();
    $('#videoDescription').value = v.description || '';
    $('#videoStatus').value = v.status || 'published';
    $('#videoSort').value = v.sort_order != null ? v.sort_order : 0;
    const setV = (sel, val) => { const el = $(sel); if (el) el.value = val || ''; };
    setV('#videoBroadcasters', v.broadcasters);
    setV('#videoBroadcaster2', v.broadcaster_2);
    setV('#videoTechnicians', v.technicians);
    setV('#videoVideojournalist', v.videojournalist);
    setV('#videoVideojournalist2', v.videojournalist_2);
    setV('#videoVideojournalist3', v.videojournalist_3);
    setV('#videoCourtesy', v.video_courtesy);
    setV('#videoCourtesy2', v.video_courtesy_2);
    setV('#videoDirector', v.director);
    setV('#videoDirector2', v.director_2);
    setV('#videoWriter', v.writer);
    setV('#videoWriter2', v.writer_2);
    setV('#videoWriter3', v.writer_3);
    setV('#videoAnimator', v.animator);
    setV('#videoAnimator2', v.animator_2);
    setV('#videoEditor', v.editor);
    $('#videoSubcategory').value = v.subcategory || 'tvb';
    $('#videoOrientation').value = v.orientation || 'landscape';
    $('#videoFormTitle').textContent = 'Edit video';
    pendingVideoThumb = v.thumbnail_url ? { existing:true, url: v.thumbnail_url } : null;
    setVideoThumbMode(v.thumbnail_url ? 'upload' : 'auto');
  } else {
    editingVideoId = null;
    $('#videoForm').reset();
    $('#videoPublished').value = todayISO();
    $('#videoStatus').value = 'published';
    $('#videoSort').value = '0';
    $('#videoPlatform').value = 'youtube';
    $('#videoSubcategory').value = 'tvb';
    $('#videoOrientation').value = 'landscape';
    $('#videoFormTitle').textContent = 'New video';
    pendingVideoThumb = null;
    setVideoThumbMode('auto');
  }
  renderVideoThumbPreview();
  setTimeout(() => $('#videoTitle').focus(), 60);
}

function hideVideoForm() {
  $('#videoFormPanel').style.display = 'none';
  $('#newVideoBtn').style.display = 'inline-flex';
  editingVideoId = null;
  pendingVideoThumb = null;
  videoThumbMode = 'auto';
  $('#videoForm').reset();
  $('#videoThumbFile').value = '';
  renderVideoThumbPreview();
}

document.addEventListener('click', e => {
  if (e.target.closest('#newVideoBtn'))  { showVideoForm(null); return; }
  if (e.target.closest('#videoCancelBtn')) { hideVideoForm(); return; }

  const modeBtn = e.target.closest('#videoThumbModeToggle .thumb-mode-opt');
  if (modeBtn) { setVideoThumbMode(modeBtn.dataset.mode); return; }

  if (e.target.closest('#videoThumbChange')) { $('#videoThumbFile')?.click(); return; }

  if (e.target.closest('#videoThumbRemove')) {
    pendingVideoThumb = null;
    const f = $('#videoThumbFile'); if (f) f.value = '';
    renderVideoThumbPreview();
    return;
  }

  const uploader = e.target.closest('#videoThumbUploader');
  if (uploader) {
    if (videoThumbMode === 'auto') return;          // no-op in auto mode
    if (uploader.classList.contains('has-image') && pendingVideoThumb) return;
    $('#videoThumbFile')?.click();
    return;
  }
});

document.addEventListener('input', e => {
  if (e.target && e.target.id === 'videoUrl') {
    const u = e.target.value;
    if (/youtu/i.test(u)) $('#videoPlatform').value = 'youtube';
    else if (/facebook|fb\.watch/i.test(u)) $('#videoPlatform').value = 'facebook';
    else if (/vimeo/i.test(u)) $('#videoPlatform').value = 'vimeo';
    if (videoThumbMode === 'auto') renderVideoThumbPreview();
  }
});

document.addEventListener('change', async e => {
  if (e.target && e.target.id === 'videoThumbFile') {
    const file = e.target.files[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) { toast('Not an image', true); return; }
    try {
      const dataUrl = await resizeImage(file, 900, 0.82);
      pendingVideoThumb = { file, dataUrl };
      renderVideoThumbPreview();
    } catch (err) {
      toast('Could not process image', true);
    }
    e.target.value = '';
  }
});

$('#videoForm').addEventListener('submit', async e => {
  e.preventDefault();
  if (!session) { toast('Please sign in first.', true); return; }
  const title = $('#videoTitle').value.trim();
  const url = $('#videoUrl').value.trim();
  if (!title || !url) { toast('Title and video URL are required', true); return; }
  if (!/^https?:\/\//i.test(url)) { toast('URL must start with http:// or https://', true); return; }

  const btn = $('#videoSaveBtn');
  btn.disabled = true; btn.textContent = 'Saving…';

  try {
    let thumbnail_url = null;
    /* Auto mode means "let the renderer pick" — persist null so youtubeThumb()
       fills it back in every time the video list is rebuilt. */
    if (videoThumbMode === 'upload' && pendingVideoThumb) {
      if (pendingVideoThumb.existing) {
        thumbnail_url = pendingVideoThumb.url;
      } else if (pendingVideoThumb.file) {
        btn.textContent = 'Uploading thumbnail…';
        thumbnail_url = await Data.uploadThumb(pendingVideoThumb.file);
      }
    }

    const payload = {
      id: editingVideoId || uid(),
      title,
      description: $('#videoDescription').value.trim() || null,
      platform: $('#videoPlatform').value,
      video_url: url,
      thumbnail_url: thumbnail_url,
      published: $('#videoPublished').value || todayISO(),
      status: $('#videoStatus').value,
      sort_order: parseInt($('#videoSort').value, 10) || 0,
      broadcasters: $('#videoBroadcasters').value.trim() || null,
      broadcaster_2: $('#videoBroadcaster2') ? $('#videoBroadcaster2').value.trim() || null : null,
      technicians: $('#videoTechnicians').value.trim() || null,
      videojournalist: $('#videoVideojournalist') ? $('#videoVideojournalist').value.trim() || null : null,
      videojournalist_2: $('#videoVideojournalist2') ? $('#videoVideojournalist2').value.trim() || null : null,
      videojournalist_3: $('#videoVideojournalist3') ? $('#videoVideojournalist3').value.trim() || null : null,
      video_courtesy: $('#videoCourtesy') ? $('#videoCourtesy').value.trim() || null : null,
      video_courtesy_2: $('#videoCourtesy2') ? $('#videoCourtesy2').value.trim() || null : null,
      director: $('#videoDirector') ? $('#videoDirector').value.trim() || null : null,
      director_2: $('#videoDirector2') ? $('#videoDirector2').value.trim() || null : null,
      writer: $('#videoWriter') ? $('#videoWriter').value.trim() || null : null,
      writer_2: $('#videoWriter2') ? $('#videoWriter2').value.trim() || null : null,
      writer_3: $('#videoWriter3') ? $('#videoWriter3').value.trim() || null : null,
      animator: $('#videoAnimator') ? $('#videoAnimator').value.trim() || null : null,
      animator_2: $('#videoAnimator2') ? $('#videoAnimator2').value.trim() || null : null,
      editor: $('#videoEditor') ? $('#videoEditor').value.trim() || null : null,
      subcategory: $('#videoSubcategory').value || 'tvb',
      orientation: $('#videoOrientation').value || 'landscape',
      updated: new Date().toISOString()
    };

    await Data.upsertVideo(payload);
    toast(editingVideoId ? 'Video updated' : 'Video created');
    hideVideoForm();
    await renderVideosAdmin();
    await renderVideosPage();
  } catch (err) {
    console.error(err);
    toast('Save failed: ' + safeErrorText(err), true);
  } finally {
    btn.disabled = false; btn.textContent = 'Save video';
  }
});

document.addEventListener('click', async e => {
  const ed = e.target.closest('[data-video-edit]');
  if (ed) {
    const list = await Data.listAllVideos();
    const v = list.find(x => x.id === ed.dataset.videoEdit);
    if (v) showVideoForm(v);
    return;
  }
  const dl = e.target.closest('[data-video-del]');
  if (dl) {
    openConfirm('Delete video?', 'This video will be removed from the library.', async () => {
      try {
        await Data.removeVideo(dl.dataset.videoDel);
        await renderVideosAdmin();
        await renderVideosPage();
        toast('Video deleted');
      } catch (err) { toast('Failed: ' + safeErrorText(err), true); }
    });
  }
});

async function renderMemoriamAdmin() {
  const el = $('#memoriamAdminList');
  if (!el) return;
  const list = await Data.listMemoriam();
  if (!list.length) {
    el.innerHTML = '<div style="text-align:center;padding:56px 24px;color:var(--ink-3);font-family:var(--sans);font-size:.88rem">No entries yet. Click <strong>New entry</strong> to add one.</div>';
    return;
  }
  el.innerHTML = list.map(m => {
    const photo = m.photo_url || '';
    const photoHtml = photo ? imgTag(photo, [320], '', ' alt="" loading="lazy" decoding="async"') : '';
    const captionPreview = m.caption ? (m.caption.length > 60 ? m.caption.slice(0,60) + '…' : m.caption) : '';
    return `
      <div class="release-list-item">
        <div class="release-list-cover" style="width:72px;height:54px">${photoHtml}</div>
        <div class="release-list-info">
          <h4>${esc(m.school_year || '—')}</h4>
          <small>${esc(m.term_label || '—')}${captionPreview ? ' · ' + esc(captionPreview) : ''}</small>
        </div>
        <div class="release-list-actions">
          <button class="icon-action" data-memoriam-edit="${esc(m.id)}" title="Edit">✎</button>
          <button class="icon-action danger" data-memoriam-del="${esc(m.id)}" title="Delete">✕</button>
        </div>
      </div>
    `;
  }).join('');
}

function renderMemoriamPhotoPreview() {
  const uploader = $('#memoriamPhotoUploader');
  const empty = $('#memoriamPhotoEmpty');
  const preview = $('#memoriamPhotoPreview');
  const img = $('#memoriamPhotoImg');
  const actions = $('#memoriamPhotoActions');
  const nameEl = $('#memoriamPhotoName');
  if (!uploader) return;

  if (pendingMemoriamPhoto) {
    const src = pendingMemoriamPhoto.existing ? pendingMemoriamPhoto.url : pendingMemoriamPhoto.dataUrl;
    img.src = src;
    preview.style.display = 'grid';
    empty.style.display = 'none';
    uploader.classList.add('has-image');
    actions.style.display = 'flex';
    nameEl.textContent = pendingMemoriamPhoto.existing ? 'Current photo' : (pendingMemoriamPhoto.file?.name || 'photo.jpg');
  } else {
    img.src = '';
    preview.style.display = 'none';
    empty.style.display = 'flex';
    uploader.classList.remove('has-image');
    actions.style.display = 'none';
  }
}

function showMemoriamForm(m) {
  $('#memoriamFormPanel').style.display = 'block';
  $('#newMemoriamBtn').style.display = 'none';
  if (m) {
    editingMemoriamId = m.id;
    $('#memoriamId').value = m.id;
    $('#memoriamYear').value = m.school_year || '';
    $('#memoriamTerm').value = m.term_label || '';
    $('#memoriamCaption').value = m.caption || '';
    $('#memoriamSort').value = m.sort_order != null ? m.sort_order : 0;
    $('#memoriamFormTitle').textContent = 'Edit entry';
    pendingMemoriamPhoto = m.photo_url ? { existing: true, url: m.photo_url } : null;
  } else {
    editingMemoriamId = null;
    $('#memoriamForm').reset();
    $('#memoriamSort').value = '0';
    $('#memoriamFormTitle').textContent = 'New entry';
    pendingMemoriamPhoto = null;
  }
  renderMemoriamPhotoPreview();
  setTimeout(() => $('#memoriamYear').focus(), 60);
}

function hideMemoriamForm() {
  $('#memoriamFormPanel').style.display = 'none';
  $('#newMemoriamBtn').style.display = 'inline-flex';
  editingMemoriamId = null;
  pendingMemoriamPhoto = null;
  $('#memoriamForm').reset();
  $('#memoriamPhotoFile').value = '';
  renderMemoriamPhotoPreview();
}

document.addEventListener('click', e => {
  if (e.target.closest('#newMemoriamBtn'))  { showMemoriamForm(null); return; }
  if (e.target.closest('#memoriamCancelBtn')) { hideMemoriamForm(); return; }
  if (e.target.closest('#memoriamPhotoChange')) { $('#memoriamPhotoFile')?.click(); return; }
  if (e.target.closest('#memoriamPhotoRemove')) {
    pendingMemoriamPhoto = null;
    const f = $('#memoriamPhotoFile'); if (f) f.value = '';
    renderMemoriamPhotoPreview();
    return;
  }
  const uploader = e.target.closest('#memoriamPhotoUploader');
  if (uploader) {
    if (uploader.classList.contains('has-image') && pendingMemoriamPhoto) return;
    $('#memoriamPhotoFile')?.click();
    return;
  }
});

document.addEventListener('change', async e => {
  if (e.target && e.target.id === 'memoriamPhotoFile') {
    const file = e.target.files[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) { toast('Not an image', true); return; }
    try {
      const dataUrl = await resizeImage(file, 1200, 0.85);
      pendingMemoriamPhoto = { file, dataUrl };
      renderMemoriamPhotoPreview();
    } catch (err) {
      toast('Could not process image', true);
    }
    e.target.value = '';
  }
});

$('#memoriamForm').addEventListener('submit', async e => {
  e.preventDefault();
  if (!session) { toast('Please sign in first.', true); return; }
  const year = $('#memoriamYear').value.trim();
  if (!year) { toast('School year is required', true); return; }
  if (!pendingMemoriamPhoto) { toast('Please upload a board photo', true); return; }

  const btn = $('#memoriamSaveBtn');
  btn.disabled = true; btn.textContent = 'Saving…';

  try {
    let photo_url = null;
    if (pendingMemoriamPhoto.existing) {
      photo_url = pendingMemoriamPhoto.url;
    } else if (pendingMemoriamPhoto.file) {
      btn.textContent = 'Uploading photo…';
      photo_url = await Data.uploadThumb(pendingMemoriamPhoto.file);
    }

    const payload = {
      id: editingMemoriamId || uid(),
      school_year: year,
      term_label: $('#memoriamTerm').value.trim() || null,
      caption: $('#memoriamCaption').value.trim() || null,
      photo_url: photo_url,
      sort_order: parseInt($('#memoriamSort').value, 10) || 0,
      updated: new Date().toISOString()
    };

    await Data.upsertMemoriam(payload);
    toast(editingMemoriamId ? 'Entry updated' : 'Entry created');
    hideMemoriamForm();
    await renderMemoriamAdmin();
    await renderMemoriamPage();
  } catch (err) {
    console.error(err);
    toast('Save failed: ' + safeErrorText(err), true);
  } finally {
    btn.disabled = false; btn.textContent = 'Save entry';
  }
});

document.addEventListener('click', async e => {
  const ed = e.target.closest('[data-memoriam-edit]');
  if (ed) {
    const list = await Data.listMemoriam();
    const m = list.find(x => x.id === ed.dataset.memoriamEdit);
    if (m) showMemoriamForm(m);
    return;
  }
  const dl = e.target.closest('[data-memoriam-del]');
  if (dl) {
    openConfirm('Delete entry?', 'This past board will be removed from Look Back.', async () => {
      try {
        await Data.removeMemoriam(dl.dataset.memoriamDel);
        await renderMemoriamAdmin();
        await renderMemoriamPage();
        toast('Entry deleted');
      } catch (err) { toast('Failed: ' + safeErrorText(err), true); }
    });
  }
});

// ---------- Brand color editor ----------
const BRAND_COLORS = [
  { key: 'brand-primary',      label: 'Primary',       default: '#7C3AED' },
  { key: 'brand-primary-dark', label: 'Primary dark',  default: '#6D28D9' },
  { key: 'brand-accent',       label: 'Accent',        default: '#D946EF' },
  { key: 'brand-gradient-2',   label: 'Gradient mid',  default: '#A855F7' }
];

function getSavedBrandColors() {
  try { return JSON.parse(localStorage.getItem('tw_brand_colors') || '{}'); } catch(e) { return {}; }
}

function applyBrandColors() {
  const saved = getSavedBrandColors();
  const root = document.documentElement;
  BRAND_COLORS.forEach(c => {
    const val = saved[c.key] || c.default;
    root.style.setProperty('--' + c.key, val);
  });
  // Keep gradient stops aligned with primary + accent
  root.style.setProperty('--brand-gradient-1', saved['brand-primary'] || BRAND_COLORS[0].default);
  root.style.setProperty('--brand-gradient-3', saved['brand-accent'] || BRAND_COLORS[2].default);
}

function renderColorGrid() {
  const grid = document.getElementById('colorGrid');
  const strip = document.getElementById('colorPreviewStrip');
  if (!grid) return;
  const saved = getSavedBrandColors();

  grid.innerHTML = BRAND_COLORS.map(c => {
    const val = saved[c.key] || c.default;
    return `
      <div class="color-row">
        <input type="color" data-color-key="${c.key}" value="${val}">
        <div class="color-meta">
          <label>${c.label}</label>
          <code>${val}</code>
        </div>
      </div>
    `;
  }).join('');

  const updateStrip = () => {
    if (!strip) return;
    const root = document.documentElement;
    const p = root.style.getPropertyValue('--brand-gradient-1') || BRAND_COLORS[0].default;
    const m = root.style.getPropertyValue('--brand-gradient-2') || BRAND_COLORS[3].default;
    const a = root.style.getPropertyValue('--brand-gradient-3') || BRAND_COLORS[2].default;
    strip.style.background = `linear-gradient(135deg, ${p} 0%, ${m} 55%, ${a} 100%)`;
  };
  updateStrip();

  grid.querySelectorAll('input[type=color]').forEach(input => {
    input.addEventListener('input', e => {
      const key = e.target.dataset.colorKey;
      const val = e.target.value;
      document.documentElement.style.setProperty('--' + key, val);
      const code = e.target.parentElement.querySelector('code');
      if (code) code.textContent = val;
      if (key === 'brand-primary') document.documentElement.style.setProperty('--brand-gradient-1', val);
      if (key === 'brand-accent') document.documentElement.style.setProperty('--brand-gradient-3', val);
      updateStrip();
    });
  });
}

document.getElementById('saveColorsBtn')?.addEventListener('click', () => {
  const grid = document.getElementById('colorGrid');
  if (!grid) return;
  const colors = {};
  grid.querySelectorAll('input[type=color]').forEach(input => {
    colors[input.dataset.colorKey] = input.value;
  });
  localStorage.setItem('tw_brand_colors', JSON.stringify(colors));
  applyBrandColors();
  toast('Brand colors saved');
});

document.getElementById('resetColorsBtn')?.addEventListener('click', () => {
  localStorage.removeItem('tw_brand_colors');
  const root = document.documentElement;
  BRAND_COLORS.forEach(c => root.style.removeProperty('--' + c.key));
  root.style.removeProperty('--brand-gradient-1');
  root.style.removeProperty('--brand-gradient-3');
  renderColorGrid();
  toast('Colors reset to defaults');
});

function renderAdminLoading() {
  const recent = $('#recentList');
  const table = $('#tableContainer');
  if (recent) {
    recent.innerHTML = `<div class="admin-loading-list" aria-label="Loading recent articles">
      ${[1,2,3].map(() => `<div class="admin-loading-row"><span class="tw-skel"></span><span class="tw-skel"></span><span class="tw-skel"></span></div>`).join('')}
    </div>`;
  }
  if (table) table.innerHTML = '<div class="admin-state" aria-label="Loading articles"><strong>Loading your workspace</strong><p>Getting the latest articles and status counts.</p></div>';
  ['#statTotal','#statPublished','#statDrafts','#statSections'].forEach(sel => { const el = $(sel); if (el) el.textContent = '…'; });
}

function renderAdminError(err) {
  const message = safeErrorText(err) || 'The article list could not be loaded.';
  const html = `<div class="admin-state admin-state-error" role="alert">
    <strong>Could not load the dashboard</strong>
    <p>${esc(message)} Check your connection or sign in again, then try once more.</p>
    <div class="admin-state-actions"><button type="button" class="btn btn-primary btn-sm" data-admin-retry>Retry</button></div>
  </div>`;
  const recent = $('#recentList');
  const table = $('#tableContainer');
  if (recent) recent.innerHTML = html;
  if (table) table.innerHTML = html;
  const context = $('#dashboardContext');
  if (context) context.hidden = true;
}

function dashboardArticles(all) {
  if (currentRole !== 'member') return all;
  return all.filter(articleMatchesMe);
}

function renderDashboardContext(all, mine) {
  const context = $('#dashboardContext');
  if (!context) return;
  if (currentRole !== 'member') {
    context.hidden = true;
    return;
  }
  context.hidden = false;
  const selectedIdentity = typeof twGetEditorFromStorage === 'function' ? twGetEditorFromStorage() : '';
  if (!currentBylineNames.length && !selectedIdentity) {
    context.innerHTML = `<span class="context-icon" aria-hidden="true">i</span><div><strong>Your dashboard is ready, but your byline identity is not set up.</strong>Choose your name so your submissions can be matched correctly. <button type="button" class="btn btn-ghost btn-sm" data-switch-identity>Choose identity</button></div>`;
    return;
  }
  if (!mine.length) {
    context.innerHTML = `<span class="context-icon" aria-hidden="true">+</span><div><strong>No submissions matched your identity yet.</strong>Start with a blank article or import a Markdown/plain-text draft. <button type="button" class="btn btn-ghost btn-sm" data-goto="new">Start an article</button></div>`;
    return;
  }
  const identityCount = currentBylineNames.length || 1;
  context.innerHTML = `<span class="context-icon" aria-hidden="true">✓</span><div><strong>Showing your newsroom activity.</strong>Matched ${mine.length} article${mine.length === 1 ? '' : 's'} against ${identityCount} configured ${identityCount === 1 ? 'identity' : 'identities'}.</div>`;
}

async function renderAdmin() {
  renderAdminLoading();
  try {
    const all = await Data.listAll({ throwOnError: true });
    window.__allArticles = Array.isArray(all) ? all : [];
    const mine = dashboardArticles(window.__allArticles);
    const total = mine.length;
    const published = mine.filter(a => a.status === 'published').length;
    const drafts = total - published;
    const sections = new Set(mine.map(a => a.cat).filter(Boolean)).size;
    $('#statTotal').textContent = total;
    $('#statPublished').textContent = published;
    $('#statDrafts').textContent = drafts;
    $('#statSections').textContent = sections;
    const email = session?.user?.email || session?.email || 'admin';
    $('#dashName').textContent = email.split('@')[0];
    $('#statTotalLabel').textContent = currentRole === 'member' ? 'Your articles' : 'Total articles';
    $('#statPublishedLabel').textContent = currentRole === 'member' ? 'Your published' : 'Published';
    $('#statDraftsLabel').textContent = currentRole === 'member' ? 'Your drafts' : 'Drafts';
    $('#statSectionsLabel').textContent = currentRole === 'member' ? 'Your sections' : 'Sections';
    const guide = $('#memberGuide');
    if (guide) guide.hidden = currentRole !== 'member';
    renderDashboardContext(window.__allArticles, mine);

    const recent = mine.slice(0,5);
    const rl = $('#recentList');
    if (!recent.length) {
      const text = currentRole === 'member' && !currentBylineNames.length
        ? 'Add your byline names in Settings to see your submissions here.'
        : currentRole === 'member'
          ? 'No submissions yet. Start an article or import a draft.'
          : 'No articles yet. Create the first story.';
      rl.innerHTML = `<div class="admin-state"><strong>${currentRole === 'member' ? 'Your recent articles' : 'No recent articles'}</strong><p>${esc(text)}</p><div class="admin-state-actions"><button type="button" class="btn btn-primary btn-sm" data-goto="new">New article</button></div></div>`;
    } else {
      rl.innerHTML = recent.map(a =>
        `<div style="display:flex;align-items:center;gap:14px;padding:14px 0;border-bottom:1px solid var(--line-2)">
          <div style="flex:1;min-width:0">
            <div style="font-weight:650;font-size:.9rem;margin-bottom:3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(a.title)}</div>
            <div style="font-family:var(--sans);font-size:.74rem;color:var(--ink-3)">${esc(a.author||'—')} · ${esc(fmtDate(a.date))} · <span class="badge ${a.status==='published'?'published':'draft'}">${a.status}</span> ${scheduleBadgeHtml(a)}</div>
          </div>
          <button class="icon-action" data-edit="${a.id}" aria-label="Edit ${esc(a.title)}" title="Edit article">✎</button>
        </div>`
      ).join('');
    }
    renderTable();
  } catch (err) {
    renderAdminError(err);
  }
}

function updateBulkBar() {
  const bar = $('#bulkBar');
  if (!bar) return;
  const count = selectedIds.size;
  const countText = $('#bulkCount');
  const allRows = $$('.row-check');
  const selectAll = $('#selectAllRows');
  if (countText) countText.textContent = count ? `${count} selected` : 'No rows selected';
  if (selectAll) selectAll.checked = allRows.length > 0 && count === allRows.length;
  if (count) {
    bar.hidden = false;
  } else {
    bar.hidden = true;
  }
}

function renderTable() {
  const wrap = $('#tableContainer');
  const all = window.__allArticles || [];
  let list = all.slice();
  if (searchQuery) {
    const q = searchQuery.toLowerCase();
    list = list.filter(a => (a.title||'').toLowerCase().includes(q) || (a.author||'').toLowerCase().includes(q));
  }
  /* statusFilter values:
       ''          → all
       'published' → published AND not scheduled (already live)
       'scheduled' → published AND publish_at > now
       'draft'     → drafts only */
  if (statusFilter === 'published') list = list.filter(a => a.status === 'published' && !isScheduled(a));
  else if (statusFilter === 'scheduled') list = list.filter(isScheduled);
  else if (statusFilter === 'draft') list = list.filter(a => a.status === 'draft');
  if (catFilter) list = list.filter(a => a.cat === catFilter);

  if (!list.length) {
    const hasFilters = !!(searchQuery || statusFilter || catFilter);
    wrap.innerHTML = `<div class="admin-state">
      <strong>${hasFilters ? 'No articles match these filters' : 'No articles yet'}</strong>
      <p>${hasFilters ? 'Try a different search or clear the filters to see the full list.' : 'Create a new article or import a Markdown/plain-text draft to get started.'}</p>
      ${hasFilters ? '<div class="admin-state-actions"><button type="button" class="btn btn-ghost btn-sm" data-clear-article-filters>Clear filters</button></div>' : ''}
    </div>`;
    updateBulkBar();
    return;
  }
  let html = '<table><thead><tr><th style="width:34px;padding-right:0"><input type="checkbox" id="selectAllRows" aria-label="Select all visible rows" /></th><th>Title</th><th>Section</th><th>Status</th><th>Updated</th><th style="text-align:right">Actions</th></tr></thead><tbody>';
  list.forEach(a => {
    const thumbHtml = a.thumbnail ? imgTag(a.thumbnail, [96], '', ' alt="" loading="lazy" decoding="async"') : esc((CAT_LABELS[a.cat]||'?').charAt(0));
    html += `<tr>
      <td style="width:34px;padding-right:0"><input class="row-check" type="checkbox" data-row-id="${esc(a.id)}" ${selectedIds.has(a.id) ? 'checked' : ''} /></td>
      <td class="title-cell"><div class="cell-title"><div class="mini-thumb">${thumbHtml}</div><div style="min-width:0"><div style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(a.title)}</div><small>by ${esc(a.author||'—')} · ${esc(fmtDate(a.date))}</small></div></div></td>
      <td><span class="badge cat-${esc(a.cat)}">${esc(CAT_LABELS[a.cat]||a.cat)}</span></td>
      <td>
        <span class="badge ${a.status==='published'?'published':'draft'}">${a.status}</span>
        ${scheduleBadgeHtml(a)}
      </td>
      <td style="font-family:var(--sans);font-size:.76rem;color:var(--ink-3)">${timeAgo(a.updated)}${a.last_edited_by ? ` <span style="color:var(--ink-4)">·</span> <span title="Last edited by">${esc(a.last_edited_by)}</span>` : ''}</td>
      <td><div class="row-actions">
        <button class="icon-action" data-view="${a.id}">👁</button>
        <button class="icon-action" data-edit="${a.id}">✎</button>
        <button class="icon-action danger" data-del="${a.id}">✕</button>
      </div></td></tr>`;
  });
  html += '</tbody></table>';
  wrap.innerHTML = html;
  updateBulkBar();
}

async function bulkUpdate(status) {
  const ids = Array.from(selectedIds);
  if (!ids.length) return;
  const count = ids.length;
  if (!sb) {
    const list = JSON.parse(localStorage.getItem('tw_articles') || '[]');
    list.forEach((item, index) => {
      if (ids.includes(item.id)) {
        list[index] = { ...item, status, updated: new Date().toISOString() };
      }
    });
    localStorage.setItem('tw_articles', JSON.stringify(list));
    appCache.publishedArticles = null;
    appCache.allArticles = null;
    selectedIds.clear();
    await renderAdmin();
    toast(`${count} article${count > 1 ? 's' : ''} marked ${status}`);
    return;
  }
  try {
    const update = {
      status,
      updated: new Date().toISOString(),
      /* Bulk publish / draft-change counts as an edit for attribution
         purposes, so the admin table shows who performed it. */
      last_edited_by: twGetEffectiveEditor() || ''
    };
    await twArticleBatchMutation(ids, update);
    appCache.publishedArticles = null;
    appCache.allArticles = null;
    selectedIds.clear();
    await renderAdmin();
    toast(`${count} article${count > 1 ? 's' : ''} marked ${status}`);
  } catch (err) {
    toast('Bulk update failed: ' + safeErrorText(err), true);
  }
}

async function bulkDelete() {
  const ids = Array.from(selectedIds);
  if (!ids.length) return;
  const count = ids.length;
  openConfirm('Move ' + count + ' to trash?', 'You can restore them within 30 days.', async () => {
    try {
      if (!sb) {
        const list = JSON.parse(localStorage.getItem('tw_articles') || '[]');
        list.forEach(item => { if (ids.includes(item.id)) item.deleted_at = new Date().toISOString(); });
        localStorage.setItem('tw_articles', JSON.stringify(list));
      } else {
        const update = { deleted_at: new Date().toISOString() };
        await twArticleBatchMutation(ids, update);
      }
      appCache.publishedArticles = null;
      appCache.allArticles = null;
      selectedIds.clear();
      await renderAdmin();
      toast(`${count} article${count > 1 ? 's' : ''} moved to trash`);
    } catch (err) {
      toast('Bulk delete failed: ' + safeErrorText(err), true);
    }
  });
}

function setThumbnail(dataUrl, name) {
  pendingThumbnail = dataUrl;
  const uploader = $('#thumbUploader');
  if (dataUrl) {
    $('#thumbImg').src = dataUrl;
    $('#thumbPreview').style.display = 'grid';
    $('#thumbEmpty').style.display = 'none';
    uploader.classList.add('has-image');
    $('#thumbActions').style.display = 'flex';
    $('#thumbName').textContent = name || 'thumbnail.jpg';
  } else {
    $('#thumbImg').src = '';
    $('#thumbPreview').style.display = 'none';
    $('#thumbEmpty').style.display = 'flex';
    uploader.classList.remove('has-image');
    $('#thumbActions').style.display = 'none';
  }
  if (typeof updateSharePreview === 'function') updateSharePreview();
}
$('#thumbUploader').addEventListener('click', e => {
  if (e.target.closest('#removeThumbBtn') || e.target.closest('#changeThumbBtn')) return;
  if ($('#thumbUploader').classList.contains('has-image')) return;
  $('#fThumb').click();
});
document.addEventListener('keydown', e => {
  const uploader = e.target.closest?.('.thumb-uploader');
  if (!uploader || (e.key !== 'Enter' && e.key !== ' ')) return;
  e.preventDefault();
  uploader.click();
});
$('#changeThumbBtn').addEventListener('click', e => { e.stopPropagation(); $('#fThumb').click(); });
$('#removeThumbBtn').addEventListener('click', e => { e.stopPropagation(); $('#fThumb').value=''; setThumbnail(null); window.__pendingThumbFile = null; });
$('#fThumb').addEventListener('change', async e => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    /* Read the file ONCE, right now, while the handle is definitely
       valid. Store the resulting data URL and stop keeping a File
       reference around: File objects can become unreadable between
       selection and save (cloud drives, SD cards, aggressive privacy
       settings), and a second FileReader.readAsDataURL on a stale
       handle throws NotReadableError. The data URL lives in memory
       and cannot go stale. */
    const dataUrl = await resizeImage(file, 1200, 0.82);
    setThumbnail(dataUrl, file.name);
    /* No File reference is kept. The save path will upload the data URL. */
    window.__pendingThumbFile = null;
  } catch (err) {
    console.error('[The Work] Could not read thumbnail file:', err);
    toast('Could not read that image. Try re-selecting the file.', true);
    e.target.value = '';
  }
});


// ---------- Prefetch thumbnails on hover ----------
const twPrefetched = new Set();
function twPrefetchImage(src) {
  if (!src || twPrefetched.has(src)) return;
  twPrefetched.add(src);
  const img = new Image();
  img.decoding = 'async';
  img.src = src;
}
function twWirePrefetch(container) {
  container.querySelectorAll('.article,.sidebar-item,.release-card,.video-card,.bp-article,.lead-story').forEach(el => {
    el.addEventListener('pointerenter', () => {
      const img = el.querySelector('img[src]');
      if (img) twPrefetchImage(img.getAttribute('src'));
    }, { passive: true });
  });
}

// ---------- Save for later ----------
let twSavedCache = null;
function twGetSaved() {
  if (Array.isArray(twSavedCache)) return twSavedCache;
  try {
    const parsed = JSON.parse(localStorage.getItem('tw_saved') || '[]');
    twSavedCache = Array.isArray(parsed) ? parsed : [];
  } catch(e) {
    twSavedCache = [];
  }
  return twSavedCache;
}
function twSetSaved(list) {
  twSavedCache = Array.isArray(list) ? list : [];
  try { localStorage.setItem('tw_saved', JSON.stringify(twSavedCache)); } catch(e) {}
  twUpdateSavedUI();
}
window.addEventListener('storage', event => {
  if (event.key === 'tw_saved') {
    twSavedCache = null;
    twUpdateSavedUI();
  }
});
function twIsSaved(id) { return twGetSaved().indexOf(id) !== -1; }
function twToggleSaved(id) {
  const list = twGetSaved();
  const idx = list.indexOf(id);
  if (idx === -1) { list.push(id); toast('Saved to your list'); }
  else { list.splice(idx, 1); toast('Removed from saved'); }
  twSetSaved(list);
}
function twUpdateSavedUI() {
  const list = twGetSaved();
  const link = document.querySelector('.tw-saved-link');
  const count = document.getElementById('twSavedCount');
  if (link) link.style.display = list.length ? '' : 'none';
  if (count) count.textContent = list.length ? '(' + list.length + ')' : '';
}
function twSavedButtonHtml(id) {
  const saved = twIsSaved(id);
  return `<button type="button" class="tw-save-btn${saved ? ' saved' : ''}" data-save-id="${esc(id)}" aria-label="${saved ? 'Remove from saved' : 'Save for later'}"><svg viewBox="0 0 24 24" fill="${saved ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg></button>`;
}
function twWireSaveButtons(container) {
  container.querySelectorAll('.tw-save-btn').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      e.preventDefault();
      const id = btn.getAttribute('data-save-id');
      twToggleSaved(id);
      const saved = twIsSaved(id);
      btn.classList.toggle('saved', saved);
      btn.querySelector('svg').setAttribute('fill', saved ? 'currentColor' : 'none');
      btn.setAttribute('aria-label', saved ? 'Remove from saved' : 'Save for later');
      if (location.hash === '#/saved') renderSavedPage();
    });
  });
}
async function renderSavedPage() {
  const grid = document.getElementById('savedGrid');
  if (!grid) return;
  grid.innerHTML = twSkelGrid(3);
  const ids = twGetSaved();
  if (!ids.length) {
    grid.innerHTML = '<div class="tw-error" style="grid-column:1/-1"><strong>Your reading list is empty</strong>Tap the bookmark icon on any article to save it for later.</div>';
    return;
  }
  let all = [];
  try { all = await Data.listPublished(); }
  catch (err) { twShowError(grid, 'Could not load saved stories.', () => renderSavedPage()); return; }
  /* Keep the global list in sync so the "Go to article" button (and
     openArticle) can find these stories by id. */
  articles = all;
  const saved = all.filter(a => ids.indexOf(a.id) !== -1);
  if (!saved.length) {
    grid.innerHTML = '<div class="tw-error" style="grid-column:1/-1"><strong>Nothing saved here anymore</strong>Those articles may have been removed.</div>';
    return;
  }
  grid.innerHTML = '';
  saved.forEach(a => {
    const el = document.createElement('article');
    el.className = 'article';
    el.setAttribute('tabindex','0');
    el.setAttribute('role','button');
    el.innerHTML = buildArticleCard(a) + twSavedButtonHtml(a.id);
    el.addEventListener('click', (e) => {
      if (e.target.closest('.tw-save-btn')) return;
      openArticle(a.id);
    });
    twWireCardKeyboard(el, () => openArticle(a.id));
    grid.appendChild(el);
  });
  twWireSaveButtons(grid);
}
// ---------- Drag & drop / paste image ----------
function twHandlePastedImage(file) {
  if (!file || !file.type.startsWith('image/')) return;
  // Determine target: which panel is active
  const activePanel = document.querySelector('.admin-section.active');
  if (!activePanel) return;
  const panelId = activePanel.id;

  if (panelId === 'panel-new') {
    // Article thumbnail
    const r = new FileReader();
    r.onload = ev => { setThumbnail(ev.target.result, file.name); window.__pendingThumbFile = file; };
    r.readAsDataURL(file);
    toast('Thumbnail loaded');
    return;
  }
  if (panelId === 'panel-releases') {
    const r = new FileReader();
    r.onload = ev => { pendingReleaseCover = { file, dataUrl: ev.target.result }; renderReleaseCoverPreview(); };
    r.readAsDataURL(file);
    toast('Cover loaded');
    return;
  }
  if (panelId === 'panel-videos') {
    const r = new FileReader();
    r.onload = ev => { pendingVideoThumb = { file, dataUrl: ev.target.result }; renderVideoThumbPreview(); };
    r.readAsDataURL(file);
    toast('Thumbnail loaded');
    return;
  }
  if (panelId === 'panel-memoriam') {
    const r = new FileReader();
    r.onload = ev => { pendingMemoriamPhoto = { file, dataUrl: ev.target.result }; renderMemoriamPhotoPreview(); };
    r.readAsDataURL(file);
    toast('Photo loaded');
    return;
  }
}

// Paste
document.addEventListener('paste', e => {
  if (e.target && (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT')) {
    // Only intercept if a real image is on the clipboard
    const items = (e.clipboardData && e.clipboardData.items) || [];
    for (const item of items) {
      if (item.type && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) { e.preventDefault(); twHandlePastedImage(file); return; }
      }
    }
  }
});

// Drag & drop
let twDragCounter = 0;
document.addEventListener('dragenter', e => {
  if (!e.target.closest('.admin-section.active')) return;
  twDragCounter++;
  const panel = document.querySelector('.admin-section.active');
  if (panel) panel.classList.add('drag-over');
});
document.addEventListener('dragover', e => {
  if (e.target.closest('.admin-section.active')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }
});
document.addEventListener('dragleave', e => {
  if (!e.target.closest('.admin-section.active')) return;
  twDragCounter = Math.max(0, twDragCounter - 1);
  if (twDragCounter === 0) {
    const panel = document.querySelector('.admin-section.active');
    if (panel) panel.classList.remove('drag-over');
  }
});
document.addEventListener('drop', e => {
  twDragCounter = 0;
  const panel = document.querySelector('.admin-section.active');
  if (panel) panel.classList.remove('drag-over');
  if (!e.target.closest('.admin-section.active')) return;
  const files = (e.dataTransfer && e.dataTransfer.files) || [];
  for (const file of files) {
    if (file.type && file.type.startsWith('image/')) {
      e.preventDefault();
      twHandlePastedImage(file);
      return;
    }
  }
});
// ---------- Error & offline handling ----------
function twShowError(container, msg, onRetry) {
  if (!container) return;
  const btn = onRetry ? '<button class="btn btn-ghost btn-sm" id="twRetryBtn">Retry</button>' : '';
  container.innerHTML = `<div class="tw-error"><strong>${esc(msg || 'Something went wrong')}</strong>Check your connection and try again.${btn}</div>`;
  const b = container.querySelector('#twRetryBtn');
  if (b && onRetry) b.addEventListener('click', () => { container.innerHTML = twSkelGrid(6); onRetry(); });
}
function twInitOfflineBanner() {
  if (document.getElementById('twOfflineBanner')) return;
  const b = document.createElement('div');
  b.id = 'twOfflineBanner';
  b.className = 'tw-offline-banner';
  b.textContent = 'You are offline. Some content may not load.';
  document.body.appendChild(b);
  const update = () => b.classList.toggle('show', !navigator.onLine);
  window.addEventListener('online', update);
  window.addEventListener('offline', update);
  update();
}

// ---------- Service worker + install prompt ----------
/* The offline banner above only *reports* a lost connection. The service
   worker is what makes the site actually open and stay readable without one,
   and it is also the condition Chrome attaches to its automatic install
   prompt (a fetch handler - Chrome 108+/112+ dropped that requirement for
   installs from the browser menu, but not for the prompt itself). */
function twRegisterServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  // A worker on localhost is useful for testing; anywhere else it must be HTTPS.
  if (location.protocol !== 'https:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((err) => {
      console.warn('[The Work] Service worker registration failed:', err && err.message);
    });
  });
}

const TW_INSTALL_DISMISSED = 'tw_install_dismissed';
let twInstallEvent = null;       // the deferred beforeinstallprompt event
let twInstallEngaged = false;    // has the reader actually used the site yet
let twInstallShown = false;

function twIsStandalone() {
  return window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: minimal-ui)').matches ||
    window.navigator.standalone === true;
}

function twIsIOS() {
  const ua = navigator.userAgent || '';
  return /iPad|iPhone|iPod/.test(ua) ||
    // iPadOS 13+ reports itself as a Mac, distinguished only by touch points.
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

/* On iOS only Safari can add to the home screen - Chrome, Firefox and Edge are
   all WebKit wrappers that cannot. Telling an iOS Chrome user to "tap Share"
   would send them looking for a control their browser does not have. */
function twIsIOSSafari() {
  const ua = navigator.userAgent || '';
  return twIsIOS() && /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS/.test(ua);
}

function twInstallDismissed() {
  try { return localStorage.getItem(TW_INSTALL_DISMISSED) === '1'; } catch (e) { return false; }
}

function twDismissInstall() {
  try { localStorage.setItem(TW_INSTALL_DISMISSED, '1'); } catch (e) {}
  const el = document.getElementById('twInstall');
  if (el) {
    el.classList.remove('show');
    window.setTimeout(() => el.remove(), 320);
  }
}

function twBuildInstallUI() {
  if (document.getElementById('twInstall')) return;
  const el = document.createElement('div');
  el.id = 'twInstall';
  el.className = 'tw-install';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', 'Install The Work');

  const shareIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 16V4M8 8l4-4 4 4"/><path d="M5 14v5a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-5"/></svg>';
  // iOS has no install event, so those readers get the manual route instead.
  const body = twIsIOSSafari()
    ? `<p class="tw-install-text">Add The Work to your home screen for the latest stories, one tap away.</p>
       <p class="tw-install-steps">Tap ${shareIcon} <strong>Share</strong>, then <strong>Add to Home Screen</strong>.</p>`
    : `<p class="tw-install-text">Install The Work for faster loading and offline reading.</p>`;

  el.innerHTML = `
    <img class="tw-install-icon" src="logo-tw-128.webp" width="44" height="27" alt="" decoding="async">
    <div class="tw-install-body">
      <div class="tw-install-title">The Work</div>
      ${body}
    </div>
    <div class="tw-install-actions">
      ${twIsIOSSafari() ? '' : '<button class="btn btn-primary btn-sm" id="twInstallGo" type="button">Install</button>'}
      <button class="tw-install-close" id="twInstallNo" type="button" aria-label="Not now">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
      </button>
    </div>`;
  document.body.appendChild(el);

  document.getElementById('twInstallNo').addEventListener('click', twDismissInstall);
  const go = document.getElementById('twInstallGo');
  if (go) {
    go.addEventListener('click', async () => {
      if (!twInstallEvent) return;
      twInstallEvent.prompt();
      let choice = null;
      try { choice = await twInstallEvent.userChoice; } catch (e) {}
      twInstallEvent = null;
      /* Chrome only allows a deferred prompt to be shown once, so the card goes
         either way. But the two outcomes are not the same "no": declining the
         X means don't ask again, while backing out of Chrome's own dialog is a
         soft no that should not permanently cost them the offer. */
      if (choice && choice.outcome === 'accepted') {
        twDismissInstall();                       // appinstalled confirms it
        toast('Installing The Work');
      } else {
        twHideInstallForSession();
      }
    });
  }
}

/* Hide without writing the permanent flag, so a reader who backs out of
   Chrome's dialog can still be offered the install on a later visit. */
function twHideInstallForSession() {
  twInstallShown = true;
  const el = document.getElementById('twInstall');
  if (el) {
    el.classList.remove('show');
    window.setTimeout(() => el.remove(), 320);
  }
}

function twMaybeShowInstall() {
  if (twInstallShown || !twInstallEngaged) return;
  if (twIsStandalone() || twInstallDismissed()) return;
  // Nothing to offer unless Chrome deferred a prompt, or this is iOS Safari
  // where the manual instructions are the only route.
  if (!twInstallEvent && !twIsIOSSafari()) return;
  twInstallShown = true;
  twBuildInstallUI();
  requestAnimationFrame(() => {
    const el = document.getElementById('twInstall');
    if (el) el.classList.add('show');
  });
}

/* Engagement gate: readers install a publication they are already reading, not
   one they just landed on. Opening a story or scrolling a fair way counts. */
function twNoteEngagement() {
  if (twInstallEngaged) return;
  twInstallEngaged = true;
  window.setTimeout(twMaybeShowInstall, 1200);
}

function twInitInstall() {
  if (twIsStandalone()) return;

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();          // suppress Chrome's own mini-infobar
    twInstallEvent = e;
    twMaybeShowInstall();
  });

  window.addEventListener('appinstalled', () => {
    twInstallEvent = null;
    twInstallShown = true;
    try { localStorage.setItem(TW_INSTALL_DISMISSED, '1'); } catch (e) {}
    const el = document.getElementById('twInstall');
    if (el) el.remove();
    toast('The Work installed');
  });

  // Opening a story is the strongest signal.
  window.addEventListener('tw:article-open', twNoteEngagement);

  // Otherwise, a reader who scrolls a good way down the homepage counts.
  let scrollTicks = 0;
  window.addEventListener('scroll', () => {
    if (twInstallEngaged) return;
    scrollTicks++;
    if (scrollTicks < 12) return;
    const scrolled = window.scrollY + window.innerHeight;
    const height = document.documentElement.scrollHeight;
    if (height > 0 && scrolled / height > 0.45) twNoteEngagement();
  }, { passive: true });
}

// ---------- Loading skeletons ----------
function twSkelCard() {
  return '<div class="tw-skel-card"><div class="tw-skel tw-skel-thumb"></div><div class="tw-skel-body"><div class="tw-skel tw-skel-title"></div><div class="tw-skel tw-skel-text"></div><div class="tw-skel tw-skel-text short"></div><div class="tw-skel tw-skel-foot"></div></div></div>';
}
function twSkelGrid(count) {
  return '<div class="tw-skel-grid">' + Array.from({length: count || 6}, twSkelCard).join('') + '</div>';
}
function twSkelHome() {
  return `
    <div style="display:grid;grid-template-columns:minmax(0,1.55fr) minmax(0,1fr);gap:clamp(24px,3vw,40px)" class="tw-skel-home">
      <div>
        <div class="tw-skel tw-skel-lead"></div>
        <div class="tw-skel tw-skel-title" style="height:26px;margin-top:20px;width:85%"></div>
        <div class="tw-skel tw-skel-title" style="height:26px;margin-top:8px;width:60%"></div>
        <div class="tw-skel tw-skel-text" style="margin-top:14px"></div>
        <div class="tw-skel tw-skel-text short"></div>
      </div>
      <div class="tw-skel-sidebar">
        ${Array.from({length:4}).map(() => '<div class="tw-skel-side-item"><div class="tw-skel tw-skel-side-thumb"></div><div class="tw-skel-side-body"><div class="tw-skel tw-skel-title" style="height:12px;width:40%"></div><div class="tw-skel tw-skel-text"></div><div class="tw-skel tw-skel-text short"></div></div></div>').join('')}
      </div>
    </div>
    <style>@media(max-width:900px){.tw-skel-home{grid-template-columns:1fr !important}}</style>
  `;
}

// ---------- Credit pickers ----------
/* Multi-slot role inputs on the article form. Each role (authors,
   photojournalists, courtesy, layout, graphics) gets its own picker: a
   count selector plus N text inputs. Changing the count preserves the
   values already typed into the first N slots; anything beyond N is
   dropped. `min` slots are always rendered even when empty, so the form
   layout stays stable and the required-authors case is always visible. */
const CREDIT_ROLE_META = {
  authors:          { min: 1, max: 10, datalist: 'boardNames' },
  photojournalists: { min: 0, max: 10, datalist: 'boardNames' },
  courtesy:         { min: 0, max: 5,  datalist: '' },
  layout:           { min: 0, max: 10, datalist: 'boardNames' },
  graphics:         { min: 0, max: 10, datalist: 'boardNames' }
};
const CREDIT_ROLE_ORDER = ['authors', 'photojournalists', 'courtesy', 'layout', 'graphics'];

function creditPickerRoot(role) {
  return document.querySelector('.credit-picker[data-role="' + role + '"]');
}

function renderCreditFields(role, count) {
  const root = creditPickerRoot(role);
  if (!root) return;
  const meta = CREDIT_ROLE_META[role] || { min: 0, max: 10, datalist: 'boardNames' };
  const fieldsEl = root.querySelector('.credit-picker-fields');
  if (!fieldsEl) return;

  const existing = Array.from(fieldsEl.querySelectorAll('.credit-picker-input')).map(i => i.value);
  const n = Math.max(meta.min, Math.min(meta.max, count));
  const vals = [];
  for (let i = 0; i < n; i++) vals.push(existing[i] || '');

  const labelText = root.dataset.label || role;
  const placeholder = root.dataset.placeholder || 'Start typing a name…';
  const listAttr = meta.datalist ? ' list="' + meta.datalist + '"' : '';

  fieldsEl.innerHTML = vals.map((v, i) => {
    const idx = i + 1;
    return '<input type="text" class="credit-picker-input" data-role="' + esc(role) +
      '" data-index="' + idx + '"' + listAttr +
      ' maxlength="120" placeholder="' + esc(placeholder) + '"' +
      ' value="' + esc(v) + '"' +
      ' aria-label="' + esc(labelText) + ' ' + idx + '">';
  }).join('');

  const countSel = root.querySelector('.credit-picker-count');
  if (countSel) countSel.value = String(n);
}

function initCreditPicker(role) {
  const root = creditPickerRoot(role);
  if (!root) return;
  const meta = CREDIT_ROLE_META[role] || { min: 0, max: 10, datalist: 'boardNames' };
  const countSel = root.querySelector('.credit-picker-count');
  if (countSel) {
    const opts = [];
    for (let i = meta.min; i <= meta.max; i++) opts.push('<option value="' + i + '">' + i + '</option>');
    countSel.innerHTML = opts.join('');
    countSel.value = String(meta.min);
    countSel.addEventListener('change', () => {
      const raw = parseInt(countSel.value, 10);
      const n = isNaN(raw) ? meta.min : Math.max(meta.min, Math.min(meta.max, raw));
      renderCreditFields(role, n);
    });
  }
  renderCreditFields(role, meta.min);
}

function initAllCreditPickers() {
  CREDIT_ROLE_ORDER.forEach(initCreditPicker);
}

function setCreditValues(role, values) {
  const root = creditPickerRoot(role);
  if (!root) return;
  const meta = CREDIT_ROLE_META[role] || { min: 0, max: 10 };
  const arr = (Array.isArray(values) ? values : []).map(v => String(v == null ? '' : v));
  const target = Math.max(meta.min, Math.min(meta.max, arr.length || meta.min));
  renderCreditFields(role, target);
  const fieldsEl = root.querySelector('.credit-picker-fields');
  if (!fieldsEl) return;
  const inputs = fieldsEl.querySelectorAll('.credit-picker-input');
  for (let i = 0; i < inputs.length; i++) inputs[i].value = arr[i] || '';
}

function collectCreditValues(role) {
  const root = creditPickerRoot(role);
  if (!root) return [];
  return Array.from(root.querySelectorAll('.credit-picker-input'))
    .map(i => i.value.trim())
    .filter(Boolean);
}

function collectAllCredits() {
  const out = {};
  CREDIT_ROLE_ORDER.forEach(role => { out[role] = collectCreditValues(role); });
  return out;
}

function resetCreditPickers() {
  CREDIT_ROLE_ORDER.forEach(role => setCreditValues(role, []));
}

// ---------- form reactivity (sub-category dropdown + author hint) ----------
// ---------- form reactivity (sub-category dropdown + author hint) ----------
/* The word-count meter and its min/max validation were removed entirely.
   What remains is just the reactive plumbing that keeps the sub-category
   dropdown and the Author "optional/*" hint in sync with the Section field. */
/* ---------- Rich-text toolbar wiring ----------
   Inserts markdown syntax into the plain <textarea>. Uses .value,
   .selectionStart, .selectionEnd so native undo/redo stays intact. Each
   insertion dispatches "input" so the existing draft autosave picks it up. */
(function initRichTextToolbar() {
  const body = document.getElementById('fBody');
  const toolbar = document.querySelector('.rt-toolbar');
  if (!body || !toolbar) return;

  function dispatchInput() {
    body.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function wrapSelection(open, close, cursorOffset) {
    const start = body.selectionStart;
    const end = body.selectionEnd;
    const value = body.value;
    const before = value.slice(0, start);
    const selected = value.slice(start, end);
    const after = value.slice(end);
    body.value = before + open + selected + close + after;
    if (typeof cursorOffset === 'number') {
      body.selectionStart = body.selectionEnd = start + open.length + selected.length + cursorOffset;
    } else {
      body.selectionStart = start + open.length;
      body.selectionEnd = start + open.length + selected.length;
    }
    body.focus();
    dispatchInput();
  }

  function prefixLine(prefix) {
    const start = body.selectionStart;
    const value = body.value;
    const lineStart = value.lastIndexOf('\n', start - 1) + 1;
    body.value = value.slice(0, lineStart) + prefix + value.slice(lineStart);
    body.selectionStart = body.selectionEnd = start + prefix.length;
    body.focus();
    dispatchInput();
  }

  /* Upload a file through the same pipeline the article thumbnail uses,
     then insert `![alt](url)` on its own paragraph. The editor autosave
     picks the change up via the dispatched input event, so nothing else
     needs to know the image was added. */
  async function insertBlockImage() {
    const picker = document.createElement('input');
    picker.type = 'file';
    picker.accept = 'image/*';
    picker.addEventListener('change', async () => {
      const file = picker.files && picker.files[0];
      if (!file) return;
      if (!file.type.startsWith('image/')) { toast('Not an image', true); return; }
      try {
        const url = await Data.uploadThumb(file);
        if (!url) return;
        const rawName = String(file.name || '').replace(/\.[^.]+$/, '');
        const alt = rawName.replace(/[\[\]()]/g, '').trim() || 'Image';
        const markdown = '\n\n![' + alt + '](' + url + ')\n\n';
        const start = body.selectionStart;
        const value = body.value;
        body.value = value.slice(0, start) + markdown + value.slice(start);
        body.selectionStart = body.selectionEnd = start + markdown.length;
        body.focus();
        dispatchInput();
      } catch (err) {
        toast('Image upload failed: ' + safeErrorText(err), true);
      }
    });
    picker.click();
  }

  toolbar.addEventListener('click', e => {
    const btn = e.target.closest('.rt-btn');
    if (!btn) return;
    e.preventDefault();
    const fmt = btn.dataset.format;
    if (fmt === 'bold') wrapSelection('**', '**');
    else if (fmt === 'italic') wrapSelection('*', '*');
    else if (fmt === 'link') wrapSelection('[', '](https://)', 8);
    else if (fmt === 'quote') prefixLine('> ');
    else if (fmt === 'heading') prefixLine('## ');
    else if (fmt === 'image') insertBlockImage();
  });

  body.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey)) return;
    const key = e.key.toLowerCase();
    if (key === 'b') { e.preventDefault(); wrapSelection('**', '**'); }
    else if (key === 'i') { e.preventDefault(); wrapSelection('*', '*'); }
    else if (key === 'k') { e.preventDefault(); wrapSelection('[', '](https://)', 8); }
  });

  /* Read time is derived from the body, never typed. Every keystroke
     recomputes it; #fRead is readonly, so it cannot drift out of sync
     with the text. */
  body.addEventListener('input', () => {
    updateWordMeter();
  });
})();

function updateBodyMeter() {
  const catEl = document.getElementById('fCat');

  const subcatField = document.getElementById('fSubcatField');
  const subcatSel = document.getElementById('fSubcat');
  if (subcatField && subcatSel) {
    const section = catEl ? catEl.value : '';
    const opts = SUBCAT_OPTIONS[section] || [];
    if (opts.length) {
      const currentVal = subcatSel.value;
      subcatSel.innerHTML = '<option value="">—</option>' +
        opts.map(o => `<option value="${o.id}">${o.label}</option>`).join('');
      if (opts.some(o => o.id === currentVal)) subcatSel.value = currentVal;
      subcatField.style.display = '';
    } else {
      subcatField.style.display = 'none';
      subcatSel.value = '';
    }
  }

  const authorHint = document.getElementById('fAuthorHint');
  if (authorHint) {
    const section = catEl ? catEl.value : '';
    const sub = subcatSel ? subcatSel.value : '';
    const opt = section === 'news' || (section === 'opinion' && (sub === 'editorial' || sub === 'standpoints'));
    authorHint.textContent = opt ? 'optional' : '*';
  }
}
document.addEventListener('change', e => {
  if (e.target && e.target.id === 'fCat') updateBodyMeter();
  if (e.target && e.target.id === 'fSubcat') updateBodyMeter();
});

document.addEventListener('input', e => {
  if (e.target && (e.target.id === 'fTitle' || e.target.id === 'fExcerpt')) {
    updateSharePreview();
  }
});

function updateEditorProgress() {
  const title = ($('#fTitle')?.value || '').trim();
  const section = $('#fCat')?.value || '';
  const body = ($('#fBody')?.value || '').trim();
  const done = [title, section, body].filter(Boolean).length;
  const bar = $('#editorProgressBar');
  const text = $('#editorProgressText');
  const titleEl = $('#editorProgressTitle');
  const hint = $('#editorProgressHint');
  const card = $('#editorProgress');
  if (!bar || !text || !titleEl || !hint || !card) return;
  bar.style.width = `${Math.round((done / 3) * 100)}%`;
  text.textContent = `${done} of 3 required fields`;
  card.classList.toggle('is-ready', done === 3);
  if (done === 3) {
    titleEl.textContent = 'Ready to save';
    hint.textContent = 'The required fields are complete. Add credits, an excerpt, and an image to strengthen the story before publishing.';
  } else {
    titleEl.textContent = 'Article setup';
    hint.textContent = 'Add a title, choose a section, and write the body to make this article ready to save.';
  }
}

function updatePublishingSummary() {
  const el = $('#publishingSummary');
  if (!el) return;
  const status = $('#fStatus')?.value || 'published';
  const raw = $('#fPublishAt')?.value || '';
  const when = raw ? new Date(raw) : null;
  const validWhen = when && !Number.isNaN(when.getTime());
  const future = validWhen && when.getTime() > Date.now();
  const past = validWhen && !future;
  el.classList.remove('is-warning');
  if (status === 'draft') {
    el.innerHTML = '<strong>Draft</strong><br>Not visible on the public site. Editors can review it from the Articles panel.';
    if (validWhen) el.innerHTML += '<br>The publish time will be ignored while this stays a draft.';
    return;
  }
  if (future) {
    el.innerHTML = `<strong>Scheduled</strong><br>Hidden until ${esc(when.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }))}.`;
    return;
  }
  if (past) {
    el.innerHTML = '<strong>Published</strong><br>Visible on the public site after it is saved.';
    return;
  }
  el.innerHTML = '<strong>Published</strong><br>Visible on the public site as soon as it is saved.';
}

function resetForm() {
  editingId = null;
  window.__pendingThumbFile = null;
  safeAllArticles();
  $('#articleForm').reset();
  $('#fId').value = '';
  $('#fDate').value = todayISO();
  $('#fRead').value = '';
  $('#fPublishAt').value = '';
  if ($('#fSubcat')) $('#fSubcat').value = '';
  $('#fStatus').value = 'published';
  $('#fFeatured').checked = false;
  resetCreditPickers();
  $('#editorTitle').textContent = 'New article';
  $('#deleteBtn').style.display = 'none';
  setThumbnail(null);
  twClearDraft('new');
  twStartDraftTimer();
  twAutosaveLastAt = 0;
  twUpdateAutosaveIndicator();
  twStartAutosaveTicker();
  twUpdateHistoryButton();
  if (typeof updateBodyMeter === 'function') updateBodyMeter();
  if (typeof updateWordMeter === 'function') updateWordMeter();
  if (typeof updateSharePreview === 'function') updateSharePreview();
  updateEditorProgress();
  updatePublishingSummary();
  if (typeof renderNotesPanel === 'function') renderNotesPanel();
}

let articleEditorLoadToken = 0;
async function loadIntoForm(id) {
  const loadToken = ++articleEditorLoadToken;
  const allArticles = safeAllArticles();
  const a = allArticles.find(x => x.id === id);
  if (!a) return;

  /* Data.listAll() is metadata-only. Fetch the body only for the article the
     editor is opening, and ignore a late response if another row was opened. */
  if (sb) {
    const saveBtn = document.getElementById('saveBtn');
    if (saveBtn) saveBtn.disabled = true;
    if ($('#editorTitle')) $('#editorTitle').textContent = 'Loading article…';
    try {
      a.body = await Data.fetchBody(id);
    } catch (err) {
      if (loadToken === articleEditorLoadToken) {
        if (saveBtn) saveBtn.disabled = false;
        toast('Could not load the article body: ' + safeErrorText(err), true);
      }
      return;
    }
    if (loadToken !== articleEditorLoadToken) return;
    if (saveBtn) saveBtn.disabled = false;
  }

  editingId = id;
  window.__pendingThumbFile = null;
  $('#fId').value = id;
  $('#fTitle').value = a.title || '';
  $('#fCat').value = a.cat || '';
    if ($('#fSubcat')) $('#fSubcat').value = a.subcat || '';
  /* Populate the pickers from getCredits(), which normalises the JSONB
     column and the legacy fixed columns into the same shape. Existing
     articles load with no change to what the reader sees. */
  const c = getCredits(a);
  setCreditValues('authors', c.authors);
  setCreditValues('photojournalists', c.photojournalists);
  setCreditValues('courtesy', c.courtesy);
  setCreditValues('layout', c.layout);
  setCreditValues('graphics', c.graphics);
  $('#fDate').value = a.date || todayISO();
  /* Prefer the stored value; fall back to a fresh estimate from the body
     for articles created before read time was auto-computed. */
  $('#fRead').value = a.read || estimateReadTime(a.body) || '';
  $('#fPublishAt').value = a.publish_at ? toLocalDateTimeInput(a.publish_at) : '';
  $('#fExcerpt').value = a.excerpt || '';
  $('#fBody').value = a.body || '';
  $('#fStatus').value = a.status || 'published';
  $('#fFeatured').checked = !!a.featured;
  setThumbnail(a.thumbnail || null, a.thumbnail ? 'current.jpg' : '');
  $('#editorTitle').textContent = 'Edit article';
  $('#deleteBtn').style.display = 'inline-flex';
  twStartDraftTimer();
  twAutosaveLastAt = 0;
  twUpdateAutosaveIndicator();
  twStartAutosaveTicker();
  twUpdateHistoryButton();
  twOfferDraft(id);
  if (typeof updateBodyMeter === 'function') updateBodyMeter();
  if (typeof updateWordMeter === 'function') updateWordMeter();
  if (typeof updateSharePreview === 'function') updateSharePreview();
  updateEditorProgress();
  updatePublishingSummary();
  if (typeof renderNotesPanel === 'function') renderNotesPanel();
}

/* ---------- Pre-publish checklist ----------
   Runs on the Save click when status = 'published'. Non-blocking:
   the warnings are shown in a confirm dialog and the editor can either
   "Publish anyway" (proceeds with the save) or "Go back" (dialog closes,
   form is left untouched). Nothing here is validation — the hard
   requirements are enforced earlier in the submit handler and still
   block the save outright. These are "you might want to know" items.

   twPublishConfirmed is set by the dialog's OK handler and read on the
   very next submit event, then reset. That's how the second pass (the
   requestSubmit() the dialog fires) skips the check without a loop. */
let twPublishConfirmed = false;

function twCheckBeforePublish(ctx) {
  const warnings = [];
  const titleLen = String(ctx.title || '').length;
  const bodyWords = String(ctx.body || '').trim().split(/\s+/).filter(Boolean).length;

  /* Author is required for every section except news and the opinion
     sub-categories that staff-write anonymously (editorial and
     standpoints). The same exemption the old hard-validation used. */
  const authorOptional = ctx.cat === 'news' ||
    (ctx.cat === 'opinion' && (ctx.subcat === 'editorial' || ctx.subcat === 'standpoints'));
  if (!ctx.credits.authors.length && !authorOptional) {
    warnings.push('No author — this section normally carries a byline. Add one, or publish anyway if this is a staff piece.');
  }

  if (!ctx.thumbnail) {
    warnings.push('No thumbnail — cards, the hero carousel, and social previews will show a letter placeholder instead of an image.');
  }
  if (!String(ctx.excerpt || '').trim()) {
    warnings.push('No excerpt — search results and shares will fall back to the first ~160 characters of the body.');
  }
  if (ctx.thumbnail && !ctx.credits.photojournalists.length && !ctx.credits.courtesy.length) {
    warnings.push('Thumbnail without a photo credit — add a photojournalist or a courtesy line so the image is attributed.');
  }
  if (titleLen > 100) {
    warnings.push('Title is ' + titleLen + ' characters — over the 100-character display limit for cards and previews.');
  }
  if (bodyWords > 0 && bodyWords < 100) {
    warnings.push('Body is only ' + bodyWords + ' ' + (bodyWords === 1 ? 'word' : 'words') + ' — published stories are usually longer. Did the paste go through?');
  }
  return warnings;
}

$('#articleForm').addEventListener('submit', async e => {
  e.preventDefault();
  if (!session) { toast('Please sign in first.', true); return; }

  /* Read but do NOT reset yet — any path that bails out below (identity,
     validation) leaves the flag intact so a retry from the modal does
     not re-run the pre-publish checklist. Reset happens once we are
     committed to the save. */
  const wasConfirmed = twPublishConfirmed;

  const title = $('#fTitle').value.trim();
  const cat = $('#fCat').value;
  const body = $('#fBody').value.trim();
  const excerpt = $('#fExcerpt').value.trim();
  const status = $('#fStatus').value;
  const credits = collectAllCredits();
  const missing = [];
  const subcat = ($('#fSubcat') && $('#fSubcat').value) ? $('#fSubcat').value : '';
  const noAuthorRequired = cat === 'news' || (cat === 'opinion' && (subcat === 'editorial' || subcat === 'standpoints'));

  /* Hard requirements — these block the save outright because the
     article is broken without them. Everything else (excerpt, author,
     thumbnail, photo credit, length limits) is checked by the
     non-blocking pre-publish checklist below. */
  if (!title) missing.push('title');
  if (!cat) missing.push('section');
  if (!body) missing.push('body');

  if (missing.length) {
    toast('Missing required fields: ' + missing.join(', '), true);
    return;
  }

  /* Identity gate. Mandatory for shared eb/staff logins: no name → no
     save. The modal resolves a name and re-submits. Dev and individual
     accounts (byline_names set) bypass this entirely. */
  if (twNeedsEditorPicker() && !twGetEditorFromStorage()) {
    twShowEditorIdentityModal((name) => {
      if (name) {
        twSetEditorInStorage(name);
        twRenderIdentityChip();
        toast('Signed as ' + name);
        $('#articleForm').requestSubmit();
      } else {
        toast('Please pick your name before saving.', true);
      }
    });
    return;
  }

  /* Now we are committed. Reset the confirmation flag so a fresh save
     always re-runs the checklist. */
  twPublishConfirmed = false;

  /* Pre-publish checklist. Only for status = 'published' and only on the
     first pass — the second pass (fired by the dialog's Publish anyway)
     arrives here with wasConfirmed = true and skips straight through. */
  if (status === 'published' && !wasConfirmed) {
    const warnings = twCheckBeforePublish({
      title, cat, subcat, body, excerpt,
      thumbnail: pendingThumbnail,
      credits
    });
    if (warnings.length) {
      const msg = 'Before this goes live:\n\n• ' + warnings.join('\n\n• ') +
        '\n\nYou can publish anyway, or go back and fix these.';
      openConfirm('Pre-publish checklist', msg, () => {
        twPublishConfirmed = true;
        $('#articleForm').requestSubmit();
      }, {
        okLabel: 'Publish anyway',
        cancelLabel: 'Go back',
        okClass: 'btn-primary'
      });
      return;
    }
  }

  const btn = $('#saveBtn');
  btn.disabled = true; btn.textContent = 'Saving…';
  try {
    /* The data URL was captured at selection time and has been sitting in
       `pendingThumbnail` ever since. Uploading it now cannot fail with a
       stale-file error because it does not touch the original file at
       all. `uploadThumb` accepts either a File or a data URL. */
    let thumbnail = pendingThumbnail;
    if (thumbnail && thumbnail.startsWith('data:')) {
      thumbnail = await Data.uploadThumb(thumbnail);
    }
    /* Who to credit. twGetEffectiveEditor() resolves to email for dev,
       byline_names[0] for individual accounts, or the picked name for
       shared logins. created_by is preserved on edits so the original
       author survives; on new articles both are set to the same name. */
    const editorName = twGetEffectiveEditor() || '';
    const existing = editingId
      ? (Array.isArray(window.__allArticles)
          ? window.__allArticles.find(x => x.id === editingId)
          : null)
      : null;
    const payload = {
      id: editingId || uid(),
      title, cat,
      /* New JSONB column: the whole set of credits, unlimited length. */
      credits: credits,
      /* Legacy mirror: first 1–2 slots per role. Empty string rather
         than null keeps older NOT NULL constraints happy and matches the
         shape of the pre-JSONB rows, while the credits JSONB column
         above carries the real, complete list. */
      author:            credits.authors[0]          || '',
      author2:           credits.authors[1]          || '',
      photojournalist:   credits.photojournalists[0] || '',
      photojournalist_2: credits.photojournalists[1] || '',
      photo_courtesy:    credits.courtesy.join(', ') || '',
      layout_by:         credits.layout[0]           || '',
      layout_by_2:       credits.layout[1]           || '',
      graphics_by:       credits.graphics[0]         || '',
      subcat: ($('#fSubcat') && $('#fSubcat').value) ? $('#fSubcat').value : null,
      date: $('#fDate').value || todayISO(),
      /* Field is readonly and already populated by the body listener, but
         compute as a last resort so an article can never land in the DB
         with a stale or missing figure. */
      read: $('#fRead').value.trim() || estimateReadTime($('#fBody').value) || '1 min',
      publish_at: $('#fPublishAt').value ? new Date($('#fPublishAt').value).toISOString() : null,
      excerpt: $('#fExcerpt').value.trim(),
      body: $('#fBody').value.trim(),
      status: $('#fStatus').value,
      featured: $('#fFeatured').checked,
      thumbnail: thumbnail || null,
      /* Sub-profile attribution. Both text, both empty-string-safe. */
      created_by: (existing && existing.created_by) || editorName,
      last_edited_by: editorName,
      updated: new Date().toISOString()
    };
    if (payload.featured) {
      const allArticles = safeAllArticles();
      const others = allArticles.filter(a => a.id !== payload.id && a.featured);
      for (const o of others) {
        try { await Data.upsert({ ...o, featured: false }); } catch(e) { console.warn(e); }
      }
    }
    await Data.upsert(payload);
    /* Snapshot the state we just wrote. Fire-and-forget — a failed
       revision insert must not fail the save (the article is already
       committed). The DB trigger keeps only the newest 20 per article. */
    try {
      const snapshot = twBuildRevisionSnapshot(payload);
      await twAdminMutation('article-revisions', 'POST', null, {
        article_id: payload.id,
        snapshot,
        saved_by: editorName || '',
        created_at: new Date().toISOString()
      });
    } catch (revErr) {
      console.warn('[The Work] Revision snapshot failed', revErr);
    }
    await refreshPublicArticleState();
    twClearDraft(payload.id);
    twStopDraftTimer();
    toast(editingId ? 'Updated' : 'Created');
    resetForm();
    const currentRoute = (location.hash || '#/').toLowerCase();
    if (currentRoute === '#/' || currentRoute === '#/home' || currentRoute === '#/saved') {
      await renderHome();
    }
    location.hash = '#/admin';
    setTimeout(() => setPanel('articles'), 60);
    await renderAdmin();
  } catch (err) {
    toast('Save failed: ' + safeErrorText(err), true);
  } finally {
    btn.disabled = false; btn.textContent = 'Save article';
  }
});

$('#deleteBtn').addEventListener('click', () => {
  if (!editingId) return;
  const allArticles = Array.isArray(window.__allArticles) ? window.__allArticles : [];
  const a = allArticles.find(x => x.id === editingId);
  openConfirm('Move to trash?', `"${a ? a.title : 'This'}" will be moved to trash. You can restore it within 30 days.`, async () => {
    try {
      await Data.remove(editingId);
      resetForm();
      await renderAdmin();
      setPanel('articles');
      toast('Moved to trash');
    } catch (err) { toast('Failed: ' + safeErrorText(err), true); }
  });
});

async function renderTrashAdmin() {
  const el = $('#trashList');
  if (!el) return;
  const list = await Data.listTrashed();
  if (!list.length) {
    el.innerHTML = '<div style="text-align:center;padding:56px 24px;color:var(--ink-3);font-family:var(--sans);font-size:.88rem">Trash is empty.</div>';
    return;
  }
  const now = Date.now();
  const THIRTY_DAYS = 30 * 24 * 60 * 60 * 1000;
  el.innerHTML = list.map(a => {
    const deleted = a.deleted_at ? new Date(a.deleted_at).getTime() : now;
    const daysLeft = Math.max(0, 30 - Math.floor((now - deleted) / (24 * 60 * 60 * 1000)));
    const expired = (now - deleted) > THIRTY_DAYS;
    const thumbHtml = a.thumbnail ? imgTag(a.thumbnail, [96], '', ' alt="" loading="lazy" decoding="async"') : esc((CAT_LABELS[a.cat]||'?').charAt(0));
    return `
      <div class="release-list-item">
        <div class="release-list-cover" style="width:60px;height:60px;border-radius:8px">${thumbHtml}</div>
        <div class="release-list-info">
          <h4>${esc(a.title)}</h4>
          <small>${esc(CAT_LABELS[a.cat]||a.cat)} · deleted ${timeAgo(a.deleted_at)} · <span style="color:${expired ? '#DC2626' : 'var(--ink-3)'}">${expired ? 'expired' : daysLeft + 'd left'}</span></small>
        </div>
        <div class="release-list-actions">
          <button class="btn btn-ghost btn-sm" data-trash-restore="${esc(a.id)}">Restore</button>
          ${currentRole === 'dev' ? `<button class="icon-action danger" data-trash-purge="${esc(a.id)}" title="Delete permanently">✕</button>` : ''}
        </div>
      </div>
    `;
  }).join('');

  el.querySelectorAll('[data-trash-restore]').forEach(btn => {
    btn.addEventListener('click', async () => {
      try {
        await Data.restore(btn.dataset.trashRestore);
        toast('Article restored');
        await renderTrashAdmin();
        await renderAdmin();
      } catch (err) { toast('Failed: ' + safeErrorText(err), true); }
    });
  });
  el.querySelectorAll('[data-trash-purge]').forEach(btn => {
    btn.addEventListener('click', () => {
      openConfirm('Delete permanently?', 'This cannot be undone. The article is gone forever.', async () => {
        try {
          await Data.hardRemove(btn.dataset.trashPurge);
          toast('Permanently deleted');
          await renderTrashAdmin();
        } catch (err) { toast('Failed: ' + safeErrorText(err), true); }
      });
    });
  });
}

function setPanel(name, skipReset) {
  if (name === 'back') { location.hash = '#/'; return; }
  if (!canAccess(name)) { name = 'dashboard'; }
  if (name === 'new' && !skipReset) resetForm();
  if (name === 'releases') hideReleaseForm();
  if (name === 'videos') hideVideoForm();
  if (name === 'memoriam') hideMemoriamForm();
  if (name === 'new') { twStartDraftTimer(); twStartAutosaveTicker(); }
  else { twStopDraftTimer(); twStopAutosaveTicker(); }
  $$('.admin-section').forEach(s => s.classList.remove('active'));
  const el = $('#panel-' + name);
  if (el) el.classList.add('active');
  $$('.admin-nav button').forEach(b => b.classList.toggle('active', b.dataset.panel === name));
  const url = '#/admin' + (name !== 'dashboard' ? '/' + name : '');
  if (location.hash !== url) history.replaceState(null, '', url);
  if (name === 'settings') renderColorGrid();
  if (name === 'board') { renderBoardAdmin(); ensureBoardMembers(); }
  if (name === 'releases') renderReleasesAdmin();
  if (name === 'videos') renderVideosAdmin();
  if (name === 'memoriam') renderMemoriamAdmin();
  if (name === 'trash') renderTrashAdmin();
  if (name === 'permissions') renderPermissions();
  if (name === 'roster') { renderRosterAdmin(); ensureBoardMembers(); }
  if (name === 'users') renderUsersAdmin();
  /* The article editor owns the credit autocomplete, so load the roster only
     when that panel is actually opened. */
  if (name === 'new') { renderNotesPanel(); ensureBoardMembers(); }
}

function showBoardMemberForm(m) {
  $('#boardMemberFormPanel').style.display = 'block';
  $('#newBoardMemberBtn').style.display = 'none';
  const gList = document.getElementById('bmGroups');
  const sList = document.getElementById('bmSubgroups');
  if (gList) gList.innerHTML = [...new Set(boardMembers.map(x => x.group).filter(Boolean))].map(v => `<option value="${esc(v)}">`).join('');
  if (sList) sList.innerHTML = [...new Set(boardMembers.map(x => x.subgroup).filter(Boolean))].map(v => `<option value="${esc(v)}">`).join('');
  if (m) {
    $('#bmId').value = m.id || '';
    $('#bmName').value = m.name || '';
    $('#bmRole').value = m.role || '';
    $('#bmGroup').value = m.group || '';
    $('#bmSubgroup').value = m.subgroup || '';
    $('#bmProgram').value = m.program || '';
    $('#bmInitials').value = m.initials || '';
    $('#bmSort').value = m.sort_order != null ? m.sort_order : 100;
    $('#boardMemberFormTitle').textContent = 'Edit member';
  } else {
    $('#boardMemberForm').reset();
    $('#bmId').value = '';
    $('#bmSort').value = '100';
    $('#boardMemberFormTitle').textContent = 'New member';
  }
  setTimeout(() => $('#bmName').focus(), 60);
}

function hideBoardMemberForm() {
  $('#boardMemberFormPanel').style.display = 'none';
  $('#newBoardMemberBtn').style.display = 'inline-flex';
  $('#boardMemberForm').reset();
  $('#bmId').value = '';
}

function renderRosterAdmin() {
  const el = $('#boardMemberList');
  if (!el) return;
  if (!boardMembers.length) {
    el.innerHTML = '<div style="text-align:center;padding:56px 24px;color:var(--ink-3);font-family:var(--sans);font-size:.88rem">No members yet.</div>';
    return;
  }
  const groups = {};
  boardMembers.forEach(m => {
    const g = m.group || 'Uncategorized';
    (groups[g] = groups[g] || []).push(m);
  });
  el.innerHTML = Object.keys(groups).map(g => `
    <div style="margin-bottom:20px">
      <h4 style="font-family:var(--sans);font-size:.7rem;font-weight:750;letter-spacing:.14em;text-transform:uppercase;color:var(--ink-4);margin:0 0 10px">${esc(g)} <span style="color:var(--accent)">· ${groups[g].length}</span></h4>
      ${groups[g].map(m => `
        <div class="release-list-item">
          <div class="release-list-cover" style="width:44px;height:44px;border-radius:50%;display:grid;place-items:center;font-family:var(--serif);font-weight:900;color:#fff;font-size:.9rem">${esc(m.initials || (m.name||'?').charAt(0))}</div>
          <div class="release-list-info">
            <h4>${esc(m.name)}</h4>
            <small>${esc(m.role)}${m.subgroup ? ' · ' + esc(m.subgroup) : ''}${m.program ? ' · ' + esc(m.program) : ''} · <span style="color:var(--ink-4)">sort ${esc(String(m.sort_order || 0))}</span></small>
          </div>
          <div class="release-list-actions">
            <button class="icon-action" data-bm-edit="${esc(m.id)}" title="Edit">✎</button>
            <button class="icon-action danger" data-bm-del="${esc(m.id)}" title="Delete">✕</button>
          </div>
        </div>
      `).join('')}
    </div>
  `).join('');
}

document.addEventListener('click', e => {
  if (e.target.closest('#newBoardMemberBtn')) { showBoardMemberForm(null); return; }
  if (e.target.closest('#bmCancelBtn')) { hideBoardMemberForm(); return; }
  const ed = e.target.closest('[data-bm-edit]');
  if (ed) {
    const m = boardMembers.find(x => String(x.id) === String(ed.dataset.bmEdit));
    if (m) showBoardMemberForm(m);
    return;
  }
  const dl = e.target.closest('[data-bm-del]');
  if (dl) {
    const m = boardMembers.find(x => String(x.id) === String(dl.dataset.bmDel));
    openConfirm('Remove member?', `"${m ? m.name : 'This member'}" will be removed from the Editorial Board page.`, async () => {
      try {
        await Data.removeBoardMember(dl.dataset.bmDel);
        boardMembers = boardMembers.filter(x => String(x.id) !== String(dl.dataset.bmDel));
        renderRosterAdmin(); renderBoard(); populateBoardNames();
        toast('Member removed');
      } catch (err) { toast('Failed: ' + safeErrorText(err), true); }
    });
  }
});

$('#boardMemberForm').addEventListener('submit', async e => {
  e.preventDefault();
  if (!session) { toast('Please sign in first.', true); return; }
  const name = $('#bmName').value.trim();
  const role = $('#bmRole').value.trim();
  const group = $('#bmGroup').value.trim();
  if (!name || !role || !group) { toast('Name, role, and department are required', true); return; }
  const btn = $('#bmSaveBtn');
  btn.disabled = true; btn.textContent = 'Saving…';
  try {
    const payload = {
      id: $('#bmId').value || undefined,
      name,
      role,
      group,
      subgroup: $('#bmSubgroup').value.trim() || null,
      program: $('#bmProgram').value.trim() || null,
      initials: $('#bmInitials').value.trim() || null,
      sort_order: parseInt($('#bmSort').value, 10) || 100
    };
    await Data.upsertBoardMember(payload);
    boardMembers = await Data.listBoardMembers();
    /* A rename moved the photo row's key in the DB; the in-memory map still
       has the old key, so force a re-fetch before re-rendering. */
    boardPhotosPromise = null;
    await ensureBoardPhotos();
    hideBoardMemberForm();
    renderRosterAdmin(); renderBoard(); populateBoardNames();
    toast(payload.id ? 'Member updated' : 'Member added');
  } catch (err) {
    toast('Save failed: ' + safeErrorText(err), true);
  } finally {
    btn.disabled = false; btn.textContent = 'Save member';
  }
});

/* ---------- Staff accounts panel (dev + eb) ----------
   Lists every row in `profiles` and lets staff with the dev or eb role
   assign the byline variants each member writes under. Those variants live
   in profiles.byline_names (JSONB array) and are matched against an
   article's credits.authors by articleMatchesMe() to build the member
   dashboard.

   Role changes are NOT exposed here. Only dev can change a profile's role,
   enforced server-side by the profiles_block_role_escalation trigger. */
async function renderUsersAdmin() {
  const el = $('#usersList');
  if (!el) return;
  if (!twRoleAllowed('eb', 'dev')) {
    el.innerHTML = '<div class="tw-error"><strong>Staff management is restricted</strong>Only Editorial Board and Developer accounts can assign byline names.</div>';
    return;
  }
  if (!sb) {
    el.innerHTML = '<div class="tw-error"><strong>Not connected</strong>Sign in with a real account to manage staff.</div>';
    return;
  }
  const { data, error } = await sb.from('profiles')
    .select('id,email,role,byline_names,updated')
    .order('email', { ascending: true });
  if (error) {
    el.innerHTML = '<div class="tw-error"><strong>Could not load staff</strong>' + esc(safeErrorText(error)) + '</div>';
    return;
  }
  const profiles = Array.isArray(data) ? data : [];
  if (!profiles.length) {
    el.innerHTML = '<div class="tw-error"><strong>No staff accounts yet</strong>Invite members from Supabase Auth (Authentication → Users → Invite user). Each one appears here once their account exists.</div>';
    return;
  }

  el.innerHTML = profiles.map(p => {
    const names = Array.isArray(p.byline_names) ? p.byline_names.map(String).filter(Boolean) : [];
    const namesText = names.join('\n');
    const configured = names.length > 0;
    const roleClass = p.role === 'dev' ? 'published' : (p.role === 'eb' ? 'published' : 'draft');
    const badge = configured
      ? `<span class="badge published">${names.length} byline${names.length > 1 ? 's' : ''}</span>`
      : '<span class="badge" style="background:#FDECEA;color:#B91C1C">Not set up</span>';
    return `
      <div class="release-list-item" style="align-items:flex-start">
        <div style="flex:1;min-width:0">
          <h4 style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">${esc(p.email || '(no email)')} <span class="badge ${roleClass}">${esc(p.role || 'member')}</span> ${badge}</h4>
          <small>${configured ? esc(names.join(' · ')) : 'No byline variants assigned'}</small>
        </div>
        <div class="release-list-actions">
          <button class="btn btn-ghost btn-sm" data-user-edit="${esc(p.id)}">Edit</button>
        </div>
      </div>
      <div class="panel" data-user-form="${esc(p.id)}" hidden style="margin:-8px 0 16px;padding:18px">
        <div class="panel-head" style="margin-bottom:14px;padding-bottom:12px">
          <h2 style="font-size:.95rem">${esc(p.email || '')}</h2>
          <p>One name per line. Match exactly how the writer is credited in articles.</p>
        </div>
        <div class="field">
          <label for="user-input-${esc(p.id)}">Byline variants</label>
          <textarea id="user-input-${esc(p.id)}" data-user-input="${esc(p.id)}" style="min-height:110px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.82rem;line-height:1.6" placeholder="Alelie Jade J. Mallari&#10;Alelie Jade Mallari&#10;AJ Mallari">${esc(namesText)}</textarea>
        </div>
        <div class="form-actions" style="margin-top:14px;padding-top:14px">
          <button class="btn btn-primary" data-user-save="${esc(p.id)}">Save</button>
          <button class="btn btn-ghost" data-user-cancel="${esc(p.id)}">Cancel</button>
        </div>
      </div>
    `;
  }).join('');
}

async function saveUserBylineNames(id) {
  const input = document.querySelector(`[data-user-input="${id}"]`);
  if (!input || !sb) return;
  try { twRequireRole('eb', 'dev'); } catch (err) { toast(safeErrorText(err), true); return; }
  const names = input.value.split('\n').map(s => s.trim()).filter(Boolean);
  const btn = document.querySelector(`[data-user-save="${id}"]`);
  if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
  try {
    await twAdminMutation('profiles', 'PATCH', id, { byline_names: names, updated: new Date().toISOString() });
    toast('Byline names saved');
    /* If the signed-in user just edited their own row, reload the role so
       articleMatchesMe() picks up the new list without a refresh. */
    if (session && session.user && session.user.id === id) {
      await loadRole();
    }
    await renderUsersAdmin();
  } catch (err) {
    toast('Save failed: ' + safeErrorText(err), true);
    if (btn) { btn.disabled = false; btn.textContent = 'Save'; }
  }
}

document.addEventListener('click', e => {
  const editBtn = e.target.closest('[data-user-edit]');
  if (editBtn) {
    const form = document.querySelector(`[data-user-form="${editBtn.dataset.userEdit}"]`);
    if (form) form.hidden = false;
    return;
  }
  const cancelBtn = e.target.closest('[data-user-cancel]');
  if (cancelBtn) {
    const form = document.querySelector(`[data-user-form="${cancelBtn.dataset.userCancel}"]`);
    if (form) form.hidden = true;
    return;
  }
  const saveBtn = e.target.closest('[data-user-save]');
  if (saveBtn) {
    saveUserBylineNames(saveBtn.dataset.userSave);
    return;
  }
});

function renderPermissions() {
  const el = document.getElementById('permissionsTable');
  if (!el) return;
  const rows = [
    ['Manage Articles',        'Full',    'Full',    'Full'],
    ['Manage Videos',          'Full',    'Full',    'Full'],
    ['Manage Archives',        'Full',    'Full',    'No access'],
    ['Manage Look Back',       'Full',    'Full',    'No access'],
    ['Manage Board Photos',    'Full',    'Full',    'No access'],
    ['Edit EB Roster',         'Full',    'Full',    'No access'],
    ['Restore from Trash',     'Full',    'Yes',     'No access'],
    ['Permanently Delete',     'Yes',     'No',      'No'],
    ['Brand Colors / Settings','Full',    'Full',    'Full'],
    ['Manage Users',           'Full',    'No',      'No']
  ];
  el.innerHTML = `
    <table>
      <thead><tr>
        <th>Capability</th>
        <th>Dev</th>
        <th>EB</th>
        <th>Member</th>
      </tr></thead>
      <tbody>
        ${rows.map(r => `<tr><td>${esc(r[0])}</td><td>${esc(r[1])}</td><td>${esc(r[2])}</td><td>${esc(r[3])}</td></tr>`).join('')}
      </tbody>
    </table>
  `;
}

document.addEventListener('click', e => {
  const gotoBtn = e.target.closest('[data-goto]');
  if (gotoBtn) { setPanel(gotoBtn.dataset.goto); return; }
  const identityBtn = e.target.closest('[data-switch-identity]');
  if (identityBtn) {
    twShowEditorIdentityModal((name) => {
      if (name) {
        twSetEditorInStorage(name);
        twRenderIdentityChip();
        twRefreshMemberDashboard();
        toast('Signed as ' + name);
      }
    });
    return;
  }
  const retryBtn = e.target.closest('[data-admin-retry]');
  if (retryBtn) { renderAdmin(); return; }
  const navBtn = e.target.closest('.admin-nav button');
  if (navBtn) { setPanel(navBtn.dataset.panel); return; }
});

document.addEventListener('click', e => {
  const up = e.target.closest('[data-upload-board]');
  if (up) { pendingBoardUpload = up.dataset.uploadBoard; $('#boardPhotoInput').click(); return; }
  const rm = e.target.closest('[data-remove-board]');
  if (rm) {
    const name = rm.dataset.removeBoard;
    openConfirm('Remove photo?', `Photo for "${name}" will be removed.`, async () => {
      try {
        await Data.deleteBoardPhoto(name);
        delete boardPhotos[name];
        renderBoardAdmin(); renderBoard();
        toast('Removed');
      } catch (err) { toast('Failed: ' + safeErrorText(err), true); }
    });
  }
});

$('#boardPhotoInput').addEventListener('change', e => {
  const file = e.target.files[0];
  if (!file || !pendingBoardUpload) return;
  const name = pendingBoardUpload;
  pendingBoardUpload = null;
  openCropModal(file, name);
  e.target.value = '';
});

$('#tableContainer').addEventListener('click', async e => {
  const clearFilters = e.target.closest('[data-clear-article-filters]');
  if (clearFilters) {
    searchQuery = '';
    statusFilter = '';
    catFilter = '';
    $('#searchInput').value = '';
    $('#statusFilter').value = '';
    $('#catFilter').value = '';
    renderTable();
    return;
  }
  const v = e.target.closest('[data-view]');
  if (v) {
    const a = (window.__allArticles || []).find(x => x.id === v.dataset.view);
    if (a) { articles = [a]; openArticle(a.id); }
    return;
  }
  const ed = e.target.closest('[data-edit]');
  if (ed) { setPanel('new', true); await loadIntoForm(ed.dataset.edit); window.scrollTo(0,0); return; }
  const dl = e.target.closest('[data-del]');
  if (dl) {
    const a = (window.__allArticles || []).find(x => x.id === dl.dataset.del);
    openConfirm('Move to trash?', `"${a ? a.title : 'This'}" will be moved to trash. You can restore it within 30 days.`, async () => {
      try {
        await Data.remove(dl.dataset.del);
        await renderAdmin();
        toast('Moved to trash');
      } catch (err) { toast('Failed: ' + safeErrorText(err), true); }
    });
  }
});

$('#recentList').addEventListener('click', async e => {
  const ed = e.target.closest('[data-edit]');
  if (ed) { setPanel('new', true); await loadIntoForm(ed.dataset.edit); window.scrollTo(0,0); }
});

$('#searchInput').addEventListener('input', e => { searchQuery = e.target.value; renderTable(); });
$('#statusFilter').addEventListener('change', e => { statusFilter = e.target.value; renderTable(); });
$('#catFilter').addEventListener('change', e => { catFilter = e.target.value; renderTable(); });

document.addEventListener('input', e => {
  if (!e.target || !e.target.closest || !e.target.closest('#articleForm')) return;
  twSaveDraft();
  updateEditorProgress();
  updatePublishingSummary();
});

document.addEventListener('change', e => {
  if (!e.target || !e.target.closest || !e.target.closest('#articleForm')) return;
  twSaveDraft();
  updateEditorProgress();
  updatePublishingSummary();
});

document.addEventListener('change', e => {
  const row = e.target.closest('.row-check');
  if (!row) {
    const all = e.target.closest('#selectAllRows');
    if (!all) return;
    const checked = all.checked;
    const visible = $$('.row-check');
    visible.forEach(input => {
      const id = input.dataset.rowId;
      if (!id) return;
      if (checked) selectedIds.add(id); else selectedIds.delete(id);
      input.checked = checked;
    });
    updateBulkBar();
    return;
  }
  const id = row.dataset.rowId;
  if (!id) return;
  if (row.checked) selectedIds.add(id); else selectedIds.delete(id);
  updateBulkBar();
});

document.addEventListener('click', e => {
  const bulk = e.target.closest('[data-bulk]');
  if (!bulk) return;
  const action = bulk.dataset.bulk;
  if (action === 'publish') bulkUpdate('published');
  else if (action === 'draft') bulkUpdate('draft');
  else if (action === 'delete') bulkDelete();
});

window.addEventListener('beforeunload', () => twSaveDraft());

$$('.section-tab').forEach(tab => {
  tab.addEventListener('click', () => {
    $$('.section-tab').forEach(t => { t.classList.remove('active'); t.setAttribute('aria-pressed','false'); });
    tab.classList.add('active');
    tab.setAttribute('aria-pressed','true');
    activeFilter = tab.dataset.filter;
    renderHome();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
});
$$('.archive-tab').forEach(tab => {
  tab.addEventListener('click', () => {
    $$('.archive-tab').forEach(t => { t.classList.remove('active'); t.setAttribute('aria-pressed','false'); });
    tab.classList.add('active');
    tab.setAttribute('aria-pressed','true');
    // If this tab has a video category, switch the videos list instead of releases
    if (tab.dataset.videoCat) {
      videoCatFilter = tab.dataset.videoCat;
      renderVideosPage();
      return;
    }
    archiveFilter = tab.dataset.filter;
    renderReleasesPage();
  });
});
$$('.subcat-tab').forEach(tab => {
  tab.addEventListener('click', () => {
    $$('.subcat-tab').forEach(t => t.classList.remove('active'));
    tab.classList.add('active');
    newsSubcat = tab.dataset.subcat || 'all';
    renderHome();
  });
});
$$('.sort-tab').forEach(tab => {
  tab.addEventListener('click', () => {
    $$('.sort-tab').forEach(t => { t.classList.remove('active'); t.setAttribute('aria-pressed','false'); });
    tab.classList.add('active');
    tab.setAttribute('aria-pressed','true');
    homeSort = tab.dataset.sort;
    renderHome();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
});

const searchBar = document.getElementById('searchBar');
if (searchBar) {
  searchBar.addEventListener('input', e => {
    searchTerm = e.target.value.trim().toLowerCase();
    renderHome();
  });
  searchBar.addEventListener('keydown', e => {
    if (e.key === 'Escape') { searchBar.value = ''; searchTerm = ''; renderHome(); }
  });
  document.addEventListener('keydown', e => {
    if (e.key === '/' && document.activeElement.tagName !== 'INPUT' && document.activeElement.tagName !== 'TEXTAREA') {
      e.preventDefault(); searchBar.focus();
    }
  });
}

async function route() {
  setNavMenu(false);
  twReadingCurrentId = null;
  twRemoveContinueBar();
  const directStoryId = storyRouteId();
  if (directStoryId && location.hash) {
    history.replaceState(null, '', `/${location.hash}`);
  } else if (directStoryId) {
    if (modalOpen) closeArticle(false);
    const storyView = $('#view-story');
    if (!storyView || storyView.dataset.serverStory !== 'true') {
      const published = await Data.listPublished();
      articles = published;
      const story = published.find(a => String(a.id) === directStoryId);
      if (!story) {
        setView('home');
        await renderHome();
        return;
      }
      renderStoryPage(story);
    } else {
      /* The Worker already rendered this page (data-server-story="true").
         Its share buttons are static HTML with no click handlers attached,
         because the Worker cannot run client-side JavaScript. That path is
         hit whenever a reader opens a /stories/... URL directly - from a
         shared Facebook/Messenger link, a Google result, or a new tab.
         Result: buttons that look right but do nothing when tapped.

         Fetch the article, then re-render #storyShare through twRenderShareTo()
         - the exact same function the SPA uses when it renders a story page.
         This wires up the handlers and also normalises the button order
         (native share / Messenger / Facebook / X / Copy link) so both paths
         look and behave identically. */
      const published = await Data.listPublished();
      articles = published;
      const story = published.find(a => String(a.id) === directStoryId);
      const storyShare = document.querySelector('#storyShare');
      if (story && storyShare) twRenderShareTo(storyShare, story);
      /* Add the story navigation client-side. The Worker never emits it,
         so the prerendered HTML stays lean and crawlers are unaffected. */
      if (story) {
        const navHost = twEnsureStoryNavHost();
        if (navHost) twRenderStoryNav(story, navHost);
      }
    }
    setView('story');
    updateArticleMeta({
      id: directStoryId,
      title: document.querySelector('#view-story h1')?.textContent || 'The Work',
      excerpt: document.querySelector('#view-story .story-deck')?.textContent || '',
      thumbnail: document.querySelector('#view-story .story-hero img')?.src || ''
    });
    twReadingCurrentId = directStoryId;
    twWireReadingListeners();
    setTimeout(() => twShowContinueBar(directStoryId), 250);
    updateAuthUI();
    return;
  } else if (modalOpen) {
    closeArticle(false);
  }

  const hash = location.hash || '#/';
  const path = hash.replace('#', '') || '/';

  if (path.startsWith('/admin')) {
    await sessionReady;
    if (!session) {
      history.replaceState(null, '', '#/');
      setView('home');
      await renderHome();
      updateAuthUI();
      $('#loginOverlay').classList.add('open');
      return;
    }
    setView('admin');
    const parts = path.split('/');
    const sub = parts[2] || 'dashboard';
    setPanel(['dashboard','articles','releases','videos','memoriam','board','roster','new','settings','trash','permissions','users'].includes(sub) ? sub : 'dashboard');
    await renderAdmin();
    if (sub === 'board') { ensureBoardMembers(); ensureBoardPhotos(); }
    updateAuthUI();
    /* Show the identity chip and (once per device) prompt for a name. The
       actual gate is at save time — this is just early so the user is not
       surprised mid-draft. */
    twRenderIdentityChip();
    twMaybePromptEditorIdentity();
    return;
  }

  const routeName = path === '/' || path === '/home' ? 'home' : path.slice(1);
  setView(['home','releases','board','about','videos','memoriam','saved','404'].includes(routeName) ? routeName : '404');
  if (routeName === 'saved') { await renderSavedPage(); updateAuthUI(); return; }
  if (routeName === '404') { updateAuthUI(); return; }
  if (routeName === 'home') {
    const serverHome = readServerHomeData();
    await renderHome(serverHome ? { initial: serverHome } : null);
    ensureReleasesPreview();
  }
  else if (routeName === 'releases') await renderReleasesPage();
  else if (routeName === 'about') ensureAboutReleases();
  else if (routeName === 'videos') await renderVideosPage();
  else if (routeName === 'memoriam') await renderMemoriamPage();
  else if (routeName === 'board') {
    renderBoard();
    ensureBoardMembers();
    ensureBoardPhotos();
  }
  updateAuthUI();
}

async function init() {
  applyTheme(document.documentElement.getAttribute('data-theme') || 'light');
  twUpdateSavedUI();
  twInitOfflineBanner();
  twRegisterServiceWorker();
  twInitInstall();
  applyBrandColors();
  $('#year').textContent = new Date().getFullYear();
  (function startLiveClock(){
    const el = $('#pubbarDate');
    if (!el) return;
    const tick = () => { el.textContent = fmtDateTimeLive(new Date()); };
    tick();
    const now = new Date();
    setTimeout(() => {
      tick();
      setInterval(tick, 60000);
    }, (60 - now.getSeconds()) * 1000);
  })();
  $('#fDate').value = todayISO();
  $('#fRead').value = '';
  $('#releaseDate').value = todayISO();
  setReleaseProvider('heyzine', { keepValue: true });
  initAllCreditPickers();

  twInitFade();
  if (document.body) {
    new MutationObserver(twScheduleFade).observe(document.body, { childList: true, subtree: true });
  }
  twScheduleFade();

  sessionReady = getSession().then(async s => {
    session = s;
    updateAuthUI();
    if (s) {
      await loadRole();
      twStartSessionWatcher();
      twRenderIdentityChip();
    }
    return s;
  }).catch(err => {
    session = null;
    updateAuthUI();
    console.warn('[The Work] Could not restore session', err);
    return null;
  });

  if (sb) {
    sb.auth.onAuthStateChange(async (_evt, s) => {
      session = s;
      updateAuthUI();
      if (s) {
        await loadRole();
        /* Refresh events arrive here with a fresh token — the watcher
           should see the new expiry next tick, and any warning banner
           that was already up can come down. */
        twStartSessionWatcher();
        twRenderIdentityChip();
      } else {
        currentRole = null;
        applyRoleUI();
        twHideSessionWarning();
        twClearAllDrafts();
        twClearPrivateArticleState();
        twClearEditorIdentity();
        twRenderIdentityChip();
      }
    });
  }

  let routeFrame = null;
  const scheduleRoute = () => {
    if (routeFrame) cancelAnimationFrame(routeFrame);
    routeFrame = requestAnimationFrame(async () => {
      await route();
    });
  };
  window.addEventListener('hashchange', scheduleRoute);
  window.addEventListener('popstate', scheduleRoute);
  if ((location.hash || '#/').startsWith('#/admin')) await sessionReady;
  await route();
}

init();
})();
