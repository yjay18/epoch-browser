/*
 * Paradox — one continuous eight-act journey (Act I: Impossible Architecture, Act II: Cosmic Light & Glass,
 * Act III: Living Sketchbook, Act IV: Impossible Clockwork, Act V: Fractal Cathedral, Act VI: Shadow play, Act VII: Pop-up book, Act VIII: Plotter lines) with eight
 * signature in-world handovers:
 *   1 -> 2  Dive into an architectural lantern whose refractive glass aperture opens into the cosmic light world.
 *   2 -> 3  The sky gathers into the bead of ink on the sketchbook pen.
 *   3 -> 4  A compass-drawn technical gear study ignites along its ink lines into solid brushed brass clockwork.
 *   4 -> 5  The watch wheel becomes a rose window as the lens pulls into the nave.
 *   5 -> 6  The inked nave is a shadow cast by pointed paper hoops.
 *   6 -> 7  The paper room opens into a miniature book.
 *   7 -> 8  The plotter lifts a star chart off the book’s last page.
 *   8 -> 1  A pen scan draws the tower under the eclipse.
 *
 * Outside an inter-act handover, only the active act renders directly to screen with zero extra overhead.
 * During a handover, both acts render into adaptive-budget offscreen targets with clean GL state resets between
 * them and combine through a dedicated physical handover shader. Exposes backward-compatible `pose()` and
 * `trace()` hooks for hidden shots, 4K timing, and video recording harnesses.
 */
