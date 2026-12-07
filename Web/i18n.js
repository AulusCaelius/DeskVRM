import { isWindows } from './bridge.js';

const ROTATE_KEY = isWindows ? 'Alt' : 'Option';

const MESSAGES = {
  'zh-Hans': {
    htmlLang: 'zh-CN',
    appTitle: 'DeskVRM',
    wardrobeTitle: '模型库',
    wardrobeDocTitle: '模型库 · DeskVRM',
    loading: '加载中…',
    loadFailed: '加载失败',
    catalogReadError: '无法读取衣柜索引',
    searchPlaceholder: '搜索角色…',
    wearingPrefix: '当前穿戴：',
    outfitCountPill: (n) => `${n} 套`,
    charMeta: (sub, n) => `${sub} · 共 ${n} 套可用服装`,
    emptyOutfits: '暂无可用服装',
    footerHint: `左键轻点互动 · 拖动移动 · 滚轮缩放 · ${ROTATE_KEY}+拖动旋转`,
    importBtn: '＋ 导入模型',
    importMotionBtn: '＋ 导入通用动作',
    importCharMotionBtn: '＋ 导入专属动作',
    importHint: '支持拖入或选择 .vrm / .glb / .vrmpack / .vrma',
    tabModels: '模型',
    tabMotions: '通用动作',
    subTabOutfits: '服装',
    subTabCharMotions: (n) => `专属动作 (${n})`,
    kindMotion: (n) => `互动动作 (${n})`,
    kindIdle: (n) => `待机循环 (${n})`,
    motionSearchPlaceholder: '搜索动作名称 / 编号…',
    batchSelect: '批量选择',
    batchCancel: '取消',
    selectAll: '全选',
    deselectAll: '取消全选',
    batchDelete: (n) => `删除已选 (${n})`,
    emptyMotions: '暂无通用动作。未配置专属动作的模型将自动使用此处的动作，否则使用内置预设站姿；拖放 .vrma 到此处即可导入。',
    emptyCharMotions: '该模型暂无专属动作。待机与互动将自动回退到「通用动作库」或内置预设站姿；拖放 .vrma 到此处即可导入。',
    emptyModels: '暂无模型，请点击右上角导入或拖入文件',
    emptyTitle: '还没有导入任何 3D 模型',
    emptyDesc: '将 .vrm / .glb / .vrmpack 文件直接拖放到此窗口，或点击下方按钮选择文件导入。',
    emptyImportBtn: '＋ 选择模型文件导入',
    restoreHidden: (n) => `恢复已移除内置项 (${n})`,
    userImportedTag: '导入',
    moodLabels: {
      all: '全部', happy: '开心', proud: '得意', shy: '害羞',
      energetic: '元气', friendly: '友好', surprised: '惊讶',
      thinking: '思考', playful_angry: '傲娇', troubled: '困扰',
    },
    renameAction: '重命名',
    removeAction: '移除',
    previewMotion: '预览动作',
    stopPreview: '结束预览',
    renamePrompt: '输入新的显示名称：',
    licenseLabel: (authors, lic) => [authors, lic].filter(Boolean).join(' · '),
    roleGroups: {
      custom: '我的导入模型',
      idol: '内置角色',
      sub_character: '扩展角色',
    },
    outfitGroups: {
      all: '全部',
      schl: '校服',
      casl: '私服',
      trng: '训练服',
      cstm_exclusive: '个人演出服',
      cstm_unit: '小队演出服',
      cstm_common: '通用演出服',
      spcs: '特殊服',
      othr: '其他',
    },
  },
  'zh-Hant': {
    htmlLang: 'zh-TW',
    appTitle: 'DeskVRM',
    wardrobeTitle: '模型庫',
    wardrobeDocTitle: '模型庫 · DeskVRM',
    loading: '載入中…',
    loadFailed: '載入失敗',
    catalogReadError: '無法讀取衣櫃索引',
    searchPlaceholder: '搜尋角色…',
    wearingPrefix: '目前穿戴：',
    outfitCountPill: (n) => `${n} 套`,
    charMeta: (sub, n) => `${sub} · 共 ${n} 套可用服裝`,
    emptyOutfits: '暫無可用服裝',
    footerHint: `左鍵輕點互動 · 拖曳移動 · 滾輪縮放 · ${ROTATE_KEY}+拖曳旋轉`,
    importBtn: '＋ 匯入模型',
    importMotionBtn: '＋ 匯入通用動作',
    importCharMotionBtn: '＋ 匯入專屬動作',
    importHint: '支援拖入或選擇 .vrm / .glb / .vrmpack / .vrma',
    tabModels: '模型',
    tabMotions: '通用動作',
    subTabOutfits: '服裝',
    subTabCharMotions: (n) => `專屬動作 (${n})`,
    kindMotion: (n) => `互動動作 (${n})`,
    kindIdle: (n) => `待機循環 (${n})`,
    motionSearchPlaceholder: '搜尋動作名稱 / 編號…',
    batchSelect: '批次選取',
    batchCancel: '取消',
    selectAll: '全選',
    deselectAll: '取消全選',
    batchDelete: (n) => `刪除已選 (${n})`,
    emptyMotions: '暫無通用動作。未設定專屬動作的模型將自動使用此處的動作，否則使用內建預設站姿；拖放 .vrma 到此處即可匯入。',
    emptyCharMotions: '該模型暫無專屬動作。待機與互動將自動回退到「通用動作庫」或內建預設站姿；拖放 .vrma 到此處即可匯入。',
    emptyModels: '暫無模型，請點擊右上角匯入或拖入檔案',
    emptyTitle: '尚未匯入任何 3D 模型',
    emptyDesc: '將 .vrm / .glb / .vrmpack 檔案直接拖放到此視窗，或點擊下方按鈕選擇檔案匯入。',
    emptyImportBtn: '＋ 選擇模型檔案匯入',
    restoreHidden: (n) => `復原已移除內建項目 (${n})`,
    userImportedTag: '匯入',
    moodLabels: {
      all: '全部', happy: '開心', proud: '得意', shy: '害羞',
      energetic: '元氣', friendly: '友好', surprised: '驚訝',
      thinking: '思考', playful_angry: '傲嬌', troubled: '困擾',
    },
    renameAction: '重新命名',
    removeAction: '移除',
    previewMotion: '預覽動作',
    stopPreview: '結束預覽',
    renamePrompt: '輸入新的顯示名稱：',
    licenseLabel: (authors, lic) => [authors, lic].filter(Boolean).join(' · '),
    roleGroups: {
      custom: '我的匯入模型',
      idol: '內建角色',
      sub_character: '擴充角色',
    },
    outfitGroups: {
      all: '全部',
      schl: '校服',
      casl: '私服',
      trng: '訓練服',
      cstm_exclusive: '個人演出服',
      cstm_unit: '小隊演出服',
      cstm_common: '通用演出服',
      spcs: '特殊服',
      othr: '其他',
    },
  },
  ja: {
    htmlLang: 'ja',
    appTitle: 'DeskVRM',
    wardrobeTitle: 'ライブラリ',
    wardrobeDocTitle: 'ライブラリ · DeskVRM',
    loading: '読み込み中…',
    loadFailed: '読み込みに失敗しました',
    catalogReadError: 'ワードローブ索引を読み込めません',
    searchPlaceholder: 'キャラクターを検索…',
    wearingPrefix: '着用中：',
    outfitCountPill: (n) => `${n}着`,
    charMeta: (sub, n) => `${sub} · ${n}着の衣装`,
    emptyOutfits: '利用可能な衣装がありません',
    footerHint: `クリックでふれあい · ドラッグで移動 · スクロールで拡大縮小 · ${ROTATE_KEY}+ドラッグで回転`,
    importBtn: '＋ モデル追加',
    importMotionBtn: '＋ 共通モーション追加',
    importCharMotionBtn: '＋ 専用モーション追加',
    importHint: '.vrm / .glb / .vrmpack / .vrma をドラッグ＆ドロップ可',
    tabModels: 'モデル',
    tabMotions: '共通モーション',
    subTabOutfits: '衣装',
    subTabCharMotions: (n) => `専用モーション (${n})`,
    kindMotion: (n) => `リアクション (${n})`,
    kindIdle: (n) => `待機ループ (${n})`,
    motionSearchPlaceholder: 'モーション名で検索…',
    batchSelect: '複数選択',
    batchCancel: 'キャンセル',
    selectAll: 'すべて選択',
    deselectAll: '選択解除',
    batchDelete: (n) => `選択削除 (${n})`,
    emptyMotions: '共通モーションがありません。専用モーション未設定のモデルはここを参照するか、内蔵待機ポーズを使用します。',
    emptyCharMotions: 'このモデルの専用モーションはありません。共通モーションまたは内蔵待機ポーズを使用します。.vrma をドロップして追加できます。',
    emptyModels: 'モデルがありません。右上のボタンまたはドラッグで追加してください',
    emptyTitle: 'モデルがまだありません',
    emptyDesc: '.vrm / .glb / .vrmpack ファイルをここにドラッグ＆ドロップするか、下のボタンから追加してください。',
    emptyImportBtn: '＋ モデルファイルを選択',
    restoreHidden: (n) => `削除した内蔵項目を復元 (${n})`,
    userImportedTag: '追加',
    moodLabels: {
      all: 'すべて', happy: '喜び', proud: '得意', shy: '照れ',
      energetic: '元気', friendly: '親しみ', surprised: '驚き',
      thinking: '思考', playful_angry: 'ぷんすか', troubled: '困り',
    },
    renameAction: '名前変更',
    removeAction: '削除',
    previewMotion: 'プレビュー',
    stopPreview: 'プレビュー終了',
    renamePrompt: '新しい表示名を入力してください：',
    licenseLabel: (authors, lic) => [authors, lic].filter(Boolean).join(' · '),
    roleGroups: {
      custom: 'インポート済みモデル',
      idol: '内蔵モデル',
      sub_character: '拡張モデル',
    },
    outfitGroups: {
      all: 'すべて',
      schl: '制服',
      casl: '私服',
      trng: 'トレーニングウェア',
      cstm_exclusive: '専用ライブ衣装',
      cstm_unit: 'ユニット衣装',
      cstm_common: '共通ライブ衣装',
      spcs: 'スペシャル衣装',
      othr: 'その他',
    },
  },
  en: {
    htmlLang: 'en',
    appTitle: 'DeskVRM',
    wardrobeTitle: 'Library',
    wardrobeDocTitle: 'Library — DeskVRM',
    loading: 'Loading…',
    loadFailed: 'Failed to load',
    catalogReadError: 'Unable to load wardrobe catalog',
    searchPlaceholder: 'Search characters…',
    wearingPrefix: 'Wearing: ',
    outfitCountPill: (n) => (n === 1 ? '1 outfit' : `${n} outfits`),
    charMeta: (sub, n) => `${sub} · ${n === 1 ? '1 outfit' : `${n} outfits`}`,
    emptyOutfits: 'No outfits available',
    footerHint: `Click to interact · Drag to move · Scroll to resize · ${ROTATE_KEY}+Drag to rotate`,
    importBtn: '＋ Import',
    importMotionBtn: '＋ Import Universal',
    importCharMotionBtn: '＋ Import Exclusive',
    importHint: 'Drop .vrm / .glb / .vrmpack / .vrma files to import',
    tabModels: 'Models',
    tabMotions: 'Universal Motions',
    subTabOutfits: 'Outfits',
    subTabCharMotions: (n) => `Model Motions (${n})`,
    kindMotion: (n) => `Reactions (${n})`,
    kindIdle: (n) => `Idle Loops (${n})`,
    motionSearchPlaceholder: 'Search motions…',
    batchSelect: 'Select',
    batchCancel: 'Cancel',
    selectAll: 'Select All',
    deselectAll: 'Deselect All',
    batchDelete: (n) => `Delete (${n})`,
    emptyMotions: 'No universal motions yet. Models without exclusive motions fall back here, or use built-in preset idle poses.',
    emptyCharMotions: 'No exclusive motions for this model yet. Falls back to Universal Motions or built-in preset idle poses. Drop .vrma files here to import.',
    emptyModels: 'No models available. Drop a .vrm / .glb file or click + Import.',
    emptyTitle: 'No 3D Models Yet',
    emptyDesc: 'Drop a .vrm, .glb, or .vrmpack file anywhere in this window, or click below to import.',
    emptyImportBtn: '＋ Select Model File',
    restoreHidden: (n) => `Restore Hidden (${n})`,
    userImportedTag: 'Imported',
    moodLabels: {
      all: 'All', happy: 'Happy', proud: 'Proud', shy: 'Shy',
      energetic: 'Energetic', friendly: 'Friendly', surprised: 'Surprised',
      thinking: 'Thinking', playful_angry: 'Playful', troubled: 'Troubled',
    },
    renameAction: 'Rename',
    removeAction: 'Remove',
    previewMotion: 'Preview',
    stopPreview: 'Stop Preview',
    renamePrompt: 'Enter a new display name:',
    licenseLabel: (authors, lic) => [authors, lic].filter(Boolean).join(' · '),
    roleGroups: {
      custom: 'My Imported Models',
      idol: 'Built-in Models',
      sub_character: 'Extra Models',
    },
    outfitGroups: {
      all: 'All',
      schl: 'Uniform',
      casl: 'Casual',
      trng: 'Training',
      cstm_exclusive: 'Signature Stage',
      cstm_unit: 'Unit Stage',
      cstm_common: 'Stage',
      spcs: 'Special',
      othr: 'Other',
    },
  },
};

