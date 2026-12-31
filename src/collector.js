/**
 * ST-TokenLens · Prompt & Token Breakdown Collector
 * Attributes token usage across Presets, World Info, Extension/Script Injections,
 * Character/Persona fields, and Chat History — for both captured message snapshots
 * and live pre-send context inspection.
 */

import { countTokens, countTokensBatch, getSTContext, getMaxContextTokens } from './tokenizer.js';
import { applyTokenLensRulesToText } from './learner.js';

export const CATEGORY_META = Object.freeze({
  preset: { id: 'preset', label: '预设条目', short: '预设', color: '#7c8cf8', icon: 'fa-sliders' },
  worldinfo: { id: 'worldinfo', label: '世界书', short: '世界书', color: '#38bdf8', icon: 'fa-book-atlas' },
  injection: { id: 'injection', label: '脚本/扩展注入', short: '注入', color: '#f59e0b', icon: 'fa-plug' },
  character: { id: 'character', label: '角色卡/人设', short: '角色', color: '#ec4899', icon: 'fa-id-card' },
  history: { id: 'history', label: '聊天记录', short: '聊天', color: '#34d399', icon: 'fa-comments' },
});

const PRESET_MARKER_IDS = new Set([
  'worldInfoBefore',
  'worldInfoAfter',
  'charDescription',
  'charPersonality',
  'scenario',
  'personaDescription',
  'dialogueExamples',
  'chatHistory',
]);

const KNOWN_EXTENSION_LABELS = {
  '1_memory': '记忆总结 (Summary)',
  '2_floating_prompt': '作者注释 (Author\'s Note)',
  '3_vectors': '聊天向量检索 (Vectors)',
  '4_vectors_data_bank': '资料库向量 (Data Bank)',
  'chromadb': 'ChromaDB 记忆',
  'objective': '目标追踪 (Objective)',
  'character_note': '角色笔记 (Character Note)',
};

const WI_POSITION_LABELS = {
  0: '角色定义前',
  1: '角色定义后',
  2: '作者注释前',
  3: '作者注释后',
  4: '深度注入 (@D)',
  5: '示例消息前',
  6: '示例消息后',
  7: '锚点 (Outlet)',
};

const EXT_POSITION_LABELS = {
  0: 'In-Prompt',
  1: '深度注入 (@D)',
  2: '角色定义前',
  3: '角色定义后',
  4: '作者注释前',
  5: '作者注释后',
};

const ROLE_LABELS = {
  0: 'system',
  1: 'user',
  2: 'assistant',
  system: 'system',
  user: 'user',
  assistant: 'assistant',
};

let cachedModules = null;

/**
 * Lazily and safely load SillyTavern internal ES modules.
 */
export async function loadSTModules() {
  if (cachedModules) return cachedModules;
  const mods = {
    script: null,
    openai: null,
    worldInfo: null,
    extensions: null,
    regex: null,
  };
  const tryImport = async (path) => {
    try {
      return await import(path);
    } catch {
      return null;
    }
  };
  const [script, openai, worldInfo, extensions, regex] = await Promise.all([
    tryImport('../../../../../script.js'),
    tryImport('../../../../openai.js'),
    tryImport('../../../../world-info.js'),
    tryImport('../../../../extensions.js'),
    tryImport('../../../regex/engine.js'),
  ]);
  mods.script = script;
  mods.openai = openai;
  mods.worldInfo = worldInfo;
  mods.extensions = extensions;
  mods.regex = regex;
  cachedModules = mods;
  return mods;
}

function safeSubstitute(text) {
  if (!text) return '';
  try {
    const ctx = getSTContext();
    if (typeof ctx?.substituteParams === 'function') {
      return ctx.substituteParams(String(text));
    }
  } catch { /* ignore */ }
  return String(text);
}

/**
 * Resolve the active prompt_order entry list from oai_settings / promptManager.
 */
export function getActivePromptOrder(oaiSettings, promptManager) {
  const ctx = getSTContext();
  if (promptManager && typeof promptManager.getPromptOrderForCharacter === 'function') {
    try {
      const activeChar = promptManager.activeCharacter;
      const list = promptManager.getPromptOrderForCharacter(activeChar);
      if (Array.isArray(list) && list.length) return list;
    } catch { /* fallback below */ }
  }
  const orders = oaiSettings?.prompt_order;
  if (!Array.isArray(orders)) return [];
  const charId = ctx?.characterId;
  const dummyId = 100001;
  const charEntry = charId !== undefined && charId !== null
    ? orders.find(o => String(o.character_id) === String(charId))
    : null;
  const defaultEntry = orders.find(o => Number(o.character_id) === dummyId) || orders[orders.length - 1];
  return (charEntry?.order || defaultEntry?.order || []);
}

/**
 * Collect preset prompt items from Chat Completion Prompt Manager.
 */
