/**
 * ST-TokenLens · Tokenizer utility with LRU caching.
 * Uses SillyTavern's active tokenizer (getTokenCountAsync) when available,
 * falling back to a CJK-aware heuristic estimator.
 */

const CACHE_LIMIT = 2000;
const tokenCache = new Map();

export function getSTContext() {
  try {
    return window.SillyTavern?.getContext?.() || null;
  } catch {
    return null;
  }
}

/**
 * Fallback CJK-aware token estimator when ST tokenizer is unavailable.
 * @param {string} text
 * @returns {number}
 */
export function estimateTokensFallback(text) {
  if (!text) return 0;
  const str = String(text);
  let cjk = 0;
  let other = 0;
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3400 && code <= 0x4dbf) ||
      (code >= 0x3000 && code <= 0x303f) ||
      (code >= 0xff00 && code <= 0xffef)
    ) {
      cjk++;
    } else {
      other++;
    }
  }
  return Math.max(1, Math.ceil(cjk * 0.72 + other / 3.8));
}

function getCacheKey(text) {
  const ctx = getSTContext();
  const api = ctx?.mainApi || 'default';
  const len = text.length;
  const head = text.slice(0, 48);
  const tail = len > 48 ? text.slice(-32) : '';
  return `${api}:${len}:${head}:${tail}`;
}

export function clearTokenCache() {
  tokenCache.clear();
}

/**
 * Count tokens for a single string using ST's native async tokenizer.
 * @param {string} text
 * @returns {Promise<number>}
 */
export async function countTokens(text) {
  if (text == null) return 0;
  const str = String(text);
  if (!str.trim()) return 0;

  const key = getCacheKey(str);
  if (tokenCache.has(key)) {
    const val = tokenCache.get(key);
    tokenCache.delete(key);
    tokenCache.set(key, val);
    return val;
  }

  let count = 0;
  const ctx = getSTContext();
  const fn = ctx?.getTokenCountAsync;

  if (typeof fn === 'function') {
    try {
      const res = await fn(str);
      if (typeof res === 'number' && Number.isFinite(res)) {
        count = Math.max(0, Math.round(res));
      } else {
        count = estimateTokensFallback(str);
      }
    } catch {
      count = estimateTokensFallback(str);
    }
  } else {
    count = estimateTokensFallback(str);
  }

  if (tokenCache.size >= CACHE_LIMIT) {
    const firstKey = tokenCache.keys().next().value;
    tokenCache.delete(firstKey);
  }
  tokenCache.set(key, count);
  return count;
}

/**
 * Count tokens for an array of strings with bounded concurrency.
 * @param {string[]} texts
 * @param {number} concurrency
 * @returns {Promise<number[]>}
 */
export async function countTokensBatch(texts, concurrency = 12) {
  const results = new Array(texts.length).fill(0);
  let cursor = 0;

  async function worker() {
    while (cursor < texts.length) {
      const idx = cursor++;
      results[idx] = await countTokens(texts[idx]);
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, texts.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

/**
 * Resolve current max context limit from ST context / DOM.
 * Prioritizes Chat Completion (openai_max_context) when using Chat Completion API
 * so it doesn't accidentally return Text Completion's 8192 fallback.
 * @returns {number}
 */
export function getMaxContextTokens() {
  const ctx = getSTContext();
  const isChatCompletion = ctx?.mainApi === 'openai' || !ctx?.mainApi;
  const oaiMax = Number(
    ctx?.chatCompletionSettings?.openai_max_context ||
    document.querySelector('#openai_max_context')?.value ||
    0,
  );
  if (isChatCompletion && Number.isFinite(oaiMax) && oaiMax > 0) {
    return oaiMax;
  }
  if (typeof ctx?.maxContext === 'number' && ctx.maxContext > 0) {
    return ctx.maxContext;
  }
  if (Number.isFinite(oaiMax) && oaiMax > 0) return oaiMax;

  const domVal = Number(document.querySelector('#max_context')?.value || 0);
  if (Number.isFinite(domVal) && domVal > 0) return domVal;
  return 0;
}
