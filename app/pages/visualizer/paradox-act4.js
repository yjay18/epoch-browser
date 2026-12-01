/* Paradox IV — Impossible clockwork. All five arrangements share one movement. */
(() => {
  'use strict';
  const TAU = 2 * Math.PI;
  const { sin, cos, PI } = Math;
  const clamp = x => Math.max(0, Math.min(1, x));
  const mix = (a, b, x) => a + (b - a) * x;
  const ease = x => x * x * (3 - 2 * x);
  const chapters = ['orrery', 'escapement', 'tourbillon', 'odd-train', 'dial'];
  const editions = {
    dot: [[0.78, 0.49, 0.23], [0.61, 0.025, 0.11], [0.057, 0.14, 0.33]],
    mono: [[0.62, 0.65, 0.69], [0.046, 0.05, 0.063], [0.22, 0.25, 0.29]],
    ember: [[0.81, 0.44, 0.33], [0.44, 0.018, 0.055], [0.23, 0.055, 0.085]],
    ice: [[0.68, 0.73, 0.79], [0.05, 0.23, 0.73], [0.04, 0.24, 0.43]],
    neon: [[0.18, 0.19, 0.22], [0.1, 0.85, 0.46], [0.06, 0.36, 0.39]],
  };

  const vertex = `#version 300 es
    layout(location=0) in vec3 point;
    layout(location=1) in vec3 normal;
    layout(location=2) in float bevel;
    uniform mat3 object, camera;
    uniform vec3 center, size;
    uniform vec2 projection;
    uniform float rise;
    out vec3 local, pos, n;
    out float edge;
    void main() {
      local = point;
      vec3 shaped = point;
      shaped.z += rise * smoothstep(.78,.89,length(point.xy)) *
        (fract(atan(point.y,point.x)/6.2831853+.005)-.5);
      pos = camera * (object * (shaped * size) + center);
      n = camera * object * (normal / size);
      edge = bevel;
      float w = 1.0 - pos.z * .092;
      gl_Position = vec4(pos.xy * projection, -pos.z * .24, w);
    }`;
  const metal = `#version 300 es
    precision highp float;
    in vec3 local, pos, n;
    in float edge;
    uniform mat3 basis;
    uniform vec3 color;
    uniform float finish, kick, dim;
    out vec4 pixel;
    float box(vec3 r, vec3 aim, vec3 width) {
      vec3 d = (r - normalize(aim)) / width;
      return exp(-dot(d,d));
    }
    void main() {
      vec3 N = normalize(n);
      vec3 V = normalize(vec3(0,0,10.87)-pos);
      vec3 R = reflect(-V,N);
      float radius = length(local.xy);
      float grain = radius;
      vec3 T = basis * vec3(-local.y,local.x,.0001);
      if (finish == 1.) { grain = local.x; T = basis[1]; }
      if (finish == 5.) {
        grain += .011 * cos(atan(local.y,local.x)*32. + radius*90.);
      }
      float frequency = finish == 1. ? 320. : 710.;
      float brushing = sin(grain*frequency) * exp(-pow(fwidth(grain)*frequency,2.));
      vec3 side = T - N*dot(T,N);
      side /= max(length(side),.0001);
      vec3 stretched = normalize(R - side * dot(R,side)*.49);
      R = normalize(mix(stretched,R,edge));
      float key = box(R,vec3(-.44,.55,.72),vec3(.62,.27,.54));
      float strip = box(R,vec3(.63,-.52,.62),vec3(.24,.62,.44));
      float fill = box(R,vec3(.08,.98,.18),vec3(.71,.34,.61));
      float diffuse = max(dot(N,normalize(vec3(-.6,.7,1.))),0.);
      float rim = pow(1.-abs(dot(N,V)),3.);
      vec3 c = color * (.19 + diffuse*.39 + key*.51 + strip*.43 + fill*.44);
      c *= (1. + brushing*.13) * clamp(.82+pos.z*.16,.51,1.2);
      c += edge * (key+strip+fill) * vec3(.90,.77,.61)*.57;
      if (finish == 2.) c += color * (.42 + kick*.83) + (key+strip)*.22 + rim*.1;
      if (finish == 3.) c = c*.49 + rim*.26 + key*.10;
      if (finish == 4.) c = color * (.63 + diffuse*.43);
      if (finish == 5.) c *= 1. + brushing*.27;
      pixel = vec4(sqrt(clamp(c*dim,0.,1.)),finish == 3. ? .42 + rim*.46 : clamp(.52+pos.z*.20,.05,.95));
    }`;
  const slate = `#version 300 es
    precision highp float;
    in vec2 v_uv;
    uniform vec3 bg;
    out vec4 pixel;
    void main() {
      vec2 uv = (v_uv-.5)*vec2(1.6,1.);
      float grain = fract(sin(dot(mod(gl_FragCoord.xy,127.),vec2(12.9898,78.233)))*43758.5453);
      pixel = vec4((bg+vec3(.022,.026,.034))*(.36+.64*exp(-dot(uv,uv)*3.))
                   + (grain-.5)*.011,.52);
    }`;
  const lens = `#version 300 es
    precision highp float;
    in vec2 v_uv;
    uniform sampler2D scene;
    uniform vec2 texel;
    uniform float focus;
    out vec4 pixel;
    void main() {
      vec4 c = texture(scene,v_uv);
      float r = min(3.2,abs(c.a-focus)*8.);
      vec3 soft = vec3(0);
      vec3 glow = vec3(0);
      for (int i=0; i<6; i++) {
        float a = float(i)*1.04719755;
        vec2 d = vec2(cos(a),sin(a))*texel;
        soft += texture(scene,v_uv+d*r).rgb;
        glow += max(texture(scene,v_uv+d*3.).rgb-.86,0.);
      }
      pixel = vec4(mix(c.rgb,soft/6.,smoothstep(.45,2.,r)*.78)+glow*.043,1);
    }`;

  function rotation(x, y, z) {
    const a=cos(x), b=sin(x), c=cos(y), d=sin(y), e=cos(z), f=sin(z);
    return [c*e,c*f,-d,b*d*e-a*f,b*d*f+a*e,b*c,a*d*e+b*f,a*d*f-b*e,a*c];
  }
  function multiply(a, b) {
    return b.map((_, i) => {
      const row = i % 3, col = i - row;
      return a[row]*b[col] + a[row+3]*b[col+1] + a[row+6]*b[col+2];
    });
  }

  function buildMeshes(G) {
    const gl = G.gl;
    let data = [];
    function tri(a,b,c,edge) {
      const u=b.map((v,i)=>v-a[i]), v=c.map((n,i)=>n-a[i]);
      const n=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
      const length = Math.hypot(...n) || 1;
      const normal = n.map(value => value / length);
      for (const point of [a,b,c]) data.push(...point,...normal,edge);
    }
    function quad(a,b,c,d,edge) {
      tri(a,b,c,edge);
      tri(a,c,d,edge);
    }
    function band(outer, inner, depth, bevel, closed = true) {
      const cross = (a,b) => {
        const point = (r,z) => [mix(a[0],b[0],r),mix(a[1],b[1],r),mix(a[2]||0,b[2]||0,r)+z];
        return [
          point(bevel,depth),point(1-bevel,depth),point(1,depth*.62),point(1,-depth*.62),
          point(1-bevel,-depth),point(bevel,-depth),point(0,-depth*.62),point(0,depth*.62),
        ];
      };
      for (let i=0; i<outer.length-(closed?0:1); i++) {
        const j=(i+1)%outer.length;
        const a=cross(outer[i],inner[i]), b=cross(outer[j],inner[j]);
        for(let k=0;k<8;k++) {
          const l=(k+1)%8;
          quad(a[k],b[k],b[l],a[l],k%2);
        }
        if (!closed && (i===0 || j===outer.length-1)) {
          const cap = i===0 ? a : b.slice().reverse();
          for(let k=1;k<7;k++) tri(cap[0],cap[k+1],cap[k],1);
        }
      }
    }
    const polar = (r,a,z=0) => [r*cos(a),r*sin(a),z];
    function ring(ro,ri,depth,start=0,arc=TAU,segments=144) {
      const steps=Array.from({length:segments+(arc<TAU?1:0)},(_,i)=>start+arc*i/segments);
      band(steps.map(a=>polar(ro,a)),steps.map(a=>polar(ri,a)),depth,.15,arc===TAU);
    }
    function bar(x,y,width,length,angle,depth,z=0) {
      const points = [[-1,-1],[1,-1],[1,1],[-1,1]].map(([u,v])=>[
        x + u*length*.5*cos(angle)-v*width*.5*sin(angle),
        y + u*length*.5*sin(angle)+v*width*.5*cos(angle),z,
      ]);
      band(points,points.map(([px,py,pz])=>[mix(px,x,.91),mix(py,y,.91),pz]),depth,.09);
      quad(...points.map(([px,py,pz])=>[mix(px,x,.91),mix(py,y,.91),pz+depth]),0);
    }
    function upload() {
      const vao=G.createVertexArray(), buffer=G.createBuffer();
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
      gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(data),gl.STATIC_DRAW);
      for (let i=0;i<3;i++) {
        gl.enableVertexAttribArray(i);
        gl.vertexAttribPointer(i,i===2?1:3,gl.FLOAT,false,28,i*12);
      }
      const mesh={vao,count:data.length/7};
      data=[];
      return mesh;
    }
    function gear(teeth) {
      const outer=[], inner=[];
      const profile=[[0,.935],[.16,.935],[.29,.971],[.39,1.027],[.61,1.027],[.71,.971],[.84,.935]];
      for(let i=0;i<teeth;i++) {
        for(const [offset,r] of profile) {
          const a=TAU*(i+offset)/teeth;
          outer.push(polar(r,a));
          inner.push(polar(.79,a));
        }
      }
      band(outer,inner,.065,.09);
      ring(.26,.12,.087,0,TAU,64);
      for(let i=0;i<5;i++) {
        const a=i*TAU/5;
        bar(.51*cos(a),.51*sin(a),.085,.61,a,.045);
      }
      return upload();
    }
    function spring(turns) {
      const a=[],b=[];
      for(let i=0;i<=turns*70;i++){
        const angle=i*TAU/70, radius=mix(.17,.91,i/(turns*70));
        a.push(polar(radius+.008,angle));
        b.push(polar(radius-.008,angle));
      }
      band(a,b,.017,.19,false);
      return upload();
    }
    const wheels = [gear(44), gear(28), gear(28), gear(36), gear(28)];
    ring(1,.86,.036); const hoop=upload();
    ring(1,.96,.027); const wire=upload();
    ring(1,.68,.055,-1.03,2.06,78); const arc=upload();
    for(let i=0;i<=64;i++) {
      const a=mix(-.99,.99,i/64), l=i%8===0?.178:i%4===0?.112:.06;
      bar((.968-l/2)*cos(a),(.968-l/2)*sin(a),i%8===0?.009:.0045,l,a,.001,.057);
    }
    const ticks=upload();
    ring(1,.2,.05); const bridge=upload();
    ring(1,.005,.041); const plate=upload();
    ring(.99,.06,.12,0,TAU,32); const setting=upload();
    for (const side of [-1,1]) {
      ring(1,.08,.11,side===1?.13:PI+.13,PI-.26,30);
    }
    const screw=upload();
    for(let i=0;i<40;i++) {
      const a=i*TAU/40, b=(i+1)*TAU/40, c=(a+b)/2;
      for(const s of [-1,1]) {
        const points=[polar(1,a,0),polar(1,b,0),polar(.67,c,.55*s)];
        tri(...(s===1?points:points.reverse()),1);
      }
      tri(polar(.67,a,.55),polar(.67,b,.55),[0,0,.68],0);
    }
    const jewel=upload();
    bar(.47,0,.085,1.13,0,.034); const hand=upload();
    bar(.46,0,.035,1,0,.021); const arm=upload();
    ring(1,.92,.05);
    for(let i=0;i<3;i++) {
      const a=i*TAU/3;
      bar(.51*cos(a),.51*sin(a),.08,.91,a,.028);
    }
    const balance=upload();
    return { wheels,hoop,wire,arc,ticks,bridge,plate,setting,screw,jewel,hand,arm,balance,spring:spring(12) };
  }

  // Group slots preserve each part's identity during a rearrangement.
  const orbit = (r,a,z=0) => [r*cos(a),r*sin(a),z];
  function arrangement(chapter, bar, beat) {
    const glide = .075*sin(bar*1.1);
    const ring = [
      [0,0,-.64,.18,.39,0,2.56],
      [0,0,-.22,-.48,.61,0,2.20],
      [0,0,.06,.68,-.58,0,1.90],
    ];
    const gears = [
      [0,.48,.06,0,0,0,.92],[-1.40,.61,-.02,0,0,0,.59],[1.41,.63,-.05,0,0,0,.59],
      [-.67,-.74,-.27,0,0,0,.76],[.69,-.69,-.28,0,0,0,.59],
    ];
    const balances = [[-1.58,-.34,.73,0,.17,0,.68],[1.57,-.29,.72,0,-.19,0,.68]];
    const arcs = [[-1.17,-.03,.22,0,.13,PI,1.55],[1.17,.03,.24,0,-.14,0,1.55]];
    const dial = [0,0,-.72,0,0,0,.85];
    if (chapter === 'escapement') {
      gears[0]=[.02,.41,.69,.1,-.12,0,1.49];
      gears[1]=[-1.97,.44,-.17,0,0,0,.64];
      balances[0]=[-.90,-.92,.94,0,.24,0,.84];
      balances[1]=[1.57,-.68,.17,0,-.2,0,.82];
      ring[0][6]=2.33;
      ring[2][4]=-1.03;
    }
    if (chapter === 'tourbillon') {
      ring.forEach((g,i) => {
        g[2]=0;
        g[3]=[.42,1.18,-.83][i]+sin(bar*.63+i)*.51;
        g[4]=[.17,-.67,.66][i]+cos(bar*.52+i)*.57;
        g[6]=2.48-i*.40;
      });
      balances[0]=[-.25,.04,1.04,.5,.38,0,.87];
      balances[1]=[.48,-.41,-.44,-.5,.4,0,.68];
      gears.forEach((g,i) => { g[0]*=.76; g[1]*=.86; g[2]-=.41; g[6]*=.78+i*.025; });
    }
    if (chapter === 'odd-train') {
      gears.forEach((g,i) => {
        const here=orbit(1.46,PI*.5+i*TAU/5,.16);
        g.splice(0,7,...here,0,0,i*TAU/5,.91);
      });
      ring.forEach((g,i)=>{g[2]=-.34-i*.16; g[3]=.1+i*.24; g[4]=-.09+i*.18;});
      balances[0]=[-.39,-.12,.68,0,0,0,.40];
      balances[1]=[.40,.13,.61,0,0,0,.39];
    }
    if (chapter === 'dial') {
      dial.splice(0,7,0,0,.49,0,0,0,2.10);
      ring.forEach((g,i)=>{g[2]=.44-i*.15;g[3]=glide;g[4]=glide;g[6]=2.42-i*.16;});
      balances[0]=[-.82,-.51,.63,0,0,0,.53];
      balances[1]=[.82,-.51,.63,0,0,0,.53];
      arcs[0]=[-.37,0,.60,0,0,PI,1.92];
      arcs[1]=[.37,0,.60,0,0,0,1.92];
      gears.forEach(g=>{g[2]-=.60;});
    }
    ring[2][3]+=glide;
    const planets=Array.from({length:3},(_,i) => {
      const a=i*TAU/3+bar*.28+.10*sin(beat*PI*.5+i);
      const radius=chapter==='dial'?.86:1.04+i*.28;
      return [...orbit(radius,a,.35+i*.13),0,0,a,.13+i*.026];
    });
    return {ring,gears,balances,arcs,dial,planets};
  }

  function interpolate(a,b,p,tr,index) {
    const q=ease(p);
    const lift=sin(PI*p);
    const g=a.map((v,i)=>mix(v,b[i],q));
    if (tr==='explode') g[2]+=lift*((index%4)-1.5)*.57;
    if (tr==='roll') {
      g[0]+=lift*(a[1]-b[1])*.28;
      g[1]-=lift*(a[0]-b[0])*.28;
      g[5]+=lift*(index%2 ? 1 : -1)*1.6;
    }
    if (tr==='spring') {
      g[0]*=1+.22*lift;
      g[1]*=1+.22*lift;
      g[3]+=lift*.58*(index%2 ? 1 : -1);
    }
    return g;
  }

  (DotViz._paradoxActs = DotViz._paradoxActs || {}).act4 = {
    create(ctx) {
      const G=ctx.gl, gl=G.gl;
      const meshes=buildMeshes(G);
      function program(p,names) {
        return {p,u:Object.fromEntries(names.map(name=>[name,gl.getUniformLocation(p,name)]))};
      }
      const surface=program(G.createProgram(vertex,metal),[
        'object','camera','projection','basis','center','size','color','finish','kick','dim','rise',
      ]);
      const backdrop=program(G.createFullscreenProgram(slate),['bg']);
      const post=program(G.createFullscreenProgram(lens),['scene','texel','focus']);
      const target=G.createTarget(2,2,{type:'byte'});
      const msaa=G.createFramebuffer(), color=G.createRenderbuffer(), depth=G.createRenderbuffer();
      const samples=Math.min(4,gl.getParameter(gl.MAX_SAMPLES));
      const stats={rw:2,rh:2};
      const morphs=[];
      let width=2,height=2, pose=null, current='orrery', transition=null, lastBar=-1;
      let release=-Infinity, buildStart=null, phaseOffset=0, lastPhase=0, lastRate=1;
      let barEpoch=0, priorBarPhase=null;
      let kick=0, snare=0, hat=0;
      const dark=[.022,.032,.054], ivory=[.83,.78,.62], silver=[.63,.66,.72];
      function buffers(w,h) {
        if(w===stats.rw && h===stats.rh) return;
        target.resize(w,h);
        gl.bindFramebuffer(gl.FRAMEBUFFER,msaa);
        for(const [buffer,format,attachment] of [
          [color,gl.RGBA8,gl.COLOR_ATTACHMENT0],[depth,gl.DEPTH_COMPONENT24,gl.DEPTH_ATTACHMENT],
        ]) {
          gl.bindRenderbuffer(gl.RENDERBUFFER,buffer);
          gl.renderbufferStorageMultisample(gl.RENDERBUFFER,samples,format,w,h);
          gl.framebufferRenderbuffer(gl.FRAMEBUFFER,attachment,gl.RENDERBUFFER,buffer);
        }
        gl.bindRenderbuffer(gl.RENDERBUFFER,null);
        stats.rw=w;
        stats.rh=h;
      }
      function start(b,tr,beat,t) {
        transition={a:current,b,tr,beat};
        morphs.push({a:current,b,kind:tr,t,beats:8,held:tr==='spring',end:-1});
        if(morphs.length>64) morphs.shift();
      }
      return {
        stats,
        resize(w,h) { width=w; height=h; },
        pose(spec) { pose=spec; },
        trace() { return morphs.slice(); },
        getMorphs() { return morphs.slice(); },
        isMorphing() { return Boolean(pose?.b || transition); },
        prepareHandoff() {},
        frame(audio,t,dt,opts={}) {
          const home=ctx.mode==='home', mini=ctx.mode==='mini'||ctx.quality==='tile';
          const outW=opts.outW||width, outH=opts.outH||height;
          const scale=Math.min(1,(mini?360:home?1100:1920)/outW);
          const w=Math.max(2,Math.round(outW*scale)), h=Math.max(2,Math.round(outH*scale));
          buffers(w,h);
          const section=audio.section;
          // The fixture only increments beatCount when it emits a beat event.
          // Unwrap barPhase so sparse percussion cannot make the train reverse.
          const phase=audio.barPhase ?? ((t*(audio.bpm||120)/240)%1);
          if(priorBarPhase!==null && phase<priorBarPhase-.5) barEpoch++;
          priorBarPhase=phase;
          const rawBeat=(barEpoch+phase)*4;
          const beat=pose?.at == null ? rawBeat : pose.at*(audio.bpm||120)/60;
          const bar=Math.floor(beat/4);
          if(section==='build') buildStart ??= beat;
          const tension=pose?.tension ?? (buildStart===null?0:clamp((beat-buildStart)/28));
          const rate=section==='drop'?2:section==='build'?(tension<.40?1:tension<.74?2:4):1;
          if(rate!==lastRate) phaseOffset+=(lastRate-rate)*beat;
          lastRate=rate;
          const tick=beat*rate+phaseOffset;
          const step=tick-Math.floor(tick);
          const strike=(1-Math.exp(-step*27))*(1+.36*Math.exp(-step*16)*sin(step*38));
          const impulseAge=audio.drop?0:Math.max(0,beat-release);
          const overrun=section==='drop'?.46*Math.exp(-impulseAge*.59):0;
          if(section!=='break') lastPhase=(Math.floor(tick)-1+strike+overrun)/44*TAU;
          kick=audio.kick?.hit ? audio.kick.strength : kick*Math.exp(-dt*13);
          snare=audio.snare?.hit ? audio.snare.strength : snare*Math.exp(-dt*8);
          hat=audio.hat?.hit ? audio.hat.strength : hat*Math.exp(-dt*22);
          if(!pose && !opts.suppressMorph) {
            if(audio.drop) {
              release=beat;
              start('tourbillon','spring',beat,t);
              buildStart=null;
            } else if(section!=='build' && buildStart!==null) {
              buildStart=null;
            }
            if(transition && beat-transition.beat>=8) {
              current=transition.b;
              morphs.at(-1).end=t;
              transition=null;
            }
            if(!transition && bar!==lastBar && bar>0 && bar%4===0 && section!=='build' && section!=='break') {
              const next=(chapters.indexOf(current)+1)%chapters.length;
              start(chapters[next],['flip','explode','explode','roll','flip'][next],beat,t);
            }
          }
          lastBar=bar;
          const motion=pose||(!opts.suppressMorph&&transition);
          const chapter=motion?.a||current, tr=motion?.tr;
          let progress=motion?.p ?? (motion?clamp((beat-motion.beat)/8):0);
          if(tr==='spring' && !pose) progress=clamp(progress+.045*Math.exp(-progress*4));
          const time=pose?.at??t;
          const movingBar=beat/4*(home?.59:1);
          const a=arrangement(chapter,movingBar,beat), b=motion?.b&&arrangement(motion.b,movingBar,beat);
          const editionsColors=editions[ctx.palette.id]||editions.dot;
          const [gold,ruby,blue]=editionsColors;
          const dialAmount=mix(Number(chapter==='dial'),Number((motion?.b||chapter)==='dial'),ease(progress));
          const escapeAmount=mix(Number(chapter==='escapement'),Number((motion?.b||chapter)==='escapement'),ease(progress));
          const dialColor=gold.map((component,i)=>mix(component,blue[i],dialAmount));
          const held=section==='build'?tension:0;
          const freedom=section==='drop'?Math.exp(-Math.max(0,beat-release)*.59):0;
          const shake=held*held*.009*sin(time*91);
          const flip=tr==='flip'?sin(PI*progress)*PI*.62:0;
          const camera=rotation(
            -.14+.21*sin(time*(home?.075:.12))+.15*freedom+shake,
            -.13+.27*sin(time*(home?.052:.09))+flip+shake,
            -.048+.07*cos(time*.09),
          );
          const zoom=(1+.115*held+.078*freedom+.022*cos(time*.31))*
            (chapter==='escapement'?1.04:1);
          const viewScale=zoom*Math.min(.355,.595*outH/outW);

          gl.bindFramebuffer(gl.FRAMEBUFFER,msaa);
          gl.viewport(0,0,w,h);
          gl.colorMask(true,true,true,true);
          gl.depthMask(true);
          gl.clearDepth(1);
          gl.clear(gl.DEPTH_BUFFER_BIT);
          gl.disable(gl.DEPTH_TEST);
          gl.disable(gl.BLEND);
          gl.disable(gl.CULL_FACE);
          gl.useProgram(backdrop.p);
          gl.uniform3fv(backdrop.u.bg,ctx.palette.bgRgb.map(v=>v/900));
          G.drawFullscreen();
          gl.enable(gl.DEPTH_TEST);
          gl.depthFunc(gl.LEQUAL);
          gl.useProgram(surface.p);
          const u=surface.u;
          gl.uniformMatrix3fv(u.camera,false,camera);
          gl.uniform2f(u.projection,viewScale,viewScale*outW/outH);
          gl.uniform1f(u.kick,Math.min(1,kick+freedom*.33+hat*.19));
          gl.uniform1f(u.dim,(home?.69:1)*(section==='break'?.63:1));
          const glass=[];
          function draw(mesh, group, rgb, finish=0, offset=[0,0,0], sizing=[1,1,1], turn=0, rise=0) {
            const [x,y,z,rx,ry,rz,r]=group;
            const orient=rotation(rx,ry,rz);
            const object=turn ? multiply(orient,rotation(0,0,turn)) : orient;
            const world=offset.map((_,i)=>r*(orient[i]*offset[0]+orient[i+3]*offset[1]+orient[i+6]*offset[2]));
            const center=[x+world[0],y+world[1],z+world[2]];
            const args=[mesh,object,center,sizing.map(s=>s*r),rgb,finish,rise];
            if(finish===3) glass.push(args);
            else render(...args);
          }
          function render(mesh,object,center,size,rgb,finish,rise) {
            gl.bindVertexArray(mesh.vao);
            gl.uniformMatrix3fv(u.object,false,object);
            gl.uniformMatrix3fv(u.basis,false,multiply(camera,object));
            gl.uniform3fv(u.center,center);
            gl.uniform3fv(u.size,size);
            gl.uniform3fv(u.color,rgb);
            gl.uniform1f(u.finish,finish);
            gl.uniform1f(u.rise,rise);
            gl.drawArrays(gl.TRIANGLES,0,mesh.count);
          }
          function group(key,i=0) {
            const first=key==='dial'?a.dial:a[key][i];
            return b ? interpolate(first,key==='dial'?b.dial:b[key][i],progress,tr,i) : first;
          }
          const dial=group('dial');
          draw(meshes.plate,dial,dialColor,5);
          draw(meshes.hoop,dial,gold,0,[0,0,.043]);
          draw(meshes.hand,dial,blue,0,[0,0,mix(-.11,.16,dialAmount)],[.73,1,1],-.024*beat);
          draw(meshes.hand,dial,silver,0,[0,0,mix(-.12,.20,dialAmount)],[.55,1.4,1],-.008*beat+.91);
          const moon=[dial[0],dial[1]-.32*dial[6],dial[2]+mix(-.20,.080,dialAmount),0,0,.016*beat,dial[6]*.245];
          draw(meshes.plate,moon,blue,5);
          draw(meshes.wire,moon,gold);
          draw(meshes.plate,moon,ivory,4,[-.34,.14,.08],[.36,.36,.25]);
          for(let i=0;i<5;i++) {
            draw(meshes.jewel,moon,gold,2,orbit(.61,i*2.39,.06),[.036,.036,.03]);
          }
          for(let i=0;i<3;i++) {
            const ring=group('ring',i);
            draw(meshes.hoop,ring,gold,0,[0,0,0],[1,1,1.1]);
            draw(meshes.wire,ring,silver,0,[0,0,.028],[.935,.935,.75]);
          }
          for(let i=0;i<5;i++) {
            const gear=group('gears',i);
            const count=[44,28,28,36,28][i];
            const trainAngle=(i%2===0?1:-1)*lastPhase*44/count;
            const turn=(home?.65:1)*trainAngle+PI/count*i;
            draw(meshes.wheels[i],gear,gold,0,[0,0,0],[1,1,1],turn,i===0?escapeAmount*.24:0);
            draw(meshes.setting,gear,gold,0,[0,0,.06],[.20,.20,1]);
            draw(meshes.screw,gear,blue,0,[0,0,.17],[.13,.13,.55],turn);
          }
          for(let i=0;i<2;i++) {
            const balance=group('balances',i);
            const swing=section==='break'&&i===1?0:sin(beat*PI+i*.47)*(.34+.59*(audio.level||0));
            const coil=1+swing*.062-held*.15;
            draw(meshes.bridge,balance,blue,3,[0,0,-.29],[1.27,1.27,1.35]);
            draw(meshes.wire,balance,gold,0,[0,0,-.25],[1.26,1.26,1]);
            draw(meshes.balance,balance,gold,0,[0,0,.062],[1,1,1],swing);
            if(!mini) draw(meshes.spring,balance,blue,0,[0,0,.029],[coil,coil,1],swing*.52);
            draw(meshes.setting,balance,silver,0,[0,0,.10],[.18,.18,.8]);
            draw(meshes.jewel,balance,ruby,2,[0,0,.18],[.115,.115,.13]);
            for(let j=0;j<4;j++) {
              const angle=(j+.37)*TAU/4;
              draw(meshes.screw,balance,gold,0,orbit(1.12,angle,-.22),[.092,.092,.52],angle);
            }

            const arc=group('arcs',i);
            draw(meshes.arc,arc,gold,0,[0,0,0],[1,1,1]);
            draw(meshes.arc,arc,ivory,4,[.014,0,.048],[.976,.976,.14]);
            if(!mini) draw(meshes.ticks,arc,dark,4,[.014,0,-.0002],[.976,.976,1]);
          }
          const hub=[0,-.06,.81,0,.09,0,1];
          draw(meshes.setting,hub,gold,0,[0,0,0],[.29,.29,.88]);
          draw(meshes.jewel,hub,ruby,2,[0,0,.116],[.215,.215,.30]);
          for(let i=0;i<3;i++){
            const planet=group('planets',i);
            const spin=planet[5];
            const radius=Math.hypot(planet[0],planet[1])*(1+freedom*.16);
            const angle=spin+freedom*.24*(i+1);
            const arm=[0,0,planet[2],0,0,angle,radius];
            draw(meshes.arm,arm,gold);
            const stone=[...orbit(radius,angle,planet[2]),0,.28,angle,planet[6]];
            draw(meshes.setting,stone,gold,0,[0,0,0],[1.16,1.16,.75]);
            draw(meshes.jewel,stone,[ivory,blue,ruby][i],2,[0,0,.12],[.91,.91,1]);
          }
          const gong=[0,-.42,-.45,0,0,0,2.18];
          draw(meshes.wire,gong,gold,0,[0,0,-.2],[1,1,.48]);
          draw(meshes.hand,[-.67,-1.07,.23,0,0,-1.6+snare*.47,.55],gold);
          draw(meshes.hand,[.67,-1.07,.23,0,0,-1.54-snare*.47,.55],blue);
          const click=-.7+.20*strike+.18*Math.exp(-Math.pow((step-.92)*23,2.))-.58*freedom;
          draw(meshes.hand,[.38,-.60,.53,0,0,click,.57],gold);
          draw(meshes.jewel,[.38,-.60,.53,0,0,click,.57],ruby,2,[.92,0,.03],[.12,.12,.12]);
          gl.enable(gl.BLEND);
          gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ZERO,gl.ONE);
          gl.depthMask(false);
          glass.sort((a,b)=>a[2][2]-b[2][2]);
          for(const args of glass) render(...args);
          gl.disable(gl.BLEND);
          gl.depthMask(true);
          gl.disable(gl.DEPTH_TEST);
          gl.bindFramebuffer(gl.READ_FRAMEBUFFER,msaa);
          gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,target.fbo);
          gl.blitFramebuffer(0,0,w,h,0,0,w,h,gl.COLOR_BUFFER_BIT,gl.NEAREST);
          gl.bindFramebuffer(gl.FRAMEBUFFER,opts.outFbo||null);
          gl.viewport(0,0,outW,outH);
          gl.useProgram(post.p);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D,target.texture);
          gl.uniform1i(post.u.scene,0);
          gl.uniform2f(post.u.texel,1/w,1/h);
          gl.uniform1f(post.u.focus,.55+.10*sin(time*.27));
          G.drawFullscreen();
          gl.bindTexture(gl.TEXTURE_2D,null);
        },
        dispose() { target.dispose(); },
      };
    },
  };
})();
