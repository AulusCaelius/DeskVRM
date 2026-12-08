import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import { upgradeSceneToNprToon, disposeNprObjectTree } from './npr_toon_shader.js';
import { SpringPhysicsSolver } from './spring_physics.js';

const DEFAULT_REF_HIPS_Y = 0.8935255;

// 基于官方模型稀疏 Morph Target 实测几何位移标定的 9 组情绪联动表情
const DEFAULT_GAKUMAS_MOODS = {
  happy: [
    { 'b_eye.eye_003': 0.9, 'b_mouth.mouth_003': 0.72, 'b_brow.brow_013': 0.25 },
    { 'b_eye.eye_003': 0.85, 'b_mouth.mouth_017': 0.72 },
    { 'b_eye.eye_002': 0.6, 'b_mouth.mouth_016': 0.85, 'b_brow.brow_013': 0.2 },
  ],
  proud: [
    { 'b_eye.eye_011': 1.0, 'b_mouth.mouth_016': 0.82, 'b_brow.brow_009': 0.35 },
    { 'b_eye.eye_012': 1.0, 'b_mouth.mouth_017': 0.68, 'b_brow.brow_009': 0.3 },
    { 'b_eye.eye_006': 0.35, 'b_mouth.mouth_016': 0.8, 'b_brow.brow_009': 0.45 },
  ],
  shy: [
    { 'b_eye.eye_002': 0.58, 'b_brow.brow_002': 0.72, 'b_mouth.mouth_002': 0.8 },
    { 'b_eye.eye_003': 0.65, 'b_brow.brow_002': 0.65, 'b_mouth.mouth_004': 0.6 },
  ],
  energetic: [
    { 'b_eye.eye_008': 0.65, 'b_mouth.mouth_017': 0.78, 'b_brow.brow_009': 0.45 },
    { 'b_eye.eye_003': 0.9, 'b_mouth.mouth_003': 0.82, 'b_brow.brow_013': 0.35 },
  ],
  friendly: [
    { 'b_eye.eye_002': 0.52, 'b_mouth.mouth_002': 0.85 },
    { 'b_eye.eye_003': 0.68, 'b_mouth.mouth_004': 0.68 },
    { 'b_eye.eye_011': 0.92, 'b_mouth.mouth_016': 0.72 },
  ],
  surprised: [
    { 'b_eye.eye_008': 0.85, 'b_brow.brow_013': 0.75, 'b_mouth.mouth_008': 0.55 },
    { 'b_eye.eye_009': 0.75, 'b_brow.brow_013': 0.65, 'b_mouth.mouth_008': 0.42 },
  ],
  thinking: [
    { 'b_eye.eye_006': 0.42, 'b_brow.brow_009': 0.55, 'b_mouth.mouth_012': 0.6 },
    { 'b_brow.brow_002': 0.52, 'b_mouth.mouth_004': 0.35 },
  ],
  playful_angry: [
    { 'b_brow.brow_006': 0.78, 'b_eye.eye_006': 0.45, 'b_mouth.mouth_005': 0.82 },
    { 'b_brow.brow_006': 0.72, 'b_eye.eye_006': 0.38, 'b_mouth.mouth_008': 0.38 },
  ],
  troubled: [
    { 'b_brow.brow_002': 0.85, 'b_eye.eye_002': 0.32, 'b_mouth.mouth_005': 0.68 },
    { 'b_brow.brow_002': 0.75, 'b_eye.eye_006': 0.3, 'b_mouth.mouth_014': 0.65 },
  ],
};

const DEFAULT_GAKUMAS_IDLE_MICRO = [
  null,
  null,
  { 'b_mouth.mouth_002': 0.38, 'b_eye.eye_002': 0.22 },
  { 'b_mouth.mouth_016': 0.30, 'b_eye.eye_002': 0.18 },
  { 'b_mouth.mouth_002': 0.28, 'b_brow.brow_013': 0.20 },
  { 'b_eye.eye_006': 0.20, 'b_mouth.mouth_002': 0.25 },
];

// VRM 0.x/1.0 标准表情组合映射到 9 种情绪
const VRM_MOOD_EXPRESSIONS = {
  happy: [{ happy: 0.9 }, { happy: 0.75, aa: 0.25 }],
  proud: [{ happy: 0.65, blinkLeft: 0.85 }, { happy: 0.6, relaxed: 0.35 }],
  shy: [{ happy: 0.45, relaxed: 0.45 }, { sad: 0.2, happy: 0.4 }],
  energetic: [{ happy: 0.85, aa: 0.35 }, { surprised: 0.35, happy: 0.6 }],
  friendly: [{ relaxed: 0.65, happy: 0.35 }, { happy: 0.55 }],
  surprised: [{ surprised: 0.85, oh: 0.35 }, { surprised: 0.75 }],
  thinking: [{ relaxed: 0.35, blinkLeft: 0.2, blinkRight: 0.2 }, { sad: 0.25 }],
  playful_angry: [{ angry: 0.72 }, { angry: 0.55, oh: 0.2 }],
  troubled: [{ sad: 0.72 }, { sad: 0.5, relaxed: 0.25 }],
};

const VRM_IDLE_MICRO = [
  null,
  null,
  { happy: 0.25, relaxed: 0.25 },
  { relaxed: 0.35 },
  { happy: 0.18 },
];