async function collectPresetItems(mods, includeDisabled = false) {
  const ctx = getSTContext();
  const oaiSettings = mods.openai?.oai_settings || ctx?.chatCompletionSettings;
  const promptManager = mods.openai?.promptManager;
  if (!oaiSettings || !Array.isArray(oaiSettings.prompts)) return [];

  const orderList = getActivePromptOrder(oaiSettings, promptManager);
  const promptById = new Map();
  for (const p of oaiSettings.prompts) {
    if (p?.identifier) promptById.set(p.identifier, p);
  }

  const presetName = (() => {
    try {
      return ctx?.getPresetManager?.('openai')?.getSelectedPresetName?.() ||
        document.querySelector('#settings_preset_openai option:checked')?.textContent?.trim() ||
        '当前预设';
    } catch {
      return '当前预设';
    }
  })();

  const candidates = [];
  const seen = new Set();

  for (let i = 0; i < orderList.length; i++) {
    const orderEntry = orderList[i];
    if (!orderEntry?.identifier) continue;
    const id = orderEntry.identifier;
    seen.add(id);
    if (PRESET_MARKER_IDS.has(id)) continue;

    const prompt = promptById.get(id);
    if (!prompt || prompt.marker) continue;

    const enabled = Boolean(orderEntry.enabled);
    if (!enabled && !includeDisabled) continue;

    const rawContent = String(prompt.content || '');
    const resolvedContent = enabled ? safeSubstitute(rawContent) : rawContent;
    if (!rawContent.trim() && !resolvedContent.trim()) continue;

    const injPos = prompt.injection_position === 1
      ? `深度 @D${prompt.injection_depth ?? 4}`
      : '相对位置';

    candidates.push({
      uid: `preset:${id}`,
      category: 'preset',
      subType: 'preset_prompt',
      title: prompt.name || id,
      subtitle: `${presetName} · ${prompt.role || 'system'} · ${injPos}`,
      enabled,
      order: i,
      rawContent,
      resolvedContent,
      tokens: 0,
      editable: true,
      toggleable: true,
      jumpable: true,
      meta: {
        identifier: id,
        presetName,
        role: prompt.role || 'system',
        injectionPosition: prompt.injection_position ?? 0,
        injectionDepth: prompt.injection_depth ?? 4,
      },
    });
  }

  const counts = await countTokensBatch(candidates.map(c => c.resolvedContent));
  candidates.forEach((c, idx) => { c.tokens = counts[idx]; });
  return candidates;
}

/**
 * Discover all currently bound World Info book names (global + character + chat).
 */
function discoverActiveWorldBooks(mods) {
  const ctx = getSTContext();
  const books = new Set();

  // Global selected world info
  const selected = mods.worldInfo?.selected_world_info || ctx?.worldInfo?.selected_world_info;
  if (Array.isArray(selected)) {
    selected.forEach(b => b && books.add(String(b)));
  }

  // Character primary + extra books
  const char = ctx?.characters?.[ctx?.characterId];
  const charPrimary = char?.data?.extensions?.world;
  if (charPrimary) books.add(String(charPrimary));

  const charLore = mods.worldInfo?.world_info?.charLore;
  if (Array.isArray(charLore) && char?.avatar) {
    const matched = charLore.find(c => c.name === char.avatar || c.name === char.name);
    if (Array.isArray(matched?.extraBooks)) {
      matched.extraBooks.forEach(b => b && books.add(String(b)));
    }
  }

  // Chat-bound world info
  const chatBook = ctx?.chatMetadata?.world_info;
  if (chatBook) books.add(String(chatBook));

  // Fallback via TavernHelper if available
  try {
    const th = window.TavernHelper;
    if (typeof th?.getGlobalWorldbookNames === 'function') {
      (th.getGlobalWorldbookNames() || []).forEach(b => b && books.add(String(b)));
    }
    if (typeof th?.getCharWorldbookNames === 'function') {
      const charBooks = th.getCharWorldbookNames('current');
      if (charBooks?.primary) books.add(String(charBooks.primary));
      if (Array.isArray(charBooks?.additional)) {
        charBooks.additional.forEach(b => b && books.add(String(b)));
      }
    }
    if (typeof th?.getChatWorldbookName === 'function') {
      const cb = th.getChatWorldbookName('current');
      if (cb) books.add(String(cb));
    }
  } catch { /* ignore */ }

  return [...books];
}

/**
 * Simple keyword matcher for live pre-send World Info estimation.
 */
function matchWorldInfoKeys(entry, recentTextLower) {
  const keys = Array.isArray(entry.key) ? entry.key : [];
  for (const rawKey of keys) {
    const k = String(rawKey || '').trim();
    if (!k) continue;
    // Regex key support: /pattern/flags
    const regexMatch = k.match(/^\/(.+)\/([gimsuy]*)$/);
    if (regexMatch) {
      try {
        const re = new RegExp(regexMatch[1], regexMatch[2] || 'i');
        if (re.test(recentTextLower)) return k;
      } catch { /* ignore invalid regex */ }
    } else if (recentTextLower.includes(k.toLowerCase())) {
      return k;
    }
  }
  return null;
}

/**
 * Collect World Info entries — either from a captured WORLD_INFO_ACTIVATED snapshot
 * or by scanning active books for live pre-send preview.
 */
