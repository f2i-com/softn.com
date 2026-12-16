import type {Game} from '@softn/game'

// Shared by the mesh authoring tools and the kinematic controller. The quay
// terraces meet continuously at the ramp limits. The dock faces the notch.
export function terrace(x:number,z:number) {
  const t = Math.min(1,Math.max(0,(Math.abs(x)-16)/6))
  const ramp = x<0 ? Math.min(1,Math.max(0,(4-z)/12)) : Math.min(1,Math.max(0,(5-z)/18))
  return 2 + (x < 0 ? 2 : 5) * t * ramp
}

export function height(bell:boolean,x:number,z:number,solved:boolean):number {
  const a=Math.abs(x)
  if (!bell) {
    if ((x/52)**2+(z/42)**2>1 || z < -6 && a < 8+(-6-z)*.56) return -100
    return terrace(x,z)
  }
  if (solved && (a<=2.5 && z<=-16 && z>=-24 || x*x+(z+26)**2<=25)) {
    // The circular lantern room begins at -21, five metres before its lens.
    return 3+Math.min(5,-16-z)
  }
  if (a<=7 && z>=12 && z<=25 || a<=2.1 && z>=-4 && z<=12 ||
      x*x+(z+10)**2 <= 64 && z>=-16 ||
      x>=4 && x<=13 && Math.abs(z+7)<=1.6 || (x-13)**2+(z+7)**2<=9) return 3
  return -100
}

// The footprint is authored by the solid object's horizontal scale. It
// follows Studio moves, including when the origin is well above the ground.
export function obstacles(game:Game) {
  return game.solids.map(n=>{
    const object=game.objects.get(n.id)!
    // glTF assets use metre units. Ignore eaves and the canopy over the loom.
    const width=n.model && !n.id.startsWith('tree_') ? Math.min(n.model.size[0],n.model.size[2])*.84 : 1
    return {id:n.id,x:object.position.x,z:object.position.z,r:width*Math.max(object.scale.x,object.scale.z)/2}
  })
}
