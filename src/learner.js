/**
 * ST-TokenLens · Smart Pattern Learner & Dual-Insurance Prompt Filter
 * Learns reusable start/end boundary regexes from user-selected message blocks
 * (supporting non-XML wrappers like `▧VOICE_NOTE:...▧VOICE_NOTE▧` and
 * `▧INS_CHAT_START▧...▧INS_CHAT_END`, XML tags, comments, brackets, etc.),
 * and applies both Blacklist (exclude) and Whitelist (include-only) rules.
 */

export function escapeRegexLiteral(str) {
  return String(str || '').replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
}

/**
 * Ensure any unescaped forward slash inside a regex body is escaped
 * so SillyTavern's `regexFromString('/body/flags')` never fails to compile.
 */
export function sanitizeRegexBodyForST(body) {
  return String(body || '').replace(/(?<!\\)\//g, '\\/');
}

/**
 * Split a message into clickable semantic blocks for effortless mobile selection.
 * Keeps delimiter-wrapped blocks together when they live on one paragraph,
 * and separates blank lines / divider lines (like `┄`).
 */
export function splitMessageIntoBlocks(text) {
  const raw = String(text || '');
  if (!raw.trim()) return [];
  const lines = raw.split(/\r?\n/);
  const blocks = [];
  let buf = [];
  let bufStartLine = 0;

  const flush = () => {
    const joined = buf.join('\n').trim();
    if (joined) {
      blocks.push({
        index: blocks.length,
        text: joined,
        isDivider: /^[┄┈─━═\-_*·~\s]+$/.test(joined) && joined.length <= 24,
        startLine: bufStartLine,
      });
    }
    buf = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) {
      flush();
      bufStartLine = i + 1;
      continue;
    }
    // Treat standalone short divider lines (e.g. `┄`, `---`) as separate blocks
    if (/^[┄┈─━═\-_*·~]{1,20}$/.test(trimmed)) {
      flush();
      blocks.push({
        index: blocks.length,
        text: trimmed,
        isDivider: true,
        startLine: i,
      });
      bufStartLine = i + 1;
      continue;
    }
    if (!buf.length) bufStartLine = i;
    buf.push(line);
  }
  flush();
  return blocks;
}

/**
 * Extract smart head & tail delimiter features from a single selected snippet.
 */
export function extractDelimiterFeatures(snippet) {
  const text = String(snippet || '').trim();
  if (!text) return { head: '', tail: '', kind: 'empty', label: '' };

  // 1. XML / HTML tag pair: <tag ...>...</tag>
  const xmlMatch = text.match(/^<([a-zA-Z][a-zA-Z0-9_:-]*)\b[^>]*>[\s\S]*<\/\1>\s*$/);
  if (xmlMatch) {
    const tag = xmlMatch[1];
    return {
      head: `<${tag}`,
      tail: `</${tag}>`,
      kind: 'xml',
      xmlTag: tag,
      label: `<${tag}> 块`,
    };
  }

  // 2. HTML / alt comments: <!-- ... -->, <-! ... >, <!- ... ->
  if (/^<!--[\s\S]*-->$/.test(text)) {
    return { head: '<!--', tail: '-->', kind: 'delimiter', label: '<!-- 注释 -->' };
  }
  if (/^<-[!][\s\S]*>$/.test(text)) {
    return { head: '<-!', tail: '>', kind: 'delimiter', label: '<-! 注释 >' };
  }
  if (/^<!-[\s\S]*->$/.test(text)) {
    return { head: '<!-', tail: '->', kind: 'delimiter', label: '<!- 注释 ->' };
  }

  // 3. Special symbol + marker wrappers (e.g. ▧VOICE_NOTE: ... ▧VOICE_NOTE▧, ▧INS_CHAT_START▧ ... ▧INS_CHAT_END)
  // Match leading non-word decorative/bracket symbol + uppercase/ASCII/short marker + optional trailing delimiter
  const headSym = text.match(
    /^([^\w\s\u4e00-\u9fff<>]{1,4}\s*[A-Za-z0-9_:-]{2,32}\s*[^\w\s\u4e00-\u9fff]{0,3}|[\[【《『「]{1,2}[^\n\]】》』」]{1,18}[\]】》』」:：]{1,2})/,
  );
  const tailSym = text.match(
    /([^\w\s\u4e00-\u9fff<>]{1,4}\s*[A-Za-z0-9_:-]{2,32}\s*[^\w\s\u4e00-\u9fff]{0,3}|[\[【《『「]{1,2}\/?[^\n\]】》』」]{1,18}[\]】》』」]{1,2})$/,
  );

  if (headSym && tailSym && headSym[1].length + tailSym[1].length <= text.length) {
    const head = headSym[1].trim();
    const tail = tailSym[1].trim();
    return {
      head,
      tail,
      kind: 'delimiter',
      label: makeBoundaryLabel(head, tail),
    };
  }

  // 4. Symmetric fence/marker lines (e.g. ```...```, ===...===, ---...---)
  const fenceStart = text.match(/^([^\w\s\u4e00-\u9fff]{2,6}[^\n]{0,16})/);
  const fenceEnd = text.match(/([^\w\s\u4e00-\u9fff]{2,6})$/);
  if (fenceStart && fenceEnd && fenceStart[1].length + fenceEnd[1].length < text.length) {
    const head = fenceStart[1].trim();
    const tail = fenceEnd[1].trim();
    return { head, tail, kind: 'delimiter', label: makeBoundaryLabel(head, tail) };
  }

  // 5. Fallback: first 8~16 chars and last 6~14 chars (stopping before spaces/newlines if possible)
  const firstLine = text.split(/\r?\n/)[0].trim();
  const lastLine = text.split(/\r?\n/).slice(-1)[0].trim();
  const head = firstLine.length <= 16 ? firstLine : firstLine.slice(0, 14).trim();
  const tail = lastLine.length <= 16 ? lastLine : lastLine.slice(-14).trim();
  return { head, tail, kind: 'fallback', label: makeBoundaryLabel(head, tail) };
}

