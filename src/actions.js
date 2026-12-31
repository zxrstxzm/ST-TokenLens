/**
 * ST-TokenLens · Live Mutation & Native Jump Actions
 * Handles real-time ON/OFF toggling, inline content editing & saving,
 * and one-click jumping + highlighting inside SillyTavern's native UI.
 */

import { getSTContext } from './tokenizer.js';
import { loadSTModules, getActivePromptOrder } from './collector.js';
import { sanitizeRegexBodyForST } from './learner.js';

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

async function waitForElement(selector, timeoutMs = 900, root = document) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const el = root.querySelector(selector);
    if (el) return el;
    await sleep(30);
  }
  return null;
}

function scrollScrollableAncestor(el) {
  let parent = el?.parentElement;
  while (parent && parent !== document.body && parent !== document.documentElement) {
    const style = getComputedStyle(parent);
    const canScrollY = (style.overflowY === 'auto' || style.overflowY === 'scroll') && parent.scrollHeight > parent.clientHeight + 8;
    if (canScrollY) {
      const pRect = parent.getBoundingClientRect();
      const eRect = el.getBoundingClientRect();
      if (pRect.height > 40) {
        const targetTop = parent.scrollTop + (eRect.top - pRect.top) - (pRect.height / 2) + (eRect.height / 2);
        parent.scrollTop = Math.max(0, targetTop);
        return;
      }
    }
    parent = parent.parentElement;
  }
}

function expandAncestorDrawers(el) {
  let cur = el?.parentElement;
  while (cur && cur !== document.body) {
    if (cur.classList?.contains('inline-drawer-content') && getComputedStyle(cur).display === 'none') {
      const toggle = cur.closest('.inline-drawer')?.querySelector(':scope > .inline-drawer-header .inline-drawer-toggle, :scope > .inline-drawer-toggle');
      toggle?.click?.();
    }
    cur = cur.parentElement;
  }
}

/**
 * Scroll element into view immediately (and re-center once ST's drawer transition settles)
 * and play a crisp highlight pulse animation.
 */
