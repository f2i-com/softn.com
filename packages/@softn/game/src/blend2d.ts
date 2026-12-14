export interface BlendPoint2D { x:number; y:number; clip:string }
export interface BlendTree2D {
  /** Names of the independent horizontal and vertical motion parameters. */
  x:string;
  y:string;
  points:BlendPoint2D[];
}

type Point = { x:number; y:number };
type Edge = [number,number];
type Triangle = [number,number,number];

function area(a:Point,b:Point,c:Point) {
  return (b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
}

// Positive for a point inside a counterclockwise triangle's circumcircle.
// Exact ties use the sorted insertion order to choose one diagonal.
function inside(a:Point,b:Point,c:Point,p:Point) {
  const square = (v:Point) => (v.x-p.x)**2+(v.y-p.y)**2;
  return square(a)*area(b,c,p)-square(b)*area(a,c,p)+square(c)*area(a,b,p) > 0;
}

function toggle(edges:Map<number,Edge>,a:number,b:number,n:number) {
  const id = Math.min(a,b)*n+Math.max(a,b);
  if (!edges.delete(id)) edges.set(id,[a,b]);
}

function triangulate(points:readonly Point[]) {
  const n = points.length;
  const sorted = points.map((_,i)=>i).sort((a,b)=>points[a].x-points[b].x || points[a].y-points[b].y);
  const xs = points.map(p=>p.x), ys = points.map(p=>p.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  const span = Math.max(Math.max(...xs)-x,Math.max(...ys)-y) || 1;
  const vertices = points.map(p => ({x:(p.x-x)/span,y:(p.y-y)/span}));
  vertices.push({x:-1024,y:-1024},{x:1024,y:-1024},{x:0,y:1024});
  let triangles: Triangle[] = [[n,n+1,n+2]];
  // Bowyer–Watson. Shared edges of the removed triangles cancel, leaving
  // the polygon around the new vertex. The resulting samples never overlap.
  for (const i of sorted) {
    const exposed = new Map<number,Edge>();
    triangles = triangles.filter(([a,b,c]) => {
      if (!inside(vertices[a],vertices[b],vertices[c],vertices[i])) return true;
      toggle(exposed,a,b,n+3);
      toggle(exposed,b,c,n+3);
      toggle(exposed,c,a,n+3);
      return false;
    });
    for (const [a,b] of exposed.values()) {
      if (area(vertices[a],vertices[b],vertices[i])>0) triangles.push([a,b,i]);
    }
  }
  triangles = triangles.filter(t=>t.every(i=>i<n));
  const outer = new Map<number,Edge>();
  for (const [a,b,c] of triangles) {
    toggle(outer,a,b,n);
    toggle(outer,b,c,n);
    toggle(outer,c,a,n);
  }
  const edges = [...outer.values()];
  // A line or two points form a usable path while editing.
  if (!triangles.length) for (let i=1;i<n;i++) edges.push([sorted[i-1],sorted[i]]);
  return {triangles,edges};
}

const cache = new WeakMap<readonly Point[],ReturnType<typeof triangulate>>();
function mesh(points:readonly Point[]) {
  let result = cache.get(points);
  if (!result) {
    result = triangulate(points);
    cache.set(points,result);
  }
  return result;
}

/** Triangle vertex indices into the immutable points list. */
export function blendTriangles2D(points:readonly Point[]):readonly (readonly [number,number,number])[] {
  return mesh(points).triangles;
}

/** Barycentric weights, indexed like points. Inputs outside the convex hull
 * project onto its nearest edge instead of extrapolating negative weights. */
export function blendWeights2D(points:readonly Point[],x:number,y:number):number[] {
  const weights = points.map(()=>0);
  if (!points.length) return weights;
  const exact = points.findIndex(p=>p.x===x && p.y===y);
  if (exact!==-1 || points.length===1) {
    weights[Math.max(0,exact)] = 1;
    return weights;
  }
  const {triangles,edges} = mesh(points);
  const sample = {x,y};
  for (const [i,j,k] of triangles) {
    const a = points[i], b = points[j], c = points[k];
    const total = area(a,b,c);
    const u = area(b,c,sample)/total, v = area(c,a,sample)/total, w = 1-u-v;
    if (Math.min(u,v,w)<-1e-10) continue;
    const sum = Math.max(0,u)+Math.max(0,v)+Math.max(0,w);
    weights[i] = Math.max(0,u)/sum;
    weights[j] = Math.max(0,v)/sum;
    weights[k] = Math.max(0,w)/sum;
    return weights;
  }
  let minimum = Infinity;
  for (const [i,j] of edges) {
    const a = points[i], b = points[j], dx = b.x-a.x, dy = b.y-a.y;
    const t = Math.max(0,Math.min(1,((x-a.x)*dx+(y-a.y)*dy)/(dx*dx+dy*dy || 1)));
    const distance = Math.hypot(x-a.x-t*dx,y-a.y-t*dy);
    if (minimum !== Infinity && distance >= minimum) continue;
    minimum = distance;
    weights.fill(0);
    weights[i] = 1-t;
    weights[j] = t;
  }
  return weights;
}
