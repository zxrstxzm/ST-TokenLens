/**
 * ST-TokenLens · Floating Frosted 3D Voxel Cat UI
 * Compact draggable & bottom-right resizable floating window with
 * mobile-safe top-bar clamping, interactive 3D voxel cat
 * (each anatomical part maps to a token category), and slide-in detail view.
 */

import { CATEGORY_META, collectBreakdown } from './collector.js';
import { countTokens } from './tokenizer.js';
import {
  toggleItem,
  saveItemContent,
  jumpToNative,
  createPromptOnlyRegex,
  removeMergedRegexRule,
  clearAllTokenLensRegexes,
  getMergedRegexRules,
  normalizeCustomRuleInput,
  MERGED_REGEX_NAME,
  jumpToRegexPanel,
  toggleInjectionScrub,
} from './actions.js';
import { getPref, setPref } from './storage.js';
import {
  splitMessageIntoBlocks,
  learnFromSamples,
  buildRuleFromBoundaries,
  applyTokenLensRulesToText,
} from './learner.js';
import './catFigurine.js';
import { bindStageWithNaidan } from './naidanStage.js';
const { buildCatFigurineHTML, bindCatFigurineInteractions } = globalThis.STTokenLensCat;

const WINDOW_ID = 'st-tokenlens-window';
const GEOM_STORAGE_KEY = 'st_tokenlens_geom_v1';

const ALL_CARD_META = Object.freeze({
  id: 'all',
  label: '全部大户总榜',
  short: '总榜',
  color: '#a78bfa',
  icon: 'fa-fire',
});

