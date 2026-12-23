/** Make WebGL 2 behave like the least forgiving graphics chip that the standard allows.
 * GLSL ES leaves open what `min`, `max` and `clamp` make of a value that is no number.
 * Desktop chips drop it. Others hand it on, and it reaches whatever is drawn next. */
export function strictChip() {
  const parts=['','.x','.y','.z','.w'], types=[['float',1],['vec2',2],['vec3',3],['vec4',4]] as const;
  const each=(type:string,n:number,make:(part:string)=>string)=>n===1 ? make('') : type+'('+parts.slice(1,n+1).map(make).join(',')+')';
  let code=`
float strictNaN(){return uintBitsToFloat(0x7fc00000u);}
bool strictBad(float x){return (floatBitsToUint(x)&0x7fffffffu)>0x7f800000u;}
float strictLow(float a,float b){return strictBad(a)||strictBad(b)?strictNaN():min(a,b);}
float strictHigh(float a,float b){return strictBad(a)||strictBad(b)?strictNaN():max(a,b);}
`;
  for(const [t,n] of types) {
    code+=`${t} strictMin(${t} a,${t} b){return ${each(t,n,p=>`strictLow(a${p},b${p})`)};}
${t} strictMax(${t} a,${t} b){return ${each(t,n,p=>`strictHigh(a${p},b${p})`)};}
${t} strictClamp(${t} a,${t} b,${t} c){return strictMin(strictMax(a,b),c);}
`;
    if(n>1)code+=`${t} strictMin(${t} a,float b){return strictMin(a,${t}(b));}
${t} strictMax(${t} a,float b){return strictMax(a,${t}(b));}
${t} strictClamp(${t} a,float b,float c){return strictClamp(a,${t}(b),${t}(c));}
`;
  }
  for(const t of ['int','ivec2','ivec3','uint','uvec2'])code+=`${t} strictMin(${t} a,${t} b){return min(a,b);}
${t} strictMax(${t} a,${t} b){return max(a,b);}
${t} strictClamp(${t} a,${t} b,${t} c){return clamp(a,b,c);}
`;
  code+='#define min strictMin\n#define max strictMax\n#define clamp strictClamp\n';
  const proto=WebGL2RenderingContext.prototype, load=proto.shaderSource;
  let changed=0;
  proto.shaderSource=function(shader,source) {
    const head=/^#version 300 es[\s\S]*?precision \w+ int;\n/.exec(source)?.[0];
    if(head)changed++;
    load.call(this,shader,head ? head+code+source.slice(head.length) : source);
  };
  return {
    get changed(){return changed;},
    undo(){proto.shaderSource=load;},
  };
}