function randRange(min, max) {
  return min + Math.random() * (max - min);
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function pickFromTable(table, mood, intensity = 1.0) {
  const list = table[mood] || table.friendly || [];
  if (!list.length) return null;
  const raw = list[Math.floor(Math.random() * list.length)];
  if (!raw) return null;
  if (intensity >= 0.999) return { ...raw };
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    out[k] = v * intensity;
  }
  return out;
}

export function inspectGlbJson(arrayBuffer) {
  try {
    if (!arrayBuffer || arrayBuffer.byteLength < 20) return null;
    const view = new DataView(arrayBuffer);
    const magic = view.getUint32(0, true);
    if (magic !== 0x46546C67) return null; // 'glTF'
    const chunk0Len = view.getUint32(12, true);
    const chunk0Type = view.getUint32(16, true);
    if (chunk0Type !== 0x4E4F534A || 20 + chunk0Len > arrayBuffer.byteLength) return null;
    const jsonBytes = new Uint8Array(arrayBuffer, 20, chunk0Len);
    const jsonText = new TextDecoder('utf-8').decode(jsonBytes);
    return JSON.parse(jsonText);
  } catch (_) {
    return null;
  }
}

export function detectAvatarFormat({ arrayBuffer, urlPath = '', formatHint = '', physicsData = null }) {
  const hint = String(formatHint || '').toLowerCase();
  if (hint === 'vrm' || String(urlPath).toLowerCase().endsWith('.vrm')) {
    return 'vrm';
  }
  const gltfJson = inspectGlbJson(arrayBuffer);
  if (gltfJson) {
    const extUsed = gltfJson.extensionsUsed || [];
    const extObj = gltfJson.extensions || {};
    if (extUsed.includes('VRMC_vrm') || extUsed.includes('VRM') || extObj.VRMC_vrm || extObj.VRM) {
      return 'vrm';
    }
    const mats = gltfJson.materials || [];
    if (mats.some((m) => m?.extras?.gakumas)) {
      return 'custom_npr';
    }
  }
  if (physicsData || hint === 'custom_npr') {
    return 'custom_npr';
  }
  return 'generic_glb';
}

function disposeGenericTree(root) {
  if (!root) return;
  const disposedTex = new Set();
  const disposedGeo = new Set();
  const disposedMat = new Set();
  root.traverse((obj) => {
    if (obj.geometry && !disposedGeo.has(obj.geometry)) {
      disposedGeo.add(obj.geometry);
      obj.geometry.dispose();
    }
    const mats = Array.isArray(obj.material) ? obj.material : obj.material ? [obj.material] : [];
    for (const mat of mats) {
      if (!mat || disposedMat.has(mat)) continue;
      disposedMat.add(mat);
      for (const val of Object.values(mat)) {
        if (val && val.isTexture && !val.userData?.__isSharedFallback && !disposedTex.has(val)) {
          disposedTex.add(val);
          val.dispose();
        }
      }
      mat.dispose();
    }
  });
}

function normalizeScaleAndGround(root, minHeight = 0.35, maxHeight = 2.6, targetHeight = 1.56) {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  if (!box.isEmpty()) {
    const size = new THREE.Vector3();
    box.getSize(size);
    if (size.y > 1e-4 && (size.y < minHeight || size.y > maxHeight)) {
      const s = targetHeight / size.y;
      root.scale.multiplyScalar(s);
      root.updateMatrixWorld(true);
      box.setFromObject(root);
    }
    if (Math.abs(box.min.y) > 0.01) {
      root.position.y -= box.min.y;
      root.updateMatrixWorld(true);
    }
    const scaledSize = new THREE.Vector3();
    box.getSize(scaledSize);
    return scaledSize.y;
  }
  return 1.56;
}

class BaseFacialDriver {
  constructor(moodTable, idleMicroTable, blinkKey = 'blink') {
    this.moodTable = moodTable;
    this.idleMicroTable = idleMicroTable;
    this.blinkKey = blinkKey;

    this.activeExprTarget = null;
    this.idleMicroExprTarget = null;
    this.idleMicroExprTimer = randRange(4.0, 9.0);
    this.currentExprWeights = new Map();
    this.exprHoldUntil = 0;

    this.blinkTimer = 2.4;
    this.blinkPhase = 0;
    this.pendingDoubleBlink = false;
  }

  setMood(mood, intensity = 1.0, holdMs = 2400, customTable = null) {
    const tbl = customTable || this.moodTable;
    this.activeExprTarget = pickFromTable(tbl, mood, intensity);
    this.exprHoldUntil = performance.now() + holdMs;
  }

  clearMood() {
    this.activeExprTarget = null;
  }

  stepBlinkOnly(dt) {
    let blinkWeight = 0;
    if (this.blinkPhase > 0) {
      this.blinkPhase += dt;
      const total = 0.16;
      if (this.blinkPhase >= total) {
        this.blinkPhase = 0;
        if (this.pendingDoubleBlink) {
          this.pendingDoubleBlink = false;
          this.blinkTimer = 0.13;
        } else {
          this.blinkTimer = randRange(2.8, 6.2);
          this.pendingDoubleBlink = Math.random() < 0.22;
        }
      } else {
        blinkWeight = Math.sin((this.blinkPhase / total) * Math.PI);
      }
    } else {
      this.blinkTimer -= dt;
      if (this.blinkTimer <= 0) {
        this.blinkPhase = 0.001;
      }
    }
    return blinkWeight;
  }

