import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

// ClipForge landing hero: a procedural 3D studio stage. Everything is built
// from geometry and materials in code — no .glb/.gltf/texture downloads.
// Charcoal/glass timeline tracks, an emerald playhead beam, a floating
// viewport frame and depth particles, with pointer parallax plus GSAP
// ScrollTrigger camera choreography over the first landing sections.

const ACCENT = '#3ecf8e';
const SURFACE_1 = '#202020';
const SURFACE_2 = '#262626';
const SURFACE_3 = '#2e2e2e';
const SURFACE_4 = '#383838';
const INK = '#f5f5f5';
const LANE_VIDEO = '#a7c8d8';
const LANE_TEXT = '#d9b1ff';
const LANE_AUDIO = '#9fd6a6';

const MOBILE_BREAKPOINT_PX = 768;
const PARTICLE_COUNT_DESKTOP = 900;
const PARTICLE_COUNT_MOBILE = 360;
const MAX_DPR = 2;
const CAMERA_FOV = 42;
const CAMERA_NEAR = 0.1;
const CAMERA_FAR = 60;

// Camera keyframes along scroll progress 0 → 1 (hero → next sections).
const CAM_A = new THREE.Vector3(0, 0.2, 8.4);
const CAM_B = new THREE.Vector3(2.3, 0.9, 6.2);
const CAM_C = new THREE.Vector3(-0.9, 2.4, 9.8);
const LOOK_A = new THREE.Vector3(-0.1, -0.1, 0);
const LOOK_B = new THREE.Vector3(0.3, 0.1, 0);
const LOOK_C = new THREE.Vector3(-0.2, -0.5, 0);

export interface HeroSceneHandle {
  pause: () => void;
  resume: () => void;
  dispose: () => void;
}

/** Rounded-rect outline used by every extruded slab in the stage. */
function roundedRectShape(width: number, height: number, radius: number): THREE.Shape {
  const w = width / 2;
  const h = height / 2;
  const r = Math.max(0.001, Math.min(radius, w, h));
  const shape = new THREE.Shape();
  shape.moveTo(-w + r, -h);
  shape.lineTo(w - r, -h);
  shape.quadraticCurveTo(w, -h, w, -h + r);
  shape.lineTo(w, h - r);
  shape.quadraticCurveTo(w, h, w - r, h);
  shape.lineTo(-w + r, h);
  shape.quadraticCurveTo(-w, h, -w, h - r);
  shape.lineTo(-w, -h + r);
  shape.quadraticCurveTo(-w, -h, -w + r, -h);
  return shape;
}

/** Soft-edged glass slab: rounded rect extruded with a small bevel. */
function slabGeometry(width: number, height: number, depth: number, radius: number): THREE.ExtrudeGeometry {
  const geometry = new THREE.ExtrudeGeometry(roundedRectShape(width, height, radius), {
    depth: Math.max(0.01, depth - 0.02),
    bevelEnabled: true,
    bevelThickness: 0.01,
    bevelSize: 0.01,
    bevelSegments: 2,
    curveSegments: 8,
    steps: 1,
  });
  geometry.center();
  return geometry;
}

/** Hollow rounded frame for the floating viewport. */
function frameGeometry(width: number, height: number, thickness: number, depth: number, radius: number): THREE.ExtrudeGeometry {
  const shape = roundedRectShape(width, height, radius);
  const hole = roundedRectShape(width - thickness * 2, height - thickness * 2, Math.max(0.02, radius - thickness));
  shape.holes.push(new THREE.Path(hole.getPoints(24)));
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.008,
    bevelSize: 0.008,
    bevelSegments: 2,
    curveSegments: 8,
    steps: 1,
  });
  geometry.center();
  return geometry;
}

