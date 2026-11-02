// Synthetic loopback covers: ordinary PNG bytes, independent of hidden-window canvas painting.
'use strict';
const zlib=require('node:zlib');
function crc(bytes){let n=0xffffffff;for(const b of bytes){n^=b;for(let i=0;i<8;i++)n=(n>>>1)^((n&1)?0xedb88320:0);}return (n^0xffffffff)>>>0;}
function chunk(name,bytes){const type=Buffer.from(name),size=Buffer.alloc(4),sum=Buffer.alloc(4);size.writeUInt32BE(bytes.length);sum.writeUInt32BE(crc(Buffer.concat([type,bytes])));return Buffer.concat([size,type,bytes,sum]);}
function png(index=0){
 const width=180,height=240,raw=Buffer.alloc((width*3+1)*height),palette=[[236,104,49],[115,150,170],[184,83,94],[133,144,88]][index%4];
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const at=y*(width*3+1)+1+x*3,orb=(x-105)**2+(y-68)**2<30**2,mountain=y>180-Math.abs(x-70)*.65,stars=(x*7+y*13+index*11)%173===0&&y<155,dot=x%7<2&&y%7<2;
  const factor=orb?.9:stars?1:mountain?.09:dot?.42:.14+.17*(1-y/height);
  for(let c=0;c<3;c++)raw[at+c]=Math.round(palette[c]*factor);
 }
 const header=Buffer.alloc(13);header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=8;header[9]=2;
 return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),chunk('IDAT',zlib.deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
}
const titles=['BrokenLore: Ascend','Danganronpa 2×2','Ananta','Tankrat','Titan Quest 2','Cat Secretary','Fate/Extra Record','Metroid Ravenous','Tropico 7','Spyder: Agent 8','Moonbound','Orbit'];
function items(base){return titles.map((title,i)=>({title,date:'2027-01-'+String(7+i*2).padStart(2,'0'),tags:i%3===0?['PS5','PC']:i%3===1?['PS5','Switch 2','PC']:['Switch 2'],image:base+'/cover/'+i+'.png',url:base+'/game/'+i,...(i===0?{video:base+'/trailer',badge:'Coming soon'}:{})}));}
module.exports={png,items,titles};