  stepWeights(dt, nowMs) {
    if (this.activeExprTarget && nowMs > this.exprHoldUntil) {
      this.activeExprTarget = null;
    }

    if (!this.activeExprTarget) {
      this.idleMicroExprTimer -= dt;
      if (this.idleMicroExprTimer <= 0) {
        this.idleMicroExprTimer = randRange(7.0, 14.0);
        this.idleMicroExprTarget = this.idleMicroTable[Math.floor(Math.random() * this.idleMicroTable.length)] || null;
      }
    }

    let blinkWeight = 0;
    if (!this.activeExprTarget) {
      blinkWeight = this.stepBlinkOnly(dt);
    } else {
      this.blinkPhase = 0;
      this.pendingDoubleBlink = false;
    }

    const targetMap = new Map();
    const baseExpr = this.activeExprTarget || this.idleMicroExprTarget;
    if (baseExpr) {
      for (const [k, v] of Object.entries(baseExpr)) {
        targetMap.set(k, v);
      }
    }
    if (blinkWeight > 0.001) {
      targetMap.set(this.blinkKey, Math.max(targetMap.get(this.blinkKey) || 0, blinkWeight));
    }

    const lerpAlpha = Math.min(1, dt * (this.activeExprTarget ? 11 : 2.4));
    const allKeys = new Set([...this.currentExprWeights.keys(), ...targetMap.keys()]);
    for (const key of allKeys) {
      const cur = this.currentExprWeights.get(key) || 0;
      const tgt = targetMap.get(key) || 0;
      const next = (key === this.blinkKey && !this.activeExprTarget)
        ? tgt
        : cur + (tgt - cur) * lerpAlpha;
      if (Math.abs(next) < 0.002 && tgt === 0) {
        this.currentExprWeights.delete(key);
      } else {
        this.currentExprWeights.set(key, next);
      }
    }
    return this.currentExprWeights;
  }
}

export class CustomNprAdapter {
  constructor(gltf, physicsData, customExpressions = null) {
    this.kind = 'custom_npr';
    this.supportsGakumasMotionPool = true;
    this.gltf = gltf;
    this.root = gltf.scene;
    this.physicsData = physicsData || null;
    this.customExpressions = customExpressions || null;
    this.outlineSyncPairs = [];
    this.faceMorphMeshes = [];
    this.physicsSolver = null;
    this.physicsEnabled = true;

    let hipsY = DEFAULT_REF_HIPS_Y;
    const hipsNode = this.root.getObjectByName('Hips');
    if (hipsNode && hipsNode.position.y > 0.1) {
      hipsY = hipsNode.position.y;
    }
    this.restHipsY = hipsY;
    this.embeddedClips = gltf.animations || [];
    this.meta = { title: '', authors: [], licenseName: '', licenseUrl: '' };

    this.root.traverse((obj) => {
      if (obj.isMesh) {
        obj.frustumCulled = false;
        if (!obj.userData?.isOutlineMesh && obj.morphTargetDictionary && Object.keys(obj.morphTargetDictionary).length > 0) {
          this.faceMorphMeshes.push(obj);
        }
      }
    });

    this.facial = new BaseFacialDriver(
      customExpressions?.moods || DEFAULT_GAKUMAS_MOODS,
      customExpressions?.idleMicro || DEFAULT_GAKUMAS_IDLE_MICRO,
      customExpressions?.blinkKey || 'b_eye.eye_001'
    );
  }

  async init() {
    const { outlineSyncPairs } = await upgradeSceneToNprToon(this.gltf, { enableOutline: true });
    this.outlineSyncPairs = outlineSyncPairs || [];
    // 重新采集 faceMorphMeshes，排除伴生描边网格
    this.faceMorphMeshes = [];
    this.root.traverse((obj) => {
      if (obj.isMesh) {
        obj.frustumCulled = false;
        if (!obj.userData?.isOutlineMesh && obj.morphTargetDictionary && Object.keys(obj.morphTargetDictionary).length > 0) {
          this.faceMorphMeshes.push(obj);
        }
      }
    });
  }

  initPhysicsAfterBindPose() {
    // 必须在首个 mixer.update(0) 之前于对称绑定姿态（T-Pose）构建物理求解器
    this.physicsSolver = this.physicsData ? new SpringPhysicsSolver(this.root, this.physicsData) : null;
    if (this.physicsSolver) {
      this.physicsSolver.setEnabled(this.physicsEnabled);
    }
  }

  resetPhysics() {
    if (this.physicsSolver) {
      this.physicsSolver.reset();
    }
  }

  setPhysicsEnabled(flag) {
    this.physicsEnabled = Boolean(flag);
    if (this.physicsSolver) {
      this.physicsSolver.setEnabled(this.physicsEnabled);
    }
  }

  addWindowImpulse(vx, vy) {
    if (this.physicsSolver) {
      this.physicsSolver.addWindowImpulse(vx, vy);
    }
  }

  setMoodExpression(mood, intensity = 1.0, holdMs = 2400) {
    this.facial.setMood(mood, intensity, holdMs);
  }

  clearMoodExpression() {
    this.facial.clearMood();
  }

  resetExpressions() {
    this.vrm?.expressionManager?.resetValues?.();
    this.activeExprKeys.clear();
  }

  setLookAtTarget() {}

