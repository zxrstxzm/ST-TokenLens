/**
 * ST-TokenLens · Live Mutation & Native Jump Actions
 * Handles real-time ON/OFF toggling, inline content editing & saving,
 * and one-click jumping + highlighting inside SillyTavern's native UI.
 */

import { getSTContext } from './tokenizer.js';
import { loadSTModules, getActivePromptOrder } from './collector.js';

function toast(kind, msg) {
  const api = window.toastr;
  if (api && typeof api[kind] === 'function') {
    api[kind](msg, 'Token透视镜');
  } else {
    console.log(`[TokenLens:${kind}] ${msg}`);
  }
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

async function waitForElement(selector, timeoutMs = 2600, root = document) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const el = root.querySelector(selector);
    if (el) return el;
    await sleep(80);
  }
  return null;
}

/**
 * Scroll element into view and play a crisp highlight pulse animation.
 */
export function highlightElement(el) {
  if (!el) return;
  try {
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  } catch {
    el.scrollIntoView();
  }
  el.classList.remove('tl-jump-highlight');
  // Force reflow to restart animation
  void el.offsetWidth;
  el.classList.add('tl-jump-highlight');
  setTimeout(() => el.classList.remove('tl-jump-highlight'), 2600);
}

function ensureDrawerOpen(drawerSelector, buttonSelector) {
  const drawer = document.querySelector(drawerSelector);
  if (!drawer) return false;
  const isClosed =
    drawer.classList.contains('closedDrawer') ||
    drawer.classList.contains('closedIcon') ||
    getComputedStyle(drawer).display === 'none';
  if (isClosed) {
    const btn = document.querySelector(buttonSelector);
    if (btn) {
      btn.click();
      return true;
    }
  }
  return false;
}

/**
 * Toggle an item ON or OFF in real time.
 * @param {object} item
 * @param {boolean} nextEnabled
 * @param {object} runtime - { mutedExtensions, savePluginSettings }
 * @returns {Promise<boolean>}
 */
