import * as THREE from 'three';

/**
 * DeskVRM — NPR 二次元卡通着色器 + 反面外扩描边管线 (Three.js r170 / WebGL2)
 *
 * 支持全部 8 种原版 _ShaderType 分流渲染：
 *   0: m_bdy   身体/服装/肌肤（手绘 _ShadeMap + 皮肤 SSS _RampMap + _DefMap 高光/金属 + _RampAddMap）
 *   1: m_bdyco / m_hirco 镂空蕾丝/花边/碎发（_ALPHATEST_ON + 双面渲染）
 *   3: m_ebs   眼白基底（写入 Stencil=68，供虹膜与眼神光精准裁剪）
 *   4: m_eye   虹膜/瞳孔（Stencil==68 裁剪，保留不透明底 Alpha 兼容透明画布）
 *   5: m_ehl   HDR 眼神高光（Additive 加法混合 + 2.996 HDR 提亮 + 柔和泛光肩部压缩）
 *   6: m_fcp   眉睫/口腔/牙齿（_ACTOR_SHADOWS_OFF 柔和受光）
 *   8: m_hir   头发（_HighlightMap + _DefMap.a 精准“天使环”高光 + 丝滑边缘光）
 *   9: m_fce   面部肌肤（柔化动漫面部光照 + _DefMap.r 鼻梁/下颌阴影 + 暖桃色 SSS 过渡）
 */

// 单像素占位纹理（按需复用，避免缺失槽位时的分支或黑贴图）
function makeSolidTexture(r, g, b, a, isSRGB = false) {
  const data = new Uint8Array([r, g, b, a]);
  const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
  tex.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  tex.userData.__isSharedFallback = true;
  return tex;
}

const FALLBACK_WHITE_SRGB = makeSolidTexture(255, 255, 255, 255, true);
const FALLBACK_BLACK_LIN = makeSolidTexture(0, 0, 0, 255, false);
const FALLBACK_DEF_LIN = makeSolidTexture(128, 128, 0, 255, false); // R=0.5 中性阴影偏移, G=0.5 中性光滑度, B=0 非金属
const FALLBACK_RAMP_SRGB = makeSolidTexture(255, 224, 214, 255, true);

// 主光源方向（前右上方经典日系偶像打光，旋转角色时明暗与发丝天使环随之流动）
export const GAKUMAS_LIGHT_DIR = new THREE.Vector3(0.36, 0.52, 0.77).normalize();

const TOON_VERTEX_SHADER = /* glsl */ `
#include <common>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>

varying vec2 vUv;
varying vec3 vWorldNormal;
varying vec3 vWorldPos;
varying vec3 vViewPos;
varying vec4 vColor0;

void main() {
  vUv = uv;
  #ifdef USE_COLOR_ALPHA
    vColor0 = color;
  #elif defined(USE_COLOR)
    vColor0 = vec4(color, 1.0);
  #else
    vColor0 = vec4(0.0, 0.0, 0.0, 0.565);
  #endif

  #include <beginnormal_vertex>
  #include <morphnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <defaultnormal_vertex>

  #include <begin_vertex>
  #include <morphtarget_vertex>
  #include <skinning_vertex>

  vec4 worldPosition = modelMatrix * vec4(transformed, 1.0);
  vWorldPos = worldPosition.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * objectNormal);

  vec4 mvPosition = viewMatrix * worldPosition;
  vViewPos = -mvPosition.xyz;
  gl_Position = projectionMatrix * mvPosition;
}
`;