async function collectWorldInfoItems(mods, snapshot, includeDisabled = false) {
  const loadWI = mods.worldInfo?.loadWorldInfo;
  const candidates = [];

  // Cache loaded books so we can check current live enabled/disabled status
  const bookCache = new Map();
  const getBook = async (bookName) => {
    if (!bookName) return null;
    if (bookCache.has(bookName)) return bookCache.get(bookName);
    let data = null;
    if (typeof loadWI === 'function') {
      try { data = await loadWI(bookName); } catch { data = null; }
    }
    bookCache.set(bookName, data);
    return data;
  };

  if (snapshot?.activatedWI?.length) {
    // Exact entries activated when this message was generated!
    for (let i = 0; i < snapshot.activatedWI.length; i++) {
      const e = snapshot.activatedWI[i];
      const bookName = e.world || '未知世界书';
      const bookData = await getBook(bookName);
      const liveEntry = bookData?.entries?.[e.uid] ?? Object.values(bookData?.entries || {}).find(x => String(x?.uid) === String(e.uid));
      const enabled = liveEntry ? !liveEntry.disable : !e.disable;
      const rawContent = liveEntry ? String(liveEntry.content || '') : String(e.content || '');
      const resolvedContent = safeSubstitute(rawContent);
      const posLabel = WI_POSITION_LABELS[e.position] ?? `位置 ${e.position ?? '?'}`;
      const depthSuffix = Number(e.position) === 4 ? ` ${e.depth ?? 4}` : '';
      const triggerTag = e.constant ? '常驻(蓝灯)' : '本次触发(绿灯)';

      candidates.push({
        uid: `wi:${bookName}:${e.uid}`,
        category: 'worldinfo',
        subType: 'worldinfo_entry',
        title: (liveEntry?.comment || e.comment || (Array.isArray(e.key) ? e.key.slice(0, 3).join(', ') : '') || `条目 #${e.uid}`).trim(),
        subtitle: `${bookName} · #${e.uid} · ${triggerTag} · ${posLabel}${depthSuffix}`,
        enabled,
        order: i,
        rawContent,
        resolvedContent,
        tokens: 0,
        editable: Boolean(bookName && bookName !== '未知世界书'),
        toggleable: Boolean(bookName && bookName !== '未知世界书'),
        jumpable: Boolean(bookName && bookName !== '未知世界书'),
        meta: {
          bookName,
          entryUid: e.uid,
          constant: Boolean(e.constant),
          keys: Array.isArray(e.key) ? e.key : [],
          position: e.position,
          depth: e.depth,
          wiOrder: e.order,
          fromSnapshot: true,
        },
      });
    }
  } else {
    // Live pre-send scan of all active world books
    const ctx = getSTContext();
    const chat = Array.isArray(ctx?.chat) ? ctx.chat : [];
    const scanDepth = Number(mods.worldInfo?.world_info_depth ?? 4) || 4;
    const recentSlice = chat.slice(-Math.max(2, scanDepth));
    const inputDraft = document.querySelector('#send_textarea')?.value || '';
    const recentTextLower = (recentSlice.map(m => m?.mes || '').join('\n') + '\n' + inputDraft).toLowerCase();

    const activeBooks = discoverActiveWorldBooks(mods);
    let idxCounter = 0;

    for (const bookName of activeBooks) {
      const bookData = await getBook(bookName);
      if (!bookData?.entries) continue;

      const entries = Object.values(bookData.entries);
      for (const e of entries) {
        if (!e) continue;
        const enabled = !e.disable;
        const isConstant = Boolean(e.constant);
        const matchedKey = enabled && !isConstant ? matchWorldInfoKeys(e, recentTextLower) : null;

        if (!enabled && !includeDisabled) continue;
        if (enabled && !isConstant && !matchedKey) continue;

        const rawContent = String(e.content || '');
        if (!rawContent.trim()) continue;
        const resolvedContent = enabled ? safeSubstitute(rawContent) : rawContent;
        const posLabel = WI_POSITION_LABELS[e.position] ?? `位置 ${e.position ?? '?'}`;
        const depthSuffix = Number(e.position) === 4 ? ` ${e.depth ?? 4}` : '';
        const triggerTag = !enabled ? '已关闭' : (isConstant ? '常驻(蓝灯)' : `命中: ${matchedKey}`);

        candidates.push({
          uid: `wi:${bookName}:${e.uid}`,
          category: 'worldinfo',
          subType: 'worldinfo_entry',
          title: (e.comment || (Array.isArray(e.key) ? e.key.slice(0, 3).join(', ') : '') || `条目 #${e.uid}`).trim(),
          subtitle: `${bookName} · #${e.uid} · ${triggerTag} · ${posLabel}${depthSuffix}`,
          enabled,
          order: idxCounter++,
          rawContent,
          resolvedContent,
          tokens: 0,
          editable: true,
          toggleable: true,
          jumpable: true,
          meta: {
            bookName,
            entryUid: e.uid,
            constant: isConstant,
            keys: Array.isArray(e.key) ? e.key : [],
            position: e.position,
            depth: e.depth,
            wiOrder: e.order,
            fromSnapshot: false,
          },
        });
      }
    }
  }

  const counts = await countTokensBatch(candidates.map(c => c.resolvedContent));
  candidates.forEach((c, idx) => { c.tokens = counts[idx]; });
  return candidates;
}

/**
 * Scan TavernHelper scripts that look like they inject prompts.
 */
function findPromptInjectingTHScripts() {
  const th = window.TavernHelper;
  if (typeof th?.getScriptTrees !== 'function') return [];

  const scopes = ['global', 'character', 'preset'];
  const scopeLabels = { global: '全局脚本', character: '角色脚本', preset: '预设脚本' };
  const found = [];

  const walk = (trees, scope, folder = '') => {
    if (!Array.isArray(trees)) return;
    for (const node of trees) {
      if (node?.type === 'folder') {
        walk(node.scripts, scope, node.name || '');
      } else if (node?.type === 'script') {
        const code = String(node.content || '');
        if (/injectPrompts|setExtensionPrompt|CHAT_COMPLETION_PROMPT_READY|GENERATE_BEFORE_COMBINE_PROMPTS|extension_prompts/.test(code)) {
          found.push({
            id: String(node.id),
            name: node.name || '未命名脚本',
            scope,
            scopeLabel: scopeLabels[scope],
            folder,
            enabled: Boolean(node.enabled),
            codeLength: code.length,
          });
        }
      }
    }
  };

  for (const scope of scopes) {
    try {
      const trees = th.getScriptTrees({ type: scope });
      walk(trees, scope);
    } catch { /* scope may not be active */ }
  }
  return found;
}

/**
 * Collect Extension Prompts (`extension_prompts`), muted extensions,
 * dynamic script mutations (caught in snapshot), and prompt-injecting TavernHelper scripts.
 */