function longestCommonPrefix(strings) {
  if (!strings.length) return '';
  let prefix = strings[0];
  for (let i = 1; i < strings.length; i++) {
    const s = strings[i];
    let j = 0;
    const max = Math.min(prefix.length, s.length);
    while (j < max && prefix[j] === s[j]) j++;
    prefix = prefix.slice(0, j);
    if (!prefix) break;
  }
  return prefix.trim();
}

function longestCommonSuffix(strings) {
  if (!strings.length) return '';
  let suffix = strings[0];
  for (let i = 1; i < strings.length; i++) {
    const s = strings[i];
    let j = 0;
    const max = Math.min(suffix.length, s.length);
    while (j < max && suffix[suffix.length - 1 - j] === s[s.length - 1 - j]) j++;
    suffix = j > 0 ? suffix.slice(-j) : '';
    if (!suffix) break;
  }
  return suffix.trim();
}

/**
 * Learn head & tail features from 1 or more selected samples.
 * With 2+ samples, automatically computes Longest Common Prefix & Suffix!
 */
export function learnFromSamples(samples) {
  const clean = (samples || []).map(s => String(s || '').trim()).filter(Boolean);
  if (!clean.length) return { head: '', tail: '', kind: 'empty', label: '' };
  if (clean.length === 1) return extractDelimiterFeatures(clean[0]);

  const lcp = longestCommonPrefix(clean);
  const lcs = longestCommonSuffix(clean);
  const fallback = extractDelimiterFeatures(clean[0]);

  const head = lcp.length >= 2 ? lcp.slice(0, 40) : fallback.head;
  const tail = lcs.length >= 2 ? lcs.slice(-40) : fallback.tail;
  return {
    head,
    tail,
    kind: (lcp.length >= 2 && lcs.length >= 2) ? 'multi-sample' : fallback.kind,
    label: makeBoundaryLabel(head, tail),
  };
}

export function makeBoundaryLabel(head, tail, mode = 'exclude') {
  const h = String(head || '').trim();
  const t = String(tail || '').trim();
  const shortH = h.length > 14 ? `${h.slice(0, 12)}…` : h;
  const shortT = t.length > 12 ? `…${t.slice(-10)}` : t;
  const prefix = mode === 'include' ? '仅发 ' : '';
  if (shortH && shortT && shortH !== shortT) return `${prefix}${shortH}…${shortT}`;
  return `${prefix}${shortH || shortT || '自定义块'}`;
}

