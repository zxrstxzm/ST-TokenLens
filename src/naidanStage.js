/**
 * ST-TokenLens · Naidan (奶蛋) Companion Stage Integration
 * Seamlessly integrates the 4 Naidan styles (3D Pixel Egg + 3 Animated/Still Plushies)
 * alongside the existing 3D Voxel Cats and HD Acrylic Standee gallery, using
 * `import.meta.url` for SillyTavern-safe asset URLs and IndexedDB for preferences.
 */

import '../preview-assets/naidan/pixel.js';
import '../preview-assets/naidan/beads.js';
import { getPref, setPref } from './storage.js';

const MODE_KEY = 'st-tokenlens.naidan-mode.v1';
const STILL_KEY = 'st-tokenlens.naidan-still.v1';
const ACTIVE_SLOT_KEY = 'st-tokenlens.active-slot.v1';

const POSES = Object.freeze({
  beads: '拼豆',
  pixel: '像素',
  blink: '眨眼',
  laugh: '大笑',
  hug: '抱枕',
});

function getFigurineEngine(key) {
  if (key === 'beads') return globalThis.TokenLensBeadEgg || null;
  if (key === 'pixel') return globalThis.TokenLensPixelEgg || null;
  return null;
}

function plushSrc(key, still) {
  return new URL(`../preview-assets/naidan/${key}${still ? '-still' : ''}.webp`, import.meta.url).href;
}

function getSavedMode() {
  const saved = getPref(MODE_KEY, undefined);
  if (saved === 'none' || saved === null) return null;
  if (saved && POSES[saved]) return saved;
  // First time after upgrade: respect existing user's active standee slot if they already imported one;
  // otherwise default to the new 3D pixel Naidan!
  const hasStandee = Boolean(getPref(ACTIVE_SLOT_KEY, null));
  return hasStandee ? null : 'beads';
}

