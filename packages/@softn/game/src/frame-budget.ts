// Track the time left for optional scene work independently of resolution,
// pixel quality and the fixed physics clock. A busy renderer can also show
// up as a late animation frame even if submission itself was inexpensive.
const target=1000/60;
const minSlice=.35, maxSlice=2;

export class FrameBudget {
  private frame=0;
  private healthy=0;
  private start=0;
  private submit=0;
  private cost=0;
  private active=false;
  private slice=maxSlice;
  deadline=Infinity;
  requiredDeadline=Infinity;

  get milliseconds(){return this.slice;}

  begin(now:number,interval:number) {
    this.frame++;
    this.start=now;
    this.active=true;
    this.deadline=this.requiredDeadline=Infinity;
    // A suspended tab, a first frame or a new level has no useful sample.
    if(!(interval>0 && interval<250)) {
      this.slice=maxSlice;
      this.healthy=this.submit=this.cost=0;
      return;
    }
    const busy=interval>target*1.2 || this.cost>target-1;
    if(busy) {
      this.slice=Math.max(minSlice,this.slice*.5);
      this.healthy=0;
    } else if(interval<target*1.1 && this.cost<target-2) {
      if(++this.healthy>=4) {
        this.slice=Math.min(maxSlice,this.slice+.25);
        this.healthy=0;
      }
    } else this.healthy=0;
  }

  // Cleanup and world streaming share a deadline. Reserve time for the
  // observed renderer cost. Required work may still finish one atomic job.
  openWorld(now:number,activating=false) {
    // The opening view has no read-ahead runway. A large first shader or
    // upload cost should not cut its next cells to one object per frame.
    const required=activating ? 1.35 : 0;
    const slack=this.active ? this.start+target-1-this.submit-now : maxSlice;
    const allowance=Math.max(required,Math.min(this.slice,slack));
    this.deadline=Math.min(this.active ? this.deadline : Infinity,now+allowance);
    // After repeated late frames the renderer can reserve the entire
    // allowance. Keep a small slice for the current district only. Cleanup
    // shares its start time, and a second update cannot renew it.
    const minimum=this.active && this.slice<.75 ? 1 : 0;
    this.requiredDeadline=Math.min(this.active ? this.requiredDeadline : Infinity,
      now+Math.max(minimum,allowance));
  }

  get predict() {
    // Even under sustained load, keep read-ahead and buffer warmup alive.
    if(!this.active || this.frame%4===0)return true;
    if(this.slice<.75 || (this.slice<1.5 && this.frame%2))return false;
    return performance.now()<this.deadline;
  }

  finish(updated:number,end:number) {
    const submit=Math.max(0,end-updated);
    this.submit=Math.min(target,Math.max(submit,this.submit*.8+submit*.2));
    this.cost=Math.max(0,end-this.start);
    this.active=false;
  }
}
