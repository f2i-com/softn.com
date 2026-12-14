// Shared controls and attract mode. Hovering over a preview never steals a turn.
var demo = true;
var frames = 0;
var over = 0;
var lives = 3;
var score = 0;
var level = 1;
var multiplier = 1;
var position = 320;
var lastMouse = 0;
var effects = [];
var nextSpark = 0;
var record = SharedObject.getLocal(storageKey);
var best = record.data.best;
if (!(best > 0)) best = 0;

function burst(x,y) {
  var fx = effects[nextSpark];
  nextSpark = (nextSpark + 1) % 4;
  fx._x = x;
  fx._y = y;
  fx._alpha = 100;
  fx._xscale = 45;
  fx._yscale = 45;
}

function drawHud() {
  hudScore.text = score < 1000000 ? String(1000000 + score).substr(1) : String(score);
  hudLevel.text = roundName + " " + level + "    /    " + multiplier + "x";
  life1._visible = lives >= 1;
  life2._visible = lives >= 2;
  life3._visible = lives >= 3;
  if (!demo) {
    if (score > best) best = score;
    hint.text = "BEST  " + best + "     /     DRAG OR USE ARROW KEYS";
  } else {
    hint.text = "DEMO     /     CLICK OR PRESS SPACE TO PLAY";
  }
}

function miss() {
  multiplier = 1;
  if (!demo) lives = lives - 1;
  if (lives == 0) {
    over = 1;
    banner._y = 260;
    record.data.best = best;
    record.flush();
  }
  drawHud();
}

function reset(attract) {
  demo = attract;
  over = 0;
  lives = 3;
  level = 1;
  score = 0;
  frames = 0;
  multiplier = 1;
  position = 320;
  banner._y = 650;
  lastMouse = _root._xmouse;
  for (var j=0; j<4; j++) {
    effects[j] = _root["spark" + j];
    effects[j]._alpha = 0;
  }
  newRound();
  drawHud();
}

_root.onMouseDown = function() {
  if (demo || over > 12) reset(false);
  position = _root._xmouse;
};

_root.onEnterFrame = function() {
  var left = Key.isDown(37) || Key.isDown(65);
  var right = Key.isDown(39) || Key.isDown(68);
  if ((demo && (left || right || Key.isDown(32))) || (over > 12 && Key.isDown(32))) reset(false);
  if (over > 0) {
    over = over + 1;
    if (over > 1000) reset(true);
    return;
  }
  if (!demo) {
    if (_root._xmouse != lastMouse) {
      lastMouse = _root._xmouse;
      position = lastMouse;
    }
    if (left) position = position - 9;
    if (right) position = position + 9;
  }
  frames = frames + 1;
  for (var i=0; i<4; i++) {
    var fx = effects[i];
    if (fx._alpha > 0) {
      fx._alpha = fx._alpha - 7;
      fx._xscale = fx._xscale + 9;
      fx._yscale = fx._xscale;
    }
  }
  advance();
};

reset(true);
stop();
