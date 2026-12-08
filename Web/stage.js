import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRMAnimationLoaderPlugin, createVRMAnimationClip } from '@pixiv/three-vrm-animation';
import { createAvatarAdapter } from './avatar_adapter.js';
import { catalogUrl, assetUrl, postNativeMessage } from './bridge.js';

const REF_HIPS_Y = 0.8935255;

// 第二层「自主轻度小动作」筛选规则：温和情绪 + 排除强反应/对话感过强动作
const AUTONOMOUS_ALLOWED_MOODS = new Set(['friendly', 'thinking', 'shy', 'happy', 'proud']);
const AUTONOMOUS_EXCLUDED_VERBS = new Set([
  'ojigi', 'report', 'no', 'yubisasi', 'bye', 'janken', 'akkanbe', 'takawarai', 'koufun',
]);
const AUTONOMOUS_PREFERRED_VERBS = new Set([
  'think', 'look', 'check', 'kohon', 'warau', 'anshin', 'uttori',
  'tanoshimu', 'tsubuyaku', 'tereru', 'mojimoji', 'stand', 'stand-react', 'oneoff', 'inoru',
]);

function randRange(min, max) {
  return min + Math.random() * (max - min);
}

const canvas = document.getElementById('stageCanvas');

// 透明 WebGLRenderer（启用 stencil 供眼部虹膜/高光裁剪；每帧 render 后立即 3x3 readPixels 做零开销精准穿透）
const renderer = new THREE.WebGLRenderer({
  canvas,
  alpha: true,
  antialias: true,
  stencil: true,
  premultipliedAlpha: false,
  preserveDrawingBuffer: true,
  powerPreference: 'high-performance',
});
renderer.setClearColor(0x000000, 0);
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;
renderer.toneMappingExposure = 1.0;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(34, 380 / 520, 0.05, 40);
camera.position.set(0, 1.02, 2.85);
camera.lookAt(0, 0.84, 0);

// 柔和三点工作室光照（供 VRM MToon 与通用 PBR GLB 正常受光；CustomNprAdapter 使用独立卡通着色器不受影响）
const hemiLight = new THREE.HemisphereLight(0xfff7fb, 0x3b455e, 1.45);
scene.add(hemiLight);

const keyLight = new THREE.DirectionalLight(0xffffff, 1.32);
keyLight.position.set(1.8, 2.8, 2.6);
scene.add(keyLight);

const rimLight = new THREE.DirectionalLight(0xcbe2ff, 0.68);
rimLight.position.set(-2.0, 1.7, -2.2);
scene.add(rimLight);

const modelPivot = new THREE.Group();
scene.add(modelPivot);

const gltfLoader = new GLTFLoader();
const clock = new THREE.Clock();
const hitPixelBuf = new Uint8Array(3 * 3 * 4);

const state = {
  catalog: null,
  motions: [],
  idleLoops: [],
  characterStyles: {},
  charMap: new Map(),

  charCode: '',
  outfitId: '',
  hipsRestY: REF_HIPS_Y,
  loadToken: 0,
  motionToken: 0,
  idleToken: 0,

  adapter: null,
  currentRoot: null,
  physicsDataCache: new Map(),
  mixer: null,
  idleAction: null,
  currentIdleClip: null,
  currentIdleBundle: 'mot_photo_chr_cmmn_stand-idle-002_lp',
  recentIdleBundles: [],
  pokeAction: null,
  pokeClip: null,
  embeddedClipIndex: 0,
  isAutonomousAction: false,
  embeddedIdleClip: null,
  motionClipCache: new Map(),
  idleClipCache: new Map(),
  recentMotionBundles: [],
  lastMotionVerb: null,

  // 双层待机调度计时器（秒）
  idlePoseTimer: 14,
  idleAutoTimer: 42,
  isSwitchingIdle: false,
  isPreviewingIdle: false,

  // 轻弹跳反馈（点击瞬间 + 无动作时的兜底反馈）
  bounceTime: -1,

  // 透明穿透检测
  pointerCssX: -1,
  pointerCssY: -1,
  pointerInside: false,
  needHitSample: false,
  lastSentHit: false,

  // 手势状态
  pointerDown: false,
  downX: 0,
  downY: 0,
  downTime: 0,
  isRotating: false,
  dragHandedOff: false,
};

function postToNative(payload) {
  postNativeMessage('stageBridge', payload);
}

function logNative(msg) {
  postToNative({ type: 'log', message: String(msg) });
}

window.addEventListener('error', (e) => {
  logNative(`JS Error: ${e.message} @ ${e.filename}:${e.lineno}`);
});
window.addEventListener('unhandledrejection', (e) => {
  logNative(`Unhandled Promise Rejection: ${e.reason?.message || e.reason}`);
});

function resizeRenderer() {
  const w = Math.max(1, window.innerWidth);
  const h = Math.max(1, window.innerHeight);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h, false);
}
window.addEventListener('resize', resizeRenderer);
resizeRenderer();

function updateCameraForCharacter(hipsY) {
  const scale = hipsY / REF_HIPS_Y;
  camera.position.set(0, 1.00 * scale, 2.95 * Math.max(0.88, Math.min(1.12, scale)));
  camera.lookAt(0, 0.84 * scale, 0);
}

