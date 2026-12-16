// Build-time only. A material per colour would turn houses into hundreds of
// draw calls. Instead paint indexed vertices in linear colour and split only
// the translucent surfaces. Studio stores a portable glTF for each asset.
import {makeNode, type GameNode, type Vec3, type ModelAsset} from '@softn/game'
import {Color, Euler, Quaternion, Vector3} from 'three'
export type {Vec3}

type Track = Array<[time:number,x:number,y:number,z:number]>
type Motion = {rotation?:Track, position?:Track, scale?:Track}
type Child = {shape:Paint, offset:Vec3, clips:Record<string,Motion>}
type Tint = string | string[]
type Attribute = {bufferView:number,componentType:number,count:number,type:string,min?:number[],max?:number[]}
type Clip = {name:string,samplers:Array<{input:number,output:number}>,channels:Array<{sampler:number,target:{node:number,path:string}}>}
const rotation = (v:Vec3)=>new Euler(...v.map(v=>v*Math.PI/180) as Vec3)
const linear = new Map<string,number[]>()
const add = (a:Vec3,b:Vec3):Vec3=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]]
const lo = (a:Vec3,b:Vec3):Vec3=>[Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.min(a[2],b[2])]
const hi = (a:Vec3,b:Vec3):Vec3=>[Math.max(a[0],b[0]),Math.max(a[1],b[1]),Math.max(a[2],b[2])]

class Batch {
  indices:number[]=[]
  positions:number[]=[]
  colors:number[]=[]
  lo:Vec3=[Infinity,Infinity,Infinity]
  hi:Vec3=[-Infinity,-Infinity,-Infinity]
  seen=new Map<string,number>()
  add(v:Vec3,color:string) {
    // A tenth of a millimetre is finer than the smallest detail in the kit.
    const p = v.map(x=>Math.fround(Math.round(x*10000)/10000)) as Vec3
    const id = p.join(',')+color
    let index=this.seen.get(id)
    if (index===undefined) {
      if(!p.every(Number.isFinite)) throw new Error('Invalid vertex '+id)
      this.lo=lo(this.lo,p)
      this.hi=hi(this.hi,p)
      index=this.positions.length/3
      this.seen.set(id,index)
      this.positions.push(...p)
      let rgb=linear.get(color)
      if(!rgb) {
        if(!/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(color))throw new Error('Invalid pigment '+color)
        rgb=new Color(color.slice(0,7)).toArray()
        linear.set(color,rgb)
      }
      this.colors.push(...rgb)
    }
    return index
  }
}

