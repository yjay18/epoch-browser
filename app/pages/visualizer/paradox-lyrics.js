// Paradox lyric materials share the line atlas and timing with Ink. The projection and lighting
// below belong to each act. Coordinates use viewport height so rings stay circular at any aspect.
(function (root) {
  const sources = {
    2: `p.y += .24; p.x -= .19*p.y; p.y *= 1.48;
        p.y += .002*sin(p.x*24.+clock*2.);`,
    3: `p.y += .29; p.y -= .028*p.x;`,
    4: `p.y += .06; float r=length(p); float a=atan(p.x,-p.y);
        p=vec2(.34*a + .012*sin(clock*.65),.34-r);`,
    5: `p.y += .21; p.y -= .06*cos(p.x*4.);`,
    7: `p.y += .30; p.y -= .02*p.x;`,
    8: `p.y += .27; p.y -= .045*p.x;`,
    6: `// Intersect the actual lamp-to-surface ray with a cutout halfway to the paper.
        vec2 anchor=hook>0 ? vec2(.27,.64) : vec2(.275,.35);
        vec2 n=(anchor-.5)*vec2(layoutData.x,1.);
        vec3 aim=normalize(forward*lens+right*n.x+up*n.y);
        float distanceToPaper=texture(depthMap,anchor).a*20.;
        vec3 target=eye+aim*distanceToPaper;
        vec3 card=mix(lamp,target,.5);
        vec3 ray=normalize(forward*lens+right*p.x+up*p.y);
        vec3 hit=eye+ray*(texture(depthMap,pos+.5).a*20.);
        vec3 beam=hit-lamp;
        float denom=dot(beam,forward);
        if(abs(denom)<.0001)discard;
        float along=dot(card-lamp,forward)/denom;
        if(along<=0.||along>=1.)discard;
        vec3 cut=lamp+beam*along-card;
        p=vec2(dot(cut,right),dot(cut,up))*1.13*lens/max(.1,distanceToPaper*.5);`
  };
  const lighting = {
    2: `float spectral=texture(atlas,uv+vec2(.0018,0)).r;
        color=mix(vec3(.32,.68,.82),vec3(.99,.99,.87),lit)*ink
          +vec3(.55,.21,.08)*spectral+vec3(.07,.58,.84)*halo;
        alpha=max(ink,max(spectral,halo*.65));`,
    3: `float grain=fract(sin(dot(floor(gl_FragCoord.xy),vec2(17.3,53.1)))*4178.);
        color=mix(vec3(.26,.22,.20),vec3(.045,.065,.09),lit)*(.78+.22*grain);
        alpha=max(ink,halo*.23)*mix(.60,1.,lit); `,
    4: `float bevel=texture(atlas,uv+vec2(.0006,.002)).r;
        color=mix(vec3(.78,.57,.28),vec3(1.,.89,.59),lit);
        color=mix(color,vec3(1.,.15,.12),flash*.76);
        color*=.62+.38*bevel; alpha=max(ink,halo*.25);`,
    5: `vec2 pane=uv*vec2(68.,17.); pane.x+=floor(pane.y)*.45;
        vec2 edge=min(fract(pane),1.-fract(pane));
        vec3 jewel=mix(vec3(.19,.81,1.),vec3(1.,.31,.53),.5+.5*sin(floor(pane.x)*2.1+floor(pane.y)));
        color=mix(jewel,vec3(1.,.91,.54),lit*.68)*(.63+.37*smoothstep(.01,.09,min(edge.x,edge.y)));
        alpha=max(ink,halo*.48);`,
    6: `float hatch=smoothstep(.08,.38,fract((gl_FragCoord.x+gl_FragCoord.y*.7)*.21));
        color=mix(vec3(.29,.22,.18),vec3(.085,.062,.054),lit);
        alpha=max(ink*(.72+.28*hatch),halo*.44);`,
    7: `float grain=fract(sin(dot(floor(gl_FragCoord.xy),vec2(12.9,78.2)))*43758.5);
        color=mix(vec3(.31,.25,.21),vec3(.12,.08,.07),lit)*(.84+.16*grain);
        alpha=max(ink,halo*.2)*mix(.62,1.,lit);`,
    8: `color=mix(vec3(.105,.075,.061),vec3(.74,.19,.09),lit);
        alpha=max(ink,halo*.18)*mix(.7,1.,lit);`
  };
  function create(ctx, act) {
    const G=ctx.gl, gl=G.gl;
    let state, program, u;
    function draw(slot,t,w,h,hook) {
      const age=t-slot.born, leave=state.prev===slot ? 1-(t-slot.died)/.48 : 1;
      if (leave<=0) return;
      const hookAge=t-state.hookAt;
      if (hook && (slot.hookIdx<0 || hookAge<0 || hookAge>1.15 || state.lit[slot.hookIdx]<0)) return;
      gl.uniform4f(u.layout,w/h,(slot.chorus?1.18:1)*Math.min(.94,w/h*.92),Math.min(1,age/.28,leave),t);
      gl.uniform1f(u.retired,1-leave);
      gl.uniform1i(u.hook,hook?slot.hookIdx+1:0);
      if(hook) gl.uniform4fv(u.box,slot.boxes.subarray(slot.hookIdx*4,slot.hookIdx*4+4));
      if (act===3) {
        let x=-1,y=0;
        if(!hook && state.cur===slot){
          for(let i=slot.n-1;i>=0;i--){
            const elapsed=state.lit[i];
            if(elapsed<0)continue;
            const b=i*4;
            x=slot.boxes[b]+slot.boxes[b+2]*Math.min(1,elapsed*2.7);
            y=slot.boxes[b+1]+slot.boxes[b+3]*(.32+.08*Math.sin(elapsed*36));
            break;
          }
        }
        gl.uniform2f(u.nib,x,y);
      }
      gl.bindTexture(gl.TEXTURE_2D,textures[slot.slot]);
      G.drawFullscreen();
    }
    const textures=[];
    function frame(audio,t,w,h,suspended = false) {
      if (suspended || !ctx.lyrics?.enabled || (ctx.mode!=='full' && ctx.mode!=='alone')) {
        if(state?.on) state.step(audio,t,true);
        return;
      }
      if (!state) {
        if (!root.DotVizLyricB) return;
        state=root.DotVizLyricB.create(ctx,{width:1536,height:384,family:'Georgia, serif',weight:700,style:act===3?'italic':'',maxSize:.37});
        program=G.createProgram(`#version 300 es
        out vec2 pos; void main(){vec2 v=vec2((gl_VertexID<<1)&2,gl_VertexID&2);pos=v-.5;gl_Position=vec4(2.*v-1.,0.,1.);}`,
        `#version 300 es
        precision highp float; in vec2 pos; out vec4 o;
        ${act===6?'uniform sampler2D depthMap; uniform vec3 eye,forward,right,up,lamp; uniform float lens;':''}
        uniform sampler2D atlas; uniform vec4 layoutData,box; uniform int hook; uniform float sung[16],strength; uniform vec2 nib; uniform float retired;
        void main(){float clock=layoutData.w;vec2 p=pos*vec2(layoutData.x,1.);
        p.y-=retired*.14;
        ${sources[act]}
        vec2 uv=p/vec2(layoutData.y,layoutData.y*.25)+.5;
        ${act===3?`if(hook==0 && nib.x>=0.){
          vec2 n=(uv-nib)*vec2(4.,1.);
          n=mat2(.91,-.41,.41,.91)*n;
          float width=min(n.y*.39,.024);
          if(n.y>0. && n.y<.14 && abs(n.x)<width){
            float slit=1.-smoothstep(.0008,.0028,abs(n.x));
            vec3 gold=mix(vec3(.30,.19,.09),vec3(.87,.75,.49),clamp(n.x/width+.5,0.,1.));
            o=vec4(mix(gold,vec3(.09,.07,.07),slit),layoutData.z); return;
          }
        }`:''}
        if(hook>0){vec2 q=${act===6?'p':act===5?'pos*vec2(layoutData.x,1.)-vec2(0.,.17)':'pos*vec2(layoutData.x,1.)-vec2(0.,.09)'};
          uv=box.xy+box.zw*.5+q/${act===5?'vec2(.36/max(box.z,.01),.09/max(box.z,.01))':'vec2(1.95,.49)'};
          ${act===5?`float r=length(q),angle=atan(q.y,q.x);
          float petals=abs(cos(6.*angle));
          float lead=min(abs(r-.21),min(abs(r-.183),abs(r-.06-.12*petals)));
          if(r<.215){
            vec3 glass=mix(vec3(.12,.20,.43),vec3(.69,.17,.19),petals);
            glass=mix(vec3(.64,.48,.27),glass,smoothstep(.001,.004,lead));
            vec2 safeUV=clamp(uv,box.xy,box.xy+box.zw);
            float glyph=texture(atlas,safeUV).r*float(all(equal(safeUV,uv)));
            o=vec4(mix(glass,vec3(1.,.91,.64),glyph),layoutData.z*(.68+.32*glyph));return;
          }`:''}
          if(any(lessThan(uv,box.xy))||any(greaterThan(uv,box.xy+box.zw)))discard;}
        if(any(lessThan(uv,vec2(0)))||any(greaterThanEqual(uv,vec2(1))))discard;
        vec3 s=texture(atlas,uv).rgb; int i=int(round(s.g*255./15.))-1;
        if(i<0||i>15||(hook>0&&hook!=i+1))discard;
        float ink=s.r,halo=s.b,lit=step(0.,sung[i]),flash=lit*exp(-max(0.,sung[i])*4.)*strength;
        vec3 color;float alpha;${lighting[act]}
        o=vec4(color,alpha*layoutData.z);}`);
        u={};for(const key of ['layoutData','box','hook','atlas','sung','strength','retired','nib','depthMap','eye','forward','right','up','lamp','lens'])u[key]=gl.getUniformLocation(program,key);
        u.layout=u.layoutData;
        textures.push(G.createTexture(),G.createTexture());
      }
      if (act===6 && !frame.camera) return;
      state.step(audio,t);
      if(!state.cur&&!state.prev)return;
      gl.activeTexture(gl.TEXTURE0);
      if(state.changed){
        gl.bindTexture(gl.TEXTURE_2D,textures[state.cur.slot]);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,true);
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,state.canvases[state.cur.slot]);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
      }
      gl.disable(gl.DEPTH_TEST);gl.disable(gl.CULL_FACE);
      gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(program);gl.uniform1i(u.atlas,0);gl.uniform1fv(u.sung,state.lit);
      gl.uniform1f(u.strength,Math.min(1,ctx.intensity));
      if(act===6){
        const c=frame.camera;
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D,c.depth);gl.uniform1i(u.depthMap,1);
        gl.activeTexture(gl.TEXTURE0);
        gl.uniform3fv(u.eye,c.eye);gl.uniform3fv(u.forward,c.forward);gl.uniform3fv(u.right,c.right);
        gl.uniform3fv(u.up,c.up);gl.uniform3fv(u.lamp,c.lamp,0,3);gl.uniform1f(u.lens,c.lens);
      }
      if(state.prev)draw(state.prev,t,w,h,false);
      if(state.cur){draw(state.cur,t,w,h,false);draw(state.cur,t,w,h,true);}
      gl.disable(gl.BLEND);
    }
    return frame;
  }
  root.DotVizParadoxLyrics={create};
})(globalThis);
