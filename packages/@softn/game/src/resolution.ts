const slowMs=38,pressureMs=48,recoveryMs=90*16,calm=7;

/** Frame intervals include asynchronous GPU / presentation time, which
 * measuring the duration of renderer.render() alone misses. */
export class AdaptiveResolution {
  scale:number;
  private slow=0;
  private severe=0;
  private stalls=0;
  private pressure=0;
  private recovery=0;
  private steady=0;
  private retryMs=recoveryMs;
  private probeMs=0;
  private skip=2;
  constructor(private readonly fixed?:number){
    this.scale=fixed ?? 1;
  }

  update(ms:number){
    if(this.fixed!==undefined)return false;
    // A single long gap may be a paused tab. A sustained run below 2 FPS
    // can instead be software rendering several reflection passes. Count
    // those frames even when each would reset the normal timing window.
    // The container stops an app whose frame takes 15 seconds.
    this.stalls=ms>=500 && ms<15000 ? this.stalls+1 : 0;
    if(this.stalls>=3 && this.scale>.5)return this.reduce(.5);
    if(!(ms>0 && ms<1500)){
      this.slow=this.severe=this.pressure=this.recovery=this.steady=this.probeMs=0;
      this.retryMs=recoveryMs;
      this.skip=2;
      return false;
    }
    if(this.probeMs>0)this.probeMs-=ms;
    if(this.skip>0){this.skip--;return false;}
    // Alternating two and three refreshes on a 60 Hz display is about
    // 24 FPS but never produces four consecutive slow frames. Accumulate
    // excess time, limiting any single hitch to a quarter of the threshold.
    if(this.scale>.5) {
      this.slow=ms>slowMs ? this.slow+1 : 0;
      this.severe=ms>85 ? this.severe+1 : 0;
      this.pressure=Math.max(0,this.pressure+Math.min(ms-slowMs,pressureMs/4));
    }
    // Occasional jitter delays recovery instead of erasing a whole run.
    // Cap credit per frame so neither high nor low refresh rushes a resize.
    if(this.scale<1)this.recovery=Math.max(0,this.recovery+(ms<21 ? Math.min(ms,16) : -ms));
    // A display that shows 30 pictures a second (a remote desktop, a phone that saves its battery) never has a
    // quick frame. Ten seconds without a slow one are as good a reason to try, or a stutter while loading stays for good.
    if(this.scale<1)this.steady=ms>slowMs ? 0 : this.steady+ms;
    if(this.scale>.5 && (this.slow>=4 || this.pressure>=pressureMs)){
      return this.reduce(this.severe>=3 ? .5 : this.scale-.25);
    }else if(this.scale<1 && (this.recovery>=this.retryMs || this.steady>=calm*this.retryMs)){
      this.scale+=.25;
      this.probeMs=1000;
    }else return false;
    return this.resetWindow();
  }

  private reduce(scale:number){
    this.scale=scale;
    // A failed upgrade reallocates targets and can change shadow quality.
    // Wait longer before retrying the same expensive configuration.
    this.retryMs=this.probeMs>0 ? Math.min(4*recoveryMs,this.retryMs*2) : recoveryMs;
    this.probeMs=0;
    return this.resetWindow();
  }

  private resetWindow(){
    this.stalls=this.slow=this.severe=this.pressure=this.recovery=this.steady=0;
    this.skip=2;
    return true;
  }
}
