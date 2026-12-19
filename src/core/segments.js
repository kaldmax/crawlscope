'use strict';
/**
 * URL segments: named groups of URLs (Blog, Products, /en/stories…) used to filter every tab and
 * to compare sections in reports. Rules are one per line, "Name: pattern", where pattern is a
 * regular expression (case-insensitive) tested against the decoded URL path and query, or the
 * full URL. The first matching rule wins;
 * URLs that match none go to "Other". With no rules, pages are grouped by their first folder
 * (two folders when the first is a language code such as /en/ or /ar-sa/).
 * Shared by the main process (require) and the renderer (classic script, global Segments).
 */
(function (root) {
  const LANG_DIR = /^[a-z]{2}([-_][a-z]{2,4})?$/i;

  function parseRules(text) {
    const rules = [];
    const errors = [];
    String(text || '')
      .split(/\r?\n/)
      .forEach((line, i) => {
        const s = line.trim();
        if (!s || s.startsWith('#')) return;
        const m = s.match(/^([^:=]{1,60}?)\s*[:=]\s*(.+)$/);
        if (!m) {
          errors.push(`Line ${i + 1}: write it as "Name: pattern"`);
          return;
        }
        try {
          rules.push({ name: m[1].trim(), re: new RegExp(m[2].trim(), 'i'), pattern: m[2].trim() });
        } catch (e) {
          errors.push(`Line ${i + 1}: ${e.message}`);
        }
      });
    return { rules, errors };
  }

  function decode(s) {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  }

  /** Folder-based segment for a URL: "/stories/", "/en/stories/", "Home" or "Root pages". */
  function autoSegment(url) {
    let u;
    try {
      u = new URL(url);
    } catch {
      return 'Other';
    }
    const parts = u.pathname.split('/').filter(Boolean);
    const isFile = p => /\.[a-z0-9]{2,5}$/i.test(p);
    if (!parts.length) return 'Home';
    if (LANG_DIR.test(parts[0])) {
      if (parts.length === 1) return `/${parts[0]}/ (home)`;
      if (parts.length === 2 && isFile(parts[1])) return `/${parts[0]}/ (root pages)`;
      return parts.length === 2 ? `/${parts[0]}/ (root pages)` : `/${parts[0]}/${decode(parts[1])}/`;
    }
    if (parts.length === 1) return 'Root pages';
    return `/${decode(parts[0])}/`;
  }

  /** Returns url => segment name, with a cache. External URLs (other hosts) are "External". */
  function segmenter(text, startUrl) {
    const { rules } = parseRules(text);
    let host = '';
    try {
      host = new URL(startUrl).hostname.replace(/^www\./, '');
    } catch {}
    const cache = new Map();
    return url => {
      if (cache.has(url)) return cache.get(url);
      let seg;
      let u = null;
      try {
        u = new URL(url);
      } catch {}
      if (host && u && u.hostname.replace(/^www\./, '') !== host && !u.hostname.endsWith('.' + host)) seg = 'External';
      else if (rules.length) {
        const path = u ? decode(u.pathname + u.search) : url;
        const hit = rules.find(r => r.re.test(path) || r.re.test(url));
        seg = hit ? hit.name : 'Other';
      } else seg = autoSegment(url);
      if (cache.size < 200000) cache.set(url, seg);
      return seg;
    };
  }

  /** Per-segment summary of crawled HTML pages. */
  function summarize(records, segOf) {
    const map = new Map();
    for (const r of records) {
      if (!r.internal || r.kind !== 'html' || r.state === 'queued') continue;
      const name = segOf(r.url);
      if (!map.has(name))
        map.set(name, {
          name,
          pages: 0,
          ok: 0,
          indexable: 0,
          withIssues: 0,
          issues: 0,
          words: 0,
          rt: 0,
          rtN: 0,
          linkScore: 0,
          inlinks: 0,
          clicks: 0,
          impr: 0,
          sessions: 0,
          geo: 0,
          geoN: 0,
          errors: 0,
        });
      const s = map.get(name);
      s.pages++;
      if (r.status === 200) s.ok++;
      if (r.status >= 400 || r.status === 0) s.errors++;
      if (r.indexable) s.indexable++;
      const n = (r.issues || []).length;
      s.issues += n;
      if (n) s.withIssues++;
      s.words += r.wordCount || 0;
      if (r.responseTime) {
        s.rt += r.responseTime;
        s.rtN++;
      }
      s.linkScore += r.linkScore || 0;
      s.inlinks += r.inlinks || 0;
      s.clicks += r.gscClicks || 0;
      s.impr += r.gscImpr || 0;
      s.sessions += r.gaSessions || 0;
      if (r.ai && r.ai.geo != null) {
        s.geo += r.ai.geo;
        s.geoN++;
      }
    }
    return [...map.values()]
      .map(s => ({
        name: s.name,
        pages: s.pages,
        indexable: s.indexable,
        indexablePct: Math.round((s.indexable / s.pages) * 100),
        errors: s.errors,
        withIssues: s.withIssues,
        issuesPerPage: Math.round((s.issues / s.pages) * 10) / 10,
        avgWords: Math.round(s.words / s.pages),
        avgResponse: s.rtN ? Math.round(s.rt / s.rtN) : null,
        avgLinkScore: Math.round(s.linkScore / s.pages),
        avgInlinks: Math.round((s.inlinks / s.pages) * 10) / 10,
        clicks: s.clicks,
        impressions: s.impr,
        sessions: s.sessions,
        avgGeo: s.geoN ? Math.round(s.geo / s.geoN) : null,
      }))
      .sort((a, b) => b.pages - a.pages);
  }

  const api = { parseRules, autoSegment, segmenter, summarize };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Segments = api;
})(globalThis);
