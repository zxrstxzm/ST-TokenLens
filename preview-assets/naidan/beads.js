// Preview-only bead sculpture. All parts, including the face, consist of
// solid blocks in model space. No camera-facing facial decals.
(() => {
  const { sin, cos, abs, round, min, max } = Math;
  const side = 336, scale = 7.55;
  const clamp = (v,a,b) => min(b,max(a,v));
  const mix = (a,b,t) => {
    t = clamp(t,0,1);
    const ch = shift => round(((a>>shift)&255)*(1-t) + ((b>>shift)&255)*t);
    return ch(16)<<16 | ch(8)<<8 | ch(0);
  };

  // Stepped elliptical sections, each defined by half-width and half-depth.
  // Retain the shell and exposed ledges, not blocks buried inside the toy.
  function solid(rows, y0, paint) {
    const profile = rows.map(([w,d]) => Array.from({length:w+1}, (_,x) =>
      round(d * (1 - (x/(w+.36))**2.42)**(1/2.42))));
    const cells = [];
    profile.forEach((row,j) => {
      for (let x=1-row.length; x<row.length; x++) {
        const u=abs(x), d=row[u];
        const inside = min(d-1, row[u+1]??-1, profile[j-1]?.[u]??-1, profile[j+1]?.[u]??-1);
        for (let z=-d; z<=d; z++) if (abs(z)>inside) {
          cells.push([x,y0+j,z,paint(x,y0+j,z,j)]);
        }
      }
    });
    return {cells,profile};
  }
  function build() {
    const body = solid([
      [4,4],[7,6],[9,8],[10,9],[11,10],[12,10],[12,11],[13,11],
      [13,11],[14,12],[14,12],[15,12],[15,13],[15,13],[16,13],[16,13],
      [16,14],[17,14],[17,14],[17,14],[17,14],[17,14],[17,14],[17,14],
      [16,13],[16,13],[15,12],[14,11],[13,10],[11,9],[9,7],[5,5],
    ],-16,(x,y,z) => {
      const sun = clamp(.38 - x*.009 - y*.028 + (abs(z)-9)*.021,0,1);
      let color = mix(0xffbf41,0xffed92,sun);
      if (y>7) color=mix(color,0xe68a32,(y-7)*.078);
      if (y< -13) color=mix(color,0xfff4b6,(-13-y)*.19);
      if (abs(x)>12 && abs(y-4)<5 && z>3) color=mix(color,0xcc762a,.24);
      return color;
    });
    const hand = solid([[1,1],[2,2],[2,2],[3,2],[3,3],[3,3],[2,2],[2,2],[1,1]],-4,
      (x,y,z)=>mix(0xffed92,0xf2a12c,(y+4)*.096+.027*(2-z))).cells;
    const foot = solid([[2,3],[3,4],[4,4],[4,4],[3,4],[2,3]],-2,
      (x,y,z)=>mix(0xffdd68,0xd9822e,.14*y+.075*(5-z))).cells;
    // Half-sized beads for the expression. Stack the lime rim and the movable
    // black pupil on a gently convex bed following the slope of the forehead.
    const face={rim:[],pupil:[],squint:[],blink:[],laugh:[],blush:[],drop:[],alert:[]};
    const eyeDepth=(x,y)=>12.16+.27*(y+8)-.18*(abs(x)-6)-.021*(abs(x)-6)**2;
    const palette={k:0x382021,b:0x4a2825,m:0x844523,t:0x6a3320,r:0x862f32,
      p:0xf9737c,h:0xffb0a3,s:0x4fa8ec,u:0x84ddff,w:0xffffed,f:0xff684e};
    function pattern(out,cx,cy,rows,surface) {
      rows.forEach((row,j)=>[...row].forEach((key,i)=>{
        if (key==='.') return;
        const x=cx+(i-(row.length-1)/2)*.5, y=cy+j*.5;
        out.push([x,y,surface(x,y),palette[key]]);
      }));
    }
    for (const s of [-1,1]) {
      for (let j=-5;j<=5;j++) for (let i=-5;i<=5;i++) {
        const r=Math.hypot(i,j), x=s*6+i*.5, y=-8.55+j*.5;
        if (r>5.46) continue;
        const z=eyeDepth(x,y)+.2*(1-r/5.5);
        const iris = r>4.96 ? (j<1 ? 0x759a42:0xa4ce5c) : mix(0xc9f386,0xa1cf59,(j+5)/10);
        const base=body.profile[round(y)+16][round(abs(x))];
        for (let v=z-.5;v>base+.05;v-=.5) face.rim.push([x,y,v,0xcda348]);
        face.rim.push([x,y,z,iris]);
        if (r<=4.13) {
          const highlight=(i===-1 && j===-2) || (i===-2 && j===-2) || (i===-2 && j===-1);
          const color=highlight ? 0xfffef0 : i===2 && j===2 ? 0xb9c381 : j>2 ? 0x392628 : 0x1c151b;
          face.pupil.push([x,y+.12,z+.36+.14*(1-r/4.2),color]);
        }
      }
      pattern(face.squint,s*6,-9.3,['..bbbbbb..','.kkkkkkkk.','bkkkkkkkkb','.bbbbbbbb.'],eyeDepth);
      pattern(face.blink,s*6,-8.3,['b.......b','.bbbbbbb.'],eyeDepth);
      pattern(face.laugh,s*6,-9.4,['...bbbb...','..bkkkkb..','.bkk..kkb.','bk......kb'],eyeDepth);
      pattern(face.blush,s*9.7,-5.65,['.hhhhh.','hhhhhhh','.hhhhh.'],(x,y)=>11.5-.32*(abs(x)-9.7)+.3*(y+5.65));
    }
    const lips=(rows,top)=>{
      const out=[];
      pattern(out,0,top,rows,(x,y)=>13.35+.16*(y+5)-.006*x*x);
      return out;
    };
    face.neutral=lips(['mtttttttm'],-4.88);
    face.soft=lips(['m.......m','.ttttttt.'],-5.12);
    face.smile=lips(['t.........t','.tt.....tt.','...ttttt...'],-5.36);
    face.o=lips(['.bbb.','bkkkb','bkkkb','brrrb','.bbb.'],-5.4);
    face.grin=lips(['bt...........tb','.bbbbbbbbbbbbb.','..bkkkkkkkkkb..','...brrrrrrrb...','....bpppppb....','.....bbbbb.....'],-5.6);
    face.wide=lips(['bb...............bb','bkkbbbbbbbbbbbbbkkb','.bkkkkkkkkkkkkkkkb.','..bkkkkkkkkkkkkkb..','..bkkkkkkkkkkkkkb..','...brrrrrrrrrrrb...','....brppppppprb....','.....bppphpppb.....','......bpppppb......','.......bbbbb.......'],-5.85);
    pattern(face.drop,0,0,['..s..','..s..','.sus.','.sus.','suwus','suwus','suuus','.sss.'],()=>0);
    pattern(face.alert,0,0,['ff..ff','ff..ff','ff..ff','ff..ff','......','ff..ff'],()=>0);
    return {body:body.cells,hand,foot,face};
  }

  // The three visible faces of a unit bead share a footprint across the
  // entire model. Cache its depth and bevel lighting once per orientation.
  function bead(axes,unit=1) {
    const step=scale*unit;
    const radius=Math.ceil(step), span=2*radius+1, n=span*span;
    const surface=new Float32Array(n).fill(-Infinity), shine=new Float32Array(n);
    const half=.5+.55/step;
    for (let i=0;i<3;i++) {
      const [x,y,z]=axes[i];
      if (abs(z)<.001) continue;
      const [a,b,c]=axes[(i+1)%3], [d,e,f]=axes[(i+2)%3];
      const sign=Math.sign(z), det=a*e-b*d;
      const light=.82+sign*(.155*z-.095*x-.205*y);
      for (let j=-radius;j<=radius;j++) for (let k=-radius;k<=radius;k++) {
        const u=k/step-x*half*sign, v=j/step-y*half*sign;
        const h=(u*e-v*d)/det, l=(v*a-u*b)/det;
        const border=max(abs(h),abs(l));
        if (border>half) continue;
        const idx=(j+radius)*span+k+radius, depth=abs(z)*half+h*c+l*f;
        if (depth<surface[idx]) continue;
        surface[idx]=depth;
        const bevel=clamp((border-.32)*5,0,1);
        shine[idx]=light*(1-bevel*(.066+.12*(v+.55*u)));
      }
    }
    const offsets=[], depths=[], lights=[];
    for (let i=0;i<n;i++) if (surface[i]>-Infinity) {
      offsets.push((Math.floor(i/span)-radius)*side+i%span-radius);
      depths.push(surface[i]*unit);lights.push(shine[i]);
    }
    return {offsets,depths,lights};
  }

  let model;
  function artist(canvas) {
    model ??= build();
    canvas.width=canvas.height=side;
    const ctx=canvas.getContext('2d'), frame=ctx.createImageData(side,side);
    const rgba=frame.data, zbuf=new Float32Array(side*side);
    return (t,yaw,pitch,joy,mood,look=null,ending=false) => {
      rgba.fill(0); zbuf.fill(-Infinity);
      const breath=sin(t*2.4), sway=sin(t*1.44), giggle=sin(t*12);
      const hop=joy*max(0,giggle), roll=.033*sway+.065*joy*sin(10*t);
      const cy=cos(yaw),sy=sin(yaw),cp=cos(pitch),sp=sin(pitch),cr=cos(roll),sr=sin(roll);
      const axes=[ [cy*cr+sy*sp*sr,cy*sr-sy*sp*cr,-sy*cp],[-cp*sr,cp*cr,-sp],
                   [sy*cr-cy*sp*sr,sy*sr+cy*sp*cr,cy*cp] ];
      const large=bead(axes), fine=bead(axes,.5);
      const [a,b,c]=axes[0],[d,e,f]=axes[1],[g,h,i]=axes[2];
      const squash=joy*.115-hop*.135+.012*breath;
      function draw(points,ox=0,oy=0,oz=0,tilt=0,small=false) {
        const {offsets,depths,lights}=small?fine:large;
        const st=sin(tilt);
        for (let q=0;q<points.length;q++) {
          const pt=points[q],color=pt[3];
          const x=(ox+pt[0]-pt[1]*st)*(1+.35*squash);
          const y=(oy+pt[1])*(1-squash)+squash*16;
          const z=pt[2]+oz;
          const sx=round(side/2+(a*x+d*y+g*z)*scale);
          const sy=round(side/2+(b*x+e*y+h*z-2.65*hop-.55)*scale);
          if (sx<8 || sx>=side-8 || sy<8 || sy>=side-8) continue;
          const base=sy*side+sx, depth=c*x+f*y+i*z;
          const shade=clamp(1.012-.004*(y+3)-.003*(x+1),.87,1.045);
          const r=(color>>16)*shade, green=(color>>8&255)*shade, blue=(color&255)*shade;
          for (let n=0;n<offsets.length;n++) {
            const idx=base+offsets[n], dist=depth+depths[n];
            if (dist<zbuf[idx]) continue;
            zbuf[idx]=dist;
            const at=idx*4, l=lights[n];
            rgba[at]=r*l;rgba[at+1]=green*l;rgba[at+2]=blue*l;rgba[at+3]=255;
          }
        }
      }
      const blink=t%5.8;
      const lid=max(0,1-abs(blink-2.43)/.2,1-abs(blink-4.7)/.14,1-abs(blink-5)/.1);
      const happy=mood==='happy';
      const excited=joy>.35;
      draw(model.body);
      // An anticipatory round mouth, a laugh, then a lingering little smile.
      const mouth = excited ? (giggle>-.68?'wide':'grin') : joy>0 ? (ending?'smile':'o')
        : mood==='dizzy' ? 'o' : happy ? (lid>.4 || sway>.45?'smile':'soft')
        : look || blink>3.3 && blink<4.28 ? 'soft':'neutral';
      const fineDraw=(name,x=0,y=0,z=0)=>draw(model.face[name],x,y,z,0,true);
      if (excited) fineDraw('laugh',0,.29*giggle);
      else if (lid>.43) fineDraw('blink');
      else if (lid>.02) fineDraw('squint');
      else {
        fineDraw('rim');
        const gx=look ? look.x : blink>1.14 && blink<2.44 ? -.78 : blink>3.06 && blink<4.58 ? .74 : .16;
        const gy=look ? look.y : -.18+.17*sin(t*1.2);
        fineDraw('pupil',gx*.48,gy*.42,.12*abs(gx)+.1*gy);
      }
      fineDraw(mouth);
      if (joy || look || happy) fineDraw('blush',0,excited?-.28:0);
      for (const s of [-1,1]) {
        draw(model.foot,s*8.2,14.6-.68*joy,3.8+joy*6);
        draw(model.hand,s*(15.5-joy*5.3),3.6+.48*breath*s-joy*(4+.75*giggle),
          6.7+joy*5.7,s*(.115+.045*sway+.23*joy));
      }
      if (!joy && !happy) fineDraw(mood==='sweat'?'drop':'alert',14.1,-13+.38*breath,5.9);
      // Dark silhouette and a fine occlusion line at overlaps (paws, feet).
      for (let y=3;y<side-3;y++) for (let x=3;x<side-3;x++) {
        const idx=y*side+x, at=idx*4;
        if (zbuf[idx]===-Infinity) {
          if (max(zbuf[idx-2],zbuf[idx+2],zbuf[idx-side*2],zbuf[idx+side*2])>-Infinity) {
            rgba[at]=66;rgba[at+1]=43;rgba[at+2]=50;rgba[at+3]=245;
          }
        } else if (max(zbuf[idx-1],zbuf[idx+1],zbuf[idx-side],zbuf[idx+side])-zbuf[idx]>2.5) {
          rgba[at]*=.85;rgba[at+1]*=.70;rgba[at+2]*=.58;
        }
      }
      ctx.putImageData(frame,0,0);
      for (const [x,y,k,color] of [[27,77,0,'#ffc063'],[317,235,2,'#ffafcc'],[43,277,4,'#7addcd'],[242,23,5,'#ffda7c']]) {
        const r=round(5+3*sin(t*2.6+k));
        ctx.fillStyle=color;ctx.fillRect(x-r,y-2,2*r+1,5);ctx.fillRect(x-2,y-r,5,2*r+1);
        ctx.fillStyle='#fffdd2';ctx.fillRect(x-2,y-2,5,5);
      }
    };
  }

  window.TokenLensBeadEgg = {
    thumbnail(canvas) { artist(canvas)(0,-.28,.14,0,'happy'); },
    mount(canvas, mood, still) {
      const paint = artist(canvas);
      const born = performance.now();
      const stage = canvas.closest('.tl-cat-stage');
      let gaze = null;
      function follow(ev) {
        if (still || drag || ev.pointerType==='touch') return;
        const rect=canvas.getBoundingClientRect();
        if (!rect.width) return;
        gaze={ x:clamp((ev.clientX-rect.left)/rect.width*2-1,-1,1),
          y:clamp((ev.clientY-rect.top)/rect.height*2-.69,-1,1) };
      }
      function relax() { gaze=null; }
      stage.addEventListener('pointermove',follow);
      stage.addEventListener('pointerleave',relax);
      let yaw = -.31, pitch = .14, drag, frame, reset, hold = 0, last = 0, laugh = -Infinity;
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
          yaw += ((gaze ? .35*gaze.x : -.16+.24*sin(t*1.18-.7))-yaw)*ease;
          pitch += ((gaze ? .12+.19*gaze.y : .135+.04*sin(t*2.4))-pitch)*ease;
        }
        const joy = still ? (elapsed<.85 ? 1 : 0) : Math.max(0,Math.min(1,elapsed*2.55,(1.95-elapsed)*1.35));
        paint(t,yaw,pitch,joy,mood,gaze,elapsed>1);
      }
      const refresh = () => { if (!frame) frame=requestAnimationFrame(update); };
      document.addEventListener('visibilitychange', refresh);
      refresh();
      return {
        start() { relax(); drag={yaw,pitch}; },
        move(dx,dy) {
          if (!drag) return;
          yaw=drag.yaw+dx*.025; pitch=Math.max(-.72,Math.min(.72,drag.pitch+dy*.012)); refresh();
        },
        end() { drag=null; yaw=Math.atan2(sin(yaw),cos(yaw)); hold=performance.now()+1100; refresh(); },
        poke() {
          laugh=performance.now(); hold=0; refresh();
          if (still) { clearTimeout(reset); reset=setTimeout(refresh,880); }
        },
        destroy() {
          clearTimeout(reset); cancelAnimationFrame(frame);
          stage.removeEventListener('pointermove',follow);
          stage.removeEventListener('pointerleave',relax);
          document.removeEventListener('visibilitychange',refresh);
        },
      };
    },
  };
})();