const TOON_FRAGMENT_SHADER = /* glsl */ `
#include <common>

uniform sampler2D uBaseMap;
uniform sampler2D uShadeMap;
uniform sampler2D uSkinMaskMap;
uniform sampler2D uDefMap;
uniform sampler2D uSpecMaskMap;
uniform sampler2D uRampMap;
uniform sampler2D uRampAlphaMap;
uniform sampler2D uRampAddMap;
uniform sampler2D uHighlightMap;

uniform int uShaderType;
uniform float uHasShadeMap;
uniform float uHasSkinMask;
uniform float uHasDefMap;
uniform float uHasSpecMask;
uniform float uHasRampMap;
uniform float uHasRampAddMap;
uniform float uHasHighlightMap;
uniform float uAlphaTest;
uniform float uCutoff;

uniform vec4 uBaseColor;
uniform vec4 uSpecThreshold;
uniform vec3 uLightDir;
uniform vec3 uRimColor;
uniform float uRimStrength;

varying vec2 vUv;
varying vec3 vWorldNormal;
varying vec3 vWorldPos;
varying vec3 vViewPos;
varying vec4 vColor0;

// 动漫友好 HDR 柔肩压缩：保持 0..0.92 区间色彩 100% 忠于原画，仅对 >0.92 的 HDR 高光/眼神光做丝滑滚降
vec3 animeSoftTonemap(vec3 c) {
  vec3 linearPart = c;
  // Smooth shoulder above 0.92 toward 1.0
  vec3 over = max(c - vec3(0.92), vec3(0.0));
  vec3 compressed = vec3(0.92) + (over / (vec3(1.0) + over * 1.15)) * 0.22;
  return min(mix(linearPart, compressed, step(vec3(0.92), c)), vec3(1.0));
}

void main() {
  vec4 baseSample = texture2D(uBaseMap, vUv);

  // 镂空裁剪（m_bdyco / m_hirco）
  if (uAlphaTest > 0.5 && baseSample.a < uCutoff) {
    discard;
  }

  // =========================================================================
  // ShaderType 5: m_ehl 眼神高光（原版 Additive + HDR 2.996 提亮）
  // =========================================================================
  if (uShaderType == 5) {
    vec3 ehl = baseSample.rgb * uBaseColor.rgb;
    float lum = max(ehl.r, max(ehl.g, ehl.b));
    if (lum < 0.004) discard;
    // 柔和提亮核心并保留微妙边缘光晕感
    vec3 glow = ehl * 1.05 + pow(clamp(ehl, 0.0, 2.0), vec3(1.6)) * 0.25;
    gl_FragColor = vec4(animeSoftTonemap(glow), 1.0);
    #include <colorspace_fragment>
    return;
  }

  // 双面材质反面法线翻转
  vec3 N = normalize(vWorldNormal);
  if (!gl_FrontFacing) {
    N = -N;
  }
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uLightDir);
  vec3 H = normalize(L + V);

  vec3 baseCol = baseSample.rgb * uBaseColor.rgb;
  vec3 shadeCol = uHasShadeMap > 0.5
    ? texture2D(uShadeMap, vUv).rgb * uBaseColor.rgb
    : baseCol * vec3(0.76, 0.70, 0.76);

  // _DefMap 通道：R=阴影偏移/AO(0.5中性), G=光滑度, B=金属度, specMask=_DefMap.a
  vec3 defRgb = uHasDefMap > 0.5 ? texture2D(uDefMap, vUv).rgb : vec3(0.5, 0.5, 0.0);
  float defShadowBias = defRgb.r;
  float defSmoothness = defRgb.g;
  float defMetallic = defRgb.b;
  float specMask = uHasSpecMask > 0.5 ? texture2D(uSpecMaskMap, vUv).r : 0.0;
  float skinMask = uHasSkinMask > 0.5 ? texture2D(uSkinMaskMap, vUv).r : (uShaderType == 9 ? 1.0 : 0.0);

  // =========================================================================
  // ShaderType 3 & 4: m_ebs (眼白) & m_eye (虹膜/瞳孔)
  // =========================================================================
  if (uShaderType == 3 || uShaderType == 4) {
    float ndlEye = dot(N, L) * 0.5 + 0.5;
    // 眼部阴影非常克制，保持澄澈通透的动漫大眼质感
    float eyeShadow = smoothstep(0.46, 0.20, ndlEye + (defShadowBias - 0.5) * 0.35) * 0.42;
    vec3 eyeCol = mix(baseCol, shadeCol, eyeShadow);

    // 虹膜底部微弱环境反光增透（宝石感瞳孔）
    if (uShaderType == 4) {
      float ndv = clamp(dot(N, V), 0.0, 1.0);
      eyeCol *= 1.04;
      eyeCol += baseCol * pow(1.0 - ndv, 2.5) * 0.06;
    }

    float outAlpha = (uShaderType == 4) ? baseSample.a : 1.0;
    if (uShaderType == 4 && outAlpha < 0.01) discard;
    gl_FragColor = vec4(animeSoftTonemap(eyeCol), outAlpha);
    #include <colorspace_fragment>
    return;
  }

  // =========================================================================
  // 核心二分卡通阴影计算（支持面部专用柔化光照 + _DefMap.r + _RampMap）
  // =========================================================================
  vec3 L_eval = L;
  float biasScale = 0.85;
  if (uShaderType == 9) {
    // 面部柔光：抑制俯仰角产生的生硬鼻影，同时保留侧面脸颊与下颌柔和二次元明暗过渡
    L_eval = normalize(vec3(L.x * 0.82, clamp(L.y * 0.22 + 0.08, -0.15, 0.35), max(L.z * 0.82, 0.52)));
    biasScale = 0.72;
  } else if (uShaderType == 6) {
    // m_fcp 眉睫/口腔：_ACTOR_SHADOWS_OFF，大幅弱化几何阴影防止眉毛变黑糊
    L_eval = normalize(vec3(L.x * 0.5, 0.25, 0.85));
    biasScale = 0.30;
  }

  float halfLambert = dot(N, L_eval) * 0.5 + 0.5;
  float rampU = clamp(halfLambert + (defShadowBias - 0.5) * biasScale, 0.002, 0.998);

  vec3 rampRgb = vec3(1.0);
  float shadowWeight = 0.0;
  if (uHasRampMap > 0.5) {
    rampRgb = texture2D(uRampMap, vec2(rampU, 0.5)).rgb;
    shadowWeight = texture2D(uRampAlphaMap, vec2(rampU, 0.5)).r;
  } else {
    shadowWeight = 1.0 - smoothstep(0.46, 0.54, rampU);
    rampRgb = mix(vec3(1.0, 0.78, 0.72), vec3(1.0), 1.0 - shadowWeight);
  }

  // 面部与眉睫阴影过渡略柔润，服装与头发二分利落
  if (uShaderType == 9) {
    shadowWeight = smoothstep(0.18, 0.88, shadowWeight) * 0.82;
  } else if (uShaderType == 6) {
    shadowWeight *= 0.48;
  }

  // 合成明暗基色：皮肤区域叠加原版 _RampMap 暖桃色 SSS 边缘过渡
  vec3 clothColor = mix(baseCol, shadeCol, shadowWeight);

  float terminator = smoothstep(0.08, 0.50, shadowWeight) * smoothstep(0.96, 0.45, shadowWeight);
  vec3 skinShadeTint = mix(vec3(1.0), rampRgb, 0.32);
  vec3 skinColor = mix(baseCol, shadeCol * skinShadeTint, shadowWeight);
  // 明暗交界线处透出暖蜜桃血色感
  skinColor = mix(skinColor, skinColor * mix(vec3(1.0), rampRgb, 0.75) * 1.05, terminator * 0.65);

  vec3 finalColor = mix(clothColor, skinColor, clamp(skinMask, 0.0, 1.0));

  // 微弱环境补光差异：亮部严格忠于原画不泛白过曝，暗部留出立体层次
  float litMask = 1.0 - shadowWeight;
  float hemi = N.y * 0.5 + 0.5;
  finalColor *= mix(0.945, 1.00, hemi * 0.50 + litMask * 0.50);

  // =========================================================================
  // ShaderType 8: m_hir 头发专属“天使环”高光（_HighlightMap + _DefMap.a）
  // =========================================================================
  if (uShaderType == 8 && uHasSpecMask > 0.5) {
    vec3 hhlCol = uHasHighlightMap > 0.5
      ? texture2D(uHighlightMap, vUv).rgb
      : mix(baseCol * 1.45, vec3(1.0, 0.96, 0.92), 0.55);

    // 视角与半程向量驱动天使环在发冠处随转头自然流动
    vec3 viewN = normalize(mat3(viewMatrix) * N);
    float ndh = clamp(dot(N, H), 0.0, 1.0);
    // 模拟各向异性发丝带状响应：法线仰角接近水平视角 + 半程向量对齐
    float bandPitch = 1.0 - abs(viewN.y - 0.18);
    float bandResponse = clamp(bandPitch * 0.62 + ndh * 0.52, 0.0, 1.0);
    float thresh = clamp(uSpecThreshold.x, 0.08, 0.45);
    float ringFactor = smoothstep(0.42 + thresh * 0.65, 0.78 + thresh * 0.35, bandResponse);

    // _DefMap.a 精准勾勒原厂手绘锯齿天使环形状，暗部减弱但保留微弱光泽
    float angelRing = specMask * mix(0.32, 1.0, ringFactor) * mix(0.28, 1.0, litMask);
    // 丝滑叠加：既显出柔亮天使环又不糊白发色
    finalColor = mix(finalColor, max(finalColor, hhlCol * 1.12), angelRing * 0.72)
               + hhlCol * angelRing * 0.24;
  }

  // =========================================================================
  // ShaderType 0 & 1: 服装/饰品高光、金属反射与 _RampAddMap 丝绸光泽
  // =========================================================================
  if (uShaderType == 0 || uShaderType == 1) {
    float ndh = clamp(dot(N, H), 0.0, 1.0);
    float ndv = clamp(dot(N, V), 0.0, 1.0);
    float shininess = mix(10.0, 64.0, clamp(defSmoothness, 0.0, 1.0));
    float specPow = pow(ndh, shininess);
    float specThresh = max(0.15, uSpecThreshold.x * 0.75);
    float specStep = smoothstep(specThresh - 0.14, specThresh + 0.14, specPow);

    // 常规织物/皮革高光（由 _DefMap.a 精准控制区域）
    vec3 specTint = mix(vec3(1.0, 0.98, 0.96), baseCol * 1.35 + vec3(0.15), defMetallic);
    float clothSpec = specStep * specMask * mix(0.18, 0.52, defSmoothness) * mix(0.25, 1.0, litMask);
    finalColor += specTint * clothSpec;

    // 金属扣件/饰品锐利反射（_DefMap.b > 0）
    if (defMetallic > 0.02) {
      float metalSpec = smoothstep(0.38, 0.66, pow(ndh, 24.0)) * 0.75;
      float metalFresnel = pow(1.0 - ndv, 3.0) * 0.35;
      finalColor += mix(baseCol, vec3(1.0, 0.96, 0.88), 0.55) * defMetallic * (metalSpec + metalFresnel);
    }

    // _RampAddMap 分部位丝绸/金属微光（由 COLOR_0.r 定位行，仅作轻柔增强防过曝）
    if (uHasRampAddMap > 0.5 && skinMask < 0.5) {
      float rmaV = clamp(vColor0.r, 0.03, 0.97);
      float rmaU = clamp(1.0 - ndv * 0.65 + ndh * 0.35, 0.02, 0.98);
      vec3 rmaAdd = texture2D(uRampAddMap, vec2(rmaU, rmaV)).rgb;
      float rmaWeight = clamp(defMetallic * 0.85 + specMask * 0.45 + vColor0.g * 0.35, 0.0, 0.85);
      finalColor += rmaAdd * rmaWeight * 0.42 * mix(0.35, 1.0, litMask);
    }
  }

  // =========================================================================
  // 发丝与服装菲涅尔边缘光（Rim Light — 兼顾浅色/深色桌面壁纸轮廓层次）
  // =========================================================================
  if (uRimStrength > 0.001 && uShaderType != 6) {
    float ndv = clamp(dot(N, V), 0.0, 1.0);
    float rimPower = (uShaderType == 8) ? 3.2 : (uShaderType == 9 ? 4.2 : 3.6);
    float fresnel = pow(1.0 - ndv, rimPower);
    float rimMask = smoothstep(0.30, 0.74, fresnel);

    // 主光同侧更亮，背光侧留一缕柔和冷轮廓光，在深色壁纸下立体感极佳
    float keySide = smoothstep(-0.35, 0.55, dot(N, L));
    float rimIntensity = uRimStrength * mix(0.45, 1.0, keySide);

    if (uShaderType == 9) {
      // 脸部仅在极外缘给极克制柔光，避免脸颊发白
      rimIntensity *= 0.28;
    } else if (uShaderType == 8) {
      // 头发边缘光更丝滑通透
      rimIntensity *= 1.15;
    } else {
      // 服装皮肤处减弱，织物与光滑饰品适中
      rimIntensity *= mix(0.95, 0.38, skinMask);
    }

    vec3 tintedRim = mix(uRimColor, baseCol * 1.15 + uRimColor * 0.45, 0.48);
    finalColor += tintedRim * rimMask * rimIntensity;
  }

  // =========================================================================
  // 输出（不透明材质强制 alpha=1.0 确保像素级点击穿透零误判）
  // =========================================================================
  gl_FragColor = vec4(animeSoftTonemap(finalColor), 1.0);
  #include <colorspace_fragment>
}
`;