export async function toggleItem(item, nextEnabled, runtime) {
  const mods = await loadSTModules();
  const ctx = getSTContext();

  switch (item.subType) {
    case 'preset_prompt': {
      const oaiSettings = mods.openai?.oai_settings || ctx?.chatCompletionSettings;
      const promptManager = mods.openai?.promptManager;
      const orderList = getActivePromptOrder(oaiSettings, promptManager);
      const entry = orderList.find(o => o.identifier === item.meta.identifier);
      if (!entry) throw new Error(`未在当前预设排序中找到条目：${item.meta.identifier}`);
      entry.enabled = Boolean(nextEnabled);
      try { promptManager?.render?.(); } catch { /* ignore */ }
      try { promptManager?.saveServiceSettings?.(); } catch { /* ignore */ }
      try { (mods.script?.saveSettingsDebounced || ctx?.saveSettingsDebounced)?.(); } catch { /* ignore */ }
      toast('success', `预设条目「${item.title}」已${nextEnabled ? '开启' : '关闭'}`);
      return true;
    }

    case 'worldinfo_entry': {
      const { bookName, entryUid } = item.meta;
      const loadWI = mods.worldInfo?.loadWorldInfo;
      const saveWI = mods.worldInfo?.saveWorldInfo;

      if (typeof loadWI === 'function' && typeof saveWI === 'function') {
        const data = await loadWI(bookName);
        if (!data?.entries) throw new Error(`无法加载世界书：${bookName}`);
        const target = data.entries[entryUid] ?? Object.values(data.entries).find(e => String(e?.uid) === String(entryUid));
        if (!target) throw new Error(`世界书「${bookName}」中未找到条目 #${entryUid}`);
        target.disable = !nextEnabled;
        await saveWI(bookName, data, true);
        // Refresh native WI editor UI if currently viewing this book
        const curBook = document.querySelector('#world_editor_select option:checked')?.textContent?.trim();
        if (curBook === bookName) {
          const domToggle = document.querySelector(`.world_entry[uid="${CSS.escape(String(entryUid))}"] .killSwitch`);
          if (domToggle) domToggle.classList.toggle('fa-toggle-on', nextEnabled);
        }
        toast('success', `世界书条目「${item.title}」已${nextEnabled ? '开启' : '关闭'}`);
        return true;
      }

      // Fallback via TavernHelper
      const th = window.TavernHelper;
      if (typeof th?.updateWorldbookWith === 'function') {
        await th.updateWorldbookWith(bookName, (entries) => {
          const target = entries.find(e => String(e.uid) === String(entryUid));
          if (target) target.enabled = Boolean(nextEnabled);
          return entries;
        });
        toast('success', `世界书条目「${item.title}」已${nextEnabled ? '开启' : '关闭'}`);
        return true;
      }

      throw new Error('缺少世界书写入接口 (saveWorldInfo)');
    }

    case 'authors_note':
    case 'extension_prompt': {
      const { extKey, position, depth, role, scan } = item.meta;
      const setExt = ctx?.setExtensionPrompt || mods.script?.setExtensionPrompt;
      if (typeof setExt !== 'function') throw new Error('缺少 setExtensionPrompt 接口');

      const muted = runtime.mutedExtensions;
      if (!nextEnabled) {
        muted[extKey] = {
          muted: true,
          originalValue: item.rawContent,
          position,
          depth,
          role,
          scan,
        };
        setExt(extKey, '', position, depth, scan, role);
        runtime.savePluginSettings?.();
        toast('info', `已临时静音注入「${item.title}」（发送前会自动保持静音，直到你重新开启）`);
      } else {
        const saved = muted[extKey];
        const restoreVal = saved?.originalValue ?? item.rawContent ?? '';
        delete muted[extKey];
        setExt(extKey, restoreVal, position, depth, scan, role);
        runtime.savePluginSettings?.();
        toast('success', `已恢复注入「${item.title}」`);
      }
      return true;
    }

    case 'th_script': {
      const th = window.TavernHelper;
      const { scope, scriptId, scriptName } = item.meta;
      const updateTrees = (trees) => trees.map(node => {
        if (node?.type === 'folder') {
          return { ...node, scripts: updateTrees(node.scripts || []) };
        }
        if (node?.type === 'script' && String(node.id) === String(scriptId)) {
          return { ...node, enabled: Boolean(nextEnabled) };
        }
        return node;
      });
      if (typeof th?.updateScriptTreesWith === 'function') {
        await th.updateScriptTreesWith(updateTrees, { type: scope });
      } else if (typeof th?.getScriptTrees === 'function' && typeof th?.replaceScriptTrees === 'function') {
        const trees = th.getScriptTrees({ type: scope });
        await th.replaceScriptTrees(updateTrees(trees), { type: scope });
      } else {
        throw new Error('当前环境缺少酒馆助手脚本更新接口');
      }
      toast('success', `脚本「${scriptName}」已${nextEnabled ? '开启' : '关闭'}`);
      return true;
    }

    case 'chat_message': {
      const { mesId } = item.meta;
      const chat = ctx?.chat;
      if (!Array.isArray(chat) || !chat[mesId]) throw new Error(`未找到 #${mesId} 楼消息`);
      chat[mesId].is_system = !nextEnabled;
      const mesEl = document.querySelector(`.mes[mesid="${mesId}"]`);
      if (mesEl) {
        mesEl.setAttribute('is_system', String(!nextEnabled));
      }
      await ctx?.saveChat?.();
      toast('success', `#${mesId}楼已${nextEnabled ? '恢复参与上下文' : '设为隐藏（不计入上下文）'}`);
      return true;
    }

    default:
      throw new Error('该条目类型不支持直接开关');
  }
}

/**
 * Save edited content for an item directly in place.
 * @param {object} item
 * @param {string} newContent
 * @param {object} runtime
 * @returns {Promise<boolean>}
 */
