// Sun Chaser · steer the flower across the garden to catch three drops.
// The Sun is the imported IK target. The two shoots turn on their locked axes.
let stem, sun, face, drops, angle, caught;

function announce(text) {
  document.getElementById('score').textContent = caught + ' / 3';
  document.getElementById('message').textContent = text;
}

export function start(game) {
  const find = name => game.project.nodes.find(n => n.name === name);
  const object = name => game.objects.get(find(name).id);
  stem = find('Sprout');
  sun = object('Sun');
  face = ['Heart','Smile','Peach','Freckles'].map(name => {
    const part = object(name);
    return { part, offset: part.position.clone().sub(sun.position) };
  });
  drops = [1,2,3].map(i => [object('Drop ' + i),object('Glint ' + i)]);
  angle = caught = 0;
  device(game);
}

// Again when the player goes over to a gamepad or back to the keys.
export function device(game) {
  if (!caught) announce('Reach left for rain   ·   ' + game.input.nameOf('move'));
}

export function update(game, dt) {
  if (caught === 3) return;
  const down = (a,b) => Number(game.keys.has(a) || game.keys.has(b));
  const direction = down('d','arrowright') - down('a','arrowleft');
  angle = Math.max(-1,Math.min(1,angle + direction * dt * .95));

  // The first drop waters the stem, unlocking a higher sweep for the other two.
  const reach = caught ? 3.24 - .07 * angle * angle : 2.1 + 1.07 * angle * angle;
  sun.position.set(reach * Math.sin(angle), .19 + reach * Math.cos(angle), 0);
  for (const { part, offset } of face) part.position.copy(sun.position).add(offset);

  // Only the solved tip can collect a drop. Muting IK or limiting Max length
  // in Studio affects what the flower can reach, even if the target overlaps it.
  const tip = game.bonePosition(stem.id,1,true);
  const goal = drops[caught][0].position;
  if (Math.hypot(tip[0]-goal.x, tip[1]-goal.y) < .24) {
    for (const part of drops[caught]) part.visible = false;
    caught++;
    announce(caught === 3 ? 'Garden watered!   ·   Restart to play again' :
      caught === 1 ? 'Sweep right through the high drop' : 'One more   ·   Keep going right');
  } else if (Math.abs(angle) === 1 && Math.hypot(tip[0]-sun.position.x, tip[1]-sun.position.y) > .24) {
    announce('Too short   ·   Check Sprout IK and Max length');
  }
}