  update(dt, nowMs) {
    if (this.physicsSolver) {
      this.physicsSolver.update(dt);
    }
    if (!this.faceMorphMeshes.length) return;
    const weights = this.facial.stepWeights(dt, nowMs);
    for (const mesh of this.faceMorphMeshes) {
      const dict = mesh.morphTargetDictionary;
      const inf = mesh.morphTargetInfluences;
      if (!dict || !inf) continue;
      for (const [name, idx] of Object.entries(dict)) {
        inf[idx] = weights.get(name) || 0;
      }
    }
    for (const pair of this.outlineSyncPairs) {
      const s = pair.src.morphTargetInfluences;
      const d = pair.dst.morphTargetInfluences;
      if (!s || !d) continue;
      for (let i = 0; i < s.length; i++) {
        d[i] = s[i];
      }
    }
  }

  dispose() {
    disposeNprObjectTree(this.root);
    this.physicsSolver = null;
  }
}

// 4 套内置程序化预设待机站姿（VRM 1.0 归一化骨骼欧拉角，ZYX 顺序，弧度）
const PRESET_FINGER_CURL = {
  leftThumbProximal: [0, -0.20, -0.12],
  leftThumbDistal: [0, -0.12, 0],
  leftIndexProximal: [0, 0, -0.18],
  leftIndexIntermediate: [0, 0, -0.24],
  leftIndexDistal: [0, 0, -0.16],
  leftMiddleProximal: [0, 0, -0.22],
  leftMiddleIntermediate: [0, 0, -0.28],
  leftMiddleDistal: [0, 0, -0.18],
  leftRingProximal: [0, 0, -0.26],
  leftRingIntermediate: [0, 0, -0.30],
  leftRingDistal: [0, 0, -0.20],
  leftLittleProximal: [0, 0, -0.28],
  leftLittleIntermediate: [0, 0, -0.30],
  leftLittleDistal: [0, 0, -0.20],
  rightThumbProximal: [0, 0.20, 0.12],
  rightThumbDistal: [0, 0.12, 0],
  rightIndexProximal: [0, 0, 0.18],
  rightIndexIntermediate: [0, 0, 0.24],
  rightIndexDistal: [0, 0, 0.16],
  rightMiddleProximal: [0, 0, 0.22],
  rightMiddleIntermediate: [0, 0, 0.28],
  rightMiddleDistal: [0, 0, 0.18],
  rightRingProximal: [0, 0, 0.26],
  rightRingIntermediate: [0, 0, 0.30],
  rightRingDistal: [0, 0, 0.20],
  rightLittleProximal: [0, 0, 0.28],
  rightLittleIntermediate: [0, 0, 0.30],
  rightLittleDistal: [0, 0, 0.20],
};

const PRESET_IDLE_POSES = [
  {
    name: 'relaxed',
    bones: {
      hips: [0, 0.04, -0.02],
      spine: [0.02, -0.02, 0.02],
      chest: [0.01, -0.02, 0.01],
      neck: [0.02, 0.01, -0.02],
      head: [0.02, 0.02, -0.03],
      leftShoulder: [0, 0, -0.04],
      rightShoulder: [0, 0, 0.04],
      leftUpperArm: [-0.06, -0.08, -1.26],
      rightUpperArm: [-0.05, 0.08, 1.26],
      leftLowerArm: [0, -0.24, 0],
      rightLowerArm: [0, 0.26, 0],
      leftHand: [0, 0, -0.08],
      rightHand: [0, 0, 0.08],
      leftUpperLeg: [-0.03, 0.04, 0.035],
      rightUpperLeg: [0.02, -0.04, -0.035],
      leftLowerLeg: [0.05, 0, 0],
      rightLowerLeg: [0.03, 0, 0],
    },
  },
  {
    name: 'handOnHip',
    bones: {
      hips: [0, -0.08, 0.04],
      spine: [-0.01, 0.05, -0.03],
      chest: [-0.01, 0.05, -0.02],
      neck: [0.01, -0.02, 0.02],
      head: [0.01, -0.04, 0.05],
      leftShoulder: [0, 0, -0.04],
      rightShoulder: [0, 0, -0.02],
      leftUpperArm: [-0.05, -0.08, -1.24],
      leftLowerArm: [0, -0.26, 0],
      leftHand: [0, 0, -0.08],
      rightUpperArm: [1.15, -0.28, 0.80],
      rightLowerArm: [0, 1.70, 0],
      rightHand: [0, -0.15, -0.22],
      leftUpperLeg: [0.03, 0.06, 0.05],
      rightUpperLeg: [-0.02, -0.04, -0.03],
      leftLowerLeg: [0.06, 0, 0],
      rightLowerLeg: [0.02, 0, 0],
    },
  },
  {
    name: 'handsBehindBack',
    bones: {
      hips: [0, 0.03, -0.015],
      spine: [0.06, 0, 0],
      chest: [0.04, 0, 0],
      neck: [-0.04, 0, 0.02],
      head: [-0.05, 0.03, 0.04],
      leftShoulder: [0, 0.06, -0.04],
      rightShoulder: [0, -0.06, 0.04],
      rightUpperArm: [1.30, -0.45, 1.15],
      rightLowerArm: [0, 1.15, 0],
      rightHand: [0, 0.12, 0.08],
      leftUpperArm: [1.30, 0.45, -1.15],
      leftLowerArm: [0, -1.15, 0],
      leftHand: [0, -0.12, -0.08],
      leftUpperLeg: [-0.03, 0.03, 0.03],
      rightUpperLeg: [0.02, -0.03, -0.03],
      leftLowerLeg: [0.05, 0, 0],
      rightLowerLeg: [0.04, 0, 0],
    },
  },
  {
    name: 'handsFront',
    bones: {
      hips: [0, -0.02, 0.01],
      spine: [0.02, 0.01, -0.01],
      chest: [0.02, 0.01, -0.01],
      neck: [0.02, 0, 0.015],
      head: [0.03, -0.02, 0.03],
      leftShoulder: [0, -0.05, -0.04],
      rightShoulder: [0, 0.05, 0.04],
      rightUpperArm: [0.95, 0.22, 1.18],
      rightLowerArm: [0, 1.15, 0],
      rightHand: [0, -0.10, 0.12],
      leftUpperArm: [0.95, -0.22, -1.18],
      leftLowerArm: [0, -1.15, 0],
      leftHand: [0, 0.10, -0.12],
      leftUpperLeg: [-0.02, 0.03, 0.025],
      rightUpperLeg: [0.02, -0.03, -0.025],
      leftLowerLeg: [0.04, 0, 0],
      rightLowerLeg: [0.04, 0, 0],
    },
  },
];