export async function saveItemContent(item, newContent, runtime) {
  const mods = await loadSTModules();
  const ctx = getSTContext();
  const text = String(newContent ?? '');

  switch (item.subType) {
    case 'preset_prompt': {
      const oaiSettings = mods.openai?.oai_settings || ctx?.chatCompletionSettings;
      const promptManager = mods.openai?.promptManager;
      const target = oaiSettings?.prompts?.find(p => p.identifier === item.meta.identifier);
      if (!target) throw new Error(`未找到预设条目：${item.meta.identifier}`);
      target.content = text;
      try { promptManager?.render?.(); } catch { /* ignore */ }
      try { promptManager?.saveServiceSettings?.(); } catch { /* ignore */ }
      try { (mods.script?.saveSettingsDebounced || ctx?.saveSettingsDebounced)?.(); } catch { /* ignore */ }
      toast('success', `已保存预设条目「${item.title}」`);
      return true;
    }

    case 'worldinfo_entry': {
      const { bookName, entryUid } = item.meta;
      const loadWI = mods.worldInfo?.loadWorldInfo;
      const saveWI = mods.worldInfo?.saveWorldInfo;
      if (typeof loadWI === 'function' && typeof saveWI === 'function') {
        const data = await loadWI(bookName);
        if (!data?.entries) throw new Error(`无法加载世界书：${bookName}`);
        const target = data.entries[entryUid] ?? Object.values(data.entries).find(e => String(e?.uid) === String(entryUid));
        if (!target) throw new Error(`未找到世界书条目 #${entryUid}`);
        target.content = text;
        await saveWI(bookName, data, true);
        toast('success', `已保存世界书条目「${item.title}」`);
        return true;
      }
      const th = window.TavernHelper;
      if (typeof th?.updateWorldbookWith === 'function') {
        await th.updateWorldbookWith(bookName, (entries) => {
          const target = entries.find(e => String(e.uid) === String(entryUid));
          if (target) target.content = text;
          return entries;
        });
        toast('success', `已保存世界书条目「${item.title}」`);
        return true;
      }
      throw new Error('缺少世界书保存接口');
    }

    case 'authors_note':
    case 'extension_prompt': {
      const { extKey, position, depth, role, scan } = item.meta;
      const setExt = ctx?.setExtensionPrompt || mods.script?.setExtensionPrompt;
      if (typeof setExt !== 'function') throw new Error('缺少 setExtensionPrompt 接口');
      if (runtime.mutedExtensions[extKey]) {
        runtime.mutedExtensions[extKey].originalValue = text;
        runtime.savePluginSettings?.();
      } else {
        setExt(extKey, text, position, depth, scan, role);
      }
      if (extKey === '2_floating_prompt') {
        const anBox = document.querySelector('#extension_floating_prompt');
        if (anBox) {
          anBox.value = text;
          anBox.dispatchEvent(new Event('input', { bubbles: true }));
          anBox.dispatchEvent(new Event('change', { bubbles: true }));
        }
      }
      toast('success', `已更新注入内容「${item.title}」`);
      return true;
    }

    case 'character_field': {
      const { domSelector } = item.meta;
      const input = document.querySelector(domSelector);
      if (!input) throw new Error(`未找到原生输入框：${domSelector}`);
      input.value = text;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      // Trigger ST character save button if present
      const saveBtn = document.querySelector('#create_button');
      if (saveBtn && !saveBtn.disabled) {
        saveBtn.click();
      }
      toast('success', `已更新角色字段「${item.title}」`);
      return true;
    }

    case 'persona': {
      const input = document.querySelector('#persona_description');
      if (ctx?.powerUserSettings) {
        ctx.powerUserSettings.persona_description = text;
      }
      if (input) {
        input.value = text;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }
      try { (mods.script?.saveSettingsDebounced || ctx?.saveSettingsDebounced)?.(); } catch { /* ignore */ }
      toast('success', '已保存用户人设描述');
      return true;
    }

    default:
      throw new Error('该条目不支持原地编辑');
  }
}

