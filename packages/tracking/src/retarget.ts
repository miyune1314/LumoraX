import { Matrix4, Quaternion, Vector3 } from "three";
export interface Point {
  x: number;
  y: number;
  z: number;
  visibility?: number;
}
export interface VisionResult {
  face: Point[];
  blendshapes: Record<string, number>;
  pose: Point[];
  hands: { side: string; points: Point[] }[];
}
export interface Retargeted {
  bones: Record<string, [number, number, number, number]>;
  expressions: Record<string, number>;
  mouth: number;
  face: boolean;
  hands: number;
  pose: boolean;
}
const xyz = (p: Point) => new Vector3(p.x, -p.y, -p.z);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
function limited(q: Quaternion, limit: number): Quaternion {
  const angle = q.angleTo(new Quaternion());
  return angle > limit ? new Quaternion().slerp(q, limit / angle) : q;
}
export function directionRotation(from: Vector3, to: Vector3): Quaternion {
  if (from.lengthSq() < 1e-8 || to.lengthSq() < 1e-8) return new Quaternion();
  return new Quaternion().setFromUnitVectors(from.clone().normalize(), to.clone().normalize());
}
function relative(global: Quaternion, parent: Quaternion) {
  return parent.clone().invert().multiply(global).normalize();
}
function torsoRotation(pose: Point[]): Quaternion {
  const left = xyz(pose[11]);
  const right = xyz(pose[12]);
  const hips = xyz(pose[23]).add(xyz(pose[24])).multiplyScalar(0.5);
  const x = left.clone().sub(right).normalize();
  const y = left.add(right).multiplyScalar(0.5).sub(hips).normalize();
  const z = new Vector3().crossVectors(x, y).normalize();
  y.crossVectors(z, x).normalize();
  return limited(new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, z)), 0.7);
}
function faceRotation(points: Point[]): Quaternion | null {
  if (points.length < 455) return null;
  const left = xyz(points[454]);
  const right = xyz(points[234]);
  const x = left.sub(right).normalize();
  const y = xyz(points[10]).sub(xyz(points[152])).normalize();
  const z = new Vector3().crossVectors(x, y).normalize();
  y.crossVectors(z, x).normalize();
  return limited(new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, z)), 0.9);
}

export class Retargeter {
  private neutralHead = new Quaternion();
  private calibrateNext = true;
  calibrate() {
    this.calibrateNext = true;
  }
  map(result: VisionResult, swapHands: boolean): Retargeted {
    const bones: Retargeted["bones"] = {};
    const expressions: Record<string, number> = {};
    const set = (name: string, q: Quaternion) => {
      bones[name] = [q.x, q.y, q.z, q.w];
    };
    let torso = new Quaternion();
    const validPose =
      result.pose.length >= 25 &&
      [11, 12, 13, 14, 15, 16, 23, 24].every((i) => (result.pose[i].visibility ?? 1) >= 0.55);
    const armGlobals: Record<string, Quaternion> = {};
    if (validPose) {
      torso = torsoRotation(result.pose);
      set("spine", torso);
      for (const [side, shoulder, elbow, wrist, sign] of [
        ["left", 11, 13, 15, 1],
        ["right", 12, 14, 16, -1],
      ] as const) {
        const rest = new Vector3(sign, 0, 0);
        const upper = directionRotation(
          rest,
          xyz(result.pose[elbow]).sub(xyz(result.pose[shoulder])),
        );
        const lower = directionRotation(rest, xyz(result.pose[wrist]).sub(xyz(result.pose[elbow])));
        set(`${side}UpperArm`, limited(relative(upper, torso), 2.8));
        set(`${side}LowerArm`, limited(relative(lower, upper), 2.6));
        armGlobals[side] = lower;
      }
    }
    const head = faceRotation(result.face);
    if (head) {
      if (this.calibrateNext) {
        this.neutralHead.copy(head);
        this.calibrateNext = false;
      }
      const calibrated = this.neutralHead.clone().invert().multiply(head);
      set("neck", relative(new Quaternion().slerp(calibrated, 0.25), torso));
      set("head", new Quaternion().slerp(calibrated, 0.75));
      const blend = result.blendshapes;
      expressions.blinkLeft = blend.eyeBlinkLeft ?? 0;
      expressions.blinkRight = blend.eyeBlinkRight ?? 0;
      expressions.happy = clamp(
        ((blend.mouthSmileLeft ?? 0) + (blend.mouthSmileRight ?? 0)) / 2,
        0,
        1,
      );
      expressions.surprised = clamp(
        ((blend.browInnerUp ?? 0) + (blend.eyeWideLeft ?? 0)) / 2,
        0,
        1,
      );
    }
    for (const hand of result.hands) {
      if (hand.points.length < 21) continue;
      const reportedLeft = hand.side.toLowerCase() === "left";
      const side = (swapHands ? !reportedLeft : reportedLeft) ? "left" : "right";
      const sign = side === "left" ? 1 : -1;
      const points = hand.points.map(xyz);
      const forward = points[9].clone().sub(points[0]).normalize();
      const across = points[5].clone().sub(points[17]).normalize().multiplyScalar(sign);
      const normal = new Vector3().crossVectors(forward, across).normalize().multiplyScalar(sign);
      const handX = forward.clone().multiplyScalar(sign);
      const handY = new Vector3().crossVectors(normal, handX).normalize();
      const handZ = new Vector3().crossVectors(handX, handY).normalize();
      const wrist = new Quaternion().setFromRotationMatrix(
        new Matrix4().makeBasis(handX, handY, handZ),
      );
      set(`${side}Hand`, relative(wrist, armGlobals[side] ?? new Quaternion()));
      for (const [finger, indices, segments] of [
        ["Thumb", [1, 2, 3, 4], ["Metacarpal", "Proximal", "Distal"]],
        ["Index", [5, 6, 7, 8], ["Proximal", "Intermediate", "Distal"]],
        ["Middle", [9, 10, 11, 12], ["Proximal", "Intermediate", "Distal"]],
        ["Ring", [13, 14, 15, 16], ["Proximal", "Intermediate", "Distal"]],
        ["Little", [17, 18, 19, 20], ["Proximal", "Intermediate", "Distal"]],
      ] as const) {
        let parent = wrist;
        for (let i = 0; i < 3; i++) {
          const direction = points[indices[i + 1]].clone().sub(points[indices[i]]);
          const global = directionRotation(new Vector3(sign, 0, 0), direction);
          set(
            `${side}${finger}${segments[i]}`,
            limited(relative(global, parent), finger === "Thumb" ? 1.3 : 1.7),
          );
          parent = global;
        }
      }
    }
    return {
      bones,
      expressions,
      mouth: clamp(result.blendshapes.jawOpen ?? 0, 0, 1),
      face: Boolean(head),
      hands: result.hands.length,
      pose: validPose,
    };
  }
}
