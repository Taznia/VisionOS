import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import { Minus, Plus } from "lucide-react";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { STUDIO_TRACKING_TIMEOUT_MS, StudioGesture } from "../studioGestures";
import type { RefObject } from "react";
import type { GrabCount } from "../studioGestures";
import type { WorkspaceHand } from "../handTracking";
import type { TransformReadout } from "../types";

const INITIAL_ROTATION = { x: -0.32, y: 0.42, z: 0 };
const CAMERA_POSITION: [number, number, number] = [0, 2.3, 6.9];
const CAMERA_OPTIONS = { position: CAMERA_POSITION, fov: 40 };
const VIEW_TARGET: [number, number, number] = [0, 0, 0];
const MIN_SCALE = 0.4;
const MAX_SCALE = 2.5;

export const OBJECTS = {
  cube: { name: "Cube", x: -0.95, color: "#bba8ff" },
  sphere: { name: "Sphere", x: 0.95, color: "#70ecd3" }
};
export type ObjectId = keyof typeof OBJECTS;

function defaultTransform(object: ObjectId) {
  return { position: { x: OBJECTS[object].x, y: -0.1 }, rotation: { ...INITIAL_ROTATION }, scale: 1 };
}

type Targets = Record<ObjectId, ReturnType<typeof defaultTransform>>;

function StudioFraming() {
  const { camera, size } = useThree();
  useEffect(() => {
    if (!(camera instanceof THREE.PerspectiveCamera) || !size.width || !size.height) return;
    const aspect = size.width / size.height;
    const portraitFov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(22)) / aspect));
    camera.fov = Math.max(40, portraitFov);
    camera.updateProjectionMatrix();
  }, [camera, size.height, size.width]);
  return null;
}

function SpatialObject({ object, selected, targets, onSelect, onTransform }: {
  object: ObjectId;
  selected: boolean;
  targets: RefObject<Targets>;
  onSelect: (object: ObjectId) => void;
  onTransform?: (readout: TransformReadout) => void;
}) {
  const group = useRef<THREE.Group>(null);
  const { x: initialX, color } = OBJECTS[object];
  const lastReport = useRef(0);
  const lastReadout = useRef<TransformReadout | null>(null);
  const onTransformRef = useRef(onTransform);
  onTransformRef.current = onTransform;
  const orientation = useMemo(() => ({ euler: new THREE.Euler(), quaternion: new THREE.Quaternion() }), []);

  const geometry = useMemo(() => object === "cube"
    ? new THREE.BoxGeometry(1.15, 1.15, 1.15)
    : new THREE.IcosahedronGeometry(0.78, 1), [object]);
  const edges = useMemo(() => new THREE.EdgesGeometry(geometry), [geometry]);
  useEffect(() => () => {
    geometry.dispose();
    edges.dispose();
  }, [edges, geometry]);

  useEffect(() => {
    lastReadout.current = null;
  }, [selected]);

  useFrame((state, frameDelta) => {
    const node = group.current;
    if (!node) return;
    const { scale, rotation, position } = targets.current[object];
    const delta = Math.min(frameDelta, 0.1);
    const travel = Math.hypot(position.x - node.position.x, position.y - node.position.y);
    const response = 8 + Math.min(10, travel * 18);
    node.scale.setScalar(THREE.MathUtils.damp(node.scale.x, scale, 10, delta));
    node.position.x = THREE.MathUtils.damp(node.position.x, position.x, response, delta);
    node.position.y = THREE.MathUtils.damp(node.position.y, position.y, response, delta);
    orientation.euler.set(rotation.x, rotation.y, rotation.z);
    orientation.quaternion.setFromEuler(orientation.euler);
    node.quaternion.slerp(orientation.quaternion, 1 - Math.exp(-11 * delta));

    const elapsed = state.clock.elapsedTime;
    if (selected && elapsed - lastReport.current > 0.12) {
      lastReport.current = elapsed;
      const readout: TransformReadout = {
        px: node.position.x,
        py: node.position.y,
        pz: node.position.z,
        rx: THREE.MathUtils.radToDeg(node.rotation.x),
        ry: THREE.MathUtils.radToDeg(node.rotation.y),
        rz: THREE.MathUtils.radToDeg(node.rotation.z),
        scale: node.scale.x
      };
      const previous = lastReadout.current;
      const changed = !previous
        || Math.abs(previous.px - readout.px) > 0.005
        || Math.abs(previous.py - readout.py) > 0.005
        || Math.abs(previous.rx - readout.rx) > 0.05
        || Math.abs(previous.ry - readout.ry) > 0.05
        || Math.abs(previous.rz - readout.rz) > 0.05
        || Math.abs(previous.scale - readout.scale) > 0.005;
      if (changed) {
        lastReadout.current = readout;
        onTransformRef.current?.(readout);
      }
    }
  });

  return (
    <group ref={group} position={[initialX, -0.1, 0]} rotation={[INITIAL_ROTATION.x, INITIAL_ROTATION.y, 0]} onClick={(event) => { event.stopPropagation(); onSelect(object); }}>
      <mesh geometry={geometry}>
        <meshStandardMaterial
          color={selected ? "#453c80" : "#242832"}
          emissive="#241b48"
          emissiveIntensity={selected ? 0.9 : 0.35}
          metalness={0.62}
          roughness={0.24}
        />
      </mesh>
      <lineSegments geometry={edges}>
        <lineBasicMaterial color={color} transparent opacity={selected ? 0.95 : 0.45} />
      </lineSegments>
    </group>
  );
}

