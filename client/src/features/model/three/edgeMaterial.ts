import * as THREE from "three";

/**
 * Line material for the steel outlines. Each vertex carries `edgeScale`, the size in feet of the steel
 * it outlines; the line fades out as that size shrinks to a few pixels on screen. Without this, a
 * distant 2-inch joist chord drawn with 1-pixel lines reads as a solid black bar.
 */
export class EdgeMaterial extends THREE.ShaderMaterial {
  constructor() {
    super({
      transparent: true,
      depthWrite: false,
      uniforms: {
        color: { value: new THREE.Color(0x1c232a) },
        opacity: { value: 0.5 },
        // Screen pixels covered by one foot at one foot of depth: half the viewport height / tan(fov / 2).
        pixelsPerFoot: { value: 800 },
        fadeFrom: { value: 3 },
        fadeTo: { value: 12 },
      },
      vertexShader: /* glsl */ `
        attribute float edgeScale;
        uniform float pixelsPerFoot;
        uniform float fadeFrom;
        uniform float fadeTo;
        varying float vFade;
        void main() {
          vec4 view = modelViewMatrix * vec4(position, 1.0);
          float pixels = edgeScale * pixelsPerFoot / max(0.001, -view.z);
          vFade = smoothstep(fadeFrom, fadeTo, pixels);
          gl_Position = projectionMatrix * view;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 color;
        uniform float opacity;
        varying float vFade;
        void main() {
          float alpha = opacity * vFade;
          if (alpha < 0.01) discard;
          gl_FragColor = vec4(color, alpha);
          #include <colorspace_fragment>
        }
      `,
    });
  }
  get color(): THREE.Color {
    return this.uniforms.color.value;
  }
  setOpacity(value: number) {
    this.uniforms.opacity.value = value;
  }
  /** Call when the viewport height or field of view changes. */
  setViewport(heightPixels: number, fovDegrees: number) {
    this.uniforms.pixelsPerFoot.value =
      heightPixels / 2 / Math.tan(THREE.MathUtils.degToRad(fovDegrees) / 2);
  }
}
