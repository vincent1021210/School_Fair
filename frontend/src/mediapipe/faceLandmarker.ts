import { FaceLandmarker, FilesetResolver, type FaceLandmarkerResult } from "@mediapipe/tasks-vision";

const BASE = import.meta.env.BASE_URL;
const WASM_PATH = `${BASE}wasm`;
const MODEL_PATH = `${BASE}models/face_landmarker.task`;

let landmarker: FaceLandmarker | null = null;
let loading: Promise<FaceLandmarker> | null = null;
let lastTimestamp = -1;

async function createLandmarker(delegate: "GPU" | "CPU"): Promise<FaceLandmarker> {
  const vision = await FilesetResolver.forVisionTasks(WASM_PATH);
  return FaceLandmarker.createFromOptions(vision, {
    baseOptions: {
      modelAssetPath: MODEL_PATH,
      delegate,
    },
    runningMode: "VIDEO",
    numFaces: 1,
    outputFaceBlendshapes: false,
    outputFacialTransformationMatrixes: false,
    minFaceDetectionConfidence: 0.5,
    minFacePresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  });
}

export async function getFaceLandmarker(): Promise<FaceLandmarker> {
  if (landmarker) return landmarker;
  if (!loading) {
    loading = (async () => {
      try {
        return await createLandmarker("GPU");
      } catch {
        return await createLandmarker("CPU");
      }
    })();
  }
  try {
    landmarker = await loading;
    return landmarker;
  } catch (error) {
    loading = null;
    throw error;
  }
}

export function detectFace(detector: FaceLandmarker, video: HTMLVideoElement): FaceLandmarkerResult | null {
  if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return null;
  const now = performance.now();
  const timestamp = now <= lastTimestamp ? lastTimestamp + 1 : now;
  lastTimestamp = timestamp;
  return detector.detectForVideo(video, timestamp);
}

export function meshConnections(): { start: number; end: number }[] {
  return FaceLandmarker.FACE_LANDMARKS_TESSELATION;
}

export function disposeFaceLandmarker(): void {
  landmarker?.close();
  landmarker = null;
  loading = null;
  lastTimestamp = -1;
}
