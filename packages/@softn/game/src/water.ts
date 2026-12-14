// Each group of coplanar tiles shares a reflection and a world-space wave field.
export const waterVertex = `
varying vec3 world;
varying vec3 surface;
varying vec3 planeUp;
void main(){
  vec4 p = modelMatrix * vec4(position,1.);
  world = p.xyz;
  surface = normalize((vec4(normalMatrix * normal,0.) * viewMatrix).xyz);
  planeUp = normalize((vec4(normalMatrix[1],0.) * viewMatrix).xyz);
  gl_Position = projectionMatrix * viewMatrix * p;
}`;
export const waterFragment = `
uniform sampler2D softnMirror, softnSceneColor;
uniform mat4 softnMirrorVP;
uniform vec2 softnViewport;
uniform float softnMirrorReady, softnSceneReady;
uniform vec3 pigment, accent;
uniform float time, strength, reflectivity, clarity;
varying vec3 world;
varying vec3 surface;
varying vec3 planeUp;

void main(){
  vec3 up=normalize(planeUp);
  vec3 right=normalize(cross(up,abs(up.z)<.95 ? vec3(0.,0.,1.) : vec3(1.,0.,0.)));
  vec3 forward=cross(right,up);
  vec2 p = vec2(dot(world,right),dot(world,forward));
  float a = dot(p,vec2(2.4,4.2)) + time*1.7;
  float b = dot(p,vec2(-2.7,1.8)) - time*1.3;
  float c = dot(p,vec2(1.8,9.3)) + sin(b) + time;
  vec2 wave = vec2(.55*cos(a)-.54*cos(b)+.13*cos(c),.7*cos(a)+.25*cos(b)+.45*cos(c))*strength;
  vec3 N = normalize(surface+(right*wave.x+forward*wave.y)*.094);
  vec3 V = normalize(cameraPosition-world);
  float rim = pow(1.-clamp(dot(N,V),0.,1.),4.);
  vec2 screen = gl_FragCoord.xy/softnViewport;
  vec3 bottom = texture2D(softnSceneColor,clamp(screen-wave*.009,.001,.999)).rgb;
  vec4 q = softnMirrorVP*vec4(world,1.);
  vec2 uv = q.xy/max(.001,q.w)+wave*.014;
  vec3 reflected = texture2D(softnMirror,clamp(uv,.001,.999)).rgb;
  vec3 paint = mix(pigment,accent,.09+.09*sin(a)*cos(c)+.16*rim);
  vec3 pool = mix(paint,bottom,clarity*softnSceneReady);
  float top = smoothstep(.6,.98,dot(surface,up));
  float ready = softnMirrorReady * top;
  float shine = mix(reflectivity,1.,rim)*ready;
  vec3 water = mix(pool,reflected,shine);
  float sparkle = pow(max(0.,dot(reflect(-V,N),normalize(vec3(.42,.46,-.82)))),180.);
  water += accent * (sparkle*.58+strength*.24*smoothstep(1.76,2.,cos(c)+cos(a)))*top;
  gl_FragColor = vec4(water,1.);
  #include <colorspace_fragment>
}`;