function scaleClipForCurrentCharacter(clip, isVrma = false) {
  if (isVrma) return clip;
  const cloned = clip.clone();
  const scale = state.hipsRestY / REF_HIPS_Y;
  if (Math.abs(scale - 1.0) < 1e-4) return cloned;
  for (const track of cloned.tracks) {
    if (track.name === 'Hips.position') {
      const arr = new Float32Array(track.values.length);
      for (let i = 0; i < track.values.length; i++) {
        arr[i] = track.values[i] * scale;
      }
      track.values = arr;
    }
  }
  return cloned;
}

// MARK: - Catalog

async function fetchCatalog() {
  const catResp = await fetch(catalogUrl(), { cache: 'no-store' });
  if (!catResp.ok) throw new Error('Unable to load stage catalog');
  state.catalog = await catResp.json();
  state.charMap.clear();
  for (const ch of state.catalog.characters || []) {
    state.charMap.set(ch.code, ch);
  }
  state.motions = Array.isArray(state.catalog.motions) ? state.catalog.motions : [];
  state.idleLoops = Array.isArray(state.catalog.idle_loops) ? state.catalog.idle_loops : [];
  state.characterStyles = state.catalog.character_styles || {};
}

// MARK: - Model Loading

async function fetchOptionalJson(urlPath) {
  if (!urlPath) return null;
  if (state.physicsDataCache.has(urlPath)) {
    return state.physicsDataCache.get(urlPath);
  }
  try {
    const r = await fetch(assetUrl(urlPath));
    if (!r.ok) return null;
    const data = await r.json();
    state.physicsDataCache.set(urlPath, data);
    return data;
  } catch (_) {
    return null;
  }
}

function isClipCompatibleWithAdapter(item) {
  if (!state.adapter || !item?.url_path) return false;
  const isVrma = String(item.url_path).toLowerCase().endsWith('.vrma');
  if (state.adapter.kind === 'vrm') return isVrma;
  if (state.adapter.supportsGakumasMotionPool) return !isVrma;
  return false;
}

function getEffectiveIdlePool() {
  const compat = (state.idleLoops || []).filter(isClipCompatibleWithAdapter);
  if (!compat.length) return [];
  const excl = compat.filter((m) => m.target_char === state.charCode);
  if (excl.length) return excl;
  return compat.filter((m) => !m.target_char || m.target_char === 'cmmn');
}

function getEffectiveMotionPool({ autonomous = false } = {}) {
  const compat = (state.motions || []).filter(isClipCompatibleWithAdapter);
  if (!compat.length) return [];
  const excl = compat.filter((m) => m.target_char === state.charCode);
  const pool = excl.length ? excl : compat.filter((m) => !m.target_char || m.target_char === 'cmmn');
  if (autonomous) {
    const calm = pool.filter(
      (m) => AUTONOMOUS_ALLOWED_MOODS.has(m.mood || 'friendly') && !AUTONOMOUS_EXCLUDED_VERBS.has(m.verb)
    );
    if (calm.length) return calm;
  }
  return pool;
}

function clearActiveModel() {
  if (state.mixer) {
    state.mixer.stopAllAction();
    state.mixer.removeEventListener('finished', onMixerActionFinished);
    state.mixer = null;
  }
  if (state.adapter) {
    modelPivot.remove(state.adapter.root);
    state.adapter.dispose();
    state.adapter = null;
    state.currentRoot = null;
  }
  state.idleAction = null;
  state.pokeAction = null;
  state.pokeClip = null;
  state.currentIdleClip = null;
  state.embeddedIdleClip = null;
  state.isPreviewingIdle = false;
  state.charCode = '';
  state.outfitId = '';
}

