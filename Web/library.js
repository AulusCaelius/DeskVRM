import { t, getCharacterNames, getRoleGroupLabel, getOutfitGroupLabel, getOutfitDisplayName } from './i18n.js';
import { postNativeMessage } from './bridge.js';

const ROLE_ORDER = ['custom', 'idol', 'sub_character'];

const state = {
  catalog: null,
  charMap: new Map(),
  activeCharCode: '',
  activeOutfitId: '',
  viewingCharCode: '',
  groupFilter: 'all',
  charQuery: '',

  activeTab: 'models', // 'models' | 'motions'
  charSubTab: 'outfits', // 'outfits' | 'motions'
  charMotionKind: 'motion', // 'motion' | 'idle'
  charMotionQuery: '',
  charBatchMode: false,
  charSelectedBundles: new Set(),
  visibleCharMotionBundles: [],
  motionKind: 'motion', // 'motion' | 'idle'
  motionMood: 'all',
  motionQuery: '',
  batchMode: false,
  selectedBundles: new Set(),
  visibleMotionBundles: [],
  previewingIdleBundle: '',
};

let suppressCardClick = false;
const PLAY_ICON_SVG = '<svg width="10" height="10" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true"><path d="M3 2.1v7.8c0 .5.55.82.98.55l6.2-3.9a.64.64 0 0 0 0-1.1l-6.2-3.9A.64.64 0 0 0 3 2.1z"/></svg>';
const STOP_ICON_SVG = '<svg width="9" height="9" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true"><rect x="2.2" y="2.2" width="7.6" height="7.6" rx="1.6"/></svg>';

const el = {
  wardrobeTitle: document.getElementById('wardrobeTitle'),
  headerSummary: document.getElementById('headerSummary'),
  tabModels: document.getElementById('tabModels'),
  tabMotions: document.getElementById('tabMotions'),
  btnImport: document.getElementById('btnImport'),
  modelsPane: document.getElementById('modelsPane'),
  modelsEmptyPane: document.getElementById('modelsEmptyPane'),
  emptyTitle: document.getElementById('emptyTitle'),
  emptyDesc: document.getElementById('emptyDesc'),
  btnEmptyImport: document.getElementById('btnEmptyImport'),
  motionsPane: document.getElementById('motionsPane'),
  charSearch: document.getElementById('charSearch'),
  charList: document.getElementById('charList'),
  selectedCharName: document.getElementById('selectedCharName'),
  selectedCharMeta: document.getElementById('selectedCharMeta'),
  selectedCharLicense: document.getElementById('selectedCharLicense'),
  charActions: document.getElementById('charActions'),
  groupChips: document.getElementById('groupChips'),
  outfitGrid: document.getElementById('outfitGrid'),
  charSubTabs: document.getElementById('charSubTabs'),
  subTabOutfits: document.getElementById('subTabOutfits'),
  subTabCharMotions: document.getElementById('subTabCharMotions'),
  charOutfitsView: document.getElementById('charOutfitsView'),
  charMotionsView: document.getElementById('charMotionsView'),
  charTabKindMotion: document.getElementById('charTabKindMotion'),
  charTabKindIdle: document.getElementById('charTabKindIdle'),
  charMotionSearch: document.getElementById('charMotionSearch'),
  btnCharBatchMode: document.getElementById('btnCharBatchMode'),
  btnCharSelectAll: document.getElementById('btnCharSelectAll'),
  btnCharDeleteBatch: document.getElementById('btnCharDeleteBatch'),
  charMotionGrid: document.getElementById('charMotionGrid'),
  tabKindMotion: document.getElementById('tabKindMotion'),
  tabKindIdle: document.getElementById('tabKindIdle'),
  motionSearch: document.getElementById('motionSearch'),
  btnBatchMode: document.getElementById('btnBatchMode'),
  btnSelectAll: document.getElementById('btnSelectAll'),
  btnDeleteBatch: document.getElementById('btnDeleteBatch'),
  moodChips: document.getElementById('moodChips'),
  motionGrid: document.getElementById('motionGrid'),
  marqueeBox: document.getElementById('marqueeBox'),
  footerHint: document.getElementById('footerHint'),
  btnRestoreHidden: document.getElementById('btnRestoreHidden'),
};

