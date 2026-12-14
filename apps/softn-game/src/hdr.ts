// Radiance stores four interleaved bytes per pixel, or RLE by component per
// scanline. Decode one row at a time and average in linear light before packing.
export function readPanorama(buffer: ArrayBuffer): string {
  const raw = new Uint8Array(buffer);
  const header = new TextDecoder('ascii').decode(raw.subarray(0,4096));
  const info = /^#\?(?:RADIANCE|RGBE)\r?\n(?:[^\r\n]+\r?\n)*\r?\n-Y\s+(\d+)\s+\+X\s+(\d+)\r?\n/.exec(header);
  if (!info || !info[0].includes('FORMAT=32-bit_rle_rgbe')) throw new Error('Choose a Radiance RGBE panorama with -Y +X orientation.');
  const h=Number(info[1]),w=Number(info[2]);
  if (h<1 || h>4096 || w!==2*h) throw new Error('Use a 2∶1 HDR panorama up to 8192 × 4096.');
  let pos=info[0].length;
  const fail=() => {throw new Error('Incomplete or damaged HDR scanline.');};
  const W=512,H=256;
  const row=new Uint8Array(4*w), sums=new Float32Array(4*W*H);
  for (let y=0;y<h;y++) {
    if (w>=8 && raw[pos]===2 && raw[pos+1]===2 && !(raw[pos+2]&128)) {
      if (raw[pos+2]*256+raw[pos+3]!==w) fail();
      pos+=4;
      for (let c=0;c<4;c++) {
        let x=0;
        while (x<w) {
          const run=raw[pos++], count=run>128 ? run-128 : run;
          if (!count || x+count>w) fail();
          const byte=raw[pos];
          if (run>128) pos++;
          for (let i=0;i<count;i++) row[4*(x++)+c]=run>128 ? byte : raw[pos++];
        }
      }
    } else {
      row.set(raw.subarray(pos,pos+4*w));
      pos+=4*w;
    }
    if (pos>raw.length) fail();
    for (let x=0;x<w;x++) {
      const i=x*4,m=row[i+3] ? 2**(row[i+3]-136) : 0;
      const j=4*(Math.floor(y*H/h)*W+Math.floor(x*W/w));
      for (let c=0;c<3;c++) sums[j+c]+=Math.min(1024,row[i+c]*m);
      sums[j+3]++;
    }
  }
  const out=new Uint8Array(W*H*4);
  for (let y=0;y<H;y++) for (let x=0;x<W;x++) {
    const i=(y*W+x)*4;
    const j=w>=W ? i : 4*(Math.floor(Math.floor((y+.5)*h/H)*H/h)*W+Math.floor(Math.floor((x+.5)*w/W)*W/w));
    writeRgbe(out,i,sums,j,sums[j+3]);
  }
  return encodePanorama(out);
}

export function writeRgbe(out:Uint8Array,i:number,buffer:ArrayLike<number>,j=0,count=1) {
  const peak=Math.max(buffer[j],buffer[j+1],buffer[j+2])/count;
  if (peak<1e-32) { out.fill(0,i,i+4); return; }
  const e=Math.floor(Math.log2(peak))+1;
  const k=256/(2**e*count);
  for(let c=0;c<3;c++) out[i+c]=Math.min(255,Math.round(buffer[j+c]*k));
  out[i+3]=128+e;
}

export function encodePanorama(out:Uint8Array) {
  let text='';
  for(let i=0;i<out.length;i+=16384) text+=String.fromCharCode(...out.subarray(i,i+16384));
  return btoa(text);
}