/**
 * Build a safe, non-greedy cross-line regex from head & tail markers.
 * Optionally strips adjacent divider lines (e.g. `┄`, `───`) and extra blank lines.
 */
export function buildRuleFromBoundaries({ head, tail, mode = 'exclude', stripDivider = false }) {
  const h = String(head || '').trim();
  const t = String(tail || '').trim();
  if (!h && !t) return null;

  let core = '';
  // Recognize standard XML tag pair `<tag` + `</tag>`
  const xmlH = h.match(/^<([a-zA-Z][a-zA-Z0-9_:-]*)$/);
  const xmlT = t.match(/^<\/([a-zA-Z][a-zA-Z0-9_:-]*)>$/);
  if (xmlH && xmlT && xmlH[1].toLowerCase() === xmlT[1].toLowerCase()) {
    const tag = escapeRegexLiteral(xmlH[1]);
    core = `<${tag}\\b[\\s\\S]*?<\\/${tag}>`;
  } else if (h && t) {
    core = `${escapeRegexLiteral(h)}[\\s\\S]*?${escapeRegexLiteral(t)}`;
  } else {
    // Only one boundary provided -> match that marker's entire line
    const single = escapeRegexLiteral(h || t);
    core = `[^\\n]*${single}[^\\n]*`;
  }

  let body = core;
  if (mode === 'exclude' && stripDivider) {
    // Clean optional adjacent divider lines (┄, ───, etc.) & extra blank line right next to the block
    const divBefore = '(?:(?:^|\\r?\\n)[ \\t]*[┄┈─━═]{1,24}[ \\t]*\\r?\\n+)?';
    const divAfter = '(?:\\r?\\n+[ \\t]*[┄┈─━═]{1,24}[ \\t]*(?=\\r?\\n|$))?';
    body = `${divBefore}${core}${divAfter}`;
  }

  const safeBody = sanitizeRegexBodyForST(body);
  try {
    new RegExp(safeBody, 'gi');
  } catch {
    return null;
  }

  return {
    body: safeBody,
    findRegex: `/${safeBody}/gi`,
    mode: mode === 'include' ? 'include' : 'exclude',
    head: h,
    tail: t,
    stripDivider: Boolean(stripDivider),
    label: makeBoundaryLabel(h, t, mode),
  };
}

/**
 * Apply all active TokenLens rules (both whitelist `include` and blacklist `exclude`)
 * to a message text. Used both for live preview / breakdown AND as a double-insurance
 * guard in `CHAT_COMPLETION_PROMPT_READY` so rules ALWAYS take effect even when
 * SillyTavern Regex Presets override `extension_settings.regex`.
 */
export function applyTokenLensRulesToText(text, rules) {
  const src = String(text || '');
  if (!src || !Array.isArray(rules) || !rules.length) {
    return { text: src, changed: false, matchedLabels: [] };
  }

  const includeRules = rules.filter(r => r && r.body && r.mode === 'include');
  const excludeRules = rules.filter(r => r && r.body && r.mode !== 'include');
  const matchedLabels = [];
  let current = src;

  // 1. Whitelist (include-only): extract matched blocks; fallback to original if nothing matched on this floor
  if (includeRules.length) {
    const keptParts = [];
    for (const r of includeRules) {
      try {
        const re = new RegExp(r.body, 'gi');
        const hits = current.match(re);
        if (hits && hits.length) {
          keptParts.push(...hits);
          matchedLabels.push(r.label || '白名单规则');
        }
      } catch { /* ignore invalid */ }
    }
    if (keptParts.length) {
      const next = keptParts.join('\n\n').trim();
      if (next && next !== current) {
        current = next;
      }
    }
  }

  // 2. Blacklist (exclude): strip all matched blocks
  for (const r of excludeRules) {
    try {
      const re = new RegExp(r.body, 'gi');
      const next = current.replace(re, '');
      if (next !== current) {
        current = next;
        matchedLabels.push(r.label || '屏蔽规则');
      }
    } catch { /* ignore invalid */ }
  }

  if (current !== src) {
    current = current.replace(/\n{3,}/g, '\n\n').trim();
  }

  return {
    text: current,
    changed: current !== src,
    matchedLabels,
  };
}
