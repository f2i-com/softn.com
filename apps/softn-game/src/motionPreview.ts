import type { GameScene,MotionGraph,MotionRequest } from '@softn/game';

// Share only the viewport sample. Closing the editor releases the Three.js
// scene even when the undo history still holds a graph.
export type MotionPreview = NonNullable<ReturnType<GameScene['motionState']>>;
export const motionPreview = new WeakMap<MotionGraph,MotionPreview>();

// Store data, never scene callbacks. A preview command is consumed once
// by the next animation frame, without changing the project or undo stack.
const pending=new WeakMap<MotionGraph,{name:string; action:MotionRequest}>();
const inputs=new WeakMap<MotionGraph,{name:string;value:string|number}>();
export function previewInput(graph:MotionGraph,name:string,value:string|number) {
  inputs.set(graph,{name,value});
}
export function previewShot(graph:MotionGraph,name:string,action:MotionRequest) {
  pending.set(graph,{name,action});
}
export function updateMotionPreview(world:GameScene,graph:MotionGraph,layer='') {
  const input=inputs.get(graph);
  if (input) {
    inputs.delete(graph);
    if (typeof input.value==='number') world.seekMotionInput(input.name,input.value,layer);
    else world.setMotionInput(input.name,input.value,layer);
  }
  const request=pending.get(graph);
  if (request) {
    pending.delete(graph);
    world.requestMotion(request.name,request.action,layer);
  }
  const cursor=world.motionState(layer);
  if (cursor) motionPreview.set(graph,cursor);
}
