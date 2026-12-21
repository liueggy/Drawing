#version 140
in vec3 n;
uniform vec3 color;
out vec4 result;
void main() {
    vec3 N = normalize(n);
    vec3 light = normalize(vec3(-0.38, 0.78, 0.62));
    float diffuse = max(dot(N,light),0.);
    float spec = pow(max(dot(N,normalize(light+vec3(0,0,1))),0.),32.);
    float rim = pow(1.-abs(N.z), 4.);
    vec3 shade = color*(0.62+0.52*diffuse+0.12*N.y)+0.15*spec+0.09*rim;
    result = vec4(shade,1.);
}