/**
 * Jump directly to the native SillyTavern UI location for an item and highlight it.
 * @param {object} item
 * @param {Function} closeModal - Callback to close/minimize TokenLens modal before jumping
 */
export async function jumpToNative(item, closeModal) {
  closeModal?.();
  await sleep(80);

  switch (item.subType) {
    case 'preset_prompt': {
      ensureDrawerOpen('#left-nav-panel', '#ai-config-button');
      await sleep(160);
      const id = CSS.escape(String(item.meta.identifier));
      const row = await waitForElement(`.completion_prompt_manager_prompt[data-pm-identifier="${id}"]`, 2000);
      if (row) {
        highlightElement(row);
      } else {
        const list = document.querySelector('#completion_prompt_manager_list');
        if (list) highlightElement(list);
        toast('info', `已打开预设面板，请查找条目：${item.title}`);
      }
      return;
    }

    case 'worldinfo_entry': {
      const { bookName, entryUid } = item.meta;
      ensureDrawerOpen('#WorldInfo', '#WI-button');
      await sleep(180);

      const select = document.querySelector('#world_editor_select');
      if (select && bookName) {
        const option = [...select.options].find(opt => opt.textContent.trim() === bookName);
        if (option && select.value !== option.value) {
          select.value = option.value;
          select.dispatchEvent(new Event('change', { bubbles: true }));
          // Also notify jQuery/Select2 if present
          if (window.$) {
            try { window.$(select).trigger('change'); } catch { /* ignore */ }
          }
          await sleep(320);
        }
      }

      const uidEsc = CSS.escape(String(entryUid));
      const entryEl = await waitForElement(`.world_entry[uid="${uidEsc}"]`, 2600);
      if (entryEl) {
        // Expand entry drawer if collapsed
        const drawerContent = entryEl.querySelector('.inline-drawer-content');
        const toggleBtn = entryEl.querySelector('.inline-drawer-toggle');
        if (drawerContent && getComputedStyle(drawerContent).display === 'none' && toggleBtn) {
          toggleBtn.click();
          await sleep(120);
        }
        highlightElement(entryEl);
      } else {
        toast('info', `已打开世界书「${bookName}」，请翻页或搜索条目 #${entryUid}（${item.title}）`);
      }
      return;
    }

    case 'authors_note': {
      const panel = document.querySelector('#floatingPrompt');
      if (!panel || getComputedStyle(panel).display === 'none') {
        document.querySelector('#option_toggle_AN')?.click();
        await sleep(150);
      }
      const box = document.querySelector('#extension_floating_prompt') || document.querySelector('#floatingPrompt');
      if (box) {
        highlightElement(box);
        box.focus?.();
      }
      return;
    }

    case 'extension_prompt': {
      ensureDrawerOpen('#rm_extensions_block', '#extensions-settings-button');
      await sleep(200);
      const key = String(item.meta.extKey || '');
      let target = null;
      if (key === '1_memory') target = document.querySelector('#summary_container, .memory_contents');
      else if (key.includes('vector')) target = document.querySelector('#vectors_container, .vectors_settings');
      else if (key.startsWith('tavern_helper') || key.startsWith('th_')) target = document.querySelector('#tavern_helper');
      if (target) {
        highlightElement(target);
      } else {
        toast('info', `已打开扩展面板，请查找注入来源：${key}`);
      }
      return;
    }

    case 'th_script':
    case 'dynamic_injection': {
      ensureDrawerOpen('#rm_extensions_block', '#extensions-settings-button');
      await sleep(220);
      const thRoot = document.querySelector('#tavern_helper');
      if (thRoot) {
        // Expand tavern_helper drawer if collapsed
        const thContent = thRoot.querySelector('.inline-drawer-content');
        const thToggle = thRoot.querySelector('.inline-drawer-toggle');
        if (thContent && getComputedStyle(thContent).display === 'none' && thToggle) {
          thToggle.click();
          await sleep(220);
        }
        if (item.meta?.scriptId) {
          const row = await waitForElement(`[data-script-id="${CSS.escape(String(item.meta.scriptId))}"]`, 1800, thRoot);
          if (row) {
            highlightElement(row);
            return;
          }
        }
        highlightElement(thRoot);
      } else {
        toast('info', '已打开扩展面板，请检查酒馆助手或相关注入扩展');
      }
      return;
    }

    case 'character_field': {
      ensureDrawerOpen('#right-nav-panel', '#rm_button_selected_ch');
      await sleep(180);
      const { fieldKey, domSelector } = item.meta;
      if (fieldKey === 'system_prompt' || fieldKey === 'post_history_instructions' || fieldKey === 'personality' || fieldKey === 'scenario' || fieldKey === 'mes_example') {
        // Open Advanced Definitions popup if the field lives inside it and isn't visible
        const el = document.querySelector(domSelector);
        if (!el || getComputedStyle(el).display === 'none' || el.offsetParent === null) {
          document.querySelector('#advanced_div')?.click();
          await sleep(200);
        }
      }
      const target = await waitForElement(domSelector, 1500);
      if (target) {
        highlightElement(target);
        target.focus?.();
      }
      return;
    }

    case 'persona': {
      ensureDrawerOpen('#PersonaManagement', '#persona-management-button');
      await sleep(180);
      const box = await waitForElement('#persona_description', 1500);
      if (box) {
        highlightElement(box);
        box.focus?.();
      }
      return;
    }

    case 'chat_message': {
      const mesEl = document.querySelector(`.mes[mesid="${item.meta.mesId}"]`);
      if (mesEl) {
        highlightElement(mesEl);
      } else {
        toast('warning', `当前聊天视图中未找到 #${item.meta.mesId} 楼（可能被折叠或不在当前页）`);
      }
      return;
    }

    default:
      toast('info', '该条目暂无可跳转的原生界面');
  }
}

