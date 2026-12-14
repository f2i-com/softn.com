interface Expr { text:string; vector:boolean }

// Parse only the scalar/vec3 expression subset used by Studio's Custom
// surface. Never insert a supplied shader, function name or identifier into
// WGSL without checking it. Anything else stays on the WebGL path.
export function surfaceExpression(text:string):string|undefined {
  if(text.length>1024)return;
  const tokens=text.match(/\d*\.\d+|\d+\.?|[a-zA-Z_]\w*|\S/g) ?? [];
  if(tokens.length>380)return;
  let at=0;
  const requireToken=(v:string)=>{if(tokens[at++]!==v)throw new Error();};
  const into=(e:Expr,vector:boolean)=>vector && !e.vector?'vec3f('+e.text+')':e.text;
  const expression=(precedence=0):Expr=>{
    const token=tokens[at++];
    let v:Expr;
    if(token==='-'){
      const x=expression(3);v={text:'(-'+x.text+')',vector:x.vector};
    } else if(token==='(') {
      v=expression();requireToken(')');
    } else if(token && /^[.0-9]/.test(token) && Number.isFinite(+token) && +token<=1e8) {
      v={text:token.startsWith('.')?'0'+token:token.endsWith('.')?token+'0':token.includes('.')?token:token+'.0',vector:false};
    } else if(['p','n','base','accent','eye','time','strength','rim','light'].includes(token)){
      v={text:token,vector:['p','n','base','accent','eye'].includes(token)};
    } else {
      const functions=['mix','smoothstep','clamp','max','min','pow','step','sin','cos','abs','floor','ceil',
        'fract','exp','sqrt','length','normalize','dot','vec3'];
      if(!functions.includes(token))throw new Error();
      requireToken('(');
      const args=[expression()];
      while(tokens[at]===','){at++;args.push(expression());}
      requireToken(')');
      const count=['mix','smoothstep','clamp'].includes(token)?3:['max','min','pow','step','dot'].includes(token)?2:1;
      if(token==='vec3'){
        if(args.length!==1 && (args.length!==3 || args.some(a=>a.vector)))throw new Error();
        v={text:'vec3f('+args.map(a=>a.text).join(',')+')',vector:true};
      } else {
        if(args.length!==count || (['dot','normalize','length'].includes(token) && args.some(a=>!a.vector)))throw new Error();
        const vector=args.some(a=>a.vector);
        v={text:token+'('+args.map(a=>into(a,vector)).join(',')+')',
          vector:vector && token!=='dot' && token!=='length'};
      }
    }
    if(tokens[at]==='.') {
      at++;
      const swizzle=tokens[at++];
      if(!v.vector || !swizzle || !/^(?:[xyz]|[xyz]{3}|[rgb]|[rgb]{3})$/.test(swizzle))throw new Error();
      v={text:v.text+'.'+swizzle,vector:swizzle.length===3};
    }
    for(;;) {
      const op=tokens[at];
      const rank=op==='+' || op==='-'?1:op==='*' || op==='/'?2:0;
      if(rank<=precedence)return v;
      at++;
      const b=expression(rank),vector=v.vector || b.vector;
      v={text:'('+into(v,vector)+' '+op+' '+into(b,vector)+')',vector};
    }
  };
  try {
    const result=expression();
    if(at===tokens.length && result.vector)return result.text;
  } catch { /* non-portable custom expressions are handled by WebGL */ }
}

export const foliageVertex=`
fn snGrass(pos:vec3f,nrm:vec3f,color:vec3f,instance:mat4x4f,model:mat4x4f,view:mat4x4f,proj:mat4x4f,
  clock:f32,breeze:vec2f,sun:vec3f,day:vec3f,ambient:vec3f)->mat4x4f {
  let frame=model*instance;
  let pivot=frame[3].xz;
  let variation=fract(52.982*fract(dot(pivot,vec2f(.06711,.00584))));
  var local=pos;
  var tint=color;
  if(color.r>1.7){
    if(variation<.76){local=vec3f(0.);}
    tint=select(vec3f(1.,.87,.39),vec3f(1.,.31,.21),variation>.9);
  }
  var world=frame*vec4f(local,1.);
  let wave=sin(dot(pivot,vec2f(.34,.21))-clock*2.15)+.34*sin(dot(pivot,vec2f(-.93,.71))+clock*3.9);
  let height=max(0.,local.y);
  let bend=breeze*(.48+.48*wave)*height*min(height*1.6,.75);
  world+=vec4f(bend.x,0.,bend.y,0.);
  let n=normalize((frame*vec4f(nrm,0.)).xyz);
  let diffuse=.24+.76*max(0.,dot(n,sun));
  let hue=mix(vec3f(.78,.88,1.),vec3f(1.25,1.02,.72),variation);
  let eye=view*world;
  return mat4x4f(proj*eye,vec4f(tint*hue*(ambient+day*diffuse),max(0.,-eye.z)),vec4f(0.),vec4f(0.));
}`;
export const foliageFragment=`
fn snGrassPixel(pigment:vec4f,mist:vec3f,density:f32)->vec4f {
  return vec4f(mix(pigment.xyz,mist,1.-exp(-density*density*pigment.w*pigment.w)),1.);
}`;

export function basicVertex(program:boolean,waves=false) {
  // Older water surfaces animate the mesh without a planar capture.
  const displacement=program?'+normal*(.055*strength*sin(5.*pos.y+2.*clock))':
    waves?'+vec3f(0.,strength*(.065*sin(pos.x*4.+clock)+.035*cos(pos.z*6.2+clock*1.4)),0.)':'';
  return `fn snSurface(pos:vec3f,normal:vec3f,color:vec3f,mv:mat4x4f,proj:mat4x4f,clock:f32,strength:f32)->mat4x4f {
    let cofactor=mat3x3f(cross(mv[1].xyz,mv[2].xyz),cross(mv[2].xyz,mv[0].xyz),cross(mv[0].xyz,mv[1].xyz));
    let n=cofactor*normal*sign(dot(mv[0].xyz,cofactor[0]));
    let p=pos${displacement};
    let eye=mv*vec4f(p,1.);
    return mat4x4f(proj*eye,vec4f(n,pos.x),vec4f(color,pos.y),vec4f(-eye.xyz,pos.z));
  }`;
}
export function basicFragment(expr:string) {
  return `fn snSurfacePixel(a:vec4f,b:vec4f,c:vec4f,pigment:vec3f,accent:vec3f,time:f32,strength:f32,bands:f32)->vec4f {
    let p=vec3f(a.w,b.w,c.w);
    let base=pigment*b.xyz;
    let n=normalize(a.xyz);
    let eye=c.xyz;
    let light=max(dot(n,normalize(vec3f(-.55,.8,.5))),0.);
    let rim=pow(1.-min(1.,abs(dot(normalize(eye),n))),2.5);
    return vec4f(${expr},1.);
  }`;
}
export const programExpression=`mix(pigment*.35,accent,smoothstep(-.75,.75,sin(time+bands*p.y+sin(4.*p.x+time))))*
  (.7+.35*dot(n,normalize(vec3f(.5,.8,1.))))`;
