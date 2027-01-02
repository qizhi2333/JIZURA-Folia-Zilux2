'use strict';
/*
 * desktop/release-notes-parser.cjs — 版本说明解析与拉取（纯 Node，不依赖 electron）
 *
 * 背景：匿名调用 api.github.com/repos/.../releases 受 60 次/小时/IP 限流，超限返回 403。
 * 这里改为解析公开网页与 Atom feed（github.com/<owner>/<repo>/releases.atom 与 /releases），
 * 不访问 api.github.com；配合 10 分钟内存 + userData 磁盘缓存，以及 tag 页正文补齐。
 */

const DEFAULT_REPO_WEB_URL = 'https://github.com/qizhi2333/JIZURA-Folia-Zilux2';
const DEFAULT_RELEASES_API_URL = 'https://api.github.com/repos/qizhi2333/JIZURA-Folia-Zilux2/releases?per_page=30';
const DEFAULT_CACHE_TTL_MS = 10 * 60 * 1000; // 10 分钟
const DEFAULT_TOTAL_TIMEOUT_MS = 12000; // 单次总超时 12s
const MAX_TAG_PAGE_FETCH = 5; // 最多补齐前 5 个空正文 tag 页

const HTML_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  hellip: '…',
  mdash: '—',
  ndash: '–',
  middot: '·',
  bull: '•',
};

function decodeHtmlEntities(text) {
  return String(text == null ? '' : text).replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]*);/g, function (full, entity) {
    if (entity[0] === '#') {
      let code;
      if (entity[1] === 'x' || entity[1] === 'X') code = parseInt(entity.slice(2), 16);
      else code = parseInt(entity.slice(1), 10);
      if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return full;
      try { return String.fromCodePoint(code); } catch (e) { return full; }
    }
    const lower = entity.toLowerCase();
    return Object.prototype.hasOwnProperty.call(HTML_ENTITIES, lower) ? HTML_ENTITIES[lower] : full;
  });
}

function stripCdata(raw) {
  const s = String(raw == null ? '' : raw);
  const m = s.match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/);
  return m ? m[1] : s;
}

/* 把 GitHub 返回的 HTML（Atom 中通常是实体转义后的 HTML，或 CDATA 包裹）清洗成纯文本 */
function htmlToPlainText(input) {
  let s = stripCdata(input);
  if (!s) return '';
  // 第一次实体解码：把 &lt;p&gt; 还原成真实标签；若已是裸 HTML（如网页解析）这步也基本不改变文本
  s = decodeHtmlEntities(s);
  s = s
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<style\b[\s\S]*?<\/style\s*>/gi, '');
  // 块级/换行标签转为换行
  s = s
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|section|article|ul|ol|h[1-6]|blockquote|pre|tr)\s*>/gi, '\n')
    .replace(/<\/li\s*>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '- ');
  // 去掉所有剩余 HTML 标签
  s = s.replace(/<\/?[a-zA-Z][^>]*>/g, '');
  // 再解码一次剩余实体
  s = decodeHtmlEntities(s);
  // 规范化空白与换行
  s = s
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\u00a0]+\n/g, '\n')
    .replace(/\n[ \t\u00a0]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return s;
}

function stripInlineText(raw) {
  return htmlToPlainText(raw).replace(/\n+/g, ' ').replace(/\s{2,}/g, ' ').trim();
}

function hasPrereleaseOrDraftMarker(text) {
  const s = String(text || '');
  if (/prerelease|pre-release/i.test(s)) return true;
  if (/>\s*draft\s*</i.test(s)) return true;
  if (/\bdraft\b/i.test(s) && /label|badge|title|<h[1-4]/i.test(s)) return true;
  return false;
}

