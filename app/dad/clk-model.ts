import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { buildBody, type Groups, type MaterialKey } from "./clk-body";
import { buildDetails } from "./clk-details";
import { buildWheels } from "./clk-wheels";
import { CLK_DIMENSIONS, CLK_PAINTS, CLK_STANCE, type PaintId } from "./clk-spec";

// Assembles the CLK in spec coordinates (x aft from the bumper tip, y up, z to the car's left): analytic body
// (clk-body), lamps, grille and trim (clk-details), wheels and brakes (clk-wheels). Every part is merged into one
// mesh per material, so draw calls stay close to the material count.

export type ClkModel = {
  root: THREE.Group;
  body: THREE.Group;
  headlampAnchors: THREE.Vector3[];
  setPaint(id: PaintId): void;
  setLights(on: boolean): void;
};

function materials() {
  return {
    paint: new THREE.MeshPhysicalMaterial({ clearcoat: 1 }),
    glass: new THREE.MeshStandardMaterial({ color: "#0a1113", roughness: 0.03, metalness: 0, envMapIntensity: 1 }),
    glossBlack: new THREE.MeshStandardMaterial({ color: "#08090a", metalness: 0, roughness: 0.12, side: THREE.DoubleSide }),
    // Gloss black wheels (lip included): a dark base under a clear coat, not gunmetal metallic.
    // Lower env intensity: a flat wheel face mirrored the side floor pool as one grey sheet (silver wheels).
    wheel: new THREE.MeshPhysicalMaterial({ color: "#08090a", metalness: 0, roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.04, envMapIntensity: 0.55 }),
    chrome: new THREE.MeshStandardMaterial({ color: "#E8ECEF", metalness: 1, roughness: 0.08, side: THREE.DoubleSide }),
    // Headlamp reflector bowls: mid-grey chrome (a near-mirror showed zebra stripes; bright satin read as white eyes).
    reflector: new THREE.MeshStandardMaterial({ color: "#8f959c", metalness: 1, roughness: 0.3, envMapIntensity: 0.7, emissive: "#fff4e0", emissiveIntensity: 0, side: THREE.DoubleSide }),
    matte: new THREE.MeshStandardMaterial({ color: "#0a0a0b", roughness: 0.8, side: THREE.DoubleSide }),
    lensClear: new THREE.MeshStandardMaterial({ color: "#000000", roughness: 0.04, envMapIntensity: 0.3, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }),
    // Glossy red lens: it takes a sharp highlight, so it reads as glass rather than painted maroon.
    tailRed: new THREE.MeshPhysicalMaterial({ color: "#8c0a16", roughness: 0.08, envMapIntensity: 1.3, clearcoat: 1, clearcoatRoughness: 0.04, emissive: "#ff1a1a", emissiveIntensity: 0 }),
    // Clear bands over a chrome reflector: they mirror the studio instead of reading as flat white.
    // Drawn ahead of the lens it sits on, so the two never z-fight into torn band edges.
    tailClear: new THREE.MeshStandardMaterial({ color: "#d8dce0", metalness: 0.9, roughness: 0.18, emissive: "#ffe6dc", emissiveIntensity: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    // Off, a glass projector lens set in chrome (a matte black ball read as a pupil); the emissive carries the lit state.
    bulb: new THREE.MeshStandardMaterial({ color: "#70767c", emissive: "#fff6e2", emissiveIntensity: 0, roughness: 0.15, metalness: 0.6, side: THREE.DoubleSide }),
    fog: new THREE.MeshStandardMaterial({ color: "#45494d", emissive: "#fff2cf", emissiveIntensity: 0, roughness: 0.1, side: THREE.DoubleSide }),
    tyre: new THREE.MeshStandardMaterial({ color: "#0c0c0d", roughness: 0.85 }),
    // Satin black trim (rubbing-strip inserts, intake mesh): soft sheen, never a chrome-like line.
    satin: new THREE.MeshStandardMaterial({ color: "#0d0e0f", metalness: 0, roughness: 0.45, side: THREE.DoubleSide }),
    // Matte dark grey moulded insert (rear valance).
    insert: new THREE.MeshStandardMaterial({ color: "#1a1b1d", metalness: 0, roughness: 0.7, side: THREE.DoubleSide }),
    // Dark, so the wheel windows read open rather than filled with a bright disc.
    disc: new THREE.MeshStandardMaterial({ color: "#0e0f11", metalness: 0.6, roughness: 0.55 }),
    // Dark grey: a light caliper behind the windows was the brightest thing in the wheel and inverted spoke and window.
    caliper: new THREE.MeshStandardMaterial({ color: "#3a3d41", metalness: 0.5, roughness: 0.4 }),
  } satisfies Record<MaterialKey, THREE.Material>;
}

/** Merge position + normal only, indexing any non-indexed part. */
function merge(geometries: THREE.BufferGeometry[]) {
  const prepared = geometries.map((geometry) => {
    const clean = new THREE.BufferGeometry();
    clean.setAttribute("position", geometry.getAttribute("position"));
    if (!geometry.getAttribute("normal")) geometry.computeVertexNormals();
    clean.setAttribute("normal", geometry.getAttribute("normal"));
    const count = geometry.getAttribute("position").count;
    clean.setIndex(geometry.index ? Array.from(geometry.index.array) : Array.from({ length: count }, (_, i) => i));
    return clean;
  });
  const merged = mergeGeometries(prepared, false);
  geometries.forEach((geometry) => geometry.dispose());
  prepared.forEach((geometry) => geometry.dispose());
  return merged;
}

export function buildClk(): ClkModel {
  const library = materials();
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  const details = buildDetails();
  const bodyParts = buildBody(details.cuts);
  const finished = details.finish(bodyParts);
  const wheels = buildWheels();
  // Lowered springs: the body and everything on it sit lower; the wheels stay on the road.
  const drop = CLK_STANCE.drop;
  for (const source of [bodyParts.groups, finished.groups]) {
    for (const list of Object.values(source)) list?.forEach((geometry) => geometry.translate(0, -drop, 0));
  }
  for (const mesh of finished.meshes) mesh.position.y -= drop;
  for (const anchor of finished.headlampAnchors) anchor.y -= drop;

  const all: Groups = {};
  for (const source of [bodyParts.groups, finished.groups, wheels.groups]) {
    for (const [key, list] of Object.entries(source) as [MaterialKey, THREE.BufferGeometry[]][]) (all[key] ??= []).push(...list);
  }
  for (const [key, list] of Object.entries(all) as [MaterialKey, THREE.BufferGeometry[]][]) {
    if (!list.length) continue;
    const mesh = new THREE.Mesh(merge(list), library[key]);
    if (key === "lensClear") mesh.renderOrder = 2;
    body.add(mesh);
  }
  for (const mesh of finished.meshes) body.add(mesh);

  // Spec x runs aft and z to the left; turn the car so its nose points down +X with the wheelbase centred.
  root.rotation.y = Math.PI;
  root.position.x = CLK_DIMENSIONS.overhangFront + CLK_DIMENSIONS.wheelbase / 2;

  function setPaint(id: PaintId) {
    const spec = CLK_PAINTS.find((option) => option.id === id) ?? CLK_PAINTS[0];
    library.paint.color.set(spec.color);
    library.paint.metalness = spec.metalness;
    library.paint.roughness = spec.roughness;
    library.paint.clearcoatRoughness = spec.clearcoatRoughness;
  }

  function setLights(on: boolean) {
    library.bulb.emissiveIntensity = on ? 8 : 0;
    library.fog.emissiveIntensity = on ? 3 : 0;
    // The bowls glow faintly with the bulb so the lit state reads at three-quarter angles; the bulbs carry the light.
    library.reflector.emissiveIntensity = on ? 0.15 : 0;
    library.tailRed.emissiveIntensity = on ? 1.6 : 0;
    library.tailClear.emissiveIntensity = on ? 0.8 : 0;
    finished.setLights(on);
  }

  root.userData.textures = finished.textures;
  return { root, body, headlampAnchors: finished.headlampAnchors, setPaint, setLights };
}