function esc(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function fmtNum(n) {
  return Number(n || 0).toLocaleString('en-US');
}

function fmtShort(n) {
  const v = Number(n || 0);
  if (v >= 1000) return `${(v / 1000).toFixed(1)}k`;
  return String(v);
}

function getViewportRect() {
  const vv = window.visualViewport;
  const width = Math.round(vv?.width || window.innerWidth || 390);
  const height = Math.round(vv?.height || window.innerHeight || 720);
  const topBar = document.getElementById('top-bar') || document.getElementById('top-settings-holder');
  const topBarBottom = topBar ? Math.min(72, Math.max(0, Math.round(topBar.getBoundingClientRect().bottom))) : 0;
  const safeTop = Math.max(topBarBottom + 8, width <= 640 ? 52 : 14);
  const safeBottom = 12;
  const safeSide = 8;
  return { width, height, safeTop, safeBottom, safeSide };
}

function parseRegexLiteral(str) {
  const m = String(str || '').match(/^\/([\s\S]+)\/([gimsuy]*)$/);
  try {
    if (m) {
      const flags = m[2].includes('g') ? m[2] : `${m[2]}g`;
      return new RegExp(m[1], flags);
    }
    return new RegExp(String(str || ''), 'g');
  } catch {
    return null;
  }
}

function truncateMiddle(str, max = 260) {
  if (str.length <= max) return str;
  const head = Math.floor(max * 0.62);
  const tail = max - head;
  return `${str.slice(0, head)}\n…（省略 ${str.length - max} 字）…\n${str.slice(-tail)}`;
}

/**
 * Render an inline before/after preview for a candidate regex on a message string.
 * mode === 'diff': shows context snippets with matched blocks highlighted in red strikethrough.
 * mode === 'after': shows the cleaned text that will actually be sent to the AI.
 */
function renderRegexPreviewHtml(text, findRegex, mode = 'diff') {
  const re = parseRegexLiteral(findRegex);
  if (!re) return `<span class="tl-diff-ctx">无法解析正则：${esc(findRegex)}</span>`;
  const str = String(text || '');

  if (mode === 'after') {
    const cleaned = str.replace(re, '').replace(/\n{3,}/g, '\n\n').trim();
    if (!cleaned) return '<span class="tl-diff-ctx">（过滤后此楼正文为空）</span>';
    const shown = cleaned.length > 1400 ? `${cleaned.slice(0, 1400)}\n…（后略 ${cleaned.length - 1400} 字）` : cleaned;
    return esc(shown);
  }

  // mode === 'diff': locate all matches and show context around each
  const ranges = [];
  let m;
  re.lastIndex = 0;
  while ((m = re.exec(str)) !== null) {
    if (m[0].length === 0) { re.lastIndex++; continue; }
    ranges.push([m.index, m.index + m[0].length]);
    if (ranges.length >= 20) break;
  }
  if (!ranges.length) return '<span class="tl-diff-ctx">（本楼无匹配项）</span>';

  const CTX = 60;
  const out = [];
  let cursor = 0;
  for (let i = 0; i < ranges.length; i++) {
    const [s, e] = ranges[i];
    if (s > cursor) {
      const gap = str.slice(cursor, s);
      if (i === 0 && gap.length > CTX) {
        out.push(`<span class="tl-diff-ellipsis">…前略 ${gap.length - CTX} 字…\n</span>`);
        out.push(esc(gap.slice(-CTX)));
      } else if (gap.length > CTX * 2 + 12) {
        out.push(esc(gap.slice(0, CTX)));
        out.push(`<span class="tl-diff-ellipsis">\n…中间保留 ${gap.length - CTX * 2} 字…\n</span>`);
        out.push(esc(gap.slice(-CTX)));
      } else {
        out.push(esc(gap));
      }
    }
    out.push(`<mark class="tl-diff-del">${esc(truncateMiddle(str.slice(s, e), 260))}</mark>`);
    cursor = e;
  }
  if (cursor < str.length) {
    const tail = str.slice(cursor);
    if (tail.length > CTX) {
      out.push(esc(tail.slice(0, CTX)));
      out.push(`<span class="tl-diff-ellipsis">\n…后略 ${tail.length - CTX} 字…</span>`);
    } else {
      out.push(esc(tail));
    }
  }
  return out.join('');
}

/**
 * Render an exact character-level diff between original `rawText` and
 * regex-filtered `sentText` so inline removals (e.g. a comment inside a
 * paragraph) highlight ONLY the stripped characters and never mis-mark intact prose.
 */
function renderStrippedDiffHtml(rawText, sentText, mode = 'diff') {
  const raw = String(rawText || '');
  const sent = String(sentText || '');
  if (mode === 'after') {
    const shown = sent.length > 1400 ? `${sent.slice(0, 1400)}\n…（后略 ${sent.length - 1400} 字）` : sent;
    return esc(shown || '（过滤后为空）');
  }
  if (raw === sent) return '<span class="tl-diff-ctx">（本楼未被后端正则修改）</span>';

  const removedRanges = [];
  let ri = 0;
  let si = 0;

  while (ri < raw.length && si < sent.length) {
    // Advance while characters match identically (intact prose)
    if (raw[ri] === sent[si]) {
      ri++;
      si++;
      continue;
    }

    // Mismatch: try to re-sync `sent[si..]` inside `raw[ri..]` (pure deletion case).
    // Use long anchors (>= 12 chars) first so short coincidental substrings inside
    // a deleted block never split a single removed block in half.
    let matchedRaw = -1;
    let matchedSent = si;
    const remSent = sent.length - si;
    const tryLens = remSent >= 12 ? [36, 22, 12] : [remSent];

    for (const len of tryLens) {
      if (len <= 0 || si + len > sent.length) continue;
      const anchor = sent.slice(si, si + len);
      const idx = raw.indexOf(anchor, ri);
      if (idx !== -1) {
        matchedRaw = idx;
        break;
      }
    }

    // Replacement case (regex replaced text with different text rather than empty string):
    // scan ahead in `sent` for the next >=14-char anchor that exists in `raw`.
    if (matchedRaw === -1) {
      const maxScan = Math.min(sent.length, si + 400);
      outer: for (let sTry = si + 1; sTry < maxScan; sTry++) {
        const len = Math.min(16, sent.length - sTry);
        if (len < 8) break;
        const anchor = sent.slice(sTry, sTry + len);
        const idx = raw.indexOf(anchor, ri);
        if (idx !== -1 && idx - ri < 20000) {
          matchedRaw = idx;
          matchedSent = sTry;
          break outer;
        }
      }
    }

    if (matchedRaw !== -1) {
      if (matchedRaw > ri) {
        const chunk = raw.slice(ri, matchedRaw);
        if (chunk.trim().length > 0) removedRanges.push([ri, matchedRaw]);
      }
      ri = matchedRaw;
      si = matchedSent;
    } else {
      // Could not re-sync further; remaining raw tail was removed/replaced
      if (raw.slice(ri).trim().length > 0) removedRanges.push([ri, raw.length]);
      ri = raw.length;
      break;
    }
  }

  // Trailing characters left in `raw` after `sent` ended
  if (ri < raw.length && raw.slice(ri).trim().length > 0) {
    removedRanges.push([ri, raw.length]);
  }

  // Merge adjacent removed ranges separated only by whitespace
  const merged = [];
  for (const [s, e] of removedRanges) {
    const prev = merged[merged.length - 1];
    if (prev && raw.slice(prev[1], s).trim().length === 0) {
      prev[1] = e;
    } else {
      merged.push([s, e]);
    }
  }

  if (!merged.length) return '<span class="tl-diff-ctx">（仅移除了多余空白换行，正文无变化）</span>';

  // Render each removed segment as a crisp, compact card with zero template whitespace bleed.
  const CTX = 26;
  return merged.slice(0, 16).map(([s, e], idx) => {
    const chunk = raw.slice(s, e).trim();
    const before = s > 0 ? raw.slice(Math.max(0, s - CTX), s).replace(/\s+/g, ' ').trimStart() : '';
    const after = e < raw.length ? raw.slice(e, Math.min(raw.length, e + CTX)).replace(/\s+/g, ' ').trimEnd() : '';
    const beforeHtml = before ? `<div class="tl-diff-ctx-line">上文：…${esc(before)}</div>` : '';
    const afterHtml = after ? `<div class="tl-diff-ctx-line">下文：${esc(after)}…</div>` : '';
    return `<div class="tl-diff-chunk"><div class="tl-diff-chunk-meta"><span>#${idx + 1} 被拦截</span><span>${fmtNum(chunk.length)} 字</span></div>${beforeHtml}<div class="tl-diff-body"><mark class="tl-diff-del">${esc(truncateMiddle(chunk, 220))}</mark></div>${afterHtml}</div>`;
  }).join('') + (merged.length > 16 ? `<div class="tl-diff-ellipsis">…其余还有 ${merged.length - 16} 处被拦截片段</div>` : '');
}

export class TokenLensUI {
  constructor(runtime) {
    this.runtime = runtime;
    this.win = null;
    this.geom = null;
    this._cleanupFigurine = null;
    this.state = {
      mesId: null,
      useSnapshot: true,
      report: null,
      baselineTotal: null,
      view: 'overview', // 'overview' | 'detail'
      detailCategory: 'all',
      search: '',
      heavyOnly: false,
      includeDisabled: false,
      expandedUid: null,
      expandedFloorMode: 'sent', // 'sent' | 'diff'
      previewLeakId: null,
      previewSampleIdx: 0,
      previewMode: 'diff', // 'diff' | 'after'
      showFilteredDrawer: false,
      filteredSampleIdx: 0,
      filteredMode: 'diff',
      showCustomRegexBox: false,
      customRegexInput: '',
      customRegexMode: 'diff',
      showLearnerBox: false,
      learnerFloorIdx: 0,
      learnerMode: 'exclude', // 'exclude' (blacklist) | 'include' (whitelist)
      learnerSelectedBlocks: [], // sorted block indices selected in current floor
      learnerSamples: [], // accumulated text samples for multi-sample LCP/LCS learning
      learnerHead: '',
      learnerTail: '',
      learnerStripDivider: true,
      learnerPreviewMode: 'diff',
      lastCreatedRegex: null, // { id, scriptName }
      drafts: new Map(),
      loading: false,
      busyUids: new Set(),
    };

    this._onKeyDown = (e) => {
      if (!this.isOpen()) return;
      if (e.key === 'Escape') {
        if (this.state.view === 'detail') this.goOverview();
        else this.close();
      }
    };
    this._onResize = () => {
      if (this.isOpen()) this.applyClampedGeometry();
    };
  }

  isOpen() {
    return Boolean(this.win && this.win.isConnected);
  }

  async open({ mesId = null } = {}) {
    this.state.mesId = mesId;
    const hasSnap = mesId !== null && Boolean(this.runtime.getSnapshot(mesId));
    this.state.useSnapshot = hasSnap;
    this.state.baselineTotal = null;
    this.state.view = 'overview';
    this.state.expandedUid = null;
    this.state.drafts.clear();

    this.ensureWindow();
    document.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('resize', this._onResize);
    window.visualViewport?.addEventListener('resize', this._onResize);
    await this.refresh();
  }

  close() {
    this._cleanupFigurine?.();
    this._cleanupFigurine = null;
    document.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('resize', this._onResize);
    window.visualViewport?.removeEventListener('resize', this._onResize);
    if (this.win) {
      this.win.remove();
      this.win = null;
    }
  }

  loadSavedGeometry() {
    const vp = getViewportRect();
    const isMobile = vp.width <= 640;
    const defaultW = isMobile ? Math.min(390, vp.width - vp.safeSide * 2) : Math.min(420, vp.width - 32);
    const defaultH = isMobile ? Math.min(500, vp.height - vp.safeTop - vp.safeBottom - 16) : Math.min(550, vp.height - vp.safeTop - vp.safeBottom - 20);
    const defaultLeft = Math.round((vp.width - defaultW) / 2);
    const defaultTop = Math.round(vp.safeTop + Math.max(8, (vp.height - vp.safeTop - vp.safeBottom - defaultH) * 0.35));

    try {
      const saved = getPref(GEOM_STORAGE_KEY, null);
      if (saved && Number.isFinite(saved.width) && Number.isFinite(saved.height)) {
        return {
          width: saved.width,
          height: saved.height,
          left: Number.isFinite(saved.left) ? saved.left : defaultLeft,
          top: Number.isFinite(saved.top) ? saved.top : defaultTop,
        };
      }
    } catch { /* ignore */ }
    return { width: defaultW, height: defaultH, left: defaultLeft, top: defaultTop };
  }

  saveGeometry() {
    if (!this.geom) return;
    try {
      setPref(GEOM_STORAGE_KEY, this.geom);
    } catch { /* ignore */ }
  }

  applyClampedGeometry() {
    if (!this.win) return;
    const vp = getViewportRect();
    const g = this.geom || this.loadSavedGeometry();

    const maxW = Math.max(300, vp.width - vp.safeSide * 2);
    const maxH = Math.max(350, vp.height - vp.safeTop - vp.safeBottom);
    const width = Math.min(maxW, Math.max(300, Math.round(g.width)));
    const height = Math.min(maxH, Math.max(360, Math.round(g.height)));

    const maxLeft = Math.max(vp.safeSide, vp.width - width - vp.safeSide);
    const maxTop = Math.max(vp.safeTop, vp.height - height - vp.safeBottom);
    const left = Math.min(maxLeft, Math.max(vp.safeSide, Math.round(g.left)));
    const top = Math.min(maxTop, Math.max(vp.safeTop, Math.round(g.top)));

    this.geom = { width, height, left, top };
    this.win.style.width = `${width}px`;
    this.win.style.height = `${height}px`;
    this.win.style.left = `${left}px`;
    this.win.style.top = `${top}px`;
  }

  ensureWindow() {
    if (this.win && this.win.isConnected) {
      this.applyClampedGeometry();
      return;
    }
    document.getElementById(WINDOW_ID)?.remove();

    const win = document.createElement('div');
    win.id = WINDOW_ID;
    win.className = 'tl-window';
    win.setAttribute('role', 'dialog');
    win.setAttribute('aria-label', 'Token 透视镜');
    win.innerHTML = `
      <div class="tl-header" data-tl="drag-handle" title="按住顶部可拖动位置">
        <div class="tl-header-left">
          <i class="fa-solid fa-cat tl-logo-icon"></i>
          <span class="tl-title">Token 透视镜</span>
          <button type="button" class="tl-mode-pill" data-tl="mode-pill" title="点击切换实发快照 / 实时待发"></button>
        </div>
        <div class="tl-header-actions">
          <button type="button" class="tl-icon-btn" data-tl="refresh" title="刷新重算">
            <i class="fa-solid fa-rotate"></i>
          </button>
          <button type="button" class="tl-icon-btn" data-tl="close" title="关闭 (ESC)">
            <i class="fa-solid fa-xmark"></i>
          </button>
        </div>
      </div>

      <div class="tl-budget-strip" data-tl="budget"></div>

      <div class="tl-body">
        <section class="tl-view tl-view-overview" data-tl="view-overview">
          <div class="tl-cat-stage" data-tl="cat-stage"></div>
          <div class="tl-overview-footer" data-tl="overview-footer"></div>
        </section>

        <section class="tl-view tl-view-detail" data-tl="view-detail">
          <div class="tl-detail-top">
            <div class="tl-detail-bar">
              <button type="button" class="tl-back-btn" data-tl="back-btn">
                <i class="fa-solid fa-chevron-left"></i><span>返回总览</span>
              </button>
              <div class="tl-detail-heading" data-tl="detail-heading"></div>
            </div>
            <div class="tl-detail-filter-row">
              <div class="tl-search-wrap">
                <i class="fa-solid fa-magnifying-glass"></i>
                <input type="search" class="tl-search" data-tl="search" placeholder="搜标题、世界书、正文…" />
              </div>
              <button type="button" class="tl-mini-toggle" data-tl="heavy-btn" title="仅显示 ≥ 500 tokens">大户</button>
              <button type="button" class="tl-mini-toggle" data-tl="disabled-btn" title="显示已关闭条目">含已关</button>
            </div>
          </div>
          <div class="tl-list" data-tl="list"></div>
        </section>
      </div>

      <div class="tl-resize-handle" data-tl="resize-handle" title="拖动右下角调整窗口大小"></div>
    `;

    win.querySelector('[data-tl="close"]').addEventListener('click', () => this.close());
    win.querySelector('[data-tl="refresh"]').addEventListener('click', () => { void this.refresh(); });
    win.querySelector('[data-tl="mode-pill"]').addEventListener('click', () => {
      if (this.state.mesId !== null && this.runtime.getSnapshot(this.state.mesId)) {
        this.state.useSnapshot = !this.state.useSnapshot;
      } else {
        this.state.mesId = null;
        this.state.useSnapshot = false;
      }
      this.state.baselineTotal = null;
      void this.refresh();
    });
    win.querySelector('[data-tl="back-btn"]').addEventListener('click', () => this.goOverview());
    win.querySelector('[data-tl="search"]').addEventListener('input', (e) => {
      this.state.search = e.target.value || '';
      this.renderDetailList();
    });
    win.querySelector('[data-tl="heavy-btn"]').addEventListener('click', () => {
      this.state.heavyOnly = !this.state.heavyOnly;
      this.syncDetailButtons();
      this.renderDetailList();
    });
    win.querySelector('[data-tl="disabled-btn"]').addEventListener('click', () => {
      this.state.includeDisabled = !this.state.includeDisabled;
      this.syncDetailButtons();
      void this.refresh();
    });

    this.bindDragAndResize(win);
    document.body.appendChild(win);
    this.win = win;
    this.geom = this.loadSavedGeometry();
    this.applyClampedGeometry();
  }

  bindDragAndResize(win) {
    const header = win.querySelector('[data-tl="drag-handle"]');
    const resizer = win.querySelector('[data-tl="resize-handle"]');

    header.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      e.preventDefault();
      header.setPointerCapture(e.pointerId);
      const startX = e.clientX;
      const startY = e.clientY;
      const startLeft = this.geom.left;
      const startTop = this.geom.top;
      win.classList.add('is-dragging');

      const onMove = (ev) => {
        this.geom.left = startLeft + (ev.clientX - startX);
        this.geom.top = startTop + (ev.clientY - startY);
        this.applyClampedGeometry();
      };
      const onUp = () => {
        win.classList.remove('is-dragging');
        header.removeEventListener('pointermove', onMove);
        header.removeEventListener('pointerup', onUp);
        header.removeEventListener('pointercancel', onUp);
        this.saveGeometry();
      };
      header.addEventListener('pointermove', onMove);
      header.addEventListener('pointerup', onUp);
      header.addEventListener('pointercancel', onUp);
    });

    resizer.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      resizer.setPointerCapture(e.pointerId);
      const startX = e.clientX;
      const startY = e.clientY;
      const startW = this.geom.width;
      const startH = this.geom.height;
      win.classList.add('is-resizing');

      const onMove = (ev) => {
        this.geom.width = startW + (ev.clientX - startX);
        this.geom.height = startH + (ev.clientY - startY);
        this.applyClampedGeometry();
      };
      const onUp = () => {
        win.classList.remove('is-resizing');
        resizer.removeEventListener('pointermove', onMove);
        resizer.removeEventListener('pointerup', onUp);
        resizer.removeEventListener('pointercancel', onUp);
        this.saveGeometry();
      };
      resizer.addEventListener('pointermove', onMove);
      resizer.addEventListener('pointerup', onUp);
      resizer.addEventListener('pointercancel', onUp);
    });
  }

  enterCategory(catId) {
    this.state.detailCategory = catId;
    this.state.view = 'detail';
    this.state.expandedUid = null;
    this.syncViewTransition();
    this.syncDetailButtons();
    this.renderDetailHeader();
    this.renderDetailList();
  }

  goOverview() {
    this.state.view = 'overview';
    this.syncViewTransition();
    this.renderFigurine();
  }

  syncViewTransition() {
    if (!this.isOpen()) return;
    this.win.querySelector('[data-tl="view-overview"]').classList.toggle('is-hidden', this.state.view === 'detail');
    this.win.querySelector('[data-tl="view-detail"]').classList.toggle('is-active', this.state.view === 'detail');
  }

  syncDetailButtons() {
    if (!this.isOpen()) return;
    this.win.querySelector('[data-tl="heavy-btn"]')?.classList.toggle('is-active', this.state.heavyOnly);
    this.win.querySelector('[data-tl="disabled-btn"]')?.classList.toggle('is-active', this.state.includeDisabled);
  }

  async refresh() {
    if (!this.isOpen()) return;
    this.state.loading = true;
    this.renderHeader();
    const stage = this.win.querySelector('[data-tl="cat-stage"]');
    if (!this.state.report) {
      stage.innerHTML = `<div class="tl-empty"><i class="fa-solid fa-spinner fa-spin"></i> 正在召唤 3D 像素咪…</div>`;
    }

    try {
      const snapshot = (this.state.useSnapshot && this.state.mesId !== null)
        ? this.runtime.getSnapshot(this.state.mesId)
        : null;

      const report = await collectBreakdown({
        snapshot,
        mesId: this.state.mesId,
        includeDisabled: this.state.includeDisabled,
        mutedExtensions: this.runtime.mutedExtensions,
      });

      this.state.report = report;
      if (this.state.baselineTotal === null) {
        this.state.baselineTotal = report.estimatedTotal;
      }
    } catch (err) {
      console.error('[TokenLens] collectBreakdown failed:', err);
      stage.innerHTML = `<div class="tl-empty tl-error">分析失败：${esc(err?.message || err)}</div>`;
    } finally {
      this.state.loading = false;
      if (this.isOpen() && this.state.report) {
        this.renderAll();
      }
    }
  }

  renderAll() {
    this.renderHeader();
    this.renderBudget();
    this.syncViewTransition();
    if (this.state.view === 'overview') this.renderFigurine();
    if (this.state.view === 'detail') {
      this.renderDetailHeader();
      this.renderDetailList();
    }
  }

  renderHeader() {
    if (!this.isOpen()) return;
    const pill = this.win.querySelector('[data-tl="mode-pill"]');
    const hasSnap = this.state.mesId !== null && Boolean(this.runtime.getSnapshot(this.state.mesId));
    if (this.state.useSnapshot && hasSnap) pill.textContent = `#${this.state.mesId}楼 实发`;
    else if (this.state.mesId !== null) pill.textContent = `#${this.state.mesId}楼 推算`;
    else pill.textContent = '实时待发';
  }

  renderBudget() {
    const r = this.state.report;
    if (!r || !this.isOpen()) return;
    const el = this.win.querySelector('[data-tl="budget"]');
    const maxCtx = r.maxContext || 0;
    const pct = maxCtx > 0 ? Math.min(100, (r.totalTokens / maxCtx) * 100) : 0;
    const health = pct >= 90 ? 'tl-danger' : pct >= 75 ? 'tl-warn' : 'tl-ok';
    const saved = (this.state.baselineTotal ?? r.estimatedTotal) - r.estimatedTotal;

    const deltaHtml = saved !== 0
      ? `<span class="tl-delta-pill ${saved > 0 ? 'is-saved' : 'is-added'}">${saved > 0 ? `已省 -${fmtShort(saved)}` : `+${fmtShort(-saved)}`}</span>`
      : '';

    el.innerHTML = `
      <div class="tl-budget-row">
        <div class="tl-total-left">
          <span class="tl-total-num ${health}">${fmtNum(r.totalTokens)}</span>
          <span class="tl-ctx-ratio">${maxCtx > 0 ? `/ ${fmtNum(maxCtx)} (${pct.toFixed(1)}%)` : 'tokens'}</span>
        </div>
        ${deltaHtml}
      </div>
      ${maxCtx > 0 ? `<div class="tl-ctx-track"><div class="tl-ctx-fill ${health}" style="width:${pct.toFixed(1)}%"></div></div>` : ''}
    `;
  }

  renderFigurine() {
    const r = this.state.report;
    if (!r || !this.isOpen()) return;
    this._cleanupFigurine?.();
    this._cleanupFigurine = null;

    const stage = this.win.querySelector('[data-tl="cat-stage"]');
    const footer = this.win.querySelector('[data-tl="overview-footer"]');

    stage.innerHTML = buildCatFigurineHTML({
      totals: r.totals,
      totalTokens: r.totalTokens,
      maxContext: r.maxContext,
      categoryMeta: CATEGORY_META,
    });
    this._cleanupFigurine = bindStageWithNaidan(
      stage,
      (cat) => this.enterCategory(cat),
      bindCatFigurineInteractions,
      () => this.renderFigurine(),
    );

    const denom = Math.max(1, r.estimatedTotal);
    const cats = Object.values(CATEGORY_META);
    const barHtml = cats.map(c => {
      const w = ((r.totals[c.id] || 0) / denom) * 100;
      if (w <= 0) return '';
      return `<div class="tl-bar-seg" data-tl-jump-cat="${c.id}" style="width:${w.toFixed(2)}%;background:${c.color}" title="${c.label}：${fmtNum(r.totals[c.id])} t (${w.toFixed(1)}%)"></div>`;
    }).join('');

    const heaviest = [...r.items]
      .filter(i => i.enabled && !i.isAuxiliary && i.tokens > 0)
      .sort((a, b) => b.tokens - a.tokens)[0];

    footer.innerHTML = `
      <div class="tl-stacked-bar">${barHtml}</div>
      <button type="button" class="tl-all-btn" data-tl="open-all">
        <div class="tl-all-btn-left">
          <i class="fa-solid fa-fire" style="color:#f59e0b"></i>
          <strong>全部大户总榜</strong>
          ${heaviest ? `<span class="tl-all-btn-top">Top1: ${esc(heaviest.title)} (${fmtShort(heaviest.tokens)})</span>` : ''}
        </div>
        <i class="fa-solid fa-chevron-right" style="opacity:.6"></i>
      </button>
    `;

    footer.querySelectorAll('[data-tl-jump-cat]').forEach(seg => {
      seg.addEventListener('click', () => this.enterCategory(seg.dataset.tlJumpCat));
    });
    footer.querySelector('[data-tl="open-all"]').addEventListener('click', () => this.enterCategory('all'));
  }

  renderDetailHeader() {
    const r = this.state.report;
    if (!r || !this.isOpen()) return;
    const catId = this.state.detailCategory;
    const meta = catId === 'all' ? ALL_CARD_META : CATEGORY_META[catId];
    const subtotal = catId === 'all' ? r.estimatedTotal : (r.totals[catId] || 0);
    const el = this.win.querySelector('[data-tl="detail-heading"]');
    el.innerHTML = `
      <span class="tl-cat-dot" style="background:${meta.color}"></span>
      <span>${meta.label}</span>
      <span class="tl-ctx-ratio">${fmtNum(subtotal)} t</span>
    `;
  }

  renderDetailList() {
    const r = this.state.report;
    if (!r || !this.isOpen()) return;
    const listEl = this.win.querySelector('[data-tl="list"]');
    const q = this.state.search.trim().toLowerCase();
    const catId = this.state.detailCategory;

    let items = r.items.filter(item => {
      if (catId !== 'all' && item.category !== catId) return false;
      if (this.state.heavyOnly && (item.isAuxiliary || item.tokens < 500)) return false;
      if (q) {
        const hay = `${item.title}\n${item.subtitle}\n${item.rawContent}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    items = [...items].sort((a, b) => {
      if (Boolean(a.isAuxiliary) !== Boolean(b.isAuxiliary)) return a.isAuxiliary ? 1 : -1;
      return b.tokens - a.tokens;
    });

    if (!items.length) {
      listEl.innerHTML = `<div class="tl-empty">当前部位没有符合条件的条目</div>`;
      return;
    }

    const totalDenom = Math.max(1, r.estimatedTotal);
    const auditHtml = this.buildRegexAuditHTML(r.regexAudit, catId) + this.buildInjectionAuditHTML(r.injectionAudit, catId);

    listEl.innerHTML = auditHtml + items.map(item => {
      const cat = CATEGORY_META[item.category] || CATEGORY_META.injection;
      const pct = ((item.tokens / totalDenom) * 100).toFixed(1);
      const isExpanded = this.state.expandedUid === item.uid;
      const isBusy = this.state.busyUids.has(item.uid);

      const toggleHtml = item.toggleable ? `
        <label class="tl-switch" title="${item.enabled ? '关闭此条目' : '开启此条目'}">
          <input type="checkbox" data-tl-toggle="${esc(item.uid)}" ${item.enabled ? 'checked' : ''} ${isBusy ? 'disabled' : ''} />
          <span class="tl-slider"></span>
        </label>
      ` : '';

      const canEdit = item.editable || Boolean(item.rawContent);
      const editSvg = item.editable
        ? '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z"/></svg>'
        : '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.5 6.5S2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="2.8"/></svg>';
      const jumpSvg = '<svg width="13.5" height="13.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17 17 7"/><path d="M9 7h8v8"/></svg>';
      const editBtnHtml = canEdit ? `
        <button type="button" class="tl-icon-btn tl-action-btn ${isExpanded ? 'is-active' : ''}" data-tl-expand="${esc(item.uid)}" title="${item.editable ? '原地编辑' : '查看原文'}">
          ${editSvg}
        </button>
      ` : '';

      const jumpBtnHtml = item.jumpable ? `
        <button type="button" class="tl-icon-btn tl-action-btn tl-action-jump" data-tl-jump="${esc(item.uid)}" title="跳转原生位置">
          ${jumpSvg}
        </button>
      ` : '';

      const draftVal = this.state.drafts.has(item.uid) ? this.state.drafts.get(item.uid) : item.rawContent;
      const isFilteredFloor = item.subType === 'chat_message' && item.meta?.savedTokens > 0;
      const showFloorDiff = isExpanded && isFilteredFloor && this.state.expandedFloorMode === 'diff';
      const statNote = isFilteredFloor
        ? `实发 ${fmtNum(item.tokens)} t（原文 ${fmtNum(item.meta.rawTokens)} t · 正则已省 -${fmtNum(item.meta.savedTokens)} t）`
        : `原占 ${fmtNum(item.tokens)} t · ${draftVal.length} 字`;
      const floorModeTabs = isFilteredFloor ? `
        <div class="tl-seg-tabs">
          <button type="button" class="tl-seg-tab ${!showFloorDiff ? 'is-active' : ''}" data-tl-floor-mode="sent">实发正文</button>
          <button type="button" class="tl-seg-tab ${showFloorDiff ? 'is-active' : ''}" data-tl-floor-mode="diff">被删内容对比</button>
        </div>
      ` : '';
      const injLeakBadge = item.meta?.leaks?.length
        ? `<span class="tl-leak-inline-tag" title="该扩展注入仍含未排除标签">含残留标签 ${fmtShort(item.meta.leaks.reduce((s, l) => s + l.tokens, 0))}t</span>`
        : '';
      const matchedRegexChips = item.subType === 'chat_message' && item.meta?.matchedRegexes?.length
        ? `<div class="tl-rx-chip-row">${item.meta.matchedRegexes.slice(0, 3).map(rx =>
            `<button type="button" class="tl-rx-chip" data-tl-jump-rx-id="${esc(rx.id)}" data-tl-jump-rx-name="${esc(rx.name)}" title="点击跳转到正则「${esc(rx.name)}」（${rx.scope} · 命中 ${rx.matchCount} 处，删约 ${fmtNum(rx.removedChars)} 字）"><i class="fa-solid fa-wand-sparkles"></i><span>${esc(rx.name)}</span></button>`,
          ).join('')}${item.meta.matchedRegexes.length > 3 ? `<span class="tl-rx-more">+${item.meta.matchedRegexes.length - 3}</span>` : ''}</div>`
        : '';
      const editorBody = showFloorDiff
        ? `<div class="tl-diff-box">${renderStrippedDiffHtml(item.meta.originalRaw, item.rawContent, 'diff')}</div>`
        : `<textarea class="tl-textarea" data-tl-textarea="${esc(item.uid)}" ${item.editable ? '' : 'readonly'} rows="5">${esc(draftVal)}</textarea>`;
      const editorHtml = isExpanded ? `
        <div class="tl-editor">
          ${floorModeTabs}
          ${editorBody}
          <div class="tl-editor-bar">
            <span class="tl-editor-stat" data-tl-editor-stat="${esc(item.uid)}">${statNote}</span>
            <div class="tl-editor-actions">
              <button type="button" class="tl-btn" data-tl-copy="${esc(item.uid)}"><i class="fa-regular fa-copy"></i><span>复制</span></button>
              ${item.editable ? `
                <button type="button" class="tl-btn" data-tl-revert="${esc(item.uid)}">还原</button>
                <button type="button" class="tl-btn tl-btn-primary" data-tl-save="${esc(item.uid)}" ${isBusy ? 'disabled' : ''}>保存</button>
              ` : ''}
            </div>
          </div>
        </div>
      ` : '';

      return `
        <div class="tl-card ${item.enabled ? '' : 'is-disabled'}" data-tl-card="${esc(item.uid)}">
          <div class="tl-card-main">
            <div class="tl-card-info">
              <div class="tl-card-title-row">
                <span class="tl-cat-dot" style="background:${cat.color}"></span>
                <span class="tl-card-title" title="${esc(item.title)}">${esc(item.title)}</span>
                ${injLeakBadge}
              </div>
              <div class="tl-card-sub" title="${esc(item.subtitle)}">${esc(item.subtitle)}</div>
              ${matchedRegexChips}
            </div>
            <div class="tl-card-right">
              ${item.isAuxiliary
                ? `<div class="tl-item-tokens"><span class="tl-aux-tag">脚本</span></div>`
                : `<div class="tl-item-tokens"><strong>${fmtShort(item.tokens)}</strong><small>${pct}%</small></div>`}
              <div class="tl-card-actions">
                ${toggleHtml}
                ${editBtnHtml}
                ${jumpBtnHtml}
              </div>
            </div>
          </div>
          ${editorHtml}
        </div>
      `;
    }).join('');

    this.bindDetailEvents(items);
  }

  buildRegexAuditHTML(audit, catId) {
    if (!audit || (catId !== 'history' && catId !== 'all')) return '';
    if (catId === 'all' && !audit.leaks?.length && !audit.suspiciousScripts?.length && !this.state.lastCreatedRegex) return '';

    const parts = [];
    if (audit.totalSavedTokens > 0) {
      const showBtn = audit.filteredSamples?.length
        ? `<button type="button" class="tl-btn tl-audit-btn ${this.state.showFilteredDrawer ? 'is-active' : ''}" data-tl-toggle-filtered><i class="fa-solid fa-eye"></i><span>${this.state.showFilteredDrawer ? '收起拦截' : '看拦截了啥'}</span></button>`
        : '';
      parts.push(`
        <div class="tl-audit-head-row">
          <div class="tl-audit-row tl-audit-ok">
            <i class="fa-solid fa-shield-halved"></i>
            <span>后端正则已生效：拦截 ${audit.filteredFloors} 楼，实发已省 <strong>-${fmtNum(audit.totalSavedTokens)} t</strong></span>
          </div>
          <div class="tl-audit-head-actions">
            ${showBtn}
            <button type="button" class="tl-btn tl-audit-btn ${this.state.showLearnerBox ? 'is-active' : ''}" data-tl-toggle-learner title="点选或划选不想发给 AI（或只想发给 AI）的段落，自动学习生成正则">
              <i class="fa-solid fa-wand-magic-sparkles"></i><span>框选学习</span>
            </button>
            <button type="button" class="tl-btn tl-audit-btn ${this.state.showCustomRegexBox ? 'is-active' : ''}" data-tl-toggle-custom-rx title="自由添加要屏蔽的标签名或正则表达式（自动合并进同一条正则）">
              <i class="fa-solid fa-plus"></i><span>自定义</span>
            </button>
            <button type="button" class="tl-icon-btn tl-audit-jump" data-tl-jump-regex title="跳转到酒馆正则表达式面板查看是否落实">
              <i class="fa-solid fa-arrow-up-right-from-square"></i>
            </button>
          </div>
        </div>
      `);

      if (this.state.showFilteredDrawer && audit.filteredSamples?.length) {
        const sIdx = Math.min(this.state.filteredSampleIdx, audit.filteredSamples.length - 1);
        const sample = audit.filteredSamples[sIdx];
        const floorPills = audit.filteredSamples.map((s, i) => `
          <button type="button" class="tl-floor-pill ${i === sIdx ? 'is-active' : ''}" data-tl-filtered-idx="${i}">
            #${s.mesId}楼 (-${fmtShort(s.savedTokens)})
          </button>
        `).join('');
        const sampleRegexRow = sample.matchedRegexes?.length
          ? `<div class="tl-rx-chip-row tl-rx-drawer-row"><span class="tl-rx-label">本楼触发正则 (${sample.matchedRegexes.length})：</span>${sample.matchedRegexes.map(rx =>
              `<button type="button" class="tl-rx-chip" data-tl-jump-rx-id="${esc(rx.id)}" data-tl-jump-rx-name="${esc(rx.name)}" title="点击跳转到「${esc(rx.name)}」（${rx.scope} · 命中 ${rx.matchCount} 处，删约 ${fmtNum(rx.removedChars)} 字）"><i class="fa-solid fa-wand-sparkles"></i><span>${esc(rx.name)}</span></button>`,
            ).join('')}</div>`
          : '';
        parts.push(`
          <div class="tl-preview-drawer">
            <div class="tl-preview-bar">
              <div class="tl-floor-pills">${floorPills}</div>
              <div class="tl-seg-tabs">
                <button type="button" class="tl-seg-tab ${this.state.filteredMode === 'diff' ? 'is-active' : ''}" data-tl-filtered-mode="diff">被删高亮</button>
                <button type="button" class="tl-seg-tab ${this.state.filteredMode === 'after' ? 'is-active' : ''}" data-tl-filtered-mode="after">实发干净文</button>
              </div>
            </div>
            ${sampleRegexRow}
            <div class="tl-diff-box">${renderStrippedDiffHtml(sample.rawText, sample.sentText, this.state.filteredMode)}</div>
            <div class="tl-preview-foot">
              <span>#${sample.mesId}楼 · 原文 ${fmtNum(sample.rawTokens)} t → 实发 <strong>${fmtNum(sample.sentTokens)} t</strong>（已省 -${fmtNum(sample.savedTokens)} t）</span>
            </div>
          </div>
        `);
      }
    } else if (catId === 'history') {
      parts.push(`
        <div class="tl-audit-head-row">
          <div class="tl-audit-row tl-audit-info">
            <i class="fa-solid fa-circle-info"></i>
            <span>${audit.engineAvailable ? '当前楼层暂无被「仅影响后端提示词」正则过滤掉的内容' : '未检测到酒馆正则引擎，当前按原始聊天正文估算'}</span>
          </div>
          <div class="tl-audit-head-actions">
            <button type="button" class="tl-btn tl-audit-btn ${this.state.showLearnerBox ? 'is-active' : ''}" data-tl-toggle-learner title="点选或划选不想发给 AI（或只想发给 AI）的段落，自动学习生成正则">
              <i class="fa-solid fa-wand-magic-sparkles"></i><span>框选学习</span>
            </button>
            <button type="button" class="tl-btn tl-audit-btn ${this.state.showCustomRegexBox ? 'is-active' : ''}" data-tl-toggle-custom-rx title="自由添加要屏蔽的标签名或正则表达式（自动合并进同一条正则）">
              <i class="fa-solid fa-plus"></i><span>自定义</span>
            </button>
            <button type="button" class="tl-icon-btn tl-audit-jump" data-tl-jump-regex title="跳转到酒馆正则表达式面板">
              <i class="fa-solid fa-arrow-up-right-from-square"></i>
            </button>
          </div>
        </div>
      `);
    }

    // Unified merged rules chips (all TokenLens rules live in ONE ST regex + dual-guard!)
    const mergedRules = getMergedRegexRules();
    if (mergedRules.length) {
      parts.push(`
        <div class="tl-rx-chip-row tl-merged-row">
          <span class="tl-rx-label" title="以下规则已启用酒馆原生正则 + 发送前双保险过滤">生效规则(${mergedRules.length})：</span>
          ${mergedRules.map(r => `
            <span class="tl-merged-chip ${r.mode === 'include' ? 'is-include' : ''}">
              <span>${esc(r.label)}</span>
              <button type="button" data-tl-rm-merged="${esc(r.id)}" title="移出此规则">×</button>
            </span>
          `).join('')}
          <button type="button" class="tl-floor-pill" data-tl-clear-merged title="彻底删除 TokenLens 创建的屏蔽正则并恢复">全部清空</button>
        </div>
      `);
    }

    // Smart Pattern Learner Panel (tap blocks or drag-select text -> auto-learn head/tail regex!)
    if (this.state.showLearnerBox) {
      const histItems = (this.state.report?.items || [])
        .filter(i => i.subType === 'chat_message' && (i.resolvedContent || i.rawContent))
        .slice()
        .sort((a, b) => (b.meta?.mesId ?? 0) - (a.meta?.mesId ?? 0));
      const pickList = histItems.slice(0, 8);
      const fIdx = Math.min(this.state.learnerFloorIdx, Math.max(0, pickList.length - 1));
      const activeFloor = pickList[fIdx] || null;
      const floorText = activeFloor ? String(activeFloor.resolvedContent || activeFloor.rawContent || '') : '';
      const blocks = splitMessageIntoBlocks(floorText);
      const selSet = new Set(this.state.learnerSelectedBlocks);

      const candidateRule = buildRuleFromBoundaries({
        head: this.state.learnerHead,
        tail: this.state.learnerTail,
        mode: this.state.learnerMode,
        stripDivider: this.state.learnerStripDivider,
      });

      let learnerPreviewHtml = '';
      if (candidateRule && histItems.length) {
        let hitFloors = 0;
        let savedChars = 0;
        let firstBefore = null;
        let firstAfter = null;
        let firstTitle = '';
        for (const h of histItems) {
          const src = String(h.resolvedContent || h.rawContent || '');
          const res = applyTokenLensRulesToText(src, [candidateRule]);
          if (res.changed) {
            hitFloors++;
            savedChars += Math.max(0, src.length - res.text.length);
            if (firstBefore === null) {
              firstBefore = src;
              firstAfter = res.text;
              firstTitle = h.title;
            }
          }
        }
        const approxSavedTokens = Math.round(savedChars * 0.65);
        learnerPreviewHtml = firstBefore !== null
          ? `
            <div class="tl-preview-bar">
              <span class="tl-rx-label">全聊天命中 <strong>${hitFloors}</strong> 楼 · 约省 <strong>${fmtNum(approxSavedTokens)} t</strong>（示例：${esc(firstTitle)}）</span>
              <div class="tl-seg-tabs">
                <button type="button" class="tl-seg-tab ${this.state.learnerPreviewMode === 'diff' ? 'is-active' : ''}" data-tl-learn-pmode="diff">被删高亮</button>
                <button type="button" class="tl-seg-tab ${this.state.learnerPreviewMode === 'after' ? 'is-active' : ''}" data-tl-learn-pmode="after">实发干净文</button>
              </div>
            </div>
            <div class="tl-diff-box">${renderStrippedDiffHtml(firstBefore, firstAfter, this.state.learnerPreviewMode)}</div>
          `
          : `<div class="tl-diff-ctx">当前聊天实发内容暂未命中 <code>${esc(candidateRule.findRegex)}</code>（请微调开头/结尾特征，或直接保存供后续新楼层生效）</div>`;
      }

      const floorPillsHtml = pickList.map((h, i) => `
        <button type="button" class="tl-floor-pill ${i === fIdx ? 'is-active' : ''}" data-tl-learn-floor="${i}">
          #${h.meta?.mesId ?? i}楼${i === 0 ? '·最新' : ''} (${fmtShort(h.tokens)})
        </button>
      `).join('');

      const blocksHtml = blocks.length
        ? blocks.map(b => {
            const isSel = selSet.has(b.index);
            if (b.wrapperTag) {
              return `
                <div class="tl-learn-block tl-learn-wrapper ${isSel ? 'is-selected' : ''}" data-tl-learn-block="${b.index}">
                  <span class="tl-learn-div-tag">整块 &lt;${esc(b.wrapperTag)}&gt;</span>
                  <span class="tl-learn-block-txt">点此选中整段 &lt;${esc(b.wrapperTag)}&gt;…&lt;/${esc(b.wrapperTag)}&gt;（共 ${fmtNum(b.text.length)} 字，内部已展开在下方）</span>
                </div>
              `;
            }
            const previewText = b.text.length > 520 ? `${b.text.slice(0, 320)} … ${b.text.slice(-160)}` : b.text;
            const badge = b.isDivider
              ? '<span class="tl-learn-div-tag">分隔线</span>'
              : b.insideTag
                ? `<span class="tl-learn-div-tag">&lt;${esc(b.insideTag)}&gt; 内</span>`
                : '';
            return `
              <div class="tl-learn-block ${isSel ? 'is-selected' : ''} ${b.isDivider ? 'is-divider' : ''}" data-tl-learn-block="${b.index}">
                ${badge}
                <span class="tl-learn-block-txt">${esc(previewText)}</span>
              </div>
            `;
          }).join('')
        : '<div class="tl-diff-ctx">当前楼层暂无可框选的实发内容</div>';

      parts.push(`
        <div class="tl-preview-drawer tl-learner-box">
          <div class="tl-learn-top">
            <div class="tl-seg-tabs">
              <button type="button" class="tl-seg-tab ${this.state.learnerMode === 'exclude' ? 'is-active' : ''}" data-tl-learn-mode="exclude">不发选中块</button>
              <button type="button" class="tl-seg-tab ${this.state.learnerMode === 'include' ? 'is-active' : ''}" data-tl-learn-mode="include">仅发选中块</button>
            </div>
            <div class="tl-learn-tools">
              <button type="button" class="tl-floor-pill" data-tl-learn-grab title="提取你在下方文字中手动拖选/长按划选的片段">提取划选</button>
              <button type="button" class="tl-floor-pill" data-tl-learn-add-sample title="再选一段同类块对比，自动求最长公共首尾">加对比(${this.state.learnerSamples.length})</button>
              <button type="button" class="tl-floor-pill" data-tl-learn-reset title="清空当前选区与样本">重选</button>
            </div>
          </div>
          <div class="tl-floor-pills">${floorPillsHtml}</div>
          <div class="tl-learn-hint">此处<strong>仅展示该楼实际会发给 AI 的内容</strong>（若「最新楼」仍看到已排除标签，通常是你的正则设了<code>最小深度≥1</code>，切到上一楼即可验证）；点任意段落即可选中</div>
          <div class="tl-learn-blocks" data-tl-learn-blocks>${blocksHtml}</div>
          <div class="tl-learn-inputs">
            <label class="tl-learn-field">
              <span>开头特征</span>
              <input type="text" class="tl-search" data-tl-learn-head value="${esc(this.state.learnerHead)}" placeholder="例：▧VOICE_NOTE:" />
            </label>
            <label class="tl-learn-field">
              <span>结尾特征</span>
              <input type="text" class="tl-search" data-tl-learn-tail value="${esc(this.state.learnerTail)}" placeholder="例：▧VOICE_NOTE▧" />
            </label>
          </div>
          ${this.state.learnerMode === 'exclude' ? `
            <label class="tl-learn-check">
              <input type="checkbox" data-tl-learn-divider ${this.state.learnerStripDivider ? 'checked' : ''} />
              <span>顺便清理紧邻的分隔线（如 <code>┄</code> / <code>───</code>）与多余空行</span>
            </label>
          ` : `
            <div class="tl-learn-hint">白名单模式：仅将匹配块发给 AI；若某楼没有匹配块，则自动保留原楼防止发空。</div>
          `}
          ${candidateRule ? `<div class="tl-learn-regex-line"><span>生成正则：</span><code>${esc(candidateRule.findRegex)}</code></div>` : ''}
          ${learnerPreviewHtml}
          <div class="tl-learn-actions">
            <button type="button" class="tl-btn tl-btn-primary tl-leak-btn" data-tl-learn-apply ${candidateRule ? '' : 'disabled'}>
              <i class="fa-solid fa-shield-halved"></i><span>${this.state.learnerMode === 'include' ? '保存白名单（双保险生效）' : '保存屏蔽规则（双保险必生效）'}</span>
            </button>
          </div>
        </div>
      `);
    }

    // Custom tag / regex builder with live preview
    if (this.state.showCustomRegexBox) {
      const parsed = normalizeCustomRuleInput(this.state.customRegexInput);
      let customPreviewHtml = '';
      if (parsed) {
        const histItems = (this.state.report?.items || []).filter(i => i.subType === 'chat_message' && i.rawContent);
        const re = parseRegexLiteral(parsed.findRegex);
        let hitFloors = 0;
        let firstHit = null;
        if (re) {
          for (const h of histItems) {
            re.lastIndex = 0;
            if (re.test(h.rawContent)) {
              hitFloors++;
              if (!firstHit) firstHit = h;
            }
          }
        }
        customPreviewHtml = firstHit
          ? `
            <div class="tl-preview-bar">
              <span class="tl-rx-label">已命中 ${hitFloors} 楼（示例：${esc(firstHit.title)}）</span>
              <div class="tl-seg-tabs">
                <button type="button" class="tl-seg-tab ${this.state.customRegexMode === 'diff' ? 'is-active' : ''}" data-tl-custom-mode="diff">高亮删减</button>
                <button type="button" class="tl-seg-tab ${this.state.customRegexMode === 'after' ? 'is-active' : ''}" data-tl-custom-mode="after">过滤后</button>
              </div>
            </div>
            <div class="tl-diff-box">${renderRegexPreviewHtml(firstHit.rawContent, parsed.findRegex, this.state.customRegexMode)}</div>
          `
          : `<div class="tl-diff-ctx">当前聊天实发正文中暂未匹配到 <code>${esc(parsed.findRegex)}</code>（仍可保存以便后续新楼层生效）</div>`;
      } else if (this.state.customRegexInput.trim()) {
        customPreviewHtml = `<div class="tl-audit-warn">正则语法无效，请检查括号或转义符</div>`;
      }
      const quickPresets = [
        { name: '<!-- 注释 -->', val: '/<!--[\\s\\S]*?-->/g' },
        { name: '<-! 注释 >', val: '/<-![\\s\\S]*?>/g' },
        { name: '<!- 注释 ->', val: '/<!-[\\s\\S]*?->/g' },
        { name: '<thinking>', val: '/<think(?:ing)?\\b[\\s\\S]*?<\\/think(?:ing)?>/gi' },
        { name: '<details>', val: '/<details\\b[\\s\\S]*?<\\/details>/gi' },
        { name: '<image>', val: '/<image\\b[\\s\\S]*?<\\/image>/gi' },
        { name: '【OOC】', val: '/【OOC[\\s\\S]*?】/gi' },
      ];
      parts.push(`
        <div class="tl-preview-drawer tl-custom-rx-box">
          <div class="tl-custom-rx-row">
            <input type="text" class="tl-search" data-tl-custom-rx-input value="${esc(this.state.customRegexInput)}" placeholder="输入标签名(如 mise-en-scene) 或点下方模板" />
            <button type="button" class="tl-btn tl-btn-primary tl-leak-btn" data-tl-apply-custom-rx ${parsed ? '' : 'disabled'}>
              <i class="fa-solid fa-plus"></i><span>合并屏蔽</span>
            </button>
          </div>
          <div class="tl-rx-chip-row">
            <span class="tl-rx-label">常用模板：</span>
            ${quickPresets.map(p => `<button type="button" class="tl-floor-pill" data-tl-preset-rx="${esc(p.val)}">${esc(p.name)}</button>`).join('')}
          </div>
          ${customPreviewHtml}
        </div>
      `);
    }

    if (this.state.lastCreatedRegex) {
      parts.push(`
        <div class="tl-created-banner">
          <span><i class="fa-solid fa-circle-check"></i> 已写入「${esc(this.state.lastCreatedRegex.scriptName)}」</span>
          <button type="button" class="tl-btn tl-audit-btn" data-tl-jump-created-regex>
            <i class="fa-solid fa-arrow-up-right-from-square"></i><span>去正则确认</span>
          </button>
        </div>
      `);
    }

    for (const bad of (audit.suspiciousScripts || [])) {
      parts.push(`
        <div class="tl-audit-row tl-audit-warn">
          <i class="fa-solid fa-triangle-exclamation"></i>
          <span>正则「${esc(bad.name)}」可能失效：${esc(bad.reason)}</span>
        </div>
      `);
    }

    if (audit.leaks?.length) {
      const leakRows = audit.leaks.map((l, idx) => {
        const isPreviewing = this.state.previewLeakId === l.id;
        let previewHtml = '';
        if (isPreviewing && l.samples?.length) {
          const sIdx = Math.min(this.state.previewSampleIdx, l.samples.length - 1);
          const sample = l.samples[sIdx];
          const re = parseRegexLiteral(l.findRegex);
          const afterStr = re ? sample.sentText.replace(re, '') : sample.sentText;
          const ratio = sample.sentText.length ? (afterStr.length / sample.sentText.length) : 1;
          const estAfter = Math.max(0, Math.round(sample.sentTokens * ratio));
          const estSaved = Math.max(0, sample.sentTokens - estAfter);
          const floorPills = l.samples.map((s, i) => `
            <button type="button" class="tl-floor-pill ${i === sIdx ? 'is-active' : ''}" data-tl-preview-idx="${i}">
              #${s.mesId}楼 (${s.matchCount}处)
            </button>
          `).join('');
          previewHtml = `
            <div class="tl-preview-drawer">
              <div class="tl-preview-bar">
                <div class="tl-floor-pills">${floorPills}</div>
                <div class="tl-seg-tabs">
                  <button type="button" class="tl-seg-tab ${this.state.previewMode === 'diff' ? 'is-active' : ''}" data-tl-preview-mode="diff">高亮删减</button>
                  <button type="button" class="tl-seg-tab ${this.state.previewMode === 'after' ? 'is-active' : ''}" data-tl-preview-mode="after">过滤后正文</button>
                </div>
              </div>
              <div class="tl-diff-box">${renderRegexPreviewHtml(sample.sentText, l.findRegex, this.state.previewMode)}</div>
              <div class="tl-preview-foot">
                <span>#${sample.mesId}楼：${fmtNum(sample.sentTokens)} t → 约 <strong>${fmtNum(estAfter)} t</strong>（省 ${fmtNum(estSaved)} t）</span>
                <button type="button" class="tl-btn tl-btn-primary tl-leak-btn" data-tl-create-regex="${idx}">
                  <i class="fa-solid fa-check"></i><span>确认不发给AI</span>
                </button>
              </div>
            </div>
          `;
        }
        return `
          <div class="tl-leak-block">
            <div class="tl-leak-row">
              <div class="tl-leak-info">
                <span class="tl-leak-badge">仍在发送</span>
                <strong>${esc(l.label)}</strong>
                <span class="tl-leak-meta">${l.floorCount} 楼 · 约 ${fmtShort(l.tokens)} t</span>
              </div>
              <div class="tl-leak-actions">
                <button type="button" class="tl-btn tl-audit-btn ${isPreviewing ? 'is-active' : ''}" data-tl-preview-leak="${esc(l.id)}" title="预览使用该正则前后的正文效果">
                  <i class="fa-solid fa-eye"></i><span>${isPreviewing ? '收起' : '对比'}</span>
                </button>
                <button type="button" class="tl-btn tl-btn-primary tl-leak-btn" data-tl-create-regex="${idx}" title="创建「仅影响后端提示词」全局正则：自己能看但不发给 AI">
                  <i class="fa-solid fa-wand-magic-sparkles"></i><span>不发给AI</span>
                </button>
              </div>
            </div>
            ${previewHtml}
          </div>
        `;
      }).join('');
      parts.push(`<div class="tl-leak-list">${leakRows}</div>`);
    }

    return `<div class="tl-audit-card">${parts.join('')}</div>`;
  }

  buildInjectionAuditHTML(injAudit, catId) {
    if (!injAudit || !injAudit.affectedCount || (catId !== 'injection' && catId !== 'all')) return '';
    const scrubbed = this.runtime.scrubbedExtensions || {};
    const rows = injAudit.findings.map(f => {
      const tags = f.leaks.map(l => `${esc(l.label)} (${fmtShort(l.tokens)}t)`).join('、');
      const isScrubbed = Boolean(f.extKey && scrubbed[f.extKey]);
      const scrubBtn = f.extKey
        ? `<button type="button" class="tl-btn ${isScrubbed ? 'tl-audit-btn is-active' : 'tl-btn-primary tl-leak-btn'}" data-tl-scrub-ext="${esc(f.extKey)}" title="${isScrubbed ? '点击关闭自动清洗' : '保留插件正文，发送前自动剥离残留脏标签'}"><i class="fa-solid fa-broom"></i><span>${isScrubbed ? '已自动清洗' : '自动清洗'}</span></button>`
        : '';
      return `
        <div class="tl-leak-row">
          <div class="tl-leak-info">
            <span class="tl-leak-badge">注入残留</span>
            <strong>${esc(f.title)}</strong>
            <span class="tl-leak-meta">含 ${tags}</span>
          </div>
          <div class="tl-leak-actions">
            <button type="button" class="tl-btn tl-audit-btn" data-tl-focus-uid="${esc(f.uid)}" title="展开查看该插件注入内容">
              <i class="fa-solid fa-eye"></i><span>查看</span>
            </button>
            ${scrubBtn}
          </div>
        </div>
      `;
    }).join('');
    return `
      <div class="tl-audit-card tl-inj-audit">
        <div class="tl-audit-row tl-audit-warn">
          <i class="fa-solid fa-plug-circle-exclamation"></i>
          <span>监控到 <strong>${injAudit.affectedCount}</strong> 个插件/脚本注入仍含未排除标签，共占约 <strong>${fmtNum(injAudit.totalLeakTokens)} t</strong>（可点「自动清洗」仅剥离脏标签，或拨下方开关静音）</span>
        </div>
        <div class="tl-leak-list">${rows}</div>
      </div>
    `;
  }

  bindDetailEvents(items) {
    const byUid = new Map(items.map(i => [i.uid, i]));
    const listEl = this.win.querySelector('[data-tl="list"]');

    // Jump to native/reordered Regex panel
    listEl.querySelectorAll('[data-tl-jump-regex]').forEach(btn => {
      btn.addEventListener('click', () => {
        void jumpToRegexPanel(this.state.lastCreatedRegex || {}, () => this.close());
      });
    });
    listEl.querySelectorAll('[data-tl-jump-created-regex]').forEach(btn => {
      btn.addEventListener('click', () => {
        const target = this.state.lastCreatedRegex || {};
        void jumpToRegexPanel({ scriptId: target.id, scriptName: target.scriptName }, () => this.close());
      });
    });
    listEl.querySelectorAll('[data-tl-jump-rx-name]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        void jumpToRegexPanel(
          { scriptId: btn.dataset.tlJumpRxId || '', scriptName: btn.dataset.tlJumpRxName || '' },
          () => this.close(),
        );
      });
    });

    // Toggle "what was already stripped" drawer
    listEl.querySelectorAll('[data-tl-toggle-filtered]').forEach(btn => {
      btn.addEventListener('click', () => {
        this.state.showFilteredDrawer = !this.state.showFilteredDrawer;
        this.state.filteredSampleIdx = 0;
        this.renderDetailList();
      });
    });
    listEl.querySelectorAll('[data-tl-filtered-idx]').forEach(btn => {
      btn.addEventListener('click', () => {
        this.state.filteredSampleIdx = Number(btn.dataset.tlFilteredIdx);
        this.renderDetailList();
      });
    });
    listEl.querySelectorAll('[data-tl-filtered-mode]').forEach(btn => {
      btn.addEventListener('click', () => {
        this.state.filteredMode = btn.dataset.tlFilteredMode;
        this.renderDetailList();
      });
    });

    // Toggle before/after preview drawer for a leaked tag
    listEl.querySelectorAll('[data-tl-preview-leak]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.tlPreviewLeak;
        if (this.state.previewLeakId === id) {
          this.state.previewLeakId = null;
        } else {
          this.state.previewLeakId = id;
          this.state.previewSampleIdx = 0;
          this.state.previewMode = 'diff';
        }
        this.renderDetailList();
      });
    });
    listEl.querySelectorAll('[data-tl-preview-idx]').forEach(btn => {
      btn.addEventListener('click', () => {
        this.state.previewSampleIdx = Number(btn.dataset.tlPreviewIdx);
        this.renderDetailList();
      });
    });
    listEl.querySelectorAll('[data-tl-preview-mode]').forEach(btn => {
      btn.addEventListener('click', () => {
        this.state.previewMode = btn.dataset.tlPreviewMode;
        this.renderDetailList();
      });
    });

    // Switch single floor expanded mode (sent vs diff)
    listEl.querySelectorAll('[data-tl-floor-mode]').forEach(btn => {
      btn.addEventListener('click', () => {
        this.state.expandedFloorMode = btn.dataset.tlFloorMode;
        this.renderDetailList();
      });
    });

    // Focus an injection item flagged by universal injection leak monitor
    listEl.querySelectorAll('[data-tl-focus-uid]').forEach(btn => {
      btn.addEventListener('click', () => {
        const uid = btn.dataset.tlFocusUid;
        this.state.expandedUid = uid;
        this.renderDetailList();
        const card = listEl.querySelector(`[data-tl-card="${CSS.escape(uid)}"]`);
        card?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    });

    // Toggle Smart Pattern Learner panel
    listEl.querySelectorAll('[data-tl-toggle-learner]').forEach(btn => {
      btn.addEventListener('click', () => {
        this.state.showLearnerBox = !this.state.showLearnerBox;
        if (this.state.showLearnerBox) this.state.showCustomRegexBox = false;
        this.renderDetailList();
      });
    });

    const getLearnerActiveBlocks = () => {
      const histItems = (this.state.report?.items || [])
        .filter(i => i.subType === 'chat_message' && (i.resolvedContent || i.rawContent))
        .slice()
        .sort((a, b) => (b.meta?.mesId ?? 0) - (a.meta?.mesId ?? 0));
      const activeFloor = histItems[Math.min(this.state.learnerFloorIdx, Math.max(0, histItems.length - 1))];
      const text = activeFloor ? String(activeFloor.resolvedContent || activeFloor.rawContent || '') : '';
      return splitMessageIntoBlocks(text);
    };

    const getSelectedBlockSnippet = () => {
      const blocks = getLearnerActiveBlocks();
      const idxs = [...this.state.learnerSelectedBlocks].sort((a, b) => a - b);
      if (!idxs.length) return '';
      const minI = idxs[0];
      const maxI = idxs[idxs.length - 1];
      return blocks.slice(minI, maxI + 1).map(b => b.text).join('\n\n');
    };

    const learnAndUpdateInputs = (extraSnippet = '') => {
      const samples = [...this.state.learnerSamples];
      const current = extraSnippet || getSelectedBlockSnippet();
      if (current) samples.push(current);
      const learned = learnFromSamples(samples);
      this.state.learnerHead = learned.head;
      this.state.learnerTail = learned.tail;
    };

    listEl.querySelectorAll('[data-tl-learn-floor]').forEach(btn => {
      btn.addEventListener('click', () => {
        this.state.learnerFloorIdx = Number(btn.dataset.tlLearnFloor);
        this.state.learnerSelectedBlocks = [];
        this.renderDetailList();
      });
    });
    listEl.querySelectorAll('[data-tl-learn-mode]').forEach(btn => {
      btn.addEventListener('click', () => {
        this.state.learnerMode = btn.dataset.tlLearnMode;
        this.renderDetailList();
      });
    });
    listEl.querySelectorAll('[data-tl-learn-pmode]').forEach(btn => {
      btn.addEventListener('click', () => {
        this.state.learnerPreviewMode = btn.dataset.tlLearnPmode;
        this.renderDetailList();
      });
    });
    listEl.querySelectorAll('[data-tl-learn-block]').forEach(el => {
      el.addEventListener('click', () => {
        // If user just dragged to highlight text inside the block, don't override with click toggle
        const selText = window.getSelection?.()?.toString?.().trim();
        if (selText && selText.length >= 2) return;
        const idx = Number(el.dataset.tlLearnBlock);
        const cur = new Set(this.state.learnerSelectedBlocks);
        if (cur.has(idx)) cur.delete(idx);
        else cur.add(idx);
        this.state.learnerSelectedBlocks = [...cur].sort((a, b) => a - b);
        learnAndUpdateInputs();
        this.renderDetailList();
      });
    });
    listEl.querySelectorAll('[data-tl-learn-grab]').forEach(btn => {
      btn.addEventListener('click', () => {
        const selText = window.getSelection?.()?.toString?.().trim();
        if (!selText) {
          window.toastr?.info?.('请先在下方段落里长按/拖选一段文字，再点「提取划选」', 'Token透视镜');
          return;
        }
        learnAndUpdateInputs(selText);
        this.renderDetailList();
      });
    });
    listEl.querySelectorAll('[data-tl-learn-add-sample]').forEach(btn => {
      btn.addEventListener('click', () => {
        const selText = window.getSelection?.()?.toString?.().trim() || getSelectedBlockSnippet();
        if (!selText) {
          window.toastr?.info?.('请先点选或划选一段内容，再加入对比样本', 'Token透视镜');
          return;
        }
        this.state.learnerSamples.push(selText);
        this.state.learnerSelectedBlocks = [];
        const learned = learnFromSamples(this.state.learnerSamples);
        this.state.learnerHead = learned.head;
        this.state.learnerTail = learned.tail;
        window.toastr?.success?.(`已加入第 ${this.state.learnerSamples.length} 份对比样本并自动更新首尾特征`, 'Token透视镜');
        this.renderDetailList();
      });
    });
    listEl.querySelectorAll('[data-tl-learn-reset]').forEach(btn => {
      btn.addEventListener('click', () => {
        this.state.learnerSelectedBlocks = [];
        this.state.learnerSamples = [];
        this.state.learnerHead = '';
        this.state.learnerTail = '';
        this.renderDetailList();
      });
    });
    const bindLearnerTextInput = (selector, stateKey) => {
      const inp = listEl.querySelector(selector);
      if (!inp) return;
      inp.addEventListener('input', (e) => {
        this.state[stateKey] = e.target.value;
        const pos = e.target.selectionStart;
        this.renderDetailList();
        const fresh = this.win.querySelector(selector);
        if (fresh) {
          fresh.focus();
          try { fresh.setSelectionRange(pos, pos); } catch { /* ignore */ }
        }
      });
    };
    bindLearnerTextInput('[data-tl-learn-head]', 'learnerHead');
    bindLearnerTextInput('[data-tl-learn-tail]', 'learnerTail');
    const divChk = listEl.querySelector('[data-tl-learn-divider]');
    if (divChk) {
      divChk.addEventListener('change', () => {
        this.state.learnerStripDivider = Boolean(divChk.checked);
        this.renderDetailList();
      });
    }
    listEl.querySelectorAll('[data-tl-learn-apply]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const built = buildRuleFromBoundaries({
          head: this.state.learnerHead,
          tail: this.state.learnerTail,
          mode: this.state.learnerMode,
          stripDivider: this.state.learnerStripDivider,
        });
        if (!built) return;
        btn.disabled = true;
        try {
          const created = await createPromptOnlyRegex({
            id: `learned:${built.mode}:${built.body}`,
            label: built.label,
            findRegex: built.findRegex,
            mode: built.mode,
            head: built.head,
            tail: built.tail,
            stripDivider: built.stripDivider,
          });
          this.state.lastCreatedRegex = created.id ? { id: created.id, scriptName: created.scriptName } : null;
          this.state.showLearnerBox = false;
          this.state.learnerSelectedBlocks = [];
          this.state.learnerSamples = [];
          this.state.learnerHead = '';
          this.state.learnerTail = '';
          await this.refresh();
        } catch (err) {
          window.toastr?.error?.(err?.message || String(err), 'Token透视镜');
        } finally {
          if (btn.isConnected) btn.disabled = false;
        }
      });
    });

    // Toggle custom regex builder & live preview
    listEl.querySelectorAll('[data-tl-toggle-custom-rx]').forEach(btn => {
      btn.addEventListener('click', () => {
        this.state.showCustomRegexBox = !this.state.showCustomRegexBox;
        if (this.state.showCustomRegexBox) this.state.showLearnerBox = false;
        this.renderDetailList();
      });
    });
    const customInput = listEl.querySelector('[data-tl-custom-rx-input]');
    if (customInput) {
      customInput.addEventListener('input', (e) => {
        this.state.customRegexInput = e.target.value;
        const pos = e.target.selectionStart;
        this.renderDetailList();
        const fresh = this.win.querySelector('[data-tl-custom-rx-input]');
        if (fresh) {
          fresh.focus();
          try { fresh.setSelectionRange(pos, pos); } catch { /* ignore */ }
        }
      });
    }
    listEl.querySelectorAll('[data-tl-custom-mode]').forEach(btn => {
      btn.addEventListener('click', () => {
        this.state.customRegexMode = btn.dataset.tlCustomMode;
        this.renderDetailList();
      });
    });
    listEl.querySelectorAll('[data-tl-preset-rx]').forEach(btn => {
      btn.addEventListener('click', () => {
        this.state.customRegexInput = btn.dataset.tlPresetRx || '';
        this.renderDetailList();
      });
    });
    listEl.querySelectorAll('[data-tl-apply-custom-rx]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const parsed = normalizeCustomRuleInput(this.state.customRegexInput);
        if (!parsed) return;
        btn.disabled = true;
        try {
          const created = await createPromptOnlyRegex({
            id: `custom:${parsed.body}`,
            label: parsed.label,
            findRegex: parsed.findRegex,
          });
          this.state.lastCreatedRegex = { id: created.id, scriptName: created.scriptName };
          this.state.customRegexInput = '';
          this.state.showCustomRegexBox = false;
          await this.refresh();
        } catch (err) {
          window.toastr?.error?.(err?.message || String(err), 'Token透视镜');
        } finally {
          if (btn.isConnected) btn.disabled = false;
        }
      });
    });
    listEl.querySelectorAll('[data-tl-rm-merged]').forEach(btn => {
      btn.addEventListener('click', async () => {
        await removeMergedRegexRule(btn.dataset.tlRmMerged);
        await this.refresh();
      });
    });
    listEl.querySelectorAll('[data-tl-clear-merged]').forEach(btn => {
      btn.addEventListener('click', async () => {
        await clearAllTokenLensRegexes();
        await this.refresh();
      });
    });

    // Toggle automatic dirty-tag scrub for a third-party extension prompt
    listEl.querySelectorAll('[data-tl-scrub-ext]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const key = btn.dataset.tlScrubExt;
        const isOn = Boolean(this.runtime.scrubbedExtensions?.[key]);
        btn.disabled = true;
        try {
          await toggleInjectionScrub(key, !isOn, this.runtime);
          await this.refresh();
        } catch (err) {
          window.toastr?.error?.(err?.message || String(err), 'Token透视镜');
        } finally {
          if (btn.isConnected) btn.disabled = false;
        }
      });
    });

    // One-click prompt-only regex creation (merged into single unified ST regex)
    listEl.querySelectorAll('[data-tl-create-regex]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const idx = Number(btn.dataset.tlCreateRegex);
        const leak = this.state.report?.regexAudit?.leaks?.[idx];
        if (!leak) return;
        const ok = window.confirm(
          `是否将「${leak.label}」合并进统一屏蔽正则？\n\n` +
          `• 统一规则名：${MERGED_REGEX_NAME}（所有屏蔽项合并为同一条酒馆正则，不占多行）\n` +
          `• 匹配正则：${leak.findRegex}\n` +
          `• 生效方式：仅影响后端提示词（你在聊天里照常可见，发给 AI 时自动去除，预计省约 ${fmtNum(leak.tokens)} tokens）`,
        );
        if (!ok) return;
        btn.disabled = true;
        try {
          const created = await createPromptOnlyRegex({
            id: leak.id,
            label: leak.label,
            scriptName: leak.scriptName,
            findRegex: leak.findRegex,
          });
          this.state.lastCreatedRegex = { id: created.id, scriptName: created.scriptName };
          this.state.previewLeakId = null;
          await this.refresh();
        } catch (err) {
          console.error('[TokenLens] createPromptOnlyRegex failed:', err);
          window.toastr?.error?.(err?.message || String(err), 'Token透视镜');
        } finally {
          if (btn.isConnected) btn.disabled = false;
        }
      });
    });

    listEl.querySelectorAll('[data-tl-toggle]').forEach(input => {
      input.addEventListener('change', async () => {
        const uid = input.dataset.tlToggle;
        const item = byUid.get(uid);
        if (!item) return;
        const nextEnabled = Boolean(input.checked);
        this.state.busyUids.add(uid);
        input.disabled = true;
        try {
          await toggleItem(item, nextEnabled, this.runtime);
          await this.refresh();
        } catch (err) {
          console.error('[TokenLens] toggle failed:', err);
          window.toastr?.error?.(err?.message || String(err), 'Token透视镜');
          input.checked = !nextEnabled;
        } finally {
          this.state.busyUids.delete(uid);
          if (input.isConnected) input.disabled = false;
        }
      });
    });

    listEl.querySelectorAll('[data-tl-expand]').forEach(btn => {
      btn.addEventListener('click', () => {
        const uid = btn.dataset.tlExpand;
        this.state.expandedUid = this.state.expandedUid === uid ? null : uid;
        this.renderDetailList();
      });
    });

    listEl.querySelectorAll('[data-tl-jump]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const item = byUid.get(btn.dataset.tlJump);
        if (!item) return;
        try {
          await jumpToNative(item, () => this.close());
        } catch (err) {
          console.error('[TokenLens] jump failed:', err);
          window.toastr?.error?.(err?.message || String(err), 'Token透视镜');
        }
      });
    });

    listEl.querySelectorAll('[data-tl-textarea]').forEach(ta => {
      const uid = ta.dataset.tlTextarea;
      const item = byUid.get(uid);
      if (!item) return;
      let timer = null;
      ta.addEventListener('input', () => {
        const val = ta.value;
        this.state.drafts.set(uid, val);
        const statEl = listEl.querySelector(`[data-tl-editor-stat="${CSS.escape(uid)}"]`);
        if (timer) clearTimeout(timer);
        timer = setTimeout(async () => {
          const newCount = await countTokens(val);
          const diff = newCount - item.tokens;
          const diffStr = diff === 0 ? '无变化' : (diff < 0 ? `省 ${fmtNum(-diff)} t` : `+${fmtNum(diff)} t`);
          if (statEl && statEl.isConnected) {
            statEl.textContent = `约 ${fmtNum(newCount)} t（${diffStr}）· ${val.length} 字`;
          }
        }, 180);
      });
    });

    listEl.querySelectorAll('[data-tl-copy]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const uid = btn.dataset.tlCopy;
        const item = byUid.get(uid);
        const text = this.state.drafts.has(uid) ? this.state.drafts.get(uid) : (item?.rawContent || '');
        try {
          await navigator.clipboard.writeText(text);
          window.toastr?.success?.('已复制到剪贴板', 'Token透视镜');
        } catch {
          window.toastr?.warning?.('剪贴板写入失败', 'Token透视镜');
        }
      });
    });

    listEl.querySelectorAll('[data-tl-revert]').forEach(btn => {
      btn.addEventListener('click', () => {
        this.state.drafts.delete(btn.dataset.tlRevert);
        this.renderDetailList();
      });
    });

    listEl.querySelectorAll('[data-tl-save]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const uid = btn.dataset.tlSave;
        const item = byUid.get(uid);
        if (!item) return;
        const ta = listEl.querySelector(`[data-tl-textarea="${CSS.escape(uid)}"]`);
        const newContent = ta ? ta.value : (this.state.drafts.get(uid) ?? item.rawContent);

        this.state.busyUids.add(uid);
        btn.disabled = true;
        try {
          await saveItemContent(item, newContent, this.runtime);
          this.state.drafts.delete(uid);
          await this.refresh();
        } catch (err) {
          console.error('[TokenLens] save failed:', err);
          window.toastr?.error?.(err?.message || String(err), 'Token透视镜');
        } finally {
          this.state.busyUids.delete(uid);
          if (btn.isConnected) btn.disabled = false;
        }
      });
    });
  }
}
