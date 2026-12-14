// Starweave. A fixed pool of sprites keeps the memory cost independent of clicks.
this.time = 0;
this.tx = 320;
this.ty = 198;
this.cx = 320;
this.cy = 198;
this.kick = 0;
this.dragging = false;
this.addEventListener("mouseDown", burst);
this.addEventListener("mouseMove", drag);
this.addEventListener("mouseUp", release);
this.addEventListener("enterFrame", flow);
function burst(e) {
  this.dragging = true;
  this.tx = Math.max(42,Math.min(598,e.stageX));
  this.ty = Math.max(42,Math.min(438,e.stageY));
  this.kick = 1;
}
function drag(e) {
  if (this.dragging) {
    this.tx = Math.max(42,Math.min(598,e.stageX));
    this.ty = Math.max(42,Math.min(438,e.stageY));
  }
}
function release(e) {
  this.dragging = false;
}
function flow(e) {
  this.time = this.time + 0.021;
  var t = this.time;
  this.cx += (this.tx - this.cx) * 0.1;
  this.cy += (this.ty - this.cy) * 0.1;
  this.kick *= 0.93;
  for (var i = 0; i < 76; i++) {
    var arm = i % 4;
    var f = (i + 2) / 78;
    var a = arm*1.5708 + f*4.1 - t + this.kick*2;
    var r = 12 + f*(178 + 29*Math.sin(t*1.9 + f*5)) + this.kick*(34 + i%6*20);
    var s = 0.57 + 0.27*Math.sin(i*7.2 + t*4) + 0.65*(1-f);
    var sprite = this["orb" + i];
    sprite.x = this.cx + r * Math.cos(a) + 7 * Math.cos(t*3 + i);
    sprite.y = this.cy + r * 0.79 * Math.sin(a) + 10 * Math.sin(t*4 + i);
    sprite.scaleX = s;
    sprite.scaleY = s;
  }
  var pulse = 1 + 0.16*Math.sin(4*t) + this.kick*0.65;
  this.core.scaleX = pulse;
  this.core.scaleY = pulse;
  this.core.x = this.cx;
  this.core.y = this.cy;
}