async function loadCharacterOutfit(charCode, outfitId) {
  if (!state.catalog) return;

  const ch = state.charMap.get(charCode) || state.charMap.get(state.catalog.default_char) || state.catalog.characters?.[0];
  if (!ch) {
    clearActiveModel();
    return;
  }

  const outfit = ch.outfits?.find((o) => o.id === outfitId)
    || ch.outfits?.find((o) => o.id === ch.default_outfit_id)
    || ch.outfits?.[0];
  if (!outfit) {
    clearActiveModel();
    return;
  }

  state.charCode = ch.code;
  state.outfitId = outfit.id;
  postToNative({ type: 'activeModelChanged', charCode: ch.code, outfitId: outfit.id });

  const token = ++state.loadToken;
  try {
    const [resp, physicsData, customExpressions] = await Promise.all([
      fetch(assetUrl(outfit.url_path)),
      fetchOptionalJson(outfit.physics_url),
      fetchOptionalJson(outfit.expressions_url || ch.expressions_url),
    ]);
    if (!resp.ok) throw new Error(`Model load failed: ${outfit.url_path}`);
    const buf = await resp.arrayBuffer();

    const adapter = await createAvatarAdapter({
      arrayBuffer: buf,
      urlPath: outfit.url_path,
      formatHint: outfit.format || ch.format || '',
      physicsData,
      customExpressions,
    });

    if (token !== state.loadToken) {
      adapter.dispose();
      return;
    }

    if (state.mixer) {
      state.mixer.stopAllAction();
      state.mixer.removeEventListener('finished', onMixerActionFinished);
      state.mixer = null;
    }
    if (state.adapter) {
      modelPivot.remove(state.adapter.root);
      state.adapter.dispose();
      state.adapter = null;
      state.currentRoot = null;
    }

    state.adapter = adapter;
    state.currentRoot = adapter.root;
    state.hipsRestY = adapter.restHipsY || REF_HIPS_Y;
    updateCameraForCharacter(state.hipsRestY);
    modelPivot.add(adapter.root);

    state.embeddedIdleClip = adapter.embeddedClips?.[0] || null;
    state.embeddedClipIndex = 0;
    state.pokeAction = null;
    state.pokeClip = null;
    state.isAutonomousAction = false;
    state.currentIdleClip = null;
    state.currentIdleBundle = 'mot_photo_chr_cmmn_stand-idle-002_lp';
    state.recentIdleBundles = [state.currentIdleBundle];
    state.isSwitchingIdle = false;
    state.isPreviewingIdle = false;
    state.idleToken += 1;
    state.motionToken += 1;
    state.idlePoseTimer = randRange(10, 18);
    state.idleAutoTimer = randRange(35, 65);

    state.mixer = new THREE.AnimationMixer(adapter.root);
    state.mixer.addEventListener('finished', onMixerActionFinished);

    // CustomNprAdapter 必须在首个 mixer.update(0) 之前于对称绑定姿态（T-Pose）构建物理求解器
    adapter.initPhysicsAfterBindPose();

    if (state.embeddedIdleClip) {
      const idleAction = state.mixer.clipAction(state.embeddedIdleClip);
      idleAction.setLoop(THREE.LoopRepeat, Infinity);
      idleAction.play();
      state.idleAction = idleAction;
      state.currentIdleClip = state.embeddedIdleClip;
      state.mixer.update(0);
    } else {
      state.idleAction = null;
      adapter.applyInitialPoseIfIdle?.();
      if (getEffectiveIdlePool().length > 0) {
        rotateIdleLoop(0.25, false);
      }
    }

    adapter.resetPhysics();
    state.bounceTime = 0;
    if (state.pointerInside) state.needHitSample = true;

    logNative(`Model ready: ${ch.code}/${outfit.id} (kind=${adapter.kind}, clips=${adapter.embeddedClips.length})`);
    if (ch.is_user_imported && ch.needs_thumbnail) {
      requestAnimationFrame(() => {
        renderer.render(scene, camera);
        const dataUrl = captureThumbnailDataURL();
        if (dataUrl) {
          postToNative({ type: 'thumbnailCaptured', charCode: ch.code, dataUrl });
        }
      });
    }
  } catch (err) {
    logNative(err?.message || String(err));
  }
}

function captureThumbnailDataURL() {
  try {
    const srcW = canvas.width;
    const srcH = canvas.height;
    if (!srcW || !srcH) return null;
    const size = 256;
    const tmp = document.createElement('canvas');
    tmp.width = size;
    tmp.height = size;
    const ctx = tmp.getContext('2d');
    if (!ctx) return null;
    // 取偏上半身及全身中心框
    const cropSize = Math.min(srcW, srcH * 0.72);
    const sx = Math.max(0, (srcW - cropSize) * 0.5);
    const sy = Math.max(0, srcH * 0.06);
    ctx.drawImage(canvas, sx, sy, cropSize, cropSize, 0, 0, size, size);
    return tmp.toDataURL('image/png');
  } catch (_) {
    return null;
  }
}

// MARK: - Two-Layer Idle Engine & Poke Interaction

function onMixerActionFinished(event) {
  if (state.pokeAction && event.action === state.pokeAction) {
    const wasAuto = state.isAutonomousAction;
    const idlePool = getEffectiveIdlePool();
    const shouldRotateStance = idlePool.length > 1 && (wasAuto || Math.random() < 0.45);
    if (shouldRotateStance) {
      rotateIdleLoop(wasAuto ? 0.65 : 0.45, true);
    } else {
      returnToIdle(wasAuto ? 0.55 : 0.35);
    }
  }
}

function releaseClipLater(oldClip, mixerRef, delayMs = 450, actionToStop = null) {
  if (!oldClip || !mixerRef || oldClip === state.embeddedIdleClip) {
    if (actionToStop) {
      setTimeout(() => {
        try { actionToStop.stop(); } catch (_) {}
      }, delayMs);
    }
    return;
  }
  if (state.adapter?.embeddedClips?.includes(oldClip)) return;
  setTimeout(() => {
    try {
      actionToStop?.stop();
      mixerRef.uncacheClip(oldClip);
    } catch (_) {}
  }, delayMs);
}

function returnToIdle(fadeSec = 0.35) {
  state.adapter?.clearMoodExpression();
  state.adapter?.resetExpressions?.();
  state.isAutonomousAction = false;
  const oldPokeAction = state.pokeAction;
  const oldClip = state.pokeClip;
  const mixerRef = state.mixer;
  if (state.idleAction) {
    state.idleAction.enabled = true;
    state.idleAction.reset();
    state.idleAction.setEffectiveWeight(1);
    state.idleAction.play();
    if (oldPokeAction) {
      oldPokeAction.crossFadeTo(state.idleAction, fadeSec, false);
    }
  } else if (oldPokeAction) {
    oldPokeAction.fadeOut(fadeSec);
  }
  state.pokeAction = null;
  state.pokeClip = null;
  releaseClipLater(oldClip, mixerRef, Math.max(450, fadeSec * 1000 + 200), state.idleAction ? null : oldPokeAction);
}

