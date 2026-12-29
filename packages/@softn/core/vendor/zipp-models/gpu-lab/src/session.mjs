import {execution} from './fusion.mjs';
import {check, checkFiniteOutput, ComputeError, float32Data, ownedFloat32, checkClassTargets, checkIndices, adamStep, sizeOf} from './graph.mjs';
const clock=()=>globalThis.performance?.now()??Date.now();
/** A plan node with some fields replaced for one step: the node as prototype
 * (backends only read a node's fields), not a copy of its every field. The
 * fields are defined, not assigned: a plan's nodes are frozen, and a frozen
 * prototype's field cannot be assigned over. */
const derived=(n,fields)=>{
  const node=Object.create(n);
  for(const k of Object.keys(fields))Object.defineProperty(node,k,{value:fields[k],enumerable:true,writable:true,configurable:true});
  return node;
};

/** What sessions prepared with `share` have in common: the ledger of held
 * handles, the plans' copies of the arrays they were given, and the cells of
 * their weights (by copy) and carried tensors (by name). */
export const newFamily=()=>({retained:new Map(),copies:new WeakMap(),weights:new WeakMap(),carried:new Map()});

/**
 * A prepared plan with device-resident tensors: `runtime.prepare(program)`
 * validated the program ONCE; every `run` uploads only the inputs it is given,
 * dispatches the cached plan (several training steps back to back where the
 * backend can record them into one command buffer) and reads back only the
 * named outputs. Tensors the program marks `carry` and outputs listed in
 * `resident` stay on the device between runs; `download` fetches them.
 *
 * Handles cross a step boundary in the backend's *persisted* form (identity
 * for buffers, textures and host arrays; a copy out of the WASM arena, which
 * is reset per step) and are reference counted: a static input, a carried
 * input, a resident output and a pending readback each hold one reference,
 * and nothing held is ever returned to a backend pool.
 *
 * Sessions prepared with `share` are a family: one ledger of what is held, and
 * a held input is a cell both may point at -- a weight given as the same
 * array, or a carried tensor of the same name and shape. A cell lives as long
 * as any session uses it.
 */