class ProceduralIdleDriver {
  constructor(vrm) {
    this.vrm = vrm;
    this.isVrm0 = vrm?.meta?.metaVersion === '0';
    this.time = 0;
    this.poseIndex = Math.floor(Math.random() * PRESET_IDLE_POSES.length);
    this.switchTimer = randRange(20, 35);
    this.recoverUntil = 0;

    this.boneNames = new Set(Object.keys(PRESET_FINGER_CURL));
    for (const p of PRESET_IDLE_POSES) {
      for (const b of Object.keys(p.bones)) {
        this.boneNames.add(b);
      }
    }

    this._tmpEuler = new THREE.Euler(0, 0, 0, 'ZYX');
    this._tmpQuat = new THREE.Quaternion();
    this._tmpVec = new THREE.Vector3();
  }

  eulerToVrmQuat(rx, ry, rz, outQuat) {
    this._tmpEuler.set(rx, ry, rz, 'ZYX');
    outQuat.setFromEuler(this._tmpEuler);
    if (this.isVrm0) {
      outQuat.x = -outQuat.x;
      outQuat.z = -outQuat.z;
    }
    return outQuat;
  }

  update(dt, lookYaw = 0, lookPitch = 0, { snap = false, recovering = false } = {}) {
    const humanoid = this.vrm?.humanoid;
    if (!humanoid) return;

    this.time += dt;
    if (recovering) {
      this.recoverUntil = this.time + 0.85;
    }

    if (!snap) {
      this.switchTimer -= dt;
      if (this.switchTimer <= 0) {
        this.switchTimer = randRange(20, 35);
        if (PRESET_IDLE_POSES.length > 1) {
          let nextIdx = this.poseIndex;
          while (nextIdx === this.poseIndex) {
            nextIdx = Math.floor(Math.random() * PRESET_IDLE_POSES.length);
          }
          this.poseIndex = nextIdx;
        }
      }
    }

    const pose = PRESET_IDLE_POSES[this.poseIndex] || PRESET_IDLE_POSES[0];
    const breath = Math.sin(this.time * 1.65);
    const sway = Math.sin(this.time * 0.68);
    const swaySlow = Math.sin(this.time * 0.42 + 1.1);

    const isRecovering = this.time < this.recoverUntil;
    const alpha = snap ? 1.0 : 1 - Math.exp(-dt * (isRecovering ? 5.5 : 2.8));

    const hipsNode = humanoid.getNormalizedBoneNode('hips');
    const restHipsPos = humanoid.normalizedRestPose?.hips?.position;
    if (hipsNode && Array.isArray(restHipsPos) && restHipsPos.length === 3) {
      this._tmpVec.set(restHipsPos[0], restHipsPos[1], restHipsPos[2]);
      if (snap) {
        hipsNode.position.copy(this._tmpVec);
      } else {
        hipsNode.position.lerp(this._tmpVec, alpha);
      }
    }

    for (const boneName of this.boneNames) {
      const node = humanoid.getNormalizedBoneNode(boneName);
      if (!node) continue;

      const base = pose.bones[boneName] || PRESET_FINGER_CURL[boneName] || [0, 0, 0];
      let rx = base[0];
      let ry = base[1];
      let rz = base[2];

      if (boneName === 'spine') {
        rx += breath * 0.010;
        rz += sway * 0.012;
      } else if (boneName === 'chest') {
        rx += breath * 0.016;
        ry += swaySlow * 0.014;
      } else if (boneName === 'head') {
        rx += breath * 0.008 - lookPitch * 0.20;
        ry += swaySlow * 0.025 + lookYaw * 0.28;
        rz += sway * 0.015;
      } else if (boneName === 'leftUpperArm') {
        rz -= breath * 0.012;
      } else if (boneName === 'rightUpperArm') {
        rz += breath * 0.012;
      }

      this.eulerToVrmQuat(rx, ry, rz, this._tmpQuat);
      if (snap) {
        node.quaternion.copy(this._tmpQuat);
      } else {
        node.quaternion.slerp(this._tmpQuat, alpha);
      }
    }
  }
}