function pickNextIdleLoop() {
  const pool = getEffectiveIdlePool();
  if (!pool.length) return null;
  const charStyle = state.characterStyles[state.charCode] || 'bd';
  const recentSet = new Set(state.recentIdleBundles);

  const candidates = pool.filter((item) => item.bundle !== state.currentIdleBundle);
  const effectivePool = candidates.length ? candidates : pool;

  const weighted = [];
  let totalWeight = 0;
  for (const item of effectivePool) {
    let w = typeof item.weight === 'number' && item.weight > 0 ? item.weight : 1.0;
    const st = item.style || 'all';
    if (st === charStyle) {
      w *= 1.55;
    } else if (st !== 'all') {
      w *= item.tier === 'flavor' ? 0.15 : 0.35;
    }
    if (recentSet.has(item.bundle)) {
      w *= 0.22;
    }
    totalWeight += w;
    weighted.push({ item, w });
  }

  let r = Math.random() * totalWeight;
  for (const entry of weighted) {
    r -= entry.w;
    if (r <= 0) return entry.item;
  }
  return effectivePool[effectivePool.length - 1] || null;
}

async function fetchClipCached(bundle, urlPath, cacheMap, maxSize = 40) {
  const isVrma = String(urlPath || '').toLowerCase().endsWith('.vrma');
  if (!isVrma) {
    let rawClip = cacheMap.get(bundle);
    if (rawClip) return rawClip;
  }
  const resp = await fetch(assetUrl(urlPath));
  if (!resp.ok) throw new Error(`Motion load failed: ${urlPath}`);
  const buf = await resp.arrayBuffer();

  if (isVrma) {
    if (state.adapter?.kind !== 'vrm' || !state.adapter?.vrm) {
      throw new Error('VRMA motion requires an active VRM avatar');
    }
    const vrmaLoader = new GLTFLoader();
    vrmaLoader.register((parser) => new VRMAnimationLoaderPlugin(parser));
    const gltf = await new Promise((resolve, reject) => vrmaLoader.parse(buf, '', resolve, reject));
    const vrmAnim = gltf.userData?.vrmAnimations?.[0];
    const clip = vrmAnim ? createVRMAnimationClip(vrmAnim, state.adapter.vrm) : null;
    if (clip && vrmAnim) {
      const presetTracks = vrmAnim.expressionTracks?.preset;
      const customTracks = vrmAnim.expressionTracks?.custom;
      const hasVrmaExpressions = ((presetTracks?.size || 0) + (customTracks?.size || 0)) > 0;
      const hasVrmaBlink = Boolean(
        presetTracks?.has('blink') || presetTracks?.has('blinkLeft') || presetTracks?.has('blinkRight')
      );
      clip.userData = { ...(clip.userData || {}), hasVrmaExpressions, hasVrmaBlink };
    }
    return clip;
  }

  const gltf = await new Promise((resolve, reject) => gltfLoader.parse(buf, '', resolve, reject));
  if (!gltf.animations || !gltf.animations.length) return null;
  const rawClip = gltf.animations[0];
  if (cacheMap.size >= maxSize) {
    const firstKey = cacheMap.keys().next().value;
    cacheMap.delete(firstKey);
  }
  cacheMap.set(bundle, rawClip);
  return rawClip;
}