function normalizeLang(raw) {
  const s = String(raw || '').toLowerCase();
  if (s.startsWith('zh-hant') || s.startsWith('zh-tw') || s.startsWith('zh-hk') || s.startsWith('zh-mo')) {
    return 'zh-Hant';
  }
  if (s.startsWith('zh')) return 'zh-Hans';
  if (s.startsWith('ja')) return 'ja';
  return 'en';
}

export const activeLang = normalizeLang(
  window.__DESKVRM_LANG || window.__HOSHISTAGE_LANG || (navigator.languages && navigator.languages[0]) || navigator.language || 'en'
);

export const t = MESSAGES[activeLang] || MESSAGES.en;

export function getCharacterNames(c) {
  if (activeLang === 'ja') {
    return {
      primary: c.name_ja || c.name_zh || c.code,
      secondary: c.name_en || c.name_zh || '',
    };
  }
  if (activeLang === 'en') {
    return {
      primary: c.name_en || c.name_zh || c.code,
      secondary: c.name_ja || '',
    };
  }
  return {
    primary: c.name_zh || c.name_ja || c.code,
    secondary: c.name_ja || '',
  };
}

export function getRoleGroupLabel(roleGroup, fallback) {
  return t.roleGroups[roleGroup] || fallback || roleGroup;
}

export function getOutfitGroupLabel(uiGroup, fallback) {
  return t.outfitGroups[uiGroup] || fallback || uiGroup;
}

export function getOutfitDisplayName(outfit) {
  if (!outfit) return '';
  if (outfit.names && typeof outfit.names === 'object') {
    const hit = outfit.names[activeLang] || outfit.names['zh-Hans'] || outfit.names.ja || outfit.names.en;
    if (hit) return hit;
  }
  const groupLabel = getOutfitGroupLabel(outfit.ui_group, outfit.group_label || outfit.category);
  const numMatch = String(outfit.id || '').match(/(\d+)$/);
  if (numMatch) {
    return `${groupLabel} #${numMatch[1]}`;
  }
  return outfit.id || groupLabel;
}