function applyStaticLocale() {
  document.documentElement.lang = t.htmlLang;
  document.title = t.wardrobeDocTitle;
  el.wardrobeTitle.textContent = t.wardrobeTitle;
  el.headerSummary.textContent = t.loading;
  el.tabModels.textContent = t.tabModels;
  el.tabMotions.textContent = t.tabMotions;
  el.charSearch.placeholder = t.searchPlaceholder;
  el.motionSearch.placeholder = t.motionSearchPlaceholder;
  if (el.charMotionSearch) el.charMotionSearch.placeholder = t.motionSearchPlaceholder;
  if (el.subTabOutfits) el.subTabOutfits.textContent = t.subTabOutfits;
  el.footerHint.textContent = `${t.footerHint} · ${t.importHint}`;
  if (el.emptyTitle) el.emptyTitle.textContent = t.emptyTitle;
  if (el.emptyDesc) el.emptyDesc.textContent = t.emptyDesc;
  if (el.btnEmptyImport) el.btnEmptyImport.textContent = t.emptyImportBtn;
  updateImportButtonLabel();
}

function updateImportButtonLabel() {
  if (!el.btnImport) return;
  if (state.activeTab === 'motions') {
    el.btnImport.textContent = t.importMotionBtn;
  } else if (state.activeTab === 'models' && state.charSubTab === 'motions' && state.viewingCharCode) {
    el.btnImport.textContent = t.importCharMotionBtn;
  } else {
    el.btnImport.textContent = t.importBtn;
  }
  el.btnImport.title = t.importHint;
}

function syncDropContext() {
  if (state.activeTab === 'motions') {
    postToNative({ type: 'setDropContext', targetChar: 'cmmn', motionKind: state.motionKind });
  } else if (state.charSubTab === 'motions' && state.viewingCharCode) {
    postToNative({ type: 'setDropContext', targetChar: state.viewingCharCode, motionKind: state.charMotionKind });
  } else {
    postToNative({ type: 'setDropContext', targetChar: state.viewingCharCode || 'cmmn', motionKind: 'motion' });
  }
}

function postToNative(payload) {
  postNativeMessage('libraryBridge', payload);
}

function stopIdlePreviewIfActive() {
  if (!state.previewingIdleBundle) return;
  state.previewingIdleBundle = '';
  postToNative({ type: 'stopPreviewMotion' });
}

function renderActiveMotionPane() {
  if (state.activeTab === 'motions') {
    renderMotionsPane();
  } else if (state.charSubTab === 'motions') {
    renderCharMotionsPane();
  }
}

function triggerCardPreview(m, kind, targetChar) {
  if (kind === 'idle' && state.previewingIdleBundle === m.bundle) {
    stopIdlePreviewIfActive();
    renderActiveMotionPane();
    return;
  }
  state.previewingIdleBundle = (kind === 'idle') ? m.bundle : '';
  postToNative({
    type: 'previewMotion',
    bundle: m.bundle,
    kind,
    urlPath: m.url_path,
    mood: m.mood || 'friendly',
    targetChar,
  });
  renderActiveMotionPane();
}

function createCardPreviewButton(m, kind, targetChar) {
  const isPlaying = (kind === 'idle' && state.previewingIdleBundle === m.bundle);
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `card-preview-btn${isPlaying ? ' playing' : ''}`;
  btn.innerHTML = isPlaying ? STOP_ICON_SVG : PLAY_ICON_SVG;
  btn.title = isPlaying ? t.stopPreview : t.previewMotion;
  btn.onclick = (e) => {
    e.stopPropagation();
    triggerCardPreview(m, kind, targetChar);
  };
  return btn;
}

function updateHeaderSummary() {
  const ch = state.charMap.get(state.activeCharCode);
  if (!ch) {
    el.headerSummary.textContent = '';
    return;
  }
  const names = getCharacterNames(ch);
  const activeOutfit = (ch.outfits || []).find((o) => o.id === state.activeOutfitId);
  const outfitLabel = activeOutfit ? getOutfitDisplayName(activeOutfit) : state.activeOutfitId;
  el.headerSummary.textContent = `${t.wearingPrefix}${names.primary} · ${outfitLabel}`;
}

function updateFooterRestore() {
  const hiddenCount = state.catalog?.hidden_builtin_count || 0;
  if (hiddenCount > 0) {
    el.btnRestoreHidden.textContent = t.restoreHidden(hiddenCount);
    el.btnRestoreHidden.classList.remove('hidden');
  } else {
    el.btnRestoreHidden.classList.add('hidden');
  }
}

function formatBadgeText(ch) {
  const fmt = String(ch.format || '').toLowerCase();
  if (fmt === 'vrm') return 'VRM';
  if (fmt === 'pack' || fmt === 'custom_npr') return 'PACK';
  return 'GLB';
}

