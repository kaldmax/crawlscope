'use strict';
/** Main-process helpers for URL segments (the rules live in segments.js, shared with the renderer). */
const { segmenter, summarize } = require('./segments');

/** Sets record.segment on every record from config.segmentsText. */
function assignSegments(records, config) {
  const fn = segmenter(config.segmentsText || '', config.startUrl || '');
  for (const r of records) if (r && r.url) r.segment = fn(r.url);
  return fn;
}

module.exports = { assignSegments, summarize };
