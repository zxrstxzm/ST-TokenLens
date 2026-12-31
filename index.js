/**
 * ST-TokenLens · SillyTavern Extension Entry Point
 * Captures per-message prompt snapshots (World Info activations, extension prompts,
 * final Chat Completion payload), injects per-message & menu triggers, and opens
 * the interactive TokenLens breakdown / toggle / inline-edit / native-jump UI.
 */

import { getSTContext, countTokensBatch } from './src/tokenizer.js';
import { loadSTModules, LEAK_RULES } from './src/collector.js';
import { clearAllTokenLensRegexes, getMergedRegexRules, MERGED_REGEX_NAME } from './src/actions.js';
import { applyTokenLensRulesToText } from './src/learner.js';
import {
  loadAllPrefs,
  loadAllSnapshots,
  saveSnapshotRecord,
  clearAllSnapshotRecords,
} from './src/storage.js';
import { TokenLensUI } from './src/ui.js';

const MODULE_NAME = 'tokenlens';
const MAX_STORED_SNAPSHOTS = 80;

const state = {
  snapshots: new Map(), // key: `${chatId}::${mesId}` -> snapshot
  pending: null,
  ui: null,
  chatObserver: null,
  syncSettingsCounts: null,
  initialized: false,
};

function currentChatId() {
  const ctx = getSTContext();
  return String(ctx?.chatId || ctx?.getCurrentChatId?.() || 'default');
}

function snapKey(mesId, chatId = currentChatId()) {
  return `${chatId}::${mesId}`;
}

async function hydrateStorageFromIDB() {
  try {
    await loadAllPrefs();
    const loaded = await loadAllSnapshots(MAX_STORED_SNAPSHOTS);
    for (const [k, v] of loaded.entries()) {
      if (!state.snapshots.has(k)) {
        state.snapshots.set(k, v);
      }
    }
    scanAllMessages();
    state.syncSettingsCounts?.();
  } catch { /* ignore */ }
}

function getPluginSettings() {
  const ctx = getSTContext();
  const extSettings = ctx?.extensionSettings;
  if (!extSettings) return { mutedExtensions: {}, scrubbedExtensions: {}, mergedRules: [] };
  if (!extSettings[MODULE_NAME]) {
    extSettings[MODULE_NAME] = { mutedExtensions: {}, scrubbedExtensions: {}, mergedRules: [] };
  }
  if (!extSettings[MODULE_NAME].mutedExtensions) extSettings[MODULE_NAME].mutedExtensions = {};
  if (!extSettings[MODULE_NAME].scrubbedExtensions) extSettings[MODULE_NAME].scrubbedExtensions = {};
  if (!Array.isArray(extSettings[MODULE_NAME].mergedRules)) extSettings[MODULE_NAME].mergedRules = [];
  return extSettings[MODULE_NAME];
}

function savePluginSettings() {
  try {
    getSTContext()?.saveSettingsDebounced?.();
  } catch { /* ignore */ }
}

