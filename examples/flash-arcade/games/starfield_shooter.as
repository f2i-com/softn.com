// An incoming wave is six meteor tracks. Shooting a meteor recycles its
// clip above the stage, leaving the next track visible before it arrives.
var storageKey = "softn_orbit_sprint";
var roundName = "WAVE";
var rocks = [];
var shots = [];
var nextShot = 0;
var count = 0;
var hits = 0;
var speed = 1.65;

function newRound() {
  for (var i=0; i<6; i++) {
    var rock = _root["rock" + i];
    rocks[i] = rock;
    rock._x = 62 + 103*i;
    if (demo) rock._y = 43 + (i * 157) % 241;
    else rock._y = 111 - ((i + 4) % 6) * 106;
    rock._rotation = 47 * i;
    rock._xscale = 80 + (i % 3) * 12;
    rock._yscale = rock._xscale;
  }
  for (var j=0; j<7; j++) {
    var shot = _root["bolt" + j];
    shots[j] = shot;
    shot._y = -40;
  }
  count = 0;
  hits = 0;
  nextShot = 0;
  speed = 1.65;
}

function recycle(rock) {
  count = count + 1;
  rock._y = -25 - (count*37) % 120;
  // Retain a playable distance between neighbouring tracks.
  var lane = Math.round((rock._x - 62) / 103);
  rock._x = 62 + 103*lane + Math.round(Math.sin(count * 5) * 27);
}

function advance() {
  dust1._y = (frames * 4) % 430;
  dust2._y = dust1._y - 430;
  if (demo) {
    var target = 0;
    for (var k=1; k<6; k++) {
      if (rocks[k]._y > rocks[target]._y) target = k;
    }
    var delta = rocks[target]._x - position;
    if (rocks[target]._y < 160) delta = 320 + 210 * Math.sin(frames * 0.031) - position;
    position = position + Math.min(14, Math.max(-14, delta));
  }
  position = Math.max(42, Math.min(598, position));
  ship._x = position;
  exhaust._x = position;
  exhaust._yscale = 83 + Math.sin(frames*0.8)*17;

  if (frames % 8 == 1 && (!demo || rocks[target]._y > 159)) {
    shots[nextShot]._x = position;
    shots[nextShot]._y = 353;
    nextShot = (nextShot + 1) % 7;
  }
  for (var i=0; i<7; i++) {
    var shot = shots[i];
    if (shot._y > 0) shot._y = shot._y - 11;
  }
  for (var j=0; j<6; j++) {
    var rock = rocks[j];
    rock._y = rock._y + speed + (j % 3)*0.28;
    rock._rotation = rock._rotation + 1.1 + (j % 3)*0.4;
    if (rock._y > 68 && rock._y < 383) {
      for (var s=0; s<7; s++) {
        var pulse = shots[s];
        if (pulse._y > 25 && Math.abs(pulse._x - rock._x) < 30 && Math.abs(pulse._y - rock._y) < 35) {
          burst(rock._x, rock._y);
          recycle(rock);
          pulse._y = -40;
          score = score + 25 * multiplier;
          hits = hits + 1;
          multiplier = Math.min(8, multiplier + 1);
          if (hits % 12 == 0) {
            level = level + 1;
            speed = Math.min(4.25, speed + 0.25);
          }
          drawHud();
          break;
        }
      }
    }
    // The bow shield gives late defensive catches a little grace.
    if (rock._y > 347 && rock._y < 393 && Math.abs(rock._x - position) < 41) {
      burst(rock._x, rock._y);
      recycle(rock);
      score = score + 10;
      drawHud();
    }
    if (rock._y > 428) {
      burst(rock._x,414);
      recycle(rock);
      miss();
      if (lives == 0) return;
    }
  }
}
