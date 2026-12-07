import * as THREE from 'three';

/**
 * DeskVRM — 实时骨骼弹簧物理与防穿模求解器
 *
 * 完整还原 Unity 原版包提取的四大核心系统：
 *   1. 手部防穿衣 2-Bone Arm IK（ActorAnimationIKCorrectionGoal + Collider，+0.5cm 轻余量）
 *   2. 官方 Quartz 骨骼驱动（裙摆锚点 Skirt_A、头发锚点 Hair_A、披肩 Poncho_H、荷叶边 Frill_H、腰侧 Waist_H 与 *_H 肢体扭转骨）
 *   3. 官方 SpringBone 弹簧物理 + StaticCollider（球体 / 轴向锥台胶囊 / 骨骼胶囊）+ 链条横向约束
 *   4. 原生窗口拖动与视角旋转惯性飘动（带防爆抖限速与平滑回落）
 */

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const HAND_IK_EXTRA_MARGIN = 0.005; // 用户确认的 +0.5 cm 轻安全余量
const LEG_EXTRA_MARGIN = 0.005; // 腿部最大 +0.5 cm 安全余量（严格受每对静息净空封顶，确保静止穿透恒为 0）

// 主要子骨骼映射（用于 type=2 骨骼跨段碰撞体解析终点；大腿核心由下方解剖学兜底胶囊全量覆盖）
const PRIMARY_CHILD_MAP = {
  LeftArm: 'LeftForeArm',
  RightArm: 'RightForeArm',
  LeftForeArm: 'LeftHand',
  RightForeArm: 'RightHand',
  LeftUpLeg: 'LeftLeg',
  RightUpLeg: 'RightLeg',
  LeftLeg: 'LeftFoot',
  RightLeg: 'RightFoot',
  LeftFoot: 'LeftToeBase',
  RightFoot: 'RightToeBase',
  Spine: 'Spine1',
  Spine1: 'Spine2',
  Spine2: 'Neck',
  Neck: 'Head',
};

const LEG_COLLIDER_BONES = new Set([
  'Pelvis', 'Hips',
  'LeftUpLeg', 'RightUpLeg', 'LeftUpLeg_H', 'RightUpLeg_H',
  'LeftLeg', 'RightLeg', 'LeftFoot', 'RightFoot',
]);

// 预分配临时数学对象，确保 60fps 热循环零 GC 分配
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vC = new THREE.Vector3();
const _vD = new THREE.Vector3();
const _vE = new THREE.Vector3();
const _vF = new THREE.Vector3();
const _vG = new THREE.Vector3();
const _vH = new THREE.Vector3();
const _vI = new THREE.Vector3();
const _vJ = new THREE.Vector3();
const _vMid = new THREE.Vector3();
const _vOut = new THREE.Vector3();
const _vLocal = new THREE.Vector3();
const _vPreCol = new THREE.Vector3();
const _vDelta = new THREE.Vector3();
const _vAxis = new THREE.Vector3();
const _vPush = new THREE.Vector3();
const _qA = new THREE.Quaternion();
const _qB = new THREE.Quaternion();
const _qC = new THREE.Quaternion();
const _qD = new THREE.Quaternion();
const _qE = new THREE.Quaternion();
const _qInvRest = new THREE.Quaternion();
const _eA = new THREE.Euler(0, 0, 0, 'YXZ');
const _mA = new THREE.Matrix4();