async function collectInjectionItems(mods, snapshot, mutedMap, knownTextsSet) {
  const ctx = getSTContext();
  const extPrompts = snapshot?.extensionPrompts || ctx?.extensionPrompts || mods.script?.extension_prompts || {};
  const candidates = [];
  let orderIdx = 0;

  // 1. Standard SillyTavern extension_prompts
  const allKeys = new Set([
    ...Object.keys(extPrompts || {}),
    ...Object.keys(mutedMap || {}),
  ]);

  for (const key of allKeys) {
    // Skip SillyTavern's internal World Info depth injection channels (`customDepthWI_*`, etc.)
    // because those entries are already counted in the World Info category!
    if (/^(customDepthWI_|WI_|worldInfo)/i.test(key)) continue;

    const liveEntry = (ctx?.extensionPrompts || mods.script?.extension_prompts || {})[key];
    const snapEntry = extPrompts?.[key];
    const mutedRecord = mutedMap?.[key];
    const entry = liveEntry || snapEntry || mutedRecord;
    if (!entry) continue;

    const isMuted = Boolean(mutedRecord?.muted);
    const rawContent = isMuted
      ? String(mutedRecord.originalValue || '')
      : String(entry.value || '');

    if (!rawContent.trim()) continue;

    const resolvedContent = isMuted ? rawContent : safeSubstitute(rawContent);
    const label = KNOWN_EXTENSION_LABELS[key] || (
      key.startsWith('tavern_helper') || key.startsWith('th_')
        ? `酒馆助手注入 · ${key}`
        : `扩展注入 · ${key}`
    );
    const posLabel = EXT_POSITION_LABELS[entry.position] ?? `pos:${entry.position ?? '?'}`;
    const depthStr = entry.depth !== undefined ? ` @D${entry.depth}` : '';
    const roleStr = ROLE_LABELS[entry.role] || 'system';

    candidates.push({
      uid: `ext:${key}`,
      category: 'injection',
      subType: key === '2_floating_prompt' ? 'authors_note' : 'extension_prompt',
      title: label,
      subtitle: `key: ${key} · ${roleStr} · ${posLabel}${depthStr}`,
      enabled: !isMuted,
      order: orderIdx++,
      rawContent,
      resolvedContent,
      tokens: 0,
      editable: true,
      toggleable: true,
      jumpable: true,
      meta: {
        extKey: key,
        position: entry.position ?? 1,
        depth: entry.depth ?? 4,
        role: entry.role ?? 0,
        scan: Boolean(entry.scan),
      },
    });
  }

  // 2. Dynamic / unattributed injections discovered by diffing final CHAT_COMPLETION_PROMPT_READY payload
  if (Array.isArray(snapshot?.finalChat) && snapshot.finalChat.length) {
    const chatTexts = new Set(
      (ctx?.chat || []).map(m => String(m?.mes || '').trim()).filter(Boolean),
    );
    const normalize = (s) => String(s || '').replace(/\s+/g, ' ').trim();
    const knownNorms = [...knownTextsSet].map(normalize).filter(s => s.length >= 24);

    for (let i = 0; i < snapshot.finalChat.length; i++) {
      const msg = snapshot.finalChat[i];
      const text = typeof msg?.content === 'string'
        ? msg.content
        : Array.isArray(msg?.content)
          ? msg.content.map(p => (typeof p === 'string' ? p : p?.text || '')).join('\n')
          : '';
      const trimmed = text.trim();
      if (!trimmed || trimmed.length < 16) continue;
      if (chatTexts.has(trimmed)) continue;

      const norm = normalize(trimmed);
      // Skip if this message is already substantially covered by preset / WI / character / ext_prompts
      const covered = knownNorms.some(k => norm.includes(k) || k.includes(norm));
      if (covered) continue;

      // Also skip if it matches any already-collected extension prompt
      const coveredByExt = candidates.some(c => {
        const cn = normalize(c.resolvedContent);
        return cn.length >= 16 && (norm.includes(cn) || cn.includes(norm));
      });
      if (coveredByExt) continue;

      const preview = trimmed.slice(0, 36).replace(/\n/g, ' ');
      candidates.push({
        uid: `dyn:${i}:${trimmed.length}`,
        category: 'injection',
        subType: 'dynamic_injection',
        title: `动态/脚本注入 #${i + 1}（${preview}${trimmed.length > 36 ? '…' : ''}）`,
        subtitle: `最终请求第 ${i + 1} 条 · role: ${msg.role || 'system'} · 未归属预设/世界书（多为酒馆助手或插件运行时注入）`,
        enabled: true,
        order: 1000 + i,
        rawContent: trimmed,
        resolvedContent: trimmed,
        tokens: 0,
        editable: false,
        toggleable: false,
        jumpable: true,
        meta: {
          payloadIndex: i,
          role: msg.role || 'system',
        },
      });
    }
  }

  const counts = await countTokensBatch(candidates.map(c => c.resolvedContent));
  candidates.forEach((c, idx) => { c.tokens = counts[idx]; });

  // 3. Attach prompt-injecting TavernHelper scripts as quick-toggle reference cards (0 direct tokens to avoid double-count)
  const thScripts = findPromptInjectingTHScripts();
  for (const sc of thScripts) {
    candidates.push({
      uid: `thscript:${sc.scope}:${sc.id}`,
      category: 'injection',
      subType: 'th_script',
      title: `酒馆助手脚本 · ${sc.name}`,
      subtitle: `${sc.scopeLabel}${sc.folder ? ` / ${sc.folder}` : ''} · 含提示词注入代码（可直接开关或跳转）`,
      enabled: sc.enabled,
      order: 2000 + orderIdx++,
      rawContent: '',
      resolvedContent: '',
      tokens: 0,
      isAuxiliary: true,
      editable: false,
      toggleable: true,
      jumpable: true,
      meta: {
        scriptId: sc.id,
        scope: sc.scope,
        scriptName: sc.name,
      },
    });
  }

  return candidates;
}

/**
 * Collect Character Card & User Persona fields.
 */
