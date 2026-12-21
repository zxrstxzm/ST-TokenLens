/**
 * ST-TokenLens · Floating Frosted 3D Voxel Cat UI
 * Compact draggable & bottom-right resizable floating window with
 * mobile-safe top-bar clamping, interactive 3D voxel cat
 * (each anatomical part maps to a token category), and slide-in detail view.
 */

import { CATEGORY_META, collectBreakdown } from './collector.js';
import { countTokens } from './tokenizer.js';
import { toggleItem, saveItemContent, jumpToNative, createPromptOnlyRegex } from './actions.js';
import './catFigurine.js';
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
      const saved = JSON.parse(localStorage.getItem(GEOM_STORAGE_KEY) || 'null');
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
      localStorage.setItem(GEOM_STORAGE_KEY, JSON.stringify(this.geom));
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
    this._cleanupFigurine = bindCatFigurineInteractions(stage, (cat) => this.enterCategory(cat));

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
    const auditHtml = this.buildRegexAuditHTML(r.regexAudit, catId);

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
      const editBtnHtml = canEdit ? `
        <button type="button" class="tl-icon-btn ${isExpanded ? 'is-active' : ''}" data-tl-expand="${esc(item.uid)}" title="${item.editable ? '原地编辑' : '查看原文'}">
          <i class="fa-solid ${item.editable ? 'fa-pen-to-square' : 'fa-eye'}"></i>
        </button>
      ` : '';

      const jumpBtnHtml = item.jumpable ? `
        <button type="button" class="tl-icon-btn" data-tl-jump="${esc(item.uid)}" title="跳转原生位置">
          <i class="fa-solid fa-arrow-up-right-from-square"></i>
        </button>
      ` : '';

      const draftVal = this.state.drafts.has(item.uid) ? this.state.drafts.get(item.uid) : item.rawContent;
      const statNote = item.subType === 'chat_message' && item.meta?.savedTokens > 0
        ? `实发 ${fmtNum(item.tokens)} t（原文 ${fmtNum(item.meta.rawTokens)} t · 正则已省 -${fmtNum(item.meta.savedTokens)} t）`
        : `原占 ${fmtNum(item.tokens)} t · ${draftVal.length} 字`;
      const editorHtml = isExpanded ? `
        <div class="tl-editor">
          <textarea class="tl-textarea" data-tl-textarea="${esc(item.uid)}" ${item.editable ? '' : 'readonly'} rows="5">${esc(draftVal)}</textarea>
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
        <div class="tl-card ${item.enabled ? '' : 'is-disabled'}">
          <div class="tl-card-main">
            <div class="tl-card-info">
              <div class="tl-card-title-row">
                <span class="tl-cat-dot" style="background:${cat.color}"></span>
                <span class="tl-card-title" title="${esc(item.title)}">${esc(item.title)}</span>
              </div>
              <div class="tl-card-sub" title="${esc(item.subtitle)}">${esc(item.subtitle)}</div>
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
    if (catId === 'all' && !audit.leaks?.length && !audit.suspiciousScripts?.length) return '';

    const parts = [];
    if (audit.totalSavedTokens > 0) {
      parts.push(`
        <div class="tl-audit-row tl-audit-ok">
          <i class="fa-solid fa-shield-halved"></i>
          <span>后端正则已生效：拦截 ${audit.filteredFloors} 楼，实发已省 <strong>-${fmtNum(audit.totalSavedTokens)} t</strong>（以下展示的是实际发给 AI 的正文）</span>
        </div>
      `);
    } else if (catId === 'history') {
      parts.push(`
        <div class="tl-audit-row tl-audit-info">
          <i class="fa-solid fa-circle-info"></i>
          <span>${audit.engineAvailable ? '当前楼层暂无被「仅影响后端提示词」正则过滤掉的内容' : '未检测到酒馆正则引擎，当前按原始聊天正文估算'}</span>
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
      const leakRows = audit.leaks.map((l, idx) => `
        <div class="tl-leak-row">
          <div class="tl-leak-info">
            <span class="tl-leak-badge">仍在发送</span>
            <strong>${esc(l.label)}</strong>
            <span class="tl-leak-meta">${l.floorCount} 楼 · 约 ${fmtShort(l.tokens)} t</span>
          </div>
          <button type="button" class="tl-btn tl-btn-primary tl-leak-btn" data-tl-create-regex="${idx}" title="创建「仅影响后端提示词」全局正则：自己能看但不发给 AI">
            <i class="fa-solid fa-wand-magic-sparkles"></i><span>不发给AI</span>
          </button>
        </div>
      `).join('');
      parts.push(`<div class="tl-leak-list">${leakRows}</div>`);
    }

    return `<div class="tl-audit-card">${parts.join('')}</div>`;
  }

  bindDetailEvents(items) {
    const byUid = new Map(items.map(i => [i.uid, i]));
    const listEl = this.win.querySelector('[data-tl="list"]');

    // One-click prompt-only regex creation with confirmation
    listEl.querySelectorAll('[data-tl-create-regex]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const idx = Number(btn.dataset.tlCreateRegex);
        const leak = this.state.report?.regexAudit?.leaks?.[idx];
        if (!leak) return;
        const ok = window.confirm(
          `是否为「${leak.label}」创建一条酒馆全局正则？\n\n` +
          `• 规则名称：${leak.scriptName}\n` +
          `• 匹配正则：${leak.findRegex}\n` +
          `• 生效方式：仅影响后端提示词（你在聊天里照常可见，但发给 AI 时会自动去除，预计立省约 ${fmtNum(leak.tokens)} tokens）`,
        );
        if (!ok) return;
        btn.disabled = true;
        try {
          await createPromptOnlyRegex({
            scriptName: leak.scriptName,
            findRegex: leak.findRegex,
          });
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
