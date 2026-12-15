/* Paradox VII — Pop-up book. A cut-paper city driven by its spread. */
(function () {
  'use strict';
  const PI = Math.PI, clamp = x => Math.max(0, Math.min(1, x));
  const mix = (a,b,t) => a+(b-a)*t;
  function smooth(t) { t=clamp(t); return t*t*(3-2*t); }
  const chapters = ['room','first','pages','city','tabs','stair','flat','night'];
  const bars = [0,5,13,24,44,55,72,84,90];
  function cue(beat,length) {
    const bar=90*clamp(beat/length);
    let i=0;
    while(i<7 && bar>=bars[i+1]) i++;
    return {i,duration:length,p:(bar-bars[i])/(bars[i+1]-bars[i]),beat:bar*4};
  }
  // The glue rays meet the gutter at beta. The moving ridge is perpendicular
  // to both rays, so their cross product fixes its direction at every opening.
  // Express it in a leaf-local frame: the glue line, leaf normal and lateral.
  function linkage(theta,beta=.55) {
    const half=theta/2, c=Math.cos(half), s=Math.sin(half);
    const norm=Math.hypot(Math.cos(beta),c*Math.sin(beta));
    return [s*Math.cos(beta)/norm,c/norm];
  }
  function fold([x,y,z],[rise,slide]) { return [x,y*rise,z+y*slide]; }
  // Two glue rays live on opposite leaves. Their equal-angle bisector
  // carries the ridge, orthogonal to both rays even as theta approaches zero.
  function gutterV(theta,beta,length,height,z){
    const c=Math.cos(theta/2),n=Math.hypot(Math.cos(beta),c*Math.sin(beta));
    const dx=length*Math.sin(beta),dz=length*Math.cos(beta);
    return [[0,0,z],[dx,0,z+dz],
      [height*c*Math.cos(beta)/n,height*Math.sin(theta/2)*Math.cos(beta)/n,z-height*c*Math.sin(beta)/n],
      [dx*Math.cos(theta),dx*Math.sin(theta),z+dz]];
  }
  function closing(p,duration=360){
    const start=bars[6]*duration/360,end=bars[7]*duration/360;
    const bar=mix(start,end,p),first=Math.ceil(start-1e-8),last=Math.ceil(end-1e-8)-1;
    const count=Math.max(1,Math.min(5,last-first+1)),levels=[180,150,120,90,45,0];
    let angle=180;
    for(let n=1;n<=count;n++){
      const target=count===5?levels[n]:180*(1-n/count);
      const downbeat=Math.max(first+n-1,Math.min(last-count+n,Math.round(mix(start,end,n/(count+1)))));
      if(bar<downbeat)break;
      angle=mix(angle,target,smooth((bar-downbeat)/Math.min(1.4,(end-start)/(count+1),end-downbeat)));
    }
    return PI/180*angle;
  }
  function gutterBox(theta,width,height,z){
    const x=height*Math.cos(theta),y=height*Math.sin(theta);
    return [[0,0,z],[width,0,z],[width+x,y,z],[x,y,z]];
  }
  const sub=(a,b)=>a.map((v,i)=>v-b[i]);
  const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  const unit=a=>a.map(v=>v/(Math.hypot(...a)||1));
  function leaf([x,y,z],rot) {
    const c=Math.cos(rot),s=Math.sin(rot);
    return [x*c-y*s,y*c+x*s,z];
  }
  const pageHeight=x=>-.142*Math.exp(-Math.abs(x)*3.1)+.047*Math.sin(Math.PI*Math.abs(x)/5)-.065*(Math.abs(x)/5)**5;
  const styles={desk:0,page:1,edge:2,cloth:3,paper:4,ochre:5,peach:6,violet:7,ink:8,red:9,gold:10,dial:11,register:12,leafStock:13};
  const {desk,page,edge,cloth,paper,ochre,peach,violet,ink,red,gold,dial,register}=styles;
  // Each panel carries its own local UVs and distances to the cut perimeter.
  // Internal triangulation edges have no ink.
  function scene(state,emit) {
    const {i,p,beat,kick,snare}=state;
    const wave=(rate,phase=0)=>(1+Math.sin(beat*rate+phase))/2;
    const stage=i===2?Math.min(3,Math.floor(p*4)):0;
    const turn=i===2?p*4-stage:i===3?clamp((p-.74)/.26):i===5?clamp((p-.75)/.25):0;
    const angle=state.theta??(i===0?PI*.5:i===1?PI*mix(.5,1,smooth(p)):i===6?closing(p,state.duration):i===7?0:PI);
    const leftRot=angle-PI;
    let place=v=>v, setWorld=v=>v, axes=linkage(PI), mechanism=null;
    function poly(points,style,uv,tag='') { emit(points.map(place),style,uv,tag,mechanism); }
    function wall(x,y,z,w,h,style=paper,tag) {
      poly([[x,y,z],[x+w,y,z],[x+w,y+h,z],[x,y+h,z]],style,[[0,0],[w,0],[w,h],[0,h]],tag);
    }
    function deck(x,y,z,w,d,style=paper) {
      poly([[x,y,z],[x+w,y,z],[x+w,y,z+d],[x,y,z+d]],style,[[x,z],[x+w,z],[x+w,z+d],[x,z+d]]);
    }
    deck(-55,-.48,-55,110,110,desk);
    // Cloth casing, layered deckle, inset endpapers and the curved cloth joint.
    for(const side of [1,-1]) {
      place=v=>leaf(v,side<0?leftRot:0);
      const x=side<0?-5.1:0;
      deck(x,-.41,-3.69,5.1,7.38,cloth);
      deck(x,-.46,-3.69,5.1,7.38,cloth);
      wall(x,-.46,3.69,5.1,.045,cloth);
      const outer=side*5;

      poly([[outer,-.385,-3.6],[outer,-.385,3.6],[outer,-.065,3.6],[outer,-.065,-3.6]],edge,[[0,0],[7.2,0],[7.2,.32],[0,.32]]);
      deck(Math.min(0,outer),-.385,-3.6,5,7.2,page);
      for(let n=0;n<18;n++){
        const a=side*5*(n/18)**1.5,b=side*5*((n+1)/18)**1.5;
        const ay=pageHeight(a),by=pageHeight(b);
        poly([[a,ay,-3.6],[b,by,-3.6],[b,by,3.6],[a,ay,3.6]],page,[[a,-3.6],[b,-3.6],[b,3.6],[a,3.6]]);
        for(const z of [-3.6,3.6]){
          poly([[a,-.385,z],[b,-.385,z],[b,by,z],[a,ay,z]],edge,[[a,0],[b,0],[b,by+.385],[a,ay+.385]]);
          for(let k=1;k<7;k++){
            const layer=k/7,lip=z+Math.sign(z)*.013*Math.sin(k*2.7);
            const ya=mix(-.385,ay,layer),yb=mix(-.385,by,layer);
            poly([[a,ya,lip],[b,yb,lip],[b,yb+.008,lip],[a,ya+.008,lip]],paper,undefined,'uncut');
          }
        }
      }
    }
    // The flyleaf wraps the hollow joint from one page block to the other.
    // Its tangent follows the cover, leaving a continuous paper corner for VI.
    place=v=>v;
    for(let j=0;j<12;j++){
      const a=leftRot*j/12,b=leftRot*(j+1)/12;
      const seam=(r,z)=>leaf([0,-.142,z],r);
      poly([seam(a,-3.6),seam(b,-3.6),seam(b,3.6),seam(a,3.6)],page,
        [[0,-3.6],[0,-3.6],[0,3.6],[0,3.6]]);
    }
    for(let n=0;n<12;n++){
      const a=PI*n/12,b=PI*(n+1)/12;
      place=v=>v;
      poly([[.13*Math.cos(a),-.275-.174*Math.sin(a),-3.68],[.13*Math.cos(a),-.275-.174*Math.sin(a),3.68],[.13*Math.cos(b),-.275-.174*Math.sin(b),3.68],[.13*Math.cos(b),-.275-.174*Math.sin(b),-3.68]],cloth);
    }
    // A turning leaf carries its own set of cuts. The next spread underneath
    // stays articulated while the travelling leaf folds its relief into itself.
    const flip=clamp(smooth(turn)+.006*kick*Math.sin(2*PI*turn));
    const moving=PI*flip,turning=flip>.0001 && flip<.9999;
    // The illustrations sit on the stiff middle of the sheet. Two thinner
    // margins bend around it; integrating their tangent keeps the sheet length.
    let curlX=0,curlY=0,vaulted=false;
    if(turning){
      place=v=>v;
      let x=0,y=0;
      const bend=Math.sin(flip*PI)*.92;
      for(let j=0;j<50;j++){
        const u=(j+.5)*.10;
        const tilt=moving-bend*((i===2 && stage>0 && stage<3?Math.max(0,1-u/.8):0)+.88*Math.max(0,(u-4.5)/.5));
        const nx=x+.1*Math.cos(tilt),ny=y+.1*Math.sin(tilt);
        poly([[x,y,-3.52],[nx,ny,-3.52],[nx,ny,3.52],[x,y,3.52]],styles.leafStock,
          [[j*.1,-3.52],[j*.1+.1,-3.52],[j*.1+.1,3.52],[j*.1,3.52]]);
        x=nx;y=ny;
        if(j===7){curlX=x-.8*Math.cos(moving);curlY=y-.8*Math.sin(moving);}
      }
    }
    // All four corners of a box use two parallel translations. A second
    // parallelogram can therefore start on the roof without detaching.
    function flap(width,h,z,length,tilt,style){
      const base=fold([0,h,z],axes),angle=tilt*axes[0];
      const tip=[0,base[1]+length*Math.sin(angle),base[2]+length*Math.cos(angle)];
      const points=[[-width,base[1],base[2]],[width,base[1],base[2]],[width,tip[1],tip[2]],[-width,tip[1],tip[2]]];
      emit(points.map(setWorld),style,[[0,0],[2*width,0],[2*width,length],[0,length]],'flap',mechanism);
    }
    function assembly(x,z,yaw,theta,fn,rotation=0,base=0,opening=angle) {
      axes=linkage(theta);
      base*=Math.sin(opening/2);
      const c=Math.cos(yaw),s=Math.sin(yaw);
      setWorld=([u,h,d])=>{
        return leaf([x+c*u+s*d,base+h,z-s*u+c*d],rotation);
      };
      place=v=>setWorld(fold(v,axes));
      mechanism=[x,z,yaw,theta,rotation,base];
      fn();
      mechanism=null;
    }
    // A cut return pivots about the upright crease, tucking sideways as the
    // main strip closes. Leave a small bevel below the roof even as both
    // hinges approach parallel. The two basis vectors remain orthogonal.
    function wing(x,y,z,height,depth,side,style,pointed=false,tag='return') {
      depth=Math.min(depth,height*.72);
      const [rise,slide]=axes,hinge=fold([x,y,z],axes);
      const sideAxis=[side*slide,rise*slide,-rise*rise];
      const at=(d,h)=>setWorld(hinge.map((v,k)=>v+sideAxis[k]*d+[0,rise,slide][k]*h));
      const verts=pointed?[at(0,0),at(depth,0),at(depth*.77,height*.70),at(0,height)]:
        [at(0,0),at(depth,0),at(depth,height-depth*1.025),at(0,height)];
      emit(verts,style,[[0,0],[depth,0],[depth,height],[0,height]],tag,mechanism);
    }
    function box(x,y,z,w,h,d,style) {
      wall(x,y,z,w,h,style); wall(x,y,z+d,w,h,style);
      deck(x,y+h,z,w,d,paper);
      wing(x,y,z+d,h,Math.min(w*.47,d),1,style);wing(x+w,y,z+d,h,Math.min(w*.47,d),-1,style);
    }
    function arcade(x,y,z,w,h,d,count,style) {
      const cell=w/count,r=Math.min(cell*.32,h*.41), spring=h*.50;
      for(const offset of [0,d]) {
        for(let n=0;n<count;n++){
          const mid=x+cell*(n+.5), lo=mid-cell/2,hi=mid+cell/2;
          wall(lo,y,z+offset,cell/2-r,h,h>1.5 && count===1?register:style);
          wall(mid+r,y,z+offset,hi-mid-r,h,style);
          for(let a=0;a<14;a++){
            const l=PI*(1-a/14),k=l-PI/14;
            const x1=mid+r*Math.cos(l),x2=mid+r*Math.cos(k);
            const y1=y+spring+r*Math.sin(l),y2=y+spring+r*Math.sin(k);
            poly([[x1,y1,z+offset],[x2,y2,z+offset],[x2,y+h,z+offset],[x1,y+h,z+offset]],style,undefined,'uncut');
            const r2=Math.min(cell*.46,h*.492,r+.036);
            poly([[x1,y1,z+offset],[x2,y2,z+offset],[mid+r2*Math.cos(k),y+spring+r2*Math.sin(k),z+offset],[mid+r2*Math.cos(l),y+spring+r2*Math.sin(l),z+offset]],ochre);
          }
        }
      }
      if(count===1 && h>1.5){
        const mid=x+cell/2;
        for(const sign of [-1,1]){
          wing(mid+sign*r,y,z+d,spring,Math.min(d,(cell/2-r)*.43),sign,peach);
        }
        // Each soffit slat pivots about its own chord of the outer arch.
        // At closure it lies radially on the arch face, clear of the aperture.
        const [rise,slide]=axes;
        for(let j=0;vaulted && j<14;j++){
          const a=PI*j/14,b=PI*(j+1)/14,m=(a+b)/2;
          const depth=Math.min(d,.8*(h-spring-r),(cell/2-r)*.82);
          const A=fold([mid+r*Math.cos(a),y+spring+r*Math.sin(a),z+d],axes);
          const B=fold([mid+r*Math.cos(b),y+spring+r*Math.sin(b),z+d],axes);
          const into=[slide*Math.cos(m),rise*slide*(1+Math.sin(m)),slide*slide*Math.sin(m)-rise*rise];
          const tip=v=>v.map((c,k)=>c+depth*into[k]);
          emit([A,B,tip(B),tip(A)].map(setWorld),peach,undefined,'uncut',mechanism);
        }
      }
      const tuck=Math.min(d,(cell/2-r)*(count===1 && h>1.5?.43:.94));
      wing(x,y,z+d,h,tuck,1,style);wing(x+w,y,z+d,h,tuck,-1,style);
      deck(x-.025,y+h,z-.02,w+.05,d+.04);
    }
    function obelisk(x,y,z,w,h,mirror=1) {
      // Two cut leaves share a crease at the summit. The splayed return
      // is another V with an invariant ridge and equal-length base rays.
      const [rise,slide]=axes,angle=.91*rise;
      const at=(u,h)=>{
        const hinge=fold([x,y+h,z],axes);
        if(u<0)return setWorld([hinge[0]+u*mirror,hinge[1],hinge[2]]);
        return setWorld([hinge[0]+mirror*u*Math.cos(angle),hinge[1]+u*Math.sin(angle)*slide,
          hinge[2]-u*Math.sin(angle)*rise]);
      };
      const crown=at(0,h),ridge=at(0,h*.71),foot=at(0,0);
      const left=at(-w*.50,h*.64),right=at(w*.50,h*.64);
      const facet=(verts,stock)=>emit(verts,stock,undefined,'',mechanism);
      facet([at(-w*.53,0),foot,ridge,left],ochre);
      facet([foot,at(w*.53,0),right,ridge],peach);
      facet([left,ridge,crown],paper);
      facet([ridge,right,crown],ochre);
    }
    function flight(x,z,y,dx,dz,dy,n,width,arrows=false) {
      const alongX=Math.abs(dx)>0, sx=dx/n,sz=dz/n,sh=dy/n;
      for(let j=0;j<n;j++){
        const a=x+j*sx,b=z+j*sz,h=y+j*sh;
        const lx=alongX?Math.min(a,a+sx):a-width/2, lz=alongX?b-width/2:Math.min(b,b+sz);
        const w=alongX?Math.abs(sx):width,d=alongX?width:Math.abs(sz);
        wall(lx,.004,lz+d,w,h-.004,paper,alongX?'skirt':undefined);
        if(!alongX || j===0 || j===n-1){
          const depth=Math.min(w*.47,alongX?d:d*.5);
          const cut=alongX?'return':'uncut';
          wing(lx,.004,lz+d,h-.004,depth,1,peach,false,cut);
          wing(lx+w,.004,lz+d,h-.004,depth,-1,ochre,false,cut);
        }
        if(!alongX){
          // The rear half of each cheek tucks in from the opposite hinge.
          // Its lower corner is mitred so it clears the page throughout.
          const [rise,slide]=axes,depth=Math.min(w*.47,d*.5,(h-.004)*.72);
          for(const side of [-1,1]){
            const x=side<0?lx+w:lx;
            const at=(u,v)=>setWorld([x+side*u*slide,(.004+v)*rise-u*rise*slide,
              lz+(.004+v)*slide+u*rise*rise]);
            emit([at(0,0),at(depth,depth),at(depth,h-.004),at(0,h-.004)],
              side<0?ochre:peach,undefined,'uncut',mechanism);
          }
        }
        deck(lx,h,lz,w,d);
        if(arrows) {
          const cx=lx+w/2,cz=lz+d/2,ax=alongX?Math.sign(dx):0,az=alongX?0:Math.sign(dz);
          const active=j%3===Math.floor(beat)%3;
          const mark=(a,b)=>[cx+a*ax+b*az,h+.002,cz+a*az-b*ax];
          poly([mark(.054,0),mark(-.036,.032),mark(-.036,-.032)],active?red:gold);
        }
      }
    }

    // Two die-cut stair profiles are glued to opposite edges of each tread.
    // The arch is a continuous cut through both profiles below the raised walk.
    function stairPortal(mid,z){
      const run=.18,steps=12,depth=.46,r=.49;
      const foot=x=>Math.abs(x)>r?0:.46+Math.sqrt(Math.max(0,r*r-x*x));
      for(let j=0;j<steps;j++){
        const a=(j-steps/2)*run,b=a+run,top=.44+.28*Math.min(j,steps-1-j);
        // Keep the jamb vertical where the arch meets its spring line.
        const cuts=[a,...[-r,r].filter(x=>x>a && x<b),b];
        for(let k=1;k<cuts.length;k++){
          const x=cuts[k-1],xx=cuts[k],arch=Math.abs((xx+x)/2)<r;
          const lo=arch?foot(x):0,hi=arch?foot(xx):0;
          for(const d of [0,depth]){
            poly([[mid+x,lo,z+d],[mid+xx,hi,z+d],[mid+xx,top,z+d],[mid+x,top,z+d]],
              d?peach:ochre,undefined,'skirt');
          }
        }
        deck(mid+a,top,z,run,depth);
      }
    }
    function spread(index,side,theta,rotation) {
      const designs=[
        ()=>{arcade(-1.07,0,-.25,2.14,1.52,.46,2,peach);},
        ()=>{box(-.65,0,-.29,1.30,.72,.58,paper);obelisk(0,.72,.19,.96,2.15);},
        ()=>{arcade(-1.18,0,-.22,2.36,.91,.44,3,ochre);flight(-1.16,.255,.93,0,1.22,-.85,9,.39);},
        ()=>{arcade(-.80,0,-.28,1.60,1.72,.56,1,paper);box(-.56,1.72,-.20,1.12,.33,.40,peach);},
      ];
      // A drawing on the back of a turning page is already in its
      // left-page coordinates. Carry it around the spine without a flip.
      assembly(side*2.45,-.32,side*.19,theta*smooth(theta/PI),()=>{
        if(rotation!==0){
          const uncurled=setWorld;
          setWorld=([x,h,z])=>{
            const v=uncurled([x,h,z]);
            return [v[0]+curlX,v[1]+curlY,v[2]];
          };
        }
        designs[index%4]();
        // These cuts occupy separate strips of the stiff centre insert.
        // Each travels with this face, including on the verso of a turn.
        const inner=-side*1.27;
        arcade(inner-.37,0,-1.62,.74,1.52,.40,1,paper);
        obelisk(inner,1.52,-1.46,.65,1.04);
        stairPortal(-side*.28,1.49);
        arcade(-.77,0,-1.68,1.54,1.70,.47,1,peach);
        obelisk(.31,1.70,-1.43,.68,1.16);
        // Margin cutouts remain on the stiff stock beside the main plate.
        const margin=side*1.52;
        box(margin-.27,0,-.8,.54,.39,.33,peach);
        if(index%2)arcade(margin-.32,.39,-.77,.64,.65,.25,1,paper);
        else obelisk(margin,.39,-.48,.46,1.22);
      },rotation,.025*Math.sin(theta/2));
    }
    if(i===1 && p>.22)spread(0,-1,PI*smooth((p-.22)/.78),leftRot);
    if(i===2){
      if(flip<.9999){
        spread(stage,-1,PI-moving,0);
        if(stage!==0)spread(stage,1,PI-moving,moving);
      }
      if(flip>.0001){
        if(stage===3)insert(true,moving);
        else{
          spread(stage+1,1,moving,0);
          spread(stage+1,-1,moving,moving-PI);
        }
      }
    }
    const front=i===2 && stage===0 && flip<.9999;
    if(!state.exit && (i<2 || front)){
      // A single card and an accordion stair share a fold. The crease at the
      // foot of the arch is also the top tread. As it lifts, each riser gains
      // exactly the horizontal travel lost by the preceding panel.
      const rise=front?0:i===0?(state.lift??1):1-smooth((p-.64)/.36);
      const hinge=PI*rise;
      assembly(.33,-.11,PI/2,hinge,()=>{
        function portal(mid,r,spring,band,stock){
          for(const sign of [-1,1]){
            const a=mid+sign*r;
            const foot=a-(sign<0?band:0);
            wall(foot,0,0,band,spring,stock,'uncut');
            // Short tabs bridge the curved endpaper and the rigid stage.
            const low=pageHeight(.33)*(i===0?1:rise),high=mechanism[5];
            const footSlide=front?.078*Math.sin(moving/2):0;
            const tab=(u,v)=>leaf([.33+(v===low?footSlide:0),v,-.11-u],front?moving:0);
            emit([tab(foot,low),tab(foot+band,low),tab(foot+band,high),tab(foot,high)],ochre,undefined,'uncut',mechanism);
            wall(a-(sign<0?.034:0),0,.003,.034,spring,gold);
            wall(a+(sign<0?-band-.025:-.025),spring-.056,.005,band+.05,.056,ochre);
          }
          for(let j=0;j<28;j++){
            const start=j*PI/28,end=(j+1)*PI/28;
            const at=(t,l,d)=>[mid+Math.cos(t)*l,spring+Math.sin(t)*l,d];
            const arch=(a,b,d,colour)=>poly([at(start,a,d),at(end,a,d),at(end,b,d),at(start,b,d)],colour,undefined,'uncut');
            arch(r,r+band,0,stock);
            arch(r,r+.034,.003,gold);
            arch(r+band-.029,r+band,.003,j%4?ochre:red);
          }
        }
        portal(0,.51,1.31,.24,paper);
        for(const sign of [-1,1]){
          portal(sign*1.27,.258,.85,.132,peach);
          portal(sign*1.95,.198,.56,.092,ochre);
          const x=.75*sign;
          const pt=(a,h)=>[x+sign*a,h,0];
          poly([pt(0,0),pt(.065,0),pt(.065,1.68),pt(0,1.99)],ochre);
          poly([pt(0,1.99),pt(.065,1.68),pt(.125,1.52)],red);
        }
        for(let j=0;j<11;j++){
          const a=j*.209,h=.057*(11-j);
          deck(-.424,h,a,.848,.209,j===0?red:paper);
          wall(-.424,h-.057,a+.209,.848,.057,j%4?peach:ochre);
        }
      },front?moving:0,.078,front?PI-moving:angle);
    }
    // Each insert lives between two consecutive pages. It closes
    // towards their common hinge. Turning the front leaf by the same
    // amount keeps its left foot glued and exposes the next insert.
    function insert(city,angle,roll=0) {
      vaulted=!city;
      const travel=clamp(angle/PI),leftRot=angle-PI;
      const drive=PI*smooth((travel-.52)/.48)*(1-(i===5?0:.009*kick*Math.sin(PI*p)));
      function attach(x,z,yaw,theta,fn,rotation=0,base=0){
        assembly(x,z,yaw,theta,fn,rotation+roll,base,angle);
      }
      function mount(x,z,yaw,fn,actuation=drive) {
        attach(x,z,yaw,actuation,fn,x<0?leftRot:0,.05);
      }
      if(city){
        const relief=PI*smooth((travel-.34)/.66);
        const beta=1.09, length=1.66/Math.sin(beta);
        const hinge=gutterV(angle,beta,length,1.56,0);
        const back=.72-length*Math.cos(beta);
        for(const side of [-1,1]){
          for(const direction of [-1,1]){
            // Each run is cut on one V cheek. Extruding a tread along the
            // spine keeps its angle to the glue ray constant throughout closure.
            const ray=hinge[side===1?1:3],ridge=hinge[2];
            const origin=back-direction*length*Math.cos(beta);
            const at=(u,v,d=0)=>leaf([u*ray[0]+v*ridge[0],u*ray[1]+v*ridge[1],
              origin+direction*(u*ray[2]+v*ridge[2]-d)],roll);
            mechanism=[0,origin,0,angle,roll+(side<0?leftRot:0),0];
            for(let j=0;j<10;j++){
              const a=j/10,b=(j+1)/10,h=mix(direction===1?1.47:.56,.84,j/9);
              const stock=direction===-1?paper:ochre;
              emit([at(a,0),at(b,0),at(b,h),at(a,h)],stock,undefined,'uncut',mechanism);
              emit([at(a,h),at(b,h),at(b,h,.42),at(a,h,.42)],j===0 && direction===-1?red:paper,undefined,'',mechanism);
              emit([at(a,0,.42),at(b,0,.42),at(b,h,.42),at(a,h,.42)],stock,undefined,'uncut',mechanism);
            }
          }
          mechanism=null;
          const x=side*2.83,yaw=side*.49;
          mount(x,back,PI-side*.39,()=>{
            arcade(-.80,0,0,1.60,1.82,.52,1,paper);
            obelisk(side*.37,1.82,.38,.72,1.87,side);
            obelisk(-side*.38,1.82,.38,.67,1.23,side);
          },relief);
          const tilt=side*.77;
          mount(side*1.66,back,tilt,()=>{
            const tip=(u,d)=>[side*u*Math.cos(tilt)-d*Math.sin(tilt),1.26,
              side*u*Math.sin(tilt)+d*Math.cos(tilt)];
            const [pin,,crease]=tip(.48,-.15);
            wall(pin-.035,0,crease,.07,1.26,paper);
            poly([tip(0,.15),tip(.53,-.64*Math.tan(.39)),tip(.63,-.54*Math.tan(.39)),tip(0,.35)],paper);
          },relief);
          mount(x,back+.12,yaw,()=>{
            deck(-.28,.78,.05,.56,1.31);
            flight(0,1.36,.78,0,1.66,-.75,9,.56);
          },relief);
        }
      }else{
        const tab=i===4?(Math.sin(beat*PI/4)*.26+snare*.045)*smooth(p/.11)*smooth((1-p)/.11):0;
        const locations=[[-3.4,-1.25,-.53,1.62,2.0],[-2.37,-2.60,.03,1.29,1.63],[2.20,-2.70,-.06,1.68,2.44],[3.32,-1.68,-.48,1.14,1.64]];
        for(let j=0;j<locations.length;j++){
          const [x,z,r,w,h]=locations[j], slide=j===3?tab:0;
          mount(x+slide,z,r,()=>{
            const low=j===0 || j===3;
            const plinth=low?.63:.94;
            box(-w*.5,0,-.32,w,plinth,.64,low?peach:ochre);
            obelisk(0,plinth,.06,w*(low?.73:.91),h+(low?-.15:.24));
          });
        }
        for(const side of [-1,1]) {
          mount(side<0?-2.88:2.79,side<0?1.31:-.41,side<0?.58:.15,()=>{
            arcade(-.74,0,0,1.48,1.92,.34,1,side<0?peach:paper);
            deck(-.24,.76,-.15,.48,1.20);
            flight(0,1.05,.76,0,1.06,-.70,7,.48);
            // The narrow bridge passes through the jambs under the spring line.
            deck(-.24,.76,-.60,.48,.45);
            // The side span swings about a brad beside the jamb. It parks
            // along the approach when closing, clear of the travelling stair.
            const length=side<0?.86:.91,swivel=1.48*Math.pow(axes[1],.25);
            const pivot=(u,v)=>[side*(-.74-u*Math.cos(swivel)+v*Math.sin(swivel)),
              side<0?.68:1.16,.22+u*Math.sin(swivel)+v*Math.cos(swivel)];
            poly([pivot(0,0),pivot(length,0),pivot(length,-.20),pivot(0,-.20)],ochre);
          });
        }
        // Orthographic reading ray through the first and last nosing.
        // On the beat at the centre of "stair" the sightline equals this vector.
        for(const side of [-1,1]){
          const start=side<0?-2.65:1.13;
          mount(start,-1.94,0,()=>{
            // A strip in the arch opening carries the walk to the inner stair.
            deck(0,.66,-.16,.98,.32,ochre);
            box(.64,0,-.105,.18,.66,.21,peach);
          });
        }
        const yaw=.56, elev=.57, gap=1.13;
        const dx=gap*Math.sin(yaw)/Math.tan(elev), dz=gap*Math.cos(yaw)/Math.tan(elev);
        const path=[[-1.32,.68,.25],[-1.32,.96,-1.30],[.92,1.24,-1.30],[.92,1.52,.25+dz],[-1.32+dx,1.81,.25+dz]];
        // A score down the gutter divides both crossing flights. Each half
        // belongs to its own leaf even when the book is completely closed.
        const insertTravel=.055*Math.cos(angle/2)+1.91*linkage(drive)[0]*Math.cos(angle/2)/Math.max(.00001,Math.sin(angle/2));
        for(const [x,h,z] of path){
          attach(Math.sign(x)*insertTravel,0,0,drive,()=>{
            deck(x-.19,h,z-.19,.38,.38);
            wall(x-.19,0,z+.19,.38,h,register);
            wing(x-.19,0,z+.19,h,.178,1,ochre);
            wing(x+.19,0,z+.19,h,.178,-1,peach);
          },x<0?leftRot:0,.054);
        }
        for(let j=0;j<4;j++){
          const [x0,y,z0]=path[j],[x1,yy,z1]=path[j+1];
          const insetX=.19*Math.sign(x1-x0),insetZ=.19*Math.sign(z1-z0);
          const x=x0+insetX,xx=x1-insetX,z=z0+insetZ,zz=z1-insetZ;
          const stops=x*xx<0?[0,-x/(xx-x),1]:[0,1];
          for(let k=1;k<stops.length;k++){
            const a=stops[k-1],b=stops[k],n=Math.max(1,Math.round((b-a)*7));
            const rotation=mix(x,xx,(a+b)/2)<0?leftRot:0;
            attach(Math.sign(mix(x,xx,(a+b)/2))*insertTravel,0,0,drive,()=>flight(mix(x,xx,a),mix(z,zz,a),mix(y,yy,a),
              (xx-x)*(b-a),(zz-z)*(b-a),(yy-y)*(b-a),n,.38,true),rotation,.054);
          }
        }
        {
          // The printed pull strip extends under the moving plinth; its
          // registration stripe passes behind the stationary keeper.
          attach(3.32+tab,-1.68,-.48,drive,()=>deck(-.18,0,-.19,1.56,.38,peach),0,.046);
          mount(4.10,-2.06,-.48,()=>arcade(-.20,0,-.03,.4,.19,.18,1,ochre));
        }
        {
          // The dial folds towards the spine, inside the trimmed edge.
          mount(4.16,3.31,PI-.095,()=>{
            const r=.69,hub=.76,a=beat*PI/12;
            for(let n=0;n<36;n++){
              const b=a+2*PI*n/36,c=b+2*PI/36;
              poly([[0,hub,0],[r*Math.cos(b),hub+r*Math.sin(b),0],[r*Math.cos(c),hub+r*Math.sin(c),0]],dial,
                [[0,0],[r*Math.cos(b-a),r*Math.sin(b-a)],[r*Math.cos(c-a),r*Math.sin(c-a)]],'uncut');
            }
            box(-.07,0,-.21,.14,hub,.18,ochre);
          });
          mount(2.05,2.14,.11,()=>{
            const lift=.12+wave(PI/4)*.95;
            box(-.24,0,-.21,.48,.55,.21,paper);
            flap(.24,.55,0,.84,lift,ochre);
          });
          mount(-4.22,2.18,.08,()=>{
            flight(-.42,0,.08,.84,0,.49,7,.34);
            const a=.27+1.15*wave(PI/6);
            flap(.49,.57,-.19,1.04,a,peach);
          });
        }
      }
    }
    if(!state.exit && i>=3 && i<=6){
      const city=i===3 || i===6;
      if(flip<.9999)insert(city,angle-moving,moving);
      if(flip>.0001)insert(!city,moving);
    }
    if(i===7 || i===6){
      // Blind foil tooling on the outside board.
      place=v=>leaf([-v[0],-v[1],v[2]],leftRot);
      for(const inset of [.23,.28,.55]) {
        const x=.01+inset,w=5-2*inset,z=-3.65+inset,d=7.3-2*inset;
        deck(x,.463,z,w,.012,gold); deck(x,.463,z+d,w,.012,gold);
        deck(x,.463,z,.012,d,gold); deck(x+w,.463,z,.012,d,gold);
      }
      for(let n=0;n<48;n++){
        const a=n*PI/24,b=a+PI/24,r=n%2?.54:.86;
        poly([[2.55+.18*Math.cos(a),.464,.18*Math.sin(a)],[2.55+r*Math.cos(b),.464,r*Math.sin(b)],[2.55+.18*Math.cos(b),.464,.18*Math.sin(b)]],gold);
      }
    }
    place=v=>v;
    if(i===2 || i===4 || i===5){
      const show=i===2?smooth(p/.08)*smooth((1-p)/.08):i===4?smooth(p/.13):smooth((1-p)/.19);
      const dust=(i===2?.50+.82*Math.sin(turn*PI):.32)*(1+.4*snare)*show;
      for(let n=0;n<(i===2?54:24);n++){
        const f=(beat*.027+n*.618034)%1;
        const x=4.2*Math.sin(n*17.76)+.55*Math.sin(f*6+n),z=2.2*Math.cos(n*5.87)+.27*Math.cos(f*PI);
        const y=.18+3.95*f,h=(.023+(i===2?.14:.080)*wave(.09,n))*dust*Math.sin(PI*f)*(1+.4*(state.hat||0));
        if(n%3===0){
          const crease=[x+h*.62,y+h*.44,z+h*.23],tip=[x+h,y+h,z];
          poly([[x,y,z],crease,tip],paper);
          poly([[x+h*.16,y+h*.82,z-h*.30],tip,crease],ochre);
        }else{
          const r=h*.19;
          const dot=(k)=>[x+r*Math.cos(k*PI/3),y+r*Math.sin(k*PI/3),z];
          poly([dot(0),dot(1),dot(2),dot(3)],n%5?gold:ochre);
          poly([dot(3),dot(4),dot(5),dot(0)],n%5?gold:ochre);
        }
      }
    }
  }


  const shots=[
    [.94,.38,3.67,.67,1.18,0,.058],[.62,.43,5.08,.57,1.24,0,.086],
    [.36,.414,5.92,0,1.15,.42,.072],[0,.56,5.40,0,.85,0,.06],
    [0,.49,6.11,0,1.18,0,.047],[.99,.38,3.05,1.65,.91,.85,.14],
    [.42,.28,5.8,0,1.45,0,.055],[.42,.28,5.8,0,1.45,0,.055],[.18,.79,4.96,2.4,.27,0,.09]
  ];
  // Face the upright leaf squarely. The folded page fills the frame and
  // its crease sits at the floor line of the outgoing room. Pull back around
  // the pop-up from there, reaching the first live book pose exactly.
  function prologue(p,aspect){
    const half=Math.min(1.59,3.32/aspect),pitch=.34,aim=.30*half/Math.cos(pitch);
    const start=[PI/2,pitch,half*1.53,0,aim,0,0];
    const pose=start.map((v,n)=>mix(v,shots[0][n],smooth(p)));
    return {pose,print:[half,Math.sin(pitch),Math.cos(pitch),aim]};
  }
  // Lay a registered chart inside the fore-edge of the last leaf. At
  // .59 the camera is normal to the paper and the chart fills the frame.
  function epilogue(p,aspect){
    const half=Math.min(1.69,2.24/aspect);
    const start=shots.at(-1),top=[0,PI/2,1.53*half,2.5,0,0,0];
    const dive=smooth((p-.135)/.455),bow=Math.sin(PI*smooth(p/.59))**2;
    const pose=start.map((v,n)=>mix(v,top[n],dive));
    pose[0]-=.36*bow;pose[1]-=.097*bow;pose[2]+=.79*bow;
    pose[3]-=1.28*bow;pose[4]+=.14*bow;
    return {pose,half,angle:PI*smooth(p/.34)};
  }
  function camera(i,p,beat,aspect=16/9){
    const s=shots[i].map((v,n)=>mix(v,shots[i+1][n],smooth(p)));
    // Ease back before a tall leaf rises, then approach the drawing
    // again. The theatre entrance and the last chart stay registered.
    const extra=Math.max(0,1.53/Math.max(.4,aspect)-1);
    const wide=1+.85*extra*smooth(beat/40)*(1-smooth((beat-336)/24));
    if(i===6){s[2]*=wide;return s;}
    if(i===3){
      const orbit=p<.47?Math.sin(PI*p/.47):-Math.sin(PI*(p-.47)/.53);
      s[0]=p===1 || p===.47?0:PI/6*orbit;
      const leaf=smooth((p-.51)/.32)*(1-smooth((p-.89)/.11));
      s[2]=(s[2]+1.36*leaf+.36*orbit*orbit)*wide;
      s[4]+=.21*leaf;
      return s;
    }
    const swing=Math.sin(p*PI);
    s[0]+=(.17*Math.sin(beat*.087))*swing;
    s[1]+=.055*Math.sin(beat*.079)*swing;
    s[2]-=.18*Math.sin(beat*.081)*swing;
    if(i===2){
      const leaf=smooth((p-.54)/.30)*(1-smooth((p-.91)/.09));
      s[2]+=1.29*leaf+.34*swing;
      s[4]+=.37*leaf;
    }
    if(i===4){
      const close=smooth(p/.26)*(1-smooth((p-.76)/.24));
      s[0]=mix(s[0],.18+.32*p,close);
      s[2]=mix(s[2],2.96,close);
      s[3]=mix(s[3],mix(-2.2,3.65,smooth((p-.16)/.47)),close);
      s[4]=mix(s[4],.90,close);s[5]=mix(s[5],1.26,close);
    }
    if(i===5){
      const lock=smooth(p/.44)*(1-smooth((p-.58)/.24));
      const arch=smooth((p-.56)/.24)*(1-smooth((p-.89)/.11));
      s[0]-=.186*arch;s[1]-=.056*arch;s[2]+=1.44*arch;
      [.56,.57,2.25,-.10,1.09,-.05,0].forEach((v,n)=>s[n]=mix(s[n],v,lock));
    }
    s[2]*=wide;
    return s;
  }
  const VS=`#version 300 es
layout(location=0) in vec3 point;
layout(location=1) in vec2 uv;
layout(location=2) in vec4 cuts;
layout(location=3) in float kind;
uniform vec3 right, up, eye, aim;
uniform vec2 size;
uniform float span,persp;
out vec3 world; out vec2 surfaceUV; out vec4 rim; flat out int stock;
void main(){
 world=point; surfaceUV=uv; rim=cuts; stock=int(kind+.5);
 vec3 d=point-aim;
 gl_Position=vec4(dot(d,right)/span*size.y/size.x,dot(d,up)/span,-dot(d,eye)/50.,1.-persp*dot(d,eye));
}`;
  const SHADOW_VS=`#version 300 es
layout(location=0) in vec3 point;
out float level;
void main(){level=(point.y+1.)/10.;gl_Position=vec4((point.xz-point.y*vec2(-.81,.58))/9.,.95-level,1.);}`;
  const SHADOW_FS=`#version 300 es
precision highp float; in float level;out vec4 outColor;
void main(){float h=clamp(level,0.,1.)*255.;outColor=vec4(floor(h)/255.,fract(h),0.,1.);}`;
  const FS=`#version 300 es
precision highp float;
in vec3 world;in vec2 surfaceUV;in vec4 rim;flat in int stock;
uniform sampler2D shadows,room;
uniform vec3 tint;
uniform float closingCard,energy,studio,bloom,night,arrival,lastPage,edition,mono,theatre,dawn;
uniform vec4 plate;
uniform vec2 size;
out vec4 color;
float hash(vec2 p){vec3 a=fract(vec3(p.xyx)*.1031);a+=dot(a,a.yzx+33.33);return fract((a.x+a.y)*a.z);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);}
float wash(vec2 p){return noise(p)*.52+noise(p*2.08)*.27+noise(p*4.3)*.14+noise(p*9.3)*.07;}
float line(float d,float w){return 1.-smoothstep(w,w+max(fwidth(d)*.8,.001),abs(d));}
float hatch(vec2 q){float band=q.y*31.+q.x*18.+.075*sin(q.x*24.);return line((fract(band)-.5)/32.,.002)*smoothstep(.15,.55,noise(vec2(q.x*7.,floor(band))));}
float shadow(vec3 normal){
 vec2 uv=(world.xz-world.y*vec2(-.81,.58))/18.+.5;
 float level=(world.y+1.)*.1+.0008, cover=0.;
 float facing=normal.y+dot(normal.xz,vec2(-.81,.58));
 vec2 slope=abs(facing)>.05?-1.8*normal.xz/facing:vec2(0);
 float blocker=dot(texture(shadows,uv).rg,vec2(1.,1./255.));
 float softness=.0008+.0023*smoothstep(.002,.25,blocker-level);
 for(int i=0;i<12;i++){
   float a=float(i)*2.39996;vec2 tap=vec2(cos(a),sin(a))*sqrt(float(i)+.5);
   vec2 offset=tap*softness;
   float h=dot(texture(shadows,uv+offset).rg,vec2(1.,1./255.));
   float receiver=level+dot(slope,offset);
   cover+=smoothstep(receiver,receiver+.0008,h);
 }return cover/12.;
}
void main(){
 // The moving sheet carries the right illustration on its face and
 // the left one on its back. Neither is repainted when the leaf lands.
 vec2 st=surfaceUV;
 int material=stock==13?1:stock;
 if(stock==13 && gl_FrontFacing)st.x=-st.x;
 vec3 N=normalize(cross(dFdx(world),dFdy(world)));
 float shade=shadow(N),tooth=hash(floor(st*370.)),grain=noise(st*vec2(68.,124.));
 float grain2=wash(st*1.1+edition),fibre=noise(st*vec2(7.,214.));
 vec3 parchment=vec3(.99,.955,.88),oxide=vec3(.66,.244,.124),graphite=vec3(.12,.08,.06);
 vec3 base=parchment;
 if(material==0){
   vec2 wood=world.xz;
   float ring=noise(vec2(wood.x*.28,wood.y*1.7+noise(wood*.37)*2.));
   base=mix(vec3(.25,.182,.162),vec3(.51,.382,.285),.36+ring*.47);
   base*=.99+.01*noise(wood*vec2(.73,31.));
   float lamp=exp(-dot(wood+vec2(2.8,2.),wood+vec2(2.8,2.))*.045);
   base+=vec3(.20,.14,.08)*lamp;
   float sunlight=.5+.5*tanh(-wood.x*.14-wood.y*.09);
   base=mix(base,mix(vec3(.90,.82,.71),vec3(1.,.955,.86),sunlight)+.025*noise(wood*.58),studio);
 }else if(material==1){
   float wet=wash(st*2.4),spread=.61+.46*bloom+energy*.15;
   for(int n=0;n<3;n++){
    vec2 center=n==0?vec2(-1.9,.05):n==1?vec2(2.4,-.23):vec2(.43,1.17);
    vec2 q=(st-center)/(n==2?vec2(2.48,1.22):vec2(2.15,1.83));
    float d=length(q+vec2(grain2-.5,wet-.5)*.57)/spread+.45*(wet-.44)+noise(st*8.)*.082;
    vec3 dye=n==0?vec3(.89,.43,.32):n==1?vec3(.89,.65,.25):vec3(.59,.51,.66);
    float pool=(1.-smoothstep(.93,1.32,d))*(.31+.62*wet)+.115*exp(-abs(d-1.22)*45.);
    float tide=abs(d-(1.14+.09*noise(st*16.)));
    pool+=.10*exp(-tide*23.)+.12*(noise(st*42.)-.45)*(1.-smoothstep(.85,1.27,d));
    base=mix(base,dye,pool*(.20+.63*bloom+.18*energy)*(n==2?.61:1.));
   }
   vec3 unruled=base;
   vec2 drafting=st-vec2(.1,-.28);
   float radius=length(drafting);
   float rays=line(sin(atan(drafting.y,drafting.x)*16.+.26)*radius*.0625,.002);
   float arcs=line(radius-2.85,.003)+line(radius-2.92,.002)+line(radius-3.74,.002);
   vec2 plan=vec2(dot(st,vec2(.94,.33)),dot(st,vec2(-.33,.94)));
   vec2 ruler=abs(fract(plan/vec2(1.37,1.79)+.5)-.5)*vec2(1.37,1.79);
   float working=line(min(ruler.x,ruler.y),.002)*smoothstep(.38,.60,grain2);
   base=mix(base,graphite,.27*working*smoothstep(.35,1.2,radius)*(1.-smoothstep(3.9,4.8,radius)));
   base=mix(base,graphite,clamp((rays+arcs)*smoothstep(.26,.65,grain2)*.34,0.,.39));
   base=mix(unruled,base,1.-smoothstep(.19,.53,arrival));
   vec2 flank=vec2(abs(st.x),st.y);
   for(int j=0;j<3;j++){
     vec2 slot=flank-(j==0?vec2(3.83,.77):j==1?vec2(1.48,2.40):vec2(3.16,-2.61));
     slot.x+=slot.y*.43;
     float slit=max(abs(slot.x)-.20,abs(slot.y)-.035);
     base=mix(base,graphite,1.-smoothstep(-.003,.009,slit));
     slot.y-=.067;slot.x+=.05;
     float tab=max(abs(slot.x+slot.y*.65)-.151,abs(slot.y)-.048);
     base=mix(base,vec3(.92,.84,.72),1.-smoothstep(0.,.008,tab));
   }
   float court=max(abs(st.x+.18)-1.04,abs(st.y+.30)-1.13);
   float hollow=(1.-smoothstep(-.13,.14,court))*smoothstep(.72,.99,bloom);
   base=mix(base,vec3(.39,.285,.255),hollow*(.34+.12*hatch(st)+.14*shade));
   base*=.89+.11*smoothstep(.0,.28,abs(st.x));
 }else if(material==2){
   float deckle=st.y+.003*sin(st.x*2.7)+.002*noise(st*18.);
   float edges=.5+.5*sin(deckle*421.);
   float signature=.5+.5*sin(deckle*77.+.4*sin(st.x*1.6));
   base=parchment*(.46+.33*edges+.21*signature);
 }else if(material==3){base=vec3(.23,.18,.205)*(.89+.13*noise(st*200.));}
 else if(material==5)base=vec3(.98,.85,.66);
 else if(material==6)base=vec3(.995,.872,.755);
 else if(material==7)base=vec3(.92,.854,.84);
 else if(material==8)base=graphite;
 else if(material==9)base=oxide;
 else if(material==10)base=vec3(.91,.67,.34);
 else if(material==11){
   base=st.y>0.?vec3(.92,.67,.35):vec3(.45,.40,.55);
   vec2 dialUV=st/.80;
   float radial=length(dialUV);
   vec2 sun=dialUV*.55-vec2(0.,.229),moon=dialUV*.55-vec2(0.,-.223);
   float sunR=length(sun),moonR=length(moon);
   float rays=line(sin(atan(sun.y,sun.x)*6.)*.05,.007)*smoothstep(.082,.096,sunR)*(1.-smoothstep(.141,.15,sunR));
   float sunInk=max(1.-smoothstep(.073,.080,sunR),rays);
   float crescent=(1.-smoothstep(.112,.12,moonR))*smoothstep(.087,.095,length(moon-vec2(.047,.031)));
   base=mix(base,graphite,sunInk);base=mix(base,parchment,crescent);
   float engraved=line(sin(atan(st.y,st.x)*30.)*.08,.009)*smoothstep(.76,.80,radial);
   base=mix(base,graphite,.78*engraved);
   base=mix(base,vec3(.76,.53,.26),smoothstep(.90,.92,radial));
   base=mix(base,graphite,line(radial-.925,.009)+line(radial-.985,.008));
   base=mix(base,vec3(.93,.73,.41)*(1.-.39*radial/.075),1.-smoothstep(.06,.075,radial));
 }
 vec3 light=normalize(vec3(-.81,1.,.58));
 float face=.955+.118*dot(N,light);
 float occlusion=shade*(material==0?.46:.39);
 base*=vec3(face)*(1.-occlusion*vec3(.73,.97,1.08));
 if((material>=4 && material<=7 || material==12))base*=mix(vec3(.95,.79,.69),vec3(1),max(closingCard,smoothstep(.0,1.25,world.y+.23*grain2)));
 if((material>=4 && material<=7 || material==12)){
   float e=min(min(rim.x,rim.y),min(rim.z,rim.w));
   float contour=line(e,.0040),core=line(e-.013,.003);
   float hatching=max(hatch(st),.56*hatch(st*vec2(-1.,1.)))*max(.48*smoothstep(.15,.80,shade),.32*(1.-smoothstep(-.36,-.10,dot(N,light))));
   base=mix(base,graphite,hatching*.34);
   base=mix(base,vec3(1.,.959,.86),core*.52);
   base=mix(base,graphite,contour*.94);
   float foldTick=0.;
   if(material==12){
     vec2 corner=vec2(rim.w,rim.z);
     float dash=line(corner.x-.035,.013)*(1.-smoothstep(.085,.136,corner.y));
     float vee=line(corner.y-.027-.37*corner.x,.011)*(1.-smoothstep(.068,.135,corner.x));
     foldTick=max(foldTick,max(dash,vee));
   }
   base=mix(base,vec3(.76,.19,.055),foldTick);
 }
 base*=.975+.035*grain2+.016*(grain-.5)+.013*(tooth-.5)+.014*(fibre-.5);
 base*=mix(vec3(1),tint,.105);
 vec2 film=gl_FragCoord.xy/size;
 float vignette=1.-.13*dot(film-.5,film-.5)*2.;
 base*=vignette*(.96+.06*energy);
 base=mix(base,base*vec3(.47,.55,.72)+vec3(.034,.032,.066),night*.90);
 // The moving sheet carries the last shadow projection. Tin-gold radial
 // scoring and cold blue ink on the flyleaf stay behind the rising cuts.
 if(theatre>0. && material==1){
   float back=1.-smoothstep(-.105,.09,st.x);
   vec2 card=vec2(-st.y-.11,-st.x-1.10);
   float r=length(card),a=atan(card.y,card.x);
   vec3 blue=mix(vec3(.073,.092,.185),vec3(.39,.30,.34),.28*grain2+.69*exp(-r*.37));
   float rays=line(sin(a*32.)*r*.03125,.0032)*smoothstep(.88,1.63,r);
   float band=line(r-1.73,.014)+line(r-1.84,.005)+line(r-2.85,.004);
   float ticks=line(sin(a*78.)*r/78.,.0035)*(1.-smoothstep(.037,.062,abs(r-1.64)));
   vec2 cell=card*3.65,pt=floor(cell);
   float stars=(1.-smoothstep(.009,.058,length(fract(cell)-.5)))*step(.80,hash(pt+edition))*smoothstep(1.75,2.,r);
   float leaf=max(abs(st.x+2.5)-2.27,abs(st.y)-3.36);
   float gilt=max(line(leaf,.008),line(leaf+.053,.004));
   float foil=clamp(.19*rays+.72*band+.83*ticks+stars+.65*gilt,0.,1.);
   blue=mix(blue,vec3(1.,.75,.37),foil*(.55+.45*grain2));
   // A narrow slit in the projection opens into a foil sun on the
   // upright page. The staircase and its arch mask the disc in depth.
   vec2 polar=card-vec2(.13+.05*dawn,-.23+.40*dawn);
   float radius=length(polar);
   float disc=length(polar/vec2(.035+.179*dawn,.214));
   float sun=1.-smoothstep(.97,1.+fwidth(disc),disc);
   float reach=.093+.84*dawn;
   blue+=vec3(1.,.51,.155)*exp(-radius*radius/reach)*(.58+.23*energy);
   blue+=vec3(.91,.42,.09)*exp(-radius*3.1)*reach;
   blue+=vec3(.68,.27,.078)*sun+vec3(.85,.51,.22)*line(radius-.278,.006)*dawn;
   // Overlapping cut-paper ridges, picked out by the light behind them.
   for(int j=0;j<3;j++){
     float layer=float(j);
     float y=card.y+.33+layer*.148-.083*sin(5.*card.x+layer)-.15*noise(vec2(7.*card.x,layer*4.));
     vec3 mountain=mix(vec3(.78,.33,.15),vec3(.22,.15,.25),.47*layer);
     float edge=1.-smoothstep(-.007,.007,y);
     float field=(1.-smoothstep(.54,.91,abs(card.x-.13)))*smoothstep(-1.22,-.62,card.y);
     blue=mix(blue,mountain+.09*grain2+.32*line(y,.006),edge*field*dawn);
   }
   float light=exp(-1.54*(st.y+.11)*(st.y+.11)-.18*abs(st.x-1.18));
   vec3 floorInk=mix(vec3(.19,.168,.24),vec3(.89,.64,.41),light);
   floorInk+=vec3(.15,.077,.037)*line(abs(st.y+.11)-.63,.012);
   float path=1.-smoothstep(.47+.12*abs(st.x),.55+.18*abs(st.x),abs(st.y+.11));
   floorInk+=vec3(.55,.38,.16)*path*dawn*exp(-abs(st.x)*.59);
   base=mix(base,mix(floorInk,blue,back)*(.96+.12*grain2+.034*tooth)*(1.-.48*shade),theatre);
 }else if(theatre>0. && material>=4){
   vec3 through=world-vec3(.10,1.08,-.24);
   float hot=exp(-.90*dot(through,through));
   float rimLight=1.-smoothstep(.015,.05,min(min(rim.x,rim.y),min(rim.z,rim.w)));
   base+=theatre*dawn*vec3(1.,.55,.16)*(.12+.46*hot+.12*rimLight);
 }
 if(arrival>0.){
   float p=1.-arrival;
   vec2 tex=.5+.5*vec2(-world.z*size.y/size.x,(world.y-plate.w)*plate.z-world.x*plate.y)/plate.x;
   float border=.5-max(abs(tex.x-.5),abs(tex.y-.5));
   float mask=smoothstep(-.004,.003+.108*smoothstep(.04,.31,p),border);
   vec3 projected=texture(room,clamp(tex,0.,1.)).rgb;
   float power=dot(projected,vec3(.24,.63,.13));
   float fold=material>=4?smoothstep(.11,.35,p):smoothstep(.12,.74,p);
   // Preserve the projected arches while the light resolves into ink.
   // The illuminated paper lifts first and casts a real shadow.
   float light=smoothstep(.11,.78,power);
   vec3 dye=mix(.69*base,base+vec3(.19,.14,.088)*light,smoothstep(.075,.4,power));
   vec3 print=mix(projected,dye,fold);
   float release=material>=4?smoothstep(.12,.44,p):smoothstep(.38,.83,p);
   base=mix(base,print,(1.-release)*mix(1.,mask,smoothstep(.0,.13,p)));
 }
 if(lastPage>0. && material==1){
   vec2 local=vec2(abs(st.x)-2.5,-st.y);
   vec2 extent=plate.x*vec2(size.x/size.y,1.);
   vec2 registered=.5+.5*local/extent;
   vec2 b=abs(local)-extent;
   float gap=max(b.x,b.y);
   float lip=abs(gap-.043);
   float relief=1.-smoothstep(.006,.014,lip);
   float ribbon=1.-smoothstep(.002,.010,abs(gap-.087));
   float r=length(local);
   float a=atan(local.y,local.x+.00001);
   float stars=abs(fract(a*7.63944)-.5);
   float star=line(r-1.42,.006)+line(r-1.47,.012)+line(r-1.76,.006);
   star+=line(stars,.022)*smoothstep(.42,.51,r)*(1.-smoothstep(1.4,1.5,r))*.62;
   float cut=step(0.,st.x);
   vec3 cotton=vec3(.961,.889,.758)+.027*(grain-.5)+.011*(tooth-.5);
   vec3 gold=mix(vec3(.58,.30,.081),vec3(.92,.70,.31),grain2);
   vec3 field=mix(vec3(.103,.14,.196),cotton,cut);
   field=mix(field,gold,max((1.-cut)*min(1.,star),max(relief,ribbon)));
   if(st.x>0. && gap<=0.) field=texture(room,registered).rgb;
   float side=1.-smoothstep(.13,.60,lastPage);
   vec3 light=vec3(1.)-side*(vec3(.05,.072,.10)+shade*vec3(.25,.33,.36));
   // The page is already printed when the cover lifts.
   base=field*light;
 }
 if(material==0)base=mix(base,mix(vec3(.245,.196,.183),vec3(.94,.862,.748),studio),
   smoothstep(7.,32.,length(world.xz)));
 color=vec4(mix(base,vec3(dot(base,vec3(.27,.64,.09))),mono),1.);
}`;
  function create(ctx){
    const drawLyrics=globalThis.EpochVizParadoxLyrics?.create(ctx,7)||(()=>{});
    const G=ctx.gl,gl=G.gl,hash=new URLSearchParams(location.hash.slice(1));
    const edition=ctx.rand()*13;
    const fixed=new URLSearchParams(location.search).get('shots')==='1' && hash.has('t');
    let W=2,H=2,beat=0,posed=null,previous=0,kick=0,snare=0,energy=0,hat=0,drop=0;
    let vao,buffer,lit,shadow,copy,target,map,depth,depthMap,oldW=0,oldH=0;
    const history=[];
    let data=new Float32Array(180000),count=0;
    function program(vs,fs){
      const p=vs?G.createProgram(vs,fs):G.createFullscreenProgram(fs),u={};
      for(let n=0;n<gl.getProgramParameter(p,gl.ACTIVE_UNIFORMS);n++){
        const key=gl.getActiveUniform(p,n).name; u[key]=gl.getUniformLocation(p,key);
      }
      return {p,u};
    }
    function attach(fbo,rb,w,h){
      gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);gl.bindRenderbuffer(gl.RENDERBUFFER,rb);
      gl.renderbufferStorage(gl.RENDERBUFFER,gl.DEPTH_COMPONENT16,w,h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,rb);
    }
    function warmup(finish=false){
      if(!lit){
        lit=program(VS,FS);
        if(!finish)return false;
      }
      shadow ||= program(SHADOW_VS,SHADOW_FS);
      return true;
    }
    function init(){
      warmup(true);
      copy=program(null,'#version 300 es\nprecision highp float;in vec2 v_uv;uniform sampler2D image;out vec4 o;void main(){o=texture(image,v_uv);}');
      buffer=G.createBuffer(); vao=G.createVertexArray();gl.bindVertexArray(vao);gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
      [[3,0],[2,3],[4,5],[1,9]].forEach(([size,offset],n)=>{
        gl.enableVertexAttribArray(n);gl.vertexAttribPointer(n,size,gl.FLOAT,false,40,offset*4);
      });
      target=G.createTarget(2,2,{type:'byte'});depth=G.createRenderbuffer();
      const side=ctx.quality==='tile'||ctx.quality==='mini'?384:1024;
      map=G.createTarget(side,side,{type:'byte'});depthMap=G.createRenderbuffer();attach(map.fbo,depthMap,side,side);
    }
    const corners=new Float32Array(40),cutPlanes=new Float64Array(12);
    const quadIndices=[0,1,2,0,2,3];
    function polygon(points,kind,coords,tag){
      const size=points.length;
      // Reuse the four corner records and edge planes for every physical cut.
      // Decorative ink and page edges never read perimeter distances.
      const contour=(kind>=4 && kind<=7 || kind===12) && tag!=='uncut';
      if(contour){
        const origin=points[0],b=points[1],c=points[2];
        const bx=b[0]-origin[0],by=b[1]-origin[1],bz=b[2]-origin[2];
        const cx=c[0]-origin[0],cy=c[1]-origin[1],cz=c[2]-origin[2];
        const nx=by*cz-bz*cy,ny=bz*cx-bx*cz,nz=bx*cy-by*cx;
        for(let j=0;j<size;j++){
          const start=points[j],end=points[(j+1)%size];
          const dx=end[0]-start[0],dy=end[1]-start[1],dz=end[2]-start[2];
          const ex=ny*dz-nz*dy,ey=nz*dx-nx*dz,ez=nx*dy-ny*dx;
          const length=Math.sqrt(ex*ex+ey*ey+ez*ez)||1;
          cutPlanes[j*3]=ex/length;cutPlanes[j*3+1]=ey/length;cutPlanes[j*3+2]=ez/length;
        }
      }
      for(let j=0;j<size;j++){
        const [x,y,z]=points[j],offset=j*10;
        corners[offset]=x;corners[offset+1]=y;corners[offset+2]=z;
        corners[offset+3]=coords?coords[j][0]:x+z*.74;
        corners[offset+4]=coords?coords[j][1]:y+z*.29;
        for(let k=0;k<4;k++){
          let distance=10;
          if(contour && k<size && !(tag==='skirt' && k%2===1)){
            const start=points[k],l=k*3;
            distance=Math.abs((x-start[0])*cutPlanes[l]+(y-start[1])*cutPlanes[l+1]+(z-start[2])*cutPlanes[l+2]);
          }
          corners[offset+5+k]=distance;
        }
        corners[offset+9]=kind;
      }
      if(count+60>data.length){const grown=new Float32Array(data.length*2);grown.set(data);data=grown;}
      for(let j=0;j<(size-2)*3;j++){
        const corner=quadIndices[j];
        for(let k=corner*10;k<corner*10+10;k++)data[count++]=corners[k];
      }
    }
    return {
      drawLyrics,resize(w,h){W=w;H=h;},pose(s){posed=s;},isMorphing(){return false;},isReadyForExit(){return true;},
      trace(){return history.slice();},
      warmup,
      get stats(){return {chapter:chapters[previous],beat};},
      prepareHandoff(kind,role){if(role==='in'){beat=kick=snare=hat=drop=energy=previous=0;posed=null;history.length=0;}},
      frame(audio,t,dt,opts={}){
        if(!map)init();
        const hand=opts.handoff;
        const duration=opts.durationBeats||(fixed?(Number(hash.get('acts'))||(ctx.mode==='home'?128:72)):ctx.mode==='home'?480:360);
        if(!posed && !hand)beat+=dt*(audio.bpm|| (opts.durationBeats?100:120))/60;
        let s=cue(beat,duration);
        if(posed){
          const i=Math.max(0,chapters.indexOf(posed.a)),p=clamp(posed.p??(posed.at==null?.5:posed.at/16));
          s={i,p,beat:mix(bars[i],bars[i+1],p)*4};
        }
        const w=opts.outW||W,h=opts.outH||H;
        const exit=hand?.role==='out'?epilogue(hand.p,w/h):null;
        if(hand)s=exit?{i:6,p:1-exit.angle/PI,theta:exit.angle,beat:340,exit:true}:{i:0,p:0,beat:0};
        if(!posed && !hand && s.i!==previous){
          history.push({t,end:t,kind:'book-cue',a:chapters[previous],b:chapters[s.i],held:false,beats:s.beat});
        }
        previous=s.i;
        kick=audio.kick?.hit?audio.kick.strength:kick*Math.exp(-dt*6);
        snare=audio.snare?.hit?audio.snare.strength:snare*Math.exp(-dt*5);
        hat=audio.hat?.hit?audio.hat.strength:hat*Math.exp(-dt*10);
        const amplitude=(audio.section==='drop'? .8:audio.section==='build'?.52:.16)+.20*(audio.bass||0);
        energy=posed?amplitude:mix(energy,amplitude,1-Math.exp(-dt*4));
        drop=audio.drop?1:drop*Math.exp(-dt*.95);
        const arriving=hand?.role==='in';
        const lift=arriving?smooth((hand.p-.135)/.60):1;
        count=0;scene({...s,kick,snare,hat,drop,lift},polygon);
        let [yaw,elev,span,x,y,z,persp]=camera(s.i,s.p,s.beat,w/h);
        const entry=arriving?prologue(hand.p,w/h):null;
        if(entry)[yaw,elev,span,x,y,z,persp]=entry.pose;
        if(exit)[yaw,elev,span,x,y,z,persp]=exit.pose;
        const eye=[Math.sin(yaw)*Math.cos(elev),Math.sin(elev),Math.cos(yaw)*Math.cos(elev)];
        const right=unit(cross([0,1,0],eye)),up=cross(eye,right);
        const fullBudget=w*h>3.2e6?1536000:2073600;
        const budget={tile:90000,mini:190000,home:680000,full:fullBudget}[ctx.quality]||fullBudget;
        const scale=Math.min(1,Math.sqrt(budget/(w*h))),iw=Math.max(2,Math.round(w*scale)),ih=Math.max(2,Math.round(h*scale));
        if(iw!==oldW||ih!==oldH){target.resize(iw,ih);attach(target.fbo,depth,iw,ih);oldW=iw;oldH=ih;}
        gl.bindVertexArray(vao);gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
        gl.bufferData(gl.ARRAY_BUFFER,data.subarray(0,count),gl.DYNAMIC_DRAW);
        gl.disable(gl.BLEND);gl.disable(gl.CULL_FACE);gl.enable(gl.DEPTH_TEST);gl.depthMask(true);gl.depthFunc(gl.LEQUAL);
        map.bind();gl.clearColor(0,0,0,1);gl.clearDepth(1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
        gl.useProgram(shadow.p);gl.drawArrays(gl.TRIANGLES,0,count/10);
        gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH_ATTACHMENT]);
        // Keep the last night exposure as the closed book starts to open.
        const opening=hand?.role==='out'?smooth(hand.p/.36):1;
        const studio=s.i===0?smooth((s.p-.28)/.72):s.i===6?(exit?opening:1-smooth(s.p)):s.i===7?0:1;
        target.bind();gl.clearColor(mix(.245,.94,studio),mix(.196,.862,studio),mix(.183,.748,studio),1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
        gl.useProgram(lit.p);const u=lit.u;
        gl.uniform3fv(u.eye,eye);gl.uniform3fv(u.right,right);gl.uniform3fv(u.up,up);gl.uniform3fv(u.aim,[x,y,z]);
        gl.uniform2f(u.size,iw,ih);gl.uniform1f(u.span,span/1.53);gl.uniform1f(u.persp,persp);
        gl.uniform1f(u.closingCard,s.i===6?opening:0);gl.uniform1f(u.edition,edition);gl.uniform1f(u.mono,ctx.palette?.id==='mono'?1:0);
        gl.uniform3fv(u.tint,(ctx.palette?.rgb?.[1]||[255,226,196]).map(v=>v/255));
        const darkness=s.i===0?.34*(1-s.p):s.i===6?smooth(s.p):s.i===7?1:0;
        const bloom=s.i===0?.12:s.i===1?mix(.12,.67,smooth(s.p)):s.i===2?.67:
          s.i===3?mix(.67,1,smooth(s.p/.14)):s.i===6?1-.18*smooth(s.p):s.i===7?0:1;
        gl.uniform1f(u.bloom,hand?.role==='out'?.28*opening:bloom);gl.uniform1f(u.studio,studio);gl.uniform1f(u.night,darkness);gl.uniform1f(u.energy,energy);
        gl.uniform1f(u.lastPage,hand?.kind==='7to8'?hand.p:0);
        if(entry)gl.uniform4fv(u.plate,entry.print);
        if(exit)gl.uniform4f(u.plate,exit.half,0,0,0);
        const theatre=s.i===0?1:s.i===1?1-smooth(s.p/.91):0;
        gl.uniform1f(u.theatre,theatre);
        // The cover and first spread are navy. Gilt gives way to ink
        // as the page turns into the light, then returns on the cover.
        drawLyrics.foil=smooth((Math.max(theatre,darkness)-.38)/.3);
        gl.uniform1f(u.dawn,entry?smooth((hand.p-.41)/.59)*.72:s.i===0?.72+.28*smooth(s.p):1);
        gl.uniform1f(u.arrival,entry && hand.source?1-hand.p:0);
        gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,hand?.source||map.texture);gl.uniform1i(u.room,1);
        gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,map.texture);gl.uniform1i(u.shadows,0);
        gl.drawArrays(gl.TRIANGLES,0,count/10);
        gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH_ATTACHMENT]);
        gl.disable(gl.DEPTH_TEST);gl.bindVertexArray(null);
        gl.bindFramebuffer(gl.FRAMEBUFFER,opts.outFbo||null);gl.viewport(0,0,w,h);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.useProgram(copy.p);gl.bindTexture(gl.TEXTURE_2D,target.texture);gl.uniform1i(copy.u.image,0);G.drawFullscreen();
        if(!opts.journeyLyrics)drawLyrics(audio,t,w,h);
      },
      dispose(){target?.dispose();map?.dispose();}
    };
  }
  if(typeof module!=='undefined' && module.exports)module.exports={chapters,bars,cue,camera,prologue,epilogue,closing,linkage,fold,gutterV,gutterBox,scene};
  if(typeof EpochViz!=='undefined')(EpochViz._paradoxActs=EpochViz._paradoxActs||{}).act7={create};
})();