async function collectCharacterItems() {
  const ctx = getSTContext();
  const char = ctx?.characters?.[ctx?.characterId];
  const powerUser = ctx?.powerUserSettings;
  const candidates = [];

  if (char) {
    const data = char.data || {};
    const fields = [
      { key: 'description', label: '角色描述 (Description)', val: char.description ?? data.description ?? '', dom: '#description_textarea' },
      { key: 'personality', label: '角色性格 (Personality)', val: char.personality ?? data.personality ?? '', dom: '#personality_textarea' },
      { key: 'scenario', label: '场景设定 (Scenario)', val: char.scenario ?? data.scenario ?? '', dom: '#scenario_textarea' },
      { key: 'mes_example', label: '示例对话 (Example Messages)', val: char.mes_example ?? data.mes_example ?? '', dom: '#mes_example_textarea' },
      { key: 'system_prompt', label: '角色系统提示 (System Prompt)', val: data.system_prompt ?? '', dom: '#system_prompt' },
      { key: 'post_history_instructions', label: '角色历史后指令 (PHI)', val: data.post_history_instructions ?? '', dom: '#post_history_instructions' },
    ];

    fields.forEach((f, idx) => {
      const raw = String(f.val || '');
      if (!raw.trim()) return;
      candidates.push({
        uid: `char:${f.key}`,
        category: 'character',
        subType: 'character_field',
        title: `${char.name || '当前角色'} · ${f.label}`,
        subtitle: `角色卡字段 · ${f.key}`,
        enabled: true,
        order: idx,
        rawContent: raw,
        resolvedContent: safeSubstitute(raw),
        tokens: 0,
        editable: true,
        toggleable: false,
        jumpable: true,
        meta: {
          fieldKey: f.key,
          domSelector: f.dom,
          charName: char.name || '',
        },
      });
    });
  }

  const personaText = String(
    powerUser?.persona_description ||
    document.querySelector('#persona_description')?.value ||
    '',
  );
  if (personaText.trim()) {
    candidates.push({
      uid: 'char:persona',
      category: 'character',
      subType: 'persona',
      title: `用户人设 (Persona)${ctx?.name1 ? ` · ${ctx.name1}` : ''}`,
      subtitle: '当前启用的用户人设描述',
      enabled: true,
      order: 99,
      rawContent: personaText,
      resolvedContent: safeSubstitute(personaText),
      tokens: 0,
      editable: true,
      toggleable: false,
      jumpable: true,
      meta: {
        fieldKey: 'persona_description',
        domSelector: '#persona_description',
      },
    });
  }

  const counts = await countTokensBatch(candidates.map(c => c.resolvedContent));
  candidates.forEach((c, idx) => { c.tokens = counts[idx]; });
  return candidates;
}

export const LEAK_RULES = [
  {
    id: 'html_comment',
    label: '正文注释 <!-- -->',
    scriptName: 'TokenLens-不发送正文注释',
    findRegex: '/<!--[\\s\\S]*?-->/g',
    testRe: /<!--[\s\S]*?-->/g,
  },
  {
    id: 'alt_comment_bang',
    label: '异体注释 <-! > / <!- ->',
    scriptName: 'TokenLens-不发送异体注释',
    findRegex: '/(?:<-[!][^>]*?>|<![-][\\s\\S]*?->)/g',
    testRe: /(?:<-[!][^>]*?>|<![-][\s\S]*?->)/g,
  },
  {
    id: 'image_tag',
    label: '<image> 生图标签',
    scriptName: 'TokenLens-不发送image标签',
    findRegex: '/<image\\b[\\s\\S]*?<\\/image>/gi',
    testRe: /<image\b[\s\S]*?<\/image>/gi,
  },
  {
    id: 'thinking_tag',
    label: '<thinking> 思考过程',
    scriptName: 'TokenLens-不发送thinking思考',
    findRegex: '/<think(?:ing)?\\b[\\s\\S]*?<\\/think(?:ing)?>/gi',
    testRe: /<think(?:ing)?\b[\s\S]*?<\/think(?:ing)?>/gi,
  },
  {
    id: 'pocket_status',
    label: '<pocket_status> 状态栏',
    scriptName: 'TokenLens-不发送pocket_status',
    findRegex: '/<pocket_status\\b[\\s\\S]*?<\\/pocket_status>/gi',
    testRe: /<pocket_status\b[\s\S]*?<\/pocket_status>/gi,
  },
  {
    id: 'style_tag',
    label: '<style> 内嵌样式',
    scriptName: 'TokenLens-不发送style样式',
    findRegex: '/<style\\b[\\s\\S]*?<\\/style>/gi',
    testRe: /<style\b[\s\S]*?<\/style>/gi,
  },
  {
    id: 'details_tag',
    label: '<details> 折叠块',
    scriptName: 'TokenLens-不发送details折叠块',
    findRegex: '/<details\\b[\\s\\S]*?<\\/details>/gi',
    testRe: /<details\b[\s\S]*?<\/details>/gi,
  },
];

function applyPromptRegex(mods, text, isUser, depth) {
  const fn = mods.regex?.getRegexedString;
  if (typeof fn !== 'function') return text;
  const placement = isUser
    ? (mods.regex?.regex_placement?.USER_INPUT ?? 1)
    : (mods.regex?.regex_placement?.AI_OUTPUT ?? 2);
  try {
    const out = fn(text, placement, { isPrompt: true, depth });
    return typeof out === 'string' ? out : text;
  } catch {
    return text;
  }
}

function compileSTRegex(findRegex) {
  const raw = String(findRegex || '');
  if (!raw) return null;
  const m = raw.match(/^\/([\s\S]+)\/([gimsuy]*)$/);
  try {
    if (m) return new RegExp(m[1], m[2]);
    return new RegExp(raw, 'g');
  } catch {
    return null;
  }
}

