// Use the player's clock in live mode. Turbo advances from the current
// reading, and leaving it immediately resynchronises with the system clock.
var turbo = false;
var held = false;
var elapsed = 0;
var phase = 0;
var trail = 0;
function pad(value) {
  if (value < 10) return "0" + value;
  return String(value);
}
function toggleSpeed() {
  turbo = !turbo;
  if (turbo) {
    mode.text = "TURBO";
    action.text = "BACK TO LIVE";
  } else {
    mode.text = "LIVE  /  UTC";
    action.text = "TOGGLE TURBO";
  }
}
function updateDial() {
  if (turbo) elapsed = (elapsed + 0.8) % 86400;
  else {
    var now = new Date();
    elapsed = (now.getTime() % 86400000) / 1000;
  }
  var seconds = elapsed % 60;
  var minutes = (elapsed / 60) % 60;
  var hours = elapsed / 3600;
  secHand._rotation = seconds * 6;
  minHand._rotation = minutes * 6;
  hourHand._rotation = (hours % 12) * 30;
  digital.text = pad(Math.floor(hours)) + ":" + pad(Math.floor(minutes)) + ":" + pad(Math.floor(seconds));
  phase = phase + 0.065;
  trail = (trail + 6) % 1050;
  comet._x = 628 - trail;
  comet._y = 16 + trail * 0.48;
  stars._alpha = 74 + 26 * Math.sin(phase);
}
_root.onMouseDown = function() {
  if (_root._xmouse > 212 && _root._xmouse < 428 && _root._ymouse > 402 && _root._ymouse < 464) toggleSpeed();
};
_root.onEnterFrame = function() {
  var space = Key.isDown(32);
  if (space && !held) toggleSpeed();
  held = space;
  updateDial();
};
updateDial();
stop();