function extractTagFromUrl(url, fallbackText) {
  const m = String(url || '').match(/\/releases\/tag\/([^/?#\s"'<>]+)/i);
  if (m && m[1]) {
    try { return decodeURIComponent(m[1]); } catch (e) { return m[1]; }
  }
  const idM = String(url || '').match(/^tag:github\.com,\d+:Repository\/\d+\/([^/?#\s]+)$/i);
  if (idM && idM[1]) {
    try { return decodeURIComponent(idM[1]); } catch (e) { return idM[1]; }
  }
  const t = String(fallbackText || '').trim();
  if (/^v?\d+\.\d+/i.test(t)) return t;
  return '';
}

function toOutputTag(rawTag) {
  return String(rawTag || '').replace(/^v/i, '');
}

/* 把各种时间字符串（ISO / RFC2822 / GitHub datetime 属性）规范化为 ISO 字符串；无效时返回 '' */
function toIsoDate(value) {
  const s = String(value == null ? '' : value).trim();
  if (!s) return '';
  const t = Date.parse(s);
  return Number.isFinite(t) ? new Date(t).toISOString() : '';
}

function extractXmlTag(block, tagName) {
  const re = new RegExp('<' + tagName + '(?:\\s[^>]*)?>([\\s\\S]*?)<\\/' + tagName + '>', 'i');
  const m = block.match(re);
  return m ? m[1] : '';
}

function extractXmlLinkHref(block) {
  const links = [];
  const re = /<link\b([^>]*?)\/?>(?:\s*<\/link>)?/gi;
  let m;
  while ((m = re.exec(block)) !== null) {
    const attrs = m[1] || '';
    const hm = attrs.match(/\bhref\s*=\s*["']([^"']+)["']/i);
    if (hm) {
      const rm = attrs.match(/\brel\s*=\s*["']([^"']+)["']/i);
      links.push({ href: decodeHtmlEntities(hm[1]), rel: rm ? rm[1].toLowerCase() : '' });
    }
  }
  for (const l of links) if (l.rel === 'alternate' && /\/releases\/tag\//i.test(l.href)) return l.href;
  for (const l of links) if (/\/releases\/tag\//i.test(l.href)) return l.href;
  return links.length ? links[0].href : '';
}

function parseReleasesAtom(xmlText, opts) {
  const xml = String(xmlText == null ? '' : xmlText);
  if (!xml) return [];
  const repoWebUrl = String(opts && opts.repoWebUrl || DEFAULT_REPO_WEB_URL).replace(/\/+$/, '');
  const out = [];
  const entryRe = /<entry\b[^>]*>([\s\S]*?)<\/entry\s*>/gi;
  let m;
  while ((m = entryRe.exec(xml)) !== null) {
    const block = m[1];
    const name = stripInlineText(stripCdata(extractXmlTag(block, 'title')));
    const linkUrl = extractXmlLinkHref(block);
    const idRaw = stripInlineText(extractXmlTag(block, 'id'));

    if (hasPrereleaseOrDraftMarker(name) || /\b(prerelease|draft)\b/i.test(idRaw)) continue;
    if (/term\s*=\s*["'](prerelease|draft)["']/i.test(block)) continue;

    const rawTag = extractTagFromUrl(linkUrl || idRaw, name);
    if (!rawTag) continue;
    const tag = toOutputTag(rawTag);
    if (!tag) continue;

    const contentRaw = extractXmlTag(block, 'content') || extractXmlTag(block, 'summary');
    const body = htmlToPlainText(contentRaw);
    // 若正文显式标注 prerelease 也跳过
    if (/^.*\bprerelease\b.*$/im.test(body)) continue;
    if (!body && !name) continue;

    const publishedAt = toIsoDate(
      stripInlineText(extractXmlTag(block, 'published')) ||
      stripInlineText(extractXmlTag(block, 'updated'))
    );

    out.push({
      tag,
      name: name || rawTag,
      body,
      url: linkUrl || (repoWebUrl + '/releases/tag/' + encodeURIComponent(rawTag)),
      publishedAt,
    });
  }
  return out;
}

/* 从 startIdx（<div ... 的起始位置）提取配对闭合的 <div> 内部 HTML */
function extractBalancedDivInner(html, startIdx) {
  if (startIdx < 0 || html.slice(startIdx, startIdx + 4).toLowerCase() !== '<div') return '';
  const tagRe = /<\/?div\b[^>]*>/gi;
  tagRe.lastIndex = startIdx;
  let depth = 0;
  let contentStart = -1;
  let m;
  while ((m = tagRe.exec(html)) !== null) {
    const isClose = m[0][1] === '/';
    const selfClose = /\/>$/.test(m[0]);
    if (isClose) {
      depth -= 1;
      if (depth === 0) return html.slice(contentStart, m.index);
    } else {
      depth += 1;
      if (depth === 1) contentStart = tagRe.lastIndex;
      if (selfClose) depth -= 1;
    }
  }
  return contentStart >= 0 ? html.slice(contentStart) : '';
}

function findMarkdownBodyInSlice(slice) {
  if (!slice) return '';
  const re = /<div\b[^>]*\bclass\s*=\s*["'][^"']*\bmarkdown-body\b[^"']*["'][^>]*>/gi;
  let m;
  while ((m = re.exec(slice)) !== null) {
    const body = htmlToPlainText(extractBalancedDivInner(slice, m.index));
    if (body) return body;
  }
  return '';
}

function buildReleaseUrl(repoWebUrl, rawTag, fallbackUrl) {
  if (fallbackUrl) {
    if (/^https?:\/\//i.test(fallbackUrl)) return fallbackUrl;
    try { return new URL(fallbackUrl, repoWebUrl || DEFAULT_REPO_WEB_URL).toString(); } catch (e) {}
  }
  return String(repoWebUrl || DEFAULT_REPO_WEB_URL).replace(/\/+$/, '') + '/releases/tag/' + encodeURIComponent(rawTag);
}

function finalizeList(list, repoWebUrl) {
  const out = [];
  const seen = new Set();
  for (const item of list || []) {
    if (!item) continue;
    const rawTag = item.rawTag || (item.tag && /^v/i.test(item.tag) ? item.tag : (item.tag ? 'v' + item.tag : ''));
    const tag = toOutputTag(item.tag || rawTag);
    if (!tag || seen.has(tag)) continue;
    const name = String(item.name || rawTag || ('v' + tag)).trim();
    if (hasPrereleaseOrDraftMarker(name)) continue;
    seen.add(tag);
    out.push({
      tag,
      name: name || rawTag,
      body: typeof item.body === 'string' ? item.body : String(item.body || ''),
      url: buildReleaseUrl(repoWebUrl, rawTag || ('v' + tag), item.url || ''),
      publishedAt: toIsoDate(item.publishedAt),
    });
  }
  return out;
}

function parseReleasesHtml(htmlText, opts) {
  const html = String(htmlText == null ? '' : htmlText);
  if (!html) return [];
  const repoWebUrl = String(opts && opts.repoWebUrl || DEFAULT_REPO_WEB_URL).replace(/\/+$/, '');
  const items = [];
  const headings = [];

  // GitHub releases 列表页每个 release 卡片标题（<h1>..<h4>）内含 /releases/tag/<tag> 链接。
  // 使用否定先行断言防止从正文 <h3> 跨闭合标签吞到下一个卡片的 <h2>。
  const hRe = /<h[1-4]\b[^>]*>((?:(?!<\/?h[1-4]\b)[\s\S])*?\/releases\/tag\/(?:(?!<\/?h[1-4]\b)[\s\S])*?)<\/h[1-4]\s*>/gi;
  let hm;
  while ((hm = hRe.exec(html)) !== null) {
    const tagLinkRe = /<a\b[^>]*href\s*=\s*["'][^"']*\/releases\/tag\/[^"']*["']/i;
    if (!tagLinkRe.test(hm[0])) continue;
    headings.push({ index: hm.index, html: hm[0] });
  }

  function parseCardSlice(slice, headingHtml, fallbackUrl) {
    // 只看正文之前的标签区域判断 draft / prerelease，避免正文文本误伤
    const mdIdx = slice.search(/\bmarkdown-body\b/);
    const headerRegion = mdIdx >= 0 ? slice.slice(0, mdIdx) : slice.slice(0, 4000);
    if (hasPrereleaseOrDraftMarker(headerRegion)) return null;

    let href = fallbackUrl || '';
    let name = '';
    const linkMatch = headingHtml.match(/href\s*=\s*["']([^"']*\/releases\/tag\/([^"'?#\s]+)[^"']*)["']/i);
    if (linkMatch) href = linkMatch[1];
    const rawTag = extractTagFromUrl(href, '');
    if (!rawTag) return null;

    if (headingHtml) {
      const aRe = /<a\b[^>]*href\s*=\s*["'][^"']*\/releases\/tag\/[^"']*["'][^>]*>([\s\S]*?)<\/a\s*>/gi;
      let am;
      while ((am = aRe.exec(headingHtml)) !== null) {
        const t = stripInlineText(am[1]);
        if (t) name = t;
      }
      if (!name) name = stripInlineText(headingHtml);
    }
    if (!name) {
      const hSearch = slice.slice(0, 6000);
      const hMatch = hSearch.match(/<h[1-4]\b[^>]*>([\s\S]*?)<\/h[1-4]\s*>/i);
      if (hMatch) name = stripInlineText(hMatch[1]);
    }

    const body = findMarkdownBodyInSlice(slice);
    let publishedAt = '';
    const timeRe = /<time\b([^>]*)\/?>/gi;
    let tm;
    while ((tm = timeRe.exec(slice)) !== null) {
      const dm = tm[1].match(/\bdatetime\s*=\s*["']([^"']+)["']/i);
      if (dm && dm[1]) {
        const iso = toIsoDate(decodeHtmlEntities(dm[1]));
        if (iso) { publishedAt = iso; break; }
      }
    }
    return { tag: toOutputTag(rawTag), name: name || rawTag, body, url: buildReleaseUrl(repoWebUrl, rawTag, href), publishedAt };
  }

  if (headings.length) {
    for (let i = 0; i < headings.length; i++) {
      const start = headings[i].index;
      const end = i + 1 < headings.length ? headings[i + 1].index : html.length;
      const item = parseCardSlice(html.slice(start, end), headings[i].html, '');
      if (item) items.push(item);
    }
  } else {
    // 回退：按出现顺序找 /releases/tag/ 链接，去重后切分卡片区间
    const linkRe = /href\s*=\s*["']([^"']*\/releases\/tag\/[^"']+)["']/gi;
    const positions = [];
    const seenRaw = new Set();
    let lm;
    while ((lm = linkRe.exec(html)) !== null) {
      const rawTag = extractTagFromUrl(lm[1], '');
      if (!rawTag || seenRaw.has(rawTag)) continue;
      seenRaw.add(rawTag);
      positions.push({ index: lm.index, href: lm[1] });
    }
    for (let i = 0; i < positions.length; i++) {
      const start = Math.max(0, positions[i].index - 1500);
      const end = i + 1 < positions.length ? positions[i + 1].index : html.length;
      const item = parseCardSlice(html.slice(start, end), '', positions[i].href);
      if (item) items.push(item);
    }
  }
  return finalizeList(items, repoWebUrl);
}

function parseTagPageHtml(htmlText, tag, opts) {
  const html = String(htmlText == null ? '' : htmlText);
  const wantedTag = String(tag || '').trim();
  if (!html || !wantedTag) return null;
  const repoWebUrl = String(opts && opts.repoWebUrl || DEFAULT_REPO_WEB_URL).replace(/\/+$/, '');

  let name = '';
  let body = '';
  const hRe = /<h[1-4]\b[^>]*>([\s\S]*?)<\/h[1-4]\s*>/gi;
  let hm;
  while ((hm = hRe.exec(html)) !== null) {
    const inner = hm[1];
    if (inner.indexOf('/releases/tag/') !== -1 || stripInlineText(inner).indexOf(wantedTag) !== -1) {
      const aRe = /<a\b[^>]*>([\s\S]*?)<\/a\s*>/gi;
      let am;
      while ((am = aRe.exec(inner)) !== null) {
        const t = stripInlineText(am[1]);
        if (t) { name = t; break; }
      }
      if (!name) name = stripInlineText(inner);
      if (name) break;
    }
  }

  const mdRe = /<div\b[^>]*\bclass\s*=\s*["'][^"']*\bmarkdown-body\b[^"']*["'][^>]*>/gi;
  let mm;
  while ((mm = mdRe.exec(html)) !== null) {
    const b = htmlToPlainText(extractBalancedDivInner(html, mm.index));
    if (b) { body = b; break; }
  }

  if (!body) {
    const bodySel = html.match(/<div\b[^>]*data-test-selector\s*=\s*["']body-content["'][^>]*>/i);
    if (bodySel && bodySel.index !== undefined) {
      body = htmlToPlainText(extractBalancedDivInner(html, bodySel.index));
    }
  }

  return {
    tag: toOutputTag(wantedTag),
    name: name || wantedTag,
    body,
    url: repoWebUrl + '/releases/tag/' + encodeURIComponent(wantedTag),
    publishedAt: (function () {
      const m = html.match(/<time\b[^>]*\bdatetime\s*=\s*["']([^"']+)["'][^>]*>/i);
      return m ? toIsoDate(decodeHtmlEntities(m[1])) : '';
    })(),
  };
}

function rawTagForItem(item) {
  const fromUrl = item && item.url ? extractTagFromUrl(item.url, '') : '';
  if (fromUrl) return fromUrl;
  const t = String(item && item.tag || '');
  if (!t) return '';
  return /^v/i.test(t) ? t : 'v' + t;
}

/* 兼容多种 fetchText 返回形态：{ status, text }、Response 风格 { status, text() }、纯字符串 */
async function callFetchText(fetchText, url, opts) {
  const r = await fetchText(url, opts || {});
  if (typeof r === 'string') return { status: 200, text: r };
  if (r == null || typeof r !== 'object') return { status: 0, text: '' };
  if (typeof r.text === 'function') {
    const status = Number(r.status) || (r.ok ? 200 : 0);
    const ok = r.ok !== undefined ? r.ok : (status >= 200 && status < 300);
    const text = ok ? await r.text() : '';
    return { status: status || (ok ? 200 : 0), text: String(text || '') };
  }
  if (typeof r.text === 'string') {
    const status = Number(r.status != null ? r.status : (r.ok === false ? 0 : 200)) || 0;
    return { status, text: status >= 200 && status < 300 ? r.text : '' };
  }
  return { status: Number(r.status) || 0, text: '' };
}

function makeBudgetSignal(timeoutMs) {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    try { return AbortSignal.timeout(Math.max(50, timeoutMs)); } catch (e) {}
  }
  return undefined;
}

async function fillMissingBodies(list, ctx) {
  const items = list || [];
  const targets = items.filter(function (it) { return !it.body || !String(it.body).trim(); });
  let fetched = 0;
  for (const item of targets) {
    if (fetched >= MAX_TAG_PAGE_FETCH) break;
    const remaining = ctx.deadline - Date.now();
    if (remaining <= 250) break;
    const rawTag = rawTagForItem(item);
    if (!rawTag) continue;
    fetched += 1;
    const tagUrl = ctx.repoWebUrl + '/releases/tag/' + encodeURIComponent(rawTag);
    try {
      const budget = Math.min(remaining, 4500);
      const res = await callFetchText(ctx.fetchText, tagUrl, {
        headers: { 'User-Agent': 'JIZURA-Desktop', 'Accept': 'text/html,*/*' },
        timeoutMs: budget,
        signal: makeBudgetSignal(budget),
      });
      if (res.status >= 200 && res.status < 300 && res.text) {
        const parsed = parseTagPageHtml(res.text, rawTag, { repoWebUrl: ctx.repoWebUrl });
        const body = parsed && parsed.body;
        if (body) {
          item.body = body;
          if (parsed.name && (!item.name || item.name === rawTag)) item.name = parsed.name;
        }
        if (!item.publishedAt && parsed && parsed.publishedAt) item.publishedAt = parsed.publishedAt;
      }
    } catch (e) { /* 单个 tag 页失败不影响其他条目 */ }
  }
}

function stripInternalFields(list) {
  return (list || []).map(function (r) {
    return {
      tag: String(r.tag || ''),
      name: String(r.name || ''),
      body: String(r.body || ''),
      url: String(r.url || ''),
      publishedAt: toIsoDate(r.publishedAt),
    };
  });
}

/* 可选的 API 兜底解析：只在显式传入 apiUrl 且非 API 端点全部失败时调用（带 Accept 头） */
async function fetchViaApiFallback(apiUrl, ctx) {
  const res = await callFetchText(ctx.fetchText, apiUrl, {
    headers: { 'User-Agent': 'JIZURA-Desktop', 'Accept': 'application/vnd.github+json' },
    timeoutMs: Math.max(500, ctx.deadline - Date.now()),
    signal: makeBudgetSignal(Math.max(500, ctx.deadline - Date.now())),
  });
  if (res.status < 200 || res.status >= 300 || !res.text) return [];
  let arr;
  try { arr = JSON.parse(res.text); } catch (e) { return []; }
  if (!Array.isArray(arr)) return [];
  const items = [];
  for (const r of arr) {
    if (!r || typeof r !== 'object' || !r.tag_name || r.draft || r.prerelease) continue;
    const rawTag = String(r.tag_name);
    const name = String(r.name || rawTag);
    if (hasPrereleaseOrDraftMarker(name)) continue;
    items.push({
      tag: toOutputTag(rawTag),
      name,
      body: typeof r.body === 'string' ? r.body : String(r.body || ''),
      url: buildReleaseUrl(ctx.repoWebUrl, rawTag, String(r.html_url || '')),
      publishedAt: toIsoDate(r.published_at || r.created_at),
    });
  }
  return finalizeList(items, ctx.repoWebUrl).map(function (x) {
    const src = items.find(function (it) { return it.tag === x.tag; });
    return Object.assign({}, x, { publishedAt: src ? src.publishedAt : '' });
  });
}

/**
 * 拉取版本说明列表（纯异步逻辑，可注入 fetchText / cache / now / repoWebUrl 做离线单测）。
 *
 * @param {object} options
 *   - fetchText: async (url, { headers, timeoutMs, signal }) => { status, text } | string | ResponseLike
 *   - cache: { at: number, releases: Array } 内存缓存对象（会被原地更新）
 *   - now: () => number 缓存 TTL 时钟（默认 Date.now）
 *   - repoWebUrl: 仓库网页根地址（默认 GitHub 仓库地址，不访问 api.github.com）
 *   - cacheTtlMs: 缓存有效期（默认 10 分钟）
 *   - loadDiskCache: 可选 async () => ({ at, releases } | null)
 *   - saveDiskCache: 可选 async (releases, at) => void
 *   - totalTimeoutMs: 单次拉取总超时（默认 12s）
 *   - apiUrl / allowApiFallback: 可选，默认不请求 api.github.com；仅显式开启时在非 API 端点失败后兜底
 */
async function fetchReleaseNotes(options) {
  const opts = options || {};
  const fetchText = opts.fetchText;
  const cache = opts.cache && typeof opts.cache === 'object' ? opts.cache : { at: 0, releases: [] };
  const now = typeof opts.now === 'function' ? opts.now : Date.now;
  const repoWebUrl = String(opts.repoWebUrl || DEFAULT_REPO_WEB_URL).replace(/\/+$/, '');
  const ttlMs = Number.isFinite(Number(opts.cacheTtlMs)) ? Number(opts.cacheTtlMs) : DEFAULT_CACHE_TTL_MS;
  const totalTimeoutMs = Number.isFinite(Number(opts.totalTimeoutMs)) && Number(opts.totalTimeoutMs) > 0
    ? Number(opts.totalTimeoutMs) : DEFAULT_TOTAL_TIMEOUT_MS;
  const nowMs = Number(now()) || Date.now();
  const deadline = Date.now() + totalTimeoutMs;

  async function storeCache(list) {
    const clean = stripInternalFields(list);
    cache.at = Number(now()) || Date.now();
    cache.releases = clean;
    if (typeof opts.saveDiskCache === 'function') {
      try { await opts.saveDiskCache(clean, cache.at); } catch (e) {}
    }
  }

  async function fallbackCached() {
    if (Array.isArray(cache.releases) && cache.releases.length) {
      return { ok: true, releases: stripInternalFields(cache.releases) };
    }
    if (typeof opts.loadDiskCache === 'function') {
      try {
        const disk = await opts.loadDiskCache();
        const list = Array.isArray(disk) ? disk : (disk && Array.isArray(disk.releases) ? disk.releases : []);
        if (list.length) {
          cache.at = Number(disk && disk.at) || nowMs;
          cache.releases = stripInternalFields(list);
          return { ok: true, releases: cache.releases };
        }
      } catch (e) {}
    }
    return { ok: false, releases: [] };
  }

  if (typeof fetchText !== 'function') return fallbackCached();

  // 10 分钟内存缓存新鲜时直接返回（不发起网络请求）
  if (Array.isArray(cache.releases) && cache.releases.length && (nowMs - Number(cache.at || 0)) < ttlMs) {
    return { ok: true, releases: cache.releases };
  }

  const ctx = { fetchText, repoWebUrl, deadline };
  const apiUrl = String(opts.apiUrl || '').trim();
  const allowApiFallback = opts.allowApiFallback === true && Boolean(apiUrl);

  // 1) 首选 GitHub releases.atom（不走 api.github.com，规避匿名 API 403 限流）
  try {
    const rem = Math.max(500, deadline - Date.now());
    const res = await callFetchText(fetchText, repoWebUrl + '/releases.atom', {
      headers: { 'User-Agent': 'JIZURA-Desktop', 'Accept': 'application/atom+xml,*/*' },
      timeoutMs: rem,
      signal: makeBudgetSignal(rem),
    });
    if (res.status >= 200 && res.status < 300 && res.text) {
      const parsed = finalizeList(parseReleasesAtom(res.text, { repoWebUrl }), repoWebUrl);
      if (parsed.length) {
        await fillMissingBodies(parsed, ctx);
        await storeCache(parsed);
        return { ok: true, releases: stripInternalFields(parsed) };
      }
    }
  } catch (e) { /* 继续回退 HTML */ }

  // 2) 回退 /releases 页面 HTML（仍为非 API 公开页面，不受匿名 API 限额影响）
  if (deadline - Date.now() > 200) {
    try {
      const rem = Math.max(500, deadline - Date.now());
      const res = await callFetchText(fetchText, repoWebUrl + '/releases', {
        headers: { 'User-Agent': 'JIZURA-Desktop', 'Accept': 'text/html,*/*' },
        timeoutMs: rem,
        signal: makeBudgetSignal(rem),
      });
      if (res.status >= 200 && res.status < 300 && res.text) {
        const parsed = finalizeList(parseReleasesHtml(res.text, { repoWebUrl }), repoWebUrl);
        if (parsed.length) {
          await fillMissingBodies(parsed, ctx);
          await storeCache(parsed);
          return { ok: true, releases: stripInternalFields(parsed) };
        }
      }
    } catch (e) { /* 继续走缓存兜底 */ }
  }

  // 3) 仅在调用方显式允许时回退 api.github.com（带 Accept: application/vnd.github+json）
  if (allowApiFallback && deadline - Date.now() > 200) {
    try {
      const viaApi = await fetchViaApiFallback(apiUrl, ctx);
      if (viaApi.length) {
        await storeCache(viaApi);
        return { ok: true, releases: stripInternalFields(viaApi) };
      }
    } catch (e) { /* 回退缓存 */ }
  }

  return fallbackCached();
}

module.exports = {
  DEFAULT_REPO_WEB_URL,
  DEFAULT_RELEASES_API_URL,
  DEFAULT_CACHE_TTL_MS,
  DEFAULT_TOTAL_TIMEOUT_MS,
  decodeHtmlEntities,
  htmlToPlainText,
  toIsoDate,
  parseReleasesAtom,
  parseReleasesHtml,
  parseTagPageHtml,
  fetchReleaseNotes,
};