const OUTLINE_VERTEX_SHADER = /* glsl */ `
#include <common>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>

#ifdef HAS_SMOOTH_TANGENT
attribute vec4 tangent;
#endif

uniform float uOutlineWidth;
uniform float uZBias;

varying vec2 vUv;
varying float vOutlineKeep;

void main() {
  vUv = uv;

  // COLOR_0.a 是原厂逐顶点绘制的描边粗细权重（身体/头发 ~0.565, 脸轮廓 ~0.125, 眼口眉/内缝 = 0）
  #ifdef USE_COLOR_ALPHA
    float vWeight = color.a;
  #else
    float vWeight = 0.5;
  #endif
  vOutlineKeep = vWeight;

  #include <beginnormal_vertex>
  #include <morphnormal_vertex>
  #include <skinbase_vertex>

  #ifdef HAS_SMOOTH_TANGENT
    vec3 smoothObjNormal = tangent.xyz;
    float tLen = length(smoothObjNormal);
    smoothObjNormal = (tLen > 0.1) ? (smoothObjNormal / tLen) : objectNormal;
  #else
    vec3 smoothObjNormal = objectNormal;
  #endif

  #ifdef USE_SKINNING
    vec4 skinnedSmooth = vec4(0.0);
    skinnedSmooth += boneMatX * vec4(smoothObjNormal, 0.0) * skinWeight.x;
    skinnedSmooth += boneMatY * vec4(smoothObjNormal, 0.0) * skinWeight.y;
    skinnedSmooth += boneMatZ * vec4(smoothObjNormal, 0.0) * skinWeight.z;
    skinnedSmooth += boneMatW * vec4(smoothObjNormal, 0.0) * skinWeight.w;
    smoothObjNormal = skinnedSmooth.xyz;
  #endif

  float snLen = length(smoothObjNormal);
  vec3 viewSmoothN = normalize((normalMatrix * (snLen > 1e-5 ? smoothObjNormal / snLen : vec3(0.0, 1.0, 0.0))));

  #include <begin_vertex>
  #include <morphtarget_vertex>
  #include <skinning_vertex>

  vec4 mvPosition = modelViewMatrix * vec4(transformed, 1.0);
  float dist = max(0.35, -mvPosition.z);

  // 随相机距离平滑缩放描边宽度，无论近看特写还是缩小窗口，线条都粗细得当
  float distScale = clamp(dist * 0.36, 0.42, 1.28);
  // 将原厂 0.565 权重归一化至 ~1.0，使面部 0.125 自动约为身体的 22% 细线
  float normWeight = clamp(vWeight / 0.565, 0.0, 1.25);
  float width = (vWeight < 0.015) ? 0.0 : (uOutlineWidth * distScale * normWeight);

  // 仅在屏幕 XY 平面外扩并轻微向后偏移 Z，彻底杜绝反面描边穿出五官或衣领
  vec2 xyN = viewSmoothN.xy;
  float xyLen = length(xyN);
  if (xyLen > 1e-4 && width > 0.0) {
    mvPosition.xy += (xyN / xyLen) * width;
    mvPosition.z -= uZBias;
  } else if (width > 0.0) {
    mvPosition.xyz += viewSmoothN * width;
  }

  gl_Position = projectionMatrix * mvPosition;
}
`;

