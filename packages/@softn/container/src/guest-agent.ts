/**
 * Installed inside the ZIPP app realm only. Callbacks, promises and the
 * declarative view stay there. The worker transfers bounded JSON, never code.
 */
export function guestAgentSource(config: { mode: 'app' | 'headless'; digest: string; seed?: number; run: number }) {
  return `var __softnAgentConfig = ${JSON.stringify(config)};\n` + String.raw`
function __softnContainerAgent(message) {
  globalThis.__softnAgentReceive(JSON.parse(message));
}
(function(g, config) {
  var registration, active, binding, controls = Object.create(null), last;
  var empty = {type:'object', properties:{}, additionalProperties:false};
  var send = function(value) {
    host.callSync('session', 'agent-report', JSON.stringify(value, function(k,v) {
      if (typeof v === 'number' && !Number.isFinite(v)) throw Error('INVALID_INPUT');
      return v;
    }));
  };
  function fail(code, feature) {
    send({error:code, feature:feature});
  }
  function snapshot(result) {
    var r = registration;
    var out = {state:r.observe(),status:(result && result.status) || (r.status ? r.status() : 'ready'),
      actions:Object.keys(r.actions).map(function(id) {
        var a=r.actions[id], enabled=!a.enabled || !!a.enabled();
        var info = {id:id, label:a.label || id, enabled:enabled, effect:a.effect || 'local',
          inputSchema:a.inputSchema || empty};
        if (!enabled) info.disabledReason=a.disabledReason || 'Not available in the current view';
        return info;
      })};
    if (result && typeof result.ticksApplied === 'number') out.ticksApplied=result.ticksApplied;
    return out;
  }
  function publish() {
    if (!registration || active) return;
    try {
      var value=snapshot(), key=JSON.stringify(value);
      if (key!==last) {
        last=key;
        send({snapshot:value, bound:!!binding, simulate:typeof registration.advance==='function',
          reset:typeof registration.reset==='function'});
      }
    } catch (_) { fail('INVALID_INPUT'); }
  }
  function register(r) {
    if (registration || !r || typeof r.observe!=='function') throw Error('Invalid or duplicate registration');
    registration = {actions:Object.create(null),observe:r.observe,status:r.status,canAdvance:r.canAdvance,advance:r.advance,reset:r.reset};
    Object.keys(r.actions || {}).forEach(function(id) {
      var entry=r.actions[id];
      if (typeof entry==='function') entry={run:entry};
      if (!entry || typeof entry.run!=='function') throw Error('Invalid action');
      registration.actions[id]=entry;
    });
    publish();
    return function() { registration=null; fail('REVOKED'); };
  }
  // .ui components call the very same generated handler as their visible
  // button or slider. Conditional rendering removes a binding on that render.
  if (g.__softnUiH) {
    var h=g.__softnUiH, render=g.__softnUiRender;
    g.__softnUiH=function(type,props) {
      if (props && props.agentAction) {
        var id=props.agentAction;
        if (controls[id]) throw Error('Duplicate agentAction');
        props['data-softn-action']=id;
        controls[id]=props;
      }
      return h.apply(this,arguments);
    };
    g.__softnUiRender=function(tree, root) {
      render(tree,root);
      if (binding) {
        var current=controls;
        binding.current=current;
        if (!registration) register(binding);
        else publish();
      }
      controls=Object.create(null);
    };
  }
  // Resolve explicit annotations in the guest on every command. The trusted
  // host independently checks the current patch for visibility and uniqueness.
  function htmlControl(id) {
    var nodes=g.document.querySelectorAll('[data-softn-action]'), el;
    for (var i=0;i<nodes.length;i++) {
      if (nodes[i].getAttribute('data-softn-action')!==id) continue;
      if (el) return;
      el=nodes[i];
    }
    if (!el || el.disabled || el.hidden || el.getAttribute('aria-disabled')==='true') return;
    var tag=el.tagName.toLowerCase(), type=(el.getAttribute('type') || '').toLowerCase();
    if (tag==='button' && type==='button') return {onClick:function(){el.click();}};
    if (tag==='input' && type==='range') return {onChange:function(event){
      el.value=String(event.value);
      el.dispatchEvent(new Event('input',{bubbles:true}));
      el.dispatchEvent(new Event('change',{bubbles:true}));
    }};
  }
  function bind(r) {
    if (binding || registration) throw Error('Invalid agent binding');
    var html=!g.__softnUiRender;
    binding={observe:r.observe, actions:Object.create(null)};
    Object.keys(r.actions).forEach(function(id) {
      var a=r.actions[id];
      var lookup=function(){return html ? htmlControl(id) : binding.current[id];};
      binding.actions[id]={label:a.label, inputSchema:a.inputSchema, disabledReason:a.disabledReason,
        canRun:function(args) {
          var p=lookup();
          return !!p && (!html || !p.onChange || typeof args.value==='number') && (!a.canRun || a.canRun(args));
        },
        enabled:function() {
          var p=lookup();
          return p && !p.disabled && !p.hidden && (!a.enabled || a.enabled()) &&
            (typeof p.onClick==='function' || typeof p.onChange==='function');
        },
        run:function(args) {
          var p=lookup();
          return p.onClick ? p.onClick() : p.onChange({target:{value:args.value},value:args.value});
        }};
    });
    if (html) register(binding);
  }
  g.softn=g.softn || {};
  g.softn.agent=Object.freeze({mode:config.mode,digest:config.digest,seed:config.seed,run:config.run,
    register:register,bind:bind,publish:publish,fail:fail});
  // Some guest realms provide promises but no DOM AbortController.
  function makeController() {
    if (typeof g.AbortController==='function') return new g.AbortController();
    var listeners=new Set();
    var signal={
      aborted:false,reason:undefined,onabort:null,
      throwIfAborted:function(){ if (this.aborted) throw this.reason; },
      addEventListener:function(type,fn){ if(type==='abort' && fn && !this.aborted) listeners.add(fn); },
      removeEventListener:function(type,fn){ if(type==='abort') listeners.delete(fn); }
    };
    return {signal:signal,abort:function() {
      if(signal.aborted) return;
      signal.aborted=true;
      signal.reason=Object.assign(Error('Cancelled'),{name:'AbortError'});
      var event={type:'abort',target:signal,currentTarget:signal};
      if(signal.onabort) listeners.add(signal.onabort);
      listeners.forEach(function(fn) {
        try { if (typeof fn==='function') fn.call(signal,event); else fn.handleEvent(event); } catch(_) {}
      });
      listeners.clear();
    }};
  }
  g.__softnAgentReceive=function(m) {
    if (m.type==='agent-cancel') {
      if (active && active.seq===m.seq) active.controller.abort();
      return;
    }
    var r=registration, c=m.command, a=r && r.actions[c.action];
    if (!r || active ||
        (m.operation==='perform' && (!a || (a.enabled && !a.enabled()) || (a.canRun && !a.canRun(c.args)))) ||
        (m.operation==='advance' && r.canAdvance && !r.canAdvance())) {
      send({seq:m.seq,error:'NOT_AVAILABLE'});
      return;
    }
    var controller=makeController();
    active={seq:m.seq,controller:controller};
    Promise.resolve().then(function() {
      if (m.operation==='perform') return a.run(c.args, controller.signal);
      if (m.operation==='advance') return r.advance(c, controller.signal);
      if (m.operation==='reset') return r.reset(c, controller.signal);
      throw Error('INVALID_INPUT');
    }).then(function(result) {
      var value=snapshot(result);
      last=JSON.stringify(value);
      active=null;
      send({seq:m.seq,snapshot:value});
    }).catch(function() {
      // A thrown handler may have modified the model even if it reports a refusal.
      active=null;
      send({seq:m.seq,error:'OUTCOME_UNKNOWN'});
    });
  };
})(globalThis, __softnAgentConfig);
`;
}
