import { test, expect } from '@playwright/test';
import * as THREE from 'three';
import { createParticles, ParticleSystem, type ParticleCollision } from '../../packages/@softn/game/src/particles';
import { makeNode } from '../../packages/@softn/game/src/project';
import { needs3D } from '../helpers/graphics';

test('GPU particles sweep planes, boxes and spheres in WebGL2',async({page})=>{
  await needs3D(page,'page');
  const floor:ParticleCollision={type:'plane',height:-1,bounce:.5,friction:.25};
  const obstacle:ParticleCollision={type:'object',target:'solid',bounce:.5,friction:.25};
  const source=new THREE.Object3D(),solid=new THREE.Object3D();
  const objects=new Map([['drop',source],['solid',solid]]);
  const scene=new THREE.Scene(),system=new ParticleSystem(scene);
  const cases:{name:string;time:number;wind:number;speed:number;gravity:number;matrices:number[];expected:number[]}[]=[];
  function check(name:string,time:number,contacts:ParticleCollision[],expected:number[],wind=1,speed=2,gravity=0,kind:'sphere'|'box'='box') {
    const collisions=[...contacts];
    // Pad to one shared shader variant with unreachable planes.
    while(collisions.length<4) collisions.push({type:'plane',height:-100});
    system.sync([makeNode('sphere','drop',{particles:{...createParticles('Rain'),collisions}}),makeNode(kind,'solid')]);
    system.update(time,objects);
    const cloud=scene.children[0] as THREE.Points<THREE.BufferGeometry,THREE.ShaderMaterial>;
    const matrices=cloud.material.uniforms.contacts.value as THREE.Matrix4[];
    cases.push({name,time,wind,speed,gravity,matrices:matrices.flatMap(m=>m.toArray()),expected});
  }
  check('free flight',.25,[floor],[.25,-.5]);
  check('bounce and friction',1,[floor],[.875,-.5]);
  check('stick',1,[{...floor,response:'stick'}],[.5,-1]);
  check('kill clips the point',1,[{...floor,response:'kill'}],[2,2]);
  check('nearest hit wins',1,[{...floor,height:-1.08,response:'kill'},floor],[.875,-.5]);
  check('sloping plane',1,[{type:'plane',normal:[1,1,0],height:-.5*Math.SQRT1_2,bounce:1,friction:0}],[1.5,-.5],0);
  check('two successive impacts',1.4,[{...floor,bounce:1},{type:'plane',normal:[0,-1,0],height:-.3,bounce:1}],[0,-.2],0);
  check('gravity arc',1,[{...floor,bounce:1}],[0,0],0,0,-8);
  check('settling',1.9,[{...floor,bounce:0}],[0,-1],0,0,-8);
  solid.scale.set(3,.01,1);
  solid.position.set(0,-1.005,0);
  check('fast crossing of thin box',1,[obstacle],[.875,-.5]);
  solid.scale.x=.3;
  check('outside box footprint',1,[obstacle],[1,-2]);
  solid.rotation.z=-Math.PI/4;
  solid.position.set(-.005*Math.SQRT1_2,-.5-.005*Math.SQRT1_2,0);
  check('rotated ramp',1,[{...obstacle,bounce:1,friction:0}],[1.5,-.5],0);
  solid.rotation.z=0;
  solid.position.set(.5,-2,0);
  solid.scale.set(2,2,2);
  check('sphere',1,[obstacle],[.875,-.5],1,2,0,'sphere');
  const material=(scene.children[0] as THREE.Points<THREE.BufferGeometry,THREE.ShaderMaterial>).material;
  const results=await page.evaluate(({cases,vertex,defines})=>{
    const gl=document.createElement('canvas').getContext('webgl2')!;
    const program=gl.createProgram()!;
    function shader(stage:number,code:string) {
      const s=gl.createShader(stage)!;
      gl.shaderSource(s,'#version 300 es\nprecision highp float;\nprecision highp int;\n'+code);
      gl.compileShader(s);
      if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'Particle shader compilation failed');
      gl.attachShader(program,s);
    }
    shader(gl.VERTEX_SHADER,Object.entries(defines).map(([k,v])=>'#define '+k+' '+v+'\n').join('')+
      '#define varying out\nuniform mat4 projectionMatrix, modelViewMatrix;\n'+vertex);
    shader(gl.FRAGMENT_SHADER,'out vec4 color; void main(){color=vec4(1.);}');
    gl.transformFeedbackVaryings(program,['gl_Position'],gl.INTERLEAVED_ATTRIBS);
    gl.linkProgram(program);
    if(!gl.getProgramParameter(program,gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? 'Particle shader link failed');
    gl.useProgram(program);
    const uniform=(name:string)=>gl.getUniformLocation(program,name);
    const identity=[1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1];
    gl.uniformMatrix4fv(uniform('modelViewMatrix'),false,identity);
    gl.uniformMatrix4fv(uniform('projectionMatrix'),false,identity);
    gl.uniform4f(uniform('dynamics'),0,0,0,1);
    gl.uniform3f(uniform('sizes'),.1,.1,1);
    // For gl_VertexID=0 this hash cancels the phase. A point then has age = time / lifetime.
    gl.uniform1ui(uniform('emitterSeed'),33350994);
    const buffer=gl.createBuffer();
    gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER,buffer);
    gl.bufferData(gl.TRANSFORM_FEEDBACK_BUFFER,16,gl.STREAM_READ);
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER,0,buffer);
    gl.enable(gl.RASTERIZER_DISCARD);
    return cases.map(c=>{
      gl.uniformMatrix4fv(uniform('contacts[0]'),false,c.matrices);
      gl.uniform1f(uniform('clock'),c.time);
      gl.uniform4f(uniform('motion'),c.speed,c.gravity,0,2);
      gl.uniform3f(uniform('wind'),c.wind,0,0);
      gl.beginTransformFeedback(gl.POINTS);
      gl.drawArrays(gl.POINTS,0,1);
      gl.endTransformFeedback();
      const output=new Float32Array(4);
      gl.getBufferSubData(gl.TRANSFORM_FEEDBACK_BUFFER,0,output);
      if(gl.getError()!==gl.NO_ERROR) throw new Error('WebGL feedback failed at '+c.name);
      return Array.from(output);
    });
  },{cases,vertex:material.vertexShader,defines:material.defines});
  for(const [i,c] of cases.entries()) {
    expect(results[i][0],c.name+' X').toBeCloseTo(c.expected[0],2);
    expect(results[i][1],c.name+' Y').toBeCloseTo(c.expected[1],2);
  }
});