const OUTLINE_FRAGMENT_SHADER = /* glsl */ `
#include <common>

uniform sampler2D uBaseMap;
uniform sampler2D uShadeMap;
uniform float uHasShadeMap;
uniform float uAlphaTest;
uniform float uCutoff;
uniform float uOutlineDarken;
uniform int uShaderType;

varying vec2 vUv;
varying float vOutlineKeep;

void main() {
  if (vOutlineKeep < 0.015) discard;

  vec4 baseSample = texture2D(uBaseMap, vUv);
  if (uAlphaTest > 0.5 && baseSample.a < uCutoff) {
    discard;
  }

  // 二次元彩色墨线：取该部位暗部色深色化并微提饱和，拒绝死黑锯齿感
  vec3 refCol = (uHasShadeMap > 0.5) ? texture2D(uShadeMap, vUv).rgb : baseSample.rgb * 0.72;
  vec3 deepCol = mix(refCol * uOutlineDarken, refCol * refCol * (uOutlineDarken * 1.45), 0.42);

  // 脸部描边偏暖棕柔和，避免下颌线过重
  if (uShaderType == 9) {
    deepCol = mix(deepCol, vec3(0.34, 0.21, 0.19), 0.35);
  }

  gl_FragColor = vec4(clamp(deepCol, 0.0, 1.0), 1.0);
  #include <colorspace_fragment>
}
`;