function formatCompactTokens(n) {
  if (!n || n <= 0) return '';
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

/**
 * Re-apply muted extension prompts AND auto-scrub dirty tags from opted-in
 * extension prompts right before generation & right before prompt combination.
 */
async function enforceExtensionGuards() {
  const settings = getPluginSettings();
  const muted = settings.mutedExtensions || {};
  const scrubbed = settings.scrubbedExtensions || {};
  const mutedKeys = Object.keys(muted);
  const scrubbedKeys = Object.keys(scrubbed);
  if (!mutedKeys.length && !scrubbedKeys.length) return;

  const mods = await loadSTModules();
  const ctx = getSTContext();
  const setExt = ctx?.setExtensionPrompt || mods.script?.setExtensionPrompt;
  const extPrompts = ctx?.extensionPrompts || mods.script?.extension_prompts || {};
  if (typeof setExt !== 'function') return;

  for (const key of mutedKeys) {
    const rec = muted[key];
    if (rec?.muted) {
      try {
        setExt(key, '', rec.position ?? 1, rec.depth ?? 4, Boolean(rec.scan), rec.role ?? 0);
      } catch { /* ignore */ }
    }
  }

  for (const key of scrubbedKeys) {
    if (!scrubbed[key] || muted[key]?.muted) continue;
    const live = extPrompts[key];
    if (!live || !live.value) continue;
    let cleaned = String(live.value);
    for (const rule of LEAK_RULES) {
      cleaned = cleaned.replace(rule.testRe, '');
    }
    cleaned = cleaned.replace(/\n{3,}/g, '\n\n');
    if (cleaned !== live.value) {
      try {
        setExt(key, cleaned, live.position ?? 1, live.depth ?? 4, Boolean(live.scan), live.role ?? 0);
      } catch { /* ignore */ }
    }
  }
}

function createPendingCapture() {
  return {
    capturedAt: Date.now(),
    activatedWI: [],
    extensionPrompts: null,
    finalChat: null,
    approxTotalTokens: null,
  };
}

function cloneExtensionPrompts() {
  const ctx = getSTContext();
  const src = ctx?.extensionPrompts || {};
  const out = {};
  for (const [k, v] of Object.entries(src)) {
    if (!v || !String(v.value || '').trim()) continue;
    out[k] = {
      value: String(v.value || ''),
      position: v.position,
      depth: v.depth,
      role: v.role,
      scan: Boolean(v.scan),
    };
  }
  return out;
}

/**
 * Commit pending capture to a specific message ID and update its badge.
 */
async function commitPendingToMessage(mesId) {
  if (!state.pending || mesId === undefined || mesId === null) return;
  const snap = state.pending;
  state.pending = null;

  // Compute quick total token count for the badge
  if (Array.isArray(snap.finalChat) && snap.finalChat.length) {
    try {
      const texts = snap.finalChat.map(m => (typeof m.content === 'string' ? m.content : ''));
      const counts = await countTokensBatch(texts);
      snap.approxTotalTokens = counts.reduce((a, b) => a + b, 0) + snap.finalChat.length * 4;
    } catch { /* ignore */ }
  }

  const key = snapKey(mesId);
  state.snapshots.set(key, snap);
  void saveSnapshotRecord(key, snap, state.snapshots, MAX_STORED_SNAPSHOTS);
  state.syncSettingsCounts?.();
  injectButtonOnMessage(document.querySelector(`.mes[mesid="${mesId}"]`));
}

/**
 * Inject TokenLens button into a single message's `.extraMesButtons`.
 */
function injectButtonOnMessage(mesEl) {
  if (!mesEl || !mesEl.isConnected) return;
  const mesIdRaw = mesEl.getAttribute('mesid');
  if (mesIdRaw === null || mesIdRaw === '') return;
  const mesId = Number(mesIdRaw);
  if (!Number.isFinite(mesId)) return;

  const container = mesEl.querySelector('.extraMesButtons');
  if (!container) return;

  const snap = state.snapshots.get(snapKey(mesId));
  const tagText = snap?.approxTotalTokens ? formatCompactTokens(snap.approxTotalTokens) : '';

  let btn = container.querySelector('.tl-mes-btn');
  if (!btn) {
    btn = document.createElement('div');
    btn.className = 'mes_button tl-mes-btn interactable';
    btn.setAttribute('role', 'button');
    btn.tabIndex = 0;
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const id = Number(btn.closest('.mes')?.getAttribute('mesid'));
      void state.ui?.open({ mesId: Number.isFinite(id) ? id : null });
    });
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        btn.click();
      }
    });
    container.prepend(btn);
  }

  btn.title = snap
    ? `Token 透视镜：查看 #${mesId} 楼实发占用（约 ${snap.approxTotalTokens ?? '?'} tokens）`
    : `Token 透视镜：分析 #${mesId} 楼及当前上下文占用`;

  btn.innerHTML = `<i class="fa-solid fa-magnifying-glass-chart"></i>${tagText ? `<span class="tl-mes-token-tag">${tagText}</span>` : ''}`;
}

