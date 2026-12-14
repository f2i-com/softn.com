import * as THREE from 'three';
import type { GameProject, Vec3 } from './project';
import { hash, landscapeField, validateLandscape, type LandscapeField, type LandscapeSettings } from './terrain-field';
import { foliageMaterial, grassGeometry, lightFoliage, treeGeometry } from './terrain-foliage';

export { createLandscape, landscapeHeight, validateLandscape, type LandscapeSettings, type LandscapeBiome } from './terrain-field';

export interface LandscapeStats {
  /** Number of live terrain tiles, grass clumps and decorative trees. */
  chunks:number;
  grass:number;
  trees:number;
  /** Tiles filled since changing the generator, including reused buffers. */
  generated:number;
}

const palettes={
  meadow:['#357e62','#86bc53','#bfd66d','#998b7e','#e8f2d2'],
  alpine:['#275a56','#6e9c79','#98aea0','#798497','#f4fbff'],
  autumn:['#835838','#c79343','#e4bd62','#ac7d6a','#f2dcab'],
};

const clamp=(n:number)=>Math.max(0,Math.min(1,n));

class Palette {
  private readonly colors:THREE.Color[];
  private readonly color=new THREE.Color();
  private readonly trail=new THREE.Color();
  constructor(private readonly l:LandscapeSettings) {
    this.colors=palettes[l.biome].map(color=>new THREE.Color(color));
    this.trail.set(l.biome==='alpine' ? '#c6ccc0' : '#d7ad76');
  }

  at(height:number,slope:number,i:number,j:number) {
    const l=this.l;
    const [low,meadow,sun,rock,snow]=this.colors;
    const elevation=(height-l.level)/Math.max(.5,l.amplitude);
    const grain=hash(l.seed+53,i,j);
    this.color.copy(meadow)
      .lerp(low,clamp(.28-1.45*elevation))
      .lerp(sun,clamp(elevation*1.6+grain*.14))
      .lerp(rock,clamp((slope-.25)*2))
      .lerp(snow,clamp((elevation-(l.biome==='alpine' ? .34 : .71))*5))
      .multiplyScalar(.95+grain*.11);
    if(l.trailWidth) {
      const width=l.trailWidth*.5*l.resolution/l.size;
      this.color.lerp(this.trail,clamp(width+.28-Math.abs(i)+grain*.23)*(.86+grain*.12));
    }
    return this.color;
  }
}

function tileGeometry(l:LandscapeSettings) {
  const n=l.resolution, count=(n+1)**2;
  const geometry=new THREE.BufferGeometry();
  const indices=new Uint16Array(n*n*6);
  for(let j=0,k=0;j<n;j++) for(let i=0;i<n;i++) {
    const a=j*(n+1)+i,b=a+n+1;
    indices[k++]=a; indices[k++]=b; indices[k++]=a+1;
    indices[k++]=a+1; indices[k++]=b; indices[k++]=b+1;
  }
  geometry.setIndex(new THREE.BufferAttribute(indices,1));
  for(const name of ['position','color','normal']) {
    geometry.setAttribute(name,new THREE.BufferAttribute(new Float32Array(count*3),3).setUsage(THREE.DynamicDrawUsage));
  }
  geometry.boundingSphere=new THREE.Sphere(new THREE.Vector3(0,l.level,0),Math.hypot(l.size/Math.SQRT2,l.amplitude)+.001);
  return geometry;
}

// Each tile owns just its indexed ground and two instance buffers. The
// foliage vertices, shaders and ground material are shared for all tiles.
class Tile {
  readonly ground:THREE.Mesh;
  readonly grass?:THREE.InstancedMesh;
  readonly trees?:THREE.InstancedMesh;
  x=Infinity;
  z=Infinity;

  constructor(private readonly scene:THREE.Scene,private readonly settings:LandscapeSettings,
    surface:THREE.MeshStandardMaterial,foliage:THREE.ShaderMaterial,
    grass:THREE.BufferGeometry|undefined,trees:THREE.BufferGeometry|undefined) {
    this.ground=new THREE.Mesh(tileGeometry(settings),surface);
    this.ground.userData.softnStreamed=true;
    this.ground.receiveShadow=true;
    this.ground.name='Landscape';
    if(grass) this.grass=new THREE.InstancedMesh(grass,foliage,settings.grass);
    if(trees) this.trees=new THREE.InstancedMesh(trees,foliage,settings.trees);
    for(const mesh of [this.grass,this.trees]) if(mesh) {
      mesh.name=mesh===this.grass ? 'Grass' : 'Trees';
      mesh.castShadow=mesh===this.trees;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    }
  }