/** Eased camera keyframe blend across three stops. */
function blendKeyframes(p: number, a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  const t = p <= 0.5 ? p * 2 : (p - 0.5) * 2;
  const eased = t * t * (3 - 2 * t);
  return p <= 0.5 ? out.lerpVectors(a, b, eased) : out.lerpVectors(b, c, eased);
}

function screenMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uAccent: { value: new THREE.Color(ACCENT) },
      uTop: { value: new THREE.Color(SURFACE_3) },
      uBottom: { value: new THREE.Color(SURFACE_1) },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      uniform float uTime;
      uniform vec3 uAccent;
      uniform vec3 uTop;
      uniform vec3 uBottom;
      void main() {
        vec3 col = mix(uBottom, uTop, smoothstep(0.0, 1.0, vUv.y));
        float horizon = exp(-pow((vUv.y - 0.42) * 6.0, 2.0));
        col += uAccent * horizon * 0.22;
        float scan = 0.5 + 0.5 * sin(vUv.y * 240.0 - uTime * 1.4);
        col += uAccent * scan * 0.012;
        vec2 cell = abs(fract(vUv * vec2(12.0, 7.0)) - 0.5);
        float grid = 1.0 - smoothstep(0.0, 0.035, min(cell.x, cell.y));
        col += vec3(0.09) * grid * 0.6;
        float vig = 1.0 - smoothstep(0.35, 0.95, distance(vUv, vec2(0.5)));
        col *= mix(0.7, 1.0, vig);
        gl_FragColor = vec4(col, 0.94);
      }
    `,
  });
}

function glowMaterial(color: string, opacity: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uOpacity: { value: opacity },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      uniform vec3 uColor;
      uniform float uOpacity;
      void main() {
        float falloff = pow(1.0 - clamp(abs(vUv.x - 0.5) * 2.0, 0.0, 1.0), 3.0);
        gl_FragColor = vec4(uColor, falloff * uOpacity);
      }
    `,
  });
}

function groundGlowMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uColor: { value: new THREE.Color(ACCENT) } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      uniform vec3 uColor;
      void main() {
        float d = clamp(length(vUv - 0.5) * 2.0, 0.0, 1.0);
        gl_FragColor = vec4(uColor, pow(1.0 - d, 3.0) * 0.28);
      }
    `,
  });
}

/**
 * Build the 3D studio stage onto `canvas`.
 * Returns null when WebGL is unavailable — the caller keeps its static backdrop.
 */
export function createHeroScene(canvas: HTMLCanvasElement): HeroSceneHandle | null {
  const host: HTMLElement = canvas.parentElement ?? canvas;

  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
  } catch {
    return null; // WebGL unavailable — caller renders the static fallback
  }

  const width = Math.max(1, host.clientWidth);
  const height = Math.max(1, host.clientHeight);
  const isMobile =
    host.clientWidth < MOBILE_BREAKPOINT_PX ||
    window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT_PX - 1}px)`).matches;

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_DPR));
  renderer.setSize(width, height, false);
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(CAMERA_FOV, width / height, CAMERA_NEAR, CAMERA_FAR);
  camera.position.copy(CAM_A);
  camera.lookAt(LOOK_A);

  // Procedural studio reflections (no texture downloads). Optional: a driver
  // that cannot render the PMREM pass simply loses the reflections.
  let environmentTexture: THREE.Texture | null = null;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const roomEnvironment = new RoomEnvironment();
  try {
    environmentTexture = pmrem.fromScene(roomEnvironment, 0.04).texture;
  } catch {
    environmentTexture = null;
  }
  roomEnvironment.dispose();
  pmrem.dispose();
  scene.environment = environmentTexture;
  scene.environmentIntensity = 0.35;

  const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  let reducedMotion = motionQuery.matches;

  // ── Lighting ───────────────────────────────────────────────────────────────
  const hemisphere = new THREE.HemisphereLight(0x4a4a4a, 0x101010, 1.4);
  scene.add(hemisphere);
  const keyLight = new THREE.DirectionalLight(0xf5f5f5, 2.4);
  keyLight.position.set(3, 5, 6);
  scene.add(keyLight);
  const rimLight = new THREE.DirectionalLight(0x3ecf8e, 1.1);
  rimLight.position.set(-4, -2, 3);
  scene.add(rimLight);

  // ── Stage root ─────────────────────────────────────────────────────────────
  const stage = new THREE.Group();
  stage.position.set(0.35, -0.1, 0);
  scene.add(stage);

  // ── Timeline tracks ────────────────────────────────────────────────────────
  const trackMaterial = new THREE.MeshStandardMaterial({
    color: new THREE.Color(SURFACE_2),
    emissive: new THREE.Color(SURFACE_4),
    emissiveIntensity: 0.12,
    roughness: 0.32,
    metalness: 0.55,
    transparent: true,
    opacity: 0.94,
  });

  const laneMaterial = (color: string) => new THREE.MeshStandardMaterial({
    color: new THREE.Color(color),
    emissive: new THREE.Color(color),
    emissiveIntensity: 0.15,
    roughness: 0.35,
    metalness: 0.2,
    transparent: true,
    opacity: 0.55,
  });
  const laneMaterials = {
    video: laneMaterial(LANE_VIDEO),
    text: laneMaterial(LANE_TEXT),
    audio: laneMaterial(LANE_AUDIO),
  };

  const trackGeometry = slabGeometry(5.6, 0.5, 0.16, 0.1);
  const clipHeight = 0.26;
  const clipDepth = 0.07;

  interface TrackSpec {
    y: number;
    z: number;
    material: THREE.MeshStandardMaterial;
    clips: Array<[x: number, width: number]>;
  }
  const trackSpecs: TrackSpec[] = [
    {
      y: 0,
      z: 0.12,
      material: laneMaterials.video,
      clips: [[-2.0, 1.0], [-0.8, 0.8], [0.2, 1.2], [1.7, 0.7]],
    },
    {
      y: -0.62,
      z: 0,
      material: laneMaterials.text,
      clips: [[-1.1, 0.9], [0.4, 0.7]],
    },
    {
      y: -1.24,
      z: -0.12,
      material: laneMaterials.audio,
      clips: [[-2.1, 1.4], [-0.4, 1.0], [1.0, 0.9]],
    },
  ];

  const trackLayers: Array<{ group: THREE.Group; baseY: number; baseZ: number }> = [];
  trackSpecs.forEach((spec) => {
    const group = new THREE.Group();
    group.position.set(0, spec.y, spec.z);
    stage.add(group);
    trackLayers.push({ group, baseY: spec.y, baseZ: spec.z });

    const track = new THREE.Mesh(trackGeometry, trackMaterial);
    group.add(track);

    spec.clips.forEach(([x, clipWidth]) => {
      const clip = new THREE.Mesh(
        slabGeometry(clipWidth, clipHeight, clipDepth, 0.05),
        spec.material,
      );
      clip.position.set(x, 0, 0.1);
      group.add(clip);
    });
  });

  // Ruler ticks above the top track.
  const rulerPoints: THREE.Vector3[] = [
    new THREE.Vector3(-2.8, 0.36, 0.06),
    new THREE.Vector3(2.8, 0.36, 0.06),
  ];
  for (let i = 0; i <= 18; i += 1) {
    const x = -2.7 + i * 0.3;
    rulerPoints.push(
      new THREE.Vector3(x, 0.36, 0.06),
      new THREE.Vector3(x, i % 3 === 0 ? 0.47 : 0.41, 0.06),
    );
  }
  const rulerGeometry = new THREE.BufferGeometry().setFromPoints(rulerPoints);
  const rulerMaterial = new THREE.LineBasicMaterial({ color: new THREE.Color(SURFACE_4), transparent: true, opacity: 0.75 });
  trackLayers[0].group.add(new THREE.LineSegments(rulerGeometry, rulerMaterial));

  // ── Playhead beam ──────────────────────────────────────────────────────────
  const accentMaterial = new THREE.MeshBasicMaterial({ color: new THREE.Color(ACCENT), toneMapped: false });
  const playhead = new THREE.Group();
  playhead.position.set(0.3, -0.62, 0.5);
  stage.add(playhead);

  const beam = new THREE.Mesh(new THREE.BoxGeometry(0.026, 2.0, 0.06), accentMaterial);
  playhead.add(beam);
  const beamCap = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.05, 0.08), accentMaterial);
  beamCap.position.y = 1.0;
  playhead.add(beamCap);

  const playheadGlow = new THREE.Mesh(
    new THREE.PlaneGeometry(1.1, 2.4),
    glowMaterial(ACCENT, 0.5),
  );
  playheadGlow.position.z = 0.04;
  playhead.add(playheadGlow);

  const playLight = new THREE.PointLight(0x3ecf8e, 10, 6, 2);
  playLight.position.set(0, 0, 0.5);
  playhead.add(playLight);

  // ── Floating viewport frame ────────────────────────────────────────────────
  const viewport = new THREE.Group();
  viewport.position.set(0.5, 1.75, -0.6);
  viewport.rotation.set(-0.04, -0.14, 0.02);
  stage.add(viewport);

  const frameMaterial = new THREE.MeshStandardMaterial({
    color: new THREE.Color(SURFACE_4),
    roughness: 0.25,
    metalness: 0.8,
  });
  viewport.add(new THREE.Mesh(frameGeometry(3.6, 2.05, 0.09, 0.12, 0.18), frameMaterial));

  const screenShader = screenMaterial();
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(3.42, 1.87), screenShader);
  screen.position.z = 0.02;
  viewport.add(screen);

  const tickGeometry = new THREE.BoxGeometry(0.18, 0.025, 0.02);
  [[-1.62, 0.86], [1.62, 0.86], [-1.62, -0.86], [1.62, -0.86]].forEach(([x, y]) => {
    const tick = new THREE.Mesh(tickGeometry, accentMaterial);
    tick.position.set(x, y, 0.08);
    viewport.add(tick);
  });
  const liveDot = new THREE.Mesh(new THREE.SphereGeometry(0.035, 12, 8), accentMaterial);
  liveDot.position.set(-1.55, 0.78, 0.08);
  viewport.add(liveDot);

  // ── Ground glow ────────────────────────────────────────────────────────────
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(8, 4), groundGlowMaterial());
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -1.85;
  stage.add(ground);

  // ── Depth particles ────────────────────────────────────────────────────────
  const particleCount = isMobile ? PARTICLE_COUNT_MOBILE : PARTICLE_COUNT_DESKTOP;
  const particlePositions = new Float32Array(particleCount * 3);
  for (let i = 0; i < particleCount; i += 1) {
    particlePositions[i * 3] = (Math.random() - 0.5) * 11;
    particlePositions[i * 3 + 1] = (Math.random() - 0.5) * 5.6;
    particlePositions[i * 3 + 2] = (Math.random() - 0.5) * 5.5;
  }
  const particleGeometry = new THREE.BufferGeometry();
  particleGeometry.setAttribute('position', new THREE.BufferAttribute(particlePositions, 3));
  const particleMaterial = new THREE.PointsMaterial({
    color: new THREE.Color(ACCENT),
    size: 0.035,
    transparent: true,
    opacity: 0.5,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    sizeAttenuation: true,
  });
  const particles = new THREE.Points(particleGeometry, particleMaterial);
  scene.add(particles);

  // A second, sparser layer of ink particles for depth contrast.
  const inkCount = Math.round(particleCount * 0.3);
  const inkPositions = new Float32Array(inkCount * 3);
  for (let i = 0; i < inkCount; i += 1) {
    inkPositions[i * 3] = (Math.random() - 0.5) * 10;
    inkPositions[i * 3 + 1] = (Math.random() - 0.5) * 5;
    inkPositions[i * 3 + 2] = (Math.random() - 0.5) * 4 - 1;
  }
  const inkGeometry = new THREE.BufferGeometry();
  inkGeometry.setAttribute('position', new THREE.BufferAttribute(inkPositions, 3));
  const inkMaterial = new THREE.PointsMaterial({
    color: new THREE.Color(INK),
    size: 0.018,
    transparent: true,
    opacity: 0.28,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    sizeAttenuation: true,
  });
  const inkParticles = new THREE.Points(inkGeometry, inkMaterial);
  scene.add(inkParticles);

  // ── State ──────────────────────────────────────────────────────────────────
  const pointer = new THREE.Vector2();
  const pointerSmooth = new THREE.Vector2();
  const cameraPosition = new THREE.Vector3();
  const lookTarget = new THREE.Vector3();
  let progressTarget = 0;
  let progressSmooth = 0;
  let elapsed = 0;
  let lastFrame = 0;
  let raf: number | null = null;
  let running = false;
  let userPaused = false;
  let visible = true;
  let destroyed = false;

  const update = (dt: number, time: number) => {
    progressSmooth += (progressTarget - progressSmooth) * Math.min(1, dt * 4);
    const p = progressSmooth;
    pointerSmooth.x += (pointer.x - pointerSmooth.x) * Math.min(1, dt * 3);
    pointerSmooth.y += (pointer.y - pointerSmooth.y) * Math.min(1, dt * 3);

    stage.rotation.y = -0.16 + p * 0.22 + pointerSmooth.x * 0.12;
    stage.rotation.x = pointerSmooth.y * 0.05;
    stage.position.y = -0.1 + Math.sin(time * 0.5) * 0.05;

    trackLayers.forEach((layer) => {
      layer.group.position.y = layer.baseY * (1 + p * 0.28);
      layer.group.position.z = layer.baseZ + p * 0.12;
    });

    viewport.position.y = 1.75 + Math.sin(time * 0.7 + 0.8) * 0.06;
    viewport.rotation.z = 0.02 + Math.sin(time * 0.35) * 0.012;

    playhead.position.x = Math.sin(time * 0.4) * 1.9 + p * 0.6;
    playheadGlow.scale.x = 1 + Math.sin(time * 1.7) * 0.07;
    screenShader.uniforms.uTime.value = time;

    particles.rotation.y = time * 0.02;
    particles.position.y = Math.sin(time * 0.3) * 0.06;
    inkParticles.rotation.y = -time * 0.014;

    blendKeyframes(p, CAM_A, CAM_B, CAM_C, cameraPosition);
    cameraPosition.x += pointerSmooth.x * 0.35;
    cameraPosition.y -= pointerSmooth.y * 0.22;
    camera.position.copy(cameraPosition);
    blendKeyframes(p, LOOK_A, LOOK_B, LOOK_C, lookTarget);
    lookTarget.x += pointerSmooth.x * 0.18;
    camera.lookAt(lookTarget);
  };

  const renderFrame = (now: number) => {
    if (!running) return;
    const dt = Math.min(0.05, Math.max(0, (now - lastFrame) / 1000));
    lastFrame = now;
    elapsed += dt;
    update(dt, elapsed);
    renderer.render(scene, camera);
    raf = window.requestAnimationFrame(renderFrame);
  };

  const renderStatic = () => {
    update(0, elapsed);
    renderer.render(scene, camera);
  };

  const start = () => {
    if (running || userPaused || reducedMotion || destroyed) return;
    if (document.hidden || !visible) return;
    running = true;
    lastFrame = performance.now();
    raf = window.requestAnimationFrame(renderFrame);
  };

  const stop = () => {
    running = false;
    if (raf !== null) {
      window.cancelAnimationFrame(raf);
      raf = null;
    }
  };

  const onResize = () => {
    const w = Math.max(1, host.clientWidth);
    const h = Math.max(1, host.clientHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_DPR));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    if (reducedMotion || !running) renderStatic();
  };

  const onPointerMove = (event: PointerEvent) => {
    if (reducedMotion) return;
    const rect = host.getBoundingClientRect();
    const inside =
      event.clientX >= rect.left && event.clientX <= rect.right &&
      event.clientY >= rect.top && event.clientY <= rect.bottom;
    if (!inside) {
      pointer.set(0, 0);
      return;
    }
    pointer.x = ((event.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    pointer.y = ((event.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1;
  };

  const onVisibilityChange = () => {
    if (document.hidden) stop();
    else start();
  };

  const onContextLost = (event: Event) => {
    event.preventDefault();
    stop();
  };
  const onContextRestored = () => {
    if (!userPaused) start();
  };

  // Live OS setting: stop or resume the loop, scroll choreography and parallax.
  const onMotionChange = (event: MediaQueryListEvent) => {
    reducedMotion = event.matches;
    if (reducedMotion) {
      stop();
      teardownScroll();
      pointer.set(0, 0);
      pointerSmooth.set(0, 0);
      renderStatic();
    } else {
      setupScroll();
      start();
    }
  };

  // ── Scroll choreography (landing only) ─────────────────────────────────────
  let scrollTrigger: ScrollTrigger | null = null;
  const landing = host.closest('main.landing') as HTMLElement | null;
  const setupScroll = () => {
    if (scrollTrigger || reducedMotion || !landing) return;
    gsap.registerPlugin(ScrollTrigger);
    scrollTrigger = ScrollTrigger.create({
      trigger: landing,
      start: 'top top',
      end: '+=180%',
      onUpdate: (self) => {
        progressTarget = self.progress;
      },
    });
  };
  const teardownScroll = () => {
    scrollTrigger?.kill();
    scrollTrigger = null;
  };
  setupScroll();

  // ── Observers & listeners ──────────────────────────────────────────────────
  const resizeObserver =
    typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onResize) : null;
  if (resizeObserver) resizeObserver.observe(host);
  else window.addEventListener('resize', onResize);

  const intersectionObserver =
    typeof IntersectionObserver !== 'undefined'
      ? new IntersectionObserver(
          (entries) => {
            visible = entries.some((entry) => entry.isIntersecting);
            if (visible) start();
            else stop();
          },
          { threshold: 0 },
        )
      : null;
  intersectionObserver?.observe(host);

  document.addEventListener('visibilitychange', onVisibilityChange);
  motionQuery.addEventListener('change', onMotionChange);
  window.addEventListener('pointermove', onPointerMove, { passive: true });
  canvas.addEventListener('webglcontextlost', onContextLost);
  canvas.addEventListener('webglcontextrestored', onContextRestored);

  if (reducedMotion) renderStatic();
  else start();

  return {
    pause: () => {
      userPaused = true;
      stop();
    },
    resume: () => {
      userPaused = false;
      start();
    },
    dispose: () => {
      destroyed = true;
      stop();
      teardownScroll();
      motionQuery.removeEventListener('change', onMotionChange);
      intersectionObserver?.disconnect();
      resizeObserver?.disconnect();
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);

      const geometries = new Set<THREE.BufferGeometry>();
      const materials = new Set<THREE.Material>();
      scene.traverse((object) => {
        const node = object as unknown as {
          geometry?: THREE.BufferGeometry;
          material?: THREE.Material | THREE.Material[];
        };
        if (node.geometry) geometries.add(node.geometry);
        if (Array.isArray(node.material)) node.material.forEach((m) => materials.add(m));
        else if (node.material) materials.add(node.material);
      });
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      scene.environment = null;
      environmentTexture?.dispose();
      scene.clear();
      renderer.dispose();
    },
  };
}