(function () {
  'use strict';
  const { clamp, lerp, createRng } = DotViz.util;
  const PI = Math.PI;

  const HEAD = '#version 300 es\nprecision highp float;\nin vec2 v_uv;\nout vec4 o;\n';

  // The actual instance array in I forms the blades. Put the refracting
  // crystal just inside their inner edges, behind the travelling masonry.
  const HO_1TO2_FS = HEAD + `
uniform sampler2D uA, uB;
uniform vec2 uRes;
uniform float uP, uKick;
uniform vec3 uGate, uPal0, uPal2;
void main(){
  vec4 scene=texture(uA,v_uv);
  if(uP<=.22||uGate.x==0.){o=vec4(scene.rgb,1.);return;}
  if(uP>=.95){o=vec4(texture(uB,v_uv).rgb,1.);return;}
  vec2 as=vec2(uRes.x/uRes.y,1.);
  vec2 q=(v_uv-.5)*as;
  float r=length(q),a=atan(q.y,q.x)-uGate.z;
  float R=uGate.x*smoothstep(.22,.476,uP);
  float aa=max(fwidth(r),.00065);
  float edge=r-R;
  float flange=max(aa,min(.134*R,.034*uGate.y/.095)*(1.-smoothstep(.76,.94,uP)));
  float form=smoothstep(.22,.41,uP);
  vec2 dir=q/max(r,.0001);
  // Only the ground bevel bends the light. The braid shares the optical
  // axis and apparent radius of this same opening.
  float inside=1.-smoothstep(-aa,aa,edge);
  float refract=exp(-abs(edge)*42.)*form;
  vec3 glass=texture(uB,v_uv+dir*refract*.021/as).rgb;
  float blade=cos(24.*a);
  float shine=pow(max(0.,cos(a*3.+uGate.z*6.)),12.);
  float mask=(1.-smoothstep(.68,1.+aa/.022,abs(edge)/max(aa,flange)))*form;
  float bevel=smoothstep(-flange,flange,edge);
  float engraving=1.-smoothstep(.1,.16,abs(fract(a*15.2788745)-.5));
  vec3 bronze=mix(vec3(.047,.018,.024),mix(uPal0,uPal2,.56),.33+.31*cos(6.28*bevel)+.06*blade);
  bronze+=vec3(.86,.62,.32)*(.64*shine+.075*engraving+.20*pow(.5+.5*blade,10.));
  bronze+=vec3(.86,.73,.60)*exp(-abs(edge+.58*flange)/aa);
  vec3 col=mix(scene.rgb,glass,inside);
  col=mix(col,bronze,mask);
  col+=vec3(.45,.24,.093)*form*exp(-abs(edge)*19.)*(.25+.75*shine+.17*uKick);
  // Keep the bevel under the stones as they close around the opening.
  col=mix(col,scene.rgb,scene.a*(1.-smoothstep(.37,.48,uP)));
  o=vec4(col,1.);
}`;

  // Back away from II through the curved surface of the ink. Its entire
  // world is still moving inside the drop. The ball shrinks onto the real
  // tip and is absorbed when the nib touches the first stroke.
  const HO_2TO3_FS = HEAD + `
uniform sampler2D uA, uB;
uniform vec2 uRes;
uniform float uP;
uniform vec3 uTip, uInk;

void main() {
  vec3 page=texture(uB,v_uv).rgb;
  if(uP>=.512) { o=vec4(page,1.); return; }
  vec2 asp=vec2(uRes.x/uRes.y,1.);
  float glass=smoothstep(.002,.25,uP);
  float seal=smoothstep(.245,.512,uP);
  float start=.525*length(asp);
  float bead=min(.264,.34*asp.x);
  float radius=mix(start,bead,smoothstep(.0,.295,uP));
  radius=mix(radius,max(.00025,uTip.z*.34),seal);
  float aa=.87/uRes.y;
  vec2 q=(v_uv-mix(vec2(.5),uTip.xy,glass))*asp;
  // Surface tension draws a short neck up the nib while the drop falls.
  vec2 axis=normalize(vec2(.85,.50));
  vec2 p=q/max(radius,.00025);
  float dev=dot(p,axis);
  float neck=smoothstep(.30,1.,dev);
  float drop=glass*(1.-seal);
  p-=axis*drop*(.17*neck*neck-.095);
  p.y+=drop*.06*p.x*p.x;
  float r=length(p);
  float edge=(r-1.)*radius;
  float ink=1.-smoothstep(-aa,aa,edge);
  float shadow=length((p+vec2(-.18,.34))*vec2(.91,1.27));
  page*=1.-glass*.33*exp(-shadow*shadow*.94);
  if(edge>aa) { o=vec4(page,1.); return; }

  float z=sqrt(max(0.,1.-r*r));
  vec3 n=normalize(vec3(p,max(.001,z)));
  float theta=-.45*glass-.53*seal+.63*glass*z;
  float c=cos(theta),s=sin(theta);
  vec2 uv=mat2(c,s,-s,c)*p*(.49-.14*z)*min(1.,asp.x);
  vec2 src=mix(v_uv,uv/asp+.5,glass);
  vec3 stars=texture(uA,src).rgb;
  float rim=1.-z;
  float density=glass*(.17+.55*rim+.16*seal);
  vec3 col=mix(stars,uInk*.31,density);
  vec3 light=normalize(vec3(-.44+.18*seal,.56,.78));
  vec3 reflection=reflect(vec3(0.,0.,-1.),n);
  float spec=pow(max(0.,dot(n,light)),86.);
  float window=smoothstep(.68,.74,reflection.y)*(1.-smoothstep(.06,.17,abs(reflection.x+.32*reflection.z+.39)));
  float curl=pow(max(0.,dot(normalize(vec3(.74,-.62,.31)),n)),13.);
  float glint=exp(-abs(r-.926)*86.)*(.06+.94*curl);
  vec3 linen=vec3(1.,.945,.84);
  col+=glass*(linen*(spec*.81+window*.33+rim*rim*.22)+vec3(1.,.52,.17)*(glint+.38*curl));
  col*=1.-.84*glass*smoothstep(.96,1.,r);
  o=vec4(mix(page,col,ink),1.);
}`;

  // Copper blooms along the registered drawing, winding outward from the
  // arbor. Keep the movement in front as the backing paper curls away.
  const HO_3TO4_FS = HEAD + `
uniform sampler2D uA, uB;
uniform vec2 uRes;
uniform float uP;
uniform vec3 uPaper;

void main() {
  vec4 metal = texture(uB, v_uv);
  if (uP >= .93) { o = vec4(metal.rgb, 1.); return; }
  vec3 paper = texture(uA, v_uv).rgb;
  vec2 q = v_uv - .5;
  float aspect = uRes.x/uRes.y;
  vec2 xy = q*vec2(aspect,1.)*max(1.,1.6/aspect);
  float aa = 1.5 / max(1., uRes.y);
  float r = length(xy);
  float heat = smoothstep(.01,.162,uP)*(1.-smoothstep(.162,.239,uP));
  paper *= 1.-heat*.33*exp(-r*14.);
  paper += heat*vec3(1.,.51,.092)*(exp(-r*92.)+.42*exp(-abs(xy.y)*664.-abs(xy.x)*27.));
  if (uP <= .12) { o = vec4(paper,1.); return; }
  float angle = atan(xy.y,xy.x+.000001);
  float facet = .004*cos(angle*16.+r*53.)+.005*sin(angle*5.-r*24.);
  float travel = mix(-.04,.636,smoothstep(.12,.638,uP));
  float front = travel-r-facet*smoothstep(.0,.09,r);

  // The actual texture mask includes the teeth and holes between the
  // meridians. The curling strip, never the metalwork, exposes its reverse.
  float p = smoothstep(.405,.93,uP);
  vec2 n = normalize(vec2(1.,-.31));
  float ordinate = dot(q,vec2(-n.y,n.x));
  float hinge = mix(.66,-.81,p) + sin(ordinate*4.5+.7)*(.049*sin(3.141593*p));
  float d = dot(q,n)-hinge;
  float radius = .112+.055*sin(3.141593*p);
  float free = smoothstep(radius-aa,radius+aa,d);
  float lift = smoothstep(.34,.72,uP);
  vec2 offset = vec2(-.021/aspect,.031) * lift;
  float shade = texture(uB,v_uv+offset*.32).a*.45 + texture(uB,v_uv+offset*.74).a*.32
              + texture(uB,v_uv+offset).a*.23;
  vec3 backing = paper*(1.-exp(-abs(d)*24.)*.15);
  if (d >= 0. && free < 1.) {
    float h = clamp(d/radius,0.,1.);
    float theta = asin(h);
    vec2 rolled = clamp(v_uv+n*(theta*radius-d),0.,1.);
    vec3 fibers = texture(uA,rolled).rgb;
    vec3 back = mix(uPaper*vec3(.82,.76,.67),max(fibers,uPaper*.83)*vec3(.98,.93,.83),.66);
    float bendLight = .84+.29*sin(theta*1.9)-.10*h*h;
    backing = mix(fibers*.85,back*bendLight,smoothstep(.10,.66,h));
    backing += vec3(.22,.18,.109)*exp(-abs(d-radius+.002)*460.);
  }
  backing *= 1.-shade*lift*.52;
  float shadow = exp(-max(d-radius,0.)*16.)*.60;
  vec3 ground = mix(backing,metal.rgb*(1.-shadow),free);

  float strike = smoothstep(-aa,aa+.003,front);
  float rim = exp(-abs(front)*121.)*(1.-smoothstep(.535,.626,uP));
  float copper = 1.-smoothstep(.0,.092,front);
  float ink = clamp(1.-dot(paper,vec3(.28,.55,.17)),0.,1.);
  vec3 alloy = metal.rgb*(1.+copper*vec3(.58,.13,-.41))
             + vec3(1.,.57,.14)*(copper*(.11+ink*.49)+rim*.87);
  ground += rim*(.04+ink*.63)*vec3(1.,.49,.12);
  o = vec4(mix(ground,alloy,metal.a*strike),1.);
}`;

  // Act IV's face-on wheel and Act V's pane share the center and rim.
  // Light separates the panes along the radial leads before the lens withdraws.
  const HO_4TO5_FS = HEAD + `
uniform sampler2D uA, uB;
uniform vec2 uRes;
uniform float uP, uWheelPhase, uWheelRadius;
void main() {
  vec3 metal=texture(uA,v_uv).rgb;
  if(uP<=.13) { o=vec4(metal,1.); return; }
  vec3 cathedral=texture(uB,v_uv).rgb;
  if(uP>=.52) { o=vec4(cathedral,1.); return; }
  vec2 aspect=vec2(uRes.x/uRes.y,1.);
  vec2 q=(v_uv-.5)*aspect/uWheelRadius;
  float r=length(q);
  const float sector=.7853981634;
  float angle=uWheelPhase+.18;
  float gear=smoothstep(.135,.470,uP);
  float carved=smoothstep(.48,.97,gear);
  // Clockwise movement of the metal and the glazing uses the same
  // shortest arc as the live rose. The ruby stays at the exact centre.
  float delta=mod(angle+sector,.7853981634)-.3926990817;
  float spin=delta*carved;
  vec2 m=mat2(cos(spin),sin(spin),-sin(spin),cos(spin))*q;
  float a=atan(m.y,m.x+.000001)-angle;
  float fold=abs(mod(a,sector)-.5*sector);
  vec2 petal=vec2(cos(fold),sin(fold))*r;
  float fill=smoothstep(.146,.402,uP);
  float cell=length((petal-vec2(.686,0.))*vec2(1.,1.61-.61*fill));
  float rim=cell-.253*fill;
  float opening=1.-smoothstep(-.009,.010,rim);
  float hub=1.-smoothstep(-.008,.009,r-.341*smoothstep(.146,.328,uP));
  float activation=smoothstep(.146,.20,uP);
  float arc=abs(sin(a*2.));
  float bridge=smoothstep(.385,.466,uP);
  float spoke=(1.-smoothstep(.049,.073,arc*r))*smoothstep(.10,.18,r)*(1.-smoothstep(.79,.896,r));
  // Gold surrounds grow along the paths of the receding wheel teeth.
  float petals=max(opening,hub)*activation;
  float lead=1.-smoothstep(-.014,.016,r-.93*smoothstep(.28,.413,uP));
  lead*=1.-spoke*(1.-bridge);
  float sweep=smoothstep(.32,.517,uP);
  float limit=.81+(length(aspect)*.5/uWheelRadius+.17-.81)*sweep;
  float jamb=r+.076*cos(a*8.)-limit;
  float stone=(1.-smoothstep(-.026,.018,jamb))*smoothstep(.32,.40,uP);
  float gasket=exp(-abs(rim)*139.)*activation*(1.-bridge);
  float bevel=exp(-abs(jamb)*54.)*sin(sweep*3.14159);
  // Keep the outer casing square to the face until the stone takes it.
  vec2 offset=mix(m,q,smoothstep(.84,1.10,r));
  offset/=1.+.26*sweep*smoothstep(.79,1.08,r);
  metal=texture(uA,.5+offset*uWheelRadius/aspect).rgb;
  vec3 color=mix(metal,cathedral,max(petals,max(lead,stone)));
  color+=vec3(.62,.313,.088)*(gasket+.74*bevel);
  o=vec4(clamp(color,0.,1.),1.);
}`;

  const PAPER_HANDOFF = HEAD + `
uniform sampler2D uA, uB;
uniform vec2 uRes, uTexel;
uniform float uP;
uniform vec3 uPaper, uInk, uSun;
float hash(vec2 p) {
  vec3 q=fract(vec3(p.xyx)*.1031);
  q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
float wet(vec2 p) {
  vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
}
float lum(vec3 c) { return dot(c,vec3(.23,.66,.11)); }
`;
  // VI registers the nave directly onto the receiving wall. VII projects
  // VI's light on the flyleaf and the moving cuts. Both resolve just once.
  const HO_RECEIVER_FS = HEAD + `
uniform sampler2D uB;
void main(){ o=texture(uB,v_uv); }`;
  const HO_8TO1_FS = PAPER_HANDOFF + `
uniform mat3 uBed;
uniform vec3 uPlate; // half height, centre, rail on the bed
void main() {
  if(uP<.045) { o=vec4(texture(uA,v_uv).rgb,1); return; }
  if(uP>=.975) { o=vec4(texture(uB,v_uv).rgb,1); return; }
  vec4 desk=texture(uA,v_uv);
  vec3 ray=uBed*vec3(v_uv*2.-1.,1.);
  vec2 bed=ray.xy/max(.001,ray.z);
  vec2 as=vec2(uRes.x/uRes.y,1.);
  vec2 q=(bed-vec2(0.,uPlate.y))/(2.*uPlate.x);
  vec2 uv=.5+q/as;
  vec2 edge=(.5-abs(uv-.5))*as;
  float border=min(edge.x,edge.y);
  float aa=max(.0004,.6*fwidth(border));
  float behind=uPlate.z-bed.y;
  float printed=smoothstep(.002,.021,behind)*desk.a;
  vec2 frequency=clamp(fwidth(mat2(68.,62.,-63.,71.)*q),0.,1.);
  if(printed<=0. || border < -aa) { o=vec4(desk.rgb,1); return; }
  vec4 tower=texture(uB,uv);
  vec2 dx=vec2(uTexel.x,0.),dy=vec2(0.,uTexel.y);
  vec4 a=texture(uB,uv-dx), b=texture(uB,uv+dx);
  vec4 c=texture(uB,uv-dy), d=texture(uB,uv+dy);
  float outline=clamp(length(vec2(a.a-b.a,c.a-d.a)),0.,1.);
  float facet=length(vec2(lum(a.rgb-b.rgb),lum(c.rgb-d.rgb)));
  float tone=1.-smoothstep(.2,.94,lum(tower.rgb));
  float tooth=wet(q*190.);
  // Two screens of engraved strokes. Fade the frequency, not the outline,
  // when the print is too small to resolve the individual incisions.
  vec2 lines=mat2(68.,62.,-63.,71.)*q+.24*tooth;
  vec2 hatch=mix(smoothstep(vec2(.38),vec2(.65),abs(fract(lines)-.5)*2.),vec2(.47),frequency);
  float shade=.04+.16*tone+.48*hatch.x*tone+.27*hatch.y*tone*tone;
  float pressure=max(outline*.83,tower.a*clamp(shade+facet*1.94,0.,.94));
  vec3 ink=mix(vec3(.067,.10,.17),vec3(.39,.11,.053),smoothstep(.48,.91,tower.r-tower.b+.30));
  vec3 etch=mix(desk.rgb,ink,pressure);
  vec2 toSun=q-(uSun.xy-.5)*as;
  float r=length(toSun);
  float line=abs(r-uSun.z);
  float rim=1.-smoothstep(.0008,.0018+aa,line);
  float corona=1.-smoothstep(.001,.0035+aa,abs(r-1.24*uSun.z));
  float disc=1.-smoothstep(uSun.z-aa,uSun.z+aa,r);
  float rule=1.-smoothstep(.0006,.0014+aa,abs(border-.011));
  etch=mix(etch,ink,max(.88*disc,.35*rule));
  etch=mix(etch,vec3(.82,.37,.11),max(rim,corona*.65));
  // Amber light on the wet edge follows the brass carriage. Colour then
  // develops outwards from the printed eclipse, below the same silhouette.
  etch+=vec3(.19,.084,.013)*exp(-abs(behind-.038)*42.);
  float fire=smoothstep(.405,.95,uP);
  float reach=length((.5+abs(uSun.xy-.5))*as);
  // Expose the sky at a different rate from each lifted face. Only the
  // surface pigment changes here. Geometry and lighting come from Act I.
  float tide=.63*r/reach+.21*(1.-uv.y)+.11*wet(q*3.4)+.04*wet(q*16.)+.01*tooth;
  float sky=tide+(.45-fire*1.52);
  float front=mix(sky,.24+.12*tone+.04*r-fire,clamp(tower.a+outline,0.,1.));
  float width=mix(.43,.079,tower.a);
  float develop=1.-smoothstep(-.05,width,front);
  float foil=exp(-abs(front)*36.)*smoothstep(.405,.5,uP)*(1.-smoothstep(.81,.95,uP));
  vec3 colour=mix(etch,tower.rgb,develop);
  float light=sin(3.14159*fire);
  colour+=vec3(.31,.18,.068)*foil*pressure;
  colour+=vec3(.22,.10,.045)*light*exp(-line*11.)*(1.-disc);
  float coverage=smoothstep(-aa,aa,border);
  // At normal incidence the print is the frame. Include the last half
  // texel so there is no seam along the outer pixels as the orbit resumes.
  o=vec4(mix(desk.rgb,colour,printed*max(coverage,smoothstep(.75,.78,uP))),1.);
}`;

  function makeProgram(G, src) {
    const gl = G.gl, p = G.createFullscreenProgram(src), u = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) {
      const info = gl.getActiveUniform(p, i);
      u[info.name.replace(/\[0\]$/, '')] = gl.getUniformLocation(p, info.name);
    }
    return { p, u };
  }

  function resetGL(gl) {
    if (typeof DotVizGL !== 'undefined' && DotVizGL.resetState) DotVizGL.resetState();
    gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.depthFunc(gl.LEQUAL);
  }

  const ORDER = ['act1', 'act2', 'act3', 'act4', 'act5', 'act6', 'act7', 'act8'];
  const HO_KINDS = ORDER.map((id, i) => id.slice(3) + 'to' + ORDER[(i + 1) % ORDER.length].slice(3));
  const HO_BUDGET = { full: 1.60e6, home: 0.90e6, mini: 0.35e6, tile: 0.18e6 };

  DotViz.register({
    id: 'paradox',
    name: 'Paradox',
    description: 'One continuous eight-act journey through impossible architecture, cosmic light and glass, living sketchbook, impossible clockwork, fractal cathedral, shadow play, and a pop-up book.',
    kind: 'gl',
    accent: '255,179,107',
    settings: [
      { key: 'pace', label: 'Pace', type: 'range', min: 0.5, max: 2, step: 0.1, default: 1 },
      { key: 'shadows', label: 'Shadows', type: 'toggle', default: true },
    ],
    create(ctx) {
      const G = ctx.gl, gl = G.gl;
      const actsNs = DotViz._paradoxActs || {};
      if (ORDER.some((id) => !actsNs[id])) throw new Error('All Paradox acts must load before the journey.');

      // Deterministic per-act context proxies sharing live getters (mode, quality, palette, settings, etc.).
      const rootSeed = Math.floor(ctx.rand() * 4294967295);
      function makeSubCtx(tag) {
        const subRand = createRng('paradox-join:' + tag + ':' + rootSeed);
        return {
          canvas: ctx.canvas,
          c: ctx.c,
          ctx2d: ctx.ctx2d,
          gl: ctx.gl,
          get mode() { return ctx.mode; },
          get quality() { return ctx.quality; },
          get palette() { return ctx.palette; },
          get intensity() { return ctx.intensity; },
          response: ctx.response,
          get frameMs() { return ctx.frameMs; },
          get sprites() { return ctx.sprites; },
          get lyrics() { return ctx.lyrics; },
          get lyricsChanged() { return ctx.lyricsChanged; },
          get settings() { return ctx.settings; },
          rand: subRand,
          createCanvas: ctx.createCanvas,
        };
      }

      // Start with just the requested act. Every act has its own seed, so
      // entering via the gallery gives the same scene as the long journey.
      const acts = new Array(ORDER.length);
      let sized = false, scale = 1;
      function actAt(i) {
        if (acts[i]) return acts[i];
        const id = ORDER[i], act = actsNs[id].create(makeSubCtx(id));
        if (sized) act.resize(W, H, scale);
        acts[i] = act;
        return act;
      }

      const hoProgs = {}, hoSources = {
        '1to2': HO_1TO2_FS, '2to3': HO_2TO3_FS, '3to4': HO_3TO4_FS,
        '4to5': HO_4TO5_FS, '5to6': HO_RECEIVER_FS, '6to7': HO_RECEIVER_FS,
        '7to8': HEAD + `
uniform sampler2D uA,uB;uniform float uP;
void main(){
 // The book and the incoming chart agree at every pixel from .59 to .61.
 o=vec4(uP<.60?texture(uA,v_uv).rgb:texture(uB,v_uv).rgb,1.);
}`,
        '8to1': HO_8TO1_FS,
      };
      const joinProgram = kind => hoProgs[kind] ||= makeProgram(G, hoSources[kind]);
      let copyHandoff;
      const copyProgram = () => copyHandoff ||= makeProgram(G, HEAD + `
uniform sampler2D uImage;
void main() { o = texture(uImage, v_uv); }`);

      // Adaptive-budget offscreen handover targets (allocated lazily on first handover).
      let hoA = null, hoB = null, hoComposite = null;
      let W = 2, H = 2, hoW = 2, hoH = 2, lastQ = '';
      function computeHoSize(kind) {
        const q = ctx.quality;
        const cap = HO_BUDGET[q] || HO_BUDGET.full;
        const cathedralCap = W * H > 3.2e6 ? (kind === '5to6' ? 0.28e6 : kind === '8to1' ? 0.35e6 : 0.51e6) : 0.68e6;
        const budget = kind === '4to5' || kind === '5to6' || kind === '6to7' || kind === '7to8' || kind === '8to1' ? Math.min(cap, cathedralCap) : cap;
        const sc = Math.min(1, Math.sqrt(budget / Math.max(1, W * H)));
        hoW = Math.max(2, Math.round(W * sc));
        hoH = Math.max(2, Math.round(H * sc));
        lastQ = q;
      }
      function ensureHoTargets(kind = ho?.kind) {
        computeHoSize(kind);
        if (!hoA) {
          hoA = G.createTarget(hoW, hoH, { type: 'byte' });
          hoB = G.createTarget(hoW, hoH, { type: 'byte' });
        } else {
          hoA.resize(hoW, hoH);
          hoB.resize(hoW, hoH);
        }
      }

      // Palette colour helpers matching Act III's archival paper & India ink across palettes.
      const pal = {
        id: '',
        p0: [1, 0.42, 0.1], p1: [1, 0.7, 0.42], p2: [0.95, 0.94, 0.91],
        paper: [0.91, 0.88, 0.82], ink: [0.09, 0.08, 0.07],
      };
      function syncPalette() {
        const p = ctx.palette;
        if (p.id === pal.id) return;
        pal.id = p.id;
        const c0 = p.rgb[0].map((v) => v / 255);
        const c1 = p.rgb[1].map((v) => v / 255);
        const c2 = p.rgb[2].map((v) => v / 255);
        const bg = p.bgRgb.map((v) => v / 255);
        const warmPaper = p.id === 'ice' ? [0.89, 0.91, 0.93] : p.id === 'mono' ? [0.89, 0.88, 0.86] : [0.92, 0.89, 0.83];
        for (let i = 0; i < 3; i++) {
          pal.p0[i] = c0[i]; pal.p1[i] = c1[i]; pal.p2[i] = c2[i];
          pal.paper[i] = clamp(lerp(warmPaper[i], c2[i], 0.22), 0.78, 0.93);
          pal.ink[i] = clamp(bg[i] * 0.45 + 0.045, 0.04, 0.14);
        }
      }

      const reviewClock = new URLSearchParams(location.hash.slice(1));
      const fixedReview = new URLSearchParams(location.search).get('shots') === '1' && reviewClock.has('t');
      const override = Number(reviewClock.get('acts'));
      const reviewBeats = fixedReview && Number.isFinite(override) && override > 0 ? Math.max(4, override) : 0;

      // ---- Journey state
      let curAct = 0, lyricAct = 0, lyricId = null, lyricsActive = false;
      function drawLyrics(audio,t) {
        const enabled = ctx.lyrics?.enabled && (ctx.mode === 'full' || ctx.mode === 'alone');
        if (!enabled && !lyricsActive) return;
        const id = ctx.lyrics?.line?.id;
        if (enabled && (!lyricsActive || id !== lyricId || ctx.lyrics?.mode !== 'synced')) {
          const next = ho ? ho.to : curAct;
          if (next !== lyricAct) acts[lyricAct]?.drawLyrics(audio,t,W,H,true);
          lyricAct = next;
        }
        lyricId = id;
        lyricsActive = enabled;
        acts[lyricAct].drawLyrics(audio,t,W,H);
      }
      let actBeats = 0;        // beats elapsed in the current act
      let ho = null;           // active handover: { from, to, kind, beats, dur, p, startT, posed }
      let posed = false;       // true when locked by pose()
      let lastBarPhase = 0;
      let totalBeats = 0;
      let kickE = 0;
      const handoffLog = [];

      // Use separate idle turns for the shader and the incoming act, well
      // before the exit cue. A manual jump never waits for a queued callback.
      let warming = null, warmFailed = false;
      function cancelWarmup() {
        if (warming != null) cancelIdleCallback(warming);
        warming = null;
      }
      function warmNext(i) {
        const kind = HO_KINDS[i], next = (i + 1) % acts.length;
        if (warming != null || warmFailed || (hoProgs[kind] && acts[next]) || fixedReview ||
            typeof requestIdleCallback !== 'function' || document.hidden) return;
        warming = requestIdleCallback(() => {
          warming = null;
          if (i !== curAct || posed || ho || document.hidden || gl.isContextLost()) return;
          try {
            if (!hoProgs[kind]) joinProgram(kind);
            else actAt(next);
          } catch {
            // Avoid retrying a failed allocation every frame. The actual
            // transition still uses the normal draw and context-loss path.
            warmFailed = true;
          }
        }, { timeout: 2000 });
      }

      function startHandoff(fromIdx, tNow, home) {
        cancelWarmup();
        const toIdx = (fromIdx + 1) % acts.length;
        const kind = HO_KINDS[fromIdx];
        const dur = home ? 16 : 12; // 6 s @ 120 BPM (8 s in calm home mode)
        actAt(toIdx).prepareHandoff?.(kind, 'in');
        if (acts[fromIdx].prepareHandoff) acts[fromIdx].prepareHandoff(kind, 'out');
        ho = { from: fromIdx, to: toIdx, kind, beats: 0, dur, p: 0, startT: tNow, posed: false };
        handoffLog.push({ t: +tNow.toFixed(2), end: -1, kind: 'handoff-' + kind, a: 'act' + (fromIdx + 1), b: 'act' + (toIdx + 1), held: false, beats: dur });
      }

      function renderHandoffPass(kind, p, t, outgoing, arrival) {
        const prog = joinProgram(kind);
        const u = prog.u;
        // Resolve the moving tracery and light edges at the source scale before the UHD copy.
        const buffered = W * H > 3.2e6 && (
          (kind === '4to5' && p > .13 && p < .52) ||
          (kind === '8to1' && p > .045 && p < .975)
        );
        if (buffered) {
          if (!hoComposite) hoComposite = G.createTarget(hoW, hoH, { type: 'byte' });
          else hoComposite.resize(hoW, hoH);
          hoComposite.bind();
        } else {
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          gl.viewport(0, 0, W, H);
        }
        gl.useProgram(prog.p);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, hoA.texture); gl.uniform1i(u.uA, 0);
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, hoB.texture); gl.uniform1i(u.uB, 1);
        gl.uniform2f(u.uRes, W, H);
        if (u.uTexel) gl.uniform2f(u.uTexel, 1 / hoW, 1 / hoH);
        gl.uniform1f(u.uP, clamp(p));
        gl.uniform1f(u.uTime, t % 1000);
        gl.uniform1f(u.uKick, kickE);
        if (u.uWheelPhase) gl.uniform1f(u.uWheelPhase, outgoing ?? 0);
        if (u.uWheelRadius) gl.uniform1f(u.uWheelRadius, DotViz._paradoxMovement.escapeRadius);
        if (u.uGate) gl.uniform3f(u.uGate, outgoing?.radius || 0, outgoing?.width || 0, outgoing?.turn || 0);
        if (u.uPal0) gl.uniform3fv(u.uPal0, pal.p0);
        if (u.uPal1) gl.uniform3fv(u.uPal1, pal.p1);
        if (u.uPal2) gl.uniform3fv(u.uPal2, pal.p2);
        if (u.uSun) gl.uniform3fv(u.uSun, arrival || [.155, .70, .065]);
        if (u.uTip) gl.uniform3fv(u.uTip, arrival || [.5, .5, .008]);
        if (u.uBed && outgoing) {
          gl.uniformMatrix3fv(u.uBed, false, outgoing.matrix);
          gl.uniform3f(u.uPlate, outgoing.half, outgoing.centre, outgoing.rail);
        }
        if (u.uPaper) gl.uniform3fv(u.uPaper, pal.paper);
        if (u.uInk) gl.uniform3fv(u.uInk, pal.ink);
        G.drawFullscreen();
        if (buffered) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          gl.viewport(0, 0, W, H);
          const copy = copyProgram();
          gl.useProgram(copy.p);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, hoComposite.texture);
          gl.uniform1i(copy.u.uImage, 0);
          G.drawFullscreen();
        }
      }

      return {
        resize(w, h, dpr) {
          W = w; H = h; scale = dpr; sized = true;
          for (const a of acts) a?.resize(w, h, dpr);
          if (hoA) ensureHoTargets();
        },

        // Backward-compatible pose hook:
        //  - Act I poses `{ a: 'stairs', ... }` (no `act`, no `handoff`) -> Act I directly
        //  - Explicit act poses `{ act: 1 | 2 | 3 | 4 | 5 | 6 | 7, ... }` -> that act directly
        //  - Handover poses `{ handoff: '1to2' | '2to3' | '3to4' | '4to5' | '5to6' | '6to7' | '7to8' | '8to1', p: 0..1, outPose?, inPose? }`
        //  - `null` -> release pose lock
        pose(spec) {
          cancelWarmup();
          if (!spec) {
            posed = false;
            ho = null;
            for (const a of acts) a?.pose?.(null);
            return;
          }
          if (spec.handoff) {
            const idx = HO_KINDS.indexOf(spec.handoff);
            const fromIdx = idx >= 0 ? idx : 0;
            const toIdx = (fromIdx + 1) % acts.length;
            const kind = HO_KINDS[fromIdx];
            posed = true;
            curAct = fromIdx;
            actAt(fromIdx);
            actAt(toIdx);
            // Seek through the same entry points as a live join, including when
            // the capture page reuses an Act VI instance from a previous pose.
            if (kind === '5to6' || kind === '6to7' || kind === '7to8' || kind === '8to1') {
              acts[fromIdx].prepareHandoff?.(kind, 'out');
              acts[toIdx].prepareHandoff?.(kind, 'in');
            }
            if (spec.outPose && acts[fromIdx].pose) acts[fromIdx].pose(spec.outPose);
            else if (fromIdx === 0) acts[0].pose({ a: 'cathedral', at: 10 });
            else if (fromIdx === 1) acts[1].pose({ a: 'knot', k: 0, f: 0.45 });
            else if (fromIdx === 2) acts[2].pose({ a: 'gears', at: 12, lift: 0.0 });
            else if (fromIdx === 3) acts[3].pose({ a: 'return', at: 1.5 });
            else if (fromIdx === 4) acts[4].pose({ a: 'night', p: 1 });
            else if (fromIdx === 5) acts[5].pose({ a: 'night', p: 1 });

            if (spec.inPose && acts[toIdx].pose) acts[toIdx].pose(spec.inPose);
            else if (toIdx === 0) acts[0].pose({ a: 'stairs', at: 14, shadow: true });
            else if (toIdx === 1) acts[1].pose({ a: 'knot', k: 0, f: 0.35 });
            else if (toIdx === 2) acts[2].pose({ a: 'stairs', at: 0, lift: 0.10 });
            else if (toIdx === 3) acts[3].pose({ a: 'orrery', at: 1.0 });
            else if (toIdx === 4) acts[4].pose({ a: 'dawn', p: 0 });
            else if (toIdx === 5) acts[5].pose({ a: 'lamp', p: 0 });

            ho = { from: fromIdx, to: toIdx, kind, beats: 0, dur: 12, p: spec.p == null ? 0.5 : clamp(spec.p), startT: 0, posed: true };
            return;
          }
          const actNum = spec.act != null ? clamp(Math.round(spec.act), 1, acts.length) : 1;
          posed = true;
          ho = null;
          curAct = actNum - 1;
          actAt(curAct).pose?.(spec);
        },

        // Toolbar "Act" menu: leave any handover and start act n from its entry.
        jump(n) {
          cancelWarmup();
          const i = clamp(Math.round(n), 1, acts.length) - 1;
          posed = false; ho = null; curAct = i; actBeats = 0;
          actAt(i).pose?.(null);
          if (i > 0 && acts[i].prepareHandoff) acts[i].prepareHandoff(HO_KINDS[i - 1], 'in');
        },

        // Combined morph & handover trace for recording & continuity metrics.
        trace() {
          const all = handoffLog.slice();
          for (let i = 0; i < acts.length; i++) {
            const tr = acts[i]?.trace?.() || [];
            for (const item of tr) all.push(item);
          }
          all.sort((a, b) => a.t - b.t);
          return all;
        },

        get stats() {
          return {
            act: curAct + 1,
            handoff: ho ? ho.kind : null,
            hoP: ho ? +ho.p.toFixed(3) : 0,
            hoW, hoH, W, H,
            handoffs: handoffLog.slice(),
            ...(ORDER[curAct]==='act8'?{plotter:acts[curAct].stats}:{}),
            ...(ORDER[curAct]==='act7'?{book:acts[curAct].stats}:{}),
            ...(ORDER[curAct]==='act6'?{shadow:acts[curAct].stats}:{}),
          };
        },

        frame(audio, t, dt) {
          syncPalette();
          actAt(curAct);
          if (hoA && ctx.quality !== lastQ) ensureHoTargets();

          const home = ctx.mode === 'home';
          const pace = clamp((ctx.settings && ctx.settings.pace) || 1, 0.5, 2);
          const bpm = audio.bpm > 0 ? clamp(audio.bpm, 60, 190) : 100;
          const db = dt * (bpm / 60);
          totalBeats += db;
          const barEdge = audio.bpm > 0
            ? audio.barPhase < lastBarPhase - 0.5
            : Math.floor(totalBeats / 4) !== Math.floor((totalBeats - db) / 4);
          lastBarPhase = audio.barPhase;

          if (audio.kick && audio.kick.hit) kickE = Math.max(kickE, 0.6 + 0.4 * audio.kick.strength);
          kickE *= Math.exp(-dt * 7.5);

          const targetBeats = (fixedReview ? reviewBeats || (home ? 128 : 72) : home ? 480 : 360) / pace;

          // ---- inter-act journey scheduler (skipped when frozen by pose())
          let suppressMorph = false;
          let prepareExit = null;
          if (!posed) {
            if (ho) {
              ho.beats += db;
              ho.p = clamp(ho.beats / ho.dur);
              if (ho.p >= 1) {
                if (handoffLog.length) handoffLog[handoffLog.length - 1].end = +t.toFixed(2);
                curAct = ho.to;
                actBeats = 0;
                ho = null;
              }
            } else {
              actBeats += db;
              // The review clock advances through the short cut. Live shows explore an
              // entire song per act before the separate bar-aligned handover.
              const nextHoKind = HO_KINDS[curAct];
              if (actBeats >= targetBeats - 64) warmNext(curAct);
              if (actBeats >= targetBeats - 24) prepareExit = nextHoKind;
              if (actBeats >= targetBeats - 12) suppressMorph = true;
              const activeMorph = acts[curAct].isMorphing ? acts[curAct].isMorphing() : false;
              const exitReady = acts[curAct].isReadyForExit ? acts[curAct].isReadyForExit(nextHoKind) : true;
              if (actBeats >= targetBeats && !activeMorph && ((exitReady && (barEdge || actBeats >= targetBeats + 12)) || actBeats >= targetBeats + 20)) {
                startHandoff(curAct, t, home);
              }
            }
          }

          // ---- outside a handover: only the active act runs, straight to screen (zero overhead!)
          if (!ho) {
            acts[curAct].frame(audio, t, dt, { outFbo: null, outW: W, outH: H, journeyLyrics: true,
              suppressMorph, prepareExit, remainingBeats: Math.max(0, targetBeats - actBeats), durationBeats: targetBeats, barEdge });
            drawLyrics(audio,t);
            return;
          }

          // ---- during a handover: render outgoing -> hoA, reset GL, incoming -> hoB, reset GL, composite -> screen
          ensureHoTargets();
          const p = clamp(ho.p);

          resetGL(gl);
          const passA = ho.kind === '3to4' ? p < .93 : ho.kind === '7to8' ? p < .60 : ho.kind === '2to3' ? p < .512 : ho.kind === '4to5' ? p < .52 : ho.kind === '5to6' ? p < .595 : ho.kind === '6to7' ? p < .84 : ho.kind !== '8to1' || p < .975;
          const passB = ho.kind === '4to5' ? p > .13 : ho.kind !== '8to1' || p >= .045;
          if(ho.kind==='7to8'){
            acts[ho.to].frame(audio,t,dt,{outFbo:hoB.fbo,outW:hoW,outH:hoH,journeyLyrics:true,handoff:{kind:ho.kind,role:'in',p}});
            resetGL(gl);
          }
          const outgoing = passA ? acts[ho.from].frame(audio, t, dt, {
            outFbo: hoA.fbo, outW: hoW, outH: hoH, journeyLyrics: true, suppressMorph: true,
            handoff: { kind: ho.kind, role: 'out', p, source:ho.kind==='7to8'?hoB.texture:null },
          }) : undefined;

          resetGL(gl);
          const arrival = passB && ho.kind!=='7to8' ? acts[ho.to].frame(audio, t, dt, {
            outFbo: hoB.fbo, outW: hoW, outH: hoH, journeyLyrics: true, suppressMorph: true,
            handoff: { kind: ho.kind, role: 'in', p, wheelPhase: ho.kind === '4to5' ? outgoing : undefined,
              aperture: ho.kind === '1to2' ? outgoing?.radius : undefined,
              source: (ho.kind === '5to6' || ho.kind === '6to7') && passA ? hoA.texture : null },
          }) : undefined;

          resetGL(gl);
          renderHandoffPass(ho.kind, p, t, outgoing, arrival);
          drawLyrics(audio,t);
        },

        dispose() {
          cancelWarmup();
          for (const a of acts) if (a && a.dispose) a.dispose();
          if (hoA) { hoA.dispose(); hoA = null; }
          if (hoB) { hoB.dispose(); hoB = null; }
          if (hoComposite) { hoComposite.dispose(); hoComposite = null; }
        },
      };
    },
  });
})();