function renderCharList() {
  if (!state.catalog) return;
  const q = state.charQuery.trim().toLowerCase();
  el.charList.innerHTML = '';

  for (const rgroup of ROLE_ORDER) {
    const members = (state.catalog.characters || []).filter(
      (c) =>
        c.role_group === rgroup &&
        (!q ||
          (c.code || '').toLowerCase().includes(q) ||
          (c.name_zh || '').toLowerCase().includes(q) ||
          (c.name_ja || '').toLowerCase().includes(q) ||
          (c.name_en || '').toLowerCase().includes(q))
    );
    if (!members.length) continue;

    if (rgroup !== 'custom') {
      members.sort((a, b) => (b.outfits.length !== a.outfits.length ? b.outfits.length - a.outfits.length : 0));
    }

    const heading = document.createElement('div');
    heading.className = 'group-heading';
    heading.textContent = getRoleGroupLabel(rgroup, members[0].role_group_label);
    el.charList.appendChild(heading);

    for (const c of members) {
      const names = getCharacterNames(c);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `char-item${c.code === state.viewingCharCode ? ' active' : ''}`;
      const multiClass = c.outfits.length > 1 ? ' multi' : '';

      const left = document.createElement('div');
      left.className = 'char-item-left';

      if (c.is_user_imported) {
        if (c.thumbnail_url) {
          const img = document.createElement('img');
          img.className = 'char-thumb';
          img.src = '/' + c.thumbnail_url;
          img.alt = names.primary;
          left.appendChild(img);
        } else {
          const badge = document.createElement('div');
          badge.className = 'char-thumb-badge';
          badge.textContent = formatBadgeText(c);
          left.appendChild(badge);
        }
      }

      const nameWrap = document.createElement('div');
      const primaryDiv = document.createElement('div');
      primaryDiv.className = 'char-name-zh';
      primaryDiv.textContent = names.primary;
      nameWrap.appendChild(primaryDiv);

      const subDiv = document.createElement('div');
      subDiv.className = 'char-name-ja';
      subDiv.textContent = c.is_user_imported ? formatBadgeText(c) : names.secondary;
      nameWrap.appendChild(subDiv);
      left.appendChild(nameWrap);

      const pill = document.createElement('span');
      pill.className = `count-pill${multiClass}`;
      pill.textContent = t.outfitCountPill(c.outfits.length);

      btn.appendChild(left);
      btn.appendChild(pill);
      btn.onclick = () => {
        state.viewingCharCode = c.code;
        state.groupFilter = 'all';
        renderCharList();
        renderOutfitPane();
        if (c.outfits.length === 1) {
          applySelection(c.code, c.outfits[0].id);
        }
      };
      el.charList.appendChild(btn);
    }
  }
}

function syncCharMotionBatchToolbar() {
  if (el.btnCharBatchMode) {
    el.btnCharBatchMode.textContent = state.charBatchMode ? t.batchCancel : t.batchSelect;
  }
  const vis = state.visibleCharMotionBundles || [];
  if (el.btnCharSelectAll) {
    const showSelAll = state.charBatchMode && vis.length > 0;
    el.btnCharSelectAll.classList.toggle('hidden', !showSelAll);
    const allSel = vis.length > 0 && vis.every((b) => state.charSelectedBundles.has(b));
    el.btnCharSelectAll.textContent = allSel ? t.deselectAll : t.selectAll;
  }
  if (el.btnCharDeleteBatch) {
    el.btnCharDeleteBatch.classList.toggle('hidden', !state.charBatchMode || state.charSelectedBundles.size === 0);
    el.btnCharDeleteBatch.textContent = t.batchDelete(state.charSelectedBundles.size);
  }
}

function syncUniversalMotionBatchToolbar() {
  el.btnBatchMode.textContent = state.batchMode ? t.batchCancel : t.batchSelect;
  const vis = state.visibleMotionBundles || [];
  if (el.btnSelectAll) {
    const showSelAll = state.batchMode && vis.length > 0;
    el.btnSelectAll.classList.toggle('hidden', !showSelAll);
    const allSel = vis.length > 0 && vis.every((b) => state.selectedBundles.has(b));
    el.btnSelectAll.textContent = allSel ? t.deselectAll : t.selectAll;
  }
  el.btnDeleteBatch.classList.toggle('hidden', !state.batchMode || state.selectedBundles.size === 0);
  el.btnDeleteBatch.textContent = t.batchDelete(state.selectedBundles.size);
}