async function rotateIdleLoop(fadeSec = 1.0, fromFinishedAction = false) {
  const idlePool = getEffectiveIdlePool();
  if (!state.adapter || !state.currentRoot || !state.mixer || !idlePool.length) {
    if (fromFinishedAction) returnToIdle(0.4);
    return;
  }
  if (!fromFinishedAction && (state.pokeAction || state.isSwitchingIdle)) return;

  const picked = pickNextIdleLoop();
  if (!picked) {
    if (fromFinishedAction) returnToIdle(0.4);
    return;
  }

  state.isSwitchingIdle = true;
  const token = ++state.idleToken;
  const mixerRef = state.mixer;

  try {
    let nextClip = null;
    if (picked.is_embedded_default && state.embeddedIdleClip) {
      nextClip = state.embeddedIdleClip;
    } else {
      const rawClip = await fetchClipCached(picked.bundle, picked.url_path, state.idleClipCache, 24);
      if (!rawClip) {
        if (fromFinishedAction) returnToIdle(0.4);
        return;
      }
      const isVrma = String(picked.url_path || '').toLowerCase().endsWith('.vrma');
      nextClip = scaleClipForCurrentCharacter(rawClip, isVrma);
    }

    if (token !== state.idleToken || state.mixer !== mixerRef) {
      releaseClipLater(nextClip, mixerRef, 50);
      return;
    }
    if (!fromFinishedAction && state.pokeAction) {
      releaseClipLater(nextClip, mixerRef, 50);
      return;
    }

    const oldIdleAction = state.idleAction;
    const oldIdleClip = state.currentIdleClip;
    const oldPokeAction = fromFinishedAction ? state.pokeAction : null;
    const oldPokeClip = fromFinishedAction ? state.pokeClip : null;

    const nextIdleAction = mixerRef.clipAction(nextClip);
    nextIdleAction.enabled = true;
    nextIdleAction.reset();
    nextIdleAction.setLoop(THREE.LoopRepeat, Infinity);
    nextIdleAction.setEffectiveWeight(1);
    state.adapter?.resetExpressions?.();
    nextIdleAction.play();

    const prevAction = oldPokeAction || oldIdleAction;
    if (prevAction && prevAction !== nextIdleAction) {
      prevAction.crossFadeTo(nextIdleAction, fadeSec, false);
    }

    state.idleAction = nextIdleAction;
    state.currentIdleClip = nextClip;
    state.currentIdleBundle = picked.bundle;
    state.recentIdleBundles.push(picked.bundle);
    if (state.recentIdleBundles.length > 3) {
      state.recentIdleBundles.shift();
    }

    if (fromFinishedAction) {
      state.pokeAction = null;
      state.pokeClip = null;
      state.isAutonomousAction = false;
      state.adapter?.clearMoodExpression();
      releaseClipLater(oldPokeClip, mixerRef, fadeSec * 1000 + 250);
    }
    if (oldIdleClip && oldIdleClip !== nextClip) {
      releaseClipLater(oldIdleClip, mixerRef, fadeSec * 1000 + 300);
    }

    state.idlePoseTimer = picked.tier === 'flavor' ? randRange(14, 22) : randRange(20, 35);
  } catch (err) {
    logNative(`idle rotate failed: ${err?.message || err}`);
    if (fromFinishedAction) returnToIdle(0.4);
  } finally {
    if (token === state.idleToken) {
      state.isSwitchingIdle = false;
    }
  }
}

function pickWeightedByVerb(arr, preferredVerbs) {
  if (!arr.length) return null;
  if (!preferredVerbs) return arr[Math.floor(Math.random() * arr.length)] || null;
  let total = 0;
  const weights = arr.map((m) => {
    const w = preferredVerbs.has(m.verb) ? 1.85 : 1.0;
    total += w;
    return w;
  });
  let r = Math.random() * total;
  for (let i = 0; i < arr.length; i++) {
    r -= weights[i];
    if (r <= 0) return arr[i];
  }
  return arr[arr.length - 1] || null;
}

function pickRandomMotion({ autonomous = false } = {}) {
  const pool = getEffectiveMotionPool({ autonomous });
  if (!pool.length) return null;

  const recentSet = new Set(state.recentMotionBundles);
  let list = pool.filter((m) => !recentSet.has(m.bundle) && (!state.lastMotionVerb || m.verb !== state.lastMotionVerb));
  if (!list.length) list = pool.filter((m) => !recentSet.has(m.bundle));
  if (!list.length) list = pool.filter((m) => !state.lastMotionVerb || m.verb !== state.lastMotionVerb);
  const chosenPool = list.length ? list : pool;

  return pickWeightedByVerb(chosenPool, autonomous ? AUTONOMOUS_PREFERRED_VERBS : null);
}

async function playOneShotMotion(picked, { autonomous = false } = {}) {
  if (!state.currentRoot || !state.mixer) return;

  if (!autonomous) {
    state.idleToken += 1;
    state.isSwitchingIdle = false;
    state.bounceTime = 0;
    state.idlePoseTimer = randRange(20, 35);
    state.idleAutoTimer = randRange(35, 65);
  } else {
    state.idleAutoTimer = randRange(35, 65);
  }

  if (!picked) {
    if (!autonomous) {
      const moods = ['happy', 'proud', 'friendly', 'shy', 'surprised', 'energetic'];
      const mood = moods[Math.floor(Math.random() * moods.length)];
      state.adapter?.setMoodExpression(mood, 1.0, 2200);
    }
    return;
  }

  const exprIntensity = autonomous ? 0.75 : 1.0;
  const estMs = Math.max(1600, Math.min(6000, (picked.duration || 2.5) * 900));
  const isVrmaPicked = String(picked.url_path || '').toLowerCase().endsWith('.vrma');
  if (!isVrmaPicked) {
    state.adapter?.setMoodExpression(picked.mood, exprIntensity, estMs);
  }

  state.lastMotionVerb = picked.verb || null;
  state.recentMotionBundles.push(picked.bundle);
  if (state.recentMotionBundles.length > 10) {
    state.recentMotionBundles.shift();
  }

  const token = ++state.motionToken;
  const mixerRef = state.mixer;
  try {
    const rawClip = await fetchClipCached(picked.bundle, picked.url_path, state.motionClipCache, 40);
    if (!rawClip) return;
    if (token !== state.motionToken || state.mixer !== mixerRef) return;

    const isVrma = String(picked.url_path || '').toLowerCase().endsWith('.vrma');
    const scaledClip = scaleClipForCurrentCharacter(rawClip, isVrma);
    const nextAction = mixerRef.clipAction(scaledClip);
    nextAction.reset();
    nextAction.setLoop(THREE.LoopOnce, 1);
    nextAction.clampWhenFinished = true;
    nextAction.setEffectiveWeight(1);

    const prevAction = state.pokeAction || state.idleAction;
    const oldPokeClip = state.pokeClip;
    const fadeSec = autonomous ? 0.45 : 0.25;
    if (scaledClip.userData?.hasVrmaExpressions) {
      state.adapter?.clearMoodExpression();
      state.adapter?.resetExpressions?.();
    }
    nextAction.play();
    if (prevAction && prevAction !== nextAction) {
      prevAction.crossFadeTo(nextAction, fadeSec, false);
    }
    state.pokeAction = nextAction;
    state.pokeClip = scaledClip;
    state.isAutonomousAction = autonomous;
    releaseClipLater(oldPokeClip, mixerRef, Math.max(450, fadeSec * 1000 + 200));

    if (!scaledClip.userData?.hasVrmaExpressions) {
      const exprMs = Math.max(1600, Math.min(6000, (scaledClip.duration || 2.5) * 900));
      state.adapter?.setMoodExpression(picked.mood, exprIntensity, exprMs);
    }
  } catch (err) {
    logNative(err?.message || String(err));
  }
}