  move(x:number,z:number,field:LandscapeField,palette:Palette) {
    this.x=x;
    this.z=z;
    const {size,resolution:n}=this.settings;
    const geometry=this.ground.geometry, attr=geometry.attributes;
    const normals=attr.normal, colors=attr.color, positions=attr.position;
    const mid=n/2, step=field.step;
    for(let j=0,k=0;j<=n;j++) for(let i=0;i<=n;i++,k++) {
      const u=x*n+i-mid, v=z*n+j-mid;
      const h=field.vertex(u,v);
      // Global neighbors give identical vertex normals AND colors to the
      // two tiles on either side of a boundary, even after a teleport.
      const sx=(field.vertex(u-1,v)-field.vertex(u+1,v))/(2*step);
      const sz=(field.vertex(u,v-1)-field.vertex(u,v+1))/(2*step);
      const length=Math.sqrt(1+sx*sx+sz*sz);
      const color=palette.at(h,Math.sqrt(sx*sx+sz*sz),u,v);
      positions.setXYZ(k,(i-mid)*step,h,(j-mid)*step);
      normals.setXYZ(k,sx/length,1/length,sz/length);
      colors.setXYZ(k,color.r,color.g,color.b);
    }
    positions.needsUpdate=normals.needsUpdate=colors.needsUpdate=true;
    if(this.grass) this.plant(this.grass,field,false);
    if(this.trees) this.plant(this.trees,field,true);
    for(const mesh of [this.ground,this.grass,this.trees]) if(mesh) {
      mesh.position.set(x*size,0,z*size);
      if(!mesh.parent) this.scene.add(mesh);
    }
  }

  private plant(mesh:THREE.InstancedMesh,field:LandscapeField,tree:boolean) {
    const l=this.settings;
    const seed=(hash(l.seed+(tree ? 753 : 987),this.x,this.z)*4294967296)>>>0;
    const n=tree ? l.trees : l.grass;
    const normal=new THREE.Vector3(), matrix=new THREE.Matrix4();
    let count=0;
    // Independent streams keep tree placement stable while editing grass.
    // A jittered lattice spreads candidates without pairwise distance tests.
    const cols=Math.max(1,Math.floor(Math.sqrt(n))), rows=Math.ceil(n/cols);
    for(let i=0;i<n;i++) {
      const x=((i%cols+.1+.8*hash(seed,i,1))/cols-.5)*l.size;
      const z=((Math.floor(i/cols)+.1+.8*hash(seed,i,2))/rows-.5)*l.size;
      const wx=this.x*l.size+x, wz=this.z*l.size+z, distance=wx*wx+wz*wz;
      if(l.trailWidth && Math.abs(wx)<l.trailWidth*.5+(tree ? 1.5 : 0)) continue;
      if(distance<(tree ? (l.clearing+1.5)**2 : Math.min(l.clearing,2.5)**2)) continue;
      const y=field.height(wx,wz,normal);
      if(normal.y<(tree ? .85 : .76) || (l.biome==='alpine' && y>l.level+.43*l.amplitude)) continue;
      const size=tree ? .7+.8*hash(seed,i,3) : .58+.84*hash(seed,i,3);
      if(tree) this.shade(x,z,size);
      const angle=hash(seed,i,4)*Math.PI*2, s=size*Math.sin(angle), c=size*Math.cos(angle);
      matrix.set(c,0,s,x, 0,size,0,y, -s,0,c,z, 0,0,0,1);
      mesh.setMatrixAt(count++,matrix);
    }
    mesh.count=count;
    mesh.visible=count!==0;
    mesh.instanceMatrix.needsUpdate=true;
    mesh.boundingBox=mesh.boundingSphere=null;
  }

  // Soft contact shade stays beneath trunks even beyond the moving sun's
  // shadow map. Leave edge samples unchanged so a tile is self-contained.
  private shade(x:number,z:number,size:number) {
    const l=this.settings,n=l.resolution,s=n/l.size;
    const a=n*.5+x*s,b=n*.5+z*s,r=Math.max(1.3,1.82*s*size);
    const color=this.ground.geometry.attributes.color;
    for(let j=Math.max(1,Math.ceil(b-r));j<n && j<b+r;j++) {
      for(let i=Math.max(1,Math.ceil(a-r));i<n && i<a+r;i++) {
        const t=Math.max(0,1-((i-a)**2+(j-b)**2)/(r*r)),k=j*(n+1)+i;
        const shade=1-.44*t*t;
        color.setXYZ(k,color.getX(k)*shade,color.getY(k)*shade,color.getZ(k)*shade);
      }
    }
  }

