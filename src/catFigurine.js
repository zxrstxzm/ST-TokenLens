/** Shared by the file:// preview (classic script) and the extension (side-effect import). */
(() => {
  'use strict';
  const zones = ['', 'preset', 'worldinfo', 'history', 'character', 'injection'];
  const storageKey = 'st-tokenlens.pixel-art.v1';
  const size = 220, center = size / 2;
  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
  const tau = Math.PI * 2;
  const { sin, cos, abs, round } = Math;
  const ink = 0x35283f, cream = 0xfff4da, white = 0xfffcef, shade = 0xebcfbd;
  const peach = 0xffae60, honey = 0xffca7b, ginger = 0xd97541;
  const charcoal = 0x534761, slate = 0x736580, rose = 0xff7691;

  // Each row describes a rounded solid. Keep just the skin, including the
  // exposed rim of the previous / next slice, for cheap all-angle rendering.
  function solid(group, y0, rows, depth, paint, z0 = 0, x0 = 0) {
    const widest = Math.max(...rows);
    const profile = rows.map(w => Array.from({ length: w + 1 }, (_, x) =>
      round(depth * Math.min(1, (w + 1) / (widest + 1) + 0.13) *
        Math.pow(1 - (x / (w + 0.55)) ** 3, 1 / 3))));
    rows.forEach((w, i) => {
      for (let x = -w; x <= w; x++) {
        const u = abs(x), d = profile[i][u];
        const inner = Math.min(d - 1, profile[i][u + 1] ?? -1,
          profile[i - 1]?.[u] ?? -1, profile[i + 1]?.[u] ?? -1);
        for (let z = -d; z <= d; z++) {
          if (abs(z) <= inner) continue;
          const color = paint(x, i, z, d);
          if (color != null) group.push([x + x0, y0 + i, z + z0, color]);
        }
      }
    });
  }

  function makeKitten() {
    const head = [], body = [], ears = [[], []], tail = [], faces = {}, mouths = {};
    solid(head, -13, [5,8,10,11,11,12,12,12,12,12,13,13,13,12,11,9,6,4], 9, (x, i, z) => {
      const side = z < 0 ? -z : 0;
      if (x < [-1,-2,-2,-3,-4,-5,-7,-9,-11,-12][i - side]) {
        return (x === -6 || x === -9) && i < 4 ? ginger : (i < 3 ? honey : peach);
      }
      if (x > [1,2,3,4,5,7,9,11,12][i - side]) return i < 3 ? slate : charcoal;
      if (z < -3 && i < 10) return x < -1 ? peach : charcoal;
      if (i > 14 || (abs(x) >= 11 && i > 10)) return shade;
      return i >= 10 && abs(x) < 6 ? white : cream;
    });
    for (const s of [-1, 1]) {
      const ear = ears[s === -1 ? 0 : 1];
      for (let i = 0; i < 10; i++) {
        const start = [10,9,8,7,6,5,4,4,5,6][i];
        for (let u = start; u <= (i === 0 ? 11 : 12); u++) {
          const d = 1 + Math.floor(i / 3);
          for (let z = -d; z <= d; z++) {
            const pink = z === d && u > start + 1 && u < 12 && i > 1;
            const fur = s < 0 ? (i < 2 ? honey : peach) : (i < 2 ? slate : charcoal);
            ear.push([s * u, i - 19, z + 1, pink ? (u === 11 ? 0xf38284 : 0xffb3ab) : fur]);
          }
        }
      }
      // Cheeks and whiskers sit on the curved sides.
      for (let j = 0; j < 4; j++) {
        head.push([s * (7 + j), 0, j < 2 ? 9 : 8.2, 0xff9b99]);
        head.push([s * (12 + j), -2 - (j > 1 ? 1 : 0), 6, 0x806073]);
        head.push([s * (12 + j), j > 1 ? 1 : 0, 6, 0x806073]);
      }
    }
    // Hand-drawn voxel decals. Rows are kept separate for blinking / changing mood.
    const colors = { k:ink, w:0xffffff, a:0x368d94, b:0x80f3d3, p:rose, r:0xce4059,
      h:0xffc5c4, g:0xffb62d, y:0xffed83, o:0xae5428, c:0x42c8ff, d:0x267daf };
    function stamp(group, x, y, z, rows) {
      rows.forEach((line, i) => [...line].forEach((ch, j) => {
        if (colors[ch]) group.push([x + j, y + i, z, colors[ch]]);
      }));
    }
    for (const mood of ['happy','sweat','dizzy','blink']) {
      const face = faces[mood] = [];
      for (const x of [-8, 4]) {
        const eye = mood === 'blink' ? ['.....','.....','kkkkk'] :
          mood === 'dizzy' ? ['k...k','.k.k.','..k..','.k.k.','k...k'] :
          ['.kkk.','kwwkk','kwwkk','kkkkw','kaaak','.bbb.'];
        stamp(face, x, -6, 9.7, eye);
      }
      // Half-size pixels keep the nose and mouth delicate on the chunky face.
      const lips = mouths[mood] = [];
      stamp(lips, -4, -4, 10, mood === 'dizzy'
        ? ['...ppp...', '....p....', '...kkk...', '..kpppk..', '..kpppk..', '...kkk...']
        : mood === 'sweat'
          ? ['...ppp...', '....p....', '....k....', '.kkk.kkk.', 'k.......k']
          : ['...ppp...', '....p....', '....k....', 'k..k.k..k', '.kk...kk.']);
      for (const point of lips) { point[0] /= 2; point[1] /= 2; }
    }
    stamp(faces.sweat, -11, -10, 8.8, ['.c.','.c.','cwc','ccd','.d.']);
    const bow = [];
    stamp(bow, 5, -13, 8.1, ['rr.....rr','phpr.rrhp','phpphpppp','ppprrrprr','rprr.rrpr','rr.....rr']);
    stamp(bow, 8, -11, 9, ['hgp','gyg','.r.']);
    // Sitting body, small forepaws, hind haunches and a turquoise collar.
    solid(body, 3, [5,7,7,7,7,8,8,8,8,8,8,7,6,5], 6, (x, i, z) => {
      if (i < 3) return i === 1 ? 0x45dec7 : 0x178c92;
      if (z > 1 && abs(x) < 7) return i < 5 ? shade : cream;
      return x < -3 ? charcoal : (i === 6 || i === 8 ? ginger : peach);
    });
    for (const s of [-1,1]) {
      solid(body, 10, [2,3,3,3,3,3,2], 4, (x,i) => i >= 5 ? shade : s < 0 ? slate : honey, -1, s * 7);
      solid(body, 8, [1,2,2,2,2,2,3,3,3,2], 2, (x,i) => {
        if (i === 9 || (i === 8 && abs(x) === 1)) return 0xe0b5a9;
        if (i >= 6) return white;
        return s === -1 && i < 3 ? peach : abs(x) === 2 ? shade : cream;
      }, 5.6, s * 4);
    }
    const bell = [];
    stamp(bell, -2, 5, 8, ['.ooo.','oyygo','owggo','ogggo','.ooo.']);
    stamp(bell, -1, 7, 8.6, ['gog','.o.']);
    // Tail segments pivot progressively, so the base stays attached.
    [[6,14],[9,14],[12,14],[14,13],[16,11],[17,9],[17,7],[16,5],[15,4]].forEach(([x,y],i) => {
      const part = [];
      solid(part, y - 2, [1,2,2,2,1], 2, () => [peach,peach,ginger,peach,honey,ginger,peach,cream,white][i], -4, x);
      tail.push(part);
    });
    return { head, ears, body, tail, faces, mouths, bow, bell };
  }

  // Orthographic software renderer. All cubes on a joint have the same three
  // visible faces, so rasterize that small footprint once into reusable typed
  // arrays (zero per-frame Map/Array GC), then depth-stamp it.
  const MAX_STAMP_RADIUS = 12;
  const STAMP_SPAN = MAX_STAMP_RADIUS * 2 + 1;
  const STAMP_CELLS = STAMP_SPAN * STAMP_SPAN;
  function makeJointSlot() {
    return {
      axes: [[1,0,0],[0,1,0],[0,0,1]],
      offsets: new Int32Array(STAMP_CELLS),
      depths: new Float32Array(STAMP_CELLS),
      lights: new Float32Array(STAMP_CELLS),
      seen: new Uint32Array(STAMP_CELLS),
      pos: new Int32Array(STAMP_CELLS),
      gen: 0,
      count: 0,
      radius: 1,
      scale: 1,
      lift: 0,
      pivot: 0,
    };
  }
  const jointPool = [makeJointSlot(), makeJointSlot(), makeJointSlot()];

  function joint(yaw, pitch, roll, scale, lift = 0, pivot = 0, width = 1, slotIdx = 0) {
    const slot = jointPool[slotIdx];
    const c = cos(yaw), s = sin(yaw), p = cos(pitch), q = sin(pitch), a = cos(roll), b = sin(roll);
    const axes = slot.axes;
    axes[0][0] = a*c;  axes[0][1] = b*p-a*s*q; axes[0][2] = -b*q-a*s*p;
    axes[1][0] = -b*c; axes[1][1] = a*p+b*s*q; axes[1][2] = -a*q+b*s*p;
    axes[2][0] = s;    axes[2][1] = c*q;       axes[2][2] = c*p;

    const gen = ++slot.gen;
    const { offsets, depths, lights, seen, pos } = slot;
    let count = 0;
    const radius = Math.min(MAX_STAMP_RADIUS, Math.ceil(scale));
    const half = width/2 + 0.46 / scale;
    const invScale = 1 / scale;

    for (let i = 0; i < 3; i++) {
      const ax = axes[i], x = ax[0], y = ax[1], z = ax[2];
      if (abs(z) < 0.001) continue;
      const ax1 = axes[(i+1)%3], u = ax1[0], v = ax1[1], w = ax1[2];
      const ax2 = axes[(i+2)%3], l = ax2[0], m = ax2[1], n = ax2[2];
      const det = u*m - l*v;
      if (abs(det) < 1e-6) continue;
      const invDet = 1 / det;
      const sign = z > 0 ? 1 : -1;
      const light = clamp(0.90 + sign * (0.10*z - 0.075*x - 0.19*y), 0.62, 1.08);
      const baseDepth = abs(z) * half;
      const ox = x * sign * half, oy = y * sign * half;

      for (let dy = -radius; dy <= radius; dy++) {
        const py = dy * invScale - oy;
        const rowCell = (dy + MAX_STAMP_RADIUS) * STAMP_SPAN;
        const rowOffset = dy * size;
        for (let dx = -radius; dx <= radius; dx++) {
          const px = dx * invScale - ox;
          const h = (px*m - py*l) * invDet;
          if (abs(h) > half) continue;
          const k = (py*u - px*v) * invDet;
          if (abs(k) > half) continue;
          const cell = rowCell + dx + MAX_STAMP_RADIUS;
          const dist = baseDepth + w*h + n*k;
          if (seen[cell] !== gen) {
            seen[cell] = gen;
            pos[cell] = count;
            offsets[count] = rowOffset + dx;
            depths[count] = dist;
            lights[count] = light;
            count++;
          } else {
            const at = pos[cell];
            depths[at] = dist;
            lights[at] = light;
          }
        }
      }
    }
    slot.count = count;
    slot.radius = radius;
    slot.scale = scale;
    slot.lift = lift;
    slot.pivot = pivot;
    return slot;
  }

  function renderer(canvas) {
    const ctx = canvas.getContext('2d');
    const frame = ctx.createImageData(size, size);
    const depth = new Float32Array(size*size), hit = new Uint8Array(size*size);
    const data = frame.data;
    const data32 = new Uint32Array(data.buffer);
    let minX = 0, maxX = size - 1, minY = 0, maxY = size - 1;
    let dirty = true;

    function clear() {
      if (dirty) {
        const y0 = Math.max(0, minY - 3), y1 = Math.min(size - 1, maxY + 3);
        const x0 = Math.max(0, minX - 3), x1 = Math.min(size - 1, maxX + 3);
        for (let y = y0; y <= y1; y++) {
          const start = y * size + x0, end = y * size + x1 + 1;
          depth.fill(-Infinity, start, end);
          hit.fill(0, start, end);
          data32.fill(0, start, end);
        }
      }
      minX = size; maxX = -1; minY = size; maxY = -1;
      dirty = false;
    }

    function draw(slot, points, zone, bright, dx = 0, dy = 0) {
      const { axes, offsets, depths, lights, count, radius, scale, lift, pivot } = slot;
      const a = axes[0][0], b = axes[0][1], c = axes[0][2];
      const d = axes[1][0], e = axes[1][1], f = axes[1][2];
      const g = axes[2][0], h = axes[2][1], i = axes[2][2];
      const maxCoord = size - scale;
      const brightMul = bright === zone ? 1.065 : 1;

      for (let j = 0; j < points.length; j++) {
        const point = points[j], x = point[0]+dx, y = point[1]+dy-pivot, z = point[2], col = point[3];
        const sx = round(center + (a*x + d*y + g*z)*scale);
        const sy = round(center + (b*x + e*y + h*z + lift + pivot)*scale);
        if (sx < scale || sx >= maxCoord || sy < scale || sy >= maxCoord) continue;
        if (sx - radius < minX) minX = sx - radius;
        if (sx + radius > maxX) maxX = sx + radius;
        if (sy - radius < minY) minY = sy - radius;
        if (sy + radius > maxY) maxY = sy + radius;
        dirty = true;

        const offset = sy*size + sx, sz = c*x + f*y + i*z;
        const light = brightMul * (point.length === 5 ? 1 : clamp(1 - 0.004*(y+4), 0.9, 1.03));
        const r = col>>16, gr = (col>>8) & 255, bl = col & 255;
        const alpha = point.length === 5 ? point[4] : 255;
        for (let t = 0; t < count; t++) {
          const idx = offset + offsets[t];
          const distance = sz + depths[t];
          if (distance < depth[idx]) continue;
          depth[idx] = distance;
          hit[idx] = zone;
          const at = idx << 2, factor = lights[t] * light;
          data[at] = r * factor; data[at+1] = gr * factor; data[at+2] = bl * factor;
          data[at+3] = alpha;
        }
      }
    }

    function finish(isCat, time) {
      if (isCat && dirty) {
        // Scan only the dirty bounding box + 2px rim instead of all 48,400 pixels.
        const y0 = Math.max(2, minY - 2), y1 = Math.min(size - 3, maxY + 2);
        const x0 = Math.max(2, minX - 2), x1 = Math.min(size - 3, maxX + 2);
        const step2 = size * 2;
        for (let y = y0; y <= y1; y++) {
          const row = y * size;
          for (let x = x0; x <= x1; x++) {
            const idx = row + x;
            if (hit[idx]) continue;
            if (hit[idx-2] || hit[idx+2] || hit[idx-step2] || hit[idx+step2]) {
              const at = idx << 2;
              data[at] = 57; data[at+1] = 41; data[at+2] = 69; data[at+3] = 245;
            }
          }
        }
      }
      ctx.putImageData(frame, 0, 0);
      if (!isCat) return;
      for (const [x,y,t,color] of [[17,51,0,'#ffbd50'],[203,50,2,'#ff92b4'],[32,136,4,'#58d9ce'],[158,12,5,'#ffc862']]) {
        const s = 1 + round(1 + sin(time*2.6 + t));
        ctx.fillStyle = color;
        ctx.fillRect(x-s*2,y-1,s*4+2,3); ctx.fillRect(x-1,y-s*2,3,s*4+2);
        ctx.fillStyle = '#fffadd'; ctx.fillRect(x-1,y-1,3,3);
      }
    }
    return { clear, draw, finish, hit };
  }

  let kitten;
  function paintKitten(render, mood, time, yaw, pitch, look, bright) {
    kitten ??= makeKitten();
    const breath = sin(time * 2.5), sway = sin(time * 1.35);
    const scale = 4.76;
    const base = joint(yaw, pitch, 0, scale, 0, 0, 1, 0);
    const headPose = [yaw + look + sway * 0.09, pitch + 0.026 * breath,
      0.055 * sin(time * 1.8) + look * 0.23, scale, 0.32 * breath, -5];
    const top = joint(...headPose, 1, 1);
    const { draw } = render;
    kitten.tail.forEach((part, i) => {
      const tip = i * i / 64;
      draw(base, part, 3, bright, tip * 2.7 * sin(time*2.3), tip * 1.5 * cos(time*2.3));
    });
    draw(base, kitten.body, 3, bright);
    draw(base, kitten.bell, 5, bright, sway * 0.35, breath * 0.12);
    draw(top, kitten.head, 3, bright);
    kitten.ears.forEach((ear, i) => {
      const flick = Math.max(0, sin(time * 1.62 + i * 0.7)) ** 70;
      draw(top, ear, i+1, bright, (i ? 1 : -1)*flick*0.6, flick*1.2);
    });
    const blink = time % 4.9;
    const closed = blink > 3.3 && blink < 3.46 || blink > 3.66 && blink < 3.76;
    draw(top, kitten.faces[closed && mood !== 'dizzy' ? 'blink' : mood], 3, bright);
    const fine = joint(...headPose, 0.49, 2);
    draw(fine, kitten.mouths[closed ? 'blink' : mood], 3, bright);
    draw(top, kitten.bow, 4, bright);
  }


  // Four sculpted companions. Shapes are built from cross-sections, not images.
  const poses = [
    { name:'三花铃铛' },
    { name:'橘胖揣手', coat:0xffad55, shadow:0xd26b38, iris:0x7f9138, glint:0xdcff82, tilt:0.04, side:1 },
    { name:'暹罗立坐', coat:0xf7dfba, shadow:0x59404b, iris:0x287bc6, glint:0x82eaff, tilt:-0.10, side:-1 },
    { name:'奶牛招财', coat:0x3a374a, shadow:0x282539, iris:0xdb8333, glint:0xffda68, tilt:0.11, side:1 },
    { name:'布偶团子', coat:0xfff8ef, shadow:0x978b9a, iris:0x5865c1, glint:0x8edfff, tilt:-0.05, side:-1 },
  ];

  function readPref(key, fallback = null) {
    try {
      const store = globalThis.STTokenLensStorage;
      if (store?.getPref) return store.getPref(key, fallback);
    } catch { /* ignore */ }
    return fallback;
  }
  function writePref(key, value) {
    try {
      const store = globalThis.STTokenLensStorage;
      if (store?.setPref) store.setPref(key, value);
    } catch { /* ignore */ }
  }
  function deletePref(key) {
    try {
      const store = globalThis.STTokenLensStorage;
      if (store?.removePref) store.removePref(key);
    } catch { /* ignore */ }
  }

  const poseKey = 'st-tokenlens.cat-pose.v1';
  const mobile = matchMedia('(pointer: coarse), (max-width: 640px)');
  // Use the loaf as the first mobile companion.
  let pose = mobile.matches ? 1 : 0;
  function hydrateCatPrefs() {
    const storedPose = Number(readPref(poseKey, pose));
    if (Number.isInteger(storedPose) && poses[storedPose]) pose = storedPose;
    const savedStyle = readPref(imgStyleKey, null);
    if (savedStyle === 'voxel' || savedStyle === 'standee') imgStyle = savedStyle;
    const savedSlot = readPref(activeSlotKey, null);
    if (savedSlot) activeSlotId = String(savedSlot);
  }

  // Breadth-first distance to transparent space. Neighbours differ by at most
  // one voxel, so only the two faces and the outside edge need to be stored.
  function thickness(mask, w, h) {
    const depth = new Uint16Array(w*h), queue = [];
    for (let i = 0; i < mask.length; i++) {
      if (mask[i] && neighbours(i,w,h).some(n => !mask[n])) {
        depth[i] = 1;
        queue.push(i);
      }
    }
    for (let k = 0; k < queue.length; k++) {
      const i = queue[k];
      for (const n of neighbours(i,w,h)) {
        if (mask[n] && !depth[n]) {
          depth[n] = depth[i]+1;
          queue.push(n);
        }
      }
    }
    return depth;
  }

  function buildPose(id) {
    const { coat, shadow, iris, glint, side } = poses[id];
    const tabby = id===1, siam = id===2, tux = id===3, fluff = id===4;
    const head = [], body = [], ear = [[],[]], tail = [], paw = [], charm = [];
    const eyes = { open:[], blink:[], dizzy:[] }, mouth = {}, sweat = [];
    const milk = 0xfffaf0, bib = 0xfff2de, pawShade = 0xe4c8bc, line = 0x302435;
    const nose = siam ? 0xffad9f : 0xd86c79, whisker = siam || tux ? 0xe1c4bb : 0xac796b;
    const crown = tabby || fluff ? -10 : -13;
    const widths = siam ? [4,7,9,10,11,11,11,11,11,11,11,11,10,9,8,6,4,2] :
      fluff ? [5,8,10,11,12,12,13,13,13,14,13,14,15,13,12,10,7,4] :
      [5,8,10,11,11,12,12,12,12,12,13,13,13,12,11,10,8,5];
    const palette = { k:0x211d30, u:iris, i:glint, w:0xffffff, n:nose, m:line,
      b:0x53c7fe, l:0xa5f2ff, g:0xffb331, y:0xffee8c, d:0xb86936, f:0x259667,
      a:0x77d66d, v:0x9167da, p:0xff92a5, h:0xffd3dd, t:0x664590, r:0xbd4960 };
    function stamp(group, x, y, z, rows, step=1) {
      rows.forEach((row,j) => [...row].forEach((key,i) => {
        if (palette[key]) group.push([x+i*step, y+j*step, z, palette[key]]);
      }));
    }
    // Fur continues around the skull; a Siamese mask and a tuxedo blaze
    // taper in opposite directions. The tabby has an M and cheek bars.
    solid(head, crown, widths, 9, (x,y,z) => {
      const u = abs(x);
      if (tabby) {
        if (z>1 && y>=11 && u<=(y===11?4:y===12?7:10)) return milk;
        if (y<6 && (u<=1 && y<4 || abs(u-5+Math.floor(y/2))<=1)) return shadow;
        if (u>=10 && (y===8 || y===11)) return shadow;
        return y<2 || y>13 ? 0xffc875 : coat;
      }
      if (siam) {
        if (z<1) return y>14 ? 0xd9b89e : coat;
        const edge = [0,0,0,0,1,5,8,9,10,10,10,10,9,8,7,5,3,0][y];
        if (u<edge) return y<7 || u>=edge-2 ? 0x896056 : shadow;
        return u<edge+2 && edge>0 ? 0xcf9e7f : coat;
      }
      if (tux) {
        if (z>1 && (y>=13 || y>=6 && u<=Math.floor((y-6)*0.7))) return milk;
        if (z<0 && y>14) return bib;
        return y<3 ? 0x554e65 : coat;
      }
      if (z<0) return y<6 ? 0xb3a6af : coat;
      const blaze = [0,0,0,0,1,1,2,2,3,3,4,5,7,10,16,16,16,16][y];
      if (u<blaze) return milk;
      if (u>10 || y>11) return 0xd8c9c5;
      return y<3 ? 0xb4a2a5 : shadow;
    });
    for (const s of [-1,1]) {
      const group = ear[s<0?0:1];
      const height = siam ? 11 : 10;
      for (let j=0; j<height; j++) {
        const outer = (siam ? 13 : 12) - (j===0 ? 1 : 0) - (fluff ? 1 : 0);
        const inner = Math.max(3, outer-1-j);
        const d = 1+Math.floor(j/3);
        for (let u=inner; u<=outer; u++) for (let z=-d; z<=d; z++) {
          if (abs(z)<d && u!==inner && u!==outer && j%3 && j<height-1) continue;
          const pink = z===d && u>inner && u<outer && j>1;
          const color = pink ? (u===outer-1 ? 0xe58b93 : 0xffb4ad) : tabby ? (j<2 ? shadow : coat) : shadow;
          group.push([s*u,crown+j-height+4,z+1,color]);
        }
      }
      if (fluff) for (let i=0; i<4; i++) {
        head.push([s*(12+i),crown+11+Math.floor(i/2),4,0xffeddd]);
        head.push([s*(11+i),crown+13+Math.floor(i/2),4,milk]);
      }
      const eyeX = s*6-2, eyeY = crown+7;
      stamp(eyes.open,eyeX,eyeY,9.65,['.kkk.','kwwkk','kwkku','ukkkw','uuuiu','.iii.']);
      stamp(eyes.blink,eyeX,eyeY+2,9.65,['.kkk.','k...k']);
      stamp(eyes.dizzy,eyeX,eyeY,9.65,['k...k','.k.k.','..k..','.k.k.','k...k']);
      for (let j=0; j<4; j++) {
        head.push([s*(7+j), crown+13, j<2 ? 9.2 : 8.5,siam ? 0xd9807f : 0xff9fa4]);
        head.push([s*(11+j),crown+12-(j>1 ? 1:0),7,whisker]);
        head.push([s*(11+j),crown+14+(j>1 ? 1:0),6,whisker]);
      }
      if (siam || tux) {
        for (let j=0; j<3; j++) head.push([s*(5+j), crown+5, 9.2,siam ? 0xd5a188 : 0xe0d4d2]);
      }
      solid(head,crown+11,[1,2,2,2,1],1,() => siam ? 0xa37464 : milk,9,s*2);
    }
    stamp(sweat,-11,crown+4,8.7,['.b.','.b.','bwb','blb','.b.']);
    for (const mood of ['happy','sweat','dizzy']) {
      const lips = mouth[mood] = [];
      stamp(lips,-2,crown+11.7,10.8,mood==='dizzy' ? ['...nnn...','....n....','...mmm...','..mpppm..','...mmm...'] :
        mood==='sweat' ? ['...nnn...','....n....','....m....','.mmm.mmm.','m.......m'] :
        ['...nnn...','....n....','....m....','m..m.m..m','.mm...mm.'],0.5);
    }
    // A loaf, a tall point cat, a waving kitten and a reclining longhair.
    const trunk = tabby ? [8,10,12,13,13,13,13,13,12,10,7] : fluff ? [7,10,12,13,13,12,11,10,9,6,4] :
      siam ? [5,6,6,6,6,6,7,7,7,8,8,8,8,7,6,4] : [6,7,7,8,8,8,8,9,9,9,9,9,9,8,7,5];
    const bottom = 16, y0 = bottom-trunk.length+1;
    solid(body,y0,trunk,8,(x,y,z) => {
      if (tabby && abs(x)>9 && (y===3 || y===6)) return shadow;
      if (z>0 && abs(x)<(fluff ? 9 : tux ? 5 : 7)) return y<3 ? pawShade : milk;
      if (siam && y>11) return 0xc09070;
      return fluff && abs(x)>9 ? 0xdccdc9 : coat;
    },-2);
    for (const s of [-1,1]) {
      if (siam || tux) solid(body,10,[1,2,3,3,3,3,2],4,(_,j) => j>4 ? shadow : coat,-2,s*8);
      if (tux && s===-1) continue;
      const leg = tabby ? [1,2,3,3,3,2] : fluff ? [2,3,3,4,4,3,2] : [1,2,2,2,2,2,2,3,3,3,2];
      solid(body,18-leg.length,leg,3,(x,j) => {
        const fromToe = leg.length-1-j;
        if (siam) return fromToe<5 ? shadow : coat;
        if (fromToe===0 || fromToe===1 && abs(x)===1) return pawShade;
        if (fromToe<4) return milk;
        return fluff ? 0xe9dcd6 : coat;
      },fluff?8:6,s*(tabby?3.5:fluff?6:4));
    }
    if (tabby) {
      // Little sprout pinned between the ears; two tucked paws.
      stamp(charm,-5,-16,4,['fff.....ff','faaa..faaf','.faaa.faaf','..fffafff.','.....f....','.....f....']);
      stamp(charm,-1,-11,6,['.g.','gyg','.g.']);
    } else if (siam) {
      solid(body,4,[7,7,7],7,(_,i) => i===1 ? 0x4de7cb : 0x137c80);
      stamp(charm,-2,6,8,['.gyy.','gy...','gy..y','gyygg','.ggg.']);
    } else if (tux) {
      solid(paw,3,[1,3,4,4,4,4,4,3,3,3,2],3,(_,i) => i>7 ? coat : i===7 ? pawShade : milk,8,-10);
      stamp(paw,-13,4,11.1,['..p.p..','p.p.p.p','p.....p','..ppp..','.pphpp.','.ppppp.']);
      stamp(charm,-4,5,8,['tt.....tt','vvt...tvv','vvvhhpvvv','tvvpppvvt','tt.....tt']);
    } else {
      stamp(charm,5,-11,8,['..ww..','..wh..','wwyyww','whygwh','..wh..','..ww..']);
      for (const s of [-1,1]) for (let j=0;j<3;j++) {
        body.push([s*(4-j),8+j,9,0xd7c6c7]);
        body.push([s*(8-j),8+j,8,0xe1d3d4]);
      }
    }
    const curve = tabby ? [[9,11],[12,10],[15,9],[16,7],[17,5],[16,3],[15,2]] :
      fluff ? [[8,11],[12,11],[15,9],[16,7],[17,4],[17,1],[16,-1]] :
      [[6,14],[10,14],[13,13],[15,11],[16,8],[16,5],[15,3],[14,2]];
    curve.forEach(([x,y],i) => {
      const part = [], thick = fluff && i>1 && i<6;
      const color = tabby ? (i%2 ? shadow : i===6 ? milk : coat) : fluff ? (i>=5 ? milk : shadow) :
        tux && i>=6 ? milk : shadow;
      solid(part,y-(thick?3:2),thick ? [2,3,3,3,3,3,2] : [1,2,2,2,1],thick?3:2,()=>color,-5,x*side);
      tail.push(part);
    });
    return { head,body,ear,tail,paw,charm,eyes,mouth,sweat,crown };
  }

  function paintPose(render,id,mood,time,yaw,pitch,look,bright) {
    const spec = poses[id];
    const cat = spec.model ??= buildPose(id);
    const scale = id===4 ? 4.55 : 4.86;
    const pulse = sin(time*2.5), wag = sin(time*2.1), sway = sin(time*1.4);
    const base = joint(yaw,pitch,0,scale);
    const turn = yaw+look*0.86+sway*0.12, nod = pitch+0.038*pulse;
    const tilt = spec.tilt+sway*0.048+look*0.23, lift = 0.36*pulse, pivot = cat.crown+9;
    const top = joint(turn,nod,tilt,scale,lift,pivot,1,1);
    const fine = joint(turn,nod,tilt,scale,lift,pivot,0.49,2);
    const { draw } = render;
    for (let i=0; i<cat.tail.length; i++) {
      const t = i/(cat.tail.length-1);
      draw(base,cat.tail[i],5,bright,1.55*wag*t*t,1.2*cos(time*2.1)*t*t);
    }
    draw(base,cat.body,5,bright);
    draw(top,cat.head,3,bright);
    for (let i=0;i<2;i++) {
      const flick = Math.max(0,sin(time*1.8+i*0.74))**52;
      draw(top,cat.ear[i],i+1,bright,(i?1:-1)*flick*0.65,flick);
    }
    const blink = time%4.4 > 4.22 || id===1 && time%6.2>5.65;
    const eye = mood==='dizzy' ? cat.eyes.dizzy : blink ? cat.eyes.blink : cat.eyes.open;
    draw(top,eye,3,bright,look*0.8);
    draw(fine,cat.mouth[mood],3,bright);
    if (mood==='sweat') draw(top,cat.sweat,3,bright,0,0.22*wag);
    draw(id===1 || id===4 ? top : base,cat.charm,4,bright,0,id===2 ? 0.32*pulse : 0);
    if (id===3) draw(base,cat.paw,5,bright,0.9*wag,0.95*sin(time*3.1));
  }


  // Retain only a resampled bitmap, never a file path or original image.
  let picture = null;
  let activeSlotId = null;
  let galleryCache = []; // [{ id, name, dataUrl, keep, style, createdAt }]
  const MAX_SLOTS = 16;
  const hdSize = 440;
  let imgStyle = 'standee'; // 'standee' (HD 3D acrylic) | 'voxel' (pixel particles)
  const imgStyleKey = 'st-tokenlens.img-style.v1';
  const activeSlotKey = 'st-tokenlens.active-slot.v1';
  hydrateCatPrefs();

  // Lightweight IndexedDB store for multi-slot standee/image collection
  const IDB_NAME = 'STTokenLensGalleryDB';
  const IDB_STORE = 'standees';
  let idbPromise = null;

  function openGalleryDB() {
    if (idbPromise) return idbPromise;
    idbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') return reject(new Error('no-idb'));
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('idb-open-failed'));
    });
    return idbPromise;
  }

  async function idbGetAllSlots() {
    try {
      const db = await openGalleryDB();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).getAll();
        req.onsuccess = () => {
          const rows = Array.isArray(req.result) ? req.result : [];
          rows.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
          resolve(rows);
        };
        req.onerror = () => reject(req.error);
      });
    } catch {
      return galleryCache;
    }
  }

  async function idbPutSlot(slot) {
    const idx = galleryCache.findIndex(s => s.id === slot.id);
    if (idx >= 0) galleryCache[idx] = slot;
    else galleryCache.unshift(slot);
    try {
      const db = await openGalleryDB();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(slot);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      return true;
    } catch {
      return false;
    }
  }

  async function idbDeleteSlot(id) {
    galleryCache = galleryCache.filter(s => s.id !== id);
    try {
      const db = await openGalleryDB();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch { /* ignore */ }
  }

  function persistActiveSlotId(id) {
    activeSlotId = id || null;
    if (activeSlotId) writePref(activeSlotKey, activeSlotId);
    else deletePref(activeSlotKey);
  }

  function buildStandeeCutout(hdCanvasRaw, hdBg, keep) {
    const w = hdCanvasRaw.width, h = hdCanvasRaw.height;
    const rawCtx = hdCanvasRaw.getContext('2d');
    const src = rawCtx.getImageData(0, 0, w, h);
    const data = new Uint8ClampedArray(src.data);
    const trim = hdBg && !keep;

    let left = w, right = 0, top = h, bottom = 0;
    for (let i = 0; i < w * h; i++) {
      if (trim && hdBg[i]) {
        data[i * 4 + 3] = 0;
        continue;
      }
      if (data[i * 4 + 3] >= 16) {
        const x = i % w, y = Math.floor(i / w);
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        if (y > bottom) bottom = y;
      }
    }
    if (right < left || bottom < top) { left = 0; right = w - 1; top = 0; bottom = h - 1; }

    const cw = right - left + 1, ch = bottom - top + 1;
    const pad = 10;
    const cut = document.createElement('canvas');
    cut.width = cw + pad * 2;
    cut.height = ch + pad * 2;
    const cctx = cut.getContext('2d');
    const tmp = document.createElement('canvas');
    tmp.width = w; tmp.height = h;
    tmp.getContext('2d').putImageData(new ImageData(data, w, h), 0, 0);
    cctx.drawImage(tmp, left, top, cw, ch, pad, pad, cw, ch);

    // Pre-bake a soft translucent acrylic silhouette rim for 3D side thickness.
    const rim = document.createElement('canvas');
    rim.width = cut.width;
    rim.height = cut.height;
    const rctx = rim.getContext('2d');
    const offsets = [[-3,0],[3,0],[0,-3],[0,3],[-2,-2],[2,-2],[-2,2],[2,2]];
    for (const [ox, oy] of offsets) rctx.drawImage(cut, ox, oy);
    rctx.globalCompositeOperation = 'source-in';
    rctx.fillStyle = 'rgba(232, 242, 255, 0.92)';
    rctx.fillRect(0, 0, rim.width, rim.height);
    rctx.globalCompositeOperation = 'source-over';

    return { cut, rim };
  }

  async function sample(source) {
    const img = new Image();
    img.src = source;
    await img.decode();

    // 1. Voxel 56px sample (for pixel particle mode)
    const surface = document.createElement('canvas');
    const ratio = 56 / Math.max(img.naturalWidth, img.naturalHeight);
    const w = surface.width = Math.max(1, round(img.naturalWidth*ratio));
    const h = surface.height = Math.max(1, round(img.naturalHeight*ratio));
    const ctx = surface.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, w, h);
    const rgba = ctx.getImageData(0,0,w,h).data;
    let alpha = false, visible = false;
    for (let i = 3; i < rgba.length; i+=4) {
      if (rgba[i] < 248) alpha = true;
      if (rgba[i] >= 16) visible = true;
    }
    if (!visible) throw Error('empty');
    const background = alpha ? null : findBackground(rgba, w, h);

    // 2. High-res 320px sample (for HD 3D acrylic standee mode)
    const hdSurface = document.createElement('canvas');
    const hdMax = 320;
    const hdRatio = Math.min(1, hdMax / Math.max(img.naturalWidth, img.naturalHeight));
    const hw = hdSurface.width = Math.max(1, round(img.naturalWidth * hdRatio));
    const hh = hdSurface.height = Math.max(1, round(img.naturalHeight * hdRatio));
    const hdCtx = hdSurface.getContext('2d');
    hdCtx.imageSmoothingQuality = 'high';
    hdCtx.drawImage(img, 0, 0, hw, hh);
    const hdRgba = hdCtx.getImageData(0, 0, hw, hh).data;
    const hdBackground = alpha ? null : findBackground(hdRgba, hw, hh);

    // Save compact high-res thumbnail (WebP if supported, fallback PNG)
    let hdPng = '';
    try { hdPng = hdSurface.toDataURL('image/webp', 0.86); } catch { /* ignore */ }
    if (!hdPng || !hdPng.startsWith('data:image/')) hdPng = hdSurface.toDataURL('image/png');

    return {
      rgba, w, h, alpha, background,
      png: surface.toDataURL(),
      hdSurface, hdBackground, hdPng,
    };
  }

  function neighbours(i, w, h) {
    return [i%w ? i-1 : -1, (i+1)%w ? i+1 : -1, i>=w ? i-w : -1, i+w<w*h ? i+w : -1];
  }

  // Only remove edge-connected pixels of a consistent border color. In
  // particular, a white eye highlight inside an opaque outline is preserved.
  function findBackground(rgba, w, h) {
    if (Math.min(w,h) < 5) return null;
    const border = [];
    for (let i = 0; i < w*h; i++) {
      if (i<w || i>=w*(h-1) || !(i%w) || !((i+1)%w)) border.push(i);
    }
    const rgb = [0,1,2].map(channel => {
      const samples = border.map(i => rgba[i*4+channel]).sort((a,b) => a-b);
      return samples[Math.floor(samples.length/2)];
    });
    const diff = i => Math.max(...rgb.map((c,j) => abs(rgba[i*4+j]-c)));
    const queue = border.filter(i => diff(i) <= 18);
    if (queue.length < border.length*0.78) return null;
    const mask = new Uint8Array(w*h);
    for (const i of queue) mask[i] = 1;
    for (let n = 0; n < queue.length; n++) {
      for (const i of neighbours(queue[n],w,h)) {
        if (i < 0 || mask[i] || diff(i) > 36) continue;
        mask[i] = 1;
        queue.push(i);
      }
    }
    return queue.length > w*h*0.97 ? null : mask;
  }

  // Distance from the silhouette determines local thickness. Mirror the
  // visible texture on the back and fill the side walls between depth steps.
  function sculpt(image, keep = false) {
    const { rgba, w, h, alpha, background } = image;
    const trim = background && !keep;
    const relief = alpha || trim;
    const mask = new Uint8Array(w*h);
    let left = w, right = 0, top = h, bottom = 0;

    for (let i = 0; i < w*h; i++) {
      if (rgba[4*i+3] < 16 || (trim && background[i])) continue;
      const x = i%w, y = Math.floor(i/w);
      left = Math.min(left,x); right = Math.max(right,x);
      top = Math.min(top,y); bottom = Math.max(bottom,y);
      mask[i] = 1;
    }
    const depth = thickness(mask,w,h);
    const span = Math.max(right-left+1, bottom-top+1);
    const points = [], shell = [], seeds = [];
    for (let i = 0; i < w*h; i++) {
      if (!depth[i]) continue;
      const [r,g,b,a] = rgba.subarray(4*i, 4*i+4);
      const x = i%w - (left+right)/2, y = Math.floor(i/w) - (top+bottom)/2;
      const z = relief ? Math.min(round(span*0.16), depth[i]) : ((r+2*g+b)/1020 - 0.5)*2;
      const col = (r<<16)|(g<<8)|b;
      points.push([x,y,z,col,a]);
      seeds.push([Math.random()*tau, 12+Math.random()*32, Math.random()*26-13, Math.random()*0.36]);
      if (relief && z) {
        shell.push([x,y,-z,col,a]);
        if (depth[i] === 1) shell.push([x,y,0,col,a]);
      }
    }
    const standee = image.hdSurface ? buildStandeeCutout(image.hdSurface, image.hdBackground, keep) : null;
    return { ...image, keep, standee, points, shell, seeds, moving:points.map(p => p.slice()), scale: Math.min(9, 194/span) };
  }

  // HD 3D Acrylic Standee renderer: segmented breathing, head sway, 3D acrylic
  // side thickness, specular glass sheen, poke squash-and-stretch, and comic mood stickers.
  function paintStandee(canvas, mood, time, yaw, pitch, look, pokeElapsed) {
    const ctx = canvas.getContext('2d');
    const S = canvas.width;
    ctx.clearRect(0, 0, S, S);
    const st = picture?.standee;
    if (!st) return;

    const { cut, rim } = st;
    const padRatio = 0.78;
    const fit = Math.min((S * padRatio) / cut.width, (S * padRatio) / cut.height);
    const drawW = cut.width * fit;
    const drawH = cut.height * fit;

    const idleYaw = sin(time * 1.35) * 0.14;
    const effYaw = yaw + idleYaw + look * 0.18;
    const cosY = cos(effYaw);
    const sinY = sin(effYaw);
    const flipSign = cosY >= 0 ? 1 : -1;
    const horizScale = Math.max(0.08, abs(cosY));

    // Squash & stretch elastic bounce on tap/poke
    let bounceX = 1, bounceY = 1;
    if (pokeElapsed >= 0 && pokeElapsed < 0.75) {
      const spring = Math.exp(-pokeElapsed * 5.8) * sin(pokeElapsed * 21);
      bounceY = 1 - spring * 0.13;
      bounceX = 1 + spring * 0.11;
    }

    const breath = sin(time * 2.4);
    const sway = sin(time * 1.45);
    const shakeX = mood === 'dizzy' ? sin(time * 34) * 2.4 : 0;
    const baseCenterX = S * 0.5 + shakeX;
    const baseBottomY = S * 0.89 + sin(time * 2.4 - 0.5) * 3.5;

    // Soft acrylic pedestal shadow
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(baseCenterX, S * 0.91, drawW * 0.36 * Math.max(0.45, horizScale), S * 0.032, 0, 0, tau);
    const shGrad = ctx.createRadialGradient(baseCenterX, S * 0.91, 2, baseCenterX, S * 0.91, drawW * 0.38);
    shGrad.addColorStop(0, 'rgba(30, 22, 54, 0.36)');
    shGrad.addColorStop(1, 'rgba(30, 22, 54, 0)');
    ctx.fillStyle = shGrad;
    ctx.fill();
    ctx.restore();

    const slices = 22;
    const sliceSrcH = cut.height / slices;
    const sliceDstH = (drawH / slices) * bounceY;
    const thicknessPx = sinY * 11;

    // Helper to draw segmented elastic-deformed image (pseudo-Live2D breathing & head sway)
    const drawDeformed = (imgSource, offsetX, offsetY, alphaMul = 1) => {
      ctx.save();
      ctx.globalAlpha = alphaMul;
      for (let i = 0; i < slices; i++) {
        // p = 0 at feet (anchored), p = 1 at head top (most sway/breathing)
        const p = 1 - (i + 0.5) / slices;
        const headCurve = p * p;
        const breathLift = p * breath * 3.2;
        const swayX = headCurve * (sway * 5.2 + look * 8.5);
        const tiltShift = (p - 0.5) * pitch * 12;
        const localScaleX = horizScale * bounceX * (1 + sin(p * Math.PI) * breath * 0.016);
        const w = drawW * localScaleX;
        const y = baseBottomY - (slices - i) * sliceDstH - breathLift + offsetY;
        const x = baseCenterX + swayX + tiltShift + offsetX;

        ctx.save();
        ctx.translate(x, y);
        if (flipSign < 0) ctx.scale(-1, 1);
        ctx.drawImage(
          imgSource,
          0, i * sliceSrcH, cut.width, sliceSrcH + 0.8,
          -w / 2, 0, w, sliceDstH + 1.1,
        );
        ctx.restore();
      }
      ctx.restore();
    };

    // 1. 3D Acrylic side thickness extrusion layers
    const layers = 5;
    for (let l = layers; l >= 1; l--) {
      const f = l / layers;
      drawDeformed(rim, -thicknessPx * f, pitch * 4 * f, 0.22 + (1 - f) * 0.25);
    }

    // 2. Subtle front frosted acrylic border halo
    drawDeformed(rim, 0, 0, 0.55);

    // 3. Main HD character artwork
    drawDeformed(cut, 0, 0, flipSign < 0 ? 0.86 : 1);

    // 4. Sweeping acrylic glass specular highlight
    ctx.save();
    ctx.globalCompositeOperation = 'source-atop';
    const sheenPos = ((sin(time * 0.9 + effYaw * 1.8) + 1) * 0.5) * S;
    const sheenGrad = ctx.createLinearGradient(sheenPos - 70, 0, sheenPos + 70, S);
    sheenGrad.addColorStop(0, 'rgba(255,255,255,0)');
    sheenGrad.addColorStop(0.5, 'rgba(255,255,255,0.22)');
    sheenGrad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = sheenGrad;
    ctx.fillRect(0, 0, S, S);
    ctx.restore();

    // 5. Dynamic comic mood stickers (linked to Token budget health)
    const topY = baseBottomY - drawH * bounceY;
    if (mood === 'happy') {
      const stars = [
        [baseCenterX - drawW * 0.44, topY + drawH * 0.16, 0, '#ffbd50'],
        [baseCenterX + drawW * 0.44, topY + drawH * 0.12, 1.8, '#ff92b4'],
        [baseCenterX + drawW * 0.38, topY + drawH * 0.42, 3.6, '#58d9ce'],
      ];
      for (const [sx, sy, phase, color] of stars) {
        const sc = 4 + 3.5 * (0.5 + 0.5 * sin(time * 2.8 + phase));
        ctx.save();
        ctx.translate(sx, sy + sin(time * 2 + phase) * 3);
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(0, -sc); ctx.quadraticCurveTo(0, 0, sc, 0);
        ctx.quadraticCurveTo(0, 0, 0, sc); ctx.quadraticCurveTo(0, 0, -sc, 0);
        ctx.quadraticCurveTo(0, 0, 0, -sc);
        ctx.fill();
        ctx.restore();
      }
    } else if (mood === 'sweat') {
      // Animated comic anime sweat drop near top-right of head
      const dropY = topY + drawH * 0.14 + ((time * 18) % 14);
      const dropX = baseCenterX + drawW * 0.34;
      ctx.save();
      ctx.translate(dropX, dropY);
      ctx.beginPath();
      ctx.moveTo(0, -14);
      ctx.bezierCurveTo(10, -2, 11, 10, 0, 13);
      ctx.bezierCurveTo(-11, 10, -10, -2, 0, -14);
      ctx.fillStyle = '#38bdf8';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(-3, 2, 2.5, 0, tau);
      ctx.fillStyle = 'rgba(255,255,255,0.88)';
      ctx.fill();
      ctx.restore();
    } else if (mood === 'dizzy') {
      // Orbiting dizzy stars above head
      for (let k = 0; k < 3; k++) {
        const ang = time * 3.8 + k * (tau / 3);
        const ox = baseCenterX + cos(ang) * (drawW * 0.32);
        const oy = topY + 8 + sin(ang) * 9;
        ctx.save();
        ctx.translate(ox, oy);
        ctx.fillStyle = k === 0 ? '#fbbf24' : k === 1 ? '#f87171' : '#fcd34d';
        ctx.beginPath();
        ctx.arc(0, 0, 5.5, 0, tau);
        ctx.fill();
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = '#fff';
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  function paintImage(render, time, yaw, pitch, progress) {
    const { points, moving, seeds, shell, scale } = picture;
    if (progress < 1) points.forEach(([x,y,z], i) => {
      const [angle, radius, offset, delay] = seeds[i];
      const t = 1-clamp((progress-delay)/0.64, 0, 1);
      const swirl = angle + t*2.8, distance = t*t*radius;
      moving[i][0] = x + cos(swirl)*distance;
      moving[i][1] = y + sin(swirl)*distance;
      moving[i][2] = z + offset*t;
    });
    const rotation = joint(yaw + sin(time*1.3)*(shell.length ? 0.23 : 0.055), pitch, 0, scale, sin(time*2)*0.48);
    if (progress >= 1) render.draw(rotation, shell, 3, 0);
    render.draw(rotation, progress < 1 ? moving : points, 3, 0);
  }

  function buildCatFigurineHTML({ totals, totalTokens, maxContext, categoryMeta }) {
    const ratio = maxContext > 0 ? totalTokens/maxContext : 0;
    const mood = ratio >= 0.9 ? 'dizzy' : ratio >= 0.75 ? 'sweat' : 'happy';
    const tags = zones.slice(1).map(key => {
      const meta = categoryMeta[key], n = totals[key] || 0;
      return `<button type="button" class="tl-callout tl-callout-${key}" data-tl-zone="${key}" style="--tl-tag-color:${meta.color}" title="${meta.label}">
        <span class="tl-callout-dot"></span><span>${meta.short}</span><strong>${n >= 1000 ? (n/1000).toFixed(1)+'k' : n}</strong></button>`;
    }).join('');
    return `<div class="tl-pixel-tools">
        <button type="button" class="tl-pose-picker" data-pixel="choose" aria-expanded="false" title="切换内置猫咪或已保存的立牌槽位">
          <span>切换</span><strong></strong><svg width="10" height="6" viewBox="0 0 10 6" aria-hidden="true"><path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>
        </button>
        <span class="tl-pixel-hint">拖动旋转 · 点部位查看</span>
        <button type="button" data-pixel="motion" title="暂停或恢复自动动画，仍可手动拖动和点选"></button>
        <button type="button" data-pixel="imgstyle" hidden title="切换高清 3D 亚克力立牌 / 像素粒子风格">切像素</button>
        <button type="button" data-pixel="background" hidden>保留原底</button>
        <button type="button" data-pixel="replay" hidden>重聚</button>
        <button type="button" data-pixel="import" title="导入新图片并保存到 IndexedDB 立牌收藏槽">
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="1.5" y="1.5" width="13" height="13" rx="2.5"/><path d="M2 12l4-4 3 3 2-2 3 3"/><circle cx="10.5" cy="5.5" r="1"/></svg>
          <span>导入新槽</span></button>
        <input type="file" hidden accept="image/png,image/jpeg,image/webp,image/gif,image/avif"/>
      </div>
      <div class="tl-pose-list" role="group" aria-label="选择内置猫咪或收藏立牌" hidden>
        <div class="tl-pose-sec-title">内置像素咪</div>
        <div class="tl-pose-grid">
          ${poses.map(({name}, i) => `<button type="button" data-pose="${i}"><canvas width="220" height="220" aria-hidden="true"></canvas><span>${name}</span></button>`).join('')}
        </div>
        <div class="tl-pose-sec-title tl-slot-sec-head">
          <span>我的立牌槽位 (<b data-pixel="slot-count">0</b>/${MAX_SLOTS})</span>
          <small>已存 IndexedDB</small>
        </div>
        <div class="tl-slot-grid" data-pixel="slot-grid"></div>
      </div>
      <div class="tl-pixel-field">
        <canvas width="${size}" height="${size}" data-mood="${mood}" role="img" aria-label="可拖动的三花像素咪，点耳朵、脸、蝴蝶结或铃铛查看分类"></canvas>
      </div>
      ${tags}<span class="tl-pixel-note" role="status"></span>`;
  }

  function bindCatFigurineInteractions(stage, onSelect) {
    const canvas = stage.querySelector('.tl-pixel-field canvas'), render = renderer(canvas);
    const choose = stage.querySelector('[data-pixel="choose"]'), list = stage.querySelector('.tl-pose-list');
    const models = [...list.querySelectorAll('[data-pose]')];
    const slotGrid = stage.querySelector('[data-pixel="slot-grid"]');
    const slotCountEl = stage.querySelector('[data-pixel="slot-count"]');
    const pick = stage.querySelector('input'), note = stage.querySelector('.tl-pixel-note');
    const replay = stage.querySelector('[data-pixel="replay"]');
    const bg = stage.querySelector('[data-pixel="background"]');
    const imgStyleBtn = stage.querySelector('[data-pixel="imgstyle"]');
    const upload = stage.querySelector('[data-pixel="import"]');
    const tags = [...stage.querySelectorAll('.tl-callout')];
    const motion = matchMedia('(prefers-reduced-motion: reduce)');

    hydrateCatPrefs();
    const motionBtn = stage.querySelector('[data-pixel="motion"]');
    const motionKey = 'st-tokenlens.still.v1';
    let preference = readPref(motionKey, null);
    let paused = preference === null ? (mobile.matches || motion.matches) : preference === 'true';
    const controller = new AbortController();
    const listen = (el, name, fn) => el.addEventListener(name, fn, { signal:controller.signal });
    let job = 0, messageTimer, animation, last = 0, start = -Infinity, lastInteract = performance.now(), pokeAt = -Infinity;
    let drag, bright = 0, yaw = 0, pitch = 0, look = 0, target = 0, hold = 0;
    const label = canvas.getAttribute('aria-label');
    function notify(text) {
      note.textContent = text;
      clearTimeout(messageTimer);
      messageTimer = setTimeout(() => { note.textContent = ''; }, 3200);
    }
    // Only keep an animation loop while the overview is visible. On mobile,
    // dragging gets ~31 fps, active idle gets ~12 fps, and after 8s untouched
    // it eases to ~7 fps to keep phones cool without freezing the cat.
    function animate(now) {
      animation = 0;
      if (document.hidden || !canvas.isConnected || stage.closest('.tl-view-overview.is-hidden')) return;
      const useStandee = Boolean(picture && imgStyle === 'standee' && picture.standee);
      const active = drag || now - start < 1450 || (useStandee && now - pokeAt < 800);
      const resting = mobile.matches && !active && (now - lastInteract > 8000);
      const interval = mobile.matches ? (active ? 24 : resting ? 110 : 50) : (active ? 16 : 36);
      if (now-last >= interval || !last || (paused && !drag)) {
        const dt = Math.min(0.1,(now-last)/1000);
        last = now;
        const time = paused ? 0 : now/1000;
        if (!drag && now > hold && !paused) {
          const ease = 1 - Math.exp(-dt*5);
          yaw += ((picture || pose ? 0 : -0.16) - yaw)*ease;
          pitch += ((picture || pose ? 0 : 0.09) - pitch)*ease;
        }
        look += (target-look)*0.24;
        if (useStandee) {
          paintStandee(canvas, canvas.dataset.mood, time, yaw, pitch, look, (now - pokeAt) / 1000);
        } else {
          render.clear();
          if (picture) paintImage(render, time, yaw, pitch, paused ? 1 : (now-start)/1450);
          else if (pose) paintPose(render, pose, canvas.dataset.mood, time, yaw, pitch, look, bright);
          else paintKitten(render, canvas.dataset.mood, time, yaw, pitch, look, bright);
          render.finish(!picture, time);
        }
      }
      if (!paused) animation = requestAnimationFrame(animate);
    }
    function refresh() {
      if (!animation) animation = requestAnimationFrame(animate);
    }
    function changeMode(assemble) {
      lastInteract = performance.now();
      last = look = target = 0;
      const useStandee = Boolean(picture && imgStyle === 'standee' && picture.standee);
      const targetDim = useStandee ? hdSize : size;
      if (canvas.width !== targetDim || canvas.height !== targetDim) {
        canvas.width = canvas.height = targetDim;
      }
      motionBtn.textContent = paused ? '播放' : '静止';
      motionBtn.setAttribute('aria-pressed', String(paused));
      stage.classList.toggle('tl-has-image', !!picture);
      stage.classList.toggle('tl-hd-standee', useStandee);

      choose.hidden = false;
      const curSlot = picture && activeSlotId ? galleryCache.find(s => s.id === activeSlotId) : null;
      choose.querySelector('span').textContent = picture ? '立牌' : '换咪';
      choose.querySelector('strong').textContent = picture ? (curSlot?.name || '自定义图') : poses[pose].name;
      models.forEach((btn,i) => btn.setAttribute('aria-pressed', String(!picture && i===pose)));
      toggleList(false);
      stage.querySelector('.tl-pixel-hint').hidden = !!picture;
      imgStyleBtn.hidden = !picture || !picture.standee;
      imgStyleBtn.textContent = useStandee ? '切像素' : '切立牌';
      replay.hidden = !picture || paused || useStandee;
      bg.hidden = !picture?.background && !picture?.hdBackground;
      bg.textContent = picture?.keep ? '自动去底' : '保留原底';
      upload.querySelector('span').textContent = picture ? '+新槽' : '导入图片';
      canvas.setAttribute('aria-label', useStandee ? '高清 3D 亚克力立牌，拖动旋转，轻点 Q 弹互动' : picture ? '像素粒子图，轻点重新聚合，拖动旋转' : pose ? poses[pose].name + '，点左右耳、脸、配饰或身体查看分类' : label);
      start = assemble && !paused ? performance.now() : -Infinity;
      if (useStandee && assemble) pokeAt = performance.now();
      yaw = picture || pose ? 0 : -0.16;
      pitch = picture || pose ? 0 : 0.09;
      refresh();
    }
    function renderGallerySlots() {
      if (!slotGrid) return;
      if (slotCountEl) slotCountEl.textContent = String(galleryCache.length);
      const cards = galleryCache.map(slot => {
        const isActive = Boolean(picture && activeSlotId === slot.id);
        const safeName = String(slot.name || '立牌').replace(/[<>&"]/g, '');
        return `
          <div class="tl-slot-card ${isActive ? 'is-active' : ''}" data-slot-id="${slot.id}">
            <button type="button" class="tl-slot-pick" data-slot-pick="${slot.id}" aria-pressed="${isActive}" title="切换到「${safeName}」">
              <img src="${slot.dataUrl}" alt="${safeName}" loading="lazy" />
              <span>${safeName}</span>
            </button>
            <button type="button" class="tl-slot-del" data-slot-del="${slot.id}" title="删除此槽位">×</button>
          </div>
        `;
      }).join('');
      const addCard = galleryCache.length < MAX_SLOTS
        ? `<button type="button" class="tl-slot-add" data-slot-add title="导入新图片并存为一个新槽位"><span>+</span><small>导入新槽</small></button>`
        : '';
      slotGrid.innerHTML = cards + addCard;

      slotGrid.querySelectorAll('[data-slot-pick]').forEach(btn => {
        btn.addEventListener('click', async () => {
          const slot = galleryCache.find(s => s.id === btn.dataset.slotPick);
          if (!slot) return;
          const ticket = ++job;
          try {
            const res = await sample(slot.dataUrl);
            if (ticket !== job) return;
            imgStyle = slot.style === 'voxel' ? 'voxel' : 'standee';
            picture = sculpt(res, slot.keep === true);
            persistActiveSlotId(slot.id);
            changeMode(true);
          } catch {
            notify('读取槽位失败');
          }
        });
      });

      slotGrid.querySelectorAll('[data-slot-del]').forEach(btn => {
        btn.addEventListener('click', async (e) => {
          e.stopPropagation();
          const id = btn.dataset.slotDel;
          await idbDeleteSlot(id);
          if (activeSlotId === id) {
            picture = null;
            persistActiveSlotId(null);
            changeMode(false);
          }
          renderGallerySlots();
          notify('已删除该立牌槽位');
        });
      });

      slotGrid.querySelector('[data-slot-add]')?.addEventListener('click', () => {
        toggleList(false);
        pick.click();
      });
    }

    let painted = false;
    function toggleList(show) {
      list.hidden = !show;
      choose.setAttribute('aria-expanded',String(show));
      if (!show) return;
      renderGallerySlots();
      if (painted) return;
      models.forEach((btn,i) => {
        // Cache only detached thumbnails, not the panel and its listeners.
        if (!poses[i].thumbnail) {
          const cache = document.createElement('canvas');
          cache.width = cache.height = size;
          const icon = renderer(cache);
          icon.clear();
          if (i) paintPose(icon,i,'happy',0,0,0,0,0);
          else paintKitten(icon,'happy',0,-0.13,0.05,0,0);
          icon.finish(false,0);
          poses[i].thumbnail = cache;
        }
        btn.querySelector('canvas').getContext('2d').drawImage(poses[i].thumbnail,0,0);
      });
      painted = true;
    }
    listen(choose, 'click', () => toggleList(list.hidden));
    listen(document, 'pointerdown', e => {
      if (!list.hidden && !list.contains(e.target) && !choose.contains(e.target)) toggleList(false);
    });
    listen(stage, 'keydown', e => {
      if (e.key === 'Escape' && !list.hidden) {
        e.stopPropagation();
        toggleList(false);
        choose.focus();
      }
    });
    models.forEach((btn,i) => listen(btn,'click', () => {
      pose = i;
      picture = null;
      persistActiveSlotId(null);
      writePref(poseKey, String(i));
      changeMode(false);
      choose.focus({ preventScroll:true });
    }));
    function highlight(zone) {
      if (bright === zone) return;
      bright = zone;
      tags.forEach((tag,i) => tag.classList.toggle('is-hot', i+1 === zone));
      refresh();
    }
    function locate(event) {
      const rect = canvas.getBoundingClientRect();
      const x = Math.floor((event.clientX-rect.left)*size/rect.width);
      const y = Math.floor((event.clientY-rect.top)*size/rect.height);
      return x >= 0 && y >= 0 && x < size && y < size ? render.hit[y*size+x] : 0;
    }
    tags.forEach((tag, i) => {
      listen(tag, 'click', () => onSelect(zones[i+1]));
      listen(tag, 'pointerenter', () => highlight(i+1));
      listen(tag, 'pointerleave', () => highlight(0));
    });
    listen(canvas, 'pointerdown', e => {
      if (drag || e.button !== 0) return;
      lastInteract = performance.now();
      drag = { pointer:e.pointerId, x:e.clientX, y:e.clientY, yaw, pitch, moved:false, zone:locate(e) };
      canvas.setPointerCapture(e.pointerId);
    });
    listen(canvas, 'pointermove', e => {
      if (!drag) {
        if (!picture) {
          const rect = canvas.getBoundingClientRect();
          target = paused ? 0 : ((e.clientX-rect.left)/rect.width-0.5)*0.68;
          highlight(locate(e));
        }
        return;
      }
      if (drag.pointer !== e.pointerId) return;
      const dx = e.clientX-drag.x, dy = e.clientY-drag.y;
      if (!drag.moved && Math.hypot(dx,dy) < 5) return;
      drag.moved = true;
      highlight(0);
      yaw = drag.yaw + dx*0.022;
      pitch = clamp(drag.pitch + dy*0.012, -0.8, 0.8);
      refresh();
    });
    listen(canvas, 'pointerleave', () => { target = 0; highlight(0); });
    function release(e) {
      if (drag?.pointer !== e.pointerId) return;
      const { moved, zone } = drag;
      drag = null;
      yaw = Math.atan2(sin(yaw), cos(yaw));
      hold = performance.now()+760;
      if (moved && paused) refresh();
      if (!moved && e.type === 'pointerup') {
        if (picture && imgStyle === 'standee' && picture.standee) {
          pokeAt = performance.now();
          lastInteract = pokeAt;
          if (paused) {
            // Even when idle animation is paused, play a quick Q-bounce burst
            let step = 0;
            const burst = (now) => {
              if (!canvas.isConnected || !picture?.standee || imgStyle !== 'standee') return;
              paintStandee(canvas, canvas.dataset.mood, 0, yaw, pitch, 0, (now - pokeAt) / 1000);
              if (now - pokeAt < 750 && ++step < 45) requestAnimationFrame(burst);
            };
            requestAnimationFrame(burst);
          } else {
            refresh();
          }
        } else if (picture) changeMode(true);
        else if (zone) onSelect(zones[zone]);
      }
    }
    for (const event of ['pointerup','pointercancel','lostpointercapture']) listen(canvas,event,release);
    listen(document, 'visibilitychange', refresh);
    function syncMotion() {
      if (preference === null) {
        paused = mobile.matches || motion.matches;
        changeMode(false);
      }
    }
    listen(motion, 'change', syncMotion);
    listen(mobile, 'change', syncMotion);
    listen(motionBtn, 'click', () => {
      paused = !paused;
      preference = String(paused);
      writePref(motionKey, preference);
      changeMode(!paused && !!picture);
    });
    async function saveCurrentSlotMeta() {
      if (!picture || !activeSlotId) return;
      const existing = galleryCache.find(s => s.id === activeSlotId);
      if (!existing) return;
      await idbPutSlot({ ...existing, keep: Boolean(picture.keep), style: imgStyle });
    }
    listen(imgStyleBtn, 'click', () => {
      imgStyle = imgStyle === 'standee' ? 'voxel' : 'standee';
      writePref(imgStyleKey, imgStyle);
      changeMode(true);
      void saveCurrentSlotMeta();
    });
    listen(bg, 'click', () => {
      picture = sculpt(picture, !picture.keep);
      changeMode(true);
      void saveCurrentSlotMeta();
    });
    listen(replay, 'click', () => changeMode(true));
    listen(upload, 'click', () => pick.click());
    listen(pick, 'change', async () => {
      const file = pick.files[0];
      pick.value = '';
      if (!file) return;
      if (!/^image\/(png|jpeg|webp|gif|avif)$/.test(file.type)) return notify('请选 PNG、JPG、WebP、GIF 或 AVIF 图片');
      if (file.size > 16*1024*1024) return notify('图片太大，请选择 16 MB 以内的图片');
      if (galleryCache.length >= MAX_SLOTS) {
        return notify(`最多保存 ${MAX_SLOTS} 个立牌槽位，请先在列表里删掉一个旧槽`);
      }
      const ticket = ++job, url = URL.createObjectURL(file);
      try {
        const result = await sample(url);
        if (ticket !== job) return;
        picture = sculpt(result);
        const cleanName = (file.name || '').replace(/\.[^.]+$/, '').slice(0, 10) || `立牌 ${galleryCache.length + 1}`;
        const slot = {
          id: `slot-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: cleanName,
          dataUrl: result.hdPng || result.png,
          keep: Boolean(picture.keep),
          style: imgStyle,
          createdAt: Date.now(),
        };
        const savedOk = await idbPutSlot(slot);
        persistActiveSlotId(slot.id);
        changeMode(true);
        notify(savedOk ? `已存为新槽位「${cleanName}」(共 ${galleryCache.length}/${MAX_SLOTS})` : '已加载（当前环境无法写入 IndexedDB）');
      } catch (err) {
        if (ticket === job) notify(err.message === 'empty' ? '图片全透明，请换一张' : '图片读取失败，请换一张');
      } finally { URL.revokeObjectURL(url); }
    });
    changeMode(false);
    // Load IndexedDB gallery slots (and auto-migrate any legacy localStorage image once)
    (async () => {
      const ticket = ++job;
      galleryCache = await idbGetAllSlots();
      if (!galleryCache.length) {
        try {
          const legacy = JSON.parse(localStorage.getItem(storageKey) || 'null');
          if (legacy?.png?.startsWith('data:image/')) {
            const migrated = {
              id: `slot-migrated-${Date.now()}`,
              name: '已存立牌',
              dataUrl: legacy.png,
              keep: legacy.keep === true,
              style: imgStyle,
              createdAt: Date.now(),
            };
            await idbPutSlot(migrated);
            persistActiveSlotId(migrated.id);
            localStorage.removeItem(storageKey);
          }
        } catch { /* ignore */ }
      }
      if (ticket !== job) return;
      if (!picture && activeSlotId) {
        const target = galleryCache.find(s => s.id === activeSlotId);
        if (target?.dataUrl) {
          try {
            const res = await sample(target.dataUrl);
            if (ticket !== job) return;
            imgStyle = target.style === 'voxel' ? 'voxel' : 'standee';
            picture = sculpt(res, target.keep === true);
            changeMode(false);
          } catch { /* ignore corrupted slot */ }
        }
      } else if (picture) {
        changeMode(false);
      }
    })();
    return () => {
      job++;
      controller.abort();
      cancelAnimationFrame(animation);
      clearTimeout(messageTimer);
    };
  }
  globalThis.STTokenLensCat = { buildCatFigurineHTML, bindCatFigurineInteractions, loadDemoImage: async (dataUrl, name = '示例立牌') => {
    const res = await sample(dataUrl);
    picture = sculpt(res);
    imgStyle = 'standee';
    const existing = galleryCache.find(s => s.name === name);
    const slot = existing || {
      id: `slot-demo-${Date.now()}`,
      name,
      dataUrl: res.hdPng || res.png,
      keep: false,
      style: 'standee',
      createdAt: Date.now(),
    };
    await idbPutSlot(slot);
    persistActiveSlotId(slot.id);
  } };
})();
