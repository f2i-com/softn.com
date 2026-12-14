import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { archiveScene, createProject, createWeather, Game, validateProject, weatherPresets,
  type WeatherSettings } from '../src';

type Cloud=THREE.Points<THREE.BufferGeometry,THREE.ShaderMaterial>;
const cloud=(game:Game,kind:string)=>game.scene.getObjectByName('Weather · '+kind) as Cloud;

describe('dynamic weather',()=>{
  it('round trips every preset, gusts, custom wind and repeating transitions',()=>{
    for(const preset of weatherPresets) {
      const weather:WeatherSettings={...createWeather(preset),cycle:{target:'Dawn',hold:10,fade:5}};
      const {scene}=archiveScene({...createProject(),weather});
      expect(validateProject(JSON.parse(JSON.stringify(scene))).weather).toEqual(weather);
    }
    const storm=createWeather('Storm');
    storm.wind[0]=0;
    expect(createWeather('Storm').wind[0]).not.toBe(0);
  });

  it('rejects malformed weather without disrupting a running transition',()=>{
    const game=new Game({...createProject(),weather:createWeather('Rain')});
    try{
      expect(game.setWeather('Snow',5)).toBe(true);
      game.updateEffects(2);
      const before=game.weatherState();
      for(const invalid of [
        {preset:'Missing'},{seed:-1},{seed:1.5},{fogColor:'white'},{sunColor:'#abc'},{skyColor:123456},
        {sunlight:4.1},{fill:NaN},{elevation:91},{azimuth:-365},{gusts:-1},{fogDensity:-.01},
        {rain:1.1},{snow:Infinity},{wind:[0,0]},{wind:[0,-21,0]},{wind:new Array(3)},
        {cycle:null},{cycle:{target:'Mist',hold:1,fade:0}},{cycle:{target:'Bogus',hold:1,fade:1}},
      ]){
        expect(()=>validateProject({...createProject(),weather:invalid})).toThrow(/weather/i);
        expect(game.setWeather(invalid as WeatherSettings,2)).toBe(false);
      }
      expect(game.setWeather('Clear',-1)).toBe(false);
      expect(game.weatherState()).toEqual(before);
    }finally{game.dispose();}
  });

  it('crossfades both GPU fields and turns the sun by the shorter arc',()=>{
    const weather:WeatherSettings={preset:'Rain',rain:1,gusts:0,wind:[2,0,-2],sunlight:1,azimuth:170,
      skyColor:'#000000',sunColor:'#000000',fogDensity:.03};
    const game=new Game({...createProject(),weather,sun:4});
    try{
      game.setWeather({preset:'Snow',snow:1,gusts:0,wind:[-4,0,4],skyColor:'#ffffff',
        sunlight:.5,sunColor:'#ffffff',azimuth:-170,fogDensity:.07},4);
      game.updateEffects(2);
      expect(game.weatherState()).toMatchObject({rain:.5,snow:.5,progress:.5,wind:[-1,0,1],transitioning:true});
      expect(cloud(game,'Rain').visible).toBe(true);
      expect(cloud(game,'Snow').visible).toBe(true);
      expect(game.particleCount).toBe(24576+12288);
      expect(game.sun.position.x).toBeCloseTo(0);
      expect(game.sun.position.z).toBeLessThan(0);
      expect(game.sun.color.r).toBeCloseTo(.5);
      expect(game.sun.intensity).toBeCloseTo(3);
      expect((game.scene.background as THREE.Color).g).toBeCloseTo(.5);
      expect((game.scene.fog as THREE.FogExp2).density).toBeCloseTo(.05);
      const drift=cloud(game,'Snow').material.uniforms.translation.value.clone();
      game.setWeather('Dawn',2);
      expect(game.weatherState()).toMatchObject({rain:.5,snow:.5});
      expect(cloud(game,'Snow').material.uniforms.translation.value).toEqual(drift);
      game.updateEffects(4);
      expect(game.particleCount).toBe(0);
      expect(game.weatherState().transitioning).toBe(false);
    }finally{game.dispose();}
  });

  it('does not depend on the frame rate when seeking a looping forecast',()=>{
    const game=new Game({...createProject(),weather:{...createWeather('Rain'),seed:42,
      cycle:{target:'Snow',hold:2,fade:4}}});
    try{
      game.updateEffects(4);
      expect(game.weatherState()).toMatchObject({progress:.5,transitioning:true});
      const material=cloud(game,'Rain').material;
      expect(material.uniforms.weatherSeed.value).toBe(42);
      game.updateEffects(7);
      expect(game.weatherState()).toMatchObject({progress:1,transitioning:false});
      expect(game.weatherState().rain).toBe(0);
      game.updateEffects(10);
      expect(game.weatherState().progress).toBeCloseTo(.5);
      game.updateEffects(40);
      const drift=material.uniforms.translation.value.clone();
      const conditions=game.weatherState();
      game.restart();
      for(let i=0;i<400;i++)game.step(.1);
      expect(game.weatherState().progress).toBeCloseTo(conditions.progress);
      expect(material.uniforms.translation.value.distanceTo(drift)).toBeLessThan(1e-6);
      expect(cloud(game,'Rain').material).toBe(material);
    }finally{game.dispose();}
  });

  it('restores authored light, background and fog on clear, resets on restart and frees GPU resources',()=>{
    const p=createProject();
    p.sun=0;
    p.weather=createWeather('Storm');
    p.fog={color:'#ffcc00',density:.04};
    const game=new Game(p);
    const draw=cloud(game,'Rain');
    const dispose=vi.spyOn(draw.geometry,'dispose');
    try{
      expect(game.sun.visible).toBe(false);
      game.setWeather(null,1);
      game.updateEffects(1);
      expect(game.weatherState().enabled).toBe(false);
      expect(game.particleCount).toBe(0);
      expect((game.scene.background as THREE.Color).getHexString()).toBe(p.background.slice(1));
      expect((game.scene.fog as THREE.FogExp2).color.getHexString()).toBe('ffcc00');
      expect(game.sun.position.toArray()).toEqual([-6,10,5]);
      game.restart();
      expect(game.weatherState()).toMatchObject({enabled:true,preset:'Storm',rain:1});
      expect(game.particleCount).toBeGreaterThan(0);
      game.sync(createProject());
      expect(game.scene.fog).toBeNull();
      expect(game.particleCount).toBe(0);
    }finally{game.dispose();}
    expect(dispose).toHaveBeenCalledOnce();
  });
});
