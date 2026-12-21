/**
 * ST-TokenLens · SillyTavern Extension Entry Point
 * Captures per-message prompt snapshots (World Info activations, extension prompts,
 * final Chat Completion payload), injects per-message & menu triggers, and opens
 * the interactive TokenLens breakdown / toggle / inline-edit / native-jump UI.
 */

import { getSTContext, countTokensBatch } from './src/tokenizer.js';
import { loadSTModules } from './src/collector.js';
import { TokenLensUI } from './src/ui.js';

const MODULE_NAME = 'tokenlens';
const SNAPSHOT_STORAGE_KEY = 'st_tokenlens_snapshots_v1';
const MAX_STORED_SNAPSHOTS = 35;

const state = {
  snapshots: new Map(), // key: `${chatId}::${mesId}` -> snapshot
  pending: null,
  ui: null,
  chatObserver: null,
  initialized: false,
};

function currentChatId() {
  const ctx = getSTContext();
  return String(ctx?.chatId || ctx?.getCurrentChatId?.() || 'default');
}

function snapKey(mesId, chatId = currentChatId()) {
  return `${chatId}::${mesId}`;
}

function loadStoredSnapshots() {
  try {
    const raw = localStorage.getItem(SNAPSHOT_STORAGE_KEY);
    if (!raw) return;
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return;
    for (const [k, v] of arr) {
      if (k && v) state.snapshots.set(k, v);
    }
  } catch { /* ignore corrupted storage */ }
}

function persistSnapshots() {
  try {
    const entries = [...state.snapshots.entries()].slice(-MAX_STORED_SNAPSHOTS);
    state.snapshots = new Map(entries);
    localStorage.setItem(SNAPSHOT_STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // If localStorage quota is exceeded, trim older entries aggressively
    try {
      const entries = [...state.snapshots.entries()].slice(-10);
      state.snapshots = new Map(entries);
      localStorage.setItem(SNAPSHOT_STORAGE_KEY, JSON.stringify(entries));
    } catch { /* ignore */ }
  }
}

function getPluginSettings() {
  const ctx = getSTContext();
  const extSettings = ctx?.extensionSettings;
  if (!extSettings) return { mutedExtensions: {} };
  if (!extSettings[MODULE_NAME]) {
    extSettings[MODULE_NAME] = { mutedExtensions: {} };
  }
  if (!extSettings[MODULE_NAME].mutedExtensions) {
    extSettings[MODULE_NAME].mutedExtensions = {};
  }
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
 * Re-apply muted extension prompts before generation so source extensions
 * don't silently re-inject while muted.
 */
async function enforceMutedExtensions() {
  const settings = getPluginSettings();
  const muted = settings.mutedExtensions || {};
  const keys = Object.keys(muted);
  if (!keys.length) return;

  const mods = await loadSTModules();
  const ctx = getSTContext();
  const setExt = ctx?.setExtensionPrompt || mods.script?.setExtensionPrompt;
  if (typeof setExt !== 'function') return;

  for (const key of keys) {
    const rec = muted[key];
    if (rec?.muted) {
      try {
        setExt(key, '', rec.position ?? 1, rec.depth ?? 4, Boolean(rec.scan), rec.role ?? 0);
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

  state.snapshots.set(snapKey(mesId), snap);
  persistSnapshots();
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
 * Add compact settings drawer in Extensions panel.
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
    <div class="inline-drawer-content" style="padding:8px 4px;display:none;">
      <p style="font-size:12.5px;opacity:0.8;margin:0 0 8px;">
        拆解每条消息与当前待发送上下文的精确 Token 占用（预设 / 世界书 / 扩展与脚本注入 / 角色卡 / 聊天记录），支持原地开关、编辑保存与一键跳转原生位置。
      </p>
      <div style="display:flex;flex-wrap:wrap;gap:6px;">
        <button type="button" class="menu_button" id="tl-open-live-btn">
          <i class="fa-solid fa-magnifying-glass-chart"></i> 打开实时透视镜
        </button>
        <button type="button" class="menu_button" id="tl-unmute-all-btn">
          <i class="fa-solid fa-volume-high"></i> 恢复所有静音注入
        </button>
        <button type="button" class="menu_button" id="tl-clear-snaps-btn">
          <i class="fa-solid fa-trash-can"></i> 清空历史快照缓存
        </button>
      </div>
    </div>
  `;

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
    window.toastr?.success?.(`已恢复 ${keys.length} 项扩展注入`, 'Token透视镜');
  });

  wrapper.querySelector('#tl-clear-snaps-btn').addEventListener('click', () => {
    state.snapshots.clear();
    try { localStorage.removeItem(SNAPSHOT_STORAGE_KEY); } catch { /* ignore */ }
    scanAllMessages();
    window.toastr?.success?.('已清空所有历史消息快照缓存', 'Token透视镜');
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

  // Start a new capture before each generation
  const onGenStart = () => {
    state.pending = createPendingCapture();
    void enforceMutedExtensions();
  };
  if (eventTypes.GENERATION_STARTED) {
    eventSource.on(eventTypes.GENERATION_STARTED, onGenStart);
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

  // Capture final Chat Completion prompt payload (ignore dryRun previews)
  if (eventTypes.CHAT_COMPLETION_PROMPT_READY) {
    eventSource.on(eventTypes.CHAT_COMPLETION_PROMPT_READY, (eventData) => {
      if (!eventData || eventData.dryRun) return;
      if (!state.pending) state.pending = createPendingCapture();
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

  loadStoredSnapshots();

  const runtime = {
    get mutedExtensions() {
      return getPluginSettings().mutedExtensions;
    },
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

  // Expose convenient global handle for debugging or interoperability
  window.STTokenLens = {
    version: '1.0.0',
    openLive: () => state.ui?.open({ mesId: null }),
    openMessage: (mesId) => state.ui?.open({ mesId }),
  };

  console.log('[ST-TokenLens] v1.0.0 initialized.');
}

if (typeof window.jQuery === 'function') {
  window.jQuery(() => init());
} else if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init, { once: true });
} else {
  init();
}