function renderCharMotionsPane() {
  if (!state.catalog || !el.charMotionGrid) return;
  const charCode = state.viewingCharCode;
  const allMots = (state.catalog.motions || []).filter((m) => m.target_char === charCode);
  const allIdles = (state.catalog.idle_loops || []).filter((m) => m.target_char === charCode);
  const totalExcl = allMots.length + allIdles.length;
  if (el.subTabCharMotions) {
    el.subTabCharMotions.textContent = t.subTabCharMotions(totalExcl);
  }
  if (el.charTabKindMotion) {
    el.charTabKindMotion.textContent = t.kindMotion(allMots.length);
    el.charTabKindMotion.classList.toggle('active', state.charMotionKind === 'motion');
  }
  if (el.charTabKindIdle) {
    el.charTabKindIdle.textContent = t.kindIdle(allIdles.length);
    el.charTabKindIdle.classList.toggle('active', state.charMotionKind === 'idle');
  }

  const sourceList = state.charMotionKind === 'idle' ? allIdles : allMots;
  const q = state.charMotionQuery.trim().toLowerCase();
  const filtered = sourceList.filter((m) => {
    if (!q) return true;
    const hay = `${m.label_zh || ''} ${m.short_name || ''} ${m.bundle || ''} ${m.verb || ''}`.toLowerCase();
    return hay.includes(q);
  });
  state.visibleCharMotionBundles = filtered.map((m) => m.bundle);
  syncCharMotionBatchToolbar();
  el.charMotionGrid.classList.toggle('batch-mode', state.charBatchMode);

  el.charMotionGrid.innerHTML = '';
  if (!filtered.length) {
    el.charMotionGrid.innerHTML = `<div class="empty-tip">${t.emptyCharMotions}</div>`;
    return;
  }

  for (const m of filtered) {
    const label = m.label_zh || m.short_name || m.bundle;
    const isSel = state.charBatchMode && state.charSelectedBundles.has(m.bundle);
    const card = document.createElement('div');
    card.className = `motion-card${isSel ? ' selected' : ''}`;
    card.dataset.bundle = m.bundle;
    card.title = m.bundle;

    const nameEl = document.createElement('div');
    nameEl.className = 'outfit-name';
    nameEl.textContent = label;

    const metaEl = document.createElement('div');
    metaEl.className = 'outfit-meta';
    const moodTag = document.createElement('span');
    moodTag.className = 'tag';
    moodTag.textContent = t.moodLabels[m.mood] || m.mood || 'friendly';
    metaEl.appendChild(moodTag);

    if (typeof m.duration === 'number' && m.duration > 0) {
      const durTag = document.createElement('span');
      durTag.className = 'tag';
      durTag.textContent = `${m.duration.toFixed(1)}s`;
      metaEl.appendChild(durTag);
    }

    card.appendChild(nameEl);
    card.appendChild(metaEl);

    if (!state.charBatchMode) {
      const delX = document.createElement('button');
      delX.type = 'button';
      delX.className = 'card-del-btn';
      delX.textContent = '×';
      delX.title = t.removeAction;
      delX.onclick = (e) => {
        e.stopPropagation();
        postToNative({
          type: 'deleteMotions',
          bundles: [m.bundle],
          kind: state.charMotionKind,
          displayLabel: label,
        });
      };
      card.appendChild(delX);
    }

    card.appendChild(createCardPreviewButton(m, state.charMotionKind, charCode));

    card.onclick = () => {
      if (suppressCardClick) return;
      if (state.charBatchMode) {
        if (state.charSelectedBundles.has(m.bundle)) state.charSelectedBundles.delete(m.bundle);
        else state.charSelectedBundles.add(m.bundle);
        renderCharMotionsPane();
      } else {
        triggerCardPreview(m, state.charMotionKind, charCode);
      }
    };

    el.charMotionGrid.appendChild(card);
  }
}

function syncCharSubTabVisibility() {
  const isOutfits = state.charSubTab !== 'motions';
  el.subTabOutfits?.classList.toggle('active', isOutfits);
  el.subTabCharMotions?.classList.toggle('active', !isOutfits);
  el.charOutfitsView?.classList.toggle('hidden', !isOutfits);
  el.charMotionsView?.classList.toggle('hidden', isOutfits);
  updateImportButtonLabel();
  syncDropContext();
}