function scanAllMessages() {
  document.querySelectorAll('#chat .mes').forEach(injectButtonOnMessage);
}

/**
 * Add quick trigger inside the Magic Wand `#extensionsMenu`.
 */
function injectExtensionsMenuButton() {
  const menu = document.getElementById('extensionsMenu');
  if (!menu || document.getElementById('tl-ext-menu-item')) return;

  const item = document.createElement('div');
  item.id = 'tl-ext-menu-item';
  item.className = 'list-group-item flex-container flexGap5 interactable';
  item.title = '打开 Token 透视镜，查看当前待发送上下文的精确 Token 占用并一键开关/编辑';
  item.innerHTML = `
    <div class="fa-solid fa-magnifying-glass-chart extensionsMenuExtensionButton"></div>
    <span>Token 透视镜</span>
  `;
  item.addEventListener('click', () => {
    void state.ui?.open({ mesId: null });
  });
  menu.appendChild(item);
}

/**
 * Add ST-FuYu-style adaptive jelly settings drawer in Extensions panel.
 */
function injectExtensionSettingsPanel() {
  const host = document.getElementById('extensions_settings2') || document.getElementById('extensions_settings');
  if (!host || document.getElementById('tl-settings-block')) return;

  const wrapper = document.createElement('div');
  wrapper.id = 'tl-settings-block';
  wrapper.className = 'inline-drawer';
  wrapper.innerHTML = `
    <div class="inline-drawer-toggle inline-drawer-header">
      <b>Token 透视镜 (TokenLens)</b>
      <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
    </div>
    <div class="inline-drawer-content" style="display:none;">
      <div class="tl-jelly-panel">
        <div class="tl-jelly-head">
          <div class="tl-jelly-brand">
            <div class="tl-jelly-logo" aria-hidden="true">
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                <path d="M5 10V5.5c0-.9 1-1.4 1.7-.9L9.8 7h4.4l3.1-2.4c.7-.5 1.7 0 1.7.9V10c1 1.3 1.5 2.8 1.5 4.4 0 3.7-3.6 6.6-8.5 6.6S3.5 18.1 3.5 14.4C3.5 12.8 4 11.3 5 10Z"/>
                <circle cx="9.2" cy="13.5" r="1" fill="currentColor" stroke="none"/>
                <circle cx="14.8" cy="13.5" r="1" fill="currentColor" stroke="none"/>
                <path d="M10.5 16.5c.9.7 2.1.7 3 0"/>
              </svg>
            </div>
            <div class="tl-jelly-title-wrap">
              <div class="tl-jelly-title-line">
                <span class="tl-jelly-title">Token 透视镜</span>
                <span class="tl-jelly-ver">v1.6.0</span>
              </div>
              <div class="tl-jelly-sub">by 克制 · 实发拆解 / 原地开关 / 正则体检</div>
            </div>
          </div>
          <span class="tl-jelly-status">
            <span class="tl-jelly-dot"></span>
            <span>运行中</span>
          </span>
        </div>

        <div class="tl-jelly-list">
          <div class="tl-jelly-row">
            <div class="tl-jelly-row-left">
              <div class="tl-jelly-ico">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/><path d="M8.5 11h5M11 8.5v5"/>
                </svg>
              </div>
              <div class="tl-jelly-text">
                <div class="tl-jelly-name">实时待发透视镜</div>
                <div class="tl-jelly-desc">查看预设、世界书、注入与聊天记录的实发占比</div>
              </div>
            </div>
            <button type="button" class="tl-jelly-pill tl-jelly-pill-primary" id="tl-open-live-btn">打开</button>
          </div>

          <div class="tl-jelly-row">
            <div class="tl-jelly-row-left">
              <div class="tl-jelly-ico">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M11 5 6 9H2v6h4l5 4V5Z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.8 5.8a9 9 0 0 1 0 12.4"/>
                </svg>
              </div>
              <div class="tl-jelly-text">
                <div class="tl-jelly-name">静音注入管理</div>
                <div class="tl-jelly-desc" id="tl-muted-desc">一键恢复所有在面板内临时静音的扩展注入</div>
              </div>
            </div>
            <button type="button" class="tl-jelly-pill" id="tl-unmute-all-btn">全部恢复</button>
          </div>

          <div class="tl-jelly-row">
            <div class="tl-jelly-row-left">
              <div class="tl-jelly-ico">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/><path d="m9.5 9.5 5 5M14.5 9.5l-5 5"/>
                </svg>
              </div>
              <div class="tl-jelly-text">
                <div class="tl-jelly-name">插件屏蔽正则管理</div>
                <div class="tl-jelly-desc" id="tl-regex-desc">一键彻底删除本插件创建的所有屏蔽正则并还原</div>
              </div>
            </div>
            <button type="button" class="tl-jelly-pill" id="tl-clear-regex-btn">彻底清除</button>
          </div>

          <div class="tl-jelly-row">
            <div class="tl-jelly-row-left">
              <div class="tl-jelly-ico">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M6 6l1 14h10l1-14"/><path d="M10 11v6M14 11v6"/>
                </svg>
              </div>
              <div class="tl-jelly-text">
                <div class="tl-jelly-name">历史实发快照（IndexedDB）</div>
                <div class="tl-jelly-desc" id="tl-snaps-desc">当前已存 ${state.snapshots.size} 条楼层实发快照（零 localStorage 占用）</div>
              </div>
            </div>
            <button type="button" class="tl-jelly-pill" id="tl-clear-snaps-btn">清空缓存</button>
          </div>
        </div>
      </div>
    </div>
  `;

  const syncCounts = () => {
    const mutedCount = Object.keys(getPluginSettings().mutedExtensions || {}).length;
    const mutedEl = wrapper.querySelector('#tl-muted-desc');
    if (mutedEl) {
      mutedEl.textContent = mutedCount > 0
        ? `当前有 ${mutedCount} 项扩展注入处于静音状态`
        : '当前无静音项，可随时一键恢复';
    }
    const regexEl = wrapper.querySelector('#tl-regex-desc');
    if (regexEl) {
      const ctx = getSTContext();
      const globalList = Array.isArray(ctx?.extensionSettings?.regex) ? ctx.extensionSettings.regex : [];
      const hasNative = globalList.some(s => s && (s.scriptName === MERGED_REGEX_NAME || String(s.scriptName || '').startsWith('TokenLens-')));
      const ruleCount = getMergedRegexRules().length;
      regexEl.textContent = (hasNative || ruleCount > 0)
        ? `当前已写入 ${ruleCount} 条屏蔽子项（点击可彻底删除并还原）`
        : '当前未创建任何插件屏蔽正则';
    }
    const snapsEl = wrapper.querySelector('#tl-snaps-desc');
    if (snapsEl) {
      snapsEl.textContent = `当前已存 ${state.snapshots.size} 条楼层实发快照（零 localStorage 占用）`;
    }
  };
  state.syncSettingsCounts = syncCounts;

  wrapper.querySelector('.inline-drawer-toggle')?.addEventListener('click', syncCounts);
  syncCounts();

  wrapper.querySelector('#tl-open-live-btn').addEventListener('click', () => {
    void state.ui?.open({ mesId: null });
  });

  wrapper.querySelector('#tl-unmute-all-btn').addEventListener('click', async () => {
    const settings = getPluginSettings();
    const muted = settings.mutedExtensions || {};
    const keys = Object.keys(muted);
    if (!keys.length) {
      window.toastr?.info?.('当前没有被静音的扩展注入', 'Token透视镜');
      return;
    }
    const mods = await loadSTModules();
    const ctx = getSTContext();
    const setExt = ctx?.setExtensionPrompt || mods.script?.setExtensionPrompt;
    for (const k of keys) {
      const rec = muted[k];
      if (typeof setExt === 'function' && rec) {
        try {
          setExt(k, rec.originalValue || '', rec.position ?? 1, rec.depth ?? 4, Boolean(rec.scan), rec.role ?? 0);
        } catch { /* ignore */ }
      }
      delete muted[k];
    }
    savePluginSettings();
    syncCounts();
    window.toastr?.success?.(`已恢复 ${keys.length} 项扩展注入`, 'Token透视镜');
  });

  wrapper.querySelector('#tl-clear-regex-btn').addEventListener('click', async () => {
    await clearAllTokenLensRegexes();
    syncCounts();
  });

  wrapper.querySelector('#tl-clear-snaps-btn').addEventListener('click', async () => {
    state.snapshots.clear();
    await clearAllSnapshotRecords();
    scanAllMessages();
    syncCounts();
    window.toastr?.success?.('已清空 IndexedDB 中的所有历史消息快照', 'Token透视镜');
  });

  host.appendChild(wrapper);
}

