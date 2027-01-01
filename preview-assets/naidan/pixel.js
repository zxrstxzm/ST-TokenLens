// Preview-only pixel figurine. Rasterize the skin of a pear-shaped solid and
// four moving limbs into a tiny depth buffer; the far side has no face.
(() => {
  const side = 47, mid = 23;
  const { sin, cos, abs, round, PI } = Math;
  const palette = [0, 0x743f2b, 0xb86325, 0xdd8b27, 0xf5ae36, 0xffcb50,
    0xffde72, 0xffed99, 0xfff7cc, 0x38242b, 0x719735, 0xb6dd59, 0xffffff,
    0xff9962, 0x762832, 0xff7180];
  const ink = 9, eye = ['..ggg..','.gGGGg.','gG#W##g','g#####g','g#####g','.G###G.','..GGG..'];
  const laugh = ['..###..','.#####.','##...##'];
  const mouth = ['#########','#mmmmmmm#','.##mmm##.','..#ppp#..','...###...'];
  const colors = { '#':ink, g:10, G:11, W:12, m:14, p:15 };
  function face(x,y) {
    const dx = abs(x)-6, dy = y+8;
    const iris = colors[eye[dy+3]?.[dx+3]] || 0;
    const lid = dy === 0 && abs(dx) <= 2 ? ink : 0;
    const smile = colors[laugh[dy+1]?.[dx+3]] || colors[mouth[y+5]?.[x+4]] || 0;
    const flat = y === -5 && abs(x) <= 2 ? 1 : 0;
    const blush = y === -3 && abs(abs(x)-10) < 2 ? 13 : 0;
    return [iris || flat || blush, lid || flat || blush, smile || blush];
  }

  // Cross-section radii, from crown to belly. Oversample the circumference
  // to keep the outline continuous even when the model is tilted.
  const widths = [4,7,9,10,11,12,12.7,13.3,14,14.5,15,15.5,16,16.4,16.8,17.1,17.4,17.6,17.8,18,18,18,17.9,17.7,17.4,17,16.4,15.6,14.5,13,11,8,4];
  const empty = [0,0,0];
  function skin(ry, radius, body = false) {
    const dots = [];
    for (let y=-ry; y<=ry; y+=.33) {
      const r = radius(y);
      const steps = Math.ceil(16*r)+4;
      for (let j=0; j<steps; j++) {
        const a = j*PI*2/steps, x = r*sin(a), z = r*cos(a)*(body ? .82 : 1);
        const paint = body && z>2 ? face(round(x),round(y)) : empty;
        dots.push({x,y,z,paint});
      }
    }
    return dots;
  }
  // Near the front, snap the whole expression to the same pixel grid. This
  // keeps single-pixel pupils and the mouth from breaking up during a bob.
  const mask = [];
  for (let y=-11;y<=-1;y++) for (let x=-11;x<=11;x++) {
    const paint = face(x,y);
    if (paint.some(Boolean)) mask.push({x,y,paint});
  }
  let model;
  function artist(canvas) {
    model ??= {
      body: skin(16, y => widths[round(y)+16], true),
      foot: skin(2.45, y => 3.7*Math.sqrt(1-(y/2.55)**2)),
      hand: skin(3.65, y => 2.55*Math.sqrt(1-(y/3.8)**2)),
    };
    canvas.width = canvas.height = side;
    const ctx = canvas.getContext('2d'), frame = ctx.createImageData(side,side);
    const depth = new Float32Array(side*side), pixels = new Uint8Array(side*side);
    return (time, yaw, pitch, joy, mood) => {
      pixels.fill(0); depth.fill(-Infinity);
      const wave = sin(time*2.5), hop = joy * Math.max(0,sin(time*12));
      const squeeze = joy*.1 - hop*.13 + .016*wave;
      const lift = -3.3*hop, lean = .035*sin(time*1.7)+.06*joy*sin(time*11);
      const cy = cos(yaw), sy = sin(yaw), cp = cos(pitch), sp = sin(pitch);
      const blink = time%4.7 > 4.53 || (time%4.7 > 2.1 && time%4.7 < 2.23);
      const expression = joy>.16 ? 2 : blink ? 1 : 0;
      const front = abs(yaw)<.37 && abs(pitch)<.23;
      function draw(points, ox, oy, oz, part) {
        for (const point of points) {
          const x = point.x+ox, y = point.y+oy, z = point.z+oz;
          const u = x*cy+z*sy, d = z*cy-x*sy;
          const v = y*cp+d*sp, dist = d*cp-y*sp;
          const px = round(mid+u*(1+squeeze*.56)-lean*(v-11));
          const py = round(mid+v+(16-v)*squeeze+lift);
          if (px<=0 || px>=side-1 || py<=0 || py>=side-1) continue;
          const i = py*side+px;
          if (depth[i] >= dist) continue;
          depth[i] = dist;
          const light = part === 'body' ? 5.02+(dist-8)*.088-u*.048-v*.092
            : (part === 'foot' ? 4.3 : 5.6)-point.y*.49-point.x*.22;
          pixels[i] = (!front && point.paint[expression]) || Math.min(8,Math.max(2,round(light)));
        }
      }
      draw(model.body,0,0,0,'body');
      for (const sign of [-1,1]) {
        draw(model.foot,sign*8.6,15.4,3+joy*6,'foot');
        draw(model.hand,sign*(17-joy*6),2+.55*wave*sign-joy*2,3.8+joy*8,'hand');
      }
      if (front) {
        const x = mid+round(sy*11+lean*16), y = mid+round(11*sp+21*squeeze+lift);
        for (const dot of mask) {
          const c = dot.paint[expression], i = (y+dot.y)*side+x+dot.x;
          if (c && pixels[i]) pixels[i]=c;
        }
      }
      // Outline only the silhouette and deep folds, not every voxel.
      for (let i=0; i<pixels.length; i++) {
        let color = pixels[i];
        if (!color && (pixels[i-1] || pixels[i+1] || pixels[i-side] || pixels[i+side])) color = 1;
        else if (color>=2 && color<=8 && (depth[i-1]>depth[i]+3.5 || depth[i-side]>depth[i]+3.5 || depth[i+1]>depth[i]+3.5 || depth[i+side]>depth[i]+3.5)) color = 3;
        const rgb = palette[color];
        frame.data[i*4] = rgb>>16; frame.data[i*4+1] = (rgb>>8)&255;
        frame.data[i*4+2] = rgb&255; frame.data[i*4+3] = color ? 255 : 0;
      }
      ctx.putImageData(frame,0,0);
      if (!joy && mood==='sweat') {
        const y = 6+round(sin(time*3));
        ctx.fillStyle = '#316695'; ctx.fillRect(40,y,1,7); ctx.fillRect(39,y+2,3,5); ctx.fillRect(38,y+4,5,3); ctx.fillRect(39,y+7,3,1);
        ctx.fillStyle = '#7ddcff'; ctx.fillRect(40,y+2,1,4); ctx.fillRect(39,y+4,3,3);
        ctx.fillStyle = '#fff'; ctx.fillRect(39,y+5,1,1);
      } else if (!joy && mood==='dizzy') {
        ctx.fillStyle = '#ff8368';
        for (const x of [38,42]) { ctx.fillRect(x,5,2,5); ctx.fillRect(x,11,2,2); }
      }
    };
  }

  window.TokenLensPixelEgg = {
    thumbnail(canvas) { artist(canvas)(0,-.08,.02,0,'happy'); },
    mount(canvas, mood, still) {
      const paint = artist(canvas);
      const born = performance.now();
      let yaw = -.1, pitch = .03, drag, frame, reset, hold = 0, last = 0, laugh = -Infinity;
      function update(now) {
        frame = 0;
        if (document.hidden || !canvas.isConnected) return;
        const elapsed = (now-laugh)/1000;
        if (!still) frame = requestAnimationFrame(update);
        if (now-last<48 && !drag && frame) return;
        const dt = Math.min(.12,(now-last)*.001); last = now;
        const t = still ? 0 : (now-born)/1000;
        if (!drag && now>hold && !still) {
          const ease = 1-Math.exp(-dt*4);
          yaw += (-.06+.14*sin(t*1.52)-yaw)*ease;
          pitch += (.03+.03*sin(t*2.5)-pitch)*ease;
        }
        const joy = still ? (elapsed<.85 ? 1 : 0) : Math.max(0,Math.min(1,elapsed*6,(1.6-elapsed)*4));
        paint(t,yaw,pitch,joy,mood);
      }
      const refresh = () => { if (!frame) frame=requestAnimationFrame(update); };
      document.addEventListener('visibilitychange', refresh);
      refresh();
      return {
        start() { drag={yaw,pitch}; },
        move(dx,dy) {
          if (!drag) return;
          yaw=drag.yaw+dx*.025; pitch=Math.max(-.72,Math.min(.72,drag.pitch+dy*.012)); refresh();
        },
        end() { drag=null; yaw=Math.atan2(sin(yaw),cos(yaw)); hold=performance.now()+1100; refresh(); },
        poke() {
          laugh=performance.now(); hold=0; refresh();
          if (still) { clearTimeout(reset); reset=setTimeout(refresh,880); }
        },
        destroy() { clearTimeout(reset); document.removeEventListener('visibilitychange',refresh); cancelAnimationFrame(frame); },
      };
    },
  };
})();
