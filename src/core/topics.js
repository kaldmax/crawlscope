'use strict';
/**
 * Topics without AI: each page gets a weighted term vector (title and H1 count most), terms are
 * weighted by how rare they are on the site (TF-IDF), and pages are compared by cosine similarity.
 * From that: topic clusters, pages competing for the same topic, and internal link opportunities
 * (related pages that do not link to each other). Works for English and Arabic (light stemming).
 */

const STOP = new Set(
  `the a an and or of to in on for with is are was were be been being it its this that these those as at by from your you we our us they their them
  he she his her him i me my can will not no but if so do does did doing how what why when which who whom about into more most also than then there here
  have has had such may might one two three all any each other some very just out up down over only new use using used get gets make makes like page home
  read include includes including should would could see take takes made way ways much many well even still back first last best per via within without
  after before during while where both same own off again further once because until against between through above below under too s t don just now
  click learn find need needs help free online today time year years day days people thing things know want go going come let lets say says said
  في من على إلى الى عن مع هذا هذه ذلك تلك التي الذي التى الذى الذين هو هي هم هن انا أنا نحن انت أنت كان كانت يكون تكون أن ان إن او أو ثم لا ما لم لن قد كل
  بعض عند كما بين حتى هل ايضا أيضا لكن بل اذا إذا لها له لهم منها منه فيها فيه اكثر أكثر جدا عليه عليها وهو وهي وفي ومن وعلى كيف متى لماذا اين أين حول
  خلال بعد قبل دون غير مثل عبر ذو ذات يا وما فما ولا ثم كيفية يمكن يجب`.split(/\s+/),
);