export class Session {
  constructor(runtime,plan,{resident,typedOutputs,family=newFamily()}) {
    this.runtime=runtime;this.impl=runtime.impl;this.plan=plan;this.resident=resident;this.typedOutputs=typedOutputs;
    this.inputs=plan.nodes.filter(n=>n.op==='input');
    this.carries=this.inputs.filter(n=>n.carry!==undefined);
    this.byName=new Map(plan.outputs.map(o=>[o.name,o]));
    // A carried output is a computed node: copying (WebGPU) or swapping two
    // resident inputs into each other in one step has no single order.
    for(const c of this.carries)check(plan.nodes[plan.root[this.byName.get(c.carry).id]].op!=='input','REFERENCE',`carry ${c.carry} must name a computed output`);
    // Nodes whose values are held between steps: carried or resident outputs.
    this.kept=new Set(plan.outputs.filter(o=>resident.has(o.name)||this.carries.some(c=>c.carry===o.name)).map(o=>plan.root[o.id]));
    this.family=family;
    this.retained=family.retained; // persisted handle -> holders, in any session of the family
    this.cells=new Map();      // node id -> the cell {h, users, bad} of a static or carried input
    this.residents=new Map();  // output name -> persisted handle
    this.statics=new Map();    // node id -> persisted handle of a node computed once (fusion.mjs `static`)
    for(const n of this.inputs)if(n.data||n.carry!==undefined){
      // Two inputs of one plan may carry one output, each from its own start: the first is the first's.
      const nth=this.carries.filter(c=>c.id<n.id&&c.carry===n.carry).length,form=`${n.quant?.dtype} ${n.shape}`;
      const [cells,key]=n.carry===undefined?[family.weights,n.data]:[family.carried,`${n.carry} ${nth} ${form}`];
      let cell=cells.get(key);
      if(cell===undefined||cell.form!==form){
        const made=cell={h:undefined,users:0,bad:false,form,forget:()=>{if(cells.get(key)===made)cells.delete(key);}};
        cells.set(key,made);
      }
      cell.users++;this.cells.set(n.id,cell);
    }
    this.stepNumber=1;this.busy=false;this.disposed=false;this.disposeRequested=false;this.runs=0;
    // Adam groups (graph.mjs adamGroups) whose p, m and v outputs are carried
    // straight back into the inputs they read: those may update in place.
    this.inPlace=new Set();
    const carriedInto=id=>{const into=new Set();for(const o of plan.outputs)if(plan.root[o.id]===id)for(const c of this.carries)if(c.carry===o.name)into.add(c.id);return into;};
    for(const [first,g] of plan.adam??[])if(g.inPlace&&[[g.m,g.mIn],[g.v,g.vIn],[g.u,g.p]].every(([out,input])=>{const into=carriedInto(out);return into.size===1&&into.has(input);}))this.inPlace.add(first);
    this.failed=false;
    // What this session keeps on the device, a cell once however many hold it.
    this.tensors=new Map();
    // A quantized input is resident as its blocks, which is the whole reason it
    // is admitted: counting it as values would report seven times what it holds.
    for(const n of this.inputs)if(!n.fed||n.carry!==undefined)this.tensors.set(this.cells.get(n.id),n.quant?n.quant.blocks*n.quant.bytes:n.size*4);
    for(const name of resident)this.tensors.set({name},plan.nodes[this.byName.get(name).id].size*4);
    this.residentBytes=[...this.tensors.values()].reduce((a,b)=>a+b,0);
  }
  /**
   * Set when a run failed after `begin`: carries and residents may hold any step's values
   * while stepNumber did not advance, so nothing but dispose() may touch them again. The
   * same goes for every session that carries one of those tensors.
   */
  get poisoned(){return this.failed||this.carries.some(c=>this.cells.get(c.id)?.bad);}
  set poisoned(on){this.failed=on;for(const c of this.carries)if(this.cells.has(c.id))this.cells.get(c.id).bad=on;}
  get backend(){return this.impl.name;}
  /** What the plan expects and keeps: for a host relaying the session to a guest. */
  describe(){
    return {backend:this.backend,step:this.stepNumber,residentBytes:this.residentBytes,poisoned:this.poisoned,
      inputs:this.inputs.map(n=>({id:n.id,shape:[...n.shape],fed:!!n.fed,...(n.carry!==undefined?{carry:n.carry}:{}),...(n.classes!==undefined?{classes:n.classes}:{}),...(n.indexBound!==undefined?{indexBound:n.indexBound}:{})})),
      outputs:this.plan.outputs.map(o=>({name:o.name,shape:[...this.plan.nodes[o.id].shape],resident:this.resident.has(o.name)}))};
  }
  retain(h){this.retained.set(h,(this.retained.get(h)??0)+1);return h;}
  release(h){const n=this.retained.get(h);if(n===undefined)return;if(n>1)this.retained.set(h,n-1);else{this.retained.delete(h);this.impl.free(h);}}
  persist(h,pin=false){return this.impl.persist?this.impl.persist(h,pin):h;}
  materialize(h){return this.impl.materialize?this.impl.materialize(h):h;}
  /** Uploads the inputs that have data (static and initial carried values) once. */
  async init(){
    let began=false;
    try{
      await this.impl.begin(this.plan);began=true;
      this.impl.warm?.(execution(this.plan,this.impl,{session:true}).items);
      for(const n of this.inputs){
        const cell=this.cells.get(n.id);
        if(n.data&&cell.h===undefined)cell.h=this.retain(this.persist(await this.impl.run(n,[]),true));
      }
    }catch(e){this.free();throw e;}
    finally{if(began)await this.impl.finish();}
  }
  /** Validates one run's step inputs before any device work; returns owned float32 copies by node id. */
  uploads(steps,handedOver=false){
    // `covered`: inputs that have a value when a step starts (held now, or carried by an earlier step).
    const limits=this.plan.limits,nodes=this.plan.nodes,covered=new Set([...this.cells].filter(([,cell])=>cell.h!==undefined).map(([id])=>id));let elements=0;
    return steps.map((step,index)=>{
      check(step!==null&&typeof step==='object'&&!Array.isArray(step),'PROTOCOL',`Step ${index} must be an object`);
      for(const k of Object.keys(step))check(['inputs'].includes(k),'PROTOCOL',`Unknown step field: ${k}`);
      const given=step.inputs??{},fed=new Map();
      check(given!==null&&typeof given==='object'&&!Array.isArray(given),'PROTOCOL','inputs must map node ids to data');
      for(const key of Object.keys(given)){
        const id=Number(key),n=nodes[id];
        check(Number.isSafeInteger(id)&&String(id)===key&&n!==undefined&&n.op==='input','REFERENCE',`Input ${key} is not an input node`);
        // Blocks are bytes, not values: a float feed would be read as block data.
        check(!n.quant,'PROTOCOL',`Input ${key} is a quantized constant and cannot be fed`);
        const data=given[key];
        check((data instanceof Float32Array||Array.isArray(data))&&data.length===n.size,'SHAPE',`Input ${key} length does not match shape`);
        elements+=data.length;check(elements<=limits.maxInputElements,'LIMIT','Total input exceeds limit');
        const owned=handedOver?ownedFloat32(data):float32Data(data);
        if(n.classes!==undefined)checkClassTargets(owned,n.classes);
        if(n.indexBound!==undefined)checkIndices(owned,n.indexBound);
        fed.set(id,owned);
      }
      // Every fed input needs a value until a carry has given it one.
      for(const n of this.inputs)if(n.fed&&!fed.has(n.id)&&!covered.has(n.id))
        throw new ComputeError('REFERENCE',`Input ${n.id} has no value: feed it in step ${index}`);
      for(const c of this.carries)covered.add(c.id);
      return fed;
    });
  }
  /**
   * `steps`: one `{inputs}` or a list of them, submitted back to back.
   * `readback`: output names read for every step (default: every output not
   * resident). `step`: the training-step number of the first step (default:
   * continues from the previous run); an `adam_update` node's bias correction
   * follows it, so one prepared step trains a whole run, and a `uniform`
   * node draws with its recorded step plus this one minus 1, a new draw per step.
   * `meanwhile`: called once, when every step is submitted and the host has
   * nothing to do but wait: the time to put the next run's inputs together.
   */
  async run(steps,options={}){return (await this.start(steps,options,false)).result;}
  /**
   * `run` for a host that keeps the device busy: resolves as soon as the steps
   * are submitted, to `{result}`, a promise of what `run` returns. The next run
   * may be submitted before it settles, of this session or another; it starts
   * from what this one leaves. Results settle in order, and after one fails
   * every later one does. A backend that cannot say when it has submitted runs
   * the steps to their end first.
   */
  async submit(steps,options={}){return this.start(steps,options,true);}
  async start(steps,{readback,step,owned=false,meanwhile}={},overlap=false){
    check(!this.disposed,'DISPOSED','Session has been disposed');
    check(!this.runtime.disposed,'DISPOSED','Runtime has been disposed');
    check(!this.poisoned,'STATE','Session state is undefined after a failed run; dispose it');
    check(!this.busy&&!this.runtime.busy,'BUSY','Runtime supports one graph at a time; await the previous execution');
    check(meanwhile===undefined||typeof meanwhile==='function','PROTOCOL','meanwhile must be a function');
    const list=Array.isArray(steps)?steps:[steps],plan=this.plan,limits=plan.limits,root=plan.root,nodes=plan.nodes;
    check(list.length>=1&&list.length<=limits.maxStepsPerRun,'LIMIT',`A run submits between 1 and ${limits.maxStepsPerRun} steps`);
    const first=step===undefined?this.stepNumber:step;
    check(Number.isSafeInteger(first)&&first>=1&&first+list.length-1<=2**31,'NUMBER','step must be a positive integer');
    const names=readback===undefined?plan.outputs.map(o=>o.name).filter(n=>!this.resident.has(n)):readback;
    check(Array.isArray(names),'PROTOCOL','readback must list output names');
    const wanted=new Set();let readbackElements=0;
    for(const name of names){
      const o=this.byName.get(name);check(o!==undefined,'REFERENCE',`readback names no output: ${String(name)}`);
      if(wanted.has(name))continue;wanted.add(name);readbackElements+=nodes[o.id].size*list.length;
    }
    check(readbackElements<=limits.maxOutputElements,'LIMIT','Requested readback exceeds limit');
    const fed=this.uploads(list,owned);
    let uploadElements=0;for(const m of fed)for(const d of m.values())uploadElements+=d.length;
    this.busy=this.runtime.busy=true;
    const start=clock(),pending=[],result={steps:[]};let began=false,error,finishError,submitted,reading=null;
    const take=values=>pending.forEach((p,i)=>{
      const v=values[i];
      checkFiniteOutput(v);
      result.steps[p.s].outputs[p.name]={shape:[...nodes[p.id].shape],dtype:'float32',data:this.typedOutputs?(v instanceof Float32Array?v:Float32Array.from(v)):Array.from(v)};
    });
    const report=()=>{
      const end=clock();
      return {version:1,backend:this.backend,steps:result.steps,outputs:result.steps[result.steps.length-1].outputs,
        stats:{steps:list.length,nodes:nodes.length,estimatedWork:plan.work*list.length,logicalAllocationBytes:plan.logicalBytes,
          residentBytes:this.residentBytes,uploadElements,readbackElements,submitWallMs:submitted-start,readbackWallMs:end-submitted,
          totalWallMs:end-start,...this.impl.allocationStats?.()}};
    };
    // Step-local handles: freed when their last consumer ran, unless held.
    const handles=new Map(),freeLocal=id=>{const h=handles.get(id);if(h!==undefined){if(!this.retained.has(h))this.impl.free(h);handles.delete(id);}};
    try{
      await this.impl.begin(plan);began=true;
      const exec=execution(plan,this.impl,{session:true});
      for(let s=0;s<list.length;s++){
        if(s>0)this.impl.nextStep?.();
        const stepNo=first+s,uses=[...exec.uses];handles.clear();
        for(const n of this.inputs){
          const data=fed[s].get(n.id);
          const cell=this.cells.get(n.id);
          if(!data){handles.set(n.id,this.materialize(cell.h));continue;}
          const h=await this.impl.run(derived(n,{data}),[]);
          // A carried input fed again lives where it is carried: a group that
          // updates it in place must find it in the held buffer.
          if(n.carry===undefined||!this.impl.carry){handles.set(n.id,h);continue;}
          if(cell.h===undefined)cell.h=this.retain(this.persist(h));
          else{this.impl.carry(h,cell.h);this.impl.free(h);}
          handles.set(n.id,cell.h);
        }
        for(const n of this.inputs)if(uses[n.id]===0)freeLocal(n.id); // nothing reads it
        // Step-dependent nodes follow the session's step: Adam's bias
        // correction, and a `uniform` draw, which is fresh every step.
        const stepped=n=>stepNo===1?n:n.op==='adam_update'?derived(n,adamStep(n.raw,n.step+stepNo-1)):n.op==='uniform'?derived(n,{step:n.step+stepNo-1}):n;
        // An input's values as this step reads them, for a group whose work
        // depends on them (undefined where only the device has them). A native
        // host that replays a step's recorded commands must not replay such a one.
        const known=id=>{const n=nodes[root[id]],d=fed[s].get(n.id);if(d)this.impl.readFed=true;return d??(n.carry===undefined?n.data:undefined);};
        for(const item of exec.items){
          if(item.kind==='node'&&item.node.op==='input')continue; // above
          const hs=item.refs.map(r=>handles.get(root[r]));
          if(item.static&&this.statics.has(item.id))handles.set(item.id,this.materialize(this.statics.get(item.id)));
          else if(item.kind==='node'){
            const h=await this.impl.run(stepped(item.node),hs);handles.set(item.id,h);
            // A static node is computed once and kept for every later step.
            if(item.static)this.statics.set(item.id,this.retain(this.persist(h,true)));
          } else {
            // An Adam group whose outputs are carried straight back into the
            // held buffers it reads updates them in place (each of a pair's);
            // `held` names the caches any other group writes into.
            const held=a=>{const g=a.group;return this.impl.adamInPlace!==false&&this.inPlace.has(a.id)&&
              [g.mIn,g.vIn,g.p].every(id=>this.cells.get(id)?.h!==undefined)?[g.mIn,g.vIn,g.p].map(id=>handles.get(id)):null;};
            const inPlace=item.kind==='adam'?held(item):item.kind==='adam2'?item.parts.map(held):item.held?item.held.map(id=>id===null?null:handles.get(id)):null;
            (await this.impl.runGroup(item,hs,{stepped,inPlace,fed:known})).forEach((h,i)=>handles.set(item.exposed[i],h));
          }
          for(const r of item.refs){uses[root[r]]--;if(uses[root[r]]===0)freeLocal(root[r]);}
          for(const id of item.exposed)if(uses[id]===0)freeLocal(id);
        }
        // Outputs: queued for readback, carried into their inputs, kept resident.
        // The readback comes after every step, and a held buffer is written by
        // each: what lives in one, or is about to, is copied out as it stands.
        for(const o of plan.outputs)if(wanted.has(o.name)){
          const h=handles.get(root[o.id]),held=this.retained.has(h)||(s+1<list.length&&this.kept.has(root[o.id]));
          const own=held&&(s+1<list.length||nodes[root[o.id]].op==='input')&&this.impl.snapshot;
          pending.push({s,name:o.name,id:o.id,h:this.retain(this.persist(own?this.impl.snapshot(h):h))});
        }
        for(const o of plan.outputs){
          const h=handles.get(root[o.id]);let kept=null;
          for(const c of this.carries)if(c.carry===o.name){
            const cell=this.cells.get(c.id),old=cell.h;
            if(old!==undefined&&this.impl.carry){if(old!==h)this.impl.carry(h,old);kept=old;}
            else{const p=this.retain(this.persist(h));cell.h=p;if(old!==undefined)this.release(old);kept=p;}
          }
          if(this.resident.has(o.name)){
            const old=this.residents.get(o.name);
            // With a copy-capable backend the resident buffer stays fixed too.
            if(kept===null&&old!==undefined&&this.impl.carry){if(old!==h)this.impl.carry(h,old);}
            else{const p=kept??this.persist(h);this.retain(p);this.residents.set(o.name,p);if(old!==undefined)this.release(old);}
          }
        }
        for(const o of plan.outputs){const r=root[o.id];uses[r]--;if(uses[r]===0)freeLocal(r);}
        result.steps.push({step:stepNo,outputs:Object.create(null)});
      }
      submitted=clock();
      // One readback for the whole run (one GPU round trip), then release what it held.
      if(overlap&&this.impl.launch){
        ({values:reading}=await this.impl.launch(pending.map(p=>p.h)));
        if(meanwhile)Promise.resolve().then(meanwhile);
      }else{
        const early=pending.length>0&&this.impl.complete;
        if(pending.length===0)await this.impl.flush?.();
        if(meanwhile&&!early)Promise.resolve().then(meanwhile);
        take(pending.length===0?[]:early?await this.impl.complete(pending.map(p=>p.h),meanwhile):
          this.impl.readAll?await this.impl.readAll(pending.map(p=>p.h)):await (async()=>{const all=[];for(const p of pending)all.push(await this.impl.read(p.h));return all;})());
      }
    }catch(e){error=e;}
    finally{
      for(const p of pending){try{this.release(p.h);}catch(e){error??=e;}}
      for(const id of [...handles.keys()]){try{freeLocal(id);}catch(e){error??=e;}}
      if(began)try{await this.impl.finish();}catch(e){finishError=e;}
      // Everything up to `begin` only validated; after it, carries and residents advance step by
      // step, so a failure leaves them at no step in particular and a retry would run the wrong
      // Adam step on them. Validation failures leave the session as it was.
      if(began&&(error||finishError))this.poisoned=true;
      this.busy=this.runtime.busy=false;
      if(this.disposeRequested)this.dispose();
    }
    if(error)throw error;if(finishError)throw finishError;
    this.stepNumber=first+list.length;this.runs++;
    if(!reading)return {result:Promise.resolve(report())};
    // Whatever goes wrong from here on, this run's values and those of any run
    // submitted after it are no step's in particular.
    const gave=reading.then(values=>{
      check(!this.poisoned,'STATE','Session state is undefined after a failed run; dispose it');
      take(values);return report();
    }).catch(e=>{this.poisoned=true;throw e;});
    gave.catch(()=>{}); // told to whoever awaits it
    return {result:gave};
  }
  /** Reads resident outputs (and carried inputs, by node id) on demand: `{name: {shape, dtype, data}}`. */
  async download(names){
    check(!this.disposed,'DISPOSED','Session has been disposed');
    check(!this.poisoned,'STATE','Session state is undefined after a failed run; dispose it');
    check(!this.busy&&!this.runtime.busy,'BUSY','Runtime supports one graph at a time; await the previous execution');
    check(Array.isArray(names)&&names.length>0,'PROTOCOL','download lists resident output names');
    const picks=names.map(name=>{
      // A carried tensor another session shares is wherever the last run of either left it.
      const o=this.byName.get(name),cell=this.carries.filter(c=>c.carry===name).map(c=>this.cells.get(c.id)).find(c=>c.users>1);
      const h=cell?cell.h:this.residents.get(name);
      check(o!==undefined&&this.resident.has(name),'REFERENCE',`${String(name)} is not a resident output`);
      check(h!==undefined,'REFERENCE',`${name} has not been computed yet`);
      return {name,shape:[...this.plan.nodes[o.id].shape],h};
    });
    this.busy=this.runtime.busy=true;
    let began=false,error,values;
    try{
      await this.impl.begin(this.plan);began=true;
      const hs=picks.map(p=>p.h);
      values=this.impl.complete?await this.impl.complete(hs):this.impl.readAll?await this.impl.readAll(hs):await (async()=>{const all=[];for(const h of hs)all.push(await this.impl.read(h));return all;})();
    }catch(e){error=e;}
    finally{if(began)try{await this.impl.finish();}catch(e){error??=e;}this.busy=this.runtime.busy=false;if(this.disposeRequested)this.dispose();}
    if(error)throw error;
    const outputs=Object.create(null);
    picks.forEach((p,i)=>{const v=values[i];outputs[p.name]={shape:p.shape,dtype:'float32',data:this.typedOutputs?(v instanceof Float32Array?v:Float32Array.from(v)):Array.from(v)};});
    return {version:1,backend:this.backend,outputs};
  }
  /** Lets go of everything this session holds; what a session it shares with still uses stays. */
  free(){
    for(const cell of this.cells.values())if(--cell.users===0){cell.forget();if(cell.h!==undefined)this.release(cell.h);}
    for(const h of [...this.residents.values(),...this.statics.values()])this.release(h);
    this.cells.clear();this.residents.clear();this.statics.clear();
  }
  /** Releases every resident tensor; a run in flight finishes first. */
  dispose(){
    if(this.disposed)return;
    if(this.busy){this.disposeRequested=true;return;}
    this.disposed=true;this.free();this.runtime.sessions.delete(this);
    // What sessions pinned is only given back once none is left to hold any of it.
    if(this.runtime.sessions.size===0)this.impl.unpin?.();
  }
}