export class Paint {
  private batches = new Map<number,Batch>()
  private children:Child[]=[]
  child(shape:Paint,offset:Vec3,clips:Record<string,Motion>={}) {
    this.children.push({shape,offset,clips})
    return this
  }
  // Convex faces only. A tint array gives independent vertex colours.
  // A smooth group shares its area-weighted normals. Leave facets intact
  // on joinery, brass and cut rock.
  face(points:Vec3[],color:Tint,mode:'flat'|'smooth'='flat') {
    const c=typeof color==='string'?color:color[0]
    const alpha=mode==='smooth'?-2:c.length===9?parseInt(c.slice(7),16)/255:1
    let b=this.batches.get(alpha)
    if(!b)this.batches.set(alpha,b=new Batch())
    const idx=points.map((v,i)=>b.add(v,typeof color==='string'?color:color[i]))
    for(let i=2;i<idx.length;i++)b.indices.push(idx[0],idx[i-1],idx[i])
    return this
  }
  tri(a:Vec3,b:Vec3,c:Vec3,color:Tint) {return this.face([a,b,c],color)}
  quad(a:Vec3,b:Vec3,c:Vec3,d:Vec3,color:Tint){return this.face([a,b,c,d],color)}
  box(center:Vec3,size:Vec3,color:string,angles:Vec3=[0,0,0]) {
    const e=rotation(angles)
    const v=Array.from({length:8},(_,i)=>add(center,new Vector3(
      size[0]*(i&1?.5:-.5),size[1]*(i&2?.5:-.5),size[2]*(i&4?.5:-.5)
    ).applyEuler(e).toArray()))
    for(const f of [[0,2,3,1],[4,5,7,6],[0,4,6,2],[1,3,7,5],[2,6,7,3],[0,1,5,4]])this.face(f.map(i=>v[i]),color)
    return this
  }
  rod(a:Vec3,b:Vec3,r:number,color:string,sides=8,endRadius=r) {
    const dir = new Vector3(...b).sub(new Vector3(...a)).normalize()
    const u=dir.clone().cross(Math.abs(dir.y)>.99 ? new Vector3(1,0,0):new Vector3(0,1,0)).normalize()
    const v=dir.clone().cross(u)
    const ring=(at:Vec3,r:number)=>Array.from({length:sides},(_,i)=>{
      const t=i*Math.PI*2/sides
      return add(at,u.clone().multiplyScalar(r*Math.cos(t)).addScaledVector(v,r*Math.sin(t)).toArray())
    })
    const p=ring(a,r),q=ring(b,endRadius)
    for(let i=0;i<sides;i++) {
      const j=(i+1)%sides
      if(!endRadius)this.tri(p[i],p[j],b,color)
      else if(!r)this.tri(a,q[j],q[i],color)
      else this.quad(p[i],p[j],q[j],q[i],color)
    }
    if(r)this.face(p.reverse(),color)
    if(endRadius)this.face(q,color)
    return this
  }
  orb(center:Vec3,radii:Vec3,color:string,sides=8,rings=5,angles:Vec3=[0,0,0]) {
    const e=rotation(angles)
    const vertex=(i:number,j:number)=>{
      const p=j*Math.PI/rings,t=i*2*Math.PI/sides
      return add(center,new Vector3(
        radii[0]*Math.cos(t)*Math.sin(p),radii[1]*Math.cos(p),radii[2]*Math.sin(t)*Math.sin(p)
      ).applyEuler(e).toArray())
    }
    for(let j=0;j<rings;j++)for(let i=0;i<sides;i++) {
      if(!j)this.tri(vertex(i,j),vertex(i+1,j+1),vertex(i,j+1),color)
      else if(j===rings-1)this.tri(vertex(i,j),vertex(i+1,j),vertex(i,j+1),color)
      else this.quad(vertex(i,j),vertex(i+1,j),vertex(i+1,j+1),vertex(i,j+1),color)
    }
    return this
  }
  model():ModelAsset {
    const accessors:Attribute[]=[], bufferViews:{buffer:number,byteOffset:number,byteLength:number}[]=[]
    const chunks:Buffer[]=[]
    let bytes=0
    function attr(data:number[],size:number,index=false,min?:number[],max?:number[]) {
      const values = index ? data.some(x=>x>65535) ? new Uint32Array(data) : new Uint16Array(data) : new Float32Array(data)
      const pad=(4-(bytes%4))%4
      if(pad){chunks.push(Buffer.alloc(pad));bytes+=pad}
      chunks.push(Buffer.from(values.buffer))
      const view=bufferViews.push({buffer:0,byteOffset:bytes,byteLength:values.byteLength})-1
      bytes+=values.byteLength
      return accessors.push({bufferView:view,componentType:index?values.BYTES_PER_ELEMENT===2?5123:5125:5126,
        count:data.length/size,type:size===1?'SCALAR':'VEC'+size,min,max})-1
    }
    const nodes:Array<{name:string,mesh?:number,translation:Vec3,children?:number[]}>=[]
    const meshes:object[]=[], materials:object[]=[], animations:Clip[]=[]
    const alphaIndex=new Map<number,number>()
    let min:Vec3=[Infinity,Infinity,Infinity],max:Vec3=[-Infinity,-Infinity,-Infinity]
    function append(part:Child,parent:Vec3) {
      const {shape,offset,clips}=part
      const origin=add(parent,offset)
      const index=nodes.length
      const node:typeof nodes[number]={name:'Part_'+index,translation:offset}
      nodes.push(node)
      const primitives=[]
      for(const [group,b] of shape.batches) {
        const alpha=group<0?1:group
        min=lo(min,add(origin,b.lo))
        max=hi(max,add(origin,b.hi))
        if (!alphaIndex.has(group)) alphaIndex.set(group,materials.push({
          doubleSided:true,alphaMode:alpha===1?'OPAQUE':'BLEND',
          pbrMetallicRoughness:{baseColorFactor:[1,1,1,alpha],metallicFactor:.045,roughnessFactor:.76}
        })-1)
        const attributes:Record<string,number>={POSITION:attr(b.positions,3,false,b.lo,b.hi),COLOR_0:attr(b.colors,3)}
        if(group===-2){
          const normals=Array.from({length:b.positions.length/3},()=>new Vector3())
          const a=new Vector3(),v=new Vector3(),w=new Vector3()
          for(let i=0;i<b.indices.length;i+=3){
            const j=b.indices[i],k=b.indices[i+1],l=b.indices[i+2]
            a.fromArray(b.positions,j*3)
            v.fromArray(b.positions,k*3).sub(a).cross(w.fromArray(b.positions,l*3).sub(a))
            normals[j].add(v);normals[k].add(v);normals[l].add(v)
          }
          attributes.NORMAL=attr(normals.flatMap(n=>n.normalize().toArray()),3)
        }
        primitives.push({attributes,indices:attr(b.indices,1,true),material:alphaIndex.get(group)})
      }
      if(primitives.length)node.mesh=meshes.push({primitives})-1
      for(const [name,tracks] of Object.entries(clips)) {
        let clip=animations.find(a=>a.name===name)
        if(!clip)animations.push(clip={name,channels:[],samplers:[]})
        for(const [channel,keys] of Object.entries(tracks) as [string,Track][]) {
          const path=channel==='position'?'translation':channel
          const times=keys.map(k=>k[0])
          const values=keys.flatMap(([,x,y,z])=>path==='rotation' ?
            new Quaternion().setFromEuler(rotation([x,y,z])).toArray() :
            path==='translation'?add([x,y,z],offset):[x,y,z])
          const sampler=clip.samplers.push({input:attr(times,1,false,[times[0]],[times[times.length-1]]),
            output:attr(values,path==='rotation'?4:3)})-1
          clip.channels.push({sampler,target:{node:index,path}})
        }
      }
      if(shape.children.length)node.children=shape.children.map(child=>append(child,origin))
      return index
    }
    append({shape:this,offset:[0,0,0],clips:{}},[0,0,0])
    const asset={asset:{version:'2.0',generator:'Skybound'},scene:0,scenes:[{nodes:[0]}],
      nodes,meshes,materials,animations:animations.length?animations:undefined,accessors,bufferViews,
      buffers:[{byteLength:bytes,uri:'data:application/octet-stream;base64,'+Buffer.concat(chunks).toString('base64')}]}
    return {source:JSON.stringify(asset),size:max.map((v,i)=>v-min[i]) as Vec3,
      center:max.map((v,i)=>(v+min[i])*.5) as Vec3,bones:[],
      clips:animations.map(a=>({name:a.name,duration:Math.max(...a.samplers.map(s=>accessors[s.input].max![0]))}))}
  }
  node(id:string,position:Vec3,fields:Partial<GameNode>={}) {
    return makeNode('gltf',id,{name:id.replaceAll('_',' '),position,model:this.model(),...fields})
  }
}
