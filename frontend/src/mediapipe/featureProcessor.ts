import type { Landmark } from "../types";

/** 幾何比例向量長度，需與後端 FEATURE_DIM 一致。 */
export const FEATURE_DIM = 16;

const INDEX = {
  forehead: 10,
  chin: 152,
  cheekL: 234,
  cheekR: 454,
  noseTip: 1,
  noseBottom: 2,
  noseBridge: 6,
  eyeOuterL: 33,
  eyeOuterR: 263,
  mouthL: 61,
  mouthR: 291,
  upperLip: 13,
  lowerLip: 14,
  browL: 105,
  browR: 334,
  jawL: 172,
  jawR: 397,
  noseL: 129,
  noseR: 358,
  templeL: 127,
  templeR: 356,
} as const;

function point(landmarks: Landmark[], index: number): Landmark | null {
  const value = landmarks[index];
  if (!value || !Number.isFinite(value.x) || !Number.isFinite(value.y) || !Number.isFinite(value.z)) {
    return null;
  }
  return value;
}

function dist2(a: Landmark, b: Landmark): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function inFrame(landmarks: Landmark[]): boolean {
  const needed = [INDEX.forehead, INDEX.chin, INDEX.cheekL, INDEX.cheekR, INDEX.noseTip];
  return needed.every((index) => {
    const item = point(landmarks, index);
    return item !== null && item.x > 0.04 && item.x < 0.96 && item.y > 0.04 && item.y < 0.96;
  });
}

/** 臉要夠大、大致水平、鼻尖靠近左右顴骨中線，才視為正視鏡頭。 */
export function isFacingCamera(landmarks: Landmark[]): boolean {
  const cheekL = point(landmarks, INDEX.cheekL);
  const cheekR = point(landmarks, INDEX.cheekR);
  const eyeL = point(landmarks, INDEX.eyeOuterL);
  const eyeR = point(landmarks, INDEX.eyeOuterR);
  const nose = point(landmarks, INDEX.noseTip);
  if (!cheekL || !cheekR || !eyeL || !eyeR || !nose || !inFrame(landmarks)) return false;
  const width = dist2(cheekL, cheekR);
  if (width < 0.16) return false;
  const eyeTilt = Math.abs(eyeL.y - eyeR.y) / width;
  const midX = (cheekL.x + cheekR.x) / 2;
  const noseOffset = Math.abs(nose.x - midX) / width;
  return eyeTilt < 0.14 && noseOffset < 0.14;
}

/**
 * 以臉寬（左右顴骨距離）正規化長、寬與相對深度。
 * 只輸出比例，不保留可還原照片的原始頂點。
 */
export function computeFeatures(landmarks: Landmark[]): number[] | null {
  if (landmarks.length < 468 || !isFacingCamera(landmarks)) return null;
  const read = (index: number) => point(landmarks, index);
  const forehead = read(INDEX.forehead);
  const chin = read(INDEX.chin);
  const cheekL = read(INDEX.cheekL);
  const cheekR = read(INDEX.cheekR);
  const noseTip = read(INDEX.noseTip);
  const noseBottom = read(INDEX.noseBottom);
  const noseBridge = read(INDEX.noseBridge);
  const eyeL = read(INDEX.eyeOuterL);
  const eyeR = read(INDEX.eyeOuterR);
  const mouthL = read(INDEX.mouthL);
  const mouthR = read(INDEX.mouthR);
  const upperLip = read(INDEX.upperLip);
  const lowerLip = read(INDEX.lowerLip);
  const browL = read(INDEX.browL);
  const browR = read(INDEX.browR);
  const jawL = read(INDEX.jawL);
  const jawR = read(INDEX.jawR);
  const noseL = read(INDEX.noseL);
  const noseR = read(INDEX.noseR);
  const templeL = read(INDEX.templeL);
  const templeR = read(INDEX.templeR);
  if (
    !forehead || !chin || !cheekL || !cheekR || !noseTip || !noseBottom || !noseBridge ||
    !eyeL || !eyeR || !mouthL || !mouthR || !upperLip || !lowerLip || !browL || !browR ||
    !jawL || !jawR || !noseL || !noseR || !templeL || !templeR
  ) {
    return null;
  }

  const width = dist2(cheekL, cheekR);
  const height = dist2(forehead, chin);
  if (width < 1e-4 || height < 1e-4) return null;

  const depthPoints = [forehead, chin, cheekL, cheekR, noseTip, eyeL, eyeR];
  const depthSpan = Math.max(...depthPoints.map((item) => item.z)) - Math.min(...depthPoints.map((item) => item.z));
  const cheekMidZ = (cheekL.z + cheekR.z) / 2;

  const features = [
    height / width,
    depthSpan / width,
    dist2(eyeL, eyeR) / width,
    dist2(mouthL, mouthR) / width,
    dist2(noseL, noseR) / width,
    dist2(noseBridge, noseBottom) / height,
    dist2(forehead, noseTip) / height,
    dist2(noseTip, chin) / height,
    dist2(lowerLip, chin) / height,
    dist2(browL, browR) / width,
    dist2(jawL, jawR) / width,
    dist2(upperLip, lowerLip) / width,
    (cheekMidZ - noseTip.z) / width,
    (dist2(eyeL, noseTip) - dist2(eyeR, noseTip)) / width,
    dist2(templeL, templeR) / width,
    (cheekL.z - cheekR.z) / width,
  ];
  if (features.some((value) => !Number.isFinite(value))) return null;
  return features;
}

export function averageFeatures(samples: number[][]): number[] {
  const dim = samples[0]?.length ?? 0;
  const mean = Array.from({ length: dim }, () => 0);
  for (const sample of samples) {
    sample.forEach((value, index) => {
      mean[index] += value;
    });
  }
  return mean.map((value) => value / samples.length);
}

/** 連續多幀比例夠穩定，才認定這次掃描可用。 */
export function isStable(samples: number[][], maxStd = 0.018): boolean {
  if (samples.length < 8) return false;
  const mean = averageFeatures(samples);
  for (let index = 0; index < mean.length; index += 1) {
    const variance =
      samples.reduce((sum, sample) => sum + (sample[index] - mean[index]) ** 2, 0) / samples.length;
    if (Math.sqrt(variance) > maxStd) return false;
  }
  return true;
}