function triggerPoke() {
  if (!state.adapter) return;
  state.isPreviewingIdle = false;
  const pool = getEffectiveMotionPool({ autonomous: false });
  if (pool.length > 0) {
    const picked = pickRandomMotion({ autonomous: false });
    playOneShotMotion(picked, { autonomous: false });
    return;
  }

  // VRM / 通用 GLB 互动：轻弹跳 + 随机情绪表情 + 若有多条内置动画则轮播下一条
  state.bounceTime = 0;
  const moods = ['happy', 'proud', 'friendly', 'shy', 'surprised', 'energetic'];
  const mood = moods[Math.floor(Math.random() * moods.length)];
  state.adapter.setMoodExpression(mood, 1.0, 2200);

  const clips = state.adapter.embeddedClips || [];
  if (clips.length > 1 && state.mixer) {
    state.embeddedClipIndex = (state.embeddedClipIndex + 1) % clips.length;
    const nextClip = clips[state.embeddedClipIndex];
    const nextAction = state.mixer.clipAction(nextClip);
    nextAction.reset();
    nextAction.setLoop(THREE.LoopOnce, 1);
    nextAction.clampWhenFinished = true;
    nextAction.setEffectiveWeight(1);
    const prevAction = state.pokeAction || state.idleAction;
    nextAction.play();
    if (prevAction && prevAction !== nextAction) {
      prevAction.crossFadeTo(nextAction, 0.25, false);
    }
    state.pokeAction = nextAction;
    state.pokeClip = nextClip;
    state.isAutonomousAction = false;
  }
}

function triggerAutonomousMicroAction() {
  if (!state.currentRoot || !state.mixer || state.pokeAction || state.isSwitchingIdle || state.pointerDown) {
    return;
  }
  const picked = pickRandomMotion({ autonomous: true });
  if (picked) {
    playOneShotMotion(picked, { autonomous: true });
  }
}

function updateIdleScheduler(dt) {
  if (!state.adapter || !state.currentRoot || !state.mixer || state.pokeAction || state.pointerDown || state.isPreviewingIdle) return;

  const idlePool = getEffectiveIdlePool();
  if (idlePool.length > 1 && !state.isSwitchingIdle) {
    state.idlePoseTimer -= dt;
    if (state.idlePoseTimer <= 0) {
      state.idlePoseTimer = randRange(20, 35);
      rotateIdleLoop(1.0, false);
    }
  }

  const motionPool = getEffectiveMotionPool({ autonomous: true });
  if (motionPool.length > 0 && !state.isSwitchingIdle) {
    state.idleAutoTimer -= dt;
    if (state.idleAutoTimer <= 0) {
      state.idleAutoTimer = randRange(35, 65);
      triggerAutonomousMicroAction();
    }
  }
}

// MARK: - Pixel-Exact Transparent Hit Testing

function sampleHitAtPointer() {
  if (!state.pointerInside || state.pointerCssX < 0 || state.pointerCssY < 0) return;

  const gl = renderer.getContext();
  const dbW = gl.drawingBufferWidth;
  const dbH = gl.drawingBufferHeight;
  const cssW = Math.max(1, window.innerWidth);
  const cssH = Math.max(1, window.innerHeight);

  const px = Math.round((state.pointerCssX / cssW) * dbW);
  const py = Math.round(dbH - 1 - (state.pointerCssY / cssH) * dbH);

  let hit = false;
  if (px >= 1 && py >= 1 && px < dbW - 1 && py < dbH - 1) {
    gl.readPixels(px - 1, py - 1, 3, 3, gl.RGBA, gl.UNSIGNED_BYTE, hitPixelBuf);
    for (let i = 3; i < hitPixelBuf.length; i += 4) {
      if (hitPixelBuf[i] > 10) {
        hit = true;
        break;
      }
    }
  }

  if (hit !== state.lastSentHit) {
    state.lastSentHit = hit;
    postToNative({ type: 'hitState', hit });
  }
}

// MARK: - Pointer & Wheel Gestures

