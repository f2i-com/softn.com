// Move only the IK target. The arm and its details follow the same goal.
let beacon, arm, lens, placed;

function tell(text) {
  document.getElementById('message').textContent = text;
}

export function start(game) {
  const find = name => game.project.nodes.find(n => n.name === name);
  beacon = game.objects.get(find('Beacon').id);
  lens = game.objects.get(find('Lens').id);
  arm = find('Arm');
  placed = false;
  device(game);
}

// Again when the player goes over to a gamepad or back to the keys.
export function device(game) {
  if (!placed) tell('Guide the beacon to the pad   ·   ' + game.input.nameOf('move'));
}

export function update(game, dt) {
  if (placed) {
    lens.scale.setScalar(1 + .13 * Math.sin(game.time * 6));
    return;
  }

  const down = (a,b) => Number(game.keys.has(a) || game.keys.has(b));
  const p = beacon.position;
  p.x += (down('d','arrowright') - down('a','arrowleft')) * dt * 2.2;
  p.y += (down('w','arrowup') - down('s','arrowdown')) * dt * 2.2;
  p.x = Math.min(2.25,Math.max(-1.05,p.x));
  p.y = Math.min(4,Math.max(.75,p.y));

  // Test the solved gripper tip, so moving the target beyond the arm's
  // reach or muting the constraint in Studio actually affects gameplay.
  const tip = game.bonePosition(arm.id,1,true);
  const distance = Math.hypot(tip[0]-lens.position.x,tip[1]-.75,tip[2]-lens.position.z);
  if (distance < .09 && p.distanceTo(lens.position) < .52) {
    placed = true;
    tell('Beacon online!   ·   Restart to play again');
  }
}