export class VrmAdapter {
  constructor(gltf, physicsData = null, hasCustomNpr = false) {
    this.kind = 'vrm';
    this.supportsGakumasMotionPool = false;
    this.gltf = gltf;
    this.vrm = gltf.userData?.vrm || null;
    this.root = this.vrm ? this.vrm.scene : gltf.scene;
    this.embeddedClips = gltf.animations || [];
    this.physicsData = physicsData || null;
    this.hasCustomNpr = Boolean(hasCustomNpr);
    this.outlineSyncPairs = [];
    this.customPhysicsSolver = null;

    this.physicsEnabled = true;
    this.dragForce = new THREE.Vector2(0, 0);
    this.dragLift = 0;
    this.springDefaults = [];

    this.lookTarget = new THREE.Object3D();
    this.lookYaw = 0;
    this.lookPitch = 0;
    this.targetLookYaw = 0;
    this.targetLookPitch = 0;
    this.breathTime = 0;

    if (this.vrm) {
      VRMUtils.removeUnnecessaryVertices(this.root);
      VRMUtils.combineSkeletons(this.root);
      if (this.vrm.meta?.metaVersion === '0') {
        VRMUtils.rotateVRM0(this.vrm);
      }
    }

    this.root.traverse((obj) => {
      if (obj.isMesh || obj.isSkinnedMesh) {
        obj.frustumCulled = false;
      }
    });

    const totalH = normalizeScaleAndGround(this.root, 0.35, 2.6, 1.56);
    const hipsNode = this.vrm?.humanoid?.getNormalizedBoneNode?.('hips') || this.vrm?.humanoid?.getRawBoneNode?.('hips');
    let hipsY = totalH * 0.53;
    if (hipsNode) {
      const wp = new THREE.Vector3();
      hipsNode.getWorldPosition(wp);
      if (wp.y > 0.15) hipsY = wp.y;
    }
    this.restHipsY = hipsY;

    // 捕获 SpringBone 原始重力参数以便平滑注入拖窗风力
    const joints = this.vrm?.springBoneManager?.joints;
    if (joints) {
      for (const joint of joints) {
        const gDir = joint.settings?.gravityDir ? joint.settings.gravityDir.clone() : new THREE.Vector3(0, -1, 0);
        const gPow = joint.settings?.gravityPower ?? 0;
        this.springDefaults.push({ joint, gDir, gPow });
      }
    }

    // 挂载视线追踪目标到场景根节点旁
    if (this.vrm?.lookAt) {
      this.lookTarget.position.set(0, hipsY * 1.55, 1.8);
      this.root.add(this.lookTarget);
      this.vrm.lookAt.target = this.lookTarget;
    }

    const rawMeta = this.vrm?.meta || {};
    const authors = Array.isArray(rawMeta.authors)
      ? rawMeta.authors
      : rawMeta.author ? [rawMeta.author] : [];
    this.meta = {
      title: rawMeta.name || rawMeta.title || '',
      authors,
      licenseName: rawMeta.licenseName || rawMeta.licenseUrl || '',
      licenseUrl: rawMeta.licenseUrl || rawMeta.otherLicenseUrl || '',
    };

    this.facial = new BaseFacialDriver(VRM_MOOD_EXPRESSIONS, VRM_IDLE_MICRO, 'blink');
    this.activeExprKeys = new Set();
    this.wasVrmaExpressionActive = false;
    this.proceduralIdle = this.vrm?.humanoid ? new ProceduralIdleDriver(this.vrm) : null;
    this.hadAnimationLastFrame = false;
    this.hasSnappedInitialPose = false;
  }

  applyInitialPoseIfIdle() {
    if (this.proceduralIdle && !this.hasSnappedInitialPose) {
      this.proceduralIdle.update(0, this.lookYaw, this.lookPitch, { snap: true });
      this.hasSnappedInitialPose = true;
      this.vrm?.humanoid?.update?.();
    }
  }

  async init() {
    if (this.hasCustomNpr) {
      const { outlineSyncPairs } = await upgradeSceneToNprToon(this.gltf, { enableOutline: true });
      this.outlineSyncPairs = outlineSyncPairs || [];
    }
  }

  initPhysicsAfterBindPose() {
    if (this.physicsData) {
      this.customPhysicsSolver = new SpringPhysicsSolver(this.root, this.physicsData);
      this.customPhysicsSolver.setEnabled(this.physicsEnabled);
    }
  }

  resetPhysics() {
    this.dragForce.set(0, 0);
    this.dragLift = 0;
    if (this.customPhysicsSolver) {
      this.customPhysicsSolver.reset();
    } else if (this.vrm?.springBoneManager) {
      for (const item of this.springDefaults) {
        if (item.joint.settings) {
          item.joint.settings.gravityDir.copy(item.gDir);
          item.joint.settings.gravityPower = item.gPow;
        }
      }
      this.vrm.springBoneManager.reset();
    }
  }

  setPhysicsEnabled(flag) {
    this.physicsEnabled = Boolean(flag);
    if (this.customPhysicsSolver) {
      this.customPhysicsSolver.setEnabled(this.physicsEnabled);
    } else if (!this.physicsEnabled) {
      this.resetPhysics();
    }
  }

  addWindowImpulse(vx, vy) {
    if (!this.physicsEnabled) return;
    if (this.customPhysicsSolver) {
      this.customPhysicsSolver.addWindowImpulse(vx, vy);
      return;
    }
    const fx = 1.65 * Math.tanh(-vx / 2.8);
    const fy = 1.15 * Math.tanh(-vy / 2.6);
    this.dragForce.x = clamp(this.dragForce.x * 0.55 + fx * 0.65, -2.0, 2.0);
    this.dragForce.y = clamp(this.dragForce.y * 0.55 + fy * 0.58, -1.5, 1.5);
    this.dragLift = Math.max(this.dragLift, clamp(Math.abs(fx) * 0.18, 0, 0.45));
  }

