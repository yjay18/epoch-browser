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
    return {i,p:(bar-bars[i])/(bars[i+1]-bars[i]),beat:bar*4};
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
  const styles={desk:0,page:1,edge:2,cloth:3,paper:4,ochre:5,peach:6,violet:7,ink:8,red:9,gold:10,dial:11};
  const {desk,page,edge,cloth,paper,ochre,peach,violet,ink,red,gold,dial}=styles;
  // Each panel carries its own local UVs and distances to the cut perimeter.
  // Internal triangulation edges have no ink.
  function scene(state,emit) {
    const {i,p,beat,kick,snare}=state;
    const wave=(rate,phase=0)=>(1+Math.sin(beat*rate+phase))/2;
    const turn=i===2?(p*4)%1:0;
    const stage=i===2?Math.min(3,Math.floor(p*4)):0;
    const angle=state.theta??(i===0?PI*.5:i===1?PI*mix(.5,1,smooth(p)):i===6?PI*(1-smooth(p)):i===7?0:PI);
    const leftRot=angle-PI;
    let place=v=>v, setWorld=v=>v, axes=linkage(PI), mechanism=null;
    function poly(points,style,uv,tag='') { emit(points.map(place),style,uv,tag,mechanism); }
    function wall(x,y,z,w,h,style=paper,tag) {
      poly([[x,y,z],[x+w,y,z],[x+w,y+h,z],[x,y+h,z]],style,[[0,0],[w,0],[w,h],[0,h]],tag);
    }
    function deck(x,y,z,w,d,style=paper) {
      poly([[x,y,z],[x+w,y,z],[x+w,y,z+d],[x,y,z+d]],style,[[x,z],[x+w,z],[x+w,z+d],[x,z+d]]);
    }
    deck(-55,-.34,-55,110,110,desk);
    // Cloth casing, layered deckle, inset endpapers and the curved cloth joint.
    for(const side of [1,-1]) {
      place=v=>leaf(v,side<0?leftRot:0);
      const x=side<0?-5.1:0;
      deck(x,-.275,-3.69,5.1,7.38,cloth);
      deck(x,-.32,-3.69,5.1,7.38,cloth);
      wall(x,-.32,3.69,5.1,.045,cloth);
      const outer=side*5;

      poly([[outer,-.25,-3.6],[outer,-.25,3.6],[outer,0,3.6],[outer,0,-3.6]],edge,[[0,0],[7.2,0],[7.2,.25],[0,.25]]);
      deck(Math.min(0,outer),-.25,-3.6,5,7.2,page);
      for(let n=0;n<18;n++){
        const a=side*5*(n/18)**1.5,b=side*5*((n+1)/18)**1.5;
        const height=x=>-.142*Math.exp(-Math.abs(x)*3.1)+.043*Math.sin(Math.PI*Math.abs(x)/5);
        const ay=height(a),by=height(b);
        poly([[a,ay,-3.6],[b,by,-3.6],[b,by,3.6],[a,ay,3.6]],page,[[a,-3.6],[b,-3.6],[b,3.6],[a,3.6]]);
        for(const z of [-3.6,3.6]){
          poly([[a,-.25,z],[b,-.25,z],[b,by,z],[a,ay,z]],edge,[[a,0],[b,0],[b,by+.25],[a,ay+.25]]);
          for(let k=1;k<5;k++){
            const layer=k/5,lip=z+Math.sign(z)*.013*Math.sin(k*2.7);
            const ya=mix(-.25,ay,layer),yb=mix(-.25,by,layer);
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
      poly([[.13*Math.cos(a),-.21-.116*Math.sin(a),-3.68],[.13*Math.cos(a),-.21-.116*Math.sin(a),3.68],[.13*Math.cos(b),-.21-.116*Math.sin(b),3.68],[.13*Math.cos(b),-.21-.116*Math.sin(b),-3.68]],cloth);
    }
    // A turning leaf carries its own set of cuts. The next spread underneath
    // stays articulated while the travelling leaf folds its relief into itself.
    const flip=i===2?clamp(smooth(turn)+.012*kick*Math.sin(2*PI*turn)):0;
    const moving=i===2?PI*flip:0;
    // The illustrations sit on the stiff middle of the sheet. Two thinner
    // margins bend around it; integrating their tangent keeps the sheet length.
    let curlX=0,curlY=0;
    if(i===2 && flip>.0001 && flip<.9999){
      place=v=>v;
      let x=0,y=.011;
      const bend=Math.sin(flip*PI)*.92;
      for(let j=0;j<50;j++){
        const u=(j+.5)*.10;
        const tilt=moving-bend*(Math.max(0,1-u/.8)+.88*Math.max(0,(u-4.5)/.5));
        const nx=x+.1*Math.cos(tilt),ny=y+.1*Math.sin(tilt);
        poly([[x,y,-3.52],[nx,ny,-3.52],[nx,ny,3.52],[x,y,3.52]],page,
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
    function assembly(x,z,yaw,theta,fn,rotation=0,base=0) {
      axes=linkage(theta);
      base*=Math.sin(angle/2);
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
    // main strip closes. Its two basis vectors remain orthogonal unit vectors.
    function wing(x,y,z,height,depth,side,style,pointed=false) {
      depth=Math.min(depth,height*.72);
      const [rise,slide]=axes,hinge=fold([x,y,z],axes);
      const sideAxis=[side*slide,rise*slide,-rise*rise];
      const at=(d,h)=>setWorld(hinge.map((v,k)=>v+sideAxis[k]*d+[0,rise,slide][k]*h));
      const verts=pointed?[at(0,0),at(depth,0),at(depth*.77,height*.70),at(0,height)]:
        [at(0,0),at(depth,0),at(depth,height-depth),at(0,height)];
      emit(verts,style,[[0,0],[depth,0],[depth,height],[0,height]],'return',mechanism);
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
          wall(lo,y,z+offset,cell/2-r,h,style);
          wall(mid+r,y,z+offset,hi-mid-r,h,style);
          for(let a=0;a<14;a++){
            const l=PI*(1-a/14),k=l-PI/14;
            const x1=mid+r*Math.cos(l),x2=mid+r*Math.cos(k);
            const y1=y+spring+r*Math.sin(l),y2=y+spring+r*Math.sin(k);
            poly([[x1,y1,z+offset],[x2,y2,z+offset],[x2,y+h,z+offset],[x1,y+h,z+offset]],style,undefined,'uncut');
            const r2=Math.min(cell*.46,h*.492,r+.052);
            poly([[x1,y1,z+offset],[x2,y2,z+offset],[mid+r2*Math.cos(k),y+spring+r2*Math.sin(k),z+offset],[mid+r2*Math.cos(l),y+spring+r2*Math.sin(l),z+offset]],ochre);
          }
        }
      }
      const tuck=Math.min(d,(cell/2-r)*.94);
      wing(x,y,z+d,h,tuck,1,style);wing(x+w,y,z+d,h,tuck,-1,style);
      deck(x-.025,y+h,z-.02,w+.05,d+.04);
    }
    function obelisk(x,y,z,w,h) {
      // Two cut leaves share a crease at the summit. The splayed return
      // is another V with an invariant ridge and equal-length base rays.
      const tip=[x+w*.06,y+h,z],mid=[x,y,z];
      poly([[x-w*.5,y,z],mid,tip],ochre);
      poly([mid,[x+w*.5,y,z],tip],paper);
      poly([[x-w*.5,y,z],tip,[x-w*.42,y+h*.63,z]],peach);
      wing(x,y,z,h,w*.49,-1,peach,true);
    }
    function flight(x,z,y,dx,dz,dy,n,width,arrows=false) {
      const alongX=Math.abs(dx)>0, sx=dx/n,sz=dz/n,sh=dy/n;
      for(let j=0;j<n;j++){
        const a=x+j*sx,b=z+j*sz,h=y+j*sh;
        const lx=alongX?Math.min(a,a+sx):a-width/2, lz=alongX?b-width/2:Math.min(b,b+sz);
        const w=alongX?Math.abs(sx):width,d=alongX?width:Math.abs(sz);
        wall(lx,.004,lz+d,w,h-.004,paper,alongX?'skirt':undefined);
        if(!alongX || j===0 || j===n-1){
          wing(lx,.004,lz+d,h-.004,Math.min(w*.47,d),1,peach);wing(lx+w,.004,lz+d,h-.004,Math.min(w*.47,d),-1,ochre);
        }
        deck(lx,h,lz,w,d);
        if(arrows && j%3===Math.floor(beat)%3) {
          const cx=lx+w/2,cz=lz+d/2,ax=alongX?Math.sign(dx):0,az=alongX?0:Math.sign(dz);
          poly([[cx+.06*ax,h+.002,cz+.06*az],[cx-.045*ax+.024*az,h+.002,cz-.045*az-.024*ax],[cx-.045*ax-.024*az,h+.002,cz-.045*az+.024*ax]],red);
        }
      }
    }
    const unfolding=i===0?0:i===1?smooth(p):i===6?1-smooth(p):i===7?0:1;
    const travel=clamp(angle/PI);
    const drive=(i===3 && state.theta==null?PI*(.58+.42*smooth(p/(.12-.065*(state.drop||0)))):
      i>=3?PI*smooth((travel-.52)/.48):angle)*(1-(i===5?0:.009*kick*Math.sin(PI*p)));
    // Left and right keep their glued pieces when the book closes.
    function mount(x,z,yaw,fn,actuation=drive,turning=false) {
      const rot=x<0?leftRot:turning?moving:0;
      assembly(x,z,yaw,actuation,fn,rot,.05);
    }
    function spread(index,side,theta,rotation,back=false) {
      const designs=[
        ()=>{arcade(-1.07,0,-.25,2.14,1.52,.46,2,peach);},
        ()=>{box(-.65,0,-.29,1.30,.72,.58,paper);obelisk(0,.72,.19,.96,2.15);},
        ()=>{arcade(-1.18,0,-.22,2.36,.91,.44,3,ochre);flight(-1.16,.255,.93,0,1.22,-.85,9,.39);},
        ()=>{arcade(-.80,0,-.28,1.60,1.72,.56,1,paper);box(-.56,1.72,-.20,1.12,.33,.40,peach);},
      ];
      // On the verso the outward normal points through the back of the leaf.
      // Reflect the local relief before rotating the whole leaf around its spine.
      assembly(side*2.45,-.32,side*.19,theta*smooth(theta/PI),()=>{
        if(rotation!==0){
          const uncurled=setWorld;
          setWorld=([x,h,z])=>{
            const v=uncurled([x,back?-h:h,z]);
            return [v[0]+curlX,v[1]+curlY,v[2]];
          };
        }
        designs[index%4]();
        // Margin cutouts remain on the stiff stock beside the main plate.
        const margin=side*1.52;
        box(margin-.27,0,-.8,.54,.39,.33,peach);
        if(index%2)arcade(margin-.32,.39,-.77,.64,.65,.25,1,paper);
        else obelisk(margin,.39,-.48,.46,1.22);
      },rotation,(back?-1:1)*.025*Math.sin(theta/2));
    }
    if(i===2){
      const theta=PI*flip;
      spread(stage,-1,PI-theta,0);
      spread(stage+1,1,theta,0);
      if(flip>.0001 && flip<.9999){
        spread(stage,1,PI-theta,moving);
        spread(stage+1,1,theta,moving,true);
      }
    }
    if(!state.exit && i!==7 && i!==2){
      place=v=>v;
      mechanism=[0,0,0,angle,0,0];
      const rear=i>=3?-2.60:-.50;
      const hinge=gutterV(angle,.67,.91,i>=3?2.36:1.04,rear);
      poly([hinge[0],hinge[1],hinge[2]],paper);
      poly([hinge[0],hinge[2],hinge[3]],ochre);
      const box=gutterBox(angle,.57,.40,rear+.86);
      for(const [a,b] of [[1,2],[2,3]]){
        const away=v=>[v[0],v[1],v[2]+.32];
        poly([box[a],box[b],away(box[b]),away(box[a])],peach);
      }
    }
    mechanism=null;
    if(i>=1 && i<7 && i!==2 && !state.exit){
      const entire=i>=3;
      if(!entire){
        mount(2.6,.9,.42,()=>flight(-.92,0,.10,1.84,0,1.12,12,.52),PI*unfolding);
        mount(-2.2,-.55,-.3,()=>arcade(-1,0,0,2,1.36,.40,2,peach),PI*unfolding);
      }
      if(entire){
        const tab=i===4?Math.sin(beat*PI/4)*.26+snare*.045:0;
        const locations=[[-3.4,-1.25,-.53,1.62,2.0],[-2.08,-2.60,.07,1.38,1.63],[1.97,-2.70,-.06,1.68,2.44],[3.32,-1.04,-.48,1.14,1.64]];
        for(let j=0;j<locations.length;j++){
          const [x,z,r,w,h]=locations[j], slide=j===3?tab:0;
          mount(x+slide,z,r,()=>{
            arcade(-w/2,0,-.23,w,.93,.46,j%2+1,j%2?peach:ochre);
            box(-w*.26,.93,-.17,w*.52,.31,.34,violet);
            const shoulder=j%2?.54:.33;
            arcade(-w*.26,1.24,-.15,w*.52,shoulder,.30,2,paper);
            obelisk(0,1.24+shoulder,.10,w*.54,h-.24);
            if(j===0 || j===3){
              box(-w*.76,0,-.05,w*.25,.56,.27,peach);
              obelisk(-w*.64,.56,.1,w*.26,.91);
            }
          });
        }
        for(const side of [-1,1]) {
          mount(side*2.85,.57,side*.37,()=>{
            arcade(-.74,0,0,1.48,1.92,.34,1,side<0?peach:paper);
            flight(-.36,.365,1.18,0,1.34,-1.12,9,.48);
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
        const path=[[-1.32,.36,.25],[-1.32,.64,-1.30],[.92,.92,-1.30],[.92,1.20,.25+dz],[-1.32+dx,1.49,.25+dz]];
        // A score down the gutter divides both crossing flights. Each half
        // belongs to its own leaf even when the book is completely closed.
        const insertTravel=.055*Math.cos(angle/2)+1.52*linkage(drive)[0]*Math.cos(angle/2)/Math.max(.00001,Math.sin(angle/2));
        for(const [x,h,z] of path){
          assembly(Math.sign(x)*insertTravel,0,0,drive,()=>deck(x-.19,h,z-.19,.38,.38),x<0?leftRot:0,.054);
        }
        for(let j=0;j<4;j++){
          const [x0,y,z0]=path[j],[x1,yy,z1]=path[j+1];
          const insetX=.19*Math.sign(x1-x0),insetZ=.19*Math.sign(z1-z0);
          const x=x0+insetX,xx=x1-insetX,z=z0+insetZ,zz=z1-insetZ;
          const stops=x*xx<0?[0,-x/(xx-x),1]:[0,1];
          for(let k=1;k<stops.length;k++){
            const a=stops[k-1],b=stops[k],n=Math.max(1,Math.round((b-a)*7));
            const rotation=mix(x,xx,(a+b)/2)<0?leftRot:0;
            assembly(Math.sign(mix(x,xx,(a+b)/2))*insertTravel,0,0,drive,()=>flight(mix(x,xx,a),mix(z,zz,a),mix(y,yy,a),
              (xx-x)*(b-a),(zz-z)*(b-a),(yy-y)*(b-a),n,.38,i===5),rotation,.054);
          }
        }
        if(i===4){
          // The printed pull strip extends under the moving plinth; its
          // registration stripe passes behind the stationary keeper.
          assembly(3.32+tab,-1.04,-.48,drive,()=>deck(-.18,0,-.19,1.56,.38,peach),0,.046);
          mount(4.10,-1.42,-.48,()=>arcade(-.20,0,-.03,.4,.19,.18,1,ochre));
        }
        if(i===4 || i===5){
          mount(4.10,2.14,-.12,()=>{
            const r=.55,a=beat*PI/12;
            for(let n=0;n<36;n++){
              const b=a+2*PI*n/36,c=b+2*PI/36;
              poly([[0,.64,0],[r*Math.cos(b),.64+r*Math.sin(b),0],[r*Math.cos(c),.64+r*Math.sin(c),0]],dial,
                [[0,0],[r*Math.cos(b-a),r*Math.sin(b-a)],[r*Math.cos(c-a),r*Math.sin(c-a)]],'uncut');
            }
            for(let n=0;n<12;n++){
              const b=a+n*PI/6,c=b+.105,r=.49;
              poly([[r*Math.cos(b),.64+r*Math.sin(b),.01],[.39*Math.cos(b+.046),.64+.39*Math.sin(b+.046),.01],[r*Math.cos(c),.64+r*Math.sin(c),.01]],n<6?ochre:paper);
            }
            box(-.07,0,-.21,.14,.64,.18,ochre);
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
    if(i===7 || i===6){
      // Blind foil tooling on the outside board.
      place=v=>leaf([-v[0],-v[1],v[2]],leftRot);
      for(const inset of [.23,.28,.55]) {
        const x=.01+inset,w=5-2*inset,z=-3.65+inset,d=7.3-2*inset;
        deck(x,.323,z,w,.012,gold); deck(x,.323,z+d,w,.012,gold);
        deck(x,.323,z,.012,d,gold); deck(x+w,.323,z,.012,d,gold);
      }
      for(let n=0;n<48;n++){
        const a=n*PI/24,b=a+PI/24,r=n%2?.54:.86;
        poly([[2.55+.18*Math.cos(a),.324,.18*Math.sin(a)],[2.55+r*Math.cos(b),.324,r*Math.sin(b)],[2.55+.18*Math.cos(b),.324,.18*Math.sin(b)]],gold);
      }
    }
    place=v=>v;
    function rod(a,b,ra,rb,color,segments){
      const axis=unit(sub(b,a)),side=unit(cross(axis,[0,0,1])),up=cross(axis,side);
      const ring=(point,r,angle)=>point.map((v,k)=>v+r*(Math.cos(angle)*side[k]+Math.sin(angle)*up[k]));
      for(let j=0;j<segments;j++){
        const s=j*2*PI/segments,e=(j+1)*2*PI/segments;
        poly([ring(a,ra,s),ring(a,ra,e),ring(b,rb,e),ring(b,rb,s)],color,undefined,'uncut');
      }
    }
    const foot=[-6.64,-.32,-3.86],knuckle=[-6.91,2.38,-3.92],collar=[-5.88,3.37,-3.75];
    rod(foot,[-6.64,-.23,-3.86],.59,.48,cloth,18);
    rod(foot,knuckle,.042,.042,ink,8);
    rod(knuckle,collar,.036,.034,gold,8);
    rod(collar,[-5.62,3.05,-3.65],.125,.36,cloth,20);
    rod([-5.62,3.05,-3.65],[-5.60,3.035,-3.64],.355,.342,gold,20);
    if(i>=2 && i<=6){
      const dust=(i===2?.66+1.25*Math.sin(turn*PI):i===3?.84:.40)*(1+.4*snare);
      for(let n=0;n<56;n++){
        const f=(beat*.027+n*.618034)%1;
        const x=4.2*Math.sin(n*17.76)+.32*Math.sin(f*6+n),z=2.2*Math.cos(n*5.87);
        const y=.18+3.95*f,h=(.018+.095*wave(.09,n))*dust*Math.sin(PI*f)*(1+.4*(state.hat||0));
        poly([[x,y,z],[x+h,y+h*.52,z],[x+h*.32,y+h*(1+.35*kick),z+h*.42]],n%5?paper:ink);
      }
    }
  }


  const shots=[
    [.83,.34,4.0,0,.68,0],[.54,.48,5.75,-.10,.74,0],
    [.33,.34,4.36,0,.77,0],[.59,.48,4.60,0,1.04,-.2],
    [.25,.63,5.38,0,1.06,0],[.90,.48,4.63,.37,1.05,0],
    [.84,.41,3.55,.14,1.12,-.1],[.51,.64,5.68,2,.49,0],[.18,.79,4.96,2.4,.27,0]
  ];
  function camera(i,p,beat){
    const s=shots[i].map((v,n)=>mix(v,shots[i+1][n],smooth(p)));
    const swing=Math.sin(p*PI);
    s[0]+=.17*Math.sin(beat*.087)*swing;
    s[1]+=.055*Math.sin(beat*.079)*swing;
    s[2]-=.18*Math.sin(beat*.081)*swing;
    if(i===5){
      const lock=smooth(p/.44)*(1-smooth((p-.58)/.42));
      [.56,.57,2.48,0,1.02,0].forEach((v,n)=>s[n]=mix(s[n],v,lock));
    }
    return s;
  }
  const VS=`#version 300 es
layout(location=0) in vec3 point;
layout(location=1) in vec2 uv;
layout(location=2) in vec4 cuts;
layout(location=3) in float kind;
uniform vec3 right, up, eye, aim;
uniform vec2 size;
uniform float span;
out vec3 world; out vec2 st; out vec4 rim; flat out int material;
void main(){
 world=point; st=uv; rim=cuts; material=int(kind+.5);
 vec3 d=point-aim;
 gl_Position=vec4(dot(d,right)/span*size.y/size.x,dot(d,up)/span,-dot(d,eye)/50.,1.);
}`;
  const SHADOW_VS=`#version 300 es
layout(location=0) in vec3 point;
out float level;
void main(){level=(point.y+1.)/10.;gl_Position=vec4((point.xz-point.y*vec2(-.81,-.55))/9.,.95-level,1.);}`;
  const SHADOW_FS=`#version 300 es
precision highp float; in float level;out vec4 outColor;
void main(){float h=clamp(level,0.,1.)*255.;outColor=vec4(floor(h)/255.,fract(h),0.,1.);}`;
  const FS=`#version 300 es
precision highp float;
in vec3 world;in vec2 st;in vec4 rim;flat in int material;
uniform sampler2D shadows,room;
uniform vec3 tint;
uniform float energy,night,arrival,edition,mono;
uniform vec2 size;
out vec4 color;
float hash(vec2 p){vec3 a=fract(vec3(p.xyx)*.1031);a+=dot(a,a.yzx+33.33);return fract((a.x+a.y)*a.z);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);}
float wash(vec2 p){return noise(p)*.52+noise(p*2.08)*.27+noise(p*4.3)*.14+noise(p*9.3)*.07;}
float line(float d,float w){return 1.-smoothstep(w,w+max(fwidth(d)*.8,.001),abs(d));}
float hatch(vec2 q){float band=q.y*31.+q.x*18.+.075*sin(q.x*24.);return line((fract(band)-.5)/32.,.002)*smoothstep(.15,.55,noise(vec2(q.x*7.,floor(band))));}
float shadow(vec3 normal){
 vec2 uv=(world.xz-world.y*vec2(-.81,-.55))/18.+.5;
 float level=(world.y+1.)*.1+.0008, cover=0.;
 float facing=normal.y+dot(normal.xz,vec2(-.81,-.55));
 vec2 slope=abs(facing)>.05?-1.8*normal.xz/facing:vec2(0);
 for(int i=0;i<8;i++){
   float a=float(i)*2.39996;vec2 tap=vec2(cos(a),sin(a))*sqrt(float(i)+.5);
   vec2 offset=tap*.0012;
   float h=dot(texture(shadows,uv+offset).rg,vec2(1.,1./255.));
   float receiver=level+dot(slope,offset);
   cover+=smoothstep(receiver,receiver+.0008,h);
 }return cover*.125;
}
void main(){
 vec3 N=normalize(cross(dFdx(world),dFdy(world)));if(N.y<-.01)N=-N;
 float shade=shadow(N),tooth=hash(floor(st*370.)),grain=noise(st*vec2(68.,124.));
 float grain2=wash(st*1.1+edition),fibre=noise(st*vec2(7.,214.));
 vec3 parchment=vec3(.985,.936,.826),oxide=vec3(.66,.244,.124),graphite=vec3(.228,.159,.124);
 vec3 base=parchment;
 if(material==0){
   vec2 wood=world.xz;
   float ring=noise(vec2(wood.x*.28,wood.y*1.7+noise(wood*.37)*2.));
   base=mix(vec3(.25,.182,.162),vec3(.51,.382,.285),.36+ring*.47);
   base*=.99+.01*noise(wood*vec2(.73,31.));
   float lamp=exp(-dot(wood+vec2(2.8,2.),wood+vec2(2.8,2.))*.045);
   base+=vec3(.20,.14,.08)*lamp;
 }else if(material==1){
   float wet=wash(st*2.4),spread=1.+energy*.16;
   for(int n=0;n<3;n++){
    vec2 center=n==0?vec2(-1.9,.05):n==1?vec2(2.4,-.23):vec2(.43,1.17);
    vec2 q=(st-center)/(n==2?vec2(2.09,1.03):vec2(1.63,1.31));
    float d=length(q)/spread+wet*.45+noise(st*8.)*.095;
    vec3 dye=n==0?vec3(.89,.43,.32):n==1?vec3(.89,.65,.25):vec3(.59,.51,.66);
    float pool=(1.-smoothstep(.93,1.32,d))*(.31+.62*wet)+.115*exp(-abs(d-1.22)*45.);
    float tide=abs(d-(1.14+.09*noise(st*16.)));
    pool+=.10*exp(-tide*23.)+.12*(noise(st*42.)-.45)*(1.-smoothstep(.85,1.27,d));
    base=mix(base,dye,pool*(.83+.31*energy));
   }
   vec2 cell=mod(st+vec2(.12,.52),vec2(1.75,1.51))-.5*vec2(1.75,1.51);
   float guide=max(line(cell.x,.002)*smoothstep(.21,.56,grain2),line(cell.y+.018*cell.x,.002)*smoothstep(.3,.66,grain2));
   guide=max(guide,line(abs(cell.x+cell.y*.63)-.26,.0014)*smoothstep(.48,.62,grain2));
   float ticks=line(mod(st.x*8.,1.)-.5,.021)*(1.-smoothstep(.012,.065,abs(cell.y)));
   vec2 drawing=st-vec2(-2.28,.72);
   float measure=length(drawing*vec2(.73,1.));
   float compass=line(measure-1.42,.0023)+line(measure-1.49,.0018);
   float ruled=line(dot(st,vec2(.36,.93))-.51,.002)*step(abs(st.x),3.7);
   base=mix(base,graphite,.17*max(guide,ticks)+.19*min(1.,compass+ruled));
   vec2 slot=mod(st+vec2(.7,.19),vec2(2.29,1.81))-vec2(1.145,.905);
   float slit=max(abs(slot.x)-.185,abs(slot.y)-.016);
   base=mix(base,graphite,(1.-smoothstep(-.002,.008,slit))*.73);
   base=mix(base,oxide,line(abs(slot.x)-.207,.007)*(1.-smoothstep(.02,.07,abs(slot.y))));
   base*=.89+.11*smoothstep(.0,.28,abs(st.x));
 }else if(material==2){
   float edges=.5+.5*sin(st.y*249.+.22*noise(st*3.));
   base=parchment*(.75+.17*edges);
 }else if(material==3){base=vec3(.23,.18,.205)*(.89+.13*noise(st*200.));}
 else if(material==5)base=vec3(.94,.77,.53);
 else if(material==6)base=vec3(.95,.77,.66);
 else if(material==7)base=vec3(.77,.70,.74);
 else if(material==8)base=graphite;
 else if(material==9)base=oxide;
 else if(material==10)base=vec3(.91,.67,.34);
 else if(material==11){
   base=st.y>0.?vec3(.92,.67,.35):vec3(.45,.40,.55);
   vec2 sun=st-vec2(0.,.229),moon=st-vec2(0.,-.223);
   float sunR=length(sun),moonR=length(moon);
   float rays=line(sin(atan(sun.y,sun.x)*6.)*.05,.007)*smoothstep(.082,.096,sunR)*(1.-smoothstep(.141,.15,sunR));
   float sunInk=max(1.-smoothstep(.073,.080,sunR),rays);
   float crescent=(1.-smoothstep(.112,.12,moonR))*smoothstep(.087,.095,length(moon-vec2(.047,.031)));
   base=mix(base,graphite,sunInk);base=mix(base,parchment,crescent);
 }
 vec3 light=normalize(vec3(-.81,1.,-.55));
 float face=.92+.15*dot(N,light);
 float occlusion=shade*(material==0?.40:.32);
 base*=vec3(face)*(1.-occlusion*vec3(.73,.97,1.08));
 if(material>=4 && material<=7)base*=mix(vec3(.87,.75,.66),vec3(1),smoothstep(.0,.93,world.y));
 if(material>=4 && material<=7){
   float e=min(min(rim.x,rim.y),min(rim.z,rim.w));
   float contour=line(e,.0024),core=line(e-.008,.0025);
   float hatching=hatch(st)*(.035+.35*shade+.085*(1.-abs(N.y)));
   base=mix(base,graphite,hatching*.65);
   base=mix(base,vec3(1.,.959,.86),core*.52);
   base=mix(base,graphite,contour*.67);
   float foldTick=line(st.x,.007)*(1.-smoothstep(.024,.078,abs(st.y)));
   base=mix(base,oxide,foldTick*.8);
 }
 base*=.975+.035*grain2+.016*(grain-.5)+.013*(tooth-.5)+.014*(fibre-.5);
 base*=mix(vec3(1),tint,.105);
 vec2 film=gl_FragCoord.xy/size;
 float vignette=1.-.13*dot(film-.5,film-.5)*2.;
 base*=vignette*(.96+.06*energy);
 base=mix(base,base*vec3(.47,.55,.72)+vec3(.034,.032,.066),night*.90);
 if(arrival>0. && material==1){
  vec3 d=world-vec3(0,.68,0);
  vec2 tex=.5+.5*vec2(dot(d,vec3(.31532,0,-.94898))*size.y/size.x,dot(d,vec3(-.2071,.9759,-.0688)))/(1.08/1.53);
  float distanceToCrease=clamp((abs(st.x)+.16*abs(st.y))*.17,0.,1.);
  float print=smoothstep(distanceToCrease-.08,distanceToCrease+.08,arrival*1.24-.12);
  base=mix(base,texture(room,clamp(tex,0.,1.)).rgb,print);
 }
 color=vec4(mix(base,vec3(dot(base,vec3(.27,.64,.09))),mono),1.);
}`;
  function create(ctx){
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
    function init(){
      lit=program(VS,FS); shadow=program(SHADOW_VS,SHADOW_FS);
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
      const contour=kind>=4 && kind<=7 && tag!=='uncut';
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
      resize(w,h){W=w;H=h;},pose(s){posed=s;},isMorphing(){return false;},isReadyForExit(){return true;},
      trace(){return history.slice();},
      get stats(){return {chapter:chapters[previous],beat};},
      prepareHandoff(kind,role){if(role==='in'){beat=kick=snare=hat=drop=energy=previous=0;posed=null;history.length=0;}},
      frame(audio,t,dt,opts={}){
        if(!lit)init();
        const hand=opts.handoff;
        const duration=opts.durationBeats||(fixed?(Number(hash.get('acts'))||(ctx.mode==='home'?128:72)):ctx.mode==='home'?480:360);
        if(!posed && !hand)beat+=dt*(audio.bpm|| (opts.durationBeats?100:120))/60;
        let s=cue(beat,duration);
        if(posed){
          const i=Math.max(0,chapters.indexOf(posed.a)),p=clamp(posed.p??(posed.at==null?.5:posed.at/16));
          s={i,p,beat:mix(bars[i],bars[i+1],p)*4};
        }
        if(hand)s=hand.role==='in'?{i:0,p:0,beat:0}:{i:6,p:1-smooth(hand.p/.36)*.94,beat:340,exit:true};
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
        count=0;scene({...s,kick,snare,hat,drop},polygon);
        let [yaw,elev,span,x,y,z]=camera(s.i,s.p,s.beat);
        if(hand?.role==='in'){
          const u=smooth(hand.p);
          yaw=mix(1.25,yaw,u);elev=mix(.22,elev,u);span=mix(1.08,span,u);
        }
        if(hand?.role==='out'){
          const u=smooth(hand.p/.36),tail=shots.at(-1);
          [yaw,elev,span,x,y,z]=[yaw,elev,span,x,y,z].map((v,n)=>mix(tail[n],v,u));
        }
        const eye=[Math.sin(yaw)*Math.cos(elev),Math.sin(elev),Math.cos(yaw)*Math.cos(elev)];
        const right=unit(cross([0,1,0],eye)),up=cross(eye,right);
        const w=opts.outW||W,h=opts.outH||H;
        const fullBudget=w*h>3.2e6?900000:1500000;
        const budget={tile:90000,mini:190000,home:680000,full:fullBudget}[ctx.quality]||fullBudget;
        const scale=Math.min(1,Math.sqrt(budget/(w*h))),iw=Math.max(2,Math.round(w*scale)),ih=Math.max(2,Math.round(h*scale));
        if(iw!==oldW||ih!==oldH){target.resize(iw,ih);attach(target.fbo,depth,iw,ih);oldW=iw;oldH=ih;}
        gl.bindVertexArray(vao);gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
        gl.bufferData(gl.ARRAY_BUFFER,data.subarray(0,count),gl.DYNAMIC_DRAW);
        gl.disable(gl.BLEND);gl.disable(gl.CULL_FACE);gl.enable(gl.DEPTH_TEST);gl.depthMask(true);gl.depthFunc(gl.LEQUAL);
        map.bind();gl.clearColor(0,0,0,1);gl.clearDepth(1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
        gl.useProgram(shadow.p);gl.drawArrays(gl.TRIANGLES,0,count/10);
        target.bind();gl.clearColor(.21,.15,.13,1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
        gl.useProgram(lit.p);const u=lit.u;
        gl.uniform3fv(u.eye,eye);gl.uniform3fv(u.right,right);gl.uniform3fv(u.up,up);gl.uniform3fv(u.aim,[x,y,z]);
        gl.uniform2f(u.size,iw,ih);gl.uniform1f(u.span,span/1.53);
        gl.uniform1f(u.edition,edition);gl.uniform1f(u.mono,ctx.palette?.id==='mono'?1:0);
        gl.uniform3fv(u.tint,(ctx.palette?.rgb?.[1]||[255,226,196]).map(v=>v/255));
        const darkness=s.i===0?.34*(1-s.p):s.i===6?smooth(s.p):s.i===7?1:0;
        gl.uniform1f(u.night,darkness);gl.uniform1f(u.energy,energy);
        gl.uniform1f(u.arrival,hand?.source?1-smooth(hand.p/.83):0);
        gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,hand?.source||map.texture);gl.uniform1i(u.room,1);
        gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,map.texture);gl.uniform1i(u.shadows,0);
        gl.drawArrays(gl.TRIANGLES,0,count/10);
        gl.disable(gl.DEPTH_TEST);gl.bindVertexArray(null);
        gl.bindFramebuffer(gl.FRAMEBUFFER,opts.outFbo||null);gl.viewport(0,0,w,h);
        gl.useProgram(copy.p);gl.bindTexture(gl.TEXTURE_2D,target.texture);gl.uniform1i(copy.u.image,0);G.drawFullscreen();
      },
      dispose(){target?.dispose();map?.dispose();}
    };
  }
  if(typeof module!=='undefined' && module.exports)module.exports={chapters,bars,cue,camera,linkage,fold,gutterV,gutterBox,scene};
  if(typeof DotViz!=='undefined')(DotViz._paradoxActs=DotViz._paradoxActs||{}).act7={create};
})();