function getActivePromptRegexScripts(mods) {
  const ctx = getSTContext();
  const seen = new Set();
  const out = [];

  const pushList = (arr, defaultScope) => {
    if (!Array.isArray(arr)) return;
    for (const s of arr) {
      if (!s || s.disabled || s.markdownOnly) continue;
      // Include both promptOnly:true AND dual-mode (!markdownOnly && !promptOnly)
      const dedupKey = s.id ? `id:${s.id}` : `pat:${s.scriptName}:${s.findRegex}`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);
      const re = compileSTRegex(s.findRegex);
      const placement = Array.isArray(s.placement) ? s.placement.map(Number) : [1, 2];
      out.push({
        rawScript: s,
        id: String(s.id || ''),
        name: s.scriptName || '未命名正则',
        scope: defaultScope,
        placement,
        minDepth: s.minDepth !== null && s.minDepth !== undefined && s.minDepth !== '' ? Number(s.minDepth) : null,
        maxDepth: s.maxDepth !== null && s.maxDepth !== undefined && s.maxDepth !== '' ? Number(s.maxDepth) : null,
        replaceString: String(s.replaceString ?? ''),
        re,
      });
    }
  };

  // 1. Prefer SillyTavern's native getRegexScripts() which includes global + scoped + preset + regex preset scripts
  if (typeof mods.regex?.getRegexScripts === 'function') {
    try {
      pushList(mods.regex.getRegexScripts({ allowedOnly: true }), '正则');
    } catch {
      try { pushList(mods.regex.getRegexScripts(), '正则'); } catch { /* ignore */ }
    }
  }

  // 2. Fallback / supplement from known ST stores
  pushList(ctx?.extensionSettings?.regex, '全局');
  const char = ctx?.characters?.[ctx?.characterId];
  pushList(char?.data?.extensions?.regex_scripts, '角色');
  const oai = mods.openai?.oai_settings || ctx?.chatCompletionSettings;
  pushList(oai?.extensions?.regex_scripts, '预设');
  try {
    const pm = ctx?.getPresetManager?.('openai');
    const selectedName = pm?.getSelectedPresetName?.();
    const presetObj = selectedName && pm?.getCompletionPresetByName ? pm.getCompletionPresetByName(selectedName) : null;
    pushList(presetObj?.extensions?.regex_scripts, '预设');
  } catch { /* ignore */ }

  return out;
}

function traceMatchedRegexes(mods, rawText, isUser, depth, activeScripts) {
  if (!rawText || !activeScripts.length) return [];
  const placementCode = isUser ? 1 : 2;
  const runNative = typeof mods.regex?.runRegexScript === 'function' ? mods.regex.runRegexScript : null;
  const matched = [];
  let current = rawText;

  for (const s of activeScripts) {
    if (s.placement.length && !s.placement.includes(placementCode)) continue;
    if (s.minDepth !== null && depth < s.minDepth) continue;
    if (s.maxDepth !== null && depth > s.maxDepth) continue;
    try {
      let next = current;
      let matchCount = 1;
      if (runNative) {
        const res = runNative(s.rawScript, current);
        if (typeof res === 'string') next = res;
      } else if (s.re) {
        const flags = s.re.flags.includes('g') ? s.re.flags : `${s.re.flags}g`;
        const re = new RegExp(s.re.source, flags);
        const hits = current.match(re);
        if (!hits || !hits.length) continue;
        matchCount = hits.length;
        next = current.replace(s.re, s.replaceString);
      }
      if (next === current) continue;
      if (s.re) {
        try {
          const flags = s.re.flags.includes('g') ? s.re.flags : `${s.re.flags}g`;
          const hits = current.match(new RegExp(s.re.source, flags));
          if (hits?.length) matchCount = hits.length;
        } catch { /* ignore */ }
      }
      const deltaChars = Math.max(0, current.length - next.length);
      matched.push({
        id: s.id,
        name: s.name,
        scope: s.scope,
        matchCount,
        removedChars: deltaChars,
      });
      current = next;
    } catch { /* ignore */ }
  }
  return matched;
}

function findSuspiciousPromptRegexes() {
  const ctx = getSTContext();
  const list = [];
  const globalRegex = ctx?.extensionSettings?.regex;
  const char = ctx?.characters?.[ctx?.characterId];
  const charRegex = char?.data?.extensions?.regex_scripts;
  for (const script of [...(Array.isArray(globalRegex) ? globalRegex : []), ...(Array.isArray(charRegex) ? charRegex : [])]) {
    if (!script || script.disabled || !script.promptOnly) continue;
    const pat = String(script.findRegex || '');
    if (pat.includes('¥')) {
      list.push({
        name: script.scriptName || '未命名正则',
        reason: '正则中疑似包含全角 ¥ 符号而非反斜杠 \\，会导致无法匹配',
      });
    }
  }
  return list;
}

/**
 * Collect Chat History token breakdown (total + heaviest individual floors),
 * applying SillyTavern's real `isPrompt: true` regex pipeline so counts reflect
 * what is ACTUALLY sent to the AI, plus auditing regex effectiveness & leaks.
 */