  setMoodExpression(mood, intensity = 1.0, holdMs = 2400) {
    this.facial.setMood(mood, intensity, holdMs);
  }

  clearMoodExpression() {
    this.facial.clearMood();
  }

  resetExpressions() {
    this.vrm?.expressionManager?.resetValues?.();
    this.activeExprKeys.clear();
  }

  setLookAtTarget(nx, ny, active) {
    if (!active) {
      this.targetLookYaw = 0;
      this.targetLookPitch = 0;
    } else {
      this.targetLookYaw = clamp(nx * 0.45, -0.5, 0.5);
      this.targetLookPitch = clamp(-ny * 0.30, -0.35, 0.35);
    }
  }

  update(dt, nowMs, { hasAnimation = false, vrmaExpressionActive = false, vrmaBlinkActive = false } = {}) {
    // 1. 表情与自然双眨眼（若当前 VRMA 自带表情轨，则优先由 AnimationMixer 驱动）
    const em = this.vrm?.expressionManager;
    if (em) {
      if (vrmaExpressionActive) {
        if (!this.wasVrmaExpressionActive) {
          this.activeExprKeys.clear();
          this.facial.clearMood();
        }
        if (!vrmaBlinkActive) {
          em.setValue('blink', this.facial.stepBlinkOnly(dt));
        }
      } else {
        if (this.wasVrmaExpressionActive) {
          em.resetValues?.();
          this.activeExprKeys.clear();
        }
        const weights = this.facial.stepWeights(dt, nowMs);
        for (const key of this.activeExprKeys) {
          if (!weights.has(key)) {
            em.setValue(key, 0);
          }
        }
        this.activeExprKeys.clear();
        for (const [key, val] of weights.entries()) {
          em.setValue(key, clamp(val, 0, 1));
          this.activeExprKeys.add(key);
        }
      }
      this.wasVrmaExpressionActive = vrmaExpressionActive;
    }

    // 2. 注入窗口拖动风力到 SpringBone
    if (this.physicsEnabled && this.springDefaults.length > 0) {
      const windMag = Math.hypot(this.dragForce.x, this.dragForce.y) + this.dragLift;
      for (const item of this.springDefaults) {
        const s = item.joint.settings;
        if (!s) continue;
        if (windMag > 1e-3) {
          const base = item.gDir.clone().multiplyScalar(item.gPow);
          base.x += this.dragForce.x;
          base.y += this.dragForce.y + this.dragLift;
          const totalPow = base.length();
          if (totalPow > 1e-4) {
            s.gravityDir.copy(base).divideScalar(totalPow);
            s.gravityPower = clamp(totalPow, 0, 2.2);
          }
        } else {
          s.gravityDir.copy(item.gDir);
          s.gravityPower = item.gPow;
        }
      }
    }

    // 3. 视线柔顺跟随鼠标
    const lookAlpha = Math.min(1, dt * 6.5);
    this.lookYaw += (this.targetLookYaw - this.lookYaw) * lookAlpha;
    this.lookPitch += (this.targetLookPitch - this.lookPitch) * lookAlpha;
    if (this.vrm?.lookAt) {
      this.lookTarget.position.set(
        Math.sin(this.lookYaw) * 1.8,
        this.restHipsY * 1.55 + Math.sin(this.lookPitch) * 1.2,
        1.8
      );
    }

    // 4. 若无播放动作，由程序化待机驱动器维持自然站姿与呼吸律动
    if (hasAnimation) {
      this.hasSnappedInitialPose = true;
    } else if (this.proceduralIdle) {
      this.proceduralIdle.update(dt, this.lookYaw, this.lookPitch, {
        snap: !this.hasSnappedInitialPose,
        recovering: this.hadAnimationLastFrame,
      });
      this.hasSnappedInitialPose = true;
    }
    this.hadAnimationLastFrame = hasAnimation;

    // 5. 推进物理、Expression 与 LookAt
    if (this.customPhysicsSolver) {
      this.customPhysicsSolver.update(dt);
      this.vrm?.expressionManager?.update?.();
      this.vrm?.lookAt?.update?.(dt);
      this.vrm?.humanoid?.update?.();
    } else if (this.vrm) {
      if (this.physicsEnabled) {
        this.vrm.update(dt);
      } else {
        this.vrm.expressionManager?.update?.();
        this.vrm.lookAt?.update?.(dt);
        this.vrm.humanoid?.update?.();
      }
    }

    // 同步增强版 VRM 伴生描边网格的 Morph 权重
    for (const pair of this.outlineSyncPairs) {
      const s = pair.src.morphTargetInfluences;
      const d = pair.dst.morphTargetInfluences;
      if (!s || !d) continue;
      for (let i = 0; i < s.length; i++) {
        d[i] = s[i];
      }
    }

    const decay = Math.exp(-dt * 6.5);
    this.dragForce.multiplyScalar(decay);
    this.dragLift *= Math.exp(-dt * 5.2);
    if (this.dragForce.lengthSq() < 1e-5) this.dragForce.set(0, 0);
    if (this.dragLift < 1e-4) this.dragLift = 0;
  }

