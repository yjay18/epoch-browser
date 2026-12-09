// Orthographic plotter. Each scan line is a graph in paper coordinates.
(function () {
  'use strict';
  const chapters=['last','ruling','relief','interference','triangle','lift','blank'];
  const cuts=[0,24,80,144,208,280,336,360];
  const clamp=x=>Math.max(0,Math.min(1,x));
  const ease=x=>{x=clamp(x);return x*x*(3-2*x);};
  function cue(beat,length){
    const b=Math.min(359.999999,Math.max(0,beat*360/length));
    const i=cuts.findIndex((v,j)=>j>0 && v>b)-1;
    return {i,p:(b-cuts[i])/(cuts[i+1]-cuts[i]),b};
  }
  function camera(b){
    const orbit=ease((b-142)/32)*(1-ease((b-252)/36));
    return {tilt:.075+.044*Math.sin(b*.027)+orbit*.085*Math.sin((b-144)*.042),
      zoom:1+.047*Math.sin(b*.031)+.086*ease((b-72)/26)*(1-ease((b-141)/25))};
  }
  function field(x,row,s,f,energy){
    const {i,p,b}=s;
    // Heights are above the paper plane. Orthographic foreshortening divides
    // both axes by the plane scale, leaving height times tan(rake).
    const rake=.70+.12*Math.sin(b*.032)-.16*ease((b-144)/24)*(1-ease((b-206)/20));
    const rise=i<2?0:i===2?ease(p*3):i===5?1-ease(p):i===6?0:1;
    // Map each vertical chord of an ellipse onto itself. The fractional
    // transform compresses the far wall of the well without folding a row.
    function emboss(cx,cy,rx,ry,power){
      const dx=(x-cx)/rx;
      if(Math.abs(dx)>=1)return 0;
      const chord=ry*Math.sqrt(1-dx*dx),u=(row-cy)/chord;
      if(Math.abs(u)>=1)return 0;
      const a=power*Math.sqrt(1-dx*dx)*rise*Math.tan(rake)*(.91+.04*Math.sin(b*.14)+.04*energy);
      return chord*a*(1-u*u)/(1+a*u);
    }
    const relief=emboss(-.59,.015,.61,.58,.70)+emboss(.56,-.11,.48,.53,-.74)+
      emboss(.77,.43,.27,.15,.46*ease((b-105)/20));
    const swirl=ease((b-144)/18)*(1-ease((b-275)/42));
    const part=ease((b-199)/22)*(1-ease((b-267)/22));
    const diversion=.39*part*Math.exp(-2.8*x*x)*Math.tanh(12*row)*(1-Math.abs(row)/.83);
    return (f?.93*row+.10*x:row)+relief*(1-.64*part)+.72*(diversion+
      swirl*.046*Math.sin(5*x+3*row+b*.072)*Math.cos(2*x-row));
  }
  // A radial twist preserves its radius and adds a radius-dependent angle.
  // Three disjoint disks keep all three vortex maps one-to-one.
  function flow(x,y,amount){
    if(!amount)return [x,y];
    const cx=x<-.34?-.82:x>.34?.81:0,cy=x<-.34?.23:x>.34?-.23:.04;
    const dx=x-cx,dy=y-cy,r=(dx*dx+dy*dy)/.1024;
    if(r>=1)return [x,y];
    const a=amount*(1-r)*(1-r)*(cx===0?-1:1),c=Math.cos(a),s=Math.sin(a);
    return [cx+c*dx-s*dy,cy+s*dx+c*dy];
  }
  const vertices=[[-.50,-.29],[0,.49],[.50,-.29]];
  function barPoint(j,end,p){
    const [x,y]=vertices[(j+end)%3],angle=.74*Math.sin((p-.5)*Math.PI);
    const depth=(j-1)*.34+end*.15;
    return [x*Math.cos(angle)+depth*Math.sin(angle),y];
  }
  function create(ctx){
    const G=ctx.gl,gl=G.gl,seed=ctx.rand(),data=new Float32Array(500000);
    const review=new URLSearchParams(location.search).has('shots') && location.hash.includes('t=');
    const reviewLength=Number(new URLSearchParams(location.hash.slice(1)).get('acts'))||(ctx.mode==='home'?128:72);
    let W=2,H=2,beat=0,posed=null,s=cue(0,360),count=0,program,vao,buffer,paper,material;
    const ink=[.105,.075,.061],red=[.74,.19,.09],mono=[.36,.33,.31];
    let aspect=1,tilt=0,zoom=1;
    function project(x,y){return [(x+.12*y)*zoom/aspect,(y+tilt*x)*zoom];}
    function vertex(pt,k,nx,ny,c){
      data[count++]=pt[0]+k*nx;data[count++]=pt[1]+k*ny;
      data[count++]=c[0];data[count++]=c[1];data[count++]=c[2];
    }
    function segment(a,b,width,color){
      const dx=(b[0]-a[0])*aspect,dy=b[1]-a[1],l=Math.hypot(dx,dy)||1;
      const nx=-dy/l*width/aspect,ny=dx/l*width;
      vertex(a,1,nx,ny,color);vertex(a,-1,nx,ny,color);vertex(b,1,nx,ny,color);
      vertex(b,1,nx,ny,color);vertex(a,-1,nx,ny,color);vertex(b,-1,nx,ny,color);
    }
    const line=(x,y,X,Y,w,c)=>segment(project(x,y),project(X,Y),w,c);
    return {
      resize(w,h){W=w;H=h;},pose(v){posed=v;},trace(){return [];},
      isMorphing(){return false;},isReadyForExit(){return true;},
      prepareHandoff(k,r){if(r==='in'){beat=0;s=cue(0,360);posed=null;}},
      get stats(){return {chapter:chapters[s.i],beat};},
      frame(audio,t,dt,opts={}){
        if(!program){
          program=G.createProgram('#version 300 es\nlayout(location=0) in vec2 pos;layout(location=1) in vec3 tint;out vec3 col;void main(){col=tint;gl_Position=vec4(pos,0,1);}',
            '#version 300 es\nprecision highp float;in vec3 col;out vec4 o;void main(){o=vec4(col,1);}');
          paper=G.createFullscreenProgram(`#version 300 es
precision highp float;in vec2 v_uv;uniform vec4 view;uniform float edition;out vec4 o;
float tooth(vec2 p){vec3 h=fract(vec3(p.xyx)*.1031);h+=dot(h,h.yzx+33.33);return fract((h.x+h.y)*h.z);}
void main(){
 vec2 uv=(v_uv*2.-1.)*vec2(view.x,1.)/view.z;
 vec2 q=vec2(uv.x-.12*uv.y,uv.y-view.y*uv.x)/(1.-.12*view.y);
 float grain=tooth(floor(q*1300.)+edition);
 float edge=max(abs(q.x)-1.57,abs(q.y)-.83)+.0018*(grain-.5);
 float wood=sin(q.y*230.+4.*sin(2.*q.x+q.y*25.))+sin(19.*q.y+sin(q.x));
 vec3 desk=vec3(.49,.339,.222)+.016*wood+.025*grain;
 desk*=1.-.26*exp(-max(edge,0.)*48.);
 vec3 sheet=vec3(.952,.909,.807)*(.995-.035*q.x+.017*q.y-.045*view.w);
 sheet+=.019*(grain-.5)+.007*(tooth(floor(q*vec2(85.,670.)))-.5);
 o=vec4(mix(sheet,desk,smoothstep(-.001,.001,edge)),1.);
}`);
          material=gl.getUniformLocation(paper,'view');
          vao=G.createVertexArray();buffer=G.createBuffer();gl.bindVertexArray(vao);gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
          gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,2,gl.FLOAT,false,20,0);
          gl.enableVertexAttribArray(1);gl.vertexAttribPointer(1,3,gl.FLOAT,false,20,8);
        }
        
        const duration=opts.durationBeats||(review?reviewLength:ctx.mode==='home'?480:360);
        if(!posed && !opts.handoff)beat+=dt*(audio.bpm||120)/60;
        s=cue(beat,duration);
        if(posed){const i=Math.max(0,chapters.indexOf(posed.a)),p=clamp(posed.p??.5);s={i,p,b:cuts[i]+p*(cuts[i+1]-cuts[i])};}
        if(opts.handoff)s=cue(opts.handoff.role==='in'?0:360,360);
        const {i,p,b}=s,w=opts.outW||W,h=opts.outH||H;
        aspect=w/h;({tilt,zoom}=camera(b));
        if(opts.handoff?.role==='in')zoom*=1+1.05*(1-ease((opts.handoff.p-.72)/.28));
        count=0;
        const accent=ctx.palette?.id==='mono'?mono:red;
        gl.bindFramebuffer(gl.FRAMEBUFFER,opts.outFbo||null);gl.viewport(0,0,w,h);
        gl.disable(gl.BLEND);gl.disable(gl.DEPTH_TEST);gl.disable(gl.CULL_FACE);
        gl.useProgram(paper);gl.uniform4f(material,aspect,tilt,zoom,ease((b-300)/60));
        gl.uniform1f(gl.getUniformLocation(paper,'edition'),seed);G.drawFullscreen();
        const energy=(audio.bass||0)*.62+(audio.section==='drop'?.36:audio.section==='build'?.18:0);
        const rows=i===0?2+p:i===1?3+p*56:i===2?59+ease(p)*47:i===5?106-ease(p)*103:i===6?3:106;
        const pitch=1.36/106;
        let tip=[0,0],lift=0;
        const twist=ease((b-144)/16)*(1-ease((b-210)/18))*(.79+.18*Math.sin(b*.11)+.16*energy);
        for(let f=0;f<2;f++){
          const n=f?Math.floor(85*ease((b-144)/32)*(1-ease((b-210)/54))):Math.ceil(rows);
          for(let j=0;j<n;j++){
            const row=-.68+j*pitch,reverse=j%2===1;
            const progress=!f && j===n-1?(rows-j):1;
            const traverse=Math.min(1,progress/.88),transfer=ease((progress-.88)/.12);
            const length=2.86*traverse,start=reverse?1.43:-1.43;
            const steps=({tile:24,mini:36,home:56})[ctx.quality]||80;
            let x=start,y=field(x,row,s,f,energy),last=flow(x,y,twist);
            for(let k=1;k<=steps;k++){
              const X=start+(reverse?-1:1)*length*k/steps,Y=field(X,row,s,f,energy);
              const next=flow(X,Y,twist);
              const split=i===4?ease(p*8)*(1-ease((p-.88)/.12)):0;
              if(!split || Y<-.37*split || Y>(.64*split-1.42*Math.abs(X)))
                line(last[0],last[1],next[0],next[1],.00105,(f||j%10<3)?accent:ink);
              x=X;y=Y;last=next;
            }
            if(!f){tip=[x,y+transfer*pitch];lift=Math.sin(transfer*Math.PI);}
          }
        }
        if(i===4){
          // A square beam runs along each of three projected cube axes.
          // Its two visible faces meet on the ridge nearest the reading camera.
          const angle=.74*Math.sin((p-.5)*Math.PI);
          const axes=vertices.map(([x,y],j)=>{
            const v=vertices[(j+1)%3];
            return [(v[0]-x)*Math.cos(angle)+.15*Math.sin(angle),v[1]-y];
          });
          const half=.092*ease(p*10)*(1-ease((p-.91)/.09));
          function offset(base,axis,d){return [base[0]+axis[0]*d,base[1]+axis[1]*d];}
          function hatchFace(origin,along,across,strokes,c){
            for(let k=0;k<=strokes;k++){
              const a=offset(origin,along,k/strokes),b=offset(a,across,1);
              line(a[0],a[1],b[0],b[1],.00115,c);
            }
            const a=offset(origin,along,1),b=offset(a,across,1),d=offset(origin,across,1);
            for(const [u,v] of [[origin,a],[a,b],[b,d],[d,origin]])line(...u,...v,.00135,ink);
          }
          for(let j=0;j<3;j++){
            const start=barPoint(j,0,p),end=barPoint(j,1,p);
            const axis=axes[j],next=axes[(j+1)%3],prev=axes[(j+2)%3];
            const ridge=offset(offset(start,next,half),prev,half);
            const a=offset(ridge,axis,half),b=offset(offset(offset(end,next,half),prev,half),axis,-half);
            const length=[b[0]-a[0],b[1]-a[1]];
            for(const [n,side] of [next,prev].entries()){
              const width=side.map(v=>-2*half*v);
              if(n===0)hatchFace(a,length,width,78,j===1?accent:ink);
              else hatchFace(a,width,length,16,j===0?accent:ink);
              // Extend both visible sides across the elbow cube. The outgoing
              // beam covers the cube's third face exactly at registration.
              hatchFace(a,width,axis.map(v=>-2*half*v),16,n===0?ink:accent);
            }
          }
        }
        if(opts.handoff?.role==='out'){
          // Follow the same serpentine scan as the contour mask in the join.
          const phase=opts.handoff.p,scan=ease((phase-.10)/.30)*65;
          const frac=scan-Math.floor(scan),u=Math.floor(scan)%2?1-frac:frac;
          const sx=(2*(.17+.66*u)-1)*aspect/zoom,sy=(2*(.08+.79*Math.min(1,Math.floor(scan)/64))-1)/zoom;
          const det=1-.12*tilt;
          const travel=ease(phase/.10)*(1-ease((phase-.40)/.16));
          tip=[tip[0]+((sx-.12*sy)/det-tip[0])*travel,tip[1]+((sy-tilt*sx)/det-tip[1])*travel];
        }
        const [x,y]=tip;
        const shadow=[.64,.58,.49],steel=[.39,.35,.30];
        for(const rail of [-1.50,1.50]){
          line(rail,-.75,rail,.74,.0016,steel);
          line(rail+.01,-.75,rail+.01,.74,.0011,ink);
        }
        line(-1.52,y+.037,1.52,y+.037,.0024,shadow);
        for(let k=0;k<3;k++)line(-1.52,y+.050+k*.005,1.52,y+.050+k*.005,.0013,k===1?steel:ink);
        for(let k=0;k<11;k++){
          const a=k*Math.PI*2/10,c=(k+1)*Math.PI*2/10;
          const cx=x+.012,cy=y-.008;
          line(cx+.025*Math.cos(a),cy+.010*Math.sin(a),cx+.025*Math.cos(c),cy+.010*Math.sin(c),.002,shadow);
        }
        for(let k=0;k<10;k++){
          const v=y+.029+k*.0048;
          line(x-.033,v,x+.030,v+.015,.0016,k<3?accent:ink);
        }
        const down=y+lift*.012-(audio.kick?.hit? .005*(audio.kick.strength||0):0);
        line(x-.013,down+.033,x,down,.0023,steel);line(x,down,x+.012,down+.035,.002,ink);
        if(audio.hat?.hit)line(x-.004,down+.003,x+.004,down+.003,.0015,[.93,.74,.54]);
        gl.useProgram(program);gl.bindVertexArray(vao);gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
        gl.bufferData(gl.ARRAY_BUFFER,data.subarray(0,count),gl.DYNAMIC_DRAW);
        gl.drawArrays(gl.TRIANGLES,0,count/5);gl.bindVertexArray(null);
      },dispose(){}
    };
  }
  if(typeof module!=='undefined')module.exports={cue,cuts,chapters,field,barPoint,camera,flow};
  if(typeof DotViz!=='undefined')DotViz._paradoxActs.act8={create};
})();