export function highlightElement(el) {
  if (!el) return;
  expandAncestorDrawers(el);
  scrollScrollableAncestor(el);
  try {
    el.scrollIntoView({ behavior: 'auto', block: 'center' });
  } catch {
    el.scrollIntoView();
  }
  el.classList.remove('tl-jump-highlight');
  // Force reflow to restart animation
  void el.offsetWidth;
  el.classList.add('tl-jump-highlight');
  // Re-center once after ST's drawer slide animation finishes
  setTimeout(() => {
    if (!el.isConnected) return;
    scrollScrollableAncestor(el);
    try { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch { /* ignore */ }
  }, 220);
  setTimeout(() => el.classList.remove('tl-jump-highlight'), 2800);
}

function clickDrawerTrigger(el) {
  if (!el) return false;
  // In SillyTavern, the click handler lives on `.drawer-toggle` or `.drawer-icon`
  // inside wrapper buttons like `#ai-config-button`, `#WI-SP-button`, `#extensions-settings-button`.
  const trigger = el.matches?.('.drawer-toggle, .drawer-icon, button, a')
    ? el
    : (el.querySelector?.('.drawer-icon') || el.querySelector?.('.drawer-toggle') || el);
  trigger.click();
  return true;
}

function ensureDrawerOpen(drawerSelector, buttonSelector) {
  const drawer = document.querySelector(drawerSelector);
  // Prefer the drawer's own sibling `.drawer-toggle` / `.drawer-icon` inside its `.drawer` wrapper
  const siblingTrigger = drawer?.closest?.('.drawer')?.querySelector?.('.drawer-icon, .drawer-toggle');
  const btn = siblingTrigger || (buttonSelector ? document.querySelector(buttonSelector) : null);

  if (!drawer) {
    return btn ? clickDrawerTrigger(btn) : false;
  }
  const icon = drawer.closest?.('.drawer')?.querySelector?.('.drawer-icon');
  const isClosed =
    drawer.classList.contains('closedDrawer') ||
    icon?.classList.contains('closedIcon') ||
    getComputedStyle(drawer).display === 'none' ||
    drawer.offsetHeight < 20;
  if (isClosed && btn) {
    return clickDrawerTrigger(btn);
  }
  return false;
}

async function waitForDrawerReady(drawerSelector, maxMs = 450) {
  const start = Date.now();
  while (Date.now() - start < maxMs) {
    const drawer = document.querySelector(drawerSelector);
    if (
      drawer &&
      !drawer.classList.contains('closedDrawer') &&
      getComputedStyle(drawer).display !== 'none' &&
      drawer.offsetHeight > 40
    ) {
      return drawer;
    }
    await sleep(25);
  }
  return document.querySelector(drawerSelector);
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

  switch (item.subType) {
    case 'preset_prompt': {
      ensureDrawerOpen('#left-nav-panel', '#leftNavDrawerIcon, #ai-config-button');
      await waitForDrawerReady('#left-nav-panel', 450);

      const id = CSS.escape(String(item.meta.identifier));
      let row =
        document.querySelector(`#completion_prompt_manager_list li[data-pm-identifier="${id}"]`) ||
        document.querySelector(`[data-pm-identifier="${id}"]`) ||
        await waitForElement(`[data-pm-identifier="${id}"]`, 600);

      // Fallback: match by exact prompt name inside Prompt Manager list
      if (!row && item.title) {
        const wanted = String(item.title).trim();
        const rows = [...document.querySelectorAll('#completion_prompt_manager_list li')];
        row = rows.find(li => {
          const nameEl = li.querySelector('.prompt-manager-prompt-name, .completion_prompt_manager_prompt_name');
          return (nameEl?.textContent || li.textContent || '').trim() === wanted;
        }) || rows.find(li => (li.textContent || '').includes(wanted));
      }

      if (row) {
        highlightElement(row);
        toast('success', `已定位到预设条目「${item.title}」`);
      } else {
        const list = document.querySelector('#completion_prompt_manager_list');
        if (list) highlightElement(list);
        toast('info', `已打开预设面板，请查找条目：${item.title}`);
      }
      return;
    }

    case 'worldinfo_entry': {
      const { bookName, entryUid } = item.meta;
      ensureDrawerOpen('#WorldInfo', '#WIDrawerIcon, #WI-SP-button, #WI-button');
      await waitForDrawerReady('#WorldInfo', 450);

      const select = document.querySelector('#world_editor_select');
      if (select && bookName) {
        const option = [...select.options].find(opt => opt.textContent.trim() === bookName);
        if (option && select.value !== option.value) {
          select.value = option.value;
          select.dispatchEvent(new Event('change', { bubbles: true }));
          if (window.$) {
            try { window.$(select).trigger('change'); } catch { /* ignore */ }
          }
          await sleep(160);
        }
      }

      const uidEsc = CSS.escape(String(entryUid));
      let entryEl =
        document.querySelector(`.world_entry[uid="${uidEsc}"]`) ||
        await waitForElement(`.world_entry[uid="${uidEsc}"]`, 750);

      // If paginated onto a later page, auto-filter via #world_info_search
      if (!entryEl && item.title) {
        const searchBox = document.querySelector('#world_info_search');
        if (searchBox) {
          searchBox.value = String(item.title).trim();
          searchBox.dispatchEvent(new Event('input', { bubbles: true }));
          entryEl = await waitForElement(`.world_entry[uid="${uidEsc}"]`, 600);
        }
      }

      if (entryEl) {
        const drawerContent = entryEl.querySelector('.inline-drawer-content');
        const toggleBtn = entryEl.querySelector('.inline-drawer-toggle');
        if (drawerContent && getComputedStyle(drawerContent).display === 'none' && toggleBtn) {
          toggleBtn.click();
          await sleep(60);
        }
        highlightElement(entryEl);
        toast('success', `已定位到世界书条目「${item.title}」`);
      } else {
        toast('info', `已打开世界书「${bookName}」，请翻页或搜索条目 #${entryUid}（${item.title}）`);
      }
      return;
    }

    case 'authors_note': {
      const panel = document.querySelector('#floatingPrompt');
      if (!panel || getComputedStyle(panel).display === 'none') {
        document.querySelector('#option_toggle_AN')?.click();
        await sleep(80);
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
      await waitForDrawerReady('#rm_extensions_block', 450);
      const key = String(item.meta.extKey || '');
      const keyLower = key.toLowerCase();
      let target = null;
      if (key === '1_memory') target = document.querySelector('#summary_container, .memory_contents');
      else if (keyLower.includes('vector')) target = document.querySelector('#vectors_container, .vectors_settings');
      else if (keyLower.startsWith('tavern_helper') || keyLower.startsWith('th_')) target = document.querySelector('#tavern_helper');

      // Fuzzy-match third-party extension drawers by key prefix (e.g. liangliang -> 凉凉 / liangliang)
      if (!target) {
        const prefix = keyLower.split(/[_\-:\s]/)[0] || keyLower;
        const aliasMap = {
          liangliang: ['liangliang', '凉凉'],
          pocket: ['pocket', '口袋', '状态栏'],
          st: ['st-'],
          memory: ['memory', '记忆', '总结'],
          summary: ['summary', '总结', '记忆'],
        };
        const tokens = aliasMap[prefix] || [prefix];
        const drawers = [...document.querySelectorAll('#extensions_settings .inline-drawer, #extensions_settings2 .inline-drawer')];
        for (const d of drawers) {
          const hay = `${d.id || ''} ${d.className || ''} ${d.querySelector('.inline-drawer-header')?.textContent || ''}`.toLowerCase();
          if (tokens.some(t => t && t.length >= 2 && hay.includes(t))) {
            target = d;
            break;
          }
        }
      }

      if (target) {
        const content = target.querySelector?.('.inline-drawer-content');
        const toggle = target.querySelector?.('.inline-drawer-toggle');
        if (content && getComputedStyle(content).display === 'none' && toggle) {
          toggle.click();
          await sleep(80);
        }
        highlightElement(target);
      } else {
        const extRoot = document.querySelector('#extensions_settings2, #extensions_settings, #rm_extensions_block');
        if (extRoot) highlightElement(extRoot);
        toast('info', `已打开扩展面板，请查找注入来源：${key}`);
      }
      return;
    }

    case 'th_script':
    case 'dynamic_injection': {
      ensureDrawerOpen('#rm_extensions_block', '#extensions-settings-button');
      await waitForDrawerReady('#rm_extensions_block', 450);

      // Locate 酒馆助手 (JS-Slash-Runner / TavernHelper) drawer by id OR header text
      let thRoot = document.querySelector('#tavern_helper, #js_slash_runner, [id*="tavern_helper"], [id*="slash_runner"]');
      if (!thRoot) {
        const drawers = [...document.querySelectorAll('#extensions_settings .inline-drawer, #extensions_settings2 .inline-drawer, #rm_extensions_block .inline-drawer')];
        thRoot = drawers.find(d => {
          const hdr = d.querySelector('.inline-drawer-header')?.textContent || '';
          return /酒馆助手|tavern\s*helper|js-slash-runner/i.test(hdr);
        }) || null;
      }

      if (thRoot) {
        // Expand 酒馆助手 main drawer if collapsed
        const thContent = thRoot.querySelector(':scope > .inline-drawer-content') || thRoot.querySelector('.inline-drawer-content');
        const thToggle = thRoot.querySelector(':scope > .inline-drawer-header .inline-drawer-toggle, :scope > .inline-drawer-toggle') || thRoot.querySelector('.inline-drawer-toggle');
        if (thContent && getComputedStyle(thContent).display === 'none' && thToggle) {
          thToggle.click();
          await sleep(160);
        }

        // Open "脚本库" sub-drawer/tab if present and collapsed
        const subDrawers = [...thRoot.querySelectorAll('.inline-drawer')];
        const scriptDrawer = subDrawers.find(d => /脚本库|脚本/.test(d.querySelector('.inline-drawer-header')?.textContent || ''));
        if (scriptDrawer) {
          const sc = scriptDrawer.querySelector('.inline-drawer-content');
          const st = scriptDrawer.querySelector('.inline-drawer-toggle');
          if (sc && getComputedStyle(sc).display === 'none' && st) {
            st.click();
            await sleep(140);
          }
        }

        // Switch scope tab if applicable (global -> 全局 / character -> 局部 / preset -> 预设)
        const scope = item.meta?.scope;
        const scopeRe = scope === 'character' ? /局部|角色/ : scope === 'preset' ? /预设/ : scope === 'global' ? /全局/ : null;
        if (scopeRe) {
          const tabBtns = [...thRoot.querySelectorAll('button, [role="tab"], .menu_button')];
          const tab = tabBtns.find(b => {
            const t = (b.textContent || '').trim();
            return t.length <= 12 && scopeRe.test(t) && isNodeVisible(b);
          });
          if (tab) {
            tab.click();
            await sleep(120);
          }
        }

        // 1) Try exact data-script-id match
        if (item.meta?.scriptId) {
          const byId = thRoot.querySelector(`[data-script-id="${CSS.escape(String(item.meta.scriptId))}"]`);
          if (byId) {
            highlightElement(byId);
            toast('success', `已定位到酒馆助手脚本「${item.meta.scriptName || item.title}」`);
            return;
          }
        }

        // 2) Match rendered Vue script row by scriptName text
        const wantedName = String(item.meta?.scriptName || '').trim();
        if (wantedName) {
          const scopeRoot = scriptDrawer || thRoot;
          const candidates = [...scopeRoot.querySelectorAll('li, [class*="script"], [class*="item"], [class*="row"], span, div')];
          let matchedNode = null;
          for (const node of candidates) {
            // Prefer compact leaf/label nodes whose own text matches the script name
            if (node.children.length > 3) continue;
            const txt = (node.textContent || '').trim();
            if (txt === wantedName) {
              matchedNode = node.closest('li, [class*="script"], [class*="item"], [class*="row"]') || node;
              break;
            }
          }
          if (!matchedNode) {
            for (const node of candidates) {
              if (node.children.length > 2) continue;
              const txt = (node.textContent || '').trim();
              if (txt && txt.length <= wantedName.length + 16 && txt.includes(wantedName)) {
                matchedNode = node.closest('li, [class*="script"], [class*="item"], [class*="row"]') || node;
                break;
              }
            }
          }
          if (matchedNode) {
            highlightElement(matchedNode);
            toast('success', `已定位到酒馆助手脚本「${wantedName}」`);
            return;
          }
        }

        highlightElement(scriptDrawer || thRoot);
        toast('info', `已打开「酒馆助手」${wantedName ? `，请在脚本库中查看「${wantedName}」（若在文件夹内请展开对应文件夹）` : ''}`);
      } else {
        toast('info', '已打开扩展面板，请检查酒馆助手或相关注入扩展');
      }
      return;
    }

    case 'character_field': {
      ensureDrawerOpen('#right-nav-panel', '#rightNavDrawerIcon, #rm_button_selected_ch');
      await waitForDrawerReady('#right-nav-panel', 450);
      const { fieldKey, domSelector } = item.meta;
      if (fieldKey === 'system_prompt' || fieldKey === 'post_history_instructions' || fieldKey === 'personality' || fieldKey === 'scenario' || fieldKey === 'mes_example') {
        const el = document.querySelector(domSelector);
        if (!el || getComputedStyle(el).display === 'none' || el.offsetParent === null) {
          document.querySelector('#advanced_div')?.click();
          await sleep(100);
        }
      }
      const target = await waitForElement(domSelector, 700);
      if (target) {
        highlightElement(target);
        target.focus?.();
      }
      return;
    }

    case 'persona': {
      ensureDrawerOpen('#PersonaManagement', '#persona-management-button');
      await waitForDrawerReady('#PersonaManagement', 450);
      const box = await waitForElement('#persona_description', 700);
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

export const MERGED_REGEX_NAME = 'TokenLens-统一屏蔽不发给AI';

/**
 * Convert user input (either a bare tag name like `mise-en-scene` or a
 * `/regex/flags` literal) into a normalized regex body & preview literal.
 * @param {string} rawInput
 * @returns {{ label: string, body: string, findRegex: string } | null}
 */
function isDangerousRegexBody(body) {
  const b = String(body || '').trim();
  if (!b) return true;
  if (/^\^?(\.\*|\.\+|\[\\s\\S\]\*|\[\\s\\S\]\+)\$?$/.test(b)) return true;
  if (/^\||\|$|(?<!\\)\|\|/.test(b)) return true;
  // Test against a sample normal prose string — if it matches the entire prose, reject!
  try {
    const re = new RegExp(b, 'gi');
    const sample = '这是一段普通对话正文内容，没有任何特殊标签。Hello world.';
    const after = sample.replace(re, '').trim();
    if (after.length === 0) return true;
  } catch {
    return true;
  }
  return false;
}

export function normalizeCustomRuleInput(rawInput) {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) return null;

  // Case 1: Full `/pattern/flags` literal
  const lit = trimmed.match(/^\/([\s\S]+)\/([gimsuy]*)$/);
  if (lit) {
    if (isDangerousRegexBody(lit[1])) return null;
    try {
      new RegExp(lit[1], lit[2] || 'gi');
      return {
        label: trimmed.length > 26 ? `${trimmed.slice(0, 24)}…` : trimmed,
        body: lit[1],
        findRegex: `/${lit[1]}/${lit[2].includes('g') ? lit[2] : `${lit[2] || 'i'}g`}`,
      };
    } catch {
      return null;
    }
  }

  // Case 2: Tag syntax `<tag>` or bare tag name `mise-en-scene`
  const bareTag = trimmed.replace(/^<\/?/, '').replace(/\/?>$/, '').trim();
  if (/^[a-zA-Z][a-zA-Z0-9_:-]*$/.test(bareTag)) {
    const escaped = bareTag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const body = `<${escaped}\\b[\\s\\S]*?<\\/${escaped}>`;
    return {
      label: `<${bareTag}> 标签`,
      body,
      findRegex: `/${body}/gi`,
    };
  }

  // Case 3: Raw regex body without slashes
  if (isDangerousRegexBody(trimmed)) return null;
  try {
    new RegExp(trimmed, 'gi');
    return {
      label: trimmed.length > 26 ? `${trimmed.slice(0, 24)}…` : trimmed,
      body: trimmed,
      findRegex: `/${trimmed}/gi`,
    };
  } catch {
    return null;
  }
}

function extractRegexBody(findRegex) {
  const m = String(findRegex || '').match(/^\/([\s\S]+)\/[gimsuy]*$/);
  return m ? m[1] : String(findRegex || '');
}

function getMergedRulesStore() {
  const ctx = getSTContext();
  const extSettings = ctx?.extensionSettings;
  if (!extSettings) return [];
  if (!extSettings.tokenlens) extSettings.tokenlens = { mutedExtensions: {}, scrubbedExtensions: {}, mergedRules: [] };
  if (!Array.isArray(extSettings.tokenlens.mergedRules)) extSettings.tokenlens.mergedRules = [];
  return extSettings.tokenlens.mergedRules;
}

export function getMergedRegexRules() {
  return [...getMergedRulesStore()];
}

async function tryRefreshSTRegexUI(ctx) {
  try {
    const mods = await loadSTModules();
    (mods.script?.saveSettingsDebounced || ctx?.saveSettingsDebounced)?.();
  } catch { /* ignore */ }
  // Notify SillyTavern Regex UI if loaded so the script is immediately visible in the native panel
  try {
    const regexUi = await import('../../../regex/index.js');
    if (typeof regexUi?.renderRegexScripts === 'function') {
      await regexUi.renderRegexScripts();
    }
  } catch { /* ignore if ST version doesn't export renderRegexScripts */ }
}

async function syncMergedRegexToST() {
  const ctx = getSTContext();
  const extSettings = ctx?.extensionSettings;
  if (!extSettings) throw new Error('无法读取 SillyTavern extensionSettings');
  if (!Array.isArray(extSettings.regex)) extSettings.regex = [];

  const rules = getMergedRulesStore();
  // Only blacklist (`exclude`) rules sync into ST's single replace-with-empty regex;
  // whitelist (`include`) rules AND all exclude rules are ALSO enforced via TokenLens's
  // CHAT_COMPLETION_PROMPT_READY double-insurance guard.
  const excludeRules = rules.filter(r => r && r.body && r.mode !== 'include');
  const scriptIdx = extSettings.regex.findIndex(s => s && s.scriptName === MERGED_REGEX_NAME);
  let script = scriptIdx >= 0 ? extSettings.regex[scriptIdx] : null;

  if (!excludeRules.length) {
    // Completely remove from ST global regex list so no zombie script remains
    if (scriptIdx >= 0) {
      extSettings.regex.splice(scriptIdx, 1);
    }
    await tryRefreshSTRegexUI(ctx);
    return { id: '', scriptName: MERGED_REGEX_NAME, count: rules.length };
  }

  const sanitizedBodies = excludeRules.map(r => sanitizeRegexBodyForST(r.body));
  const combinedBody = sanitizedBodies.length === 1
    ? sanitizedBodies[0]
    : `(?:${sanitizedBodies.join('|')})`;
  const findRegex = `/${combinedBody}/gi`;

  if (script) {
    script.findRegex = findRegex;
    script.disabled = false;
    script.promptOnly = true;
    script.markdownOnly = false;
    script.runOnEdit = false;
    script.replaceString = '';
    script.placement = [1, 2];
  } else {
    const id = (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
      ? crypto.randomUUID()
      : `tl-merged-${Date.now()}`;
    script = {
      id,
      scriptName: MERGED_REGEX_NAME,
      findRegex,
      replaceString: '',
      trimStrings: [],
      placement: [1, 2],
      disabled: false,
      markdownOnly: false,
      promptOnly: true,
      runOnEdit: false,
      substituteRegex: 0,
      minDepth: null,
      maxDepth: null,
    };
    extSettings.regex.push(script);
  }

  await tryRefreshSTRegexUI(ctx);
  return { id: String(script.id || ''), scriptName: MERGED_REGEX_NAME, count: rules.length };
}

/**
 * Add (or update) a rule inside the single unified `TokenLens-统一屏蔽不发给AI`
 * prompt-only global regex so we never clutter SillyTavern's regex list.
 */
export async function createPromptOnlyRegex({
  id,
  label,
  scriptName,
  findRegex,
  mode = 'exclude',
  head = '',
  tail = '',
  stripDivider = false,
}) {
  const body = sanitizeRegexBodyForST(extractRegexBody(findRegex));
  const normalizedMode = mode === 'include' ? 'include' : 'exclude';
  if (!body || (normalizedMode === 'exclude' && isDangerousRegexBody(body))) {
    throw new Error('该正则过于宽泛或语法无效（可能误伤正常正文），已拦截创建');
  }
  try {
    new RegExp(body, 'gi');
  } catch {
    throw new Error('正则表达式语法无效，请检查首尾特征');
  }

  const rules = getMergedRulesStore();
  const ruleId = id || `custom-${Date.now()}`;
  const ruleLabel = label || scriptName || '自定义规则';

  const existing = rules.find(r => r.id === ruleId || (r.body === body && (r.mode || 'exclude') === normalizedMode));
  if (existing) {
    existing.label = ruleLabel;
    existing.body = body;
    existing.mode = normalizedMode;
    existing.head = head;
    existing.tail = tail;
    existing.stripDivider = Boolean(stripDivider);
  } else {
    rules.push({
      id: ruleId,
      label: ruleLabel,
      body,
      mode: normalizedMode,
      head,
      tail,
      stripDivider: Boolean(stripDivider),
    });
  }

  const res = await syncMergedRegexToST();
  const modeHint = normalizedMode === 'include'
    ? '仅发匹配块（白名单双保险生效）'
    : `共 ${res.count} 项，已启用原生正则 + 发前双保险`;
  toast('success', `已保存「${ruleLabel}」（${modeHint}）`);
  return { id: res.id, scriptName: res.scriptName, existed: Boolean(existing) };
}

export async function removeMergedRegexRule(ruleId) {
  const rules = getMergedRulesStore();
  const idx = rules.findIndex(r => r.id === ruleId);
  if (idx === -1) return false;
  const removed = rules.splice(idx, 1)[0];
  await syncMergedRegexToST();
  toast('info', `已从统一屏蔽正则中移出「${removed.label}」`);
  return true;
}

/**
 * Emergency one-click reset: completely delete ALL regexes ever created by
 * TokenLens (`TokenLens-统一屏蔽不发给AI` and any legacy `TokenLens-不发送*`)
 * from SillyTavern's `extensionSettings.regex`, clear `mergedRules`, and reload UI.
 */
export async function clearAllTokenLensRegexes() {
  const ctx = getSTContext();
  const extSettings = ctx?.extensionSettings;
  let removedScripts = 0;

  if (extSettings?.tokenlens) {
    extSettings.tokenlens.mergedRules = [];
  }

  if (Array.isArray(extSettings?.regex)) {
    for (let i = extSettings.regex.length - 1; i >= 0; i--) {
      const s = extSettings.regex[i];
      const name = String(s?.scriptName || '');
      if (name === MERGED_REGEX_NAME || name.startsWith('TokenLens-')) {
        extSettings.regex.splice(i, 1);
        removedScripts++;
      }
    }
  }

  await tryRefreshSTRegexUI(ctx);

  // Re-render current chat view if ST exposes reloadCurrentChat so display restores immediately
  try {
    if (typeof ctx?.reloadCurrentChat === 'function') {
      await ctx.reloadCurrentChat();
    }
  } catch { /* ignore */ }

  if (removedScripts > 0) {
    toast('success', `已彻底清除 ${removedScripts} 条 TokenLens 创建的正则并刷新聊天视图`);
  } else {
    toast('info', '已清空 TokenLens 屏蔽规则记录（当前酒馆全局正则中已无本插件正则）');
  }
  return removedScripts;
}

/**
 * Toggle automatic dirty-tag scrubbing for a third-party extension prompt
 * (keeps the extension's real text intact while stripping leaked tags before send).
 */
export async function toggleInjectionScrub(extKey, enabled, runtime) {
  if (!extKey) throw new Error('缺少扩展注入 key');
  const scrubbed = runtime.scrubbedExtensions;
  if (enabled) {
    scrubbed[extKey] = true;
    runtime.savePluginSettings?.();
    await runtime.enforceAll?.();
    toast('success', `已开启「${extKey}」发送前自动清洗残留标签（保留插件正文，仅剥离脏标签）`);
  } else {
    delete scrubbed[extKey];
    runtime.savePluginSettings?.();
    toast('info', `已关闭「${extKey}」自动清洗（下次由原插件刷新恢复）`);
  }
  return true;
}

function isNodeVisible(el) {
  if (!el || !el.isConnected) return false;
  const style = getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
    return false;
  }
  return el.getClientRects().length > 0;
}

function findRegexScriptRow(root, scriptId, scriptName) {
  const scope = root || document;
  if (scriptId) {
    const escId = CSS.escape(String(scriptId));
    const byId = scope.querySelector(
      `.regex-script-label[id="${escId}"], [data-id="${escId}"], [data-regex-id="${escId}"]`,
    );
    if (byId) return byId;
  }
  if (scriptName) {
    const targetName = String(scriptName).trim();
    const nameNodes = scope.querySelectorAll('.regex_script_name, .regex-script-label');
    for (const node of nameNodes) {
      if (node.textContent?.trim().includes(targetName)) {
        return node.closest('.regex-script-label') || node;
      }
    }
  }
  return null;
}

/**
 * Jump to SillyTavern's Regex panel and highlight a specific script if provided.
 * Safely adapts to both native ST layout and UI-reordering plugins
 * (e.g. RedBird-Tools / st-mate) without mutating third-party layout styles.
 * @param {{ scriptId?: string, scriptName?: string }} target
 * @param {Function} closeModal
 */
export async function jumpToRegexPanel(target = {}, closeModal) {
  closeModal?.();

  let regexContainer = document.querySelector('#regex_container, #saved_regex_scripts');
  const alreadyVisible = isNodeVisible(regexContainer);

  if (!alreadyVisible) {
    // Check if regex container lives inside a custom third-party layout (RedBird / st-mate)
    const inRedBird = Boolean(regexContainer?.closest('[id^="rbt_"], [id^="rbt-"], [class*="rbt-"], [id^="redbird-"]'));
    const inStMate = Boolean(regexContainer?.closest('[id^="stm-"], [id^="st-mate"], [class*="stm-"], [data-st-mate]'));

    if (!inRedBird && !inStMate) {
      // Standard SillyTavern extensions drawer
      ensureDrawerOpen('#rm_extensions_block', '#extensions-settings-button');
      await waitForDrawerReady('#rm_extensions_block', 450);
    } else {
      // Try clicking a visible tab/button referencing regex inside the third-party shell
      const navCandidates = [...document.querySelectorAll('button, [role="tab"], .menu_button, .rbt-tab, .stm-tab')];
      const regexTab = navCandidates.find(btn => {
        if (!isNodeVisible(btn)) return false;
        const txt = `${btn.textContent || ''} ${btn.title || ''} ${btn.getAttribute('aria-label') || ''}`;
        return /正则|regex/i.test(txt);
      });
      if (regexTab) {
        regexTab.click();
        await sleep(120);
      } else {
        // Fallback: try native extensions button only if it is visible
        const nativeExtBtn = document.querySelector('#extensions-settings-button');
        if (isNodeVisible(nativeExtBtn)) {
          ensureDrawerOpen('#rm_extensions_block', '#extensions-settings-button');
          await waitForDrawerReady('#rm_extensions_block', 450);
        }
      }
    }
    regexContainer = document.querySelector('#regex_container, #saved_regex_scripts');
  }

  if (!regexContainer || !isNodeVisible(regexContainer)) {
    const label = target.scriptName ? `「${target.scriptName}」` : '后端正则';
    toast('info', `当前正则面板由第三方扩展重排，请手动切到「正则表达式」页查看 ${label}（新创建的规则需刷新正则列表或重开抽屉后显示）`);
    return;
  }

  // Expand the Regex inline-drawer if collapsed
  const drawerRoot = regexContainer.closest('.inline-drawer') || regexContainer;
  const drawerContent = drawerRoot.querySelector('.inline-drawer-content');
  const drawerToggle = drawerRoot.querySelector('.inline-drawer-toggle');
  if (drawerContent && getComputedStyle(drawerContent).display === 'none' && drawerToggle) {
    drawerToggle.click();
    await sleep(200);
  }

  const row = findRegexScriptRow(drawerRoot, target.scriptId, target.scriptName);
  if (row && isNodeVisible(row)) {
    highlightElement(row);
    toast('success', `已定位到正则「${target.scriptName || row.textContent?.trim() || '目标规则'}」`);
  } else {
    highlightElement(drawerRoot);
    if (target.scriptName) {
      toast('info', `已打开正则表达式面板。若刚创建的「${target.scriptName}」暂未出现在列表里，刷新页面即可看到它已持久保存。`);
    } else {
      toast('info', '已打开正则表达式面板');
    }
  }
}