function getSavedStill() {
  const saved = getPref(STILL_KEY, undefined);
  if (saved === true || saved === 'true') return true;
  if (saved === false || saved === 'false') return false;
  return matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function bindStageWithNaidan(stage, onSelect, bindCatFigurineInteractions, rerenderStage) {
  const entries = Object.entries(POSES);
  const mode = getSavedMode();

  if (!mode) {
    const stop = bindCatFigurineInteractions(stage, onSelect);
    const list = stage.querySelector('.tl-pose-list');
    const chooseBtn = stage.querySelector('[data-pixel="choose"]');
    if (chooseBtn) chooseBtn.title = '切换奶蛋、像素咪或收藏立牌';
    if (list) {
      list.setAttribute('aria-label', '选择奶蛋、像素咪或收藏立牌');
      list.insertAdjacentHTML('afterbegin', `
        <div class="tl-pose-sec-title">奶蛋 <small>拼豆、像素与毛绒</small></div>
        <div class="tl-pose-grid nd-grid">${entries.map(([key, name]) => `
          <button type="button" data-plush="${key}">${getFigurineEngine(key) ? '<canvas aria-hidden="true"></canvas>' : `<img src="${plushSrc(key, true)}" alt="">`}<span>${name}</span></button>`).join('')}
        </div>`);
      list.querySelectorAll('.nd-grid canvas').forEach(canvas => {
        const key = canvas.closest('button')?.dataset?.plush;
        getFigurineEngine(key)?.thumbnail?.(canvas);
      });
      list.querySelectorAll('[data-plush]').forEach(btn => {
        btn.addEventListener('click', () => {
          setPref(MODE_KEY, btn.dataset.plush);
          rerenderStage();
        });
      });
    }
    return stop;
  }

  let activeMode = mode;
  let still = getSavedStill();

  const tools = stage.querySelector('.tl-pixel-tools');
  const field = stage.querySelector('.tl-pixel-field');
  stage.classList.remove('tl-has-image', 'tl-hd-standee');
  stage.querySelector('.tl-pose-list')?.remove();
  stage.querySelectorAll('[data-tl-zone]').forEach(btn => {
    btn.addEventListener('click', () => onSelect(btn.dataset.tlZone));
  });

  tools.classList.add('nd-tools');
  tools.innerHTML = `
    <button type="button" data-nd-library aria-label="像素咪与立牌" title="切回像素咪、图片导入与立牌收藏">
      <svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><path d="M2 10 2 3 7 6Q10 5 13 6L18 3V10C21 20 -1 20 2 10Z"/><path d="M7 10v2m6-2v2"/></svg><span class="nd-library-text">像素咪</span><span class="nd-wide">/ 立牌</span>
    </button>
    <div class="nd-poses" role="group" aria-label="奶蛋动作">${entries.map(([key, name]) => `
      <button type="button" data-plush="${key}">${name}</button>`).join('')}
    </div>
    <button type="button" data-pixel="motion"></button>`;

  const shine = '<svg class="nd-shine" viewBox="0 0 30 36" aria-hidden="true"><path fill="currentColor" d="M11 6Q12 20 22 21Q12 22 11 36Q10 22 0 21Q10 20 11 6M24 0Q24 7 30 8Q24 9 24 16Q23 9 18 8Q23 7 24 0"/></svg>';
  const mood = field.querySelector('canvas')?.dataset?.mood || 'happy';
  field.classList.add('nd-field');
  field.innerHTML = `<button type="button" class="nd-figure">${shine}<span class="nd-art"></span>${shine}</button>`;

  const figure = field.querySelector('.nd-figure');
  const art = figure.querySelector('.nd-art');
  const img = new Image();
  img.alt = '';
  img.draggable = false;

  let pixel = null;
  const motion = tools.querySelector('[data-pixel="motion"]');
  const choices = tools.querySelectorAll('[data-plush]');
  let laughTimer = null;
  let drag = null;
  let moved = false;

  function display(key = activeMode) {
    clearTimeout(laughTimer);
    pixel?.destroy();
    pixel = null;
    const engine = getFigurineEngine(key);
    if (engine?.mount) {
      const canvas = document.createElement('canvas');
      canvas.dataset.kind = key;
      art.replaceChildren(canvas);
      pixel = engine.mount(canvas, mood, still);
      figure.title = `拖动旋转${POSES[key] || ''}奶蛋，轻点逗它笑`;
    } else {
      const imgKey = POSES[key] && !getFigurineEngine(key) ? key : 'blink';
      img.dataset.kind = imgKey;
      img.src = plushSrc(imgKey, still);
      if (!img.isConnected) art.replaceChildren(img);
      figure.title = '轻点奶蛋逗它笑，拖动让它左右摇摆';
    }
    figure.setAttribute('aria-label', `奶蛋 · ${POSES[key] || ''}，轻点逗它笑`);
    choices.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.plush === key)));
    motion.textContent = still ? '播放' : '静止';
    motion.setAttribute('aria-pressed', String(still));
  }

  choices.forEach(b => {
    b.addEventListener('click', () => {
      activeMode = b.dataset.plush;
      setPref(MODE_KEY, activeMode);
      display();
    });
  });

  motion.addEventListener('click', () => {
    still = !still;
    setPref(STILL_KEY, still);
    display();
  });

  tools.querySelector('[data-nd-library]')?.addEventListener('click', () => {
    setPref(MODE_KEY, 'none');
    rerenderStage();
    stage.querySelector('[data-pixel="choose"]')?.click();
  });

  figure.addEventListener('pointerdown', e => {
    if (drag || e.button !== 0) return;
    moved = false;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
    pixel?.start();
    figure.setPointerCapture(e.pointerId);
  });

  figure.addEventListener('pointermove', e => {
    if (drag?.id !== e.pointerId) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (!moved && Math.hypot(dx, dy) < 5) return;
    moved = true;
    if (pixel) return pixel.move(dx, dy);
    const x = Math.tanh(dx / 80);
    const y = Math.tanh(dy / 80);
    img.style.transform = `rotateY(${x * 28}deg) rotateX(${-y * 18}deg) rotate(${x * 10}deg) scaleY(${1 - y * 0.1})`;
  });

  figure.addEventListener('lostpointercapture', () => {
    pixel?.end();
    drag = null;
    img.style.transform = '';
  });

  figure.addEventListener('click', e => {
    if (e.detail && moved) return;
    if (pixel) return pixel.poke();
    if (activeMode !== 'laugh') {
      display('laugh');
      laughTimer = setTimeout(() => display(), still ? 850 : 4000);
    } else if (!still) {
      img.animate(
        [{ transform: 'none' }, { transform: 'scale(1.08,.9)' }, { transform: 'translateY(-6%) scale(.95,1.04)' }, { transform: 'none' }],
        { duration: 400 },
      );
    }
  });

  display();
  return () => {
    clearTimeout(laughTimer);
    pixel?.destroy();
    field.replaceChildren();
  };
}
