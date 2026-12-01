"use client";

import { useEffect, useRef } from "react";

type ThreeModule = typeof import("three");

/**
 * Animated 3D background: a black hole with a glowing accretion disk, matter spiralling in,
 * a photon ring, and a pulsar with rotating beams. Loaded only in the browser (three.js is
 * imported dynamically), so it adds nothing to server rendering. Falls back to a plain dark
 * background without WebGL, and renders a still frame for reduced-motion users.
 */
export function BlackHoleBackground() {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let cleanup: (() => void) | undefined;
    let cancelled = false;

    import("three")
      .then((THREE) => {
        if (cancelled) return;
        cleanup = mountScene(THREE, host, reduceMotion);
      })
      .catch(() => {
        // three.js failed to load: the dark fallback behind the host remains.
      });

    return () => {
      cancelled = true;
      cleanup?.();
    };
  }, []);

  return (
    <div ref={hostRef} aria-hidden="true" className="absolute inset-0 overflow-hidden bg-[radial-gradient(ellipse_at_50%_40%,#1e1b4b_0%,#05060f_60%,#000_100%)]" />
  );
}

function mountScene(THREE: ThreeModule, host: HTMLDivElement, reduceMotion: boolean): (() => void) | undefined {
  let renderer: import("three").WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
  } catch {
    return undefined; // no WebGL: keep the CSS fallback
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setClearColor(0x000000, 0);
  renderer.domElement.style.display = "block";
  renderer.domElement.style.width = "100%";
  renderer.domElement.style.height = "100%";
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 300);
  camera.position.set(0, 5, 16);

  const resize = () => {
    const w = Math.max(host.clientWidth, 1);
    const h = Math.max(host.clientHeight, 1);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  resize();
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(host);

  // Soft round sprite used for stars, glows and the pulsar halo.
  const glowCanvas = document.createElement("canvas");
  glowCanvas.width = 128;
  glowCanvas.height = 128;
  const ctx = glowCanvas.getContext("2d");
  if (ctx) {
    const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    gradient.addColorStop(0, "rgba(255,255,255,1)");
    gradient.addColorStop(0.2, "rgba(255,255,255,0.55)");
    gradient.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 128, 128);
  }
  const glowTexture = new THREE.CanvasTexture(glowCanvas);

  const disposables: { dispose: () => void }[] = [glowTexture];

  // Starfield on a large shell.
  const starCount = 2400;
  const starPositions = new Float32Array(starCount * 3);
  for (let i = 0; i < starCount; i++) {
    const radius = 60 + Math.random() * 90;
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);
    starPositions[i * 3] = radius * Math.sin(phi) * Math.cos(theta);
    starPositions[i * 3 + 1] = radius * Math.cos(phi);
    starPositions[i * 3 + 2] = radius * Math.sin(phi) * Math.sin(theta);
  }
  const starGeometry = new THREE.BufferGeometry();
  starGeometry.setAttribute("position", new THREE.BufferAttribute(starPositions, 3));
  const starMaterial = new THREE.PointsMaterial({
    color: 0xc7d2fe,
    size: 0.16,
    map: glowTexture,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
    sizeAttenuation: true,
  });
  scene.add(new THREE.Points(starGeometry, starMaterial));
  disposables.push(starGeometry, starMaterial);

  const blackHole = new THREE.Group();
  blackHole.rotation.x = 0.42;
  scene.add(blackHole);

  // Event horizon: a black sphere that hides everything behind it.
  const horizonGeometry = new THREE.SphereGeometry(1, 48, 48);
  const horizonMaterial = new THREE.MeshBasicMaterial({ color: 0x000000 });
  blackHole.add(new THREE.Mesh(horizonGeometry, horizonMaterial));
  disposables.push(horizonGeometry, horizonMaterial);

  // Photon ring: a thin bright torus just outside the horizon, plus a warm halo.
  const ringGeometry = new THREE.TorusGeometry(1.14, 0.028, 16, 180);
  const ringMaterial = new THREE.MeshBasicMaterial({ color: 0xffe2b0, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false });
  blackHole.add(new THREE.Mesh(ringGeometry, ringMaterial));
  const haloMaterial = new THREE.SpriteMaterial({ map: glowTexture, color: 0xff9f43, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false });
  const halo = new THREE.Sprite(haloMaterial);
  halo.scale.set(4.2, 4.2, 1);
  blackHole.add(halo);
  disposables.push(ringGeometry, ringMaterial, haloMaterial);

  // Accretion disk: particles on near-circular orbits, faster when closer in (Kepler-like).
  const diskCount = 9000;
  const diskPositions = new Float32Array(diskCount * 3);
  const diskColors = new Float32Array(diskCount * 3);
  const diskRadius = new Float32Array(diskCount);
  const diskAngle = new Float32Array(diskCount);
  const diskSpeed = new Float32Array(diskCount);
  const diskHeight = new Float32Array(diskCount);
  const hot = new THREE.Color(0xfff4e0);
  const warm = new THREE.Color(0xff9a3c);
  const cool = new THREE.Color(0x7c2d92);
  const tmp = new THREE.Color();
  for (let i = 0; i < diskCount; i++) {
    const r = 1.9 + Math.pow(Math.random(), 0.7) * 4.6;
    diskRadius[i] = r;
    diskAngle[i] = Math.random() * Math.PI * 2;
    diskSpeed[i] = 0.55 / Math.pow(r, 1.5);
    diskHeight[i] = (Math.random() - 0.5) * 0.12 * r;
    const t = (r - 1.9) / 4.6;
    tmp.copy(hot).lerp(warm, Math.min(t * 1.6, 1));
    if (t > 0.6) tmp.lerp(cool, (t - 0.6) / 0.4);
    const brightness = 0.6 + Math.random() * 0.6;
    diskColors[i * 3] = tmp.r * brightness;
    diskColors[i * 3 + 1] = tmp.g * brightness;
    diskColors[i * 3 + 2] = tmp.b * brightness;
  }
  const diskGeometry = new THREE.BufferGeometry();
  const diskPositionAttr = new THREE.BufferAttribute(diskPositions, 3);
  diskGeometry.setAttribute("position", diskPositionAttr);
  diskGeometry.setAttribute("color", new THREE.BufferAttribute(diskColors, 3));
  const diskMaterial = new THREE.PointsMaterial({
    size: 0.09,
    map: glowTexture,
    vertexColors: true,
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    sizeAttenuation: true,
  });
  blackHole.add(new THREE.Points(diskGeometry, diskMaterial));
  disposables.push(diskGeometry, diskMaterial);

  // Infalling matter: spirals inward and is recycled when it crosses the horizon.
  const infallCount = 1600;
  const infallPositions = new Float32Array(infallCount * 3);
  const infallRadius = new Float32Array(infallCount);
  const infallAngle = new Float32Array(infallCount);
  const infallColors = new Float32Array(infallCount * 3);
  const spawn = (i: number) => {
    infallRadius[i] = 7 + Math.random() * 6;
    infallAngle[i] = Math.random() * Math.PI * 2;
    const b = 0.7 + Math.random() * 0.5;
    infallColors[i * 3] = 1 * b;
    infallColors[i * 3 + 1] = 0.55 * b;
    infallColors[i * 3 + 2] = 0.2 * b;
  };
  for (let i = 0; i < infallCount; i++) spawn(i);
  const infallGeometry = new THREE.BufferGeometry();
  const infallPositionAttr = new THREE.BufferAttribute(infallPositions, 3);
  infallGeometry.setAttribute("position", infallPositionAttr);
  infallGeometry.setAttribute("color", new THREE.BufferAttribute(infallColors, 3));
  const infallMaterial = new THREE.PointsMaterial({
    size: 0.07,
    map: glowTexture,
    vertexColors: true,
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    sizeAttenuation: true,
  });
  blackHole.add(new THREE.Points(infallGeometry, infallMaterial));
  disposables.push(infallGeometry, infallMaterial);

  // Pulsar: a bright core, a halo, and two rotating beams far off to one side.
  const pulsar = new THREE.Group();
  pulsar.position.set(9, 11, -34);
  scene.add(pulsar);
  const coreGeometry = new THREE.SphereGeometry(0.32, 24, 24);
  const coreMaterial = new THREE.MeshBasicMaterial({ color: 0xe0f2fe });
  pulsar.add(new THREE.Mesh(coreGeometry, coreMaterial));
  const pulsarHaloMaterial = new THREE.SpriteMaterial({ map: glowTexture, color: 0x7dd3fc, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false });
  const pulsarHalo = new THREE.Sprite(pulsarHaloMaterial);
  pulsarHalo.scale.set(5, 5, 1);
  pulsar.add(pulsarHalo);
  const beamGeometry = new THREE.PlaneGeometry(0.22, 26);
  const beamMaterial = new THREE.MeshBasicMaterial({ color: 0x93c5fd, transparent: true, opacity: 0.32, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  const beams = new THREE.Group();
  beams.add(new THREE.Mesh(beamGeometry, beamMaterial));
  pulsar.add(beams);
  disposables.push(coreGeometry, coreMaterial, pulsarHaloMaterial, beamGeometry, beamMaterial);

  // Pointer parallax.
  let pointerX = 0;
  let pointerY = 0;
  const onPointer = (event: PointerEvent) => {
    const rect = host.getBoundingClientRect();
    pointerX = (event.clientX - rect.left) / rect.width - 0.5;
    pointerY = (event.clientY - rect.top) / rect.height - 0.5;
  };
  window.addEventListener("pointermove", onPointer, { passive: true });

  const updateDisk = (dt: number) => {
    for (let i = 0; i < diskCount; i++) {
      diskAngle[i] += diskSpeed[i] * dt;
      const r = diskRadius[i];
      diskPositions[i * 3] = Math.cos(diskAngle[i]) * r;
      diskPositions[i * 3 + 1] = diskHeight[i];
      diskPositions[i * 3 + 2] = Math.sin(diskAngle[i]) * r;
    }
    diskPositionAttr.needsUpdate = true;
  };

  const updateInfall = (dt: number) => {
    for (let i = 0; i < infallCount; i++) {
      const r = infallRadius[i];
      infallRadius[i] = r - dt * (0.9 + 2.4 / r);
      infallAngle[i] += dt * (0.8 / Math.pow(Math.max(r, 1.2), 1.5));
      if (infallRadius[i] < 1.15) spawn(i);
      const rr = infallRadius[i];
      infallPositions[i * 3] = Math.cos(infallAngle[i]) * rr;
      infallPositions[i * 3 + 1] = Math.sin(infallAngle[i] * 3) * 0.08 * rr;
      infallPositions[i * 3 + 2] = Math.sin(infallAngle[i]) * rr;
    }
    infallPositionAttr.needsUpdate = true;
  };

  let elapsed = 0;
  let lastFrame = performance.now();
  let frameId = 0;

  const render = (now: number) => {
    const dt = Math.min((now - lastFrame) / 1000, 0.05);
    lastFrame = now;
    if (!reduceMotion) elapsed += dt;

    updateDisk(reduceMotion ? 0 : dt);
    updateInfall(reduceMotion ? 0 : dt);

    // Slow orbit of the camera, leaning towards the pointer.
    const orbit = elapsed * 0.055;
    camera.position.x = Math.sin(orbit) * 16 + pointerX * 3;
    camera.position.z = Math.cos(orbit) * 16;
    camera.position.y = 5 - pointerY * 2.5;
    // Look slightly left of the black hole so it sits on the right, clear of the headline.
    camera.lookAt(-5.5, 0.4, 0);

    beams.rotation.z = elapsed * 1.6;
    pulsar.rotation.y = elapsed * 0.2;

    renderer.render(scene, camera);
    if (!reduceMotion) frameId = requestAnimationFrame(render);
  };

  if (reduceMotion) {
    render(performance.now());
  } else {
    frameId = requestAnimationFrame(render);
  }

  return () => {
    cancelAnimationFrame(frameId);
    resizeObserver.disconnect();
    window.removeEventListener("pointermove", onPointer);
    disposables.forEach((d) => d.dispose());
    renderer.dispose();
    renderer.forceContextLoss();
    renderer.domElement.remove();
  };
}
