#version 140
in vec3 position;
in vec3 normal;
uniform mat4 projection;
uniform mat4 model;
out vec3 n;
void main() {
    gl_Position = projection * model * vec4(position, 1.);
    n = mat3(model) * normal;
}