function normWord(w) {
  let s = w.toLowerCase();
  if (/[؀-ۿ]/.test(s)) {
    s = s
      .replace(/[ً-ْـ]/g, '') // harakat, tatweel
      .replace(/[أإآ]/g, 'ا')
      .replace(/ة/g, 'ه')
      .replace(/ى/g, 'ي');
    if (s.length > 4) s = s.replace(/^(وال|بال|فال|كال|لل|ال)/, '');
    if (s.length > 4) s = s.replace(/^و(?=....)/, '');
    if (s.length > 5) s = s.replace(/(ات|ها|هم)$/, '');
    return s;
  }
  s = s.replace(/['’]s$/, '');
  if (s.length > 4)
    s = s
      .replace(/(ies)$/, 'y')
      .replace(/(sses)$/, 'ss')
      .replace(/([^s])s$/, '$1');
  if (s.length > 6) s = s.replace(/ing$/, '').replace(/ed$/, '');
  return s;
}

// the most common written form of each stem, for readable labels (bounded)
const SURFACE = new Map();
function tokens(text) {
  const out = [];
  for (const m of String(text || '').matchAll(/[\p{L}][\p{L}\p{M}'’-]*/gu)) {
    const orig = m[0].replace(/[-'’]+$/, '').replace(/[\u064B-\u0652\u0640]/g, '');
    const w = normWord(orig);
    if (w.length < 3 || STOP.has(w) || STOP.has(orig.toLowerCase())) continue;
    if (w !== orig.toLowerCase() && SURFACE.size < 200000) {
      const s = SURFACE.get(w) || SURFACE.set(w, new Map()).get(w);
      if (s.size < 8 || s.has(orig.toLowerCase())) s.set(orig.toLowerCase(), (s.get(orig.toLowerCase()) || 0) + 1);
    }
    out.push(w);
  }
  return out;
}
/** A stem (or two-stem phrase) shown as the words people actually wrote. */
function display(term) {
  return term
    .split(' ')
    .map(t => {
      const s = SURFACE.get(t);
      if (!s) return t;
      // the shortest common spelling: فلسطين rather than وفلسطين
      const top = Math.max(...s.values());
      return [...s].filter(([, n]) => n >= top * 0.3).sort((a, b) => a[0].length - b[0].length || b[1] - a[1])[0][0];
    })
    .join(' ');
}
const isPaginated = r => /[?&](page|p|pg|paged|offset|start)=\d+|\/page\/\d+\/?$/i.test(r.url) || !!r.relPrev;

/** Top weighted terms of a page: [[term, weight]…]. Two-word phrases from the title and H1 are included. */
function pageTerms({ title = '', h1 = '', h2 = [], text = '' }, max = 40) {
  const tf = new Map();
  const add = (t, n) => tf.set(t, (tf.get(t) || 0) + n);
  const head = (s, n) => {
    const t = tokens(s);
    t.forEach(w => add(w, n));
    for (let i = 0; i < t.length - 1; i++) add(t[i] + ' ' + t[i + 1], n * 0.8);
  };
  head(title, 3);
  head(h1, 3);
  (h2 || []).slice(0, 20).forEach(h => tokens(h).forEach(w => add(w, 1)));
  const body = new Map();
  for (const w of tokens(String(text).slice(0, 60000))) body.set(w, (body.get(w) || 0) + 1);
  for (const [w, n] of body) add(w, 1 + Math.log(n));
  return [...tf]
    .sort((a, b) => b[1] - a[1])
    .slice(0, max)
    .map(([t, w]) => [t, Math.round(w * 100) / 100]);
}

/**
 * Clusters, competing pages and link opportunities for a crawl. Writes onto records:
 * topicCluster, topicClusterSize, competing [{id, sim}], linkOpps [{id, sim}] (pages that should link here).
 * Returns { clusters, pairs, opportunities } summaries.
 */
function analyzeTopics(records, links, opts = {}) {
  const pages = records.filter(
    r => r.state === 'done' && r.internal && r.kind === 'html' && r.status === 200 && r.indexable && r.topicTerms && r.topicTerms.length,
  );
  for (const r of records) {
    delete r.topicCluster;
    delete r.topicClusterSize;
    delete r.competing;
    delete r.linkOpps;
  }
  const N = pages.length;
  if (N < 3) return { clusters: [], pairs: [], opportunities: [], pages: N };

  // document frequency → IDF; terms on more than 40% of pages are template words
  const df = new Map();
  for (const p of pages) for (const [t] of p.topicTerms) df.set(t, (df.get(t) || 0) + 1);
  const maxDf = Math.max(3, N * 0.4);
  const vecs = pages.map(p => {
    let v = p.topicTerms.filter(([t]) => df.get(t) <= maxDf && df.get(t) >= 2).map(([t, w]) => [t, w * Math.log(N / df.get(t))]);
    v = v.sort((a, b) => b[1] - a[1]).slice(0, 25);
    const norm = Math.sqrt(v.reduce((s, [, w]) => s + w * w, 0)) || 1;
    return new Map(v.map(([t, w]) => [t, w / norm]));
  });

  // nearest neighbours through an inverted index (very common terms are skipped for speed)
  const post = new Map();
  vecs.forEach((v, i) => v.forEach((w, t) => (post.has(t) ? post.get(t) : post.set(t, []).get(t)).push([i, w])));
  const neigh = vecs.map((v, i) => {
    const acc = new Map();
    v.forEach((w, t) => {
      const pl = post.get(t);
      if (pl.length > 400) return;
      for (const [j, w2] of pl) if (j !== i) acc.set(j, (acc.get(j) || 0) + w * w2);
    });
    return [...acc]
      .filter(([, s]) => s >= 0.15)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12);
  });

  // clusters: union of mutual near neighbours
  const parent = pages.map((_, i) => i);
  const find = i => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const T = opts.clusterThreshold || 0.3;
  neigh.forEach((nb, i) => {
    for (const [j, s] of nb.slice(0, 5)) {
      if (s < T) break;
      if (neigh[j].slice(0, 5).some(([k]) => k === i)) parent[find(i)] = find(j);
    }
  });
  const groups = new Map();
  pages.forEach((p, i) => {
    const g = find(i);
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(i);
  });
  const clusters = [];
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    const sum = new Map();
    members.forEach(i => vecs[i].forEach((w, t) => sum.set(t, (sum.get(t) || 0) + w)));
    const top = [...sum].sort((a, b) => b[1] - a[1]);
    const label = [];
    for (const [t] of top) {
      if (label.length >= 3) break;
      if (label.some(l => l.includes(t) || t.includes(l))) continue;
      label.push(t);
    }
    for (let k = 0; k < label.length; k++) label[k] = display(label[k]);
    const ps = members.map(i => pages[i]);
    const hub = ps.slice().sort((a, b) => (b.linkScore || 0) - (a.linkScore || 0) || (b.inlinks || 0) - (a.inlinks || 0))[0];
    const c = {
      id: clusters.length + 1,
      label: label.join(' · '),
      size: ps.length,
      hub: hub.id,
      ids: ps.map(p => p.id),
      avgWords: Math.round(ps.reduce((s, p) => s + (p.wordCount || 0), 0) / ps.length),
      avgInlinks: Math.round((ps.reduce((s, p) => s + (p.inlinks || 0), 0) / ps.length) * 10) / 10,
      clicks: ps.reduce((s, p) => s + (p.gscClicks || 0), 0),
      impressions: ps.reduce((s, p) => s + (p.gscImpr || 0), 0),
    };
    clusters.push(c);
    ps.forEach(p => {
      p.topicCluster = c.label;
      p.topicClusterSize = c.size;
    });
  }
  clusters.sort((a, b) => b.size - a.size);
  clusters.forEach((c, i) => (c.id = i + 1));

  // existing internal links between pages
  const linked = new Set();
  for (const l of links) if (l.type === 'hyperlink' && l.from !== l.to) linked.add(l.from + '>' + l.to);

  // competing pages: very similar topic, not already reported as duplicate text
  const pairs = [];
  const seen = new Set();
  const COMPETE = opts.competeThreshold || 0.6;
  neigh.forEach((nb, i) => {
    const a = pages[i];
    for (const [j, s] of nb) {
      if (s < COMPETE) break;
      const b = pages[j];
      const key = Math.min(a.id, b.id) + ':' + Math.max(a.id, b.id);
      if (seen.has(key)) continue;
      seen.add(key);
      if (a.contentHash && a.contentHash === b.contentHash) continue; // exact duplicates are their own issue
      if (a.nearDupOf === b.url || b.nearDupOf === a.url) continue;
      if (isPaginated(a) || isPaginated(b)) continue; // pages of one list share a topic by design
      pairs.push({ a: a.id, b: b.id, sim: Math.round(s * 100) });
      (a.competing = a.competing || []).push({ id: b.id, sim: Math.round(s * 100) });
      (b.competing = b.competing || []).push({ id: a.id, sim: Math.round(s * 100) });
    }
  });
  pairs.sort((x, y) => y.sim - x.sim);

  // link opportunities: a related page with more link equity that does not link to this one
  const inl = pages.map(p => p.inlinks || 0).sort((a, b) => a - b);
  const median = inl[Math.floor(inl.length / 2)] || 0;
  const opportunities = [];
  neigh.forEach((nb, j) => {
    const target = pages[j];
    if ((target.inlinks || 0) > Math.max(3, median) || isPaginated(target)) return; // well linked, or page 2+ of a list
    const from = [];
    for (const [i, s] of nb) {
      if (s < 0.25 || from.length >= 5) break;
      const src = pages[i];
      if (linked.has(src.id + '>' + target.id)) continue;
      if ((src.linkScore || 0) < (target.linkScore || 0)) continue;
      from.push({ id: src.id, sim: Math.round(s * 100) });
      opportunities.push({ from: src.id, to: target.id, sim: Math.round(s * 100), score: s * (1 + (src.linkScore || 0)) });
    }
    if (from.length) target.linkOpps = from;
  });
  opportunities.sort((a, b) => b.score - a.score);

  return {
    pages: N,
    clusters: clusters.map(({ ids, ...c }) => ({ ...c, sample: ids.slice(0, 50) })),
    pairs: pairs.slice(0, 1000),
    opportunities: opportunities.slice(0, 2000).map(({ score, ...o }) => o),
    unclustered: pages.filter(p => !p.topicCluster).length,
  };
}

module.exports = { pageTerms, analyzeTopics, tokens, normWord, display };