function renderOutfitPane() {
  const ch = state.charMap.get(state.viewingCharCode);
  if (!ch) {
    el.selectedCharName.textContent = '-';
    el.selectedCharMeta.textContent = '';
    el.selectedCharLicense.textContent = '';
    el.charActions.innerHTML = '';
    el.groupChips.innerHTML = '';
    el.outfitGrid.innerHTML = `<div class="empty-tip">${t.emptyModels}</div>`;
    if (el.subTabCharMotions) el.subTabCharMotions.textContent = t.subTabCharMotions(0);
    if (el.charMotionGrid) el.charMotionGrid.innerHTML = '';
    return;
  }
  renderCharMotionsPane();
  syncCharSubTabVisibility();

  const names = getCharacterNames(ch);
  el.selectedCharName.textContent = names.primary;
  el.selectedCharMeta.textContent = t.charMeta(
    ch.is_user_imported ? formatBadgeText(ch) : (names.secondary || ch.code),
    ch.outfits.length
  );

  const lic = ch.license || {};
  const authorsText = Array.isArray(lic.authors) ? lic.authors.filter(Boolean).join(', ') : '';
  const licText = lic.licenseName || lic.licenseUrl || '';
  el.selectedCharLicense.textContent = (authorsText || licText) ? t.licenseLabel(authorsText, licText) : '';
  el.selectedCharLicense.title = lic.licenseUrl || '';

  el.charActions.innerHTML = '';
  if (ch.is_user_imported) {
    const renameBtn = document.createElement('button');
    renameBtn.type = 'button';
    renameBtn.className = 'mini-btn';
    renameBtn.textContent = t.renameAction;
    renameBtn.onclick = () => {
      const nextName = window.prompt(t.renamePrompt, names.primary);
      if (nextName && nextName.trim()) {
        postToNative({ type: 'renameChar', charCode: ch.code, name: nextName.trim() });
      }
    };
    el.charActions.appendChild(renameBtn);
  }

  // 所有角色（含内置与导入）均支持移除
  const delBtn = document.createElement('button');
  delBtn.type = 'button';
  delBtn.className = 'mini-btn danger';
  delBtn.textContent = t.removeAction;
  delBtn.onclick = () => {
    postToNative({ type: 'deleteChar', charCode: ch.code, displayName: names.primary });
  };
  el.charActions.appendChild(delBtn);

  const groupCounts = new Map();
  for (const o of ch.outfits) {
    groupCounts.set(o.ui_group, (groupCounts.get(o.ui_group) || 0) + 1);
  }
  if (state.groupFilter !== 'all' && !groupCounts.has(state.groupFilter)) {
    state.groupFilter = 'all';
  }

  el.groupChips.innerHTML = '';
  if (groupCounts.size > 1) {
    const groups = [{ id: 'all' }, ...(state.catalog.outfit_groups || []).filter((g) => g.id !== 'all')];
    for (const grp of groups) {
      const cnt = grp.id === 'all' ? ch.outfits.length : (groupCounts.get(grp.id) || 0);
      if (cnt === 0) continue;
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `chip${state.groupFilter === grp.id ? ' active' : ''}`;
      chip.textContent = `${getOutfitGroupLabel(grp.id, grp.label)} (${cnt})`;
      chip.onclick = () => {
        state.groupFilter = grp.id;
        renderOutfitPane();
      };
      el.groupChips.appendChild(chip);
    }
  }

  const visibleOutfits = ch.outfits.filter((o) => state.groupFilter === 'all' || o.ui_group === state.groupFilter);
  el.outfitGrid.innerHTML = '';

  if (!visibleOutfits.length) {
    el.outfitGrid.innerHTML = `<div class="empty-tip">${t.emptyOutfits}</div>`;
    return;
  }

  for (const o of visibleOutfits) {
    const isWearing = ch.code === state.activeCharCode && o.id === state.activeOutfitId;
    const displayName = getOutfitDisplayName(o);
    const card = document.createElement('div');
    card.className = `outfit-card${isWearing ? ' active' : ''}`;
    card.title = o.id;

    const nameEl = document.createElement('div');
    nameEl.className = 'outfit-name';
    nameEl.textContent = displayName;
    const metaEl = document.createElement('div');
    metaEl.className = 'outfit-meta';
    const tagEl = document.createElement('span');
    tagEl.className = 'tag';
    tagEl.textContent = getOutfitGroupLabel(o.ui_group, o.group_label || o.category);
    metaEl.appendChild(tagEl);

    const delX = document.createElement('button');
    delX.type = 'button';
    delX.className = 'card-del-btn';
    delX.textContent = '×';
    delX.title = t.removeAction;
    delX.onclick = (e) => {
      e.stopPropagation();
      postToNative({ type: 'deleteOutfit', charCode: ch.code, outfitId: o.id, displayName });
    };

    card.appendChild(nameEl);
    card.appendChild(metaEl);
    card.appendChild(delX);
    card.onclick = () => applySelection(ch.code, o.id);
    el.outfitGrid.appendChild(card);
  }
}