export default function SpatialStudio({
  hands,
  resets,
  selected,
  enabled,
  threshold,
  holdMs,
  frameAspect,
  onGrabChange,
  onSelect,
  onTransform
}: {
  hands: WorkspaceHand[];
  resets: Record<ObjectId, number>;
  selected: ObjectId;
  enabled: boolean;
  threshold: number;
  holdMs: number;
  frameAspect: number;
  onGrabChange: (count: GrabCount) => void;
  onSelect: (object: ObjectId) => void;
  onTransform?: (readout: TransformReadout) => void;
}) {
  const targets = useRef<Targets>({ cube: defaultTransform("cube"), sphere: defaultTransform("sphere") });
  const previousResets = useRef(resets);
  const gesture = useRef(new StudioGesture());
  const lastGrab = useRef<GrabCount>(0);

  useEffect(() => {
    gesture.current.reset();
    lastGrab.current = 0;
    onGrabChange(0);
  }, [enabled, frameAspect, selected, onGrabChange]);

  useEffect(() => {
    for (const object of Object.keys(OBJECTS) as ObjectId[]) {
      if (resets[object] === previousResets.current[object]) continue;
      targets.current[object] = defaultTransform(object);
      if (object === selected) {
        gesture.current.reset();
        lastGrab.current = 0;
        onGrabChange(0);
      }
    }
    previousResets.current = resets;
  }, [onGrabChange, resets, selected]);

  useEffect(() => {
    if (!enabled) return;
    const now = hands[0]?.observedAt ?? performance.now();
    const { count, motion } = gesture.current.update(hands, now, frameAspect, threshold, holdMs);
    if (count !== lastGrab.current) {
      lastGrab.current = count;
      onGrabChange(count);
    }
    if (motion) {
      const target = targets.current[selected];
      target.scale = THREE.MathUtils.clamp(target.scale * motion.scale, MIN_SCALE, MAX_SCALE);
      target.position.x = THREE.MathUtils.clamp(target.position.x + motion.x, -3.5, 3.5);
      target.position.y = THREE.MathUtils.clamp(target.position.y + motion.y, -1.5, 2.5);
      target.rotation.x += motion.rx;
      target.rotation.y += motion.ry;
      target.rotation.z += motion.rz;
    }
    if (!count) return;
    const timeout = window.setTimeout(() => {
      gesture.current.reset();
      lastGrab.current = 0;
      onGrabChange(0);
    }, STUDIO_TRACKING_TIMEOUT_MS);
    return () => window.clearTimeout(timeout);
  }, [enabled, frameAspect, hands, holdMs, onGrabChange, selected, threshold]);

  useEffect(() => () => onGrabChange(0), [onGrabChange]);

  function resize(factor: number) {
    const target = targets.current[selected];
    target.scale = THREE.MathUtils.clamp(target.scale * factor, MIN_SCALE, MAX_SCALE);
  }

  return (
    <div className="studio-canvas">
      <Canvas camera={CAMERA_OPTIONS} dpr={[1, 1.5]} gl={{ antialias: true }}>
        <StudioFraming />
        <color attach="background" args={["#030405"]} />
        <fog attach="fog" args={["#030405", 9, 20]} />
        <ambientLight intensity={0.65} />
        <directionalLight position={[4, 6, 5]} intensity={1.7} color="#eae3ff" />
        <directionalLight position={[-4, -2, 3]} intensity={0.7} color="#727af2" />
        <pointLight position={[0, 2.5, 1]} intensity={1.4} color="#3ff0cf" />
        <gridHelper args={[22, 22, "#494663", "#252639"]} position={[0, -1.55, 0]} />
        {(Object.keys(OBJECTS) as ObjectId[]).map((object) => (
          <SpatialObject
            key={object}
            object={object}
            selected={object === selected}
            targets={targets}
            onSelect={onSelect}
            onTransform={onTransform}
          />
        ))}
        <OrbitControls
          enablePan={false}
          enableDamping
          dampingFactor={0.08}
          minDistance={3.2}
          maxDistance={11}
          maxPolarAngle={Math.PI / 1.9}
          target={VIEW_TARGET}
        />
      </Canvas>
      <div className="studio-zoom" aria-label="Object size controls">
        <button type="button" className="icon-button" aria-label="Enlarge selected object" onClick={() => resize(1.2)}><Plus size={18} /></button>
        <button type="button" className="icon-button" aria-label="Shrink selected object" onClick={() => resize(1 / 1.2)}><Minus size={18} /></button>
      </div>
    </div>
  );
}
