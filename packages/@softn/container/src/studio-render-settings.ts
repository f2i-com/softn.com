/** Lightweight boot hint. The renderer also checks the live materials on every
 * draw so scripts can change the scene and old games remain playable. */
export function studioRenderSettings(project:{
  renderer?:string;
  lens?:{reflections?:number;mist?:number;aperture?:number};
  nodes:readonly {hidden?:boolean;shader?:{style?:string}}[];
  bloom?:number;
  occlusion?:number;
}) {
  const lens=project.lens;
  return {api:project.renderer==='webgl2'?'webgl2':'auto',post:!!(project.bloom || project.occlusion || lens)};
}