function configureTextureSpace(tex, isSRGB, isLut) {
  if (!tex) return;
  tex.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  if (isLut) {
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.generateMipmaps = false;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
  } else {
    tex.anisotropy = 4;
  }
  tex.needsUpdate = true;
}

/**
 * 将 GLTFLoader 解析出的场景材质整体升级为 NPR 卡通着色器 + 反面外扩描边。
 * 返回 { outlineSyncPairs, ownedTextures } 供前端每帧同步面部表情权重及切换模型时统一释放。
 */
export async function upgradeSceneToNprToon(gltf, options = {}) {
  const root = gltf.scene;
  const parser = gltf.parser;
  const enableOutline = options.enableOutline !== false;

  // 1. 预加载所有材料 extras.gakumas.textures 引用到的额外纹理（同 idx 由 GLTFLoader 自动去重复用）
  const extraTexIndices = new Map(); // texIdx -> { isSRGB, isLut }
  const SRGB_SLOTS = new Set(['shadeMap', 'rampMap', 'rampAddMap', 'highlightMap']);
  const LUT_SLOTS = new Set(['rampMap', 'rampAlphaMap', 'rampAddMap']);

  const origMats = new Set();
  const meshes = [];
  root.traverse((obj) => {
    if (obj.isMesh) {
      meshes.push(obj);
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (m) origMats.add(m);
      }
    }
  });

  for (const m of origMats) {
    const gk = m.userData?.gakumas;
    if (!gk || !gk.textures) continue;
    for (const [slot, texIdx] of Object.entries(gk.textures)) {
      if (typeof texIdx === 'number') {
        extraTexIndices.set(texIdx, {
          isSRGB: SRGB_SLOTS.has(slot),
          isLut: LUT_SLOTS.has(slot),
        });
      }
    }
  }

  const loadedExtraTex = new Map();
  if (parser && extraTexIndices.size > 0) {
    await Promise.all(
      Array.from(extraTexIndices.entries()).map(async ([texIdx, cfg]) => {
        try {
          const tex = await parser.getDependency('texture', texIdx);
          if (tex) {
            configureTextureSpace(tex, cfg.isSRGB, cfg.isLut);
            loadedExtraTex.set(texIdx, tex);
          }
        } catch (_) {}
      })
    );
  }

  // 2. 为每个原始材质构建升级后的 GakumasToonMaterial 与对应 Outline 材质
  const toonMatCache = new Map();
  const outlineMatCache = new Map();
  const ownedTextures = new Set(loadedExtraTex.values());

  function inferShaderType(mat) {
    const gk = mat.userData?.gakumas;
    if (gk && typeof gk.shaderType === 'number') return gk.shaderType;
    const nm = (mat.name || '').toLowerCase();
    if (nm === 'm_ehl') return 5;
    if (nm === 'm_eye') return 4;
    if (nm === 'm_ebs') return 3;
    if (nm === 'm_fcp') return 6;
    if (nm === 'm_fce') return 9;
    if (nm === 'm_hir') return 8;
    if (nm === 'm_bdyco' || nm === 'm_hirco' || mat.alphaTest > 0) return 1;
    return 0;
  }

  function getOrCreateToonMaterial(origMat, hasVertexColor) {
    const cacheKey = `${origMat.uuid}_${hasVertexColor ? 1 : 0}`;
    if (toonMatCache.has(cacheKey)) return toonMatCache.get(cacheKey);

    const gk = origMat.userData?.gakumas || {};
    const st = inferShaderType(origMat);
    const texMap = gk.textures || {};

    const baseMap = origMat.map || FALLBACK_WHITE_SRGB;
    if (origMat.map) {
      configureTextureSpace(origMat.map, true, false);
      ownedTextures.add(origMat.map);
    }

    const shadeMap = loadedExtraTex.get(texMap.shadeMap) || null;
    const skinMaskMap = loadedExtraTex.get(texMap.skinMaskMap) || null;
    const defMap = loadedExtraTex.get(texMap.defMap) || null;
    const specMaskMap = loadedExtraTex.get(texMap.specMaskMap) || null;
    const rampMap = loadedExtraTex.get(texMap.rampMap) || null;
    const rampAlphaMap = loadedExtraTex.get(texMap.rampAlphaMap) || null;
    const rampAddMap = loadedExtraTex.get(texMap.rampAddMap) || null;
    const highlightMap = loadedExtraTex.get(texMap.highlightMap) || null;

    const bc = Array.isArray(gk.baseColor) ? gk.baseColor : [1, 1, 1, 1];
    const specTh = Array.isArray(gk.specularThreshold) ? gk.specularThreshold : [0.6, 0.05, 0, 0];
    const isAlphaTest = Boolean(gk.alphaTest) || st === 1 || origMat.alphaTest > 0;
    const isHairCutout = st === 1 && (origMat.name || '').toLowerCase().includes('hir');
    const rawCutoff = typeof gk.cutoff === 'number' ? gk.cutoff : (origMat.alphaTest || 0.5);
    // m_hirco 极细碎发丝贴图（1–2px 宽）适当放宽裁剪阈值，避免抗锯齿断续成虚线
    const cutoff = isHairCutout ? Math.min(rawCutoff, 0.28) : rawCutoff;
    const isCullOff = Boolean(gk.cullOff) || origMat.side === THREE.DoubleSide || st === 1 || st === 4;

    const uniforms = {
      uBaseMap: { value: baseMap },
      uShadeMap: { value: shadeMap || FALLBACK_WHITE_SRGB },
      uSkinMaskMap: { value: skinMaskMap || FALLBACK_BLACK_LIN },
      uDefMap: { value: defMap || FALLBACK_DEF_LIN },
      uSpecMaskMap: { value: specMaskMap || FALLBACK_BLACK_LIN },
      uRampMap: { value: rampMap || FALLBACK_RAMP_SRGB },
      uRampAlphaMap: { value: rampAlphaMap || FALLBACK_BLACK_LIN },
      uRampAddMap: { value: rampAddMap || FALLBACK_BLACK_LIN },
      uHighlightMap: { value: highlightMap || FALLBACK_WHITE_SRGB },

      uShaderType: { value: st },
      uHasShadeMap: { value: shadeMap ? 1.0 : 0.0 },
      uHasSkinMask: { value: skinMaskMap ? 1.0 : 0.0 },
      uHasDefMap: { value: defMap ? 1.0 : 0.0 },
      uHasSpecMask: { value: specMaskMap ? 1.0 : 0.0 },
      uHasRampMap: { value: (rampMap && rampAlphaMap) ? 1.0 : 0.0 },
      uHasRampAddMap: { value: rampAddMap ? 1.0 : 0.0 },
      uHasHighlightMap: { value: highlightMap ? 1.0 : 0.0 },
      uAlphaTest: { value: isAlphaTest ? 1.0 : 0.0 },
      uCutoff: { value: cutoff },

      uBaseColor: { value: new THREE.Vector4(bc[0], bc[1], bc[2], bc[3]) },
      uSpecThreshold: { value: new THREE.Vector4(specTh[0], specTh[1], specTh[2], specTh[3]) },
      uLightDir: { value: GAKUMAS_LIGHT_DIR.clone() },
      uRimColor: { value: new THREE.Color(0xfff5fb) },
      uRimStrength: { value: 0.28 },
    };

    const matOpts = {
      name: `${origMat.name || 'gakumas'}_toon`,
      vertexShader: TOON_VERTEX_SHADER,
      fragmentShader: TOON_FRAGMENT_SHADER,
      uniforms,
      vertexColors: hasVertexColor,
      side: isCullOff ? THREE.DoubleSide : THREE.FrontSide,
      transparent: false,
      depthWrite: true,
      depthTest: true,
    };

    // 眼部三层 Stencil 裁剪与透明画布兼容混合（杜绝透明穿透打洞）
    if (st === 3) {
      // m_ebs: 眼白写入 Stencil=68
      matOpts.stencilWrite = true;
      matOpts.stencilRef = 68;
      matOpts.stencilFunc = THREE.AlwaysStencilFunc;
      matOpts.stencilZPass = THREE.ReplaceStencilOp;
      matOpts.stencilFail = THREE.KeepStencilOp;
      matOpts.stencilZFail = THREE.KeepStencilOp;
    } else if (st === 4) {
      // m_eye: 虹膜仅在 Stencil==68 区域绘制，RGB 正常混合，Alpha 保持底色 1.0
      matOpts.transparent = true;
      matOpts.depthWrite = false;
      matOpts.polygonOffset = true;
      matOpts.polygonOffsetFactor = -1;
      matOpts.polygonOffsetUnits = -1;
      matOpts.blending = THREE.CustomBlending;
      matOpts.blendEquation = THREE.AddEquation;
      matOpts.blendSrc = THREE.SrcAlphaFactor;
      matOpts.blendDst = THREE.OneMinusSrcAlphaFactor;
      matOpts.blendEquationAlpha = THREE.AddEquation;
      matOpts.blendSrcAlpha = THREE.ZeroFactor;
      matOpts.blendDstAlpha = THREE.OneFactor;
      matOpts.stencilWrite = true;
      matOpts.stencilRef = 68;
      matOpts.stencilFunc = THREE.EqualStencilFunc;
      matOpts.stencilZPass = THREE.KeepStencilOp;
      matOpts.stencilFail = THREE.KeepStencilOp;
      matOpts.stencilZFail = THREE.KeepStencilOp;
    } else if (st === 5) {
      // m_ehl: HDR 眼神高光，Additive RGB + 保持底色 Alpha 1.0 + Stencil==68 裁剪
      matOpts.transparent = true;
      matOpts.depthWrite = false;
      matOpts.polygonOffset = true;
      matOpts.polygonOffsetFactor = -2;
      matOpts.polygonOffsetUnits = -2;
      matOpts.blending = THREE.CustomBlending;
      matOpts.blendEquation = THREE.AddEquation;
      matOpts.blendSrc = THREE.OneFactor;
      matOpts.blendDst = THREE.OneFactor;
      matOpts.blendEquationAlpha = THREE.AddEquation;
      matOpts.blendSrcAlpha = THREE.ZeroFactor;
      matOpts.blendDstAlpha = THREE.OneFactor;
      matOpts.stencilWrite = true;
      matOpts.stencilRef = 68;
      matOpts.stencilFunc = THREE.EqualStencilFunc;
      matOpts.stencilZPass = THREE.KeepStencilOp;
      matOpts.stencilFail = THREE.KeepStencilOp;
      matOpts.stencilZFail = THREE.KeepStencilOp;
    }

    const toonMat = new THREE.ShaderMaterial(matOpts);
    toonMat.userData.shaderType = st;
    toonMatCache.set(cacheKey, toonMat);
    return toonMat;
  }

  function getOrCreateOutlineMaterial(origMat, hasVertexColor, hasSmoothTangent) {
    const st = inferShaderType(origMat);
    // 仅实体体积网格（身体/头发/脸皮）生成反面外扩描边；
    // 双面镂空薄片（st===1: m_bdyco 蕾丝 / m_hirco 细碎发丝）及眼部/眉睫不加反面外扩，杜绝黑点与悬浮虚线
    if (st !== 0 && st !== 8 && st !== 9) return null;

    const cacheKey = `${origMat.uuid}_${hasVertexColor ? 1 : 0}_${hasSmoothTangent ? 1 : 0}`;
    if (outlineMatCache.has(cacheKey)) return outlineMatCache.get(cacheKey);

    const gk = origMat.userData?.gakumas || {};
    const texMap = gk.textures || {};
    const baseMap = origMat.map || FALLBACK_WHITE_SRGB;
    const shadeMap = loadedExtraTex.get(texMap.shadeMap) || null;
    const isAlphaTest = Boolean(gk.alphaTest) || st === 1 || origMat.alphaTest > 0;
    const cutoff = typeof gk.cutoff === 'number' ? gk.cutoff : (origMat.alphaTest || 0.5);

    // 精细调校各部位描边粗细（米为单位，在 2.95m 视角下约 1.0–1.8px 锐利动漫线）
    let baseWidth = 0.0021;
    let zBias = 0.00025;
    let darken = 0.44;
    if (st === 1) {
      // 蕾丝/花边/碎发略细，避免薄边发糊
      baseWidth = 0.0012;
      darken = 0.50;
    } else if (st === 8) {
      // 头发线条略微干练柔和
      baseWidth = 0.0019;
      darken = 0.46;
    } else if (st === 9) {
      // 脸部轮廓（已叠乘 COLOR_0.a=0.125 权重，此处设稍高基准得到约 0.8px 细润脸线）
      baseWidth = 0.0026;
      zBias = 0.00075;
      darken = 0.55;
    }

    const defines = {};
    if (hasSmoothTangent) defines.HAS_SMOOTH_TANGENT = 1;

    const outlineMat = new THREE.ShaderMaterial({
      name: `${origMat.name || 'gakumas'}_outline`,
      vertexShader: OUTLINE_VERTEX_SHADER,
      fragmentShader: OUTLINE_FRAGMENT_SHADER,
      defines,
      uniforms: {
        uBaseMap: { value: baseMap },
        uShadeMap: { value: shadeMap || FALLBACK_WHITE_SRGB },
        uHasShadeMap: { value: shadeMap ? 1.0 : 0.0 },
        uAlphaTest: { value: isAlphaTest ? 1.0 : 0.0 },
        uCutoff: { value: cutoff },
        uOutlineWidth: { value: baseWidth },
        uZBias: { value: zBias },
        uOutlineDarken: { value: darken },
        uShaderType: { value: st },
      },
      vertexColors: hasVertexColor,
      side: THREE.BackSide,
      transparent: false,
      depthWrite: true,
      depthTest: true,
    });
    outlineMat.userData.isOutline = true;
    outlineMatCache.set(cacheKey, outlineMat);
    return outlineMat;
  }

  // 3. 替换场景网格材质并挂载共享骨骼与表情的伴生描边网格
  const outlineSyncPairs = [];

  for (const mesh of meshes) {
    const geom = mesh.geometry;
    const hasVertexColor = Boolean(geom?.attributes?.color);
    const hasSmoothTangent = Boolean(geom?.attributes?.tangent);
    const isMultiMat = Array.isArray(mesh.material);
    const origList = isMultiMat ? mesh.material : [mesh.material];

    const newToonList = origList.map((m) => (m ? getOrCreateToonMaterial(m, hasVertexColor) : m));
    mesh.material = isMultiMat ? newToonList : newToonList[0];

    // 按材质类型设定 renderOrder：眼白(1) -> 虹膜(2) -> 眼神高光(3)
    const maxSt = Math.max(...newToonList.map((m) => m?.userData?.shaderType ?? 0));
    if (maxSt === 5) {
      mesh.renderOrder = 3;
    } else if (maxSt === 4) {
      mesh.renderOrder = 2;
    } else {
      mesh.renderOrder = 1;
    }

    // 构建共享 Geometry + Skeleton 的反面外扩描边网格
    if (enableOutline && mesh.parent) {
      if (!isMultiMat) {
        const oMat = getOrCreateOutlineMaterial(origList[0], hasVertexColor, hasSmoothTangent);
        if (oMat) {
          const outlineMesh = mesh.isSkinnedMesh
            ? new THREE.SkinnedMesh(geom, oMat)
            : new THREE.Mesh(geom, oMat);
          outlineMesh.name = `${mesh.name}_outline`;
          outlineMesh.position.copy(mesh.position);
          outlineMesh.quaternion.copy(mesh.quaternion);
          outlineMesh.scale.copy(mesh.scale);
          outlineMesh.frustumCulled = false;
          outlineMesh.renderOrder = 0;
          outlineMesh.userData.isOutlineMesh = true;
          if (mesh.isSkinnedMesh && mesh.skeleton) {
            outlineMesh.bind(mesh.skeleton, mesh.bindMatrix);
          }
          if (mesh.morphTargetInfluences && mesh.morphTargetInfluences.length > 0) {
            outlineMesh.morphTargetDictionary = mesh.morphTargetDictionary;
            outlineMesh.morphTargetInfluences = new Array(mesh.morphTargetInfluences.length).fill(0);
            outlineSyncPairs.push({ src: mesh, dst: outlineMesh });
          }
          mesh.parent.add(outlineMesh);
        }
      }
    }
  }

  // 释放原 MeshStandardMaterial（保留已被新着色器复用的贴图）
  for (const m of origMats) {
    m.dispose();
  }

  return { outlineSyncPairs, ownedTextures };
}

/**
 * 释放升级后的场景树（安全处理多材质共享贴图与全局占位纹理）。
 */
export function disposeNprObjectTree(root) {
  if (!root) return;
  const disposedGeoms = new Set();
  const disposedMats = new Set();
  const disposedTexs = new Set();

  root.traverse((obj) => {
    if (!obj.isMesh) return;
    if (obj.geometry && !disposedGeoms.has(obj.geometry)) {
      disposedGeoms.add(obj.geometry);
      obj.geometry.dispose();
    }
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      if (!m || disposedMats.has(m)) continue;
      disposedMats.add(m);
      for (const key of ['map', 'emissiveMap', 'normalMap', 'roughnessMap', 'metalnessMap']) {
        const t = m[key];
        if (t && !t.userData?.__isSharedFallback && !disposedTexs.has(t)) {
          disposedTexs.add(t);
          if (typeof t.dispose === 'function') t.dispose();
        }
      }
      if (m.uniforms) {
        for (const u of Object.values(m.uniforms)) {
          const t = u?.value;
          if (t && t.isTexture && !t.userData?.__isSharedFallback && !disposedTexs.has(t)) {
            disposedTexs.add(t);
            t.dispose();
          }
        }
      }
      m.dispose();
    }
  });
}
