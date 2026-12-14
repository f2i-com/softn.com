/** Frame intervals include asynchronous GPU / presentation time, which
 * measuring the duration of renderer.render() alone misses. */
export class AdaptiveResolution {
  scale:number;
  private slow=0;
  private fast=0;
  private skip=2;
  constructor(private readonly fixed?:number){
    this.scale=fixed ?? 1;
  }

  update(ms:number){
    if(this.fixed!==undefined)return false;
    if(this.skip>0){this.skip--;return false;}
    if(!(ms>0 && ms<1500)){this.fast=this.slow=0;return false;}
    // Ignore isolated loading stalls. Hysteresis and a long recovery
    // window avoid churning render targets at the threshold.
    this.slow=ms>38 ? this.slow+1 : 0;
    this.fast=ms<21 ? this.fast+1 : 0;
    if(this.slow>=4 && this.scale>.5)this.scale=ms>85 ? .5 : this.scale-.25;
    else if(this.fast>=90 && this.scale<1)this.scale+=.25;
    else return false;
    this.fast=this.slow=0;
    this.skip=2;
    return true;
  }
}
