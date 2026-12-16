// Test entry bundled in memory by verify.mjs. No guest code is loaded here.
import { createGameSession, gameStateHash, replayGame } from '@softn/game'
import project from './Sinder.game.json' with {type:'json'}
import replay from './Sinder.replay.json' with {type:'json'}

export async function check(mode) {
  const rendered=mode==='rendered'
  const canvas=rendered ? document.createElement('canvas') : undefined
  if(canvas){
    canvas.style.width='480px'
    canvas.style.height='320px'
    document.body.appendChild(canvas)
  }
  const trace=[], hashes=[]
  const started=performance.now()
  const session=createGameSession(project,{},{
    mode,clock:'manual',canvas,seed:42,onTick:state=>trace.push(state),
  })
  try {
    await session.ready
    const startupMs=performance.now()-started
    const initial=session.observe()
    const before=performance.now()
    const {state}=await session.advance(60,['forward'])
    const batchMs=performance.now()-before
    await new Promise(resolve=>setTimeout(resolve,80))
    if(JSON.stringify(state)!==JSON.stringify(session.observe()))throw Error('Moved between commands')
    const {state:done}=await session.perform('game.interact',{target:'sinder'})
    for(let n=0;n<10;n++){
      const result=await replayGame(session,replay)
      hashes.push(gameStateHash(result))
    }
    const rail=(await session.advance(120,['forward'])).state.player.position
    const gl=canvas?.getContext('webgl2')
    const debug=gl?.getExtension('WEBGL_debug_renderer_info')
    return {
      initial,state,done,trace,hashes,rail,startupMs,batchMs,
      renderer:debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : null,
      canvases:document.querySelectorAll('canvas').length,
    }
  } finally {
    session.dispose()
  }
}