canvas.addEventListener('mousedown', (e) => {
  if (e.button === 2) {
    e.preventDefault();
    postToNative({ type: 'contextMenu' });
    return;
  }
  if (e.button !== 0) return;

  state.pointerDown = true;
  state.downX = e.clientX;
  state.downY = e.clientY;
  state.downTime = performance.now();
  state.dragHandedOff = false;

  if (e.altKey) {
    state.isRotating = true;
    canvas.classList.add('rotating');
    postToNative({ type: 'rotateState', active: true });
  } else {
    state.isRotating = false;
  }
});

window.addEventListener('mousemove', (e) => {
  if (!state.pointerDown) return;

  if (state.isRotating) {
    const dx = e.clientX - state.downX;
    state.downX = e.clientX;
    modelPivot.rotation.y += dx * 0.012;
    return;
  }

  if (!state.dragHandedOff) {
    const dist = Math.hypot(e.clientX - state.downX, e.clientY - state.downY);
    if (dist >= 5) {
      state.dragHandedOff = true;
      canvas.classList.add('dragging');
      postToNative({ type: 'beginDrag' });
    }
  }
});

window.addEventListener('mouseup', (e) => {
  if (!state.pointerDown) return;
  state.pointerDown = false;
  canvas.classList.remove('dragging', 'rotating');

  if (state.isRotating) {
    state.isRotating = false;
    postToNative({ type: 'rotateState', active: false, yaw: modelPivot.rotation.y });
    return;
  }

  if (state.dragHandedOff) {
    state.dragHandedOff = false;
    postToNative({ type: 'endDrag' });
    return;
  }

  const elapsed = performance.now() - state.downTime;
  const dist = Math.hypot(e.clientX - state.downX, e.clientY - state.downY);
  if (e.button === 0 && elapsed < 450 && dist < 8) {
    triggerPoke();
  }
});

canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (Math.abs(e.deltaY) > 0.5) {
    postToNative({ type: 'zoom', deltaY: e.deltaY });
  }
}, { passive: false });

canvas.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  postToNative({ type: 'contextMenu' });
});

// MARK: - Native Bridge Hooks

window.__stageBootstrap = async (cfg) => {
  try {
    await fetchCatalog();
    if (typeof cfg?.modelYaw === 'number' && Number.isFinite(cfg.modelYaw)) {
      modelPivot.rotation.y = cfg.modelYaw;
    }
    const targetChar = cfg?.charCode || state.catalog.default_char || state.catalog.characters?.[0]?.code || '';
    const targetOutfit = cfg?.outfitId || state.catalog.default_outfit || '';
    await loadCharacterOutfit(targetChar, targetOutfit);
  } catch (err) {
    logNative('bootstrap failed: ' + (err?.message || String(err)));
  }
};

window.__stageReloadCatalog = async (cfg) => {
  try {
    state.motionClipCache.clear();
    state.idleClipCache.clear();
    await fetchCatalog();
    const prevChar = state.charCode;
    const prevOutfit = state.outfitId;
    const targetChar = cfg?.charCode || state.charCode || state.catalog.default_char || state.catalog.characters?.[0]?.code || '';
    const targetOutfit = cfg?.outfitId || state.outfitId || '';

    const ch = state.charMap.get(targetChar);
    const hasOutfit = Boolean(ch && ch.outfits?.some((o) => o.id === targetOutfit));
    const resolvedChar = ch ? ch.code : (state.catalog.default_char || state.catalog.characters?.[0]?.code || '');
    const resolvedOutfit = hasOutfit ? targetOutfit : '';

    if (!resolvedChar) {
      clearActiveModel();
      return;
    }
    if (resolvedChar !== prevChar || (resolvedOutfit && resolvedOutfit !== prevOutfit) || !state.currentRoot) {
      await loadCharacterOutfit(resolvedChar, resolvedOutfit);
    } else if (!state.embeddedIdleClip) {
      const idlePool = getEffectiveIdlePool();
      const stillValid = Boolean(state.idleAction && idlePool.some((it) => it.bundle === state.currentIdleBundle));
      if (!stillValid) {
        if (idlePool.length > 0) {
          rotateIdleLoop(0.45, false);
        } else if (state.idleAction) {
          const oldAction = state.idleAction;
          const oldClip = state.currentIdleClip;
          oldAction.fadeOut(0.4);
          state.idleAction = null;
          state.currentIdleClip = null;
          state.currentIdleBundle = '';
          releaseClipLater(oldClip, state.mixer, 500, oldAction);
        }
      }
    }
  } catch (err) {
    logNative('reloadCatalog failed: ' + (err?.message || String(err)));
  }
};