async function collectHistoryItems(mods, targetMesId = null) {
  const ctx = getSTContext();
  const chat = Array.isArray(ctx?.chat) ? ctx.chat : [];
  const emptyAudit = {
    engineAvailable: typeof mods.regex?.getRegexedString === 'function',
    filteredFloors: 0,
    totalSavedTokens: 0,
    filteredSamples: [],
    leaks: [],
    suspiciousScripts: findSuspiciousPromptRegexes(),
  };
  if (!chat.length) return { items: [], totalHistoryTokens: 0, messageCount: 0, regexAudit: emptyAudit };

  const maxIdx = targetMesId !== null && targetMesId !== undefined
    ? Math.min(chat.length - 1, Number(targetMesId))
    : chat.length - 1;

  const activePromptRegexes = getActivePromptRegexScripts(mods);
  const tokenLensRules = Array.isArray(ctx?.extensionSettings?.tokenlens?.mergedRules)
    ? ctx.extensionSettings.tokenlens.mergedRules
    : [];
  const visibleMessages = [];
  for (let i = 0; i <= maxIdx; i++) {
    const m = chat[i];
    if (!m || m.is_system) continue;
    const rawText = String(m.mes || '');
    if (!rawText.trim()) continue;
    const depth = maxIdx - i;
    const isUser = Boolean(m.is_user);
    const afterST = applyPromptRegex(mods, rawText, isUser, depth);
    const tlRes = tokenLensRules.length
      ? applyTokenLensRulesToText(afterST, tokenLensRules)
      : { text: afterST, changed: false, matchedLabels: [] };
    const sentText = tlRes.text;
    const wasFiltered = sentText !== rawText;
    const matchedRegexes = wasFiltered
      ? traceMatchedRegexes(mods, rawText, isUser, depth, activePromptRegexes)
      : [];
    if (tlRes.changed) {
      const labelSummary = tlRes.matchedLabels.slice(0, 2).join('、');
      matchedRegexes.push({
        id: 'tl-dual-guard',
        name: `TokenLens 双保险${labelSummary ? `·${labelSummary}` : ''}`,
        scope: '插件',
        matchCount: tlRes.matchedLabels.length || 1,
        removedChars: Math.max(0, afterST.length - sentText.length),
      });
    }
    visibleMessages.push({
      mesId: i,
      msg: m,
      rawText,
      sentText,
      wasFiltered,
      matchedRegexes,
    });
  }

  const sentCounts = await countTokensBatch(visibleMessages.map(v => v.sentText));
  const filteredEntries = visibleMessages.filter(v => v.wasFiltered);
  const rawCountsForFiltered = filteredEntries.length
    ? await countTokensBatch(filteredEntries.map(v => v.rawText))
    : [];
  const rawCountByMesId = new Map();
  filteredEntries.forEach((v, idx) => rawCountByMesId.set(v.mesId, rawCountsForFiltered[idx]));

  let totalHistoryTokens = 0;
  let totalSavedTokens = 0;
  let filteredFloors = 0;

  const enriched = visibleMessages.map((v, idx) => {
    const sentTokens = sentCounts[idx];
    const rawTokens = v.wasFiltered ? (rawCountByMesId.get(v.mesId) ?? sentTokens) : sentTokens;
    const savedTokens = Math.max(0, rawTokens - sentTokens);
    if (savedTokens > 0) {
      totalSavedTokens += savedTokens;
      filteredFloors++;
    }
    totalHistoryTokens += sentTokens;
    return { ...v, tokens: sentTokens, rawTokens, savedTokens };
  });

  // Detect leaked tags/comments that are STILL inside sentText after prompt-only regexes
  const leakCandidates = [];
  for (const rule of LEAK_RULES) {
    let matchedText = '';
    let matchCount = 0;
    let floorCount = 0;
    const samples = [];
    for (const v of enriched) {
      const matches = v.sentText.match(rule.testRe);
      if (matches && matches.length) {
        floorCount++;
        matchCount += matches.length;
        matchedText += matches.join('\n') + '\n';
        samples.push({
          mesId: v.mesId,
          sender: v.msg.name || (v.msg.is_user ? '用户' : 'AI'),
          sentText: v.sentText,
          sentTokens: v.tokens,
          matchCount: matches.length,
          matchedChars: matches.reduce((s, m) => s + m.length, 0),
        });
      }
    }
    if (matchCount > 0) {
      samples.sort((a, b) => b.matchedChars - a.matchedChars);
      leakCandidates.push({
        id: rule.id,
        label: rule.label,
        scriptName: rule.scriptName,
        findRegex: rule.findRegex,
        matchCount,
        floorCount,
        matchedText,
        samples: samples.slice(0, 8),
        tokens: 0,
      });
    }
  }
  if (leakCandidates.length) {
    const leakTokenCounts = await countTokensBatch(leakCandidates.map(l => l.matchedText));
    leakCandidates.forEach((l, idx) => {
      l.tokens = leakTokenCounts[idx];
      delete l.matchedText;
    });
  }
  const leaks = leakCandidates.filter(l => l.tokens >= 10).sort((a, b) => b.tokens - a.tokens);

  const filteredSamples = enriched
    .filter(v => v.savedTokens > 0)
    .sort((a, b) => b.savedTokens - a.savedTokens)
    .slice(0, 10)
    .map(v => ({
      mesId: v.mesId,
      sender: v.msg.name || (v.msg.is_user ? '用户' : 'AI'),
      rawText: v.rawText,
      sentText: v.sentText,
      rawTokens: v.rawTokens,
      sentTokens: v.tokens,
      savedTokens: v.savedTokens,
      matchedRegexes: v.matchedRegexes || [],
    }));

  // Sort by actual sent tokens desc to highlight heaviest floors, keep top 25
  const heavy = [...enriched]
    .sort((a, b) => b.tokens - a.tokens)
    .slice(0, 25);

  const items = heavy.map((h) => {
    const sender = h.msg.name || (h.msg.is_user ? '用户' : 'AI');
    const preview = h.sentText.replace(/\s+/g, ' ').trim().slice(0, 44);
    const hasHtml = /<(div|style|table|details|section|iframe|script|image|pocket_status)\b|<!--/i.test(h.sentText);
    const savedTag = h.savedTokens > 0 ? ` · 正则已省 -${h.savedTokens >= 1000 ? (h.savedTokens / 1000).toFixed(1) + 'k' : h.savedTokens}t` : '';
    return {
      uid: `hist:${h.mesId}`,
      category: 'history',
      subType: 'chat_message',
      title: `#${h.mesId}楼 · ${sender}${hasHtml ? ' [含标签/注释]' : ''}`,
      subtitle: `${preview || '(经正则过滤后为空)'}${h.sentText.length > 44 ? '…' : ''}${savedTag}`,
      enabled: !h.msg.is_system,
      order: h.mesId,
      rawContent: h.sentText,
      resolvedContent: h.sentText,
      tokens: h.tokens,
      editable: false,
      toggleable: true,
      jumpable: true,
      meta: {
        mesId: h.mesId,
        sender,
        isUser: Boolean(h.msg.is_user),
        hasHtml,
        rawTokens: h.rawTokens,
        savedTokens: h.savedTokens,
        originalRaw: h.rawText,
        matchedRegexes: h.matchedRegexes || [],
      },
    };
  });

  const shownTokens = heavy.reduce((s, h) => s + h.tokens, 0);
  const restCount = enriched.length - heavy.length;
  const restTokens = Math.max(0, totalHistoryTokens - shownTokens);
  if (restCount > 0 && restTokens > 0) {
    items.push({
      uid: 'hist:__rest__',
      category: 'history',
      subType: 'chat_rest_summary',
      title: `其余 ${restCount} 条较短消息汇总`,
      subtitle: `共 ${enriched.length} 条可见楼层，上方仅列出实发占用最高的 ${heavy.length} 条`,
      enabled: true,
      order: 999999,
      rawContent: '',
      resolvedContent: '',
      tokens: restTokens,
      editable: false,
      toggleable: false,
      jumpable: false,
      meta: { restCount },
    });
  }

  return {
    items,
    totalHistoryTokens,
    messageCount: enriched.length,
    regexAudit: {
      engineAvailable: typeof mods.regex?.getRegexedString === 'function',
      filteredFloors,
      totalSavedTokens,
      filteredSamples,
      leaks,
      suspiciousScripts: findSuspiciousPromptRegexes(),
    },
  };
}

