// Each wall is a field of Flash MovieClips, indexed from the top left.
var storageKey = "softn_crystal_bay";
var roundName = "WALL";
var remaining = 40;
var vx = 3;
var vy = -5;
var pace = 5;
var bricks = [];
var trail = [];

function serve() {
  ball._x = position;
  ball._y = 369;
  vx = 2.8;
  vy = -pace;
  for (var k=0; k<6; k++) {
    var dot = _root["ghost" + k];
    trail[k] = dot;
    dot._x = ball._x;
    dot._y = ball._y;
    dot._xscale = 100 - 13*k;
    dot._yscale = 100 - 13*k;
  }
}

function newRound() {
  remaining = 0;
  multiplier = 1;
  pace = Math.min(8, 4.7 + level * 0.35);
  for (var k=0; k<40; k++) {
    var gem = _root["brick" + k];
    bricks[k] = gem;
    gem._visible = true;
    if (level % 3 == 2 && k % 5 == 0) gem._visible = false;
    if (level % 3 == 0 && k % 9 == 0) gem._visible = false;
    if (gem._visible) remaining = remaining + 1;
  }
  serve();
  paddle._x = position;
}

function advance() {
  // Keep the paddle off centre on automatic returns so the ball explores the whole wall.
  if (demo) position = ball._x + Math.sin(frames / 36) * 32;
  position = Math.max(58, Math.min(582, position));
  paddle._x = position;
  for (var h=5; h>0; h--) {
    trail[h]._x = trail[h-1]._x;
    trail[h]._y = trail[h-1]._y;
  }
  trail[0]._x = ball._x;
  trail[0]._y = ball._y;
  var x = ball._x + vx;
  var y = ball._y + vy;
  if (x < 10 || x > 630) {
    vx = -vx;
    x = Math.max(10, Math.min(630, x));
  }
  if (y < 59) {
    vy = pace;
    y = 59;
  }
  if (vy > 0 && y >= 397 && ball._y < 397 && Math.abs(x - position) <= 65) {
    vy = -pace;
    vx = (x - position) * 0.111;
    if (Math.abs(vx) < 0.9) vx = 1.4;
    y = 397;
    multiplier = 1;
    drawHud();
  }
  if (y > 444) {
    miss();
    serve();
    return;
  }
  // Only query the row and column the centre of the ball is entering.
  if (y < 226) {
    var col = Math.round((x - 61) / 74);
    var row = Math.round((y - 80) / 31);
    if (col >= 0 && col < 8 && row >= 0 && row < 5) {
      var gem = bricks[col + row * 8];
      if (gem._visible) {
        gem._visible = false;
        remaining = remaining - 1;
        burst(gem._x, gem._y);
        score = score + 10 * (5 - row) * multiplier;
        multiplier = Math.min(multiplier + 1, 8);
        if (Math.abs(ball._x - gem._x) > 37 && Math.abs(ball._y - gem._y) < 15) vx = -vx;
        else vy = -vy;
        if (remaining == 0) {
          level = level + 1;
          score = score + 500;
          newRound();
          drawHud();
          return;
        }
        drawHud();
      }
    }
  }
  ball._x = x;
  ball._y = y;
}