  dispose() {
    this.ground.removeFromParent();
    this.ground.geometry.dispose();
    (this.ground as unknown as THREE.EventDispatcher<{dispose:object}>).dispatchEvent({type:'dispose'});
    for(const mesh of [this.grass,this.trees]) if(mesh) {
      mesh.removeFromParent();
      mesh.dispose();
    }
  }
}

/** A fixed pool follows the player or camera. A one-cell crossing updates
 * a single strip. A teleport reuses the entire pool. No object is created
 * per blade, and steady-state motion changes only shared uniforms. */
export class TerrainStream {
  private signature?:string;
  private settings?:LandscapeSettings;
  private field?:LandscapeField;
  private focus?:THREE.Object3D;
  private readonly tiles:Tile[]=[];
  private foliage?:THREE.ShaderMaterial;
  private surface?:THREE.MeshStandardMaterial;
  private grass?:THREE.BufferGeometry;
  private trees?:THREE.BufferGeometry;
  private palette?:Palette;
  private x=Infinity;
  private z=Infinity;
  readonly stats:LandscapeStats={chunks:0,grass:0,trees:0,generated:0};

  constructor(private readonly scene:THREE.Scene) {}

  sync(project:GameProject,objects:Map<string,THREE.Object3D>) {
    const settings=project.landscape;
    const player=settings?.focus==='player' && project.nodes.find(n=>n.role==='player' && !n.hidden);
    const focus=player ? objects.get(player.id) : undefined;
    const signature=settings && JSON.stringify(settings);
    if(signature===this.signature) {
      this.focus=focus;
      return;
    }
    this.dispose();
    if(!settings) return;
    validateLandscape(settings);
    this.signature=signature;
    this.focus=focus;
    this.settings={...settings};
    this.field=landscapeField(settings);
    this.palette=new Palette(settings);
    this.surface=new THREE.MeshStandardMaterial({vertexColors:true,roughness:.96});
    this.foliage=foliageMaterial();
    this.grass=settings.grass ? grassGeometry(settings.biome) : undefined;
    this.trees=settings.trees ? treeGeometry(settings.biome) : undefined;
    for(let i=0;i<(settings.radius*2+1)**2;i++) {
      this.tiles.push(new Tile(this.scene,this.settings,this.surface,this.foliage,this.grass,this.trees));
    }
  }

  get animated() {
    return !!this.settings?.wind && !!(this.grass || this.trees);
  }

  update(camera:THREE.Camera,seconds:number,wind?:Vec3) {
    const l=this.settings;
    if(!l) return;
    const p=this.focus?.visible ? this.focus.position : camera.position;
    const x=Math.floor(p.x/l.size+.5), z=Math.floor(p.z/l.size+.5);
    if(!Number.isSafeInteger(x) || !Number.isSafeInteger(z) || Math.abs(x)>1e8 || Math.abs(z)>1e8) return;
    // Keep the loops bounded even if a script assigns huge transforms.
    if(this.x!==x || this.z!==z) {
      const recycle:Tile[]=[], retained=new Set<string>();
      const r=l.radius;
      for(const tile of this.tiles) {
        if(Math.abs(x-tile.x)>r || Math.abs(z-tile.z)>r) recycle.push(tile);
        else retained.add(tile.x+','+tile.z);
      }
      for(let j=-r;j<=r;j++) for(let i=-r;i<=r;i++) {
        if(retained.has((x+i)+','+(z+j))) continue;
        recycle.pop()!.move(x+i,z+j,this.field!,this.palette!);
        this.stats.generated++;
      }
      this.x=x;
      this.z=z;
      this.stats.chunks=this.tiles.length;
      this.stats.grass=this.stats.trees=0;
      for(const tile of this.tiles) {
        this.stats.grass+=tile.grass?.count ?? 0;
        this.stats.trees+=tile.trees?.count ?? 0;
      }
    }
    if(this.grass || this.trees) lightFoliage(this.foliage!,this.scene,seconds,l.wind,wind);
  }

  dispose() {
    for(const tile of this.tiles) tile.dispose();
    this.tiles.length=0;
    this.grass?.dispose();
    this.trees?.dispose();
    this.foliage?.dispose();
    this.surface?.dispose();
    this.field=this.settings=this.signature=this.focus=this.palette=undefined;
    this.foliage=this.surface=this.grass=this.trees=undefined;
    this.x=this.z=Infinity;
    this.stats.chunks=this.stats.grass=this.stats.trees=this.stats.generated=0;
  }
}