function clamp(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

/**
 * 提取四元数绕局部 X 轴的扭转角（弧度），用于 *_Roll_H 等肢体扭转辅助骨。
 */
function extractTwistX(q) {
  // 将四元数投影到 X 轴：(x, 0, 0, w)
  const x = q.x;
  const w = q.w;
  const len = Math.hypot(x, w);
  if (len < 1e-6) return 0;
  let ang = 2 * Math.atan2(x / len, w / len);
  if (ang > Math.PI) ang -= 2 * Math.PI;
  if (ang < -Math.PI) ang += 2 * Math.PI;
  return ang;
}

/**
 * 点 P 到线段 AB（带渐变半径 rA -> rB）的最短距离与推出方向。
 * 返回穿透深度 (> 0 表示发生穿模)，同时写入 outNormal。
 */
function collidePointWithTaperedCapsule(p, a, b, rA, rB, pointRadius, outNormal) {
  _vD.subVectors(b, a);
  const lenSq = _vD.lengthSq();
  let t = 0;
  if (lenSq > 1e-8) {
    t = clamp(_vE.subVectors(p, a).dot(_vD) / lenSq, 0, 1);
  }
  // 线段上最近点
  _vF.copy(a).addScaledVector(_vD, t);
  const radius = Math.max(0.004, rA + (rB - rA) * t + pointRadius);

  outNormal.subVectors(p, _vF);
  const distSq = outNormal.lengthSq();
  if (distSq >= radius * radius) return 0;

  const dist = Math.sqrt(distSq);
  if (dist > 1e-5) {
    outNormal.divideScalar(dist);
  } else {
    // 退化重合时默认向外前推
    outNormal.set(0, 0, 1);
  }
  return radius - dist;
}

export class SpringPhysicsSolver {
  constructor(root, physicsData) {
    this.root = root;
    this.data = physicsData || null;
    this.enabled = true;

    // 窗口拖动惯性状态（世界空间速度与平滑衰减）
    this.dragForce = new THREE.Vector3();
    this.dragLift = 0;
    this.lastSubDt = 1 / 60;
    this.lastRootWorldPos = new THREE.Vector3();
    this.initialized = false;

    // 骨骼索引与静息姿态快照
    this.boneMap = new Map();
    this.restLocalPos = new Map();
    this.restLocalQuat = new Map();

    // 已编译的各层求解器数据结构
    this.ikGoals = [];
    this.ikColliders = [];
    this.humanoidDrivers = [];
    this.rotationDrivers = [];
    this.waistDrivers = [];
    this.skirtDrivers = [];
    this.ponchoDrivers = [];
    this.frillDrivers = [];
    this.hairDrivers = [];
    this.staticColliders = [];
    this.springSegments = [];
    this.segmentByChildName = new Map();
    this.swingChainLinks = [];

    // 胸部轻度兜底防穿（手部）
    this.spine1Bone = null;
    this.spine2Bone = null;
    this.hipsBone = null;
    this.headBone = null;
    this.neckBone = null;

    this._indexSkeleton();
    if (this.data) {
      this._compileData();
    }
    this.reset();
  }

  _indexSkeleton() {
    this.root.updateMatrixWorld(true);
    this.root.traverse((obj) => {
      if (!obj.name) return;
      // 优先保留骨骼节点（排除纯 Mesh 重名）
      if (!this.boneMap.has(obj.name) || obj.isBone) {
        this.boneMap.set(obj.name, obj);
      }
      this.restLocalPos.set(obj, obj.position.clone());
      this.restLocalQuat.set(obj, obj.quaternion.clone());
    });
    this.hipsBone = this.boneMap.get('Hips') || null;
    this.spine1Bone = this.boneMap.get('Spine1') || null;
    this.spine2Bone = this.boneMap.get('Spine2') || null;
    this.neckBone = this.boneMap.get('Neck') || null;
    this.headBone = this.boneMap.get('Head') || null;
  }

  _getBone(name) {
    return name ? (this.boneMap.get(name) || null) : null;
  }

  _compileData() {
    const d = this.data;

    // 1. Hand IK Goals (LeftHand / RightHand)
    const armChains = {
      LeftHand: ['LeftArm', 'LeftForeArm', 'LeftHand'],
      RightHand: ['RightArm', 'RightForeArm', 'RightHand'],
    };
    for (const g of d.ikGoals || []) {
      const chainNames = armChains[g.bone];
      if (!chainNames) continue;
      const upper = this._getBone(chainNames[0]);
      const lower = this._getBone(chainNames[1]);
      const hand = this._getBone(chainNames[2]);
      if (!upper || !lower || !hand) continue;

      const uPos = new THREE.Vector3();
      const lPos = new THREE.Vector3();
      const hPos = new THREE.Vector3();
      upper.getWorldPosition(uPos);
      lower.getWorldPosition(lPos);
      hand.getWorldPosition(hPos);
      const lenUpper = uPos.distanceTo(lPos);
      const lenLower = lPos.distanceTo(hPos);
      if (lenUpper < 0.05 || lenLower < 0.05) continue;

      this.ikGoals.push({
        name: g.bone,
        upper,
        lower,
        hand,
        lenUpper,
        lenLower,
        radius: Math.max(0.035, g.radius || 0.055),
        offset: new THREE.Vector3(...(g.offset || [0, 0, 0])),
        smoothedOffset: new THREE.Vector3(),
      });
    }

    // 2. Hand IK Colliders (Hips/Skirt tapered capsule)
    for (const c of d.ikColliders || []) {
      const bone = this._getBone(c.bone);
      if (!bone) continue;
      this.ikColliders.push({
        bone,
        type: c.type ?? 1,
        weight: clamp(c.weight ?? 0.78, 0.2, 1.0),
        rTop: Math.max(0.04, (c.radius || 0.11) + HAND_IK_EXTRA_MARGIN),
        rBot: Math.max(0.04, (c.radiusSub || c.radius || 0.15) + HAND_IK_EXTRA_MARGIN),
        dampArea: Math.max(0.008, c.dampArea || 0.015),
        length: Math.max(0.02, c.length || 0.18),
        offset: new THREE.Vector3(...(c.offset || [0, 0, 0])),
      });
    }

    // 3. Humanoid Twist/Helper Drivers (*_H)
    for (const h of d.humanoidDrivers || []) {
      const bone = this._getBone(h.bone);
      if (!bone) continue;
      const isLeft = h.bone.startsWith('Left');
      let refName = null;
      if (h.kind === 'arm') refName = isLeft ? 'LeftArm' : 'RightArm';
      else if (h.kind === 'hand') refName = h.bone.includes('ForeArm') ? (isLeft ? 'LeftHand' : 'RightHand') : (isLeft ? 'LeftHand' : 'RightHand');
      else if (h.kind === 'upleg') refName = isLeft ? 'LeftUpLeg' : 'RightUpLeg';
      const ref = this._getBone(refName);
      if (!ref || ref === bone) continue;
      this.humanoidDrivers.push({
        bone,
        ref,
        kind: h.kind,
        isRoll: h.bone.includes('Roll'),
        coeff: clamp(h.coeff || 0, -1.0, 1.0),
      });
    }

    // 4. Rotation Drivers (LeftForeArm_H, LeftLeg_H 等弯曲补肉辅助骨)
    for (const r of d.rotationDrivers || []) {
      const bone = this._getBone(r.bone);
      const ref = this._getBone(r.ref);
      if (!bone || !ref || bone === ref) continue;
      this.rotationDrivers.push({
        bone,
        ref,
        coeff: r.coeff || [0, 0, 0],
      });
    }

    // 5. Waist Drivers (LeftWaist_H / RightWaist_H)
    for (const w of d.waistDrivers || []) {
      const bone = this._getBone(w.bone);
      const ref = this._getBone(w.bone.startsWith('Left') ? 'LeftUpLeg' : 'RightUpLeg');
      if (!bone || !ref) continue;
      this.waistDrivers.push({
        bone,
        ref,
        weight: clamp(w.weight ?? 0.5, 0, 0.85),
      });
    }

    // 6. Skirt Anchor Drivers (*Skirt_A)
    for (const s of d.skirtDrivers || []) {
      const bone = this._getBone(s.bone);
      const ref = this._getBone(s.ref);
      if (!bone || !ref) continue;
      this.skirtDrivers.push({
        bone,
        ref,
        inner: s.inner || [0, 0.1, 0.1],
        outer: s.outer || [0.6, 0.7, 0.8],
        min: s.min || [-60, -45, -60],
        max: s.max || [60, 45, 60],
      });
    }

    // 7. Poncho & Frill Drivers
    for (const p of d.ponchoDrivers || []) {
      const bone = this._getBone(p.bone);
      const ref = this._getBone(p.ref);
      if (!bone || !ref) continue;
      this.ponchoDrivers.push({
        bone,
        ref,
        lerp: clamp(p.lerp ?? 0.5, 0.1, 0.85),
        innerLimit: p.innerLimit ?? 60,
        outerLimit: p.outerLimit ?? -45,
      });
    }
    for (const fr of d.frillDrivers || []) {
      const bone = this._getBone(fr.bone);
      const ref = this._getBone(fr.ref);
      if (!bone || !ref) continue;
      this.frillDrivers.push({
        bone,
        ref,
        inner: fr.inner || [0, 0, 0],
        outerMinus: fr.outerMinus || [0, 0, 0],
        outerPlus: fr.outerPlus || [0, 0, 0],
      });
    }

    // 8. Hair Anchor Drivers (*Hair_A)
    for (const hr of d.hairDrivers || []) {
      const bone = this._getBone(hr.bone);
      if (!bone || !this.headBone) continue;
      this.hairDrivers.push({
        bone,
        headRot: hr.headRot || [0, 0, 0],
        headMin: hr.headMin || [-30, -30, -30],
        headMax: hr.headMax || [30, 30, 30],
        neckRot: hr.neckRot || [0, 0, 0],
        neckMin: hr.neckMin || [-30, -30, -30],
        neckMax: hr.neckMax || [30, 30, 30],
      });
    }

    // 9. Static Colliders (腿/臀/躯干/臂/手/头)
    for (const c of d.staticColliders || []) {
      const bone = this._getBone(c.bone);
      if (!bone) continue;
      const primaryChildName = PRIMARY_CHILD_MAP[c.bone];
      const childBone = c.type === 2
        ? (this._getBone(primaryChildName) || bone.children.find((ch) => ch.isBone) || null)
        : null;
      // 严格遵循 Unity 官方 collisionMask，避免手掌/小臂与裙根“外飘内锁”限位双向打架引发抖动（手防穿裙已由 Pass 1 2-Bone IK 负责）
      const mask = c.mask || 0;
      const isLegCollider = LEG_COLLIDER_BONES.has(c.bone) || (childBone ? LEG_COLLIDER_BONES.has(childBone.name) : false);
      this.staticColliders.push({
        bone,
        childBone,
        parentBone: null,
        type: c.type,
        mask,
        isLegCollider,
        isFallback: false,
        a: new THREE.Vector3(...(c.a || [0, 0, 0])),
        b: new THREE.Vector3(...(c.b || [0, 0, 0])),
        rA: Math.max(0.01, c.rA || 0.04),
        rB: Math.max(0.01, c.rB || 0.04),
        // 每帧烘焙的世界坐标缓存
        wA: new THREE.Vector3(),
        wB: new THREE.Vector3(),
        wRA: 0.04,
        wRB: 0.04,
      });
    }

    // 补充解剖学大腿/小腿核心兜底胶囊（覆盖全部 26 套服装的双腿防穿，半径严格经静息净空封顶不撑大版型）
    const fallbackLegSpecs = [
      ['LeftUpLeg', 'LeftLeg', 0.062, 0.050],
      ['RightUpLeg', 'RightLeg', 0.062, 0.050],
      ['LeftLeg', 'LeftFoot', 0.048, 0.038],
      ['RightLeg', 'RightFoot', 0.048, 0.038],
    ];
    for (const [pName, cName, rA, rB] of fallbackLegSpecs) {
      const pBone = this._getBone(pName);
      const cBone = this._getBone(cName);
      if (!pBone || !cBone) continue;
      this.staticColliders.push({
        bone: pBone,
        childBone: cBone,
        parentBone: null,
        type: 2,
        mask: -1,
        isLegCollider: true,
        isFallback: true,
        a: new THREE.Vector3(0, 0, 0),
        b: new THREE.Vector3(0, 0, 0),
        rA,
        rB,
        wA: new THREE.Vector3(),
        wB: new THREE.Vector3(),
        wRA: rA,
        wRB: rB,
      });
    }

    // 10. Dynamic Spring Bones（按拓扑父子顺序构建弹簧链）
    const dynByName = new Map();
    for (const db of d.dynamicBones || []) {
      if (!dynByName.has(db.bone)) {
        dynByName.set(db.bone, db);
      }
    }

    // 计算节点在树中的深度，确保父段永远先于子段更新
    const depthOf = (obj) => {
      let dep = 0;
      let cur = obj.parent;
      while (cur && cur !== this.root) {
        dep++;
        cur = cur.parent;
      }
      return dep;
    };

    const rawSegments = [];
    for (const [bName, cfg] of dynByName.entries()) {
      const bone = this._getBone(bName);
      if (!bone) continue;
      // 跳过胸骨/贴皮微骨（Skin_S），防止皮肤网格撕裂，专注服装/裙摆/外套/丝带/头发/配饰
      if (bName.includes('Skin') || bName.includes('Bust')) continue;

      const dynChildren = bone.children.filter((ch) => dynByName.has(ch.name));
      if (dynChildren.length > 0) {
        for (const child of dynChildren) {
          const childCfg = dynByName.get(child.name) || cfg;
          const restOffset = child.position.clone();
          const len = restOffset.length();
          if (len < 0.004) continue;

          const isSkirt = /skirt/i.test(bName);
          const isRibbon = !isSkirt && /ribbon|strap|tie|sash|bow|tassel/i.test(bName);
          const isHair = cfg.part === 'hair' || /hair|pony|twin|bang|ahoge/i.test(bName);
          const isSkirtOrCloth = isSkirt || isRibbon || /smock|coat|cloak|cape|apron|sleeve|frill|pants|belt|hem|poncho/i.test(bName);

          // 柔和稳重手感：忠实原版参数并做防爆抖区间钳制
          const damping = clamp((cfg.damping ?? 0.4) * 1.15, 0.25, 0.85);
          const stiffness = clamp(
            (cfg.stiffness ?? 0.03) * 1.6 + (cfg.spring ?? 0.35) * 0.22,
            0.06,
            0.55
          );
          // 原版绑定姿态已内置自然垂坠感，微重力仅提供轻量垂坠倾向而不拉塌伞裙版型
          const gravityFactor = isHair ? 0.004 : (isSkirtOrCloth ? 0.003 : 0.002);
          // 区分部位拖动灵敏度：头发/丝带保持灵动大飘动，裙摆略收敛防高速猛拖穿腿
          const dragSensitivity = isHair
            ? clamp((cfg.wind ?? 1.0) * 1.18, 0.3, 1.45)
            : (isRibbon
              ? clamp((cfg.wind ?? 1.0) * 1.08, 0.25, 1.35)
              : (isSkirt
                ? clamp((cfg.wind ?? 1.0) * 0.65, 0.2, 0.82)
                : clamp((cfg.wind ?? 1.0) * 0.78, 0.2, 1.05)));

          const restLocalDir = restOffset.clone().normalize();
          const hasAsymLimit = isSkirt && Math.abs(restLocalDir.x) > 0.85;
          const axisSign = restLocalDir.x >= 0 ? 1 : -1;

          // 解析官方非对称限位（外飘内锁）与通用圆锥限幅
          let maxAngleRad = isHair ? (46 * DEG2RAD) : (52 * DEG2RAD);
          let minOutRad = -2 * DEG2RAD;
          let maxOutRad = 48 * DEG2RAD;
          let minSideRad = -22 * DEG2RAD;
          let maxSideRad = 22 * DEG2RAD;

          if (cfg.limit && cfg.limit.length === 3) {
            const uMinY = cfg.limit[1][0];
            const uMaxY = cfg.limit[1][1];
            const uMinZ = cfg.limit[2][0];
            const uMaxZ = cfg.limit[2][1];
            const maxDeg = Math.max(Math.abs(uMinY), Math.abs(uMaxY), Math.abs(uMinZ), Math.abs(uMaxZ));
            if (maxDeg >= 8 && maxDeg <= 95) {
              maxAngleRad = clamp(maxDeg * 1.05, 16, 68) * DEG2RAD;
            }
            if (hasAsymLimit) {
              // Unity axisZ=[uMinZ, uMaxZ] 经 X 镜像映射到 glTF rotZ=[-uMaxZ, -uMinZ]（正值=+Y 外翻，负值=-Y 内陷）
              const glMinOut = -uMaxZ;
              const glMaxOut = -uMinZ;
              // 内陷锁死：官方 uMaxZ<=0 时严禁内陷(0°)，否则最多微让 3°；外翻限 52° 防急拖翻裙
              minOutRad = clamp(Math.min(0, glMinOut), -3, 0) * DEG2RAD;
              maxOutRad = clamp(Math.max(12, glMaxOut), 12, 52) * DEG2RAD;
              // 侧向切线摆角（Unity axisY 映射至 glTF rotY=[-uMaxY, -uMinY]）
              if (uMinY === 0 && uMaxY === 0) {
                minSideRad = -10 * DEG2RAD;
                maxSideRad = 10 * DEG2RAD;
              } else {
                minSideRad = clamp(Math.min(0, -uMaxY), -28, 0) * DEG2RAD;
                maxSideRad = clamp(Math.max(0, -uMinY), 0, 28) * DEG2RAD;
              }
            }
          }

          const seg = {
            bone,
            child,
            name: bName,
            childName: child.name,
            depth: depthOf(bone),
            isSkirt,
            isRibbon,
            isSkirtOrCloth,
            isHair,
            hasAsymLimit,
            axisSign,
            restLocalDir,
            restOutLocalDir: new THREE.Vector3(0, axisSign, 0),
            length: len,
            mask: childCfg.mask || cfg.mask || (isHair ? 8 : 1),
            radius: clamp(childCfg.radius || cfg.radius || (isHair ? 0.012 : 0.028), 0.006, 0.065),
            extraLegMargin: 0,
            colRadiusBias: null,
            damping,
            stiffness,
            gravityFactor,
            dragSensitivity,
            maxAngleRad,
            minOutRad,
            maxOutRad,
            minSideRad,
            maxSideRad,
            currTip: new THREE.Vector3(),
            prevTip: new THREE.Vector3(),
            restWorldDir: new THREE.Vector3(),
          };
          rawSegments.push(seg);
          this.segmentByChildName.set(child.name, seg);
        }
      }
    }

    rawSegments.sort((a, b) => a.depth - b.depth);
    this.springSegments = rawSegments;

    // 逐对（弹簧骨 × 静态碰撞体）静息净空标定：
    //   - 若静息站姿本身已略小于标称半径，则将该对有效半径缩至 dRest - 2mm，杜绝任何服装在静止时被顶爆、穿层或高频抖动；
    //   - 若静息站姿有充足净空，则对腿部碰撞体叠加最多 +0.5 cm 安全余量（且严格不超过 dRest - 3mm）。
    this.root.updateMatrixWorld(true);
    this._bakeStaticColliders();
    const numCols = this.staticColliders.length;
    for (const seg of this.springSegments) {
      seg.bone.getWorldPosition(_vA);
      seg.child.getWorldPosition(_vB);
      _vMid.lerpVectors(_vA, _vB, 0.55);
      const biasArr = new Float32Array(numCols);
      for (let ci = 0; ci < numCols; ci++) {
        const col = this.staticColliders[ci];
        if (col.isFallback) {
          if (!seg.isSkirt) continue;
        } else if ((seg.mask & col.mask) === 0) {
          continue;
        }
        let minClear = 1e9;
        const pts = seg.isSkirt ? [_vB, _vMid] : [_vB];
        for (let pi = 0; pi < pts.length; pi++) {
          const pt = pts[pi];
          _vD.subVectors(col.wB, col.wA);
          const lenSq = _vD.lengthSq();
          const t = lenSq > 1e-8 ? clamp(_vE.subVectors(pt, col.wA).dot(_vD) / lenSq, 0, 1) : 0;
          _vF.copy(col.wA).addScaledVector(_vD, t);
          const r = col.wRA + (col.wRB - col.wRA) * t + seg.radius * (pi === 0 ? 1.0 : 0.90);
          const clear = pt.distanceTo(_vF) - r;
          if (clear < minClear) minClear = clear;
        }
        if (minClear < 0.002) {
          // 静息已相交或擦边：精准回退至静息内侧 2mm，保证静止 0 穿插、0 顶爆
          biasArr[ci] = minClear - 0.002;
        } else if (seg.isSkirt && col.isLegCollider && !col.isFallback) {
          // 静息有余量：叠加最多 +0.5cm 腿部安全余量，且留至少 3mm 静息缓冲区防微抖
          biasArr[ci] = clamp(minClear - 0.003, 0, LEG_EXTRA_MARGIN);
        }
      }
      seg.colRadiusBias = biasArr;
    }

    // 11. SwingChain 横向相邻裙片协同约束
    for (const ch of d.swingChains || []) {
      for (const layer of ch.layers || []) {
        const bones = layer.bones || [];
        const n = bones.length;
        if (n < 2) continue;
        const count = layer.around ? n : n - 1;
        for (let i = 0; i < count; i++) {
          const segA = this.segmentByChildName.get(bones[i]);
          const segB = this.segmentByChildName.get(bones[(i + 1) % n]);
          if (!segA || !segB || segA === segB) continue;
          const pA = new THREE.Vector3();
          const pB = new THREE.Vector3();
          segA.child.getWorldPosition(pA);
          segB.child.getWorldPosition(pB);
          const restDist = pA.distanceTo(pB);
          if (restDist > 0.005 && restDist < 0.35) {
            this.swingChainLinks.push({ segA, segB, restDist });
          }
        }
      }
    }
  }

  setEnabled(flag) {
    const next = Boolean(flag);
    if (this.enabled === next) return;
    this.enabled = next;
    if (!next) {
      this._restoreSecondaryBonesToRest();
    } else {
      this.reset();
    }
  }

  _restoreSecondaryBonesToRest() {
    for (const seg of this.springSegments) {
      const q = this.restLocalQuat.get(seg.bone);
      if (q) seg.bone.quaternion.copy(q);
    }
    const allDrivers = [
      ...this.humanoidDrivers,
      ...this.rotationDrivers,
      ...this.waistDrivers,
      ...this.skirtDrivers,
      ...this.ponchoDrivers,
      ...this.frillDrivers,
      ...this.hairDrivers,
    ];
    for (const drv of allDrivers) {
      const q = this.restLocalQuat.get(drv.bone);
      if (q) drv.bone.quaternion.copy(q);
    }
    this.root.updateMatrixWorld(true);
  }

  /**
   * 重置弹簧到当前骨骼姿势（换装、切角色或瞬移时调用，防止拉扯爆抖）
   */
  reset() {
    this.dragForce.set(0, 0, 0);
    this.dragLift = 0;
    this.lastSubDt = 1 / 60;
    this.root.updateMatrixWorld(true);
    this.root.getWorldPosition(this.lastRootWorldPos);
    for (const g of this.ikGoals) {
      g.smoothedOffset.set(0, 0, 0);
    }
    for (const seg of this.springSegments) {
      const q = this.restLocalQuat.get(seg.bone);
      if (q) seg.bone.quaternion.copy(q);
    }
    this.root.updateMatrixWorld(true);
    for (const seg of this.springSegments) {
      seg.child.getWorldPosition(seg.currTip);
      seg.prevTip.copy(seg.currTip);
    }
    this.initialized = true;
  }

  /**
   * 接收原生 macOS 窗口拖动或画布交互的瞬时速度脉冲（单位：近似 m/s，屏幕坐标 dx 向右、dy 向上）
   * 采用 tanh 软饱和曲线：慢拖灵动跟手，极速猛甩平滑封顶防穿透与爆抖。
   */
  addWindowImpulse(vx, vy) {
    if (!this.enabled) return;
    const fx = 3.8 * Math.tanh(-vx / 2.8);
    const fy = 2.8 * Math.tanh(-vy / 2.6);
    this.dragForce.x = clamp(this.dragForce.x * 0.50 + fx * 0.65, -4.0, 4.0);
    this.dragForce.y = clamp(this.dragForce.y * 0.50 + fy * 0.58, -3.0, 3.0);
    // 水平高速拖动时附加轻盈气流微抬（发梢/裙摆微微扬起，裙摆在求解阶段单独限制防翻裙）
    const horizSpeed = Math.abs(fx);
    this.dragLift = Math.max(this.dragLift, clamp(horizSpeed * 0.22, 0, 0.72));
  }

  update(dt) {
    if (!this.enabled || !this.data) return;
    const safeDt = clamp(dt || 0.016, 0.001, 0.033);

    if (!this.initialized) {
      this.reset();
      return;
    }

    // 1. 先执行手部防穿衣 2-Bone Arm IK（基于本帧动画最新姿态）
    this.root.updateMatrixWorld(true);
    this._solveHandIK(safeDt);

    // 2. 执行官方 Quartz 辅助骨驱动（*_H 扭转骨、裙摆锚点、头发锚点、披肩、荷叶边、腰侧）
    this.root.updateMatrixWorld(true);
    this._solveBoneDrivers();

    // 3. 烘焙静态碰撞体世界坐标并推进 SpringBone 弹簧物理 + 拖动惯性飘起
    this.root.updateMatrixWorld(true);
    this._bakeStaticColliders();
    this._solveSpringBones(safeDt);

    // 衰减窗口拖动惯性（松手后柔和回落）
    const decay = Math.exp(-safeDt * 6.5);
    this.dragForce.multiplyScalar(decay);
    this.dragLift *= Math.exp(-safeDt * 5.2);
    if (this.dragForce.lengthSq() < 1e-5) this.dragForce.set(0, 0, 0);
    if (this.dragLift < 1e-4) this.dragLift = 0;

    this.root.updateMatrixWorld(true);
  }

  // =========================================================================
  // Pass 1: 手部防穿衣 2-Bone Analytic Arm IK
  // =========================================================================
  _solveHandIK(dt) {
    if (!this.ikGoals.length) return;

    // 烘焙 IK 碰撞体（主要在 Hips 上的官方锥台胶囊 + 轻度躯干保护）
    const activeCapsules = [];
    for (const c of this.ikColliders) {
      // Top = offset，Bot = offset - (0, length, 0)（沿 Hips 局部向下覆盖腰臀至裙摆）
      const pTop = _vA.copy(c.offset).applyMatrix4(c.bone.matrixWorld).clone();
      const pBot = _vB.set(c.offset.x, c.offset.y - c.length, c.offset.z)
        .applyMatrix4(c.bone.matrixWorld).clone();
      activeCapsules.push({
        pTop,
        pBot,
        rTop: c.rTop,
        rBot: c.rBot,
        weight: c.weight,
        dampArea: c.dampArea,
      });
    }

    // 补充温和的躯干中心碰撞胶囊，防止手掌在胸口/腰腹动作里深入躯干内部
    if (this.spine1Bone && this.spine2Bone) {
      const p1 = new THREE.Vector3();
      const p2 = new THREE.Vector3();
      this.spine1Bone.getWorldPosition(p1);
      this.spine2Bone.getWorldPosition(p2);
      activeCapsules.push({
        pTop: p2,
        pBot: p1,
        rTop: 0.088 + HAND_IK_EXTRA_MARGIN,
        rBot: 0.085 + HAND_IK_EXTRA_MARGIN,
        weight: 0.65,
        dampArea: 0.015,
      });
    }

    if (!activeCapsules.length) return;

    const smoothAlpha = clamp(dt * 18, 0.15, 0.7);

    for (const g of this.ikGoals) {
      // 取手腕与掌心偏移点
      const handWorld = _vC.copy(g.offset).applyMatrix4(g.hand.matrixWorld);
      _vPush.set(0, 0, 0);

      for (const cap of activeCapsules) {
        const pen = collidePointWithTaperedCapsule(
          handWorld, cap.pTop, cap.pBot, cap.rTop, cap.rBot, g.radius, _vG
        );
        if (pen > 0) {
          // 柔和阻尼过渡区，防止擦边抖动
          const softFactor = pen < cap.dampArea ? (pen / cap.dampArea) : 1.0;
          const pushMag = pen * cap.weight * (0.5 + 0.5 * softFactor);
          _vPush.addScaledVector(_vG, pushMag);
        }
      }

      // 限制单次最大外推距离（12cm），防止极端动作拉断手臂
      const pushLen = _vPush.length();
      if (pushLen > 0.12) {
        _vPush.multiplyScalar(0.12 / pushLen);
      }

      g.smoothedOffset.lerp(_vPush, smoothAlpha);
      if (g.smoothedOffset.lengthSq() < 1e-7) continue;

      this._applyTwoBoneArmIK(g, g.smoothedOffset);
    }
  }

  _applyTwoBoneArmIK(g, worldOffset) {
    const upper = g.upper;
    const lower = g.lower;
    const hand = g.hand;

    // 保存原手腕世界朝向，IK 完成后还原手掌/手指姿态
    hand.getWorldQuaternion(_qE);

    const pS = _vA;
    const pE = _vB;
    const pH = _vC;
    upper.getWorldPosition(pS);
    lower.getWorldPosition(pE);
    hand.getWorldPosition(pH);

    const target = _vD.copy(pH).add(worldOffset);

    // 限制目标在臂展 99.4% 内，防止肘部奇异锁死
    const a = g.lenUpper;
    const b = g.lenLower;
    const toTarget = _vE.subVectors(target, pS);
    let dist = toTarget.length();
    const minDist = Math.abs(a - b) + 0.015;
    const maxDist = (a + b) * 0.994;
    if (dist < minDist) {
      if (dist > 1e-5) toTarget.multiplyScalar(minDist / dist);
      else toTarget.set(0, -minDist, 0);
      dist = minDist;
    } else if (dist > maxDist) {
      toTarget.multiplyScalar(maxDist / dist);
      dist = maxDist;
    }

    // 1. 先计算上臂指向新目标的期望肘部夹角（余弦定理）
    const cosAngleS = clamp((a * a + dist * dist - b * b) / (2 * a * dist), -1, 1);
    const angleS = Math.acos(cosAngleS);

    // 保持原始肘部弯曲平面（Pole 方向 = 当前肘部垂直于肩-手连线的分量）
    const curS2H = _vF.subVectors(pH, pS).normalize();
    const curS2E = _vG.subVectors(pE, pS);
    const pole = _vH.copy(curS2E).addScaledVector(curS2H, -curS2E.dot(curS2H));
    if (pole.lengthSq() < 1e-6) {
      pole.set(0, 0, -1); // 兜底向后弯肘
    } else {
      pole.normalize();
    }

    const dirTarget = _vF.copy(toTarget).divideScalar(dist);
    // 正交化 pole 使其垂直于 dirTarget
    pole.addScaledVector(dirTarget, -pole.dot(dirTarget));
    if (pole.lengthSq() < 1e-6) return;
    pole.normalize();

    // 新的上臂世界方向与新肘部世界坐标
    const newUpperDir = _vI.copy(dirTarget).multiplyScalar(Math.cos(angleS))
      .addScaledVector(pole, Math.sin(angleS)).normalize();
    const curUpperDir = _vG.subVectors(pE, pS).normalize();

    // 旋转上臂
    _qA.setFromUnitVectors(curUpperDir, newUpperDir);
    upper.getWorldQuaternion(_qB);
    _qB.premultiply(_qA);
    upper.parent.getWorldQuaternion(_qC);
    upper.quaternion.copy(_qC.invert().multiply(_qB));
    upper.updateMatrixWorld(true);

    // 旋转小臂对准 target
    lower.getWorldPosition(pE);
    hand.getWorldPosition(pH);
    const curLowerDir = _vG.subVectors(pH, pE).normalize();
    const newLowerDir = _vI.subVectors(pS.clone().add(toTarget), pE).normalize();
    _qA.setFromUnitVectors(curLowerDir, newLowerDir);
    lower.getWorldQuaternion(_qB);
    _qB.premultiply(_qA);
    lower.parent.getWorldQuaternion(_qC);
    lower.quaternion.copy(_qC.invert().multiply(_qB));
    lower.updateMatrixWorld(true);

    // 还原手掌原世界旋转，保持手势自然
    lower.getWorldQuaternion(_qC);
    hand.quaternion.copy(_qC.invert().multiply(_qE));
    hand.updateMatrixWorld(true);
  }

  // =========================================================================
  // Pass 2: 官方 Quartz 辅助骨驱动（*_H / Skirt_A / Poncho / Frill / Hair_A）
  // =========================================================================
  _solveBoneDrivers() {
    // 2.1 肢体扭转辅助骨 (*_Roll_H, *_H)
    for (const h of this.humanoidDrivers) {
      const refRest = this.restLocalQuat.get(h.ref);
      const boneRest = this.restLocalQuat.get(h.bone);
      if (!refRest || !boneRest) continue;
      // qDelta = rest^-1 * cur
      _qA.copy(refRest).invert().multiply(h.ref.quaternion);
      const twist = clamp(extractTwistX(_qA) * h.coeff, -65 * DEG2RAD, 65 * DEG2RAD);
      _qB.setFromAxisAngle(_vAxis.set(1, 0, 0), twist);
      h.bone.quaternion.copy(boneRest).multiply(_qB);
    }

    // 2.2 Rotation Drivers (肘/膝弯曲补肉骨)
    for (const r of this.rotationDrivers) {
      const refRest = this.restLocalQuat.get(r.ref);
      const boneRest = this.restLocalQuat.get(r.bone);
      if (!refRest || !boneRest) continue;
      _qA.copy(refRest).invert().multiply(r.ref.quaternion);
      _eA.setFromQuaternion(_qA, 'XYZ');
      const rx = clamp(_eA.x * r.coeff[0], -55 * DEG2RAD, 55 * DEG2RAD);
      const ry = clamp(_eA.y * r.coeff[1], -55 * DEG2RAD, 55 * DEG2RAD);
      const rz = clamp(_eA.z * r.coeff[2], -55 * DEG2RAD, 55 * DEG2RAD);
      _qB.setFromEuler(_eA.set(rx, ry, rz, 'XYZ'));
      r.bone.quaternion.copy(boneRest).multiply(_qB);
    }

    // 2.3 Waist Drivers (LeftWaist_H / RightWaist_H)
    for (const w of this.waistDrivers) {
      const refRest = this.restLocalQuat.get(w.ref);
      const boneRest = this.restLocalQuat.get(w.bone);
      if (!refRest || !boneRest) continue;
      _qA.copy(refRest).invert().multiply(w.ref.quaternion);
      _qB.identity().slerp(_qA, w.weight * 0.35);
      w.bone.quaternion.copy(boneRest).multiply(_qB);
    }

    // 2.4 Skirt Anchor Drivers (*Skirt_A 随大腿抬起自动掀开)
    for (const s of this.skirtDrivers) {
      const refRest = this.restLocalQuat.get(s.ref);
      const boneRest = this.restLocalQuat.get(s.bone);
      if (!refRest || !boneRest) continue;
      _qA.copy(refRest).invert().multiply(s.ref.quaternion);
      _eA.setFromQuaternion(_qA, 'XYZ');
      // 转回 Unity 符号系计算官方 inner/outer 系数与限幅，再映回 glTF
      const ux = _eA.x * RAD2DEG;
      const uy = -_eA.y * RAD2DEG;
      const uz = -_eA.z * RAD2DEG;

      const evalAxis = (deg, innerC, outerC, minD, maxD) => {
        const c = deg >= 0 ? outerC : innerC;
        return clamp(deg * c * 0.55, Math.max(-55, minD), Math.min(55, maxD));
      };
      const outUx = evalAxis(ux, s.inner[0], s.outer[0], s.min[0], s.max[0]);
      const outUy = evalAxis(uy, s.inner[1], s.outer[1], s.min[1], s.max[1]);
      const outUz = evalAxis(uz, s.inner[2], s.outer[2], s.min[2], s.max[2]);

      _qB.setFromEuler(_eA.set(outUx * DEG2RAD, -outUy * DEG2RAD, -outUz * DEG2RAD, 'XYZ'));
      s.bone.quaternion.copy(boneRest).multiply(_qB);
    }

    // 2.5 Poncho & Frill Drivers（抬臂时自动抬起披肩与袖口荷叶边）
    for (const p of this.ponchoDrivers) {
      const refRest = this.restLocalQuat.get(p.ref);
      const boneRest = this.restLocalQuat.get(p.bone);
      if (!refRest || !boneRest) continue;
      _qA.copy(refRest).invert().multiply(p.ref.quaternion);
      _eA.setFromQuaternion(_qA, 'XYZ');
      const degZ = clamp(_eA.z * RAD2DEG * p.lerp, Math.min(p.outerLimit, p.innerLimit), Math.max(p.outerLimit, p.innerLimit));
      _qB.setFromEuler(_eA.set(0, 0, clamp(degZ, -45, 55) * DEG2RAD, 'XYZ'));
      p.bone.quaternion.copy(boneRest).multiply(_qB);
    }
    for (const fr of this.frillDrivers) {
      const refRest = this.restLocalQuat.get(fr.ref);
      const boneRest = this.restLocalQuat.get(fr.bone);
      if (!refRest || !boneRest) continue;
      _qA.copy(refRest).invert().multiply(fr.ref.quaternion);
      _eA.setFromQuaternion(_qA, 'XYZ');
      const rx = clamp(_eA.x * fr.inner[0] * 0.45, -35 * DEG2RAD, 35 * DEG2RAD);
      const rzCoeff = _eA.z < 0 ? fr.outerMinus[2] : fr.outerPlus[2];
      const rz = clamp(_eA.z * rzCoeff * 0.5, -35 * DEG2RAD, 35 * DEG2RAD);
      _qB.setFromEuler(_eA.set(rx, 0, rz, 'XYZ'));
      fr.bone.quaternion.copy(boneRest).multiply(_qB);
    }

    // 2.6 Hair Anchor Drivers (*Hair_A 随抬头/转头避让颈肩)
    if (this.headBone) {
      const headRest = this.restLocalQuat.get(this.headBone);
      const neckRest = this.neckBone ? this.restLocalQuat.get(this.neckBone) : null;
      if (headRest) {
        _qA.copy(headRest).invert().multiply(this.headBone.quaternion);
        _eA.setFromQuaternion(_qA, 'XYZ');
        const hx = _eA.x * RAD2DEG;
        const hy = -_eA.y * RAD2DEG;
        const hz = -_eA.z * RAD2DEG;

        let nx = 0, ny = 0, nz = 0;
        if (this.neckBone && neckRest) {
          _qB.copy(neckRest).invert().multiply(this.neckBone.quaternion);
          _eA.setFromQuaternion(_qB, 'XYZ');
          nx = _eA.x * RAD2DEG;
          ny = -_eA.y * RAD2DEG;
          nz = -_eA.z * RAD2DEG;
        }

        for (const hr of this.hairDrivers) {
          const boneRest = this.restLocalQuat.get(hr.bone);
          if (!boneRest) continue;
          const ox = clamp(hx * hr.headRot[0], hr.headMin[0], hr.headMax[0]) * 0.45
            + clamp(nx * hr.neckRot[0], hr.neckMin[0], hr.neckMax[0]) * 0.45;
          const oy = clamp(hy * hr.headRot[1], hr.headMin[1], hr.headMax[1]) * 0.45
            + clamp(ny * hr.neckRot[1], hr.neckMin[1], hr.neckMax[1]) * 0.45;
          const oz = clamp(hz * hr.headRot[2], hr.headMin[2], hr.headMax[2]) * 0.45
            + clamp(nz * hr.neckRot[2], hr.neckMin[2], hr.neckMax[2]) * 0.45;
          _qC.setFromEuler(_eA.set(
            clamp(ox, -35, 35) * DEG2RAD,
            -clamp(oy, -35, 35) * DEG2RAD,
            -clamp(oz, -35, 35) * DEG2RAD,
            'XYZ'
          ));
          hr.bone.quaternion.copy(boneRest).multiply(_qC);
        }
      }
    }
  }

  // =========================================================================
  // Pass 3: 烘焙静态碰撞体 & 弹簧物理 + 碰撞弹开 + 拖动飘起
  // =========================================================================
  _bakeStaticColliders() {
    for (const c of this.staticColliders) {
      const m = c.bone.matrixWorld;
      if (c.type === 0) {
        // Sphere
        c.wA.copy(c.a).applyMatrix4(m);
        c.wB.copy(c.wA);
        c.wRA = c.rA;
        c.wRB = c.rA;
      } else if (c.type === 2) {
        // Bone-to-child tapered capsule（对称沿骨轴向，避免左右腿局部 Y 轴反向引起的前后偏移不对称）
        c.bone.getWorldPosition(c.wA);
        if (c.childBone) {
          c.childBone.getWorldPosition(c.wB);
          if (!c.isFallback) {
            _vD.subVectors(c.wB, c.wA);
            const segLen = _vD.length();
            if (segLen > 1e-4) {
              const insetA = clamp(-c.a.x, -0.04, segLen * 0.40);
              if (Math.abs(insetA) > 1e-4) {
                c.wA.addScaledVector(_vD, insetA / segLen);
              }
            }
          }
        } else {
          c.wB.copy(c.wA);
        }
        c.wRA = c.rA;
        c.wRB = c.rB;
      } else {
        // type === 1: 轴向锥台胶囊（b.x = 0:X, 1:Y, 2:Z；b.y = 总高）
        const axisIdx = Math.round(c.b.x);
        const totalH = Math.max(0, c.b.y);
        const segHalf = Math.max(0, (totalH - c.rA - c.rB) * 0.5);
        if (axisIdx === 0) {
          // Unity X 取反映射到 glTF X，故 Unity -X(rA) = glTF +X，Unity +X(rB) = glTF -X
          _vA.set(c.a.x + segHalf, c.a.y, c.a.z);
          _vB.set(c.a.x - segHalf, c.a.y, c.a.z);
        } else if (axisIdx === 1) {
          _vA.set(c.a.x, c.a.y - segHalf, c.a.z);
          _vB.set(c.a.x, c.a.y + segHalf, c.a.z);
        } else {
          _vA.set(c.a.x, c.a.y, c.a.z - segHalf);
          _vB.set(c.a.x, c.a.y, c.a.z + segHalf);
        }
        c.wA.copy(_vA).applyMatrix4(m);
        c.wB.copy(_vB).applyMatrix4(m);
        c.wRA = c.rA;
        c.wRB = c.rB;
      }
    }
  }

  /**
   * 对单段骨骼执行“外飘内锁”官方非对称限位或通用圆锥限幅（就地修改 seg.currTip）
   */
  _applyAngleLimit(seg, headPos, restWorldQuat) {
    const finalDir = _vD.subVectors(seg.currTip, headPos);
    const lenSq = finalDir.lengthSq();
    if (lenSq < 1e-10) {
      seg.currTip.copy(headPos).addScaledVector(seg.restWorldDir, seg.length);
      return false;
    }
    finalDir.divideScalar(Math.sqrt(lenSq));

    if (seg.hasAsymLimit) {
      // 转入骨骼静息局部坐标系：s*x 沿骨向下、s*y 向外(+)/向内(-)、z 沿裙边切向
      _qInvRest.copy(restWorldQuat).invert();
      _vLocal.copy(finalDir).applyQuaternion(_qInvRest);
      const s = seg.axisSign;
      const lx = _vLocal.x * s;
      const ly = _vLocal.y * s;
      const lz = _vLocal.z * s;

      const baseX = Math.max(0.05, lx);
      const angOut = Math.atan2(ly, baseX);
      const angSide = Math.atan2(-lz, baseX);
      const cOut = clamp(angOut, seg.minOutRad, seg.maxOutRad);
      const cSide = clamp(angSide, seg.minSideRad, seg.maxSideRad);

      if (Math.abs(cOut - angOut) > 1e-4 || Math.abs(cSide - angSide) > 1e-4 || lx < 0.05) {
        const cosO = Math.cos(cOut);
        const sinO = Math.sin(cOut);
        const cosS = Math.cos(cSide);
        const sinS = Math.sin(cSide);
        _vLocal.set(cosO * cosS * s, sinO * s, -cosO * sinS * s).normalize();
        finalDir.copy(_vLocal).applyQuaternion(restWorldQuat).normalize();
        seg.currTip.copy(headPos).addScaledVector(finalDir, seg.length);
        return true;
      }
      return false;
    }

    const dot = clamp(seg.restWorldDir.dot(finalDir), -1, 1);
    const angle = Math.acos(dot);
    if (angle > seg.maxAngleRad && angle > 1e-4) {
      _vAxis.crossVectors(seg.restWorldDir, finalDir);
      if (_vAxis.lengthSq() > 1e-8) {
        _vAxis.normalize();
        _qB.setFromAxisAngle(_vAxis, seg.maxAngleRad);
        finalDir.copy(seg.restWorldDir).applyQuaternion(_qB).normalize();
        seg.currTip.copy(headPos).addScaledVector(finalDir, seg.length);
        return true;
      }
    }
    return false;
  }

  /**
   * 对单段骨骼执行中点 + 尾端双点静态碰撞体贴面投影（精确 1.0 投影，零过冲、零抖动，带裙摆防穿轴外推保护）
   */
  _collideSegmentWithStatics(seg, headPos, restOutWorldDir, maxIters) {
    const segMask = seg.mask;
    const segRadius = seg.radius;
    const biasArr = seg.colRadiusBias;
    let resolvedAny = false;

    for (let it = 0; it < maxIters; it++) {
      let hitAny = false;
      _vMid.lerpVectors(headPos, seg.currTip, 0.55);

      for (let ci = 0; ci < this.staticColliders.length; ci++) {
        const col = this.staticColliders[ci];
        if (col.isFallback) {
          if (!seg.isSkirt) continue;
        } else if ((segMask & col.mask) === 0) {
          continue;
        }

        const pairBias = biasArr ? biasArr[ci] : 0;
        const ptRadiusTip = segRadius + pairBias;

        // 1. 尾端精确贴面碰撞（系数 1.00，杜绝过冲引发的 60Hz 弹跳抖动）
        const penTip = collidePointWithTaperedCapsule(
          seg.currTip, col.wA, col.wB, col.wRA, col.wRB, ptRadiusTip, _vPush
        );
        if (penTip > 1e-5) {
          if (seg.isSkirt && col.isLegCollider && restOutWorldDir) {
            const outDot = _vPush.dot(restOutWorldDir);
            if (outDot < -0.12) {
              // 仅在真正越过大腿中轴线时平滑偏转至大腿外侧，不附加突变 extraDepth 跳跃
              _vPush.addScaledVector(restOutWorldDir, 0.85 - outDot).normalize();
            }
          }
          seg.currTip.addScaledVector(_vPush, penTip);
          hitAny = true;
        }

        // 2. 裙摆中段（55%）仅对腿/臀碰撞体温和防切入（系数 0.72，无过冲，避免与手臂产生双向夹击）
        if (seg.isSkirt && col.isLegCollider) {
          const ptRadiusMid = segRadius * 0.90 + pairBias;
          const penMid = collidePointWithTaperedCapsule(
            _vMid, col.wA, col.wB, col.wRA, col.wRB, ptRadiusMid, _vPush
          );
          if (penMid > 1e-5) {
            if (restOutWorldDir && _vPush.dot(restOutWorldDir) < -0.12) {
              _vPush.addScaledVector(restOutWorldDir, 0.85).normalize();
            }
            seg.currTip.addScaledVector(_vPush, penMid * 0.72);
            hitAny = true;
          }
        }
      }

      if (!hitAny) break;
      resolvedAny = true;
      // 碰撞后立刻维持骨骼段长
      _vD.subVectors(seg.currTip, headPos);
      if (_vD.lengthSq() > 1e-10) {
        _vD.normalize().multiplyScalar(seg.length);
        seg.currTip.copy(headPos).add(_vD);
      }
    }

    return resolvedAny;
  }

  _writeSegmentBoneRotation(seg, headPos, restWorldQuat) {
    const finalDir = _vD.subVectors(seg.currTip, headPos);
    if (finalDir.lengthSq() > 1e-10) {
      finalDir.normalize();
    } else {
      finalDir.copy(seg.restWorldDir);
    }
    _qB.setFromUnitVectors(seg.restWorldDir, finalDir);
    _qC.copy(_qB).multiply(restWorldQuat); // 目标世界四元数
    seg.bone.parent.getWorldQuaternion(_qD);
    seg.bone.quaternion.copy(_qD.invert().multiply(_qC));
    seg.bone.updateMatrix();
    seg.bone.matrixWorld.multiplyMatrices(seg.bone.parent.matrixWorld, seg.bone.matrix);
  }

  _solveSpringBones(dt) {
    if (!this.springSegments.length) return;

    // 检测根节点瞬移（例如切换角色/大跳变），自动重置防止甩飞
    this.root.getWorldPosition(_vA);
    if (_vA.distanceToSquared(this.lastRootWorldPos) > 0.25) {
      this.reset();
      return;
    }
    this.lastRootWorldPos.copy(_vA);

    const dragSpeed = this.dragForce.length();
    const hasDrag = dragSpeed > 1e-3 || this.dragLift > 1e-4;
    // 固定 2 子步迭代：完全避免 1↔2↔3 子步切换顿挫，同时保证高速拖窗平滑防穿腿
    const subSteps = 2;
    const subDt = dt / subSteps;
    const dtRatio = subDt / 0.016667;
    const velScaleLimit = 1 / Math.sqrt(subSteps);
    const firstStepVelScale = clamp(subDt / Math.max(this.lastSubDt, 0.002), 0.5, 1.8);

    for (let step = 0; step < subSteps; step++) {
      const velDtScale = step === 0 ? firstStepVelScale : 1.0;
      // 将所有弹簧骨恢复至静息局部旋转，逐层计算目标静息尾端并推进 Verlet 积分
      for (let si = 0; si < this.springSegments.length; si++) {
        const seg = this.springSegments[si];
        const restQ = this.restLocalQuat.get(seg.bone);
        if (restQ) seg.bone.quaternion.copy(restQ);
      }
      this.root.updateMatrixWorld(true);

      for (let si = 0; si < this.springSegments.length; si++) {
        const seg = this.springSegments[si];
        const bone = seg.bone;
        bone.parent.updateMatrixWorld(false);
        const restQ = this.restLocalQuat.get(bone);
        bone.quaternion.copy(restQ);
        bone.updateMatrix();
        bone.matrixWorld.multiplyMatrices(bone.parent.matrixWorld, bone.matrix);

        // 骨骼原点世界坐标
        const headPos = _vA.setFromMatrixPosition(bone.matrixWorld);
        // 理想静息尾端世界方向与坐标
        bone.getWorldQuaternion(_qA);
        seg.restWorldDir.copy(seg.restLocalDir).applyQuaternion(_qA).normalize();
        const restTip = _vB.copy(headPos).addScaledVector(seg.restWorldDir, seg.length);
        const restOutWorldDir = seg.isSkirt
          ? _vOut.copy(seg.restOutLocalDir).applyQuaternion(_qA).normalize()
          : null;

        // Verlet 速度项（连续缩放 + 紧限速，杜绝帧率抖动）
        const vel = _vC.subVectors(seg.currTip, seg.prevTip).multiplyScalar(velDtScale);
        const maxVel = (seg.length * 0.25 + 0.014) * velScaleLimit;
        const velLen = vel.length();
        if (velLen > maxVel) vel.multiplyScalar(maxVel / velLen);
        vel.multiplyScalar(Math.pow(1 - seg.damping, dtRatio));

        // 备份当前位置到 prevTip
        seg.prevTip.copy(seg.currTip);

        // 推进位置：惯性 + 弹性回复至静息姿态 + 微重力
        seg.currTip.add(vel);
        const stiffStep = clamp(seg.stiffness * dtRatio, 0.025, 0.65);
        seg.currTip.lerp(restTip, stiffStep);
        seg.currTip.y -= seg.gravityFactor * seg.length * dtRatio;

        // 注入鼠标拖动窗口时的惯性飘起力（头发/丝带保持灵动，裙摆迎风侧衰减防压腿、向下急拖限掀防翻裙）
        if (hasDrag) {
          const forceScale = seg.dragSensitivity * seg.length * subDt * 1.32;
          if (seg.isSkirt && restOutWorldDir) {
            _vJ.set(this.dragForce.x, 0, 0);
            const outDot = _vJ.dot(restOutWorldDir);
            if (outDot < 0) {
              // 迎风侧剥离 90% 向腿内挤压分量，仅保留顺腿侧滑分量
              _vJ.addScaledVector(restOutWorldDir, -outDot * 0.90);
            }
            const upY = this.dragForce.y > 0
              ? (Math.min(this.dragForce.y, 0.85) * 0.28 + this.dragLift * 0.26)
              : (this.dragForce.y * 0.55 + this.dragLift * 0.26);
            seg.currTip.x += _vJ.x * forceScale;
            seg.currTip.y += upY * forceScale;
            seg.currTip.z += _vJ.z * forceScale;
          } else {
            seg.currTip.x += this.dragForce.x * forceScale;
            seg.currTip.y += (this.dragForce.y + this.dragLift) * forceScale;
          }
        }

        // 长度约束 #1
        _vD.subVectors(seg.currTip, headPos);
        if (_vD.lengthSq() > 1e-10) {
          _vD.normalize().multiplyScalar(seg.length);
          seg.currTip.copy(headPos).add(_vD);
        } else {
          seg.currTip.copy(restTip);
        }

        // 1) 单向先执行官方非对称限位（同步修正 prevTip 剥离限位硬弹跳速度）
        _vPreCol.copy(seg.currTip);
        if (this._applyAngleLimit(seg, headPos, _qA)) {
          _vDelta.subVectors(seg.currTip, _vPreCol);
          seg.prevTip.addScaledVector(_vDelta, 0.85);
        }

        // 2) 中点 + 尾端精确贴面碰撞（记录碰撞前位置，同步阻尼 prevTip 实现无抖动非弹性滑动接触）
        _vPreCol.copy(seg.currTip);
        const hitCol = this._collideSegmentWithStatics(seg, headPos, restOutWorldDir, seg.isSkirtOrCloth ? 2 : 1);
        if (hitCol) {
          _vDelta.subVectors(seg.currTip, _vPreCol);
          // 剥离碰撞投影位移引发的虚假弹跳动能，并温和增加接触摩擦阻尼，彻底消除 60Hz 颤抖
          seg.prevTip.addScaledVector(_vDelta, 0.92);
          seg.prevTip.lerp(seg.currTip, 0.25);
        }

        // 写回本段骨骼旋转并即时更新矩阵供子段使用
        this._writeSegmentBoneRotation(seg, headPos, _qA);
      }

      // 横向相邻裙片轻量协同（同步修正 prevTip 防引入回弹抖动，并保证碰撞优先生效）
      if (this.swingChainLinks.length > 0 && step === subSteps - 1) {
        let anyPulled = false;
        for (let i = 0; i < this.swingChainLinks.length; i++) {
          const link = this.swingChainLinks[i];
          _vA.subVectors(link.segB.currTip, link.segA.currTip);
          const d = _vA.length();
          const maxDist = link.restDist * 1.32;
          if (d > maxDist && d > 1e-5) {
            const pull = (d - maxDist) * 0.14 / d;
            link.segA.currTip.addScaledVector(_vA, pull);
            link.segA.prevTip.addScaledVector(_vA, pull * 0.85);
            link.segB.currTip.addScaledVector(_vA, -pull);
            link.segB.prevTip.addScaledVector(_vA, -pull * 0.85);
            anyPulled = true;
          }
        }
        if (anyPulled) {
          for (let si = 0; si < this.springSegments.length; si++) {
            const seg = this.springSegments[si];
            if (!seg.isSkirt) continue;
            const bone = seg.bone;
            bone.parent.updateMatrixWorld(false);
            const restQ = this.restLocalQuat.get(bone);
            bone.quaternion.copy(restQ);
            bone.updateMatrix();
            bone.matrixWorld.multiplyMatrices(bone.parent.matrixWorld, bone.matrix);
            const headPos = _vA.setFromMatrixPosition(bone.matrixWorld);
            bone.getWorldQuaternion(_qA);
            seg.restWorldDir.copy(seg.restLocalDir).applyQuaternion(_qA).normalize();
            const restOutWorldDir = _vOut.copy(seg.restOutLocalDir).applyQuaternion(_qA).normalize();
            _vD.subVectors(seg.currTip, headPos);
            if (_vD.lengthSq() > 1e-10) {
              _vD.normalize().multiplyScalar(seg.length);
              seg.currTip.copy(headPos).add(_vD);
            }
            _vPreCol.copy(seg.currTip);
            if (this._collideSegmentWithStatics(seg, headPos, restOutWorldDir, 1)) {
              _vDelta.subVectors(seg.currTip, _vPreCol);
              seg.prevTip.addScaledVector(_vDelta, 0.92);
            }
            this._writeSegmentBoneRotation(seg, headPos, _qA);
          }
        }
      }
    }
    this.lastSubDt = subDt;
  }
}