/**
 * Universal audit for third-party extension/script injections:
 * scans enabled injection texts for leftover dirty tags/comments that
 * the source plugin may have failed to exclude before injecting.
 */
async function auditInjectionLeaks(injectionItems) {
  const findings = [];
  const textsToCount = [];
  const refs = [];

  for (const item of injectionItems) {
    if (!item.enabled || item.isAuxiliary || !item.resolvedContent) continue;
    const itemLeaks = [];
    for (const rule of LEAK_RULES) {
      const matches = item.resolvedContent.match(rule.testRe);
      if (!matches || !matches.length) continue;
      const joined = matches.join('\n');
      const entry = {
        ruleId: rule.id,
        label: rule.label,
        findRegex: rule.findRegex,
        matchCount: matches.length,
        tokens: 0,
      };
      itemLeaks.push(entry);
      textsToCount.push(joined);
      refs.push(entry);
    }
    if (itemLeaks.length) {
      item.meta = { ...(item.meta || {}), leaks: itemLeaks };
      findings.push({
        uid: item.uid,
        extKey: item.meta?.extKey || '',
        title: item.title,
        leaks: itemLeaks,
        jumpable: Boolean(item.jumpable),
      });
    }
  }

  if (textsToCount.length) {
    const counts = await countTokensBatch(textsToCount);
    refs.forEach((entry, idx) => { entry.tokens = counts[idx]; });
  }

  const significant = [];
  let totalLeakTokens = 0;
  for (const f of findings) {
    const kept = f.leaks.filter(l => l.tokens >= 8);
    if (!kept.length) continue;
    const sum = kept.reduce((s, l) => s + l.tokens, 0);
    totalLeakTokens += sum;
    significant.push({ ...f, leaks: kept, totalTokens: sum });
  }
  significant.sort((a, b) => b.totalTokens - a.totalTokens);

  return {
    totalLeakTokens,
    affectedCount: significant.length,
    findings: significant,
  };
}

/**
 * Main entry: Build a complete token breakdown report.
 * @param {object} options
 * @param {object|null} options.snapshot - Captured snapshot for a specific message (null for live mode)
 * @param {number|null} options.mesId - Message ID being inspected (null for live mode)
 * @param {boolean} options.includeDisabled - Whether to include disabled preset/WI entries
 * @param {Record<string, any>} options.mutedExtensions - Map of extension prompts muted by TokenLens
 */
export async function collectBreakdown({
  snapshot = null,
  mesId = null,
  includeDisabled = false,
  mutedExtensions = {},
} = {}) {
  const mods = await loadSTModules();

  const [presetItems, wiItems, charItems, historyRes] = await Promise.all([
    collectPresetItems(mods, includeDisabled),
    collectWorldInfoItems(mods, snapshot, includeDisabled),
    collectCharacterItems(),
    collectHistoryItems(mods, mesId),
  ]);

  // Build known texts set so dynamic injection diffing doesn't double-count
  const knownTexts = new Set();
  for (const item of [...presetItems, ...wiItems, ...charItems]) {
    if (item.resolvedContent) knownTexts.add(item.resolvedContent);
  }

  const injectionItems = await collectInjectionItems(mods, snapshot, mutedExtensions, knownTexts);
  const injectionAudit = await auditInjectionLeaks(injectionItems);

  const allItems = [
    ...presetItems,
    ...wiItems,
    ...injectionItems,
    ...charItems,
    ...historyRes.items,
  ];

  // Category totals (only count enabled non-auxiliary items)
  const totals = {
    preset: 0,
    worldinfo: 0,
    injection: 0,
    character: 0,
    history: 0,
  };
  for (const item of allItems) {
    if (item.enabled && !item.isAuxiliary && totals[item.category] !== undefined) {
      totals[item.category] += item.tokens;
    }
  }

  const estimatedTotal = Object.values(totals).reduce((a, b) => a + b, 0);

  // If snapshot captured the real final API payload, count exact payload tokens too
  let actualPayloadTokens = null;
  if (Array.isArray(snapshot?.finalChat) && snapshot.finalChat.length) {
    const joined = snapshot.finalChat.map(m => {
      if (typeof m?.content === 'string') return m.content;
      if (Array.isArray(m?.content)) return m.content.map(p => p?.text || '').join('\n');
      return '';
    });
    const counts = await countTokensBatch(joined);
    // Add ~4 tokens per message role overhead for Chat Completion
    actualPayloadTokens = counts.reduce((a, b) => a + b, 0) + snapshot.finalChat.length * 4;
  }

  return {
    mode: snapshot ? 'snapshot' : 'live',
    mesId,
    capturedAt: snapshot?.capturedAt || Date.now(),
    maxContext: getMaxContextTokens(),
    totalTokens: actualPayloadTokens ?? estimatedTotal,
    estimatedTotal,
    actualPayloadTokens,
    totals,
    historyMessageCount: historyRes.messageCount,
    regexAudit: historyRes.regexAudit,
    injectionAudit,
    items: allItems,
  };
}