  dispose() {
    if (this.vrm) {
      VRMUtils.deepDispose(this.root);
    } else {
      disposeGenericTree(this.root);
    }
  }
}

export class GenericGlbAdapter {
  constructor(gltf) {
    this.kind = 'generic_glb';
    this.supportsGakumasMotionPool = false;
    this.gltf = gltf;
    this.root = gltf.scene;
    this.embeddedClips = gltf.animations || [];
    this.meta = { title: '', authors: [], licenseName: '', licenseUrl: '' };

    this.morphMeshes = [];
    this.blinkKeys = [];
    this.smileKeys = [];
    this.openMouthKeys = [];
    this.breathTime = 0;

    this.root.traverse((obj) => {
      if (obj.isMesh || obj.isSkinnedMesh) {
        obj.frustumCulled = false;
        if (obj.morphTargetDictionary && Object.keys(obj.morphTargetDictionary).length > 0) {
          this.morphMeshes.push(obj);
          for (const k of Object.keys(obj.morphTargetDictionary)) {
            const lk = k.toLowerCase();
            if (lk === 'blink' || lk.includes('eyeblink') || lk.includes('eye_close')) this.blinkKeys.push(k);
            if (lk === 'happy' || lk === 'joy' || lk.includes('mouthsmile') || lk.includes('smile')) this.smileKeys.push(k);
            if (lk === 'aa' || lk === 'jawopen' || lk === 'mouthopen') this.openMouthKeys.push(k);
          }
        }
      }
    });

    const totalH = normalizeScaleAndGround(this.root, 0.35, 2.6, 1.56);
    const hipsNode = this.root.getObjectByName('Hips') || this.root.getObjectByName('mixamorigHips') || this.root.getObjectByName('hips');
    let hipsY = totalH * 0.53;
    if (hipsNode) {
      const wp = new THREE.Vector3();
      hipsNode.getWorldPosition(wp);
      if (wp.y > 0.15) hipsY = wp.y;
    }
    this.restHipsY = hipsY;

    this.facial = new BaseFacialDriver(
      {
        happy: [{ __smile: 0.85, __open: 0.25 }],
        proud: [{ __smile: 0.7 }],
        shy: [{ __smile: 0.5 }],
        energetic: [{ __smile: 0.85, __open: 0.4 }],
        friendly: [{ __smile: 0.65 }],
        surprised: [{ __open: 0.65 }],
        thinking: [{}],
        playful_angry: [{ __open: 0.2 }],
        troubled: [{}],
      },
      [null, { __smile: 0.25 }],
      '__blink'
    );
  }

  initPhysicsAfterBindPose() {}
  resetPhysics() {}
  setPhysicsEnabled() {}
  addWindowImpulse() {}
  setLookAtTarget() {}

  setMoodExpression(mood, intensity = 1.0, holdMs = 2400) {
    this.facial.setMood(mood, intensity, holdMs);
  }

  clearMoodExpression() {
    this.facial.clearMood();
  }

  resetExpressions() {
    this.vrm?.expressionManager?.resetValues?.();
    this.activeExprKeys.clear();
  }

  update(dt, nowMs, { hasAnimation = false } = {}) {
    if (!hasAnimation) {
      this.breathTime += dt;
      const b = Math.sin(this.breathTime * 1.8) * 0.006;
      this.root.scale.y = 1 + b;
    } else if (Math.abs(this.root.scale.y - 1) > 1e-4 && this.root.scale.x === 1) {
      this.root.scale.y = 1;
    }

    if (!this.morphMeshes.length) return;
    const weights = this.facial.stepWeights(dt, nowMs);
    const blinkW = weights.get('__blink') || 0;
    const smileW = weights.get('__smile') || 0;
    const openW = weights.get('__open') || 0;

    for (const mesh of this.morphMeshes) {
      const dict = mesh.morphTargetDictionary;
      const inf = mesh.morphTargetInfluences;
      if (!dict || !inf) continue;
      for (const k of this.blinkKeys) {
        if (dict[k] !== undefined) inf[dict[k]] = blinkW;
      }
      for (const k of this.smileKeys) {
        if (dict[k] !== undefined) inf[dict[k]] = smileW;
      }
      for (const k of this.openMouthKeys) {
        if (dict[k] !== undefined) inf[dict[k]] = openW;
      }
    }
  }

  dispose() {
    disposeGenericTree(this.root);
  }
}

export async function createAvatarAdapter({ arrayBuffer, urlPath = '', formatHint = '', physicsData = null, customExpressions = null }) {
  const format = detectAvatarFormat({ arrayBuffer, urlPath, formatHint, physicsData });
  const gltfJson = inspectGlbJson(arrayBuffer);
  const hasCustomNpr = Boolean(gltfJson?.materials?.some((m) => m?.extras?.gakumas));
  const loader = new GLTFLoader();
  if (format === 'vrm') {
    loader.register((parser) => new VRMLoaderPlugin(parser));
  }
  const gltf = await new Promise((resolve, reject) => loader.parse(arrayBuffer, '', resolve, reject));

  if (format === 'vrm' && gltf.userData?.vrm) {
    const adapter = new VrmAdapter(gltf, physicsData, hasCustomNpr);
    await adapter.init();
    return adapter;
  }
  if (format === 'custom_npr') {
    const adapter = new CustomNprAdapter(gltf, physicsData, customExpressions);
    await adapter.init();
    return adapter;
  }
  return new GenericGlbAdapter(gltf);
}