/**
 * Register /tokenlens slash command if SlashCommandParser is available.
 */
function registerSlashCommand() {
  const ctx = getSTContext();
  const parser = ctx?.SlashCommandParser;
  const SlashCommand = ctx?.SlashCommand;
  if (!parser?.addCommandObject || !SlashCommand?.fromProps) return;

  try {
    parser.addCommandObject(SlashCommand.fromProps({
      name: 'tokenlens',
      aliases: ['tl', 'tokens'],
      callback: (_args, value) => {
        const trimmed = String(value || '').trim();
        const mesId = trimmed !== '' && Number.isFinite(Number(trimmed)) ? Number(trimmed) : null;
        void state.ui?.open({ mesId });
        return '';
      },
      helpString: '打开 Token 透视镜面板。可选传入楼层号（如 /tokenlens 12）查看指定消息占用。',
    }));
  } catch { /* ignore if already registered */ }
}

function bindEvents() {
  const ctx = getSTContext();
  const eventSource = ctx?.eventSource;
  const eventTypes = ctx?.eventTypes || ctx?.event_types;
  if (!eventSource?.on || !eventTypes) return;

  // Start a new capture before each generation & double-stage guard before prompt combine
  const onGenStart = () => {
    state.pending = createPendingCapture();
    void enforceExtensionGuards();
  };
  if (eventTypes.GENERATION_STARTED) {
    eventSource.on(eventTypes.GENERATION_STARTED, onGenStart);
  }
  if (eventTypes.GENERATE_BEFORE_COMBINE_PROMPTS) {
    eventSource.on(eventTypes.GENERATE_BEFORE_COMBINE_PROMPTS, () => {
      void enforceExtensionGuards();
    });
  }

  // Capture exact activated World Info entries
  if (eventTypes.WORLD_INFO_ACTIVATED) {
    eventSource.on(eventTypes.WORLD_INFO_ACTIVATED, (entryList) => {
      if (!Array.isArray(entryList)) return;
      if (!state.pending) state.pending = createPendingCapture();
      state.pending.activatedWI = entryList.map(e => ({
        world: e.world || '',
        uid: e.uid,
        comment: e.comment || '',
        key: Array.isArray(e.key) ? [...e.key] : [],
        content: String(e.content || ''),
        constant: Boolean(e.constant),
        position: e.position,
        depth: e.depth,
        order: e.order,
        disable: Boolean(e.disable),
      }));
    });
  }

  // Double-insurance outgoing prompt guard + capture final Chat Completion payload (ignore dryRun previews)
  if (eventTypes.CHAT_COMPLETION_PROMPT_READY) {
    eventSource.on(eventTypes.CHAT_COMPLETION_PROMPT_READY, (eventData) => {
      if (!eventData || eventData.dryRun) return;
      if (!state.pending) state.pending = createPendingCapture();

      // Enforce TokenLens merged rules (both blacklist & whitelist) directly on outgoing user/assistant
      // chat messages right before the API call, so rules ALWAYS take effect even if a Regex Preset
      // overrides SillyTavern's global regex list (never mutates chat[].mes or UI display).
      const activeRules = getMergedRegexRules();
      if (activeRules.length && Array.isArray(eventData.chat)) {
        for (const msg of eventData.chat) {
          if (!msg || (msg.role !== 'user' && msg.role !== 'assistant')) continue;
          if (typeof msg.content === 'string' && msg.content) {
            const res = applyTokenLensRulesToText(msg.content, activeRules);
            if (res.changed) msg.content = res.text;
          } else if (Array.isArray(msg.content)) {
            for (const part of msg.content) {
              if (part && part.type === 'text' && typeof part.text === 'string' && part.text) {
                const res = applyTokenLensRulesToText(part.text, activeRules);
                if (res.changed) part.text = res.text;
              }
            }
          }
        }
      }

      state.pending.extensionPrompts = cloneExtensionPrompts();
      if (Array.isArray(eventData.chat)) {
        state.pending.finalChat = eventData.chat.map(m => ({
          role: m?.role || 'system',
          content: typeof m?.content === 'string'
            ? m.content
            : Array.isArray(m?.content)
              ? m.content.map(p => (typeof p === 'string' ? p : p?.text || '')).join('\n')
              : '',
        }));
      }
    });
  }

  // Attach captured snapshot to the newly generated message
  if (eventTypes.MESSAGE_RECEIVED) {
    eventSource.on(eventTypes.MESSAGE_RECEIVED, (mesId) => {
      void commitPendingToMessage(mesId);
    });
  }

  // Re-inject buttons when messages render or chat switches
  for (const evName of ['CHAT_CHANGED', 'CHARACTER_MESSAGE_RENDERED', 'USER_MESSAGE_RENDERED', 'MESSAGE_SWIPED']) {
    if (eventTypes[evName]) {
      eventSource.on(eventTypes[evName], () => {
        setTimeout(scanAllMessages, 40);
      });
    }
  }
}