window.__stagePreviewMotion = async (cfg) => {
  if (!cfg || !cfg.urlPath) return;
  if (cfg.targetChar && cfg.targetChar !== 'cmmn' && cfg.targetChar !== state.charCode && state.charMap.has(cfg.targetChar)) {
    await loadCharacterOutfit(cfg.targetChar, '');
  }
  if (!state.currentRoot || !state.mixer) return;
  const { bundle, kind, urlPath, mood } = cfg;
  try {
    if (kind === 'idle') {
      state.isPreviewingIdle = true;
      state.idleToken += 1;
      state.isSwitchingIdle = false;
      const rawClip = await fetchClipCached(bundle, urlPath, state.idleClipCache, 24);
      if (!rawClip) return;
      const isVrma = String(urlPath || '').toLowerCase().endsWith('.vrma');
      const nextClip = scaleClipForCurrentCharacter(rawClip, isVrma);
      const nextIdleAction = state.mixer.clipAction(nextClip);
      nextIdleAction.enabled = true;
      nextIdleAction.reset();
      nextIdleAction.setLoop(THREE.LoopRepeat, Infinity);
      nextIdleAction.setEffectiveWeight(1);
      nextIdleAction.play();
      const prev = state.pokeAction || state.idleAction;
      if (prev && prev !== nextIdleAction) {
        prev.crossFadeTo(nextIdleAction, 0.45, false);
      }
      state.idleAction = nextIdleAction;
      state.currentIdleClip = nextClip;
      state.currentIdleBundle = bundle;
      state.pokeAction = null;
      state.pokeClip = null;
      state.adapter?.clearMoodExpression();
      state.adapter?.resetExpressions?.();
    } else {
      state.isPreviewingIdle = false;
      await playOneShotMotion({ bundle, url_path: urlPath, mood: mood || 'friendly', duration: 2.5 }, { autonomous: false });
    }
  } catch (err) {
    logNative('previewMotion failed: ' + (err?.message || String(err)));
  }
};

window.__stageStopPreviewMotion = () => {
  if (!state.isPreviewingIdle) return;
  state.isPreviewingIdle = false;
  if (!state.currentRoot || !state.mixer) return;

  if (state.embeddedIdleClip) {
    const nextIdleAction = state.mixer.clipAction(state.embeddedIdleClip);
    nextIdleAction.enabled = true;
    nextIdleAction.reset();
    nextIdleAction.setLoop(THREE.LoopRepeat, Infinity);
    nextIdleAction.setEffectiveWeight(1);
    nextIdleAction.play();
    const prev = state.pokeAction || state.idleAction;
    if (prev && prev !== nextIdleAction) {
      prev.crossFadeTo(nextIdleAction, 0.45, false);
    }
    state.idleAction = nextIdleAction;
    state.currentIdleClip = state.embeddedIdleClip;
    state.currentIdleBundle = '';
  } else if (getEffectiveIdlePool().length > 0) {
    rotateIdleLoop(0.45, false);
  } else if (state.idleAction) {
    const oldAction = state.idleAction;
    const oldClip = state.currentIdleClip;
    oldAction.fadeOut(0.4);
    state.idleAction = null;
    state.currentIdleClip = null;
    state.currentIdleBundle = '';
    releaseClipLater(oldClip, state.mixer, 500, oldAction);
  }
};

window.__stageSwitchCharacter = async (cfg) => {
  if (!cfg) return;
  await loadCharacterOutfit(cfg.charCode, cfg.outfitId);
};

window.__stageInteract = () => {
  triggerPoke();
};

window.__stageResetRotation = () => {
  modelPivot.rotation.y = 0;
  state.adapter?.resetPhysics();
};

window.__stageWindowImpulse = (vx, vy) => {
  if (state.adapter && Number.isFinite(vx) && Number.isFinite(vy)) {
    state.adapter.addWindowImpulse(vx, vy);
  }
};

window.__stageUpdatePointer = (cssX, cssY) => {
  state.pointerCssX = cssX;
  state.pointerCssY = cssY;
  state.pointerInside = true;
  state.needHitSample = true;

  const w = Math.max(1, window.innerWidth);
  const h = Math.max(1, window.innerHeight);
  const nx = ((cssX / w) * 2 - 1);
  const ny = ((cssY / h) * 2 - 1);
  state.adapter?.setLookAtTarget(nx, ny, true);
};

window.__stagePointerLeave = () => {
  state.pointerInside = false;
  state.needHitSample = false;
  state.lastSentHit = false;
  state.adapter?.setLookAtTarget(0, 0, false);
};

window.__stageCaptureThumbnail = () => captureThumbnailDataURL();

// MARK: - Render Loop

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.08);
  const nowMs = performance.now();

  if (state.mixer) {
    state.mixer.update(dt);
  }

  updateIdleScheduler(dt);

  if (state.bounceTime >= 0) {
    state.bounceTime += dt;
    const dur = 0.28;
    if (state.bounceTime >= dur) {
      state.bounceTime = -1;
      modelPivot.position.y = 0;
      modelPivot.scale.set(1, 1, 1);
    } else {
      const p = state.bounceTime / dur;
      const wave = Math.sin(p * Math.PI);
      modelPivot.position.y = wave * 0.032;
      modelPivot.scale.set(1 - wave * 0.015, 1 + wave * 0.025, 1 - wave * 0.015);
    }
  }

  if (state.adapter) {
    const hasAnimation = Boolean(state.idleAction || state.pokeAction);
    const activeClip = state.pokeAction ? state.pokeClip : state.currentIdleClip;
    const vrmaExpressionActive = Boolean(activeClip?.userData?.hasVrmaExpressions);
    const vrmaBlinkActive = Boolean(activeClip?.userData?.hasVrmaBlink);
    state.adapter.update(dt, nowMs, { hasAnimation, vrmaExpressionActive, vrmaBlinkActive });
  }

  renderer.render(scene, camera);

  if (state.needHitSample) {
    state.needHitSample = false;
    sampleHitAtPointer();
  }
}

animate();
postToNative({ type: 'ready' });