/**
 * Create (or re-enable) a global SillyTavern Regex script configured as
 * `promptOnly: true, markdownOnly: false` so the user still sees the content
 * in chat while stripping it before sending to the LLM.
 * @param {{ scriptName: string, findRegex: string }} rule
 */
export async function createPromptOnlyRegex({ scriptName, findRegex }) {
  const ctx = getSTContext();
  const extSettings = ctx?.extensionSettings;
  if (!extSettings) throw new Error('无法读取 SillyTavern extensionSettings');
  if (!Array.isArray(extSettings.regex)) extSettings.regex = [];

  const existing = extSettings.regex.find(
    s => s && (s.findRegex === findRegex || s.scriptName === scriptName),
  );

  if (existing) {
    existing.disabled = false;
    existing.promptOnly = true;
    existing.markdownOnly = false;
    existing.replaceString = '';
    if (!Array.isArray(existing.placement) || !existing.placement.includes(2)) {
      existing.placement = [1, 2];
    }
    toast('success', `已启用并修正现有正则「${existing.scriptName}」（仅影响后端提示词）`);
  } else {
    const id = (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
      ? crypto.randomUUID()
      : `tl-regex-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    extSettings.regex.push({
      id,
      scriptName,
      findRegex,
      replaceString: '',
      trimStrings: [],
      placement: [1, 2], // USER_INPUT (1) & AI_OUTPUT (2)
      disabled: false,
      markdownOnly: false,
      promptOnly: true,
      runOnEdit: true,
      substituteRegex: 0,
      minDepth: null,
      maxDepth: null,
    });
    toast('success', `已创建全局正则「${scriptName}」：前台可见，发给 AI 时自动去除`);
  }

  try {
    const mods = await loadSTModules();
    (mods.script?.saveSettingsDebounced || ctx?.saveSettingsDebounced)?.();
  } catch { /* ignore */ }
  return true;
}