function renderMotionsPane() {
  if (!state.catalog) return;
  const motions = (state.catalog.motions || []).filter((m) => !m.target_char || m.target_char === 'cmmn');
  const idles = (state.catalog.idle_loops || []).filter((m) => !m.target_char || m.target_char === 'cmmn');
  el.tabKindMotion.textContent = t.kindMotion(motions.length);
  el.tabKindIdle.textContent = t.kindIdle(idles.length);
  el.tabKindMotion.classList.toggle('active', state.motionKind === 'motion');
  el.tabKindIdle.classList.toggle('active', state.motionKind === 'idle');

  const sourceList = state.motionKind === 'idle' ? idles : motions;
  const q = state.motionQuery.trim().toLowerCase();

  // 情绪筛选胶囊（仅互动动作时展开多情绪）
  el.moodChips.innerHTML = '';
  if (state.motionKind === 'motion') {
    const moodCounts = new Map();
    for (const m of sourceList) {
      const md = m.mood || 'friendly';
      moodCounts.set(md, (moodCounts.get(md) || 0) + 1);
    }
    const moods = ['all', ...Object.keys(t.moodLabels).filter((k) => k !== 'all' && moodCounts.has(k))];
    for (const md of moods) {
      const cnt = md === 'all' ? sourceList.length : moodCounts.get(md);
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `chip${state.motionMood === md ? ' active' : ''}`;
      chip.textContent = `${t.moodLabels[md] || md} (${cnt})`;
      chip.onclick = () => {
        state.motionMood = md;
        renderMotionsPane();
      };
      el.moodChips.appendChild(chip);
    }
  }

  const filtered = sourceList.filter((m) => {
    if (state.motionKind === 'motion' && state.motionMood !== 'all' && (m.mood || 'friendly') !== state.motionMood) {
      return false;
    }
    if (q) {
      const hay = `${m.label_zh || ''} ${m.short_name || ''} ${m.bundle || ''} ${m.verb || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  state.visibleMotionBundles = filtered.map((m) => m.bundle);
  syncUniversalMotionBatchToolbar();
  el.motionGrid.classList.toggle('batch-mode', state.batchMode);

  el.motionGrid.innerHTML = '';
  if (!filtered.length) {
    el.motionGrid.innerHTML = `<div class="empty-tip">${t.emptyMotions}</div>`;
    return;
  }

  for (const m of filtered) {
    const label = m.label_zh || m.short_name || m.bundle;
    const isSel = state.batchMode && state.selectedBundles.has(m.bundle);
    const card = document.createElement('div');
    card.className = `motion-card${isSel ? ' selected' : ''}`;
    card.dataset.bundle = m.bundle;
    card.title = m.bundle;

    const nameEl = document.createElement('div');
    nameEl.className = 'outfit-name';
    nameEl.textContent = label;

    const metaEl = document.createElement('div');
    metaEl.className = 'outfit-meta';

    const moodTag = document.createElement('span');
    moodTag.className = 'tag';
    moodTag.textContent = t.moodLabels[m.mood] || m.mood || 'friendly';
    metaEl.appendChild(moodTag);

    if (typeof m.duration === 'number' && m.duration > 0) {
      const durTag = document.createElement('span');
      durTag.className = 'tag';
      durTag.textContent = `${m.duration.toFixed(1)}s`;
      metaEl.appendChild(durTag);
    }

    if (m.is_user_imported) {
      const usrTag = document.createElement('span');
      usrTag.className = 'tag';
      usrTag.textContent = t.userImportedTag;
      metaEl.appendChild(usrTag);
    }

    card.appendChild(nameEl);
    card.appendChild(metaEl);

    if (!state.batchMode) {
      const delX = document.createElement('button');
      delX.type = 'button';
      delX.className = 'card-del-btn';
      delX.textContent = '×';
      delX.title = t.removeAction;
      delX.onclick = (e) => {
        e.stopPropagation();
        postToNative({
          type: 'deleteMotions',
          bundles: [m.bundle],
          kind: state.motionKind,
          displayLabel: label,
        });
      };
      card.appendChild(delX);
    }

    card.appendChild(createCardPreviewButton(m, state.motionKind, 'cmmn'));

    card.onclick = () => {
      if (suppressCardClick) return;
      if (state.batchMode) {
        if (state.selectedBundles.has(m.bundle)) state.selectedBundles.delete(m.bundle);
        else state.selectedBundles.add(m.bundle);
        renderMotionsPane();
      } else {
        triggerCardPreview(m, state.motionKind, 'cmmn');
      }
    };

    el.motionGrid.appendChild(card);
  }
}

function syncTabVisibility() {
  const isModels = state.activeTab === 'models';
  const hasModels = (state.catalog?.characters?.length || 0) > 0;
  el.modelsEmptyPane?.classList.toggle('hidden', !(isModels && !hasModels));
  el.modelsPane.classList.toggle('hidden', !(isModels && hasModels));
  el.motionsPane.classList.toggle('hidden', isModels);
}

function switchTab(tab) {
  stopIdlePreviewIfActive();
  state.activeTab = tab === 'motions' ? 'motions' : 'models';
  el.tabModels.classList.toggle('active', state.activeTab === 'models');
  el.tabMotions.classList.toggle('active', state.activeTab === 'motions');
  syncTabVisibility();
  updateImportButtonLabel();
  syncDropContext();
  if (state.activeTab === 'motions') {
    renderMotionsPane();
  }
}

function applySelection(charCode, outfitId) {
  stopIdlePreviewIfActive();
  state.activeCharCode = charCode;
  state.activeOutfitId = outfitId;
  updateHeaderSummary();
  renderOutfitPane();
  postToNative({ type: 'select', charCode, outfitId });
}

async function loadCatalog() {
  const resp = await fetch('/api/catalog.json', { cache: 'no-store' });
  if (!resp.ok) throw new Error(t.catalogReadError);
  state.catalog = await resp.json();
  state.charMap.clear();
  for (const c of state.catalog.characters || []) {
    state.charMap.set(c.code, c);
  }
  if (!state.charMap.has(state.viewingCharCode)) {
    state.viewingCharCode = state.catalog.default_char || state.catalog.characters?.[0]?.code || '';
  }
  state.selectedBundles.clear();
  state.charSelectedBundles.clear();
  updateHeaderSummary();
  updateFooterRestore();
  syncTabVisibility();
  renderCharList();
  renderOutfitPane();
  if (state.activeTab === 'motions') {
    renderMotionsPane();
  }
}

el.tabModels.addEventListener('click', () => switchTab('models'));
el.tabMotions.addEventListener('click', () => switchTab('motions'));

el.tabKindMotion.addEventListener('click', () => {
  stopIdlePreviewIfActive();
  state.motionKind = 'motion';
  state.selectedBundles.clear();
  syncDropContext();
  renderMotionsPane();
});
el.tabKindIdle.addEventListener('click', () => {
  stopIdlePreviewIfActive();
  state.motionKind = 'idle';
  state.selectedBundles.clear();
  syncDropContext();
  renderMotionsPane();
});

el.subTabOutfits?.addEventListener('click', () => {
  stopIdlePreviewIfActive();
  state.charSubTab = 'outfits';
  syncCharSubTabVisibility();
});
el.subTabCharMotions?.addEventListener('click', () => {
  stopIdlePreviewIfActive();
  state.charSubTab = 'motions';
  syncCharSubTabVisibility();
  renderCharMotionsPane();
});
el.charTabKindMotion?.addEventListener('click', () => {
  stopIdlePreviewIfActive();
  state.charMotionKind = 'motion';
  state.charSelectedBundles.clear();
  syncDropContext();
  renderCharMotionsPane();
});
el.charTabKindIdle?.addEventListener('click', () => {
  stopIdlePreviewIfActive();
  state.charMotionKind = 'idle';
  state.charSelectedBundles.clear();
  syncDropContext();
  renderCharMotionsPane();
});
el.charMotionSearch?.addEventListener('input', () => {
  state.charMotionQuery = el.charMotionSearch.value;
  renderCharMotionsPane();
});
el.btnCharBatchMode?.addEventListener('click', () => {
  state.charBatchMode = !state.charBatchMode;
  state.charSelectedBundles.clear();
  renderCharMotionsPane();
});
el.btnCharSelectAll?.addEventListener('click', () => {
  const vis = state.visibleCharMotionBundles || [];
  if (!vis.length) return;
  const allSel = vis.every((b) => state.charSelectedBundles.has(b));
  if (allSel) {
    for (const b of vis) state.charSelectedBundles.delete(b);
  } else {
    for (const b of vis) state.charSelectedBundles.add(b);
  }
  renderCharMotionsPane();
});
el.btnCharDeleteBatch?.addEventListener('click', () => {
  if (state.charSelectedBundles.size === 0) return;
  postToNative({
    type: 'deleteMotions',
    bundles: Array.from(state.charSelectedBundles),
    kind: state.charMotionKind,
    displayLabel: '',
  });
});

el.charSearch.addEventListener('input', () => {
  state.charQuery = el.charSearch.value;
  renderCharList();
});

el.motionSearch.addEventListener('input', () => {
  state.motionQuery = el.motionSearch.value;
  renderMotionsPane();
});

el.btnBatchMode.addEventListener('click', () => {
  state.batchMode = !state.batchMode;
  state.selectedBundles.clear();
  renderMotionsPane();
});
el.btnSelectAll?.addEventListener('click', () => {
  const vis = state.visibleMotionBundles || [];
  if (!vis.length) return;
  const allSel = vis.every((b) => state.selectedBundles.has(b));
  if (allSel) {
    for (const b of vis) state.selectedBundles.delete(b);
  } else {
    for (const b of vis) state.selectedBundles.add(b);
  }
  renderMotionsPane();
});

function attachMarqueeSelection(gridEl, { isBatchActive, enableBatch, getSelected, syncToolbar, render }) {
  if (!gridEl || !el.marqueeBox) return;
  gridEl.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || e.target.closest('.card-del-btn, .card-preview-btn')) return;
    const startX = e.clientX;
    const startY = e.clientY;
    const shiftKey = e.shiftKey;
    const metaOrCtrl = e.metaKey || e.ctrlKey;
    const initialSet = new Set(getSelected());
    let isDragging = false;

    const onMove = (mv) => {
      const dist = Math.hypot(mv.clientX - startX, mv.clientY - startY);
      if (!isDragging) {
        if (dist < 6) return;
        isDragging = true;
        suppressCardClick = true;
        if (!isBatchActive()) {
          enableBatch();
        }
        el.marqueeBox.classList.remove('hidden');
      }

      const left = Math.min(startX, mv.clientX);
      const top = Math.min(startY, mv.clientY);
      const width = Math.abs(mv.clientX - startX);
      const height = Math.abs(mv.clientY - startY);
      el.marqueeBox.style.left = `${left}px`;
      el.marqueeBox.style.top = `${top}px`;
      el.marqueeBox.style.width = `${width}px`;
      el.marqueeBox.style.height = `${height}px`;

      const right = left + width;
      const bottom = top + height;
      const selSet = getSelected();
      selSet.clear();
      if (shiftKey || metaOrCtrl) {
        for (const b of initialSet) selSet.add(b);
      }

      const cards = gridEl.querySelectorAll('.motion-card[data-bundle]');
      for (const card of cards) {
        const rect = card.getBoundingClientRect();
        const hit = !(rect.right < left || rect.left > right || rect.bottom < top || rect.top > bottom);
        const bundle = card.dataset.bundle;
        if (hit && bundle) {
          if (metaOrCtrl && initialSet.has(bundle)) {
            selSet.delete(bundle);
          } else {
            selSet.add(bundle);
          }
        }
        card.classList.toggle('selected', selSet.has(bundle));
      }
      syncToolbar();
    };

    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      el.marqueeBox.classList.add('hidden');
      if (isDragging) {
        render();
        setTimeout(() => {
          suppressCardClick = false;
        }, 0);
      }
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  });
}

attachMarqueeSelection(el.motionGrid, {
  isBatchActive: () => state.batchMode,
  enableBatch: () => { state.batchMode = true; },
  getSelected: () => state.selectedBundles,
  syncToolbar: syncUniversalMotionBatchToolbar,
  render: renderMotionsPane,
});

attachMarqueeSelection(el.charMotionGrid, {
  isBatchActive: () => state.charBatchMode,
  enableBatch: () => { state.charBatchMode = true; },
  getSelected: () => state.charSelectedBundles,
  syncToolbar: syncCharMotionBatchToolbar,
  render: renderCharMotionsPane,
});

el.btnDeleteBatch.addEventListener('click', () => {
  if (state.selectedBundles.size === 0) return;
  postToNative({
    type: 'deleteMotions',
    bundles: Array.from(state.selectedBundles),
    kind: state.motionKind,
    displayLabel: '',
  });
});

el.btnRestoreHidden.addEventListener('click', () => {
  postToNative({ type: 'restoreHidden' });
});

if (el.btnEmptyImport) {
  el.btnEmptyImport.addEventListener('click', () => {
    postToNative({ type: 'importDialog' });
  });
}

if (el.btnImport) {
  el.btnImport.addEventListener('click', () => {
    if (state.activeTab === 'motions') {
      postToNative({ type: 'importMotionDialog', kind: state.motionKind, targetChar: 'cmmn' });
    } else if (state.charSubTab === 'motions' && state.viewingCharCode) {
      postToNative({ type: 'importMotionDialog', kind: state.charMotionKind, targetChar: state.viewingCharCode });
    } else {
      postToNative({ type: 'importDialog' });
    }
  });
}

const titlebarEl = document.querySelector('.titlebar');
if (titlebarEl) {
  titlebarEl.addEventListener('mousedown', (e) => {
    if (e.button === 0 && !e.target.closest('button, input, a, .seg-tabs')) {
      postToNative({ type: 'beginWindowDrag' });
    }
  });
}

window.__librarySyncSelection = (sel) => {
  if (!sel) return;
  if (sel.charCode) {
    state.activeCharCode = sel.charCode;
    if (state.charMap.has(sel.charCode)) {
      state.viewingCharCode = sel.charCode;
    }
  }
  if (sel.outfitId) {
    state.activeOutfitId = sel.outfitId;
  }
  updateHeaderSummary();
  renderCharList();
  renderOutfitPane();
};

window.__libraryReloadCatalog = async (sel) => {
  try {
    await loadCatalog();
    if (sel) {
      window.__librarySyncSelection(sel);
    }
  } catch (_) {}
};

window.__libraryClearPreviewState = () => {
  if (!state.previewingIdleBundle) return;
  state.previewingIdleBundle = '';
  renderMotionsPane();
  renderCharMotionsPane();
};

applyStaticLocale();

loadCatalog()
  .then(() => postToNative({ type: 'ready' }))
  .catch((err) => {
    el.headerSummary.textContent = err.message || t.loadFailed;
  });
