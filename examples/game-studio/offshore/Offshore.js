var breaks=[{id:"sandbar",par:5,name:"Sandbar",size:"2 m",note:"Soft and slow. Learn your turns.",rivals:[["Ines",4.2,3.6],["Toma",3.4,2.9]],high:2.1,pace:6,run:7.2,chop:.1,pigment:"#0f3442",accent:"#58b0ba",plan:[[0,5.6,-.1],[7,5.9,0],[10,6,.55],[14,6,.6],[17,5.7,0],[24,5.8,.1],[27,6,.7],[31,6,.7],[34,5.8,0],[38,5.9,.4],[42,6,3.4]],ends:38,look:{sun:4.6,fill:.5,sunColor:"#fff3df",background:"#c9d8dc",sunDirection:{elevation:33,azimuth:148},environment:{preset:"sky",intensity:1,rotation:0,background:!0,sky:{style:"clouds",zenith:"#3f7dba",horizon:"#cfe0e6",cover:.24,drift:.4}},fog:{color:"#c8d7da",density:82e-5},lens:{exposure:-.1}}},{id:"ledge",par:11,name:"The Ledge",size:"3 m",note:"Hollow. Two long tubes on a good one.",rivals:[["Ines",6.8,6.1],["Toma",6.2,5.4]],high:3.4,pace:7.5,run:8.6,chop:.16,pigment:"#0a2b3d",accent:"#469fb6",plan:[[0,7,-.15],[6,7.4,0],[8,7.7,.7],[13,7.7,.85],[16,7.2,0],[22,7.3,.1],[24,7.7,.9],[30,7.8,.95],[33,7.3,.1],[38,7.3,.4],[42,7.5,3.6]],ends:38,look:{sun:5,fill:.4,sunColor:"#fff0d8",background:"#c3d3dc",sunDirection:{elevation:24,azimuth:152},environment:{preset:"sky",intensity:.95,rotation:0,background:!0,sky:{style:"clouds",zenith:"#326cae",horizon:"#c6d8e2",cover:.38,drift:.5}},fog:{color:"#bfd0d9",density:72e-5},lens:{exposure:-.1}}},{id:"reef",par:19,name:"Outer Reef",size:"5 m",note:"Heavy water at sundown. No second chances.",rivals:[["Ines",8.1,7.3],["Toma",7.7,6.9]],high:5,pace:9,run:10.4,chop:.24,pigment:"#0b2538",accent:"#7ba3cc",plan:[[0,8.2,-.2],[5,8.8,0],[7,9.2,.75],[13,9.3,.95],[16,8.7,.1],[21,8.8,.2],[23,9.3,.95],[31,9.4,1.05],[34,8.8,.2],[37,8.8,.5],[41,9,3.8]],ends:37,look:{sun:4.4,fill:.42,sunColor:"#ffc081",background:"#e8b98c",sunDirection:{elevation:9,azimuth:158},environment:{preset:"sky",intensity:.9,rotation:0,background:!0,sky:{style:"clouds",zenith:"#3b5580",horizon:"#eec39a",cover:.46,drift:.6}},fog:{color:"#dcb595",density:9e-4},lens:{exposure:.32}}}],wavesInAHeat=3;function planned(place2,t,out2){let{plan}=place2,last=plan.length-1,i=0;for(;i<last-1&&t>plan[i+1][0];)i++;let a=plan[i],b=plan[i+1],k=Math.min(1,Math.max(0,(t-a[0])/(b[0]-a[0]))),e=k*k*(3-2*k);return out2.sweep=a[1]+(b[1]-a[1])*e,out2.steep=a[2]+(b[2]-a[2])*e,out2}import*as THREE from"three";var clamp=(v,a,b)=>Math.min(b,Math.max(a,v)),smooth=(a,b,v)=>{let t=clamp((v-a)/(b-a),0,1);return t*t*(3-2*t)};function makeCamera(game,ride){let{camera}=game,{wave}=ride,eye=new THREE.Vector3,aim=new THREE.Vector3,goal=new THREE.Vector3,look=new THREE.Vector3,p=new THREE.Vector3,q=new THREE.Vector3;camera.far=3400,camera.updateProjectionMatrix();let hollow=!1,fresh=!0,inside=0,fov=50,shake=0,clock=0,cam={view:0,hit(amount){shake=Math.max(shake,amount)},cut(){fresh=!0},inside:()=>inside,draw(dt,extra){clock+=dt;let from=ride.position,tall=ride.tall;hollow=cam.view===0&&!extra&&ride.mode==="ride"&&ride.phase>(hollow?-.12:.16)&&ride.phase<2.6,inside+=((hollow?1:0)-inside)*Math.min(1,dt*(hollow?2.6:2.2));let narrow=camera.aspect<.9,wide=50;if(extra)wide=extra(goal,look,clock);else if(cam.view===1)goal.set(from.x+7.5,Math.max(.7,from.y*.35+.35),from.z+3.6),look.set(from.x-.4,from.y+.75,from.z-.2),wide=38;else if(cam.view===2)goal.set(from.x+8.5,tall*1.25+3.4,from.z+8.5),look.set(from.x-.8,from.y*.7+.5,from.z-.6),wide=46;else{let fast=smooth(7,13,ride.speed);if(goal.set(from.x-4.7-.7*fast,Math.max(1.35,from.y*.62+1.25),from.z+3.7),look.set(from.x+(narrow?.5:2.3),from.y*.86+.75,from.z-(narrow?.2:.75)),inside>.01){let x=Math.max(from.x-3.1,ride.x-(2.15-ride.phase)*wave.u.run.value);wave.point(x,.66,p),wave.tip(x,q),p.lerp(q,.36),p.y=Math.max(p.y+.12,.75),goal.lerp(p,inside),p.set(from.x+(narrow?1.5:5),from.y*.75+.75,from.z+(narrow?.1:.5)),look.lerp(p,inside)}wide=narrow?64+6*fast+6*inside:50+7*fast+16*inside}let{pace}=wave.u;if(fresh)eye.copy(goal),aim.copy(look),fov=wide,fresh=!1;else{let run=cam.carry?cam.carry*dt:0;eye.x+=run,aim.x+=run,eye.z+=pace.value*dt,aim.z+=pace.value*dt,eye.lerp(goal,1-Math.exp(-dt*(cam.view?5:4.2))),aim.lerp(look,1-Math.exp(-dt*7.5)),fov+=(wide-fov)*Math.min(1,dt*3)}shake*=Math.exp(-dt*3.2),inside<.25&&(eye.y=Math.max(eye.y,wave.over(eye.x,eye.z)+.55)),camera.position.copy(eye),shake>.002&&(camera.position.x+=Math.sin(clock*31)*shake*.12,camera.position.y+=Math.sin(clock*37+1)*shake*.14),camera.up.set(0,1,0),camera.lookAt(aim),Math.abs(camera.fov-fov)>.02&&(camera.fov=fov,camera.updateProjectionMatrix())}};return cam}var foam="#f3f6f1",ink="#06222b",coral="#ff7a4a",glass="#a9dccd",face='font-family:"Avenir Next","Segoe UI Variable Display","Segoe UI",system-ui,sans-serif;',soft="text-shadow:0 1px 3px #06222bb0,0 0 18px #06222b80;",digits="font-variant-numeric:tabular-nums;",points=n=>n.toFixed(2);function makeHud(act){for(let id of["score","restart","message"]){let old=document.getElementById(id);old&&(old.style.display="none")}let root=document.createElement("div");root.id="offshore",root.style.cssText=face+"position:absolute;inset:0;overflow:hidden;pointer-events:none;user-select:none;-webkit-user-select:none;z-index:2;color:"+foam+";",document.body.appendChild(root);let kept=new Map,turn=0,scene="";function el(parent,id,css,text,action){let k=kept.get(id);if(!k){let node=document.createElement(action?"button":"div");node.id="os-"+id,k={node,css:"",text:void 0,parent:void 0,shown:!0},kept.set(id,k),action&&(node.type="button",node.addEventListener("click",event=>{event.stopPropagation(),act(k.action)}),action.startsWith("break:")&&node.addEventListener("pointerenter",event=>event.pointerType!=="touch"&&act("look:"+k.action.slice(6))))}return k.action=action,k.turn=turn,k.parent!==parent&&(parent.appendChild(k.node),k.parent=parent),k.css!==css&&(k.node.style.cssText=k.css=css),text!==void 0&&k.text!==text&&(k.node.textContent=k.text=text),k.node}let phone=()=>window.innerWidth<620||window.innerHeight<430,low=()=>window.innerHeight<430,button=(parent,id,text,action,main)=>el(parent,id,"position:static;"+face+"pointer-events:auto;cursor:pointer;border:0;border-radius:999px;min-height:44px;padding:"+(main?"13px 28px":"11px 18px")+";font-size:"+(main?18:15)+"px;font-weight:"+(main?700:600)+";background:"+(main?coral:"#06222b80")+";color:"+(main?ink:foam)+";margin:0 10px 10px 0;",text,action);function tidy(){for(let[id,k]of kept)k.turn!==turn&&(k.node.remove(),kept.delete(id))}let hud={root,title(state){turn++;let small=phone(),flat=low();el(root,"dusk","position:absolute;inset:0;background:linear-gradient(90deg,#06222bb8 0%,#06222b70 34%,#06222b00 66%);");let box=el(root,"title","position:absolute;left:max("+(small?20:64)+"px,env(safe-area-inset-left,0px));bottom:"+(small?18:54)+"px;max-width:"+(small?88:46)+"vw;");el(box,"name",soft+"font-size:"+(flat?44:small?58:"clamp(64px,9vw,136")+(flat||small?"px":"px)")+";font-weight:700;letter-spacing:-.05em;line-height:.88;margin:0 0 "+(small?12:30)+"px -4px;","Offshore"),flat||el(box,"rule",soft+"font-size:"+(small?15:18)+"px;line-height:1.45;color:"+foam+";margin-bottom:"+(small?14:26)+"px;","A heat is three waves. Your best two count.");let list=el(box,"list","display:flex;flex-direction:"+(flat?"row":"column")+";gap:"+(flat?8:2)+"px;margin:0 0 "+(flat?10:22)+"px -14px;");breaks.forEach((b,i)=>{let on=i===state.chosen,best=state.best[b.id],row2=el(list,"break"+i,"position:static;"+face+"pointer-events:auto;cursor:pointer;text-align:left;border:0;border-radius:12px;padding:"+(flat?"8px 14px":"9px 14px")+";min-height:44px;color:"+foam+";background:"+(on?"#f3f6f124":"transparent")+";opacity:"+(on?1:.78)+";",void 0,"break:"+i),top=el(row2,"break"+i+"top","display:flex;gap:12px;align-items:baseline;font-size:"+(flat?16:small?19:23)+"px;font-weight:"+(on?700:600)+";"+soft);el(top,"break"+i+"name","",b.name),el(top,"break"+i+"size","font-size:.72em;font-weight:500;color:"+glass+";",b.size),best&&el(top,"break"+i+"best",digits+"font-size:.72em;font-weight:500;color:"+foam+";margin-left:auto;padding-left:18px;","Best "+points(best)),on&&!flat&&el(row2,"break"+i+"note",soft+"font-size:15px;line-height:1.4;margin-top:2px;",b.note)});let row=el(box,"go","display:flex;flex-wrap:wrap;align-items:center;");button(row,"start","Paddle out","start",!0),button(row,"sound",state.sound?"Sound on":"Sound off","sound"),button(row,"fine",state.fine?"Best picture":"Faster picture","fine"),tidy(),scene="title"},ride(state){turn++;let small=phone(),edge=small?14:30;el(root,"dusk","position:absolute;left:0;right:0;top:0;height:24%;background:linear-gradient(180deg,#06222b73 0%,#06222b00 100%);");let left=el(root,"heat",soft+"position:absolute;top:"+edge+"px;left:max("+edge+"px,env(safe-area-inset-left,0px));font-size:"+(small?14:17)+"px;line-height:1.5;font-weight:600;");el(left,"wave","","Wave "+state.wave+" of "+wavesInAHeat),state.need&&el(left,"need",digits+"font-weight:500;",state.need);let right=el(root,"now",soft+"position:absolute;top:"+(edge-6)+"px;right:max("+edge+"px,env(safe-area-inset-right,0px));text-align:right;");state.riding&&el(right,"points",digits+"font-size:"+(small?40:64)+"px;line-height:1;font-weight:700;letter-spacing:-.04em;",points(state.score));let middle=el(root,"middle",soft+"position:absolute;left:0;right:0;bottom:"+(small?state.touch?150:22:46)+"px;text-align:center;");state.tube>.25&&el(middle,"tube",digits+"font-size:"+(small?44:76)+"px;line-height:1;font-weight:700;letter-spacing:-.04em;margin-bottom:8px;",state.tube.toFixed(1)+" s");for(let c of state.calls)el(middle,"call"+c.id,digits+"font-size:"+(small?20:28)+"px;font-weight:700;line-height:1.35;opacity:"+Math.min(1,c.left*2.5).toFixed(1)+";",c.text);if(state.prompt&&el(middle,"prompt","font-size:"+(small?18:24)+"px;font-weight:600;line-height:1.4;padding:0 20px;",state.prompt),state.meter!==void 0){let bar=el(middle,"meter","position:relative;height:8px;width:min(340px,70vw);margin:14px auto 0;border-radius:4px;background:#06222b88;overflow:hidden;");el(bar,"full","position:absolute;inset:0;transform-origin:left;transform:scaleX("+state.meter.toFixed(2)+");background:"+(state.now?coral:foam)+";")}state.hint&&el(root,"hint",soft+"position:absolute;left:"+edge+"px;bottom:"+edge+"px;font-size:14px;line-height:1.7;font-weight:500;white-space:pre-line;",state.hint),tidy(),scene="ride"},scored(state){turn++;let small=phone();el(root,"dusk","position:absolute;inset:0;background:linear-gradient("+(small?"0deg":"65deg")+",#06222bc4 0%,#06222b8c 32%,#06222b00 64%);");let box=el(root,"scored",soft+"position:absolute;left:max("+(small?20:64)+"px,env(safe-area-inset-left,0px));bottom:"+(small?20:54)+"px;max-width:84vw;");el(box,"why","font-size:"+(small?17:22)+"px;font-weight:600;margin-bottom:6px;",state.why),el(box,"got",digits+"font-size:"+(small?76:"clamp(96px,13vw,170")+(small?"px":"px)")+";font-weight:700;letter-spacing:-.055em;line-height:.9;margin-left:-4px;",points(state.score)),el(box,"moves","font-size:"+(small?15:18)+"px;line-height:1.5;margin-top:14px;max-width:34em;",state.moves),el(box,"judges",digits+"font-size:15px;line-height:1.6;margin:4px 0 18px;",state.judges),button(box,"next",state.next,"next",!0),tidy(),scene="scored"},result(state){turn++;let small=phone();el(root,"dusk","position:absolute;inset:0;background:linear-gradient(90deg,#06222bc4 0%,#06222b80 40%,#06222b10 75%);");let box=el(root,"result",soft+"position:absolute;left:max("+(small?20:64)+"px,env(safe-area-inset-left,0px));bottom:"+(small?18:54)+"px;width:min(480px,88vw);");el(box,"head","font-size:"+(small?36:60)+"px;font-weight:700;letter-spacing:-.04em;line-height:1;margin-bottom:6px;",state.head),el(box,"sub","font-size:"+(small?15:18)+"px;line-height:1.5;margin-bottom:"+(small?12:22)+"px;",state.sub);let table=el(box,"table",digits+"margin-bottom:"+(small?14:26)+"px;");state.table.forEach((r,i)=>{let row2=el(table,"row"+i,"display:grid;grid-template-columns:1.6em 1fr auto auto auto;gap:14px;align-items:baseline;padding:9px 0;font-size:"+(small?16:19)+"px;font-weight:"+(r.you?700:500)+";"+(i?"border-top:1px solid #f3f6f133;":""));el(row2,"row"+i+"p","",String(i+1)),el(row2,"row"+i+"n","",r.name),el(row2,"row"+i+"a","opacity:.8;font-weight:500;",points(r.waves[0]??0)),el(row2,"row"+i+"b","opacity:.8;font-weight:500;",points(r.waves[1]??0)),el(row2,"row"+i+"t","min-width:3.2em;text-align:right;",points(r.total))});let row=el(box,"again","display:flex;flex-wrap:wrap;");button(row,"more","Surf again","start",!0),button(row,"home","Choose a break","home"),tidy(),scene="result"},veil(amount,colour="#eef4f2"){hud.cover||(hud.cover=document.createElement("div"),document.body.appendChild(hud.cover));let css="position:absolute;inset:0;pointer-events:none;z-index:1;background:"+colour+";opacity:"+amount.toFixed(2)+";"+(amount<.01?"display:none;":"");hud.veiled!==css&&(hud.cover.style.cssText=hud.veiled=css)},get scene(){return scene}};return hud}var clamp2=(v,a,b)=>Math.min(b,Math.max(a,v));function makeJudge(ride){let way=0,turned=0,low=0,high=0,speed=0,critical=0,still=0,raw=0,done={},last="",judge={calls:[],moves:[],longest:0,score:0,par:7.6,begin(){way=turned=still=raw=0,done={},last="",judge.calls.length=judge.moves.length=0,judge.longest=judge.score=0},add,step(dt){for(let e of ride.events)if(e.kind==="exit")e.time>.7&&(judge.longest=Math.max(judge.longest,e.time),add(e.time>3.5?"Deep tube":e.time>1.6?"Tube":"Cover-up",1.15*e.time**1.15*(.75+.4*clamp2(e.depth,0,1.6)),e.time.toFixed(1)+" s"));else if(e.kind==="land"){let spin=Math.round(e.spin*57.29578/180)*180,name=e.spin*57.29578>300?"Full rotation":e.spin*57.29578>190?"Air reverse":"Air";e.time>.35&&add(name,(1+e.high*.75+Math.max(0,spin-90)/130)*(e.off>.9?.6:1),e.high.toFixed(1)+" m")}if(ride.mode!=="ride"){way=0;return}if(ride.covered){way=0;return}let now=Math.abs(ride.turning)>.85?Math.sign(ride.turning):0;now&&now===way?(still=0,turned+=Math.abs(ride.turning)*dt,low=Math.min(low,ride.height),high=Math.max(high,ride.height),speed=Math.max(speed,ride.speed),critical=Math.max(critical,Math.exp(-((ride.phase+.15)**2)/1.6))):way&&(now||(still+=dt)>.12)&&(close(),way=0),now&&!way&&(way=now,turned=still=critical=0,low=high=ride.height,speed=ride.speed)}};function close(){let angle=turned*57.29578,q=clamp2((speed/10.5)**1.3,.4,1.4)*(.55+.7*critical);if(way>0){low<.4&&angle>45&&(last==="Cutback"&&angle>95?add("Roundhouse",1*q):raw+=.12*q,last="Bottom turn");return}angle>118?add("Cutback",1.25*q):high>.72&&angle>48?add(high>.93?"Off the lip":"Snap",(high>.93?1.1:.85)*q):high>.5&&angle>45&&add("Top turn",.5*q)}function add(name,points2,more=""){let seen=done[name]??0;done[name]=seen+1,last=name;let worth=points2*.72**seen;if(worth<.05)return;raw+=worth;let before=judge.score;judge.score=Math.min(10,Math.round(1e3*(1-Math.exp(-raw/judge.par)))/100),judge.moves.push(name),judge.calls.push({name,more,points:judge.score-before})}return judge}import*as THREE2 from"three";var clamp3=(v,a,b)=>Math.min(b,Math.max(a,v)),smooth2=(a,b,v)=>{let t=clamp3((v-a)/(b-a),0,1);return t*t*(3-2*t)};function keyed(keys,x){if(x<=keys[0][0])return keys[0][1];let last=keys.length-1;if(x>=keys[last][0])return keys[last][1];let i=0;for(;x>keys[i+1][0];)i++;let slope=k=>(keys[k+1][1]-keys[k][1])/(keys[k+1][0]-keys[k][0]),tangent=k=>{if(k===0||k===last)return 0;let a=slope(k-1),b=slope(k);return a*b<=0?0:2*a*b/(a+b)},h=keys[i+1][0]-keys[i][0],t=(x-keys[i][0])/h,t2=t*t,t3=t2*t;return(2*t3-3*t2+1)*keys[i][1]+(t3-2*t2+t)*h*tangent(i)+(3*t2-2*t3)*keys[i+1][1]+(t3-t2)*h*tangent(i+1)}var shape={root:[[-4,.5],[-2.4,.68],[-1.2,.84],[-.5,.94],[0,.98],[.5,.95],[1.2,.9],[2.2,.82],[3,.7]],face:[[-4,3],[-2.4,2.2],[-1.2,1.45],[-.5,1.02],[0,.82],[.5,.74],[1.5,.72],[2.6,.62]],curl:[[-4,36],[-2.4,46],[-1.2,63],[-.5,82],[0,101],[.4,118],[1,130],[2.4,134]],trough:[[-4,.02],[-2,.05],[-.5,.09],[1,.1],[3,.03]],back:[[-4,2.7],[-2,2.3],[0,1.9],[2,1.8]],crown:[[-4,.05],[-1.2,.05],[-.3,.035],[.3,.05],[1.2,.07]]},throwing=.74,landingTime=2.12;function outline(phase){let at=name=>keyed(shape[name],phase),root=at("root"),face2=at("face"),curl=at("curl")*Math.PI/180,trough=at("trough"),back=at("back"),crown=at("crown"),tall=(root+trough)/(1-Math.cos(curl)),deep=curl<Math.PI/2?face2/Math.sin(curl):face2,faceAt=t=>{let a=curl*t;return[face2-deep*Math.sin(a),-trough+tall*(1-Math.cos(a))]},[rootZ,rootY]=faceAt(1),dz=-deep*Math.cos(curl),dy=tall*Math.sin(curl),length2=Math.hypot(dz,dy);dz/=length2,dy/=length2;let flight=clamp3(phase,0,1)*landingTime,lip=q=>[rootZ+throwing*Math.max(.24,dz)*q*.97,rootY+throwing*dy*q*.55-.5*q*q*.62],thick=t=>(.012+crown*1.5*(1-t)**1.4)*(.35+.65*smooth2(0,.35,phase)),inner=[],outer=[],start2=.06*smooth2(-1.4,0,phase)+.012;for(let t of[.17,.36,.56,.78,1]){let q=Math.max(start2*t*1.6,flight*t),p=lip(q),n=lip(q+.02),l=Math.hypot(n[0]-p[0],n[1]-p[1])||1,side=[-(n[1]-p[1])/l,(n[0]-p[0])/l];inner.push(p),outer.push([p[0]+side[0]*thick(t),p[1]+side[1]*thick(t)])}let tipIn=inner[4],tipOut=outer[4],tip=[(tipIn[0]+tipOut[0])/2+.012,(tipIn[1]+tipOut[1])/2-.012*smooth2(0,.4,phase)],topY=rootY+crown*(.5+.5*smooth2(-1,.4,phase)),topZ=rootZ-crown*.7,behind=d=>[topZ-d*back,topY*Math.exp(-1.15*d**1.55)],points2=[[-11.5,0],[-8,0],behind(2.7),behind(1.9),behind(1.3),behind(.86),behind(.5),behind(.22),[topZ,topY],...outer,tip,...inner.slice(0,5).reverse(),[rootZ,rootY],faceAt(.9),faceAt(.78),faceAt(.65),faceAt(.52),faceAt(.4),faceAt(.29),faceAt(.19),faceAt(.09),[face2,-trough],[face2+.35,-trough*.93],[face2+.85,-trough*.62],[face2+1.6,-trough*.26],[face2+2.9,0],[face2+5.4,0],[11.5,0]],broken=smooth2(2.5,4.3,phase);if(broken>0){let high=keyed([[2.5,.8],[4,.6],[6,.5],[9,.36]],phase),long=keyed([[2.5,1.25],[4,1.75],[9,2.1]],phase),total=points2.length-1;points2.forEach((p,i)=>{let t=i/total,z,y;if(!(i<=1)){if(i<=14){let u=(i-1)/13;z=-8*(1-u)**2.1+.55*u**2*long,y=high*smooth2(.12,.92,u)*(1-.06*smooth2(.9,1,u))}else if(i<=30){let a=(i-14)/16*Math.PI*.5;z=.55*long+long*.62*Math.sin(a)**.92,y=high*.94*Math.cos(a)**.72}else{let u=(i-30)/(total-30);z=long*1.17+(11.5-long*1.17)*u**1.7+1e-4*t,y=0}p[0]+=(z-p[0])*broken,p[1]+=(y-p[1])*broken}})}return points2}function spline(points2,u){let last=points2.length-1,x=clamp3(u,0,1)*last,i=Math.min(last-1,Math.floor(x)),t=x-i,p=k=>points2[clamp3(k,0,last)],[a,b,c,d]=[p(i-1),p(i),p(i+1),p(i+2)],gap=(m,n)=>Math.max(1e-4,Math.sqrt(Math.hypot(m[0]-n[0],m[1]-n[1]))),ab=gap(a,b),bc=gap(b,c),cd=gap(c,d),out2=[0,0];for(let k=0;k<2;k++){let m1=i===0?c[k]-b[k]:bc*((b[k]-a[k])/ab-(c[k]-a[k])/(ab+bc)+(c[k]-b[k])/bc),m2=i===last-1?c[k]-b[k]:bc*((c[k]-b[k])/bc-(d[k]-b[k])/(bc+cd)+(d[k]-c[k])/cd);out2[k]=(2*t**3-3*t*t+1)*b[k]+(t**3-2*t*t+t)*m1+(3*t*t-2*t**3)*c[k]+(t**3-t*t)*m2}return out2}var density=[0,.03,.05,.075,.1,.13,.165,.205,.25],crestColumn=.25,tipColumn=.4,rootColumn=.53,footColumn=.8;function along(s){if(s<=crestColumn){let i=0;for(;i<7&&s>density[i+1];)i++;return(i+(s-density[i])/(density[i+1]-density[i]))/34}return s<=tipColumn?(8+(s-crestColumn)/(tipColumn-crestColumn)*6)/34:s<=rootColumn?(14+(s-tipColumn)/(rootColumn-tipColumn)*6)/34:s<=footColumn?(20+(s-rootColumn)/(footColumn-rootColumn)*9)/34:(29+(s-footColumn)/(1-footColumn)*5)/34}function soften(table,row,radius){let place2=new Float32Array(176);for(let c=1;c<176;c++){let i=row+c*3;place2[c]=place2[c-1]+Math.hypot(table[i]-table[i-3],table[i+1]-table[i-2])}let sum=new Float32Array(352);for(let c=0;c<176;c++){let reach=Math.min(radius,place2[c]/3,(place2[175]-place2[c])/3)+1e-4,z=0,y=0,total=0,add=k=>{let d=(place2[k]-place2[c])/reach;if(d*d>6)return!1;let share=Math.exp(-d*d)*(place2[Math.min(175,k+1)]-place2[Math.max(0,k-1)]+1e-5);return z+=share*table[row+k*3],y+=share*table[row+k*3+1],total+=share,!0};for(let k=c;k<176&&add(k);k++);for(let k=c-1;k>=0&&add(k);k--);sum[c*2]=z/total,sum[c*2+1]=y/total}for(let c=0;c<176;c++)table[row+c*3]=sum[c*2],table[row+c*3+1]=sum[c*2+1]}function waveTable(){let table=new Float32Array(54912);for(let r=0;r<104;r++){let points2=outline(-4+13*r/103),row=r*176*3;for(let c=0;c<176;c++){let p=spline(points2,along(c/175));table[row+c*3]=p[0],table[row+c*3+1]=p[1]}let phase=-4+13*r/103,round=Math.max(.5*smooth2(-.1,-2.6,phase)+.05*smooth2(.1,-.5,phase),.3*smooth2(3,4.4,phase));round>.01&&soften(table,row,round);let foot=Math.round(footColumn*175),sum=table[row+foot*3];table[row+foot*3+2]=sum;for(let c=foot+1;c<176;c++){let i=row+c*3;sum+=Math.hypot(table[i]-table[i-3],table[i+1]-table[i-2]),table[i+2]=sum}sum=table[row+foot*3];for(let c=foot-1;c>=0;c--){let i=row+c*3;sum-=Math.hypot(table[i]-table[i+3],table[i+1]-table[i+4]),table[i+2]=sum}}return table}var clamp4=(v,a,b)=>Math.min(b,Math.max(a,v)),smooth3=(a,b,v)=>{let t=clamp4((v-a)/(b-a),0,1);return t*t*(3-2*t)},lipTop=.548,flatEnd=.93;function makeWave(u){let table=waveTable(),perPhase=103/13,wave={u,tall(x){let ahead=Math.max(0,x-u.peel.value),behind=Math.max(0,u.peel.value-x);return u.high.value*(1-.5*smooth3(8,150,ahead))*(1-.8*smooth3(70,260,behind))*(1+.055*Math.sin(x*.052)+.035*Math.sin(x*.131+1.7))},phase(x){let d=(u.peel.value-x)/u.run.value;return clamp4(d+.13*Math.sin(x*.31)+.05*Math.sin(x*.83+2)+.022*Math.sin(x*2.3+1)+.012*Math.sin(x*5.1)+u.steep.value,-4,9)},bend(x){let d=Math.max(0,x-u.peel.value-6)/70;return-20*(1-Math.exp(-d*d))},slice(s,phase,out2){let c=clamp4(s,0,1)*175,r=(clamp4(phase,-4,9)- -4)*perPhase,c0=Math.min(174,Math.floor(c)),r0=Math.min(102,Math.floor(r)),tc=c-c0,tr=r-r0,a=(r0*176+c0)*3,b=a+528,wa=(1-tc)*(1-tr),wb=tc*(1-tr),wc=(1-tc)*tr,wd=tc*tr;return out2[0]=table[a]*wa+table[a+3]*wb+table[b]*wc+table[b+3]*wd,out2[1]=table[a+1]*wa+table[a+4]*wb+table[b+1]*wc+table[b+4]*wd,out2[2]=table[a+2]*wa+table[a+5]*wb+table[b+2]*wc+table[b+5]*wd,out2},point(x,s,out2){let tall=wave.tall(x);return wave.slice(s,wave.phase(x),held),out2.set(x,held[1]*tall,u.front.value+held[0]*tall+wave.bend(x))},reach(s,x){return wave.slice(s,wave.phase(x),held),held[0]*wave.tall(x)},columnAt(x,z){let phase=wave.phase(x),at=z/wave.tall(x),lo=.548,hi=.99;for(let i=0;i<12;i++){let mid=(lo+hi)/2;wave.slice(mid,phase,held),held[0]<at?lo=mid:hi=mid}return(lo+hi)/2},over(x,z){let rel=z-u.front.value-wave.bend(x),tall=wave.tall(x);if(rel>wave.reach(.93,x))return wave.sea(x,z);wave.slice(.27,wave.phase(x),held);let crest=held[0]*tall;if(rel<crest){let low=0,high=.27;for(let i=0;i<9;i++){let s=(low+high)/2;wave.slice(s,wave.phase(x),held),held[0]*tall<rel?low=s:high=s}return held[1]*tall+wave.sea(x,z)}return wave.slice(wave.columnAt(x,rel),wave.phase(x),held),held[1]*tall},sea(x,z){let t=u.time.value;return smooth3(1.5*u.high.value,6*u.high.value,Math.abs(z-u.front.value))*u.high.value*.28*(.3*Math.sin((z-9*t)*.066+x*.004)+.17*Math.sin(z*.041+x*.021-t*.62)+.12*Math.sin(z*.093-x*.034-t*.9))},stretch(x,s){let phase=wave.phase(x);wave.slice(s+.006,phase,held);let far=held[2];return wave.slice(s-.006,phase,held),Math.max(.6,(far-held[2])*wave.tall(x)/.012)},tip(x,out2){return wave.point(x,tipColumn,out2)},crest(x,out2){return wave.point(x,crestColumn,out2)}},held=[0,0,0];return wave}var gravity=9.81,clamp5=(v,a,b)=>Math.min(b,Math.max(a,v)),smooth4=(a,b,v)=>{let t=clamp5((v-a)/(b-a),0,1);return t*t*(3-2*t)},wrap=a=>a-Math.PI*2*Math.round(a/(Math.PI*2));function makeRide(u){let wave=makeWave(u),ride={wave,mode:"idle",x:0,s:.7,vx:0,va:0,turn:0,turning:0,bank:0,speed:0,phase:-1,tall:3,height:.5,steepness:0,lift:0,tube:0,depth:0,covered:!1,tail:[0,.6],balance:1,time:0,side:0,flow:0,stall:0,pump:0,position:new THREE2.Vector3,ahead:new THREE2.Vector3(1,0,0),up:new THREE2.Vector3(0,1,0),left:new THREE2.Vector3(0,0,-1),along:new THREE2.Vector3(1,0,0),climb:new THREE2.Vector3(0,1,0),normal:new THREE2.Vector3(0,0,1),velocity:new THREE2.Vector3,weight:new THREE2.Vector3(0,1,0),lean:new THREE2.Quaternion,spin:0,air:null,fall:"",events:[]},a=new THREE2.Vector3,b=new THREE2.Vector3,tip=new THREE2.Vector3,side0=new THREE2.Vector3,up0=new THREE2.Vector3,s0=new THREE2.Vector3,local=new THREE2.Vector3,before=new THREE2.Vector3,upright=new THREE2.Vector3(0,1,0),none=new THREE2.Quaternion,flat=new THREE2.Vector3(0,.1,-1).normalize(),say=(kind,more)=>ride.events.push({kind,...more});function feel(){let{x,s}=ride,d=.012;wave.point(x+.3,s,a),wave.point(x-.3,s,b),ride.along.subVectors(a,b).normalize(),wave.point(x,s-d,a),wave.point(x,s+d,b),ride.climb.subVectors(a,b).normalize(),ride.normal.crossVectors(ride.along,ride.climb).normalize(),ride.phase=wave.phase(x),ride.tall=wave.tall(x),wave.point(x,s,a),ride.height=a.y/ride.tall,ride.steepness=ride.climb.y}function settle(){let c=Math.cos(ride.turn),n=Math.sin(ride.turn),long=.62,per=wave.stretch(ride.x,ride.s);wave.point(ride.x+c*long,clamp5(ride.s-n*long/per,.5,.99),a),wave.point(ride.x-c*long,clamp5(ride.s+n*long/per,.5,.99),b),ride.tail[0]=ride.x-c*.7,ride.tail[1]=clamp5(ride.s+n*.7/per,.5,.99),b.addScaledVector(ride.normal,-.1),ride.ahead.subVectors(a,b).normalize(),wave.point(ride.x,ride.s,ride.position),ride.position.lerp(a.add(b).multiplyScalar(.5),.35),side0.crossVectors(ride.normal,ride.ahead).normalize(),up0.crossVectors(ride.ahead,side0).normalize();let over=Math.atan2(ride.weight.dot(side0),Math.max(.05,ride.weight.dot(up0)));ride.bank=clamp5(over*.55,-.62,.62),ride.up.copy(up0).multiplyScalar(Math.cos(ride.bank)).addScaledVector(side0,Math.sin(ride.bank)).normalize(),ride.left.crossVectors(ride.up,ride.ahead).normalize(),ride.position.addScaledVector(up0,.01-.05*Math.abs(Math.sin(ride.bank))),stand(ride.normal,.86)}function stand(normal,most){local.copy(ride.weight).normalize();let upward=local.dot(normal),least=Math.cos(most);if(upward<least){local.addScaledVector(normal,-upward);let across=local.length();across>1e-4&&local.multiplyScalar(Math.sin(most)/across),local.addScaledVector(normal,least)}local.set(local.dot(ride.left),local.dot(ride.up),local.dot(ride.ahead)),local.y=Math.max(local.y,.35*Math.hypot(local.x,local.z),.01),ride.lean.setFromUnitVectors(upright,local.normalize())}function weigh(dt){b.copy(ride.velocity).sub(before).divideScalar(Math.max(dt,.001)),before.copy(ride.velocity),b.clampLength(0,26),b.y+=gravity,ride.weight.lerp(b,Math.min(1,dt*6))}ride.rest=()=>{feel(),settle()},ride.begin=(x,s,speed)=>{Object.assign(ride,{mode:"ride",x,s,vx:speed,va:-1.5,turn:-.9,turning:0,bank:0,tube:0,depth:0,covered:!1,balance:1,time:0,air:null,fall:"",spin:0,stall:0,pump:0}),ride.events.length=0,ride.weight.set(0,gravity,0),feel(),ride.velocity.copy(ride.along).multiplyScalar(speed).addScaledVector(ride.climb,ride.va),ride.velocity.z+=u.pace.value,before.copy(ride.velocity),settle()},ride.step=(dt,steer,lean,jump=!1)=>{if(ride.mode==="air")return fly(dt,steer);if(ride.mode!=="ride")return;ride.time+=dt,feel();let{tall,height}=ride,flow=Math.sqrt(Math.max(5,u.pace.value**2-1.55*gravity*Math.max(0,height*tall)))*(.82+.18*smooth4(.8,.95,ride.s));ride.flow=flow;let c=Math.cos(ride.turn),n=Math.sin(ride.turn),rx=ride.vx,ra=ride.va-flow,ahead=rx*c+ra*n,side=-rx*n+ra*c;ride.speed=Math.hypot(rx,ra),ride.side=side,ride.stall+=(clamp5(-lean,0,1)-ride.stall)*Math.min(1,dt*7),ride.pump+=(clamp5(lean,0,1)-ride.pump)*Math.min(1,dt*5);let wet=smooth4(.4,1,ride.steepness),push=-(.0135+Math.abs(ride.turning)*.0022+.04*ride.stall)*ahead*Math.abs(ahead)-.09*ahead;ahead<0&&(push-=2.4*ahead),push+=ride.pump*(.9+2.3*wet)*smooth4(14,9,ahead);let grip=clamp5(-side*9,-34,34),ax=push*c-grip*n,aa=push*n+grip*c;ax-=gravity*ride.along.y,aa-=gravity*ride.climb.y,ride.vx+=ax*dt,ride.va+=aa*dt,ride.lift=grip;let drop=height>.8?-2.6*(height-.8)*8:height<.34?2.2*(.34-height)+.25:0,want=clamp5((drop-.4*ride.va-flow)/Math.max(4,ride.speed),-.96,.6),trim=Math.asin(want),hold=1-Math.min(1,Math.abs(steer)*1.6),quick=(2.35+.75*smooth4(5,11,ride.speed))*(steer<0&&height>.55?1.25:1),rate=steer*quick+hold*clamp5(wrap(trim-ride.turn)*3.4,-2.6,2.6);ride.turning+=(rate-ride.turning)*Math.min(1,dt*9),ride.turn=wrap(ride.turn+ride.turning*dt),ride.x+=ride.vx*ride.along.x*dt;let per=wave.stretch(ride.x,ride.s);ride.s+=-ride.va*dt/per,ride.s>flatEnd&&(ride.s=flatEnd,ride.va=Math.max(ride.va,0)),ride.s<lipTop&&atTheTop(steer,jump),ride.mode==="ride"&&(hazards(dt),ride.velocity.copy(ride.along).multiplyScalar(ride.vx).addScaledVector(ride.climb,ride.va),ride.velocity.z+=u.pace.value,weigh(dt),settle())};function atTheTop(steer,jump){let up=ride.va;if(!ride.ending&&up>2.6&&(jump||up>5.2&&steer>.55)&&ride.phase>-2.6&&ride.phase<.95){ride.s=lipTop,settle(),ride.mode="air",ride.velocity.copy(ride.along).multiplyScalar(ride.vx).addScaledVector(ride.climb,up),ride.air={up:Math.max(3,ride.velocity.y*.82+1),time:0,spin:0,from:ride.position.y,high:0,turn:ride.turn,yaw:0},ride.spin=0,say("launch",{speed:up});return}if(ride.phase<-1.9&&steer>.3||ride.ending&&steer>.2&&ride.phase<.7){ride.mode="out",ride.velocity.copy(ride.along).multiplyScalar(ride.vx).addScaledVector(ride.climb,up),say("kickout");return}ride.s=lipTop,up>2&&say("lip",{speed:up}),ride.va=-Math.max(.6,up*.3),ride.turn>-.7&&ride.turn<2.4&&(ride.turning=Math.min(ride.turning,-Math.min(5.5,1.4+up*.75)))}function fly(dt,steer){let air=ride.air;air.time+=dt,ride.time+=dt,ride.vx*=1-.05*dt,air.up-=gravity*dt,ride.x+=ride.vx*dt,ride.position.x=ride.x,ride.position.y+=air.up*dt,ride.phase=wave.phase(ride.x),ride.tall=wave.tall(ride.x);let landing=.625;wave.point(ride.x,landing,a);let left=Math.max(.04,(air.up+Math.sqrt(Math.max(0,air.up**2+2*gravity*(ride.position.y-a.y))))/gravity);ride.position.z+=u.pace.value*dt*0,ride.position.z+=(a.z-ride.position.z)*Math.min(1,dt/left),air.high=Math.max(air.high,ride.position.y-Math.max(0,air.from));let goal=-.75,rate=Math.abs(steer)>.15?steer*6.6:clamp5(wrap(goal-ride.turn)/Math.max(.25,left),-5,5);ride.turning+=(rate-ride.turning)*Math.min(1,dt*10),ride.turn+=ride.turning*dt,air.spin+=ride.turning*dt,ride.lean.slerp(none,Math.min(1,dt*5));let level=smooth4(0,.25,air.time)*smooth4(0,.22,left);if(s0.copy(ride.climb).lerp(flat,level*.75).normalize(),ride.ahead.copy(ride.along).multiplyScalar(Math.cos(ride.turn)).addScaledVector(s0,Math.sin(ride.turn)).normalize(),up0.crossVectors(ride.along,s0).normalize(),ride.left.crossVectors(up0,ride.ahead).normalize(),ride.up.crossVectors(ride.ahead,ride.left).normalize(),ride.height=ride.position.y/ride.tall,ride.speed=Math.hypot(ride.vx,air.up),ride.covered=!1,left>.05||air.time<.15)return;let off=Math.abs(wrap(ride.turn+.75));ride.turn=wrap(ride.turn),ride.s=landing,ride.va=clamp5(air.up*.55,-6,0),ride.mode="ride";let spin=Math.abs(air.spin);if(ride.air=null,off>1.75||ride.phase>2)return wipe("landing");ride.balance-=Math.max(0,off-.6)*.5,ride.vx*=1-.12*off,say("land",{spin,high:air.high,off,time:air.time}),feel(),ride.velocity.copy(ride.along).multiplyScalar(ride.vx).addScaledVector(ride.climb,ride.va),ride.velocity.z+=u.pace.value,before.copy(ride.velocity),settle()}function wipe(reason){ride.mode!=="down"&&(ride.mode="down",ride.fall=reason,say("wipeout",{reason,tube:ride.tube}))}ride.wipe=wipe;function hazards(dt){let{phase,tall}=ride;wave.tip(ride.x,tip),wave.point(ride.x,ride.s,a);let head=a.y+1.15,inside=tip.z-a.z,was=ride.covered;if(ride.covered=phase>.35&&phase<2.7&&inside>.35&&tip.y<a.y+.62*tall&&ride.s<.86,ride.covered?(was||say("tube"),ride.tube+=dt,ride.depth=phase):was&&(say("exit",{time:ride.tube,depth:ride.depth}),ride.tube=0),phase>.3&&phase<1.5&&Math.abs(inside)<.42&&tip.y<head&&tip.y>a.y-.3&&(ride.balance-=dt*(phase>.8?4.5:1.6)),phase>1.75?ride.balance-=dt*smooth4(1.75,2.7,phase)*2.6:inside<-.4&&phase>1?ride.balance-=dt*1.4:ride.balance=Math.min(1,ride.balance+dt*.35),ride.balance<=0)return wipe(ride.covered?"foamball":phase>1.2?"whitewater":"lip");phase<-3.2&&ride.height<.35||ride.speed<3?ride.lost=(ride.lost??0)+dt:ride.lost=0,ride.late=ride.ending?(ride.late??0)+dt:0,(ride.lost>1.6||ride.late>7)&&(ride.mode="out",say("faded"))}return ride}function autopilot(ride){let climbing=!1,patience=0;return(dt,style="carve")=>{let{height,phase,turn}=ride;if(patience-=dt,ride.mode==="air")return[0,0];if(style==="tube"){let lean=clamp5((phase-1.05)*2.2,-1,1);return[clamp5((.27-height)*3-ride.va*.35,-1,1)*.5,lean]}climbing&&(height>.72||patience<-1.6)?(climbing=!1,patience=.5):!climbing&&height<.3&&patience<0&&(climbing=!0,patience=.4);let goal=climbing?.7:phase<-1.5?-2:-1.05;return[clamp5(wrap(goal-turn)*1.7,-1,1),phase>.2?1:phase<-1.4?-.4:.35]}}var clamp6=(v,a,b)=>Math.min(b,Math.max(a,v));function makeLineup(ride){let{wave}=ride,{u}=wave,line={z:0,swim:0,arms:0,time:0,s:1,state:"wait",tired:0,wait:0,begin(x,seconds){Object.assign(line,{z:0,swim:0,arms:0,time:0,s:1,state:"wait",wait:seconds}),ride.mode="lineup",ride.x=x,ride.turn=-Math.PI/2,ride.turning=ride.bank=ride.vx=ride.va=ride.tube=ride.stall=ride.pump=0,ride.balance=1,ride.covered=!1,ride.speed=0,ride.weight.set(0,gravity,0),ride.lean.identity(),ride.events.length=0,ride.s=.95,u.front.value=-seconds*u.pace.value-4},step(dt,paddle){line.time+=dt,line.arms+=(paddle-line.arms)*Math.min(1,dt*5);let{x}=ride,tall=wave.tall(x),rel=line.z-u.front.value-wave.bend(x),flat=wave.reach(.93,x);if(line.wait=Math.max(0,(rel-flat*.7)/u.pace.value),line.swim+=(paddle*2.5-line.swim)*dt*(line.swim>2.6?.12:1.3),rel>flat)ride.position.set(x,wave.sea(x,line.z)+.03,line.z),ride.ahead.set(0,0,1),ride.up.set(0,1,0),ride.left.set(1,0,0),ride.velocity.set(0,0,line.swim),ride.tall=tall,ride.height=0,ride.phase=wave.phase(x);else{let front=wave.columnAt(x,rel);if(front>.555){line.s=ride.s=front,ride.rest();let steep=clamp6(ride.steepness,0,.95);line.swim+=gravity*steep*Math.sqrt(1-steep*steep)*1.15*dt,line.swim>u.pace.value-2.3&&(line.state="caught"),line.state==="caught"?(line.swim=Math.min(line.swim,u.pace.value+.9),line.tired+=dt):line.state="lift",ride.velocity.set(0,0,line.swim)}else line.state=ride.phase>-.85&&line.state==="caught"?"pitched":"missed",ride.position.y=Math.max(ride.position.y-2*dt,wave.over(x,line.z)+.03),ride.position.z=line.z,ride.ahead.lerp(level,Math.min(1,dt*3)).normalize(),ride.left.set(1,0,0),ride.up.crossVectors(ride.ahead,ride.left).normalize()}return line.z+=line.swim*dt,line.state},moment(){if(line.state!=="caught")return 0;let h=ride.height;return clamp6(1.12-Math.abs(h-.32)/.3,.05,1)},stand(){let quality=line.moment();return ride.begin(ride.x,Math.max(.585,ride.s),3.4+2.6*quality+u.pace.value*.12),quality}},level=ride.ahead.clone().set(0,0,1);return line}import*as THREE4 from"three";import*as THREE3 from"three";var out=Math.cos(.6),down=-Math.sin(.6),arm=(length2,side)=>[side*out*length2,down*length2,0],bones=[{name:"hips",parent:-1,offset:[0,.965,0]},{name:"spine",parent:0,offset:[0,.105,0]},{name:"chest",parent:1,offset:[0,.165,0]},{name:"neck",parent:2,offset:[0,.245,-.012]},{name:"head",parent:3,offset:[0,.095,.014]},{name:"collarL",parent:2,offset:[.035,.185,0]},{name:"armL",parent:5,offset:[.145,0,-.005]},{name:"elbowL",parent:6,offset:arm(.285,1)},{name:"handL",parent:7,offset:arm(.262,1)},{name:"collarR",parent:2,offset:[-.035,.185,0]},{name:"armR",parent:9,offset:[-.145,0,-.005]},{name:"elbowR",parent:10,offset:arm(.285,-1)},{name:"handR",parent:11,offset:arm(.262,-1)},{name:"legL",parent:0,offset:[.092,-.035,0]},{name:"kneeL",parent:13,offset:[.004,-.435,.006]},{name:"footL",parent:14,offset:[.002,-.415,-.014]},{name:"legR",parent:0,offset:[-.092,-.035,0]},{name:"kneeR",parent:16,offset:[-.004,-.435,.006]},{name:"footR",parent:17,offset:[-.002,-.415,-.014]}],bone=Object.fromEntries(bones.map((b,i)=>[b.name,i])),armDrop=.6;var V=(x,y,z)=>new THREE3.Vector3(x,y,z),clamp7=(v,a,b)=>Math.min(b,Math.max(a,v)),length=name=>Math.hypot(...bones[bone[name]].offset),thigh=length("kneeL"),shin=length("footL"),upper=length("elbowL"),fore=length("handL"),sole=.09,pose=p=>({hips:[0,.6,-.12],sit:[0,0,0],back:[.3,0,0],head:[0,.9,0],footL:[-.02,0,-.62],toeL:80,footR:[-.02,0,.18],toeR:58,handL:[.36,.95,-.72],handR:[.42,.9,.52],kneeL:[.6,0,.5],kneeR:[.75,0,-.1],...p}),parts=["hips","sit","back","head","footL","footR","handL","handR","kneeL","kneeR"];function makeFigure(poses2,lying2=Object.values(poses2)[0]){let first=Object.values(poses2)[0],keys=bones.map((_,i)=>({bone:i,time:0,rotation:[0,0,0],...i?{}:{translation:[0,0,0]}})),now={},fast={};for(let k of parts)now[k]=[...first[k]],fast[k]=[0,0,0];now.toeL=first.toeL,now.toeR=first.toeR,now.flat=0;let goal={};for(let k of parts)goal[k]=[0,0,0];let world=bones.map(()=>new THREE3.Quaternion),place2=bones.map(()=>V(0,0,0)),binds=[];bones.forEach(({parent,offset},i)=>{binds[i]=V(...offset),parent>=0&&binds[i].add(binds[parent])});let m=new THREE3.Matrix4,q=new THREE3.Quaternion,euler=new THREE3.Euler,x=V(0,0,0),y=V(0,0,0),z=V(0,0,0),t=V(0,0,0),pole=V(0,0,0),mid=V(0,0,0),across=new THREE3.Quaternion().setFromAxisAngle(V(0,1,0),Math.PI/2),prone=new THREE3.Quaternion().setFromAxisAngle(V(1,0,0),Math.PI/2),chain=name=>{let i=bone[name],{parent,offset}=bones[i];return place2[i].set(...offset).applyQuaternion(world[parent]).add(place2[parent]),i},frame=(dir,joint,out2)=>(y.copy(dir).normalize(),x.crossVectors(y,joint).normalize(),z.crossVectors(x,y),out2.setFromRotationMatrix(m.makeBasis(x,y,z))),restLeg=frame(V(0,-1,0),V(0,0,1),new THREE3.Quaternion).invert(),restArm={1:frame(V(Math.cos(armDrop),-Math.sin(armDrop),0),V(0,0,-1),new THREE3.Quaternion).invert(),[-1]:frame(V(-Math.cos(armDrop),-Math.sin(armDrop),0),V(0,0,-1),new THREE3.Quaternion).invert()};function limb(a,b,end,target2,toward2,la,lb,rest){let from=place2[a];t.subVectors(target2,from);let far=clamp7(t.length(),.12,(la+lb)*.999);t.normalize(),pole.copy(toward2).addScaledVector(t,-toward2.dot(t)),pole.lengthSq()<1e-5&&pole.set(0,0,1).addScaledVector(t,-t.z),pole.normalize();let c=clamp7((la*la+far*far-lb*lb)/(2*la*far),-1,1),s=Math.sqrt(1-c*c);mid.copy(t).multiplyScalar(c*la).addScaledVector(pole,s*la);let px=pole.x,py=pole.y,pz=pole.z;frame(mid,pole,world[a]).multiply(rest),place2[b].copy(from).add(mid),t.multiplyScalar(far).add(from),place2[end].copy(t),t.sub(place2[b]),pole.set(px,py,pz),frame(t,pole,world[b]).multiply(rest)}let turned=(parent,child,bend,share)=>{q.setFromEuler(euler.set(bend[0]*share,bend[1]*share,bend[2]*share,"YXZ")),world[child].copy(world[parent]).multiply(q)},target=V(0,0,0),toward=V(0,0,0),wild=V(0,0,0),body={keys,now,hold(dt,shares,quick=9,lie=0,add){let total=0;for(let k of parts)goal[k][0]=goal[k][1]=goal[k][2]=0;let toeL=0,toeR=0;for(let name in shares){let w=shares[name],p=poses2[name];if(w>.001){total+=w;for(let k of parts)for(let i=0;i<3;i++)goal[k][i]+=p[k][i]*w;toeL+=p.toeL*w,toeR+=p.toeR*w}}total||(total=1),toeL=toeL/total*(1-lie),toeR=toeR/total*(1-lie);for(let k of parts)for(let i=0;i<3;i++)goal[k][i]=goal[k][i]/total*(1-lie)+lying2[k][i]*lie;add?.(goal);let long=Math.min(dt,1/30),steps=Math.max(1,Math.ceil(long*quick*1.6)),step=long/steps;for(let k of parts){let loose=k==="handL"||k==="handR"?.62:1,w=quick*loose;for(let n=0;n<steps;n++)for(let i=0;i<3;i++)fast[k][i]+=((goal[k][i]-now[k][i])*w*w-fast[k][i]*1.75*w)*step,now[k][i]+=fast[k][i]*step}let ease=Math.min(1,dt*quick);now.toeL+=(toeL-now.toeL)*ease,now.toeR+=(toeR-now.toeR)*ease,now.flat+=(lie-now.flat)*ease},snap(){for(let k of parts){for(let i=0;i<3;i++)now[k][i]=goal[k][i];fast[k].fill(0)}},solve(lean,flail=0,time=0){let p=now,flat=clamp7(p.flat,0,1);world[0].copy(across),flat>.001&&world[0].slerp(prone,flat),q.setFromEuler(euler.set(p.sit[0],p.sit[1],p.sit[2],"YXZ")),world[0].multiply(q),place2[0].set(...p.hips),lean&&(place2[0].applyQuaternion(lean),world[0].premultiply(lean)),chain("spine"),turned(0,bone.spine,p.back,.4),chain("chest"),turned(bone.spine,bone.chest,p.back,.6),chain("neck"),turned(bone.chest,bone.neck,p.head,.4),chain("head"),turned(bone.neck,bone.head,p.head,.6);for(let[s,side,hand,foot,knee,toe]of limbs){let collar=chain("collar"+s);world[collar].copy(world[bone.chest]);let arm2=chain("arm"+s),elbow=bone["elbow"+s],wrist=bone["hand"+s];target.set(...p[hand]),lean&&target.applyQuaternion(lean),flail&&target.add(wild.set(Math.sin(time*9+side)*.4,Math.cos(time*7.3+side*2)*.5,Math.sin(time*8.1-side)*.4).multiplyScalar(flail)),toward.set(0,-.85,-.55).applyQuaternion(world[bone.chest]),toward.y-=.35*(1-flat),limb(arm2,elbow,wrist,target,toward,upper,fore,restArm[side]),world[wrist].copy(world[elbow]);let leg=chain("leg"+s),shinBone=bone["knee"+s],end=bone["foot"+s];target.set(p[foot][0],p[foot][1]+sole*(1-flat),p[foot][2]),flail&&target.add(wild.set(Math.cos(time*6+side*2)*.35,.25+Math.sin(time*8+side)*.3,Math.cos(time*7-side)*.35).multiplyScalar(flail)),toward.set(...p[knee]),limb(leg,shinBone,end,target,toward,thigh,shin,restLeg),q.setFromEuler(euler.set(0,p[toe]*Math.PI/180,0,"YXZ")),world[end].copy(q),flat>.001&&world[end].slerp(q.copy(world[shinBone]).multiply(point),flat),flail&&world[end].slerp(world[shinBone],Math.min(1,flail))}for(let i=0;i<bones.length;i++){let{parent,offset}=bones[i],r=keys[i].rotation;if(parent<0){for(let k=0;k<3;k++)keys[0].translation[k]=place2[0].getComponent(k)-offset[k];q.copy(world[0])}else q.copy(world[parent]).invert().multiply(world[i]);euler.setFromQuaternion(q,"XYZ"),r[0]=euler.x*57.29578,r[1]=euler.y*57.29578,r[2]=euler.z*57.29578}},bend(out2){for(let i=0;i<bones.length;i++){let r=world[i],p=t.copy(binds[i]).applyQuaternion(r).negate().add(place2[i]),o=i*8;out2[o]=r.x,out2[o+1]=r.y,out2[o+2]=r.z,out2[o+3]=r.w,out2[o+4]=p.x,out2[o+5]=p.y,out2[o+6]=p.z,out2[o+7]=0}},joint:name=>place2[bone[name]]},point=new THREE3.Quaternion().setFromAxisAngle(V(1,0,0),1.1);return body}var limbs=[["L",1,"handL","footL","kneeL","toeL"],["R",-1,"handR","footR","kneeR","toeR"]];var poses={trim:pose({hips:[-.09,.62,-.2],back:[.62,.35,.05],handL:[.26,.98,-.8],handR:[.5,.92,.5]}),low:pose({hips:[-.13,.44,-.2],back:[.95,.4,.02],handL:[.3,.86,-.72],handR:[.58,.62,.52]}),bottom:pose({hips:[.02,.5,-.24],sit:[.1,.3,0],back:[.75,.75,-.1],handL:[.1,1.02,-.62],handR:[.72,.42,.44],head:[-.15,1.05,0]}),snap:pose({hips:[-.14,.52,-.34],sit:[0,-.35,0],back:[.6,-.55,.12],handL:[.1,1.05,-.86],handR:[.62,1.12,.2],head:[0,-.2,0]}),cutback:pose({hips:[-.22,.52,-.26],sit:[0,-.5,0],back:[.35,-.8,0],handL:[-.35,1.2,-.72],handR:[.1,1.15,.5],head:[0,-.5,0]}),tuck:pose({hips:[-.15,.35,-.24],back:[1.22,.5,0],handL:[.66,.72,-.62],handR:[.5,.46,.6],head:[-.5,1,0]}),pump:pose({hips:[-.05,.74,-.12],back:[.5,.5,0],handL:[.2,.9,-.72],handR:[.44,1.18,.56]}),air:pose({hips:[-.1,.42,-.2],back:[1.05,.15,.1],handL:[.1,1.2,-.85],handR:[.27,.05,.1],head:[-.2,.7,0]}),stall:pose({hips:[-.06,.5,-.42],back:[.72,.3,.25],handL:[.62,.8,-.78],handR:[.4,1.12,.28]})},lying={...pose({hips:[0,.155,-.32],back:[-.36,0,0],head:[-.62,0,0],footL:[.09,.1,-1.24],footR:[-.09,.1,-1.24],toeL:0,toeR:0,handL:[.36,.02,.35],handR:[-.36,.02,.35],kneeL:[0,-1,0],kneeR:[0,-1,0]}),flat:1},makeBody=()=>makeFigure(poses,lying);var clamp8=(v,a,b)=>Math.min(b,Math.max(a,v)),smooth5=(a,b,v)=>{let t=clamp8((v-a)/(b-a),0,1);return t*t*(3-2*t)};function makeRider(game,ride){let body=makeBody(),board=game.objects.get("board"),surfer=game.objects.get("surfer");game.setAnimation("surfer",{clip:-1,keys:body.keys,playing:!0,loop:!0,time:0,duration:2});let skins=[];for(let object of[board,surfer])object.traverse(part=>{part.isMesh&&skins.push({material:part.material,gloss:part.material.clearcoat??0,shine:part.material.envMapIntensity??1})});let shaded=0;function shade(dt){let goal=ride.mode==="ride"&&ride.covered?1:0,next=shaded+(goal-shaded)*Math.min(1,dt*4);if(!(Math.abs(next-shaded)<.001)){shaded=next;for(let{material,gloss,shine}of skins)material.color.setScalar(1-.5*shaded),material.clearcoat=gloss*(1-.9*shaded),material.envMapIntensity=shine*(1-.35*shaded)}}let m=new THREE4.Matrix4,shares={},lie=0,tuck=0,beat=0,off={time:0,at:new THREE4.Vector3,going:new THREE4.Vector3,turn:new THREE4.Quaternion,axis:new THREE4.Vector3(1,0,0),board:new THREE4.Vector3,boardTurn:new THREE4.Quaternion},spin=new THREE4.Quaternion;function tumble(dt){off.time+=dt,beat+=dt;let{wave}=ride,pace=wave.u.pace.value,t=off.time;off.going.y-=(off.at.y>.2?9.8:-3)*dt,off.at.y<.2&&off.going.multiplyScalar(1-Math.min(1,dt*2.6)),off.at.addScaledVector(off.going,dt),off.at.y<-.7&&(off.at.y=-.7,off.going.y=Math.max(0,off.going.y)),off.turn.premultiply(spin.setFromAxisAngle(off.axis,dt*6.5*Math.exp(-t*.7))),surfer.position.copy(off.at),surfer.quaternion.copy(off.turn),off.board.z+=pace*Math.exp(-t*.6)*dt,off.board.y+=(.35+.35*Math.sin(t*5.1)-off.board.y)*Math.min(1,dt*3),off.boardTurn.premultiply(spin.setFromAxisAngle(sideways,dt*4*Math.exp(-t*.8))),board.position.copy(off.board),board.quaternion.copy(off.boardTurn),body.hold(dt,{air:1},6,0),body.solve(void 0,Math.min(1,t*3),beat)}let sideways=new THREE4.Vector3(.3,.4,1).normalize(),rider={body,board,surfer,lying:0,paddling:0,look:0,fall(){off.time=0,off.at.copy(ride.position),off.at.y+=.5,off.going.copy(ride.velocity).multiplyScalar(.8),off.going.y=2.4,off.turn.copy(surfer.quaternion),off.axis.set(game.random()-.5,game.random()-.5,game.random()-.5).normalize(),off.board.copy(ride.position),off.boardTurn.copy(board.quaternion)},off,draw(dt){if(shade(dt),ride.mode==="down")return tumble(dt);m.makeBasis(ride.left,ride.up,ride.ahead),board.position.copy(ride.position),board.quaternion.setFromRotationMatrix(m),surfer.position.copy(board.position),surfer.quaternion.copy(board.quaternion);let{turning,height,turn}=ride;beat+=dt,lie+=(rider.lying-lie)*Math.min(1,dt*7);let inTube=ride.mode==="ride"&&ride.phase>.1&&ride.phase<2.6&&ride.height<.75;tuck+=((inTube?1:0)-tuck)*Math.min(1,dt*4);let air=ride.mode==="air"?1:0,hard=smooth5(.7,2.6,Math.abs(turning))*(1-air);shares.air=air*1.5,shares.tuck=tuck*(1-.6*hard),shares.bottom=turning>0?hard*(1-.7*tuck):0;let back=turning<0?hard*smooth5(1.3,2,Math.abs(turn)):0;shares.cutback=back,shares.snap=turning<0?hard*smooth5(.35,.6,height)*(1-back):0,shares.stall=ride.stall*.9;let pumping=ride.pump*(.5+.5*Math.sin(beat*8.5))*(1-hard);shares.pump=pumping,shares.low=.25+ride.pump*(1-pumping)*.7+.4*smooth5(7,13,ride.speed),shares.trim=Math.max(.05,.9-hard-tuck-ride.stall),body.hold(dt,shares,air?13:9,lie,lie>.3?paddle:balance),body.solve(lie>.5?void 0:ride.lean)}};function paddle(goal){let p=rider.paddling;for(let[hand,way,side]of[["handL",0,1],["handR",Math.PI,-1]]){let a=beat*5.4+way;goal[hand][0]=side*(.4+.07*Math.sin(a))*p+goal[hand][0]*(1-p),goal[hand][1]=(.06+.34*Math.sin(a))*p+goal[hand][1]*(1-p),goal[hand][2]=(.18+.62*Math.cos(a))*p+goal[hand][2]*(1-p)}goal.head[1]+=.3*rider.look}function balance(goal){let w=.03+.09*(1-ride.balance);goal.handL[1]+=Math.sin(beat*3.1)*w,goal.handR[1]+=Math.sin(beat*2.7+1)*w,goal.hips[0]+=Math.sin(beat*1.9)*w*.35,goal.hips[1]+=Math.sin(beat*2.3+2)*w*.4,goal.back[2]+=Math.sin(beat*2.1)*w*1.6,goal.head[1]+=rider.look}return rider}import*as THREE5 from"three";function denseGrid(across,along2){let nx=across+1,ny=along2+1,points2=new Float32Array(nx*ny*3),i=0;for(let y=0;y<ny;y++){let z=2*y/along2-1;for(let x=0;x<nx;x++)points2[i]=2*x/across-1,points2[i+2]=z,i+=3}let index=new Uint32Array(across*along2*6);i=0;for(let y=0;y<along2;y++){let a=y*nx;for(let x=0;x<across;x++,a++)index[i++]=a,index[i++]=a+nx,index[i++]=a+1,index[i++]=a+1,index[i++]=a+nx,index[i++]=a+nx+1}let geometry=new THREE5.BufferGeometry;return geometry.setAttribute("position",new THREE5.BufferAttribute(points2,3)),geometry.setIndex(new THREE5.BufferAttribute(index,1)),geometry.boundingSphere=new THREE5.Sphere(new THREE5.Vector3,1e5),geometry.boundingBox=new THREE5.Box3(new THREE5.Vector3(-1e5,-1e5,-1e5),new THREE5.Vector3(1e5,1e5,1e5)),geometry}var meshOf=object=>{let found;return object.traverse(part=>{!found&&part.isMesh&&(found=part)}),found};function takeSea(game,fine=!0){let mesh=meshOf(game.objects.get("ocean")),{uniforms}=mesh.material;if(mesh.userData.fine!==fine){mesh.geometry.dispose(),mesh.geometry=fine?denseGrid(420,270):denseGrid(280,190),mesh.userData.fine=fine,mesh.frustumCulled=!1,mesh.castShadow=!1,mesh.receiveShadow=!0;for(let name of["imageMap1","imageMap2"]){let texture=uniforms[name].value;texture.generateMipmaps=!0,texture.minFilter=THREE5.LinearMipmapLinearFilter,texture.anisotropy=fine?4:1,texture.needsUpdate=!0}}return uniforms}function makePace(most=25){let share=0,seen=0,long=0;return{late(interval){return interval>1e3?++long>3:(long=0,seen+=interval,share+=((interval>most?1:0)-share)*Math.min(.1,interval/2500),seen>3e3&&share>.7)}}}function makeSound(game){let host=globalThis.softn?.audio,bank=game.project.sounds??{},layers={},last={},ready=!1,sound={on:!0,heard:Date.now(),unlock(){ready=!0},play(name,volume=1){if(!ready||!sound.on||!host||!bank[name]||volume<.02)return;let now=game.time;now-(last[name]??-9)<.09||(last[name]=now,host.play(bank[name],{volume:Math.min(1,volume)}).catch(()=>{}))},loop(name,gain){if(!host||!bank[name])return;(!ready||!sound.on)&&(gain=0);let old=layers[name];if(!old){if(gain<.01)return;let layer=layers[name]={gain,sent:gain};host.play(bank[name],{volume:gain,loop:!0}).then(result=>{layer.handle=result?.handle,layers[name]!==layer&&layer.handle&&host.stop(layer.handle)},()=>delete layers[name]);return}old.gain=gain,old.handle&&(Math.abs(old.gain-old.sent)>.02||gain===0&&old.sent)&&(old.sent=gain,host.setGain?.(old.handle,gain))},hush(){for(let name in layers)sound.loop(name,0)}};return setInterval(()=>{Date.now()-sound.heard>400&&sound.hush()},250),sound}import*as THREE6 from"three";var f=n=>(n<0?"(":"")+(Number.isInteger(n)?n+".":n)+(n<0?")":""),spread=2600,finer=7.2,lull=92,waveCode=`
uniform float time;
uniform float peel, run, front, high, pace, chop, steep;
uniform float focus;
uniform highp sampler2D imageMap;
const vec2 TABLE=vec2(${f(176)},${f(104)});

float waveTall(float x) {
  float ahead=max(0.,x-peel), behind=max(0.,peel-x);
  return high*mix(1.,.5,smoothstep(8.,150.,ahead))*mix(1.,.2,smoothstep(70.,260.,behind))*
    (1.+.055*sin(x*.052)+.035*sin(x*.131+1.7));
}
float wavePhase(float x) {
  float d=(peel-x)/run;
  return clamp(d+.13*sin(x*.31)+.05*sin(x*.83+2.)+.022*sin(x*2.3+1.)+.012*sin(x*5.1)+steep,${f(-4)},${f(9)});
}
/** The crest bends back towards the sea where it has not broken yet. */
float waveBend(float x) {
  float d=max(0.,x-peel-6.)/70.;
  return -20.*(1.-exp(-d*d));
}
vec4 tableRow(ivec2 p,int lower) {
  p=clamp(p,ivec2(0),ivec2(${175},${103}));
  p.y+=lower;
  return texelFetch(imageMap,p,0)*255.;
}
vec4 tableMix(float s,float phase,int lower) {
  vec2 q=vec2(clamp(s,0.,1.)*${f(175)},(phase-${f(-4)})/${f(13)}*${f(103)});
  ivec2 p=ivec2(floor(q));
  vec2 t=q-floor(q);
  vec4 a=tableRow(p,lower),b=tableRow(p+ivec2(1,0),lower),c=tableRow(p+ivec2(0,1),lower),d=tableRow(p+ivec2(1,1),lower);
  return mix(mix(a,b,t.x),mix(c,d,t.x),t.y);
}
/** z and y of the cross-section, in wave heights. */
vec2 waveSlice(float s,float phase) {
  vec4 v=tableMix(s,phase,0);
  return (vec2(v.x*256.+v.y,v.z*256.+v.w)/65535.*2.-1.)*vec2(${f(12)},${f(2)});
}
/** Length along the surface, openness to the sky, water towards the sea. */
vec3 waveNature(float s,float phase) {
  vec4 v=tableMix(s,phase,${104});
  return vec3(((v.x*256.+v.y)/65535.*2.-1.)*${f(16)},v.z/255.,v.w/255.*2.);
}
float whiteWater(float s,float phase) {
  float bore=smoothstep(1.7,3.4,phase)*smoothstep(.1,.24,s)*(1.-smoothstep(.86,.96,s));
  float landing=smoothstep(.85,1.25,phase)*smoothstep(.79,.86,s)*(1.-smoothstep(.88,.95,s))*.85;
  return max(bore,landing);
}
`,oceanVertex=`#include <common>
#include <shadowmap_pars_vertex>
${waveCode}
uniform sampler2D imageMap2;
varying vec3 vWorld;
varying vec3 vAlong;
varying vec3 vUp;
varying vec4 vPlace;
varying vec4 vNature;
varying float vShade;

float rowPlace(float v) {
  // The ends of the grid belong to the open sea, the rest to the table.
  return (v-.14)/.72;
}
float swells(vec2 p) {
  return .30*sin((p.y-9.*time)*.066+p.x*.004)+.17*sin(p.y*.041+p.x*.021-time*.62)+.12*sin(p.y*.093-p.x*.034-time*.9);
}
// What the first point has found out. Its neighbours are only there for the slope.
vec2 firstSlice;
float firstArc;
vec3 surfaceAt(float x,float v,int near,out vec4 nature,out float phase,out float s) {
  s=rowPlace(v);
  float out_=0.;
  if(s<0.){out_=-(exp(-s*36.)-1.)*3.4;s=0.;}
  else if(s>1.){out_=(exp((s-1.)*34.)-1.)*3.4;s=1.;}
  phase=wavePhase(x);
  float tall=waveTall(x);
  vec2 q=waveSlice(s,phase)*tall;
  vec3 n=vec3(0.);
  float arc;
  if(near==0) {
    n=waveNature(s,phase);
    arc=n.x*tall;
    firstSlice=q;
    firstArc=arc;
  } else arc=firstArc+float(near-2)*length(q-firstSlice);
  arc+=out_;
  float z=q.x+out_, y=q.y;
  vec2 flat_=vec2(x,arc+pace*time);
  float calm=smoothstep(1.5*high,6.*high,abs(z));
  y+=swells(vec2(x,front+z))*calm*(high*.28);
  // Lines of swell that will be the next waves.
  float next=mod(-z,${f(lull)})-${f(lull/2)};
  float line=1./cosh(next/9.);
  y+=line*line*.42*high*step(${f(lull*.45)},-z)*(1.-.5*smoothstep(150.,900.,-z))*(.8+.2*sin(x*.017+floor(-z/${f(lull)})*2.4));
  float soft=smoothstep(${f(tipColumn+.07)},${f(footColumn+.03)},s)+smoothstep(${f(crestColumn-.02)},${f(crestColumn-.14)},s);
  float small=textureLod(imageMap2,flat_/31.+vec2(.004,.011)*time,3.).b+.6*textureLod(imageMap2,flat_.yx/13.+vec2(-.007,.012)*time,3.).b;
  y+=(small-.8)*chop*mix(.3,1.,calm)*clamp(soft,0.,1.);
  float white=whiteWater(s,phase);
  vec3 place=vec3(x,y,front+z+waveBend(x)*(1.-smoothstep(30.,200.,abs(z))));
  if(white>.01) {
    // The bore rolls: its billows go down its front and are left behind at its back.
    vec2 roll=vec2(x,arc*1.1+(pace+2.2)*time);
    float big=textureLod(imageMap2,roll/9.5,3.6).b, mid=textureLod(imageMap2,roll/3.6+vec2(.37,time*.05),3.4).b;
    // Round heads, not peaks.
    big=smoothstep(.12,.95,big);
    mid=smoothstep(.15,.95,mid);
    float push=((big-.3)*1.05+(mid-.4)*.3)*white*min(1.3,high*.34);
    place+=vec3(0.,.86,.5*smoothstep(.3,.5,s))*push;
  }
  nature=vec4(arc,n.yz,white);
  return place;
}
void main() {
  // Three needs these names for its shadow maps.
  vec2 g=position.xz*.5+.5;
  float side=2.*g.x-1.;
  const float k=${f(finer)};
  float x=focus+sinh(k*side)/sinh(k)*${f(spread)};
  vec4 nature,other;
  float phase,s,p2,s2;
  vec3 here=surfaceAt(x,g.y,0,nature,phase,s);
  float dx=max(.12,abs(x-focus)*.012),dv=.0042;
  vec3 a=surfaceAt(x+dx,g.y,2,other,p2,s2)-here;
  vec3 b=surfaceAt(x,min(1.,g.y+dv),3,other,p2,s2)-surfaceAt(x,g.y-dv,1,other,p2,s2);
  vec3 up=normalize(cross(b,a));
  vWorld=here;
  vAlong=normalize(a);
  vUp=up;
  vPlace=vec4(s,phase,nature.x,x);
  vNature=vec4(nature.yzw,waveTall(x));
  // Height of the crest of this slice, for the shadow that it throws.
  vShade=waveSlice(${f(crestColumn+.07)},phase).y;
  vec3 transformedNormal=normalize((viewMatrix*vec4(up,0.)).xyz);
  vec4 worldPosition=vec4(here,1.);
  #include <shadowmap_vertex>
  gl_Position=projectionMatrix*viewMatrix*worldPosition;
}`,oceanFragment=`#include <common>
#include <packing>
#include <lights_pars_begin>
#include <shadowmap_pars_fragment>
#include <fog_pars_fragment>
uniform sampler2D softnSky;
uniform float softnSkyStrength, softnSkyAngle;
uniform sampler2D imageMap1, imageMap2;
uniform float time, pace, high, front, foamy;
uniform vec3 pigment, accent;
// Where the board lies, how much water it pushes away, and where its nose points.
uniform vec4 craft;
uniform vec3 bow;
varying vec3 vWorld;
varying vec3 vAlong;
varying vec3 vUp;
varying vec4 vPlace;
varying vec4 vNature;
varying float vShade;

vec3 heaven(vec3 r,float rough) {
  vec2 at=vec2((atan(r.z,r.x)+softnSkyAngle)*RECIPROCAL_PI2+.5,asin(clamp(r.y,-1.,1.))*RECIPROCAL_PI+.5);
  return softnSkyStrength*textureLod(softnSky,at,rough*7.).rgb;
}
void main() {
  float s=vPlace.x, phase=vPlace.y, x=vPlace.w, tall=vNature.w, white=vNature.z;
  // Water runs through the wave: towards it in front, up its face and down its back.
  vec2 flow=vec2(x,vPlace.z+pace*time);
  vec3 eye=cameraPosition-vWorld;
  float far=length(eye);
  vec3 V=eye/far;
  float face=smoothstep(${f(footColumn+.02)},${f(footColumn-.1)},s)*smoothstep(${f(tipColumn)},${f(tipColumn+.05)},s);
  float raised=clamp(vWorld.y/max(.5,tall),0.,1.);

  vec3 along=normalize(vAlong), N=normalize(vUp);
  if(!gl_FrontFacing)N=-N;
  vec3 down=normalize(cross(along,N));
  // Pulled up the face, ripples become long and fine.
  vec2 drawn=mix(vec2(1.),vec2(1.35,.42),face);
  vec2 r1=texture2D(imageMap1,flow*drawn/17.+vec2(.009,-.013)*time).rg-.5;
  vec2 r2=texture2D(imageMap1,flow.yx*drawn.yx/6.1+vec2(-.021,.017)*time).gr-.5;
  vec2 r3=texture2D(imageMap1,flow*drawn/1.9+vec2(.05,.03)*time).rg-.5;
  vec2 r4=texture2D(imageMap1,flow.yx*drawn.yx/.63+vec2(.09,-.06)*time).gr-.5;
  float close=1.-smoothstep(10.,60.,far), closer=1.-smoothstep(3.,16.,far);
  vec2 slope=(r1*.8+r2*1.05+r3*.8*close+r4*.5*closer)*mix(1.,.55,face)*(1.-.4*smoothstep(200.,1500.,far));

  // Foam ----------------------------------------------------------------
  float lace=texture2D(imageMap1,flow*vec2(1.,mix(1.,.55,face))/vec2(7.5,8.5)+vec2(.003,.002)*time).a;
  float lace2=texture2D(imageMap1,flow.yx/vec2(3.1,2.7)+.3).a;
  float bubbles=texture2D(imageMap2,flow/1.35).a;
  float web=.72*lace+.28*lace2;
  // How much of the water each kind of foam covers.
  float behind=smoothstep(1.6,3.,phase)*smoothstep(${f(crestColumn+.05)},${f(crestColumn-.06)},s);
  float age=clamp(-(vPlace.z+tall*1.2)/(tall*13.),0.,1.);
  float left=behind*mix(1.05,.3,pow(age,.6))*(1.-smoothstep(.85,1.,age)*.55);
  float lipLine=smoothstep(.07,0.,abs(s-${f(tipColumn)}))*smoothstep(-.35,.5,phase);
  float edge=smoothstep(.022,0.,abs(s-${f(tipColumn)}))*smoothstep(.05,.45,phase);
  float crown=smoothstep(${f(crestColumn-.05)},${f(crestColumn+.04)},s)*smoothstep(${f(tipColumn+.04)},${f(tipColumn-.02)},s)*smoothstep(-.7,.25,phase);
  float dragged=face*(.05+.17*smoothstep(-1.6,.6,phase))*(.2+2.3*texture2D(imageMap2,flow/47.).b)*mix(1.2,.8,raised);
  float infront=smoothstep(${f(footColumn)},${f(footColumn+.05)},s)*(.03+.42*smoothstep(1.2,2.6,phase)*(1.-smoothstep(.86,.99,s)));
  float cover=max(max(left,dragged),max(infront,crown*.62+lipLine*.55));
  cover=max(cover,edge*1.1)*foamy;
  float open_=smoothstep(8.*tall,20.*tall,abs(vPlace.z));
  cover=mix(cover,.08*texture2D(imageMap2,flow/140.).b,open_*(1.-behind));
  float foam=smoothstep(1.-cover,1.-cover+.28,web+.12*(bubbles-.5));
  float heavy=smoothstep(.12,.55,white+.35*(texture2D(imageMap2,flow/5.).b-.4));
  foam=max(foam*mix(.75,1.,bubbles),heavy);
  // Water boils up along the rail that is in it, most of all behind the middle.
  vec3 off=vWorld-craft.xyz;
  float at_=dot(off,bow), beside=length(off-bow*clamp(at_,-.85,.5));
  float boil=craft.w*smoothstep(.62,.16,beside)*smoothstep(.75,-.5,at_);
  foam=max(foam,smoothstep(1.-boil,1.3-boil,lace2*.55+bubbles*.6));

  // The edge of the lip tears into drops.
  if(edge>.25 && phase>.15 && web*.8+bubbles*.4<edge*.62)discard;

  vec3 water=normalize(N-along*slope.x-down*slope.y);
  // A ripple that leans away from the eye is hidden by the one before it.
  water=normalize(water+V*max(0.,.012+.3*max(0.,dot(N,V))-dot(water,V)));
  vec2 b1=texture2D(imageMap2,vec2(x,vPlace.z*1.1+(pace+2.2)*time)/3.6).rg-.5,b2=texture2D(imageMap2,flow.yx/1.25+.21).rg-.5;
  vec3 froth=normalize(N-along*(b1.x*1.25+b2.x*.8)-down*(b1.y*1.25+b2.y*.8));

  // Light ---------------------------------------------------------------
  vec3 sunny=vec3(0.),L=vec3(0.,1.,0.);
  #if NUM_DIR_LIGHTS > 0
    L=inverseTransformDirection(directionalLights[0].direction,viewMatrix);
    sunny=directionalLights[0].color;
    #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
      // Light comes from all sides in water, so a shadow on it is never deep.
      if(receiveShadow)sunny*=.5+.5*getShadow(directionalShadowMap[0],directionalLightShadows[0].shadowMapSize,directionalLightShadows[0].shadowIntensity,
        directionalLightShadows[0].shadowBias,directionalLightShadows[0].shadowRadius,vDirectionalShadowCoord[0]);
    #endif
  #endif
  // The wave stands between the sun and the water in front of it.
  float reach=(vShade*tall-vWorld.y)*max(0.,-L.z)/max(.05,L.y);
  float aheadOf=vWorld.z-front-.45*tall;
  float lit=mix(1.,smoothstep(-.3*tall,.5*tall,aheadOf-reach),step(.02,-L.z)*step(${f(tipColumn)},s));
  float open=mix(1.,vNature.x,.92);
  vec3 above=heaven(vec3(0.,1.,0.),.8), around=heaven(normalize(vec3(N.x,max(.35,N.y),N.z)),.72);

  // Body of water: what the sky sends down comes back blue-green, and the sun shines through thin water.
  vec3 body=pigment*(above*.7+around*.3)*open;
  float thick=vNature.y*tall;
  vec3 through=mix(exp(-thick*vec3(1.9,.5,.36))*(1.-exp(-thick*3.-.12)),vec3(.11),smoothstep(1.1,1.9,vNature.y));
  float forward=pow(clamp(dot(-V,L)*.5+.5,0.,1.),3.);
  vec3 glow=accent*sunny*through*(.10+.62*forward)*.5;
  body+=glow;
  body+=accent*sunny*max(0.,dot(N,L)*.75+.25)*lit*(.009+.045*raised);
  body+=accent*around*(.035+.10*raised*raised)*open*face;

  float facing=clamp(dot(water,V),0.,1.);
  float fresnel=.02+.98*pow(1.-facing,5.);
  fresnel*=mix(1.,.55,smoothstep(2.,60.,far)*(1.-face));
  vec3 R=reflect(-V,water);
  float rough=.05+.25*smoothstep(10.,500.,far);
  // Below the horizon a wave mirrors the sea in front of it.
  vec3 sea=pigment*above*1.4+heaven(normalize(vec3(R.x,.06,R.z)),.5)*.16;
  // The mirror of a rough sea never points down for long.
  R.y=mix(R.y,abs(R.y)*.6+.02,(1.-face)*step(R.y,0.));
  vec3 mirrored=mix(sea,heaven(normalize(vec3(R.x,abs(R.y)+.015,R.z)),rough),smoothstep(-.1,.08,R.y));
  mirrored*=mix(.35,1.,open);
  vec3 H=normalize(L+V);
  float gloss=mix(.075,.22,smoothstep(6.,300.,far)), g2=gloss*gloss, d=max(0.,dot(water,H));
  float round_=d*d*(g2-1.)+1., spike=g2/(PI*round_*round_);
  vec3 sparkle=sunny*min(60.,spike)*(.02+.98*pow(1.-clamp(dot(V,H),0.,1.),5.))*.25*smoothstep(0.,.12,dot(water,L))*lit;
  vec3 colour=mix(body,mirrored,fresnel)+sparkle;

  // Foam is many small mirrors: white, and a little light comes through it.
  float wrap=clamp(dot(froth,L)*.72+.28,0.,1.);
  float hollow=mix(1.,texture2D(imageMap2,vec2(x,vPlace.z*1.1+(pace+2.2)*time)/3.6).b*.8+.5,heavy);
  vec3 dim=mix(around,above,.4);
  // Foam scatters every colour of the sky alike.
  dim=mix(vec3(dot(dim,vec3(.3,.5,.2))),dim,.4)*1.08;
  vec3 milk=accent*sunny*through*forward*.42+vec3(.93,.955,.96)*(sunny*RECIPROCAL_PI*(wrap*lit+.05*forward*lit)+dim*.9*mix(open,1.,.7*heavy))+accent*sunny*through*.1*hollow*mix(.8,1.12,bubbles);
  milk+=accent*sunny*.012*(1.-lit);
  colour=mix(colour,milk,clamp(foam,0.,1.)*.96);

  gl_FragColor=vec4(colour,1.);
  #ifdef USE_FOG
    float haze=1.-exp(-fogDensity*fogDensity*far*far);
    gl_FragColor.rgb=mix(gl_FragColor.rgb,fogColor,haze);
  #endif
  #include <colorspace_fragment>
}`;var vertex=code=>`
${waveCode}
uniform vec3 wind;
uniform float amount;
attribute vec4 seed;
varying vec2 vCorner;
varying vec4 vTone;
varying float vLook;
varying float vDeep;

float hash(float n) {return fract(sin(n)*43758.5453);}
vec4 dice(float n) {return vec4(hash(n),hash(n+17.3),hash(n+41.7),hash(n+83.1));}
/** Where a point of the wave was \`ago\` seconds before now. The wave has moved on since. */
vec3 waveThen(float x,float s,float phase,float ago) {
  vec2 q=waveSlice(s,phase)*waveTall(x);
  return vec3(x,q.y,front-pace*ago+q.x+waveBend(x));
}
/** Way and speed of a drop that the air slows down by \`drag\` a second. */
vec3 flight(vec3 v,vec3 air,float drag,float fall,float t) {
  float k=(1.-exp(-drag*t))/drag;
  return air*t+(v-air)*k+vec3(0.,-fall*(t-k)/drag,0.);
}
void main() {
  float life=1., age=0., size=.1, solid=1., stretch=0.;
  vec3 place=vec3(0.,-50.,0.), going=vec3(0.,1.,0.);
  vLook=0.;
  float bright=1.;
  ${code}
  vec4 centre=viewMatrix*vec4(place,1.);
  // A drop is never smaller than what the screen can show; it is fainter instead.
  if(vLook==0.) {float least=max(size,-centre.z*.0011);solid*=size/least;size=least;}
  vec2 corner=position.xy*2.;
  float spin=6.283*seed.w+age*(seed.z-.5)*1.5;
  vec2 spun=mat2(cos(spin),sin(spin),-sin(spin),cos(spin))*corner;
  if(stretch>0.) {
    vec3 move=mat3(viewMatrix)*going;
    float along=length(move.xy);
    vec2 way=along>.01 ? move.xy/along : vec2(0.,1.);
    float longer=1.+min(2.2,along*stretch*.3/size);
    spun=way*corner.y*longer+vec2(way.y,-way.x)*corner.x;
  }
  centre.xy+=spun*size;
  vCorner=corner;
  vDeep=-centre.z;
  vec4 nearer=projectionMatrix*(centre+vec4(0.,0.,vLook>0. ? size*1.6+.15 : 0.,0.));
  // Fade before the camera goes through it.
  vTone=vec4(vec3(bright),solid*amount*smoothstep(.35,1.6,-centre.z));
  gl_Position=projectionMatrix*centre;
  // A puff is round: where it meets the water there is no straight cut.
  if(nearer.w>.1)gl_Position.z=nearer.z/nearer.w*gl_Position.w;
  if(vTone.a<.004)gl_Position=vec4(0.,0.,-9.,1.);
}`,sprayFragment=`
uniform sampler2D imageMap2;
uniform vec3 sunlight, skylight, sunward, haze;
uniform float mist;
varying vec2 vCorner;
varying vec4 vTone;
varying float vLook;
varying float vDeep;
void main() {
  float r=dot(vCorner,vCorner);
  if(r>1.)discard;
  vec2 inside=vCorner*.12+vec2(vLook*3.7,vLook*1.9);
  float cloud=texture2D(imageMap2,inside).b*.6+texture2D(imageMap2,inside*2.7+.4).b*.4;
  // From close by a puff is a crowd of drops.
  cloud+=(texture2D(imageMap2,inside*3.1).a-.72)*smoothstep(22.,5.,vDeep);
  float soft=(1.-r)*(1.-r);
  // 0 is one drop, 1 is a puff of many.
  float puff=step(1.,vLook);
  float a=mix(smoothstep(1.,.35,r),sqrt(soft)*smoothstep(.72,1.25,cloud+soft*.75),puff);
  vec3 eye=normalize(vec3(0.,0.,1.));
  vec3 toward=normalize((viewMatrix*vec4(sunward,0.)).xyz);
  // Spray is brightest when the sun stands behind it.
  float through=pow(clamp(dot(vec3(0.,0.,-1.),toward)*.5+.5,0.,1.),4.);
  vec3 n=normalize(vec3(vCorner,sqrt(max(0.,1.-r))));
  float side=clamp(dot(n,toward)*.5+.5,0.,1.);
  vec3 colour=skylight*(.62+.38*n.y)+sunlight*(.10+.22*side+.62*through)*vTone.r;
  float far=1.-exp(-mist*mist*vDeep*vDeep);
  gl_FragColor=vec4(mix(colour,haze,far),a*vTone.a);
  #include <colorspace_fragment>
}`,kinds={drift:[2600,`
    vec4 d=dice(seed.x*91.7);
    life=1.1+1.3*d.x;
    float cycle=time/life+seed.y, turn=floor(cycle);
    age=(cycle-turn)*life;
    vec4 e=dice(turn*3.17+seed.x*57.1);
    float phase=mix(-.45,1.5,pow(e.x,.8));
    float x=peel-pace*0.*age-phase*run-sweep*age;
    phase=wavePhase(x)-sweep*age/run*0.;
    float s=mix(${tipColumn-.1},${tipColumn},e.y);
    vec3 from=waveThen(x,s,clamp((peel-sweep*age-x)/run,-1.,2.),age);
    going=vec3(sweep*.12*(e.w-.3),1.1+2.4*e.z,pace*.72+1.2*(e.w-.5));
    place=from+flight(going,wind,1.7,3.2,age);
    place.y+=.05;
    float k=age/life;
    vLook=1.+e.w;
    size=mix(.10,.85,sqrt(k))*(.55+.9*e.z);
    solid=.30*smoothstep(0.,.06,k)*(1.-k)*(1.-k)*(.4+.6*smoothstep(-.45,.3,phase));
  `],fringe:[2600,`
    vec4 d=dice(seed.x*37.9);
    life=.35+.55*d.x;
    float cycle=time/life+seed.y, turn=floor(cycle);
    age=(cycle-turn)*life;
    vec4 e=dice(turn*5.31+seed.x*23.9);
    float then=mix(.12,1.08,e.x);
    float x=peel-sweep*age-then*run;
    vec3 from=waveThen(x,${tipColumn}+.012*(e.y-.5),then,age);
    going=vec3(1.4*(e.y-.5),.9*e.z-1.9*then,pace+1.5+2.2*(e.w-.4));
    place=from+flight(going,vec3(0.,0.,wind.z*.2),.5,9.8,age);
    going+=vec3(0.,-9.8*age,-pace);
    float k=age/life;
    vLook=e.z>.62 ? 1.2+e.w : 0.;
    size=vLook>0. ? (.10+.20*e.w)*(.6+k) : .004+.010*e.w*e.w;
    stretch=vLook>0. ? 0. : .012;
    solid=(vLook>0. ? .17 : .9)*(1.-k*k)*smoothstep(0.,.1,k);
  `],burst:[3600,`
    vec4 d=dice(seed.x*71.3);
    life=.7+.9*d.x;
    float cycle=time/life+seed.y, turn=floor(cycle);
    age=(cycle-turn)*life;
    vec4 e=dice(turn*7.77+seed.x*11.3);
    float then=1.02+1.7*e.x*e.x;
    float x=peel-sweep*age-then*run;
    vec3 from=waveThen(x,${tipColumn},then,age);
    from.y=max(.05,from.y*.3);
    float out_=e.y*6.283, wide=sqrt(e.z);
    // It is thrown up in gusts, not evenly.
    float gust=.45+.75*hash(floor(x*.55)+floor(time*.9+x*.07)*7.);
    going=vec3(cos(out_)*wide*2.3,(2.4+4.6*e.w)*gust*sqrt(high/3.4),pace*.95+1.6+sin(out_)*wide*2.4);
    bool cloudy=e.w<.62;
    float drag=cloudy ? 1.5 : .55;
    place=from+flight(going,cloudy ? vec3(0.,0.,wind.z*.4+pace*.25) : vec3(0.),drag,cloudy ? 6.2 : 9.8,age);
    going=going*exp(-drag*age)-vec3(0.,9.8*age,pace);
    float k=age/life;
    vLook=cloudy ? 1.+e.x : 0.;
    size=cloudy ? mix(.22,1.05,sqrt(k))*(.6+.7*e.x) : .006+.013*e.x;
    stretch=cloudy ? 0. : .013;
    solid=(cloudy ? .5 : .95)*smoothstep(0.,.05,k)*(1.-k)*(cloudy ? 1.-k : 1.);
  `],veil:[1500,`
    vec4 d=dice(seed.x*13.7);
    life=1.8+2.2*d.x;
    float cycle=time/life+seed.y, turn=floor(cycle);
    age=(cycle-turn)*life;
    vec4 e=dice(turn*2.13+seed.x*67.1);
    float then=1.9+9.*e.x*e.x;
    float x=peel-sweep*age-then*run;
    vec3 from=waveThen(x,mix(.2,${rootColumn},e.y),min(9.,then),age);
    going=vec3(1.5*(e.y-.5),1.2+2.6*e.z,pace*.8);
    place=from+flight(going,vec3(0.,.1,wind.z*.5),1.2,1.9,age);
    float k=age/life;
    vLook=1.+e.w;
    size=mix(.5,1.9,sqrt(k))*(.6+.7*e.z);
    solid=.26*smoothstep(0.,.12,k)*(1.-k)*(1.-k*.5);
  `],breath:[700,`
    vec4 d=dice(seed.x*19.1);
    life=.7+.6*d.x;
    float cycle=time/life+seed.y, turn=floor(cycle);
    age=(cycle-turn)*life;
    vec4 e=dice(turn*9.3+seed.x*31.7);
    float then=1.5+.9*e.x;
    float x0=peel-sweep*age-then*run;
    vec3 from=mix(waveThen(x0,${footColumn-.12},then,age),waveThen(x0,${tipColumn+.03},then,age),.2+.6*e.y);
    float x=x0;
    place=from+vec3((sweep+9.*breathing)*(1.-exp(-1.1*age))/1.1+0.,.4*(e.z-.5)*age,pace*age+(e.w-.3)*1.3*age);
    float k=age/life;
    vLook=1.+e.w;
    size=mix(.2,.95,k)*(.6+.6*e.z);
    solid=.30*breathing*smoothstep(0.,.15,k)*(1.-k);
  `]};function makeSpray(game,shared,quality=1){let added={wind:{value:new THREE6.Vector3(.3,.25,-5.5)},sweep:{value:7.5},breathing:{value:0},sunlight:{value:new THREE6.Color},skylight:{value:new THREE6.Color},sunward:{value:new THREE6.Vector3(0,1,0)},haze:{value:new THREE6.Color},mist:{value:0}},quad=new Float32Array([-.5,-.5,0,.5,-.5,0,.5,.5,0,-.5,.5,0]),uniforms={...added};for(let name of["time","peel","run","front","high","pace","chop","steep","focus","imageMap","imageMap2"])uniforms[name]=shared[name];let clouds={};for(let[name,[count,code]]of Object.entries(kinds)){let n=Math.round(count*quality),geometry=new THREE6.InstancedBufferGeometry,seeds=new Float32Array(n*4);for(let i=0;i<seeds.length;i+=4)seeds[i]=(i/4+1)/n,seeds[i+1]=game.random(),seeds[i+2]=game.random(),seeds[i+3]=game.random();geometry.setAttribute("position",new THREE6.BufferAttribute(quad,3)),geometry.setIndex([0,1,2,0,2,3]),geometry.setAttribute("seed",new THREE6.InstancedBufferAttribute(seeds,4)),geometry.instanceCount=n,geometry.boundingSphere=new THREE6.Sphere(new THREE6.Vector3,1e5);let material=new THREE6.ShaderMaterial({vertexShader:vertex(code).replace("uniform float amount;","uniform float amount, sweep, breathing;"),fragmentShader:sprayFragment,uniforms:{...uniforms,amount:{value:1}},transparent:!0,depthWrite:!1,side:THREE6.DoubleSide}),mesh=new THREE6.Mesh(geometry,material);mesh.frustumCulled=!1,mesh.castShadow=mesh.receiveShadow=!1,mesh.renderOrder=5,mesh.userData.count=n,game.scene.add(mesh),clouds[name]=mesh}return{clouds,values:added}}import*as THREE7 from"three";var slots=40,each=1/30,perSlot=150,place=`
${waveCode}
uniform float sweep;
/** The surface that was at column s when it was new, after the wave has run on under it. */
vec4 carried(float x,float s,float age) {
  float phase=wavePhase(x), before=phase-sweep*age/run, tall=waveTall(x);
  float arc=waveNature(s,before).x*tall-pace*age*.97;
  float lo=.3, hi=.99;
  for(int i=0;i<8;i++) {
    float mid=(lo+hi)*.5;
    if(waveNature(mid,phase).x*tall<arc)lo=mid; else hi=mid;
  }
  float found=(lo+hi)*.5;
  vec2 q=waveSlice(found,phase)*tall;
  return vec4(x,q.y,front+q.x+waveBend(x),found);
}`,wakeVertex=`
${place}
uniform vec4 trail[${slots}];
uniform float newest;
varying vec3 vFoam;
varying float vDeep;
void main() {
  // position.x counts back from the board, position.y goes across.
  int back=int(position.x+.5);
  int i=int(mod(newest-float(back)+${slots*2}.,${slots}.)), j=int(mod(newest-float(back)-1.+${slots*2}.,${slots}.));
  vec4 a=trail[i], b=trail[j];
  float age=max(0.,time-a.w), older=max(0.,time-b.w);
  vec4 here=carried(a.x,a.y,age), next=carried(b.x,b.y,older);
  vec3 dir=here.xyz-next.xyz;
  float dl=length(dir);
  dir=dl>.02 ? dir/dl : vec3(1.,0.,0.);
  float s=here.w, phase=wavePhase(a.x);
  vec2 q1=waveSlice(s-.01,phase), q2=waveSlice(s+.01,phase);
  vec3 climb=normalize(vec3(0.,q1.y-q2.y,q1.x-q2.x));
  vec3 up=normalize(cross(climb,vec3(1.,0.,0.)));
  if(up.y<-.3)up=-up;
  vec3 side=normalize(cross(up,dir));
  float wide=(.05+.85*(1.-exp(-age*1.6)))*(.75+.6*abs(a.z));
  vec3 at=here.xyz+side*position.y*wide+up*(.02+.03*min(1.,age*3.));
  // Inside a tube the lip throws the trail away.
  float kept=mix(1.,smoothstep(.505,.55,s),smoothstep(-.35,.05,phase));
  float broken=dl>1.4 || age>2.4 || b.w<-50. || a.z==0. ? 0. : 1.;
  vFoam=vec3(position.y,age,(.62+.38*abs(a.z))*broken*kept);
  vec4 seen=viewMatrix*vec4(at,1.);
  vDeep=-seen.z;
  gl_Position=projectionMatrix*seen;
}`,wakeFragment=`
uniform sampler2D imageMap1, imageMap2;
uniform vec3 sunlight, skylight, haze;
uniform float mist, time, daylight;
varying vec3 vFoam;
varying float vDeep;
void main() {
  float side=abs(vFoam.x), age=vFoam.y;
  vec2 at=vec2(vFoam.x*(.06+.3*(1.-exp(-age*1.6))),(time-age)*3.4);
  float lace=.6*texture2D(imageMap1,at*vec2(1.3,.8)).a+.4*texture2D(imageMap1,at.yx*2.3+.4).a, bubbles=texture2D(imageMap2,at*2.6).a;
  // Foam rolls off the two rails and closes behind the tail.
  float off=(side-.6)*3.2, rails=.72*exp(-off*off)+.95*exp(-side*side*4.);
  float cover=rails*.74*exp(-age*.8)*vFoam.z*smoothstep(1.,.8,side)*smoothstep(0.,.03,age);
  float a=smoothstep(1.-cover,1.55-cover,lace*.72+bubbles*.42);
  if(a<.01)discard;
  float far=1.-exp(-mist*mist*vDeep*vDeep);
  gl_FragColor=vec4(mix(skylight*(.6+.35*bubbles)+sunlight*(.03+.09*bubbles)*daylight,haze,far),a*.8);
  #include <colorspace_fragment>
}`,sprayVertex=`
uniform vec4 origin[${slots}];
uniform vec4 thrown[${slots}];
uniform float time, daylight;
uniform vec3 wind;
attribute vec4 seed;
varying vec2 vCorner;
varying vec4 vTone;
varying float vLook, vDeep;
float hash(float n) {return fract(sin(n)*43758.5453);}
void main() {
  int i=int(seed.x);
  vec4 from=origin[i], push=thrown[i];
  float age=time-from.w-seed.y*${(each*1.4).toFixed(4)};
  float n=seed.z*91.7+floor(from.w*30.)*.37;
  float a=hash(n), b=hash(n+3.1), c=hash(n+7.7), d=hash(n+11.3);
  bool cloudy=seed.w<.32;
  float strong=length(push.xyz), life=(cloudy ? .55 : .5)+.75*a*min(1.,strong/7.);
  // Some drops are thrown hard, most fall short, so the fan has a soft edge.
  vec3 v=push.xyz*(.3+.85*b)+vec3(c-.5,d*.9-.15,a-.5)*(.5+strong*.3);
  float drag=cloudy ? 2.2 : .75, k=(1.-exp(-drag*age))/drag, fall=cloudy ? 4.5 : 9.8;
  vec3 at=from.xyz+vec3(c-.5,0.,d-.5)*.16+wind*(cloudy ? .55 : .1)*(age-k)+v*k-vec3(0.,fall*(age-k)/drag,0.);
  vec3 going=v*exp(-drag*age)-vec3(0.,fall*k,0.);
  float t=clamp(age/life,0.,1.);
  bool shown=age>0. && age<life && hash(n+23.)<(cloudy ? smoothstep(.16,.6,push.w) : push.w);
  float size=cloudy ? mix(.05,.24,sqrt(t))*(.35+a) : .0022+.0065*c*c*c;
  vec4 centre=viewMatrix*vec4(at,1.);
  float least=cloudy ? size : max(size,-centre.z*.0011), faint=size/least;
  size=least;
  vec2 corner=position.xy*2.;
  vec2 spun=corner;
  {
    vec3 m=mat3(viewMatrix)*going;
    float fast=length(m.xy);
    vec2 way=fast>.01 ? m.xy/fast : vec2(0.,1.);
    spun=way*corner.y*(1.+(cloudy ? min(.7,fast*.16) : min(1.6,fast*.0022/size)))+vec2(way.y,-way.x)*corner.x;
  }
  centre.xy+=spun*size;
  vCorner=corner;
  vLook=cloudy ? 1.+d : 0.;
  vDeep=-centre.z;
  vTone=vec4(vec3(daylight),(cloudy ? .15 : .9)*faint*(1.-t)*smoothstep(0.,.05,t+.02)*smoothstep(cloudy ? .8 : 1.,cloudy ? 2.4 : 2.8,vDeep));
  gl_Position=projectionMatrix*centre;
  vec4 nearer=projectionMatrix*(centre+vec4(0.,0.,cloudy ? size*1.6+.55 : 0.,0.));
  if(nearer.w>.1)gl_Position.z=nearer.z/nearer.w*gl_Position.w;
  if(!shown)gl_Position=vec4(0.,0.,-9.,1.);
}`;function makeWake(game,shared,spray,fragment){let trail=new Float32Array(slots*4),origin=new Float32Array(slots*4),thrown=new Float32Array(slots*4);for(let i=3;i<slots*4;i+=4)trail[i]=origin[i]=-99;let values={trail:{value:trail},origin:{value:origin},thrown:{value:thrown},newest:{value:0},daylight:{value:1}},common={};for(let name of["time","peel","run","front","high","pace","chop","steep","focus","imageMap","imageMap1","imageMap2"])common[name]=shared[name];let uniforms={...common,...spray.values,...values},strip=new THREE7.BufferGeometry,across=8,points2=[],index=[];for(let i=0;i<slots-1;i++)for(let j=0;j<=across;j++)if(points2.push(i,2*j/across-1,0),i<slots-2&&j<across){let p=i*(across+1)+j,q=p+across+1;index.push(p,q,p+1,p+1,q,q+1)}strip.setAttribute("position",new THREE7.Float32BufferAttribute(points2,3)),strip.setIndex(index),strip.boundingSphere=new THREE7.Sphere(new THREE7.Vector3,1e5);let foam2=new THREE7.Mesh(strip,new THREE7.ShaderMaterial({vertexShader:wakeVertex,fragmentShader:wakeFragment,uniforms,transparent:!0,depthWrite:!1,side:THREE7.DoubleSide,polygonOffset:!0,polygonOffsetFactor:-2,polygonOffsetUnits:-2}));foam2.renderOrder=3;let n=slots*perSlot,seeds=new Float32Array(n*4),quads=new THREE7.InstancedBufferGeometry;for(let i=0;i<n;i++){seeds[i*4]=i%slots;for(let k=1;k<4;k++)seeds[i*4+k]=game.random()}quads.setAttribute("position",new THREE7.BufferAttribute(new Float32Array([-.5,-.5,0,.5,-.5,0,.5,.5,0,-.5,.5,0]),3)),quads.setIndex([0,1,2,0,2,3]),quads.setAttribute("seed",new THREE7.InstancedBufferAttribute(seeds,4)),quads.instanceCount=n,quads.boundingSphere=new THREE7.Sphere(new THREE7.Vector3,1e5);let drops=new THREE7.Mesh(quads,new THREE7.ShaderMaterial({vertexShader:sprayVertex,fragmentShader:fragment,uniforms,transparent:!0,depthWrite:!1,side:THREE7.DoubleSide}));drops.renderOrder=6;for(let mesh of[foam2,drops])mesh.frustumCulled=!1,mesh.castShadow=mesh.receiveShadow=!1,game.scene.add(mesh);let at=new THREE7.Vector3,way=new THREE7.Vector3,clock=0,slot=0;return{clear(){trail.fill(0);for(let i=3;i<slots*4;i+=4)trail[i]=origin[i]=-99;thrown.fill(0)},step(dt,ride,splash=0){if(values.daylight.value+=((ride.covered?.12:1)-values.daylight.value)*Math.min(1,dt*5),clock+=dt,clock<each)return;clock=Math.min(clock-each,each),slot=(slot+1)%slots,values.newest.value=slot;let i=slot*4,now=shared.time.value,riding=ride.mode==="ride",force=Math.abs(ride.lift);trail[i]=ride.tail[0],trail[i+1]=ride.tail[1],trail[i+2]=riding?Math.min(1,.25+force/26):0,trail[i+3]=now;let out2=ride.lift>0?-1:1;at.copy(ride.position).addScaledVector(ride.ahead,-.55).addScaledVector(ride.left,out2*.17);let hard=Math.min(1,Math.max(0,(force-7)/20));way.copy(ride.velocity).multiplyScalar(.42+.2*hard),way.addScaledVector(ride.left,out2*(.7+hard*4.8)).addScaledVector(ride.normal,.6+hard*1.5),way.y+=.3+hard*1.5,origin[i]=at.x,origin[i+1]=at.y+.03,origin[i+2]=at.z,origin[i+3]=now,thrown[i]=way.x,thrown[i+1]=way.y,thrown[i+2]=way.z,thrown[i+3]=riding?Math.min(1,.1+hard*1.1+splash):splash}}}var clamp9=(v,a,b)=>Math.min(b,Math.max(a,v)),session;function start(game){game.manualPlayer=!0,session??(session=makeSession(game)),session.home()}function update(game,dt){session?.frame(dt)}function frameTiming(frame){session?.watch(frame.interval)}function gamepad(game,button){return session?.pad(button)===!0}var store={read(){try{return JSON.parse(localStorage.getItem("offshore"))??{}}catch{return{}}},write(value){try{localStorage.setItem("offshore",JSON.stringify(value))}catch{}}},reasons={landing:"You came down across the wave",foamball:"The foam ball caught you",whitewater:"The white water caught you",lip:"The lip came down on you",pitched:"Over with the lip",kickout:"Kicked out clean",faded:"The wave left you behind"};function makeSession(game){let sea=takeSea(game),spray=makeSpray(game,sea),wake=makeWake(game,sea,spray,sprayFragment),ride=makeRide(sea),{wave}=ride,lineup=makeLineup(ride),judge=makeJudge(ride),pilot=autopilot(ride),cam=makeCamera(game,ride),sound=makeSound(game),hud=makeHud(act),rider=makeRider(game,ride),saved=store.read(),plan={sweep:7,steep:0},before={},state={scene:"title",chosen:clamp9(saved.chosen??1,0,breaks.length-1),place:breaks[1],best:saved.best??{},sound:saved.sound!==!1,fine:saved.fine??!0,asked:saved.fine!==void 0,wave:1,waves:[],time:0,clock:0,since:0,sweep:7,calls:[],veil:0,veiling:0,next:null,going:!1,hinted:!!saved.hinted,shown:-1,style:"carve",after:0,breath:0};sound.on=state.sound,state.fine||picture(!1),globalThis.offshore={act,cam,judge,lineup,ride,rider,sea,sound,spray,state,wave};function keep(){store.write({best:state.best,chosen:state.chosen,sound:state.sound,...state.asked&&{fine:state.fine},hinted:state.hinted})}function visit(i){let place2=breaks[i];if(state.place=place2,state.shown!==i){state.shown=i;let project={...game.project,...place2.look,occlusion:state.fine?game.project.occlusion:0,lens:{...game.project.lens,...place2.look.lens,...!state.fine&&{motionBlur:0,contactShadows:0,grain:0}}};game.sync(project),rider=globalThis.offshore.rider=makeRider(game,ride),sea.pigment.value.set(place2.pigment),sea.accent.value.set(place2.accent),light(project)}for(let name of["high","pace","run","chop"])sea[name].value=place2[name];judge.par=place2.par}function light(project){let{values}=spray,{elevation,azimuth}=project.sunDirection,rad=Math.PI/180;values.sunward.value.set(Math.sin(azimuth*rad)*Math.cos(elevation*rad),Math.sin(elevation*rad),Math.cos(azimuth*rad)*Math.cos(elevation*rad)),values.sunlight.value.set(project.sunColor).multiplyScalar(project.sun/Math.PI),values.skylight.value.set(project.environment.sky.horizon).multiplyScalar(.62),values.haze.value.set(project.fog.color),values.mist.value=project.fog.density}function act(action){if(sound.unlock(),action.startsWith("look:")){let i=+action.slice(5);state.scene==="title"&&i!==state.chosen&&choose(i)}else if(action.startsWith("break:")){let i=+action.slice(6);i===state.chosen?act("start"):choose(i)}else action==="start"?(cover(()=>{state.going=!1,state.waves=[],state.wave=1,paddleOut()}),state.going=!0):action==="home"?cover(home):action==="next"&&state.scene==="scored"?cover(onward):action==="sound"?(state.sound=sound.on=!state.sound,state.sound||sound.hush(),keep()):action==="fine"&&(state.asked=!0,picture(!state.fine),keep())}function picture(fine){state.fine=fine,takeSea(game,fine);for(let cloud of Object.values(spray.clouds))cloud.geometry.instanceCount=Math.round(cloud.userData.count*(fine?1:.55));state.shown=-1,visit(state.chosen)}let pace=makePace();function watch(interval){state.asked||!state.fine||state.clock<1.5||pace.late(interval)&&picture(!1)}function choose(i){state.going||(state.chosen=i,keep(),cover(()=>{visit(i),demo()}))}function cover(change){state.going||(state.next=change,state.veiling=1)}function clearWater(){sea.peel.value=sea.steep.value=sea.front.value=0,state.time=state.since=0,state.calls=[],wake.clear()}function demo(){clearWater(),rider.lying=0,ride.ending=!1,state.sweep=state.place.plan[1][1],ride.begin(4,.62,6),judge.begin(),state.style="carve",cam.cut()}function home(){state.scene="title",visit(state.chosen),demo()}function paddleOut(){visit(state.chosen),clearWater(),state.scene="lineup",ride.ending=!1,judge.begin(),lineup.begin(0,4.8),rider.lying=1,cam.cut()}function standUp(){let quality=lineup.stand();rider.lying=0,state.scene="ride",state.since=0,judge.begin(),judge.add(quality>.8?"Late drop":quality>.45?"Clean take-off":"Early take-off",.15+.55*quality),sound.play("splash",.35)}function over(reason,fell){state.scene=fell?"fell":"leaving",state.after=0,state.reason=reason,fell&&(ride.mode="down",rider.fall(),cam.hit(1),sound.play("crash",1),wake.step(1,ride,1))}function showScore(){state.scene="scored",state.time=5,sea.steep.value=0,wake.clear();let score=judge.score;state.waves.push(score);let spread2=score>.3?.35:0;state.judges=Array.from({length:5},()=>clamp9(Math.round((score+(game.random()-.5)*2*spread2)*10)/10,0,10)),state.after=0}function onward(){if(state.wave<wavesInAHeat){state.wave++,paddleOut();return}state.scene="result";let best=state.best[state.place.id]??0,total=totalOf(state.waves);state.record=total>best,state.record&&(state.best[state.place.id]=total),state.hinted=!0,keep(),clearWater(),demo(),state.scene="result",sound.play("horn",.5)}let top=waves=>[...waves].sort((a,b)=>b-a).slice(0,2),totalOf=waves=>Math.round(top(waves).reduce((n,w)=>n+w,0)*100)/100;function standing(){let table=[{name:"You",you:!0,waves:top(state.waves),total:totalOf(state.waves)}];for(let[name,a,b]of state.place.rivals)table.push({name,waves:[a,b],total:Math.round((a+b)*100)/100});return table.sort((a,b)=>b.total-a.total)}function needed(){let lead=Math.max(...state.place.rivals.map(([,a,b])=>a+b)),kept=top(state.waves);if(!kept.length)return points(lead)+" leads the heat";if(totalOf(state.waves)>lead)return"You lead the heat";let need=lead-kept[0]+.01;return need>10?"Two better waves needed":points(need)+" takes the lead"}let steer=()=>clamp9(-game.input.moveX,-1,1),lean=()=>clamp9(game.input.moveY+(game.input.pad?.drive??0)-(game.input.pad?.brake??0),-1,1);function tapped(key){let down2=game.keys.has(key),was=before[key];return before[key]=down2,down2&&!was}function demoRide(dt){if(ride.mode!=="ride"&&ride.mode!=="air")return demo();state.demoing=(state.demoing??0)+dt,state.style=state.demoing%26>13?"tube":"carve",state.demoing%26>12&&state.demoing%26<23&&(state.sweep+=(state.place.plan[3][1]-state.sweep)*dt),sea.steep.value+=((state.style==="tube"?.75:0)-sea.steep.value)*dt*.8;let[s,l]=pilot(dt,state.style);ride.step(dt,s,l),ride.phase>1.9&&(sea.peel.value-=3*dt),ride.balance=1,ride.events.length=0}function gaze(goal,look){let p=ride.position,t=state.clock*.11,tall=ride.tall,swing=Math.sin(t);return goal.set(p.x+6.4+2.6*swing,.75+tall*.2+.4*Math.sin(t*1.7),p.z+4.4+tall*.55-swing),look.set(p.x-2.2-tall*.5,p.y*.5+.9,p.z-.4),game.camera.aspect<.9?62:44}function frame(dt){dt=Math.min(dt,1/20),state.clock+=dt,sound.heard=Date.now();let{place:place2}=state,jump=tapped(" "),enter=tapped("enter");(jump||enter||game.keys.size)&&sound.unlock(),tapped("c")&&state.scene!=="title"&&nextView(),tapped("m")&&act("sound");let moving=state.scene;if(sea.front.value+=sea.pace.value*dt,moving==="title"||moving==="result")sea.peel.value+=state.sweep*dt,demoRide(dt),moving==="title"&&((tapped("arrowup")||tapped("w"))&&choose((state.chosen+breaks.length-1)%breaks.length),(tapped("arrowdown")||tapped("s"))&&choose((state.chosen+1)%breaks.length)),(enter||jump)&&act("start");else if(moving==="lineup"){let away=place2.run*(1.25-.3*Math.min(1,lineup.tired));sea.peel.value=ride.x-away-plan.sweep*lineup.wait*.8+(lineup.gone??0),planned(place2,0,plan),sea.steep.value+=(plan.steep-sea.steep.value)*dt;let paddling=Math.max(0,lean());rider.paddling=Math.max(.15,lineup.arms);let now=lineup.step(dt,paddling);now==="caught"?lineup.gone=(lineup.gone??0)+plan.sweep*dt*Math.min(1,lineup.tired*1.4):lineup.gone=0,jump&&now==="caught"?(sea.peel.value=ride.x-ride.phase*-1*place2.run,standUp()):now==="pitched"?over("pitched",!0):now==="missed"&&(state.lost=(state.lost??0)+dt,state.lost>1.6&&(state.lost=0,cover(paddleOut)))}else{if(state.time+=dt,planned(place2,moving==="scored"?state.time%30:state.time,plan),state.sweep+=(plan.sweep-state.sweep)*Math.min(1,dt*2),sea.peel.value+=state.sweep*dt,sea.steep.value+=(plan.steep-sea.steep.value)*Math.min(1,dt*3),moving==="ride"){ride.ending=state.time>place2.ends,ride.step(dt,steer(),lean(),game.keys.has(" ")||(game.input.pad?.keys?.has?.(" ")??!1)),judge.step(dt);for(let e of ride.events)heard(e);ride.events.length=0}else state.after+=dt,moving==="leaving"&&leave(dt),state.after>(moving==="fell"?2.6:1.7)&&state.scene!=="scored"&&!state.next&&cover(showScore),moving==="scored"&&!state.next&&(jump||enter)&&cover(onward);for(let c of judge.calls)state.calls.push({id:state.called=(state.called??0)+1,text:c.name+(c.more?" "+c.more:"")+" +"+points(c.points),left:2.2}),state.calls.length>3&&state.calls.shift();judge.calls.length=0}for(let c of state.calls)c.left-=dt;state.calls.length&&state.calls[0].left<=0&&state.calls.shift(),state.breath+=((ride.covered&&ride.phase>1.1?1:0)-state.breath)*dt*2,spray.values.breathing.value=state.breath,spray.values.sweep.value=state.sweep,cam.carry=moving==="lineup"?0:state.sweep,sea.focus.value=moving==="fell"||moving==="scored"?sea.peel.value:ride.x,rider.draw(dt),wake.step(dt,ride);let wet=ride.mode==="ride"?Math.min(1,.55+Math.abs(ride.lift)/40):moving==="lineup"?.28:0;sea.craft.value.set(ride.position.x,ride.position.y,ride.position.z,wet),sea.bow.value.copy(ride.ahead),cam.draw(dt,state.scene==="title"||state.scene==="result"?gaze:state.scene==="lineup"?waiting:state.scene==="fell"||state.scene==="scored"?aftermath:null),fade(dt),listen(),show()}function leave(dt){ride.velocity.y-=9.8*dt,ride.position.addScaledVector(ride.velocity,dt),ride.position.z-=sea.pace.value*1.15*dt;let floor=wave.sea(ride.position.x,ride.position.z)+.05;ride.position.y<floor&&(ride.position.y=floor,ride.velocity.set(ride.velocity.x*.97,0,ride.velocity.z*.97)),ride.x=ride.position.x}function waiting(goal,look){let p=ride.position,over2=lineup.state==="missed"?ride.tall+2.4:1.2;return goal.set(p.x-4.4,Math.max(p.y+1.15,over2),p.z+4.6),look.set(p.x+1.4,p.y+.75,p.z-2.4),game.camera.aspect<.9?62:50}function aftermath(goal,look){let{high}=state.place,x=sea.peel.value;return goal.set(x+5,2.2+high*.8,sea.front.value+6.5+high*1.5),look.set(x-3-high,high*.42,sea.front.value+high*.3),game.camera.aspect<.9?62:48}function nextView(){cam.view=(cam.view+1)%3,cam.cut()}function heard(e){e.kind==="wipeout"?over(e.reason,!0):e.kind==="kickout"?(judge.add("Kick-out",.25),over("kickout",!1)):e.kind==="faded"?over("faded",!1):e.kind==="lip"?sound.play("carve",clamp9(e.speed/9,.3,1)):e.kind==="launch"?sound.play("carve",.7):e.kind==="land"&&(sound.play("splash",.7),cam.hit(.5))}function fade(dt){if(state.veiling){if(state.veil=Math.min(1,state.veil+dt*4.5),state.veil===1){let change=state.next;state.next=null,state.veiling=0,change?.()}}else state.veil=Math.max(0,state.veil-dt*2.4);let under=state.scene==="fell"?clamp9(1-Math.abs(state.after-.55)/.5,0,.75):0;hud.veil(Math.max(state.veil,under),under>state.veil?"#e6f1ee":"#0b2a33")}function listen(){let riding=ride.mode==="ride",close=clamp9(1-Math.abs(ride.phase-1)/4.5,.12,1),{tall}=ride;sound.loop("sea",.4),sound.loop("roar",clamp9(close*(.35+tall*.11)*(state.scene==="lineup"?.6:1),0,1)),sound.loop("tube",ride.covered?clamp9((ride.phase-.2)*.9,0,.9):0),sound.loop("board",riding?clamp9((ride.speed-4)/11+Math.abs(ride.lift)/60,0,.8):0),riding&&Math.abs(ride.lift)>17?(state.carving||sound.play("carve",clamp9(Math.abs(ride.lift)/34,.3,.9)),state.carving=!0):Math.abs(ride.lift)<11&&(state.carving=!1)}function prompt(){let{input}=game,stick=input.device==="gamepad"?"left stick":"stick";return state.scene==="lineup"?lineup.state==="missed"?"It went under you. Paddle earlier for the next one.":lineup.state==="caught"?input.device==="touch"?"Tap Stand up":input.nameOf("jump")+" to stand up":lineup.wait>3.9?"Here comes one.":input.device==="keys"?"Hold W to paddle":"Push the "+stick+" up to paddle":state.scene==="ride"&&ride.ending?"It is closing out. Turn up and leave over the top.":""}function hints(){if(state.hinted||state.scene!=="ride"||state.wave>2||state.time>16)return"";let{input}=game;return input.device==="touch"?"":input.device==="gamepad"?`Left: climb the wave
Right: drop down
Up: pump for speed
Down: stall for the tube
`+input.nameOf("jump")+" at the lip: air":`A: climb the wave
D: drop down
W: pump for speed
S: stall for the tube
Space at the lip: air
C: another camera`}let told=0;function show(){if(++told%2&&state.drawn===state.scene)return;state.drawn=state.scene;let{scene}=state,touch=game.input.device==="touch",pad=document.getElementById("pad");if(pad&&state.padded!==(scene==="lineup"||scene==="ride")){state.padded=scene==="lineup"||scene==="ride";for(let part of[pad,document.querySelector(".stick-zone")])part&&(part.style.visibility=state.padded?"visible":"hidden")}if(pad&&state.labelled!==scene){state.labelled=scene;let label=document.getElementById("jump");label&&(label.textContent=scene==="lineup"?"Stand up":"Jump")}if(scene==="title")hud.title(state);else if(scene==="result"){let table=standing(),place2=table.findIndex(r=>r.you);hud.result({head:["You win the heat","Second place","Third place"][place2],sub:state.place.name+(state.record?". "+points(totalOf(state.waves))+" is your best here.":". Your best here is "+points(state.best[state.place.id]??0)+"."),table})}else if(scene==="scored"){let moves=[...new Set(judge.moves)];hud.scored({why:reasons[state.reason]??"",score:judge.score,moves:moves.length?moves.join(", "):"Nothing to score yet.",judges:"Judges: "+state.judges.map(n=>n.toFixed(1)).join(", "),next:state.wave<wavesInAHeat?"Next wave":"See the result"})}else{let caught=scene==="lineup"&&lineup.state==="caught";hud.ride({wave:state.wave,need:needed(),riding:scene!=="lineup",score:judge.score,tube:scene==="ride"?ride.tube:0,calls:state.calls,prompt:prompt(),hint:hints(),touch,meter:caught?lineup.moment():void 0,now:caught&&lineup.moment()>.8})}}return{home(){state.scene="title",visit(state.chosen),demo()},frame,watch,pad(button){let{scene}=state;if(scene==="title"){if(button==="up")choose((state.chosen+breaks.length-1)%breaks.length);else if(button==="down")choose((state.chosen+1)%breaks.length);else if(button==="south")act("start");else return!1;return!0}if(scene==="result"&&button==="south")act("start");else if(scene==="result"&&button==="east")act("home");else if(scene==="scored"&&button==="south")act("next");else if(button==="north")nextView();else return!1;return!0}}}export{frameTiming,gamepad,start,update};