function observeChatDom() {
  const chatEl = document.getElementById('chat');
  if (!chatEl || state.chatObserver) return;
  state.chatObserver = new MutationObserver((mutations) => {
    for (const m of mutations) {
      for (const node of m.addedNodes) {
        if (node.nodeType !== 1) continue;
        if (node.classList?.contains('mes')) {
          injectButtonOnMessage(node);
        } else if (node.querySelectorAll) {
          node.querySelectorAll('.mes').forEach(injectButtonOnMessage);
        }
      }
    }
  });
  state.chatObserver.observe(chatEl, { childList: true, subtree: true });
}

function init() {
  if (state.initialized) return;
  state.initialized = true;

  const runtime = {
    get mutedExtensions() {
      return getPluginSettings().mutedExtensions;
    },
    get scrubbedExtensions() {
      return getPluginSettings().scrubbedExtensions;
    },
    enforceAll: enforceExtensionGuards,
    savePluginSettings,
    getSnapshot(mesId) {
      return state.snapshots.get(snapKey(mesId)) || null;
    },
  };

  state.ui = new TokenLensUI(runtime);
  bindEvents();
  injectExtensionsMenuButton();
  injectExtensionSettingsPanel();
  registerSlashCommand();
  scanAllMessages();
  observeChatDom();
  void hydrateStorageFromIDB();

  // Expose convenient global handle for debugging or interoperability
  window.STTokenLens = {
    version: '1.6.0',
    openLive: () => state.ui?.open({ mesId: null }),
    openMessage: (mesId) => state.ui?.open({ mesId }),
  };

  console.log('[ST-TokenLens] v1.6.0 initialized (IndexedDB + Smart Learner + Dual-Guard).');
}

if (typeof window.jQuery === 'function') {
  window.jQuery(() => init());
} else if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init, { once: true });
} else {
  init();
}
