/** Tiny deterministic animated GIF fixture, no native dependencies, generation or network. */
export function fixtureGif(frameCount: number, delays: number[], loopCount: number | undefined = 0, commentBytes = 0): Buffer {
  const lohi = (n: number) => [n & 255, n >>> 8 & 255];
  const chunks: Buffer[] = [Buffer.from("GIF89a"), Buffer.from([2,0,2,0,0x81,0,0,0,0,0,255,0,0,0,255,0,0,0,255])];
  if (loopCount !== undefined) chunks.push(Buffer.from([0x21,0xff,11]), Buffer.from("NETSCAPE2.0"), Buffer.from([3,1,...lohi(loopCount),0]));
  if (commentBytes > 0) {
    chunks.push(Buffer.from([0x21,0xfe]));
    while (commentBytes > 0) { const size = Math.min(255,commentBytes); chunks.push(Buffer.from([size]), Buffer.alloc(size,65)); commentBytes -= size; }
    chunks.push(Buffer.of(0));
  }
  for (let i=0;i<frameCount;i++) {
    const codes=[4,i%3+1,4,i%3+1,4,i%3+1,4,i%3+1,5];
    let value=0,n=0;const lzw:number[]=[];for(const code of codes){value|=code<<n;n+=3;while(n>=8){lzw.push(value&255);value>>>=8;n-=8;}}if(n)lzw.push(value&255);
    chunks.push(Buffer.from([0x21,0xf9,4,4,...lohi((delays[i]??200)/10),0,0,0x2c,0,0,0,0,2,0,2,0,0,2,lzw.length,...lzw,0]));
  }
  chunks.push(Buffer.of(0x3b));return Buffer.concat(chunks);
}
