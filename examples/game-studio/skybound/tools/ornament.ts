import {Paint,type Vec3} from './paint.ts'
const {sin,cos,PI}=Math

// Wind-swept faceted lobes. The darker undersides and broken silhouettes
// stay readable in shadow, and every clump has an independent outline.
export function lobe(g:Paint,[x,y,z]:Vec3,[rx,ry,rz]:Vec3,tones:string[],seed:number,n=7) {
  const p=(i:number,k:number):Vec3=>{
    const t=(i%n)*2*PI/n+k*.25+seed
    const f=(.94+.16*sin(t*3+seed)+.09*cos(5*t-k))*(k===1?1:.71)
    return [x+rx*(cos(t)*f+.14*k),y+ry*((k-1)*.68+.22*sin(t*3+k)),z+rz*sin(t)*f]
  }
  const c=(i:number,k:number)=>tones[k+Number(sin(i*3.8+seed)>.35)]
  for(let i=0;i<n;i++){
    const j=(i+1)%n
    for(let k=0;k<2;k++)g.quad(p(i,k),p(i,k+1),p(j,k+1),p(j,k),[c(i,k),c(i,k+1),c(j,k+1),c(j,k)])
    g.tri(p(i,0),p(j,0),[x,y-ry,z],tones[0])
    g.tri(p(j,2),p(i,2),[x+.26*rx,y+.99*ry,z],[c(j,2),c(i,2),tones[3]])
  }
}

// The dock and the sanctuary share the navigator's star. Use opposed
// half-facets in each ray, minute divisions and a pair of fine keylines.
export function star(g:Paint,x:number,y:number,z:number,r:number) {
  const p=(a:number,d:number,h=0):Vec3=>[x+r*sin(a)*d,y+h,z+r*cos(a)*d]
  const gold='#e3aa5d', pale='#fff1b8', enamel='#21575c'
  for(let i=0;i<64;i++){
    const t=i*PI/32,b=(i+1)*PI/32
    for(const [l,h] of [[.72,.755],[.875,.89]])g.quad(p(t,l),p(t,h),p(b,h),p(b,l),gold)
    g.quad(p(t,.77),p(t,.86),p(b,.86),p(b,.77),enamel)
    g.tri(p(t,.85,.004),p(t+.045,.85,.004),p(t+.022,.776,.004),i%2?gold:pale)
    if(i%8)continue
    const point=p(t,i%16?.68:1,.01),inner=p(t,.14,.01)
    g.tri(point,inner,p(t-.38,.268,.01),[pale,gold,pale])
    g.tri(point,p(t+.38,.268,.01),inner,[gold,enamel,enamel])
    g.tri(inner,p(t+PI/4,.14,.01),p(0,0,.01),gold)
  }
}

export function tuft(g:Paint,[x,y,z]:Vec3,r:number,seed:number) {
  for(let i=0;i<6;i++){
    const t=i*2.4+seed,a=r*sin(t),b=r*cos(t),h=r*(.76+.34*sin(seed+i))
    const tip:Vec3=[x+a*.78,y+h,z+b*.78],mid:Vec3=[x+a*.29,y+h*.81,z+b*.29]
    const base:Vec3=[x,y-r*.18,z]
    for(const s of [-1,1])g.quad(base,[x+a*.22+s*b*.15,y+h*.54,z+b*.22-s*a*.15],tip,mid,
      ['#28524a',s===1?'#427149':'#699836','#c0d952','#709d40'])
  }
}
