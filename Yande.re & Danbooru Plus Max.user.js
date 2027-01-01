// ==UserScript==
// @name         Yande.re, Konachan & Danbooru Plus Max
// @version      2027-1-1_v.24cb
// @author       HloYemi
// @description  Yande.re、Konachan & Danbooru Plus Max：瀑布流、图片预览、内容分级与下载增强
// @homepage     ~
// @license      MIT
// @match        https://yande.re/*
// @match        https://danbooru.donmai.us/*
// @exclude      https://yande.re/forum/*
// @match        https://konachan.com/*
// @exclude      https://konachan.com/forum/*
// @match        https://konachan.net/*
// @exclude      https://konachan.net/forum/*
// @grant        GM_download
// @grant        GM_xmlhttpRequest
// @connect      *
// @namespace https://greasyfork.org/users/1539767
// ==/UserScript==

(function () {
  'use strict';

  if (
    document.title.includes('Just a moment') ||
    document.title.includes('请稍候') ||
    document.getElementById('cf-wrapper') ||
    document.getElementById('challenge-running')
  ) {
    return;
  }

  const STORAGE_KEYS = {
    leftBar: 'yd_show_left_bar',
    ratingE: 'yd_show_rating_e',
    ratingQ: 'yd_show_rating_q',
    ratingMode: 'yd_rating_mode',
    ratingAgeState: 'yd_rating_age_state',
    ratingNativeState: 'yd_rating_native_state',
    imageHD: 'yd_show_image_hd',
    lightBlur: 'yd_light_blur',
    cols: 'yd_masonry_cols',
    previewZoom: 'yd_hover_preview_zoom',
    showCardDownload: 'yd_show_card_download',
    groupAutoExpand: 'yd_group_auto_expand',
    groupFetchEnabled: 'yd_group_fetch_enabled',
    groupStyle: 'yd_group_style',
  };

  const readJson = (key, fallback) => {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    try {
      return JSON.parse(raw);
    } catch {
      return fallback;
    }
  };

  const writeJson = (key, value) => {
    localStorage.setItem(key, JSON.stringify(value));
  };

  const getCsrfToken = () =>
    document.querySelector('meta[name="csrf-token"]')?.getAttribute('content') || '';

  const formatBytes = (bytes) => {
    const n = Number(bytes) || 0;
    if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)}MB`;
    if (n >= 1024) return `${(n / 1024).toFixed(2)}KB`;
    return `${n}B`;
  };

  const formatVariantBytes = (value) => {
    const bytes = Number(value);
    if (!Number.isFinite(bytes) || bytes <= 0) return '';
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
    if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
    return `${Math.round(bytes)} B`;
  };

  const formatSizeSpec = (label, w, h, size) => {
    const dims = Number(w) > 0 && Number(h) > 0 ? `${Number(w)} × ${Number(h)}` : '尺寸未知';
    const sz = formatVariantBytes(size);
    return `${label}：${dims}${sz ? ` · ${sz}` : ''}`;
  };

  const cleanFilenamePart = (value) => String(value || '')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/[\s\u3000]+/g, ' ')
    .trim();

  const splitPostTags = (post, artistOverride = null) => {
    const rawTags = Array.isArray(post?.tags)
      ? post.tags
      : String(post?.tags || '').split(/\s+/);
    const allTags = [...new Set(rawTags.map((tag) => cleanFilenamePart(tag)).filter(Boolean))];

    const artistSource = artistOverride ?? post?.tag_string_artist ?? post?.tagStringArtist ?? post?.artist_tags ?? post?.artists ?? '';
    const artistTags = (Array.isArray(artistSource) ? artistSource : String(artistSource).split(/\s+/))
      .map((tag) => cleanFilenamePart(tag))
      .filter(Boolean);
    const artistSet = new Set(artistTags);
    const artists = artistTags;
    const tags = allTags.filter((tag) => !artistSet.has(tag));
    return { artists, tags };
  };

  const artistTagCache = new Map();
  const getDomArtistTags = () => {
    const items = [...document.querySelectorAll('li.tag-type-artist')];
    const names = [];
    for (const item of items) {
      const postTagLink = item.querySelector('a[href*="/post?tags="], a[href*="/post/index?tags="]');
      const artistLink = item.querySelector('a[href*="/artist/"]');
      let name = '';
      if (postTagLink) {
        try {
          name = new URL(postTagLink.href, location.origin).searchParams.get('tags') || '';
        } catch {}
      }
      if (!name && artistLink) {
        try {
          const u = new URL(artistLink.href, location.origin);
          name = u.searchParams.get('name') || decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() || '');
        } catch {}
      }
      if (!name) {
        const anchors = [...item.querySelectorAll('a')];
        const lastAnchor = anchors[anchors.length - 1];
        if (lastAnchor) {
          name = (lastAnchor.textContent || '').trim().replace(/^\[画师\]\s*/i, '').replace(/\s+/g, '_');
        }
      }
      name = name.trim();
      if (name) names.push(name);
    }
    return [...new Set(names)];
  };

  const getPostArtistTags = async (post) => {
    const id = Number(post?.id);
    const domArtists = getDomArtistTags();
    const pagePostId = Number(location.pathname.match(/\/post\/show\/(\d+)/)?.[1]) || 0;
  if (domArtists.length && (!id || pagePostId === id)) {
      return domArtists;
    }
    const direct = post?.tag_string_artist ?? post?.tagStringArtist ?? post?.artist_tags ?? post?.artists;
    if (direct && (Array.isArray(direct) ? direct.length : String(direct).trim())) {
      return (Array.isArray(direct) ? direct : String(direct).split(/\s+/)).filter(Boolean);
    }
    if (!id || !/(?:yande\.re|konachan\.(?:com|net))$/i.test(location.hostname)) return [];
    if (artistTagCache.has(id)) return artistTagCache.get(id);

    const request = (async () => {
      try {
        const response = await fetch(`/post.json?api_version=2&tags=id:${id}&include_tags=1`, { credentials: 'same-origin' });
        if (!response.ok) return [];
        const data = await response.json();
        const typedTags = data?.tags;
        if (!typedTags || typeof typedTags !== 'object' || Array.isArray(typedTags)) {
          const fallbackResp = await fetch(`/post.json?tags=id:${id}`, { credentials: 'same-origin' });
          if (!fallbackResp.ok) return [];
          const fallbackData = await fallbackResp.json();
          const p = Array.isArray(fallbackData) ? fallbackData[0] : (fallbackData?.posts?.[0] || null);
          return p?.author ? [] : [];
        }
        return Object.entries(typedTags)
          .filter(([, type]) => String(type).toLowerCase() === 'artist')
          .map(([tag]) => tag);
      } catch (error) {
        console.warn('[站点增强] 获取画师分类失败：', error);
        return [];
      }
    })();
    artistTagCache.set(id, request);
    return request;
  };

  const buildDownloadName = (post, artistTags = null) => {
    const { artists, tags } = splitPostTags(post, artistTags);
    const artistPart = artists.length ? `@${artists.join('_')}` : '';
    const tagPart = tags.map((tag) => `#${tag}`).join(' ');
    const currentHost = String(location.hostname || '').trim();
    return cleanFilenamePart(`${currentHost} ${post?.id || 'unknown'}${artistPart}${tagPart ? ` ${tagPart}` : ''}`);
  };

const triggerDownload = (url, baseName, onProgress = null, onHandle = null) => new Promise((resolve, reject) => {
  if (!url) return reject(new Error('下载地址不存在'));
  const extMatch = url.match(/\.(png|jpe?g|webp|gif)(?:[?#].*)?$/i);
  const filename = extMatch ? `${baseName}.${extMatch[1].toLowerCase()}` : baseName;

  if (typeof GM_download === 'function') {
    try {
      let handle = null;
      let aborted = false;
      handle = GM_download({
        url,
        name: filename,
        saveAs: false,
        timeout: 0,
        onprogress: (resp) => {
          try {
            if (typeof onProgress === 'function') {
              onProgress({
                loaded: Number(resp?.loaded) || 0,
                total: Number(resp?.total) || 0,
              });
            }
          } catch (_) {}
        },
        onload: () => resolve({ completed: true, filename }),
        onerror: (error) => {
          if (aborted) return reject(new Error('已取消'));
          reject(error instanceof Error ? error : new Error('下载失败'));
        },
        ontimeout: () => reject(new Error('下载超时')),
      });
      if (typeof onHandle === 'function') {
        onHandle({
          abort: () => {
            aborted = true;
            try { handle?.abort?.(); } catch (_) {}
          },
        });
      }
    } catch (error) {
      reject(error);
    }
    return;
  }

  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.click();
    if (typeof onHandle === 'function') onHandle({ abort: () => {} });
    resolve({ completed: false, filename });
  } catch (error) {
    reject(error);
  }
});
function ensureDownloadGlobalStyles() {
  if (document.getElementById('yd-download-global-fx-style')) return;
  const style = document.createElement('style');
  style.id = 'yd-download-global-fx-style';
  style.textContent = `
/* 卡片下载流光 */
.yd-card { position: relative; }
.yd-card.is-downloading::after,
.yd-card.is-download-progress::after,
.yd-card.is-download-done::after,
.yd-card.is-download-error::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: 8px;
  padding: 4px;
  pointer-events: none;
  z-index: 9;
  -webkit-mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
  -webkit-mask-composite: xor;
  mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
  mask-composite: exclude;
}
.yd-card.is-downloading::after {
  background: linear-gradient(90deg, transparent 0%, #ffd166 25%, #ee8888 50%, #6bd68a 75%, transparent 100%);
  background-size: 260% 100%;
  animation: yd-dl-flow 1.1s linear infinite;
}
@keyframes yd-dl-flow { 0% { background-position: 130% 0; } 100% { background-position: -130% 0; } }
.yd-card.is-download-progress::after {
  background: conic-gradient(#ffd166 0deg, #6bd68a var(--yd-dl-progress-deg, 0deg), rgba(255,255,255,0.12) var(--yd-dl-progress-deg, 0deg), rgba(255,255,255,0.12) 360deg);
}
.yd-card.is-download-paused::after {
  background: conic-gradient(#ffd166 0deg, #ffd166 360deg);
  opacity: .55;
}
.yd-card.is-download-done::after {
  background: conic-gradient(#6bd68a 0deg, #6bd68a 360deg);
  animation: yd-dl-fade 1.6s ease-out forwards;
}
.yd-card.is-download-error::after {
  background: conic-gradient(#f27a7a 0deg, #f27a7a 360deg);
  animation: yd-dl-fade 2s ease-out forwards;
}
@keyframes yd-dl-fade { 0%, 55% { opacity: 1; } 100% { opacity: 0; } }

/* 所有下载按钮特效：卡片角标 / 灯箱 / 单页增强下载 / Danbooru / highres */
.yd-card-download-btn,
.yd-action-segment.download,
#yd-post-downloads button,
.yd-db-masonry-card-tools button,
#highres {
  position: relative !important;
  overflow: hidden !important;
}
.yd-card-download-btn.is-downloading::before,
.yd-card-download-btn.is-download-progress::before,
.yd-action-segment.download.is-downloading::before,
.yd-action-segment.download.is-download-progress::before,
#yd-post-downloads button.is-downloading::before,
#yd-post-downloads button.is-download-progress::before,
.yd-db-masonry-card-tools button.is-downloading::before,
.yd-db-masonry-card-tools button.is-download-progress::before,
#highres.is-downloading::before,
#highres.is-download-progress::before {
  content: '';
  position: absolute;
  top: 4px;
  right: 4px;
  width: 8px;
  height: 8px;
  border: 1.5px solid currentColor;
  border-right-color: transparent;
  border-radius: 50%;
  animation: yd-dl-btn-spin .8s linear infinite !important;
  pointer-events: none;
  z-index: 6;
}
.yd-action-segment.download.is-downloading svg,
.yd-action-segment.download.is-download-progress svg,
.yd-card-download-btn.is-downloading svg {
  animation: yd-dl-btn-spin 1s linear infinite !important;
}
@keyframes yd-dl-btn-spin { to { transform: rotate(360deg); } }

.yd-action-segment.download.is-downloading::after,
#yd-post-downloads button.is-downloading::after,
.yd-db-masonry-card-tools button.is-downloading::after,
#highres.is-downloading::after,
.yd-card-download-btn.is-downloading::after {
  content: '';
  position: absolute;
  left: 0; right: 0; bottom: 0;
  height: 3px;
  background: linear-gradient(90deg, transparent 0%, #ffd166 25%, #ee8888 50%, #6bd68a 75%, transparent 100%);
  background-size: 200% 100%;
  animation: yd-dl-btn-flow 1s linear infinite;
  pointer-events: none;
  z-index: 5;
}
@keyframes yd-dl-btn-flow { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }

.yd-action-segment.download.is-download-progress::after,
#yd-post-downloads button.is-download-progress::after,
.yd-db-masonry-card-tools button.is-download-progress::after,
#highres.is-download-progress::after,
.yd-card-download-btn.is-download-progress::after {
  content: '';
  position: absolute;
  left: 0; bottom: 0;
  height: 3px;
  width: calc(var(--yd-dl-progress, 0) * 100%);
  background: linear-gradient(90deg, #ffd166, #6bd68a);
  pointer-events: none;
  z-index: 5;
}

.yd-card-download-btn.is-downloading,
.yd-card-download-btn.is-download-progress,
.yd-action-segment.download.is-downloading,
.yd-action-segment.download.is-download-progress,
#yd-post-downloads button.is-downloading,
#yd-post-downloads button.is-download-progress,
.yd-db-masonry-card-tools button.is-downloading,
.yd-db-masonry-card-tools button.is-download-progress,
#highres.is-downloading,
#highres.is-download-progress {
  box-shadow: 0 0 0 2px rgba(255,209,102,.55), 0 0 16px rgba(255,209,102,.55) !important;
  border-color: #ffd166 !important;
}
.yd-action-segment.download.is-download-paused,
#yd-post-downloads button.is-download-paused,
.yd-db-masonry-card-tools button.is-download-paused,
#highres.is-download-paused,
.yd-card-download-btn.is-download-paused {
  box-shadow: 0 0 0 2px rgba(255,209,102,.35) !important;
  opacity: .85 !important;
}
.yd-card-download-btn.is-download-done,
.yd-action-segment.download.is-download-done,
#yd-post-downloads button.is-download-done,
.yd-db-masonry-card-tools button.is-download-done,
#highres.is-download-done {
  box-shadow: 0 0 0 2px rgba(107,214,138,.75), 0 0 18px rgba(107,214,138,.7) !important;
  border-color: #6bd68a !important;
}
.yd-card-download-btn.is-download-error,
.yd-action-segment.download.is-download-error,
#yd-post-downloads button.is-download-error,
.yd-db-masonry-card-tools button.is-download-error,
#highres.is-download-error {
  box-shadow: 0 0 0 2px rgba(242,122,122,.8), 0 0 18px rgba(242,122,122,.7) !important;
  border-color: #f27a7a !important;
}

/* 全局下载面板 */
#yd-global-download-panel {
  position: fixed;
  top: 64px;
  right: 16px;
  z-index: 2147483600;
  width: min(420px, 92vw);
  max-height: 70vh;
  display: flex;
  flex-direction: column;
  background: rgba(24, 20, 28, 0.97);
  border: 1px solid rgba(238, 136, 136, 0.45);
  border-radius: 10px;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.55);
  color: #eee;
  font-size: 12px;
  overflow: hidden;
}
#yd-global-download-panel[hidden] { display: none; }
.yd-gdl-head {
  display: flex; align-items: center; gap: 6px;
  padding: 8px 10px; background: #7953B8; color: #fff; font-weight: 600;
}
.yd-gdl-head .yd-gdl-title { flex: 1; }
.yd-gdl-head button {
  border: 1px solid rgba(255,255,255,0.25); background: rgba(255,255,255,0.12);
  color: #fff; border-radius: 5px; padding: 3px 8px; font-size: 11px; cursor: pointer;
}
.yd-gdl-head button:hover { background: rgba(255,255,255,0.22); }
.yd-gdl-list { overflow: auto; padding: 6px; display: flex; flex-direction: column; gap: 4px; }
.yd-gdl-row {
  display: flex; flex-direction: column; gap: 4px;
  padding: 6px 8px; border-radius: 6px; background: rgba(255,255,255,0.05);
}
.yd-gdl-row-top { display: flex; align-items: center; gap: 6px; }
.yd-gdl-status { min-width: 52px; font-size: 11px; color: #aaa; }
.yd-gdl-row.is-running .yd-gdl-status { color: #ffd166; }
.yd-gdl-row.is-done .yd-gdl-status { color: #6bd68a; }
.yd-gdl-row.is-error .yd-gdl-status { color: #f27a7a; }
.yd-gdl-row.is-paused .yd-gdl-status { color: #ffd166; opacity: .85; }
.yd-gdl-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.yd-gdl-actions { display: flex; gap: 4px; }
.yd-gdl-actions button {
  border: 1px solid rgba(255,255,255,0.18); background: rgba(255,255,255,0.08);
  color: #eee; border-radius: 4px; padding: 2px 6px; font-size: 11px; cursor: pointer;
}
.yd-gdl-actions button:hover { border-color: #ee8888; color: #ee8888; }
.yd-gdl-bar { height: 3px; background: rgba(255,255,255,0.1); border-radius: 99px; overflow: hidden; }
.yd-gdl-bar i { display: block; height: 100%; background: linear-gradient(90deg, #ffd166, #6bd68a); width: 0; transition: width .1s linear; }
.yd-gdl-empty { padding: 12px; text-align: center; color: #888; }

/* 单页右下角下载列表悬浮按钮 */
.yd-floating-dl-entry {
  position: fixed;
  right: 18px;
  bottom: 18px;
  z-index: 2147483500;
  padding: 8px 14px;
  border-radius: 999px;
  border: 1px solid rgba(238, 136, 136, 0.55);
  background: #D94C58;
  color: #fff;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  box-shadow: 0 6px 20px rgba(0,0,0,0.4);
}
.yd-floating-dl-entry .yd-dl-count {
  margin-left: 6px; padding: 0 6px; border-radius: 999px;
  background: rgba(0,0,0,0.28); font-weight: 700;
}
`;
  document.head.appendChild(style);
}

function ensureDownloadPanel() {
  if (document.getElementById('yd-global-download-panel')) return;
  ensureDownloadGlobalStyles();
  const panel = document.createElement('div');
  panel.id = 'yd-global-download-panel';
  panel.hidden = true;
  panel.innerHTML = `
    <div class="yd-gdl-head">
      <span class="yd-gdl-title">下载列表</span>
      <button type="button" data-action="toggle-pause-all">全部暂停</button>
      <button type="button" data-action="clear-done">清空已完成</button>
      <button type="button" data-action="close-panel"></button>
    </div>
    <div class="yd-gdl-list" data-role="gdl-list"></div>
  `;
  document.body.appendChild(panel);
  panel.querySelector('[data-action="close-panel"]').addEventListener('click', () => {
    panel.hidden = true;
  });
  panel.querySelector('[data-action="clear-done"]').addEventListener('click', () => {
    ydDownloadQueue.clearFinished();
  });
  panel.querySelector('[data-action="toggle-pause-all"]').addEventListener('click', () => {
    if (ydDownloadQueue.paused) ydDownloadQueue.resumeAll();
    else ydDownloadQueue.pauseAll();
    renderGlobalDownloadPanel();
  });
  renderGlobalDownloadPanel();
}

function renderGlobalDownloadPanel() {
  const panel = document.getElementById('yd-global-download-panel');
  if (!panel || panel.hidden) return;
  const list = panel.querySelector('[data-role="gdl-list"]');
  const pauseAllBtn = panel.querySelector('[data-action="toggle-pause-all"]');
  if (!list) return;
  if (pauseAllBtn) pauseAllBtn.textContent = ydDownloadQueue.paused ? '全部继续' : '全部暂停';

  const tasks = ydDownloadQueue.tasks || [];
  list.innerHTML = '';
  if (!tasks.length) {
    const empty = document.createElement('div');
    empty.className = 'yd-gdl-empty';
    empty.textContent = '暂无下载任务';
    list.appendChild(empty);
    return;
  }
  const statusText = { pending: '等待中', running: '下载中', paused: '已暂停', done: '已完成', error: '失败', cancelled: '已取消' };
  for (const task of tasks) {
    const row = document.createElement('div');
    row.className = `yd-gdl-row is-${task.status}`;
    const top = document.createElement('div');
    top.className = 'yd-gdl-row-top';

    const statusEl = document.createElement('span');
    statusEl.className = 'yd-gdl-status';
    statusEl.textContent = (task.status === 'running' && typeof task.progress === 'number')
      ? `${Math.round(task.progress * 100)}%`
      : (statusText[task.status] || task.status);

    const nameEl = document.createElement('span');
    nameEl.className = 'yd-gdl-name';
    nameEl.textContent = task.label || task.baseName || '';
    nameEl.title = task.baseName || '';

    const actions = document.createElement('div');
    actions.className = 'yd-gdl-actions';

    if (task.status === 'pending' || task.status === 'running') {
      const pauseBtn = document.createElement('button');
      pauseBtn.type = 'button';
      pauseBtn.textContent = '暂停';
      pauseBtn.addEventListener('click', () => ydDownloadQueue.pause(task.id));
      actions.appendChild(pauseBtn);
    }
    if (task.status === 'paused') {
      const resumeBtn = document.createElement('button');
      resumeBtn.type = 'button';
      resumeBtn.textContent = '继续';
      resumeBtn.addEventListener('click', () => ydDownloadQueue.resume(task.id));
      actions.appendChild(resumeBtn);
    }
    if (task.status === 'pending' || task.status === 'running' || task.status === 'paused') {
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.textContent = '取消';
      cancelBtn.addEventListener('click', () => ydDownloadQueue.cancel(task.id));
      actions.appendChild(cancelBtn);
    } else {
      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.textContent = '移除';
      removeBtn.addEventListener('click', () => ydDownloadQueue.remove(task.id));
      actions.appendChild(removeBtn);
    }

    top.append(statusEl, nameEl, actions);
    const bar = document.createElement('div');
    bar.className = 'yd-gdl-bar';
    const inner = document.createElement('i');
    const pct = task.status === 'done' || task.status === 'error'
      ? 100
      : (task.status === 'running' || task.status === 'paused')
        ? Math.round((Number(task.progress) || 0) * 100)
        : 0;
    inner.style.width = pct + '%';
    bar.appendChild(inner);
    row.append(top, bar);
    list.appendChild(row);
  }
}

const ydDownloadQueue = {
  tasks: [],
  running: false,
  paused: false,
  nextId: 1,
  listeners: new Set(),

  add(task) {
    const item = { id: this.nextId++, status: 'pending', cancelled: false, error: null, progress: null, loaded: 0, total: 0, ...task };
    this.tasks.push(item);
    this.syncDom(item);
    this.emit();
    this.run();
    return item;
  },

  remove(id) {
    const idx = this.tasks.findIndex((t) => t.id === id);
    if (idx < 0) return;
    const t = this.tasks[idx];
    if (t.status === 'running') {
      t.cancelled = true;
      try { t._abort?.(); } catch (_) {}
    }
    this.tasks.splice(idx, 1);
    this.emit();
    this.run();
  },

  cancel(id) {
    const t = this.tasks.find((x) => x.id === id);
    if (!t) return;
    t.cancelled = true;
    if (t.status === 'running') {
      t.status = 'cancelled';
      try { t._abort?.(); } catch (_) {}
      this.running = false;
      this.syncDom(t);
      this.emit();
      this.run();
      return;
    }
    if (t.status === 'pending' || t.status === 'paused') {
      t.status = 'cancelled';
      this.syncDom(t);
      this.emit();
    }
  },

  pause(id) {
    const t = this.tasks.find((x) => x.id === id);
    if (!t) return;
    if (t.status === 'pending') {
      t.status = 'paused';
      this.syncDom(t);
      this.emit();
      return;
    }
    if (t.status === 'running') {
      t.status = 'paused';
      try { t._abort?.(); } catch (_) {}
      this.running = false;
      this.syncDom(t);
      this.emit();
      this.run();
    }
  },

  resume(id) {
    const t = this.tasks.find((x) => x.id === id);
    if (!t) return;
    if (t.status === 'paused') {
      t.cancelled = false;
      t.status = 'pending';
      this.syncDom(t);
      this.emit();
      this.run();
    }
  },

  pauseAll() {
    this.paused = true;
    for (const t of this.tasks) {
      if (t.status === 'running') {
        t.status = 'paused';
        try { t._abort?.(); } catch (_) {}
      }
    }
    this.running = false;
    this.emit();
  },

  resumeAll() {
    this.paused = false;
    for (const t of this.tasks) {
      if (t.status === 'paused') {
        t.cancelled = false;
        t.status = 'pending';
      }
    }
    this.emit();
    this.run();
  },

  clearFinished() {
    this.tasks = this.tasks.filter((t) => t.status === 'pending' || t.status === 'running' || t.status === 'paused');
    this.emit();
  },

  on(fn) { this.listeners.add(fn); },
  off(fn) { this.listeners.delete(fn); },

  emit() {
    for (const fn of this.listeners) {
      try { fn(this.tasks); } catch (e) { console.warn(e); }
    }
    try { this.syncAll(); } catch (_) {}
    try { renderGlobalDownloadPanel(); } catch (_) {}
  },

  applyCardState(card, task) {
    if (!card) return;
    const classes = ['is-downloading', 'is-download-progress', 'is-download-paused', 'is-download-done', 'is-download-error'];
    card.classList.remove(...classes);
    card.style.removeProperty('--yd-dl-progress-deg');
    if (!task) return;
    if (task.status === 'pending' || task.status === 'running') {
      const p = task.status === 'running' && typeof task.progress === 'number' ? task.progress : null;
      if (p !== null && p > 0 && p < 1) {
        card.classList.add('is-download-progress');
        card.style.setProperty('--yd-dl-progress-deg', (p * 360).toFixed(1) + 'deg');
      } else {
        card.classList.add('is-downloading');
      }
    } else if (task.status === 'paused') card.classList.add('is-download-paused');
    else if (task.status === 'done') card.classList.add('is-download-done');
    else if (task.status === 'error') card.classList.add('is-download-error');
  },

  applyButtonState(btn, task) {
    if (!btn) return;
    const classes = ['is-downloading', 'is-download-progress', 'is-download-paused', 'is-download-done', 'is-download-error'];
    btn.classList.remove(...classes);
    btn.style.removeProperty('--yd-dl-progress');
    btn.style.removeProperty('--yd-dl-progress-deg');
    if (!task) { btn.disabled = false; return; }
    const active = task.status === 'pending' || task.status === 'running' || task.status === 'paused';
    btn.disabled = active;
    if (task.status === 'pending' || task.status === 'running') {
      const p = task.status === 'running' && typeof task.progress === 'number' ? task.progress : null;
      if (p !== null && p > 0 && p < 1) {
        btn.classList.add('is-download-progress');
        btn.style.setProperty('--yd-dl-progress', String(p));
        btn.style.setProperty('--yd-dl-progress-deg', (p * 360).toFixed(1) + 'deg');
      } else {
        btn.classList.add('is-downloading');
      }
    } else if (task.status === 'paused') btn.classList.add('is-download-paused');
    else if (task.status === 'done') btn.classList.add('is-download-done');
    else if (task.status === 'error') btn.classList.add('is-download-error');
  },

  syncDom(task) {
    if (!task || typeof document === 'undefined') return;
    const postId = String(task.postId ?? '');
    if (postId) {
      document.querySelectorAll(`.yd-card[data-post-id="${postId}"]`).forEach((card) => {
        this.applyCardState(card, task);
        const b = card.querySelector('.yd-card-download-btn');
        if (b && (!b.dataset.ydTaskId || String(b.dataset.ydTaskId) === String(task.id))) this.applyButtonState(b, task);
      });
      const sel = [
        `.yd-card-download-btn[data-post-id="${postId}"]`,
        `.yd-action-segment.download[data-post-id="${postId}"]`,
        `#yd-post-downloads button[data-post-id="${postId}"]`,
        `.yd-db-masonry-card-tools button[data-post-id="${postId}"]`,
        `#highres[data-post-id="${postId}"]`,
      ].join(',');
      document.querySelectorAll(sel).forEach((btn) => {
        if (!btn.dataset.ydTaskId || String(btn.dataset.ydTaskId) === String(task.id)) {
          this.applyButtonState(btn, task);
        }
      });
    }
    document.querySelectorAll(`[data-yd-task-id="${task.id}"]`).forEach((btn) => this.applyButtonState(btn, task));
  },

  syncAll() {
    if (typeof document === 'undefined') return;
    const tasks = this.tasks || [];
    const byPost = new Map();
    for (const t of tasks) {
      const id = String(t.postId ?? '');
      if (!id) continue;
      const prev = byPost.get(id);
      const pa = prev && (prev.status === 'pending' || prev.status === 'running' || prev.status === 'paused');
      const ca = t.status === 'pending' || t.status === 'running' || t.status === 'paused';
      if (!prev || (!pa && ca) || (!ca && !pa)) byPost.set(id, t);
    }
    document.querySelectorAll('.yd-card[data-post-id]').forEach((card) => {
      const task = byPost.get(String(card.dataset.postId));
      this.applyCardState(card, task);
      const b = card.querySelector('.yd-card-download-btn');
      if (b) {
        const bound = b.dataset.ydTaskId;
        const t = bound ? tasks.find((x) => String(x.id) === String(bound)) : task;
        this.applyButtonState(b, t || task);
      }
    });
    const btnSel = [
      '.yd-card-download-btn[data-post-id]',
      '.yd-action-segment.download[data-post-id]',
      '#yd-post-downloads button[data-post-id]',
      '.yd-db-masonry-card-tools button[data-post-id]',
      '#highres[data-post-id]',
      '[data-yd-task-id]',
    ].join(',');
    document.querySelectorAll(btnSel).forEach((btn) => {
      const bound = btn.dataset.ydTaskId;
      if (bound) {
        const t = tasks.find((x) => String(x.id) === String(bound));
        this.applyButtonState(btn, t || byPost.get(String(btn.dataset.postId)));
      } else {
        const pid = btn.dataset.postId ? String(btn.dataset.postId) : '';
        this.applyButtonState(btn, pid ? byPost.get(pid) : null);
      }
    });
    document.querySelectorAll('.yd-dl-count').forEach((el) => {
      const active = tasks.filter((t) => t.status === 'pending' || t.status === 'running' || t.status === 'paused').length;
      el.textContent = String(tasks.length);
      el.classList.toggle('is-active', active > 0);
    });
  },

  async run() {
    if (this.running || this.paused) return;
    const next = this.tasks.find((t) => t.status === 'pending' && !t.cancelled);
    if (!next) { this.running = false; return; }
    this.running = true;
    next.status = 'running';
    next.progress = null;
    next.loaded = 0;
    next.total = 0;
    this.syncDom(next);
    this.emit();

    let lastEmitAt = 0;
    const onProgress = (p) => {
      if (next.status !== 'running') return;
      const total = Number(p?.total) || 0;
      const loaded = Number(p?.loaded) || 0;
      next.loaded = loaded;
      next.total = total;
      next.progress = total > 0 ? Math.max(0, Math.min(1, loaded / total)) : null;
      this.syncDom(next);
      const now = Date.now();
      if (now - lastEmitAt > 120) { lastEmitAt = now; this.emit(); }
    };

    try {
      const result = await triggerDownload(next.url, next.baseName, onProgress, (h) => { next._abort = h?.abort; });
      if (next.cancelled) next.status = 'cancelled';
      else if (next.status === 'paused') {}
      else {
        next.status = 'done';
        next.progress = 1;
        next.filename = result?.filename || next.baseName;
      }
    } catch (error) {
      if (next.cancelled) next.status = 'cancelled';
      else if (next.status === 'paused') {}
      else {
        next.status = 'error';
        next.error = error?.message || '下载失败';
      }
    } finally {
      next._abort = null;
      this.running = false;
      this.syncDom(next);
      this.emit();
      this.run();
    }
  },

  togglePanel() {
    ensureDownloadPanel();
    const panel = document.getElementById('yd-global-download-panel');
    if (!panel) return;
    panel.hidden = !panel.hidden;
    if (!panel.hidden) renderGlobalDownloadPanel();
  },
};

function mountPageDownloadEntry() {
  ensureDownloadGlobalStyles();
  if (!document.body) return;
  if (document.querySelector('.yd-floating-dl-entry')) return;
  const isPostPage = /\/post\/show\/\d+/.test(location.pathname) || /\/posts\/\d+/.test(location.pathname);
  if (!isPostPage) return;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'yd-floating-dl-entry';
  btn.innerHTML = '下载列表 <span class="yd-dl-count">0</span>';
  btn.addEventListener('click', () => ydDownloadQueue.togglePanel());
  document.body.appendChild(btn);
  ydDownloadQueue.syncAll();
}

function initGlobalDownloadUI() {
  ensureDownloadGlobalStyles();
  ensureDownloadPanel();
  mountPageDownloadEntry();
  ydDownloadQueue.syncAll();
}
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initGlobalDownloadUI, { once: true });
} else {
  setTimeout(initGlobalDownloadUI, 0);
}

const triggerPostDownload = async (url, post) => {
  if (!url) throw new Error('下载地址不存在');
  const artists = await getPostArtistTags(post);
  return triggerDownload(url, buildDownloadName(post, artists));
};

const runDownloadButton = async (button, url, post) => {
  if (!button || button.disabled || button.dataset.ydDownloading === '1') return;
  button.dataset.ydDownloading = '1';
  const originalHTML = button.dataset.originalHTML || button.innerHTML;
  button.dataset.originalHTML = originalHTML;
  if (post?.id) button.dataset.postId = String(post.id);
  button.classList.add('is-downloading');
  button.disabled = true;
  try {
    if (!url) throw new Error('下载地址不存在');
    const artists = await getPostArtistTags(post);
    const baseName = buildDownloadName(post, artists);
    const task = ydDownloadQueue.add({
      url,
      baseName,
      label: `#${post?.id ?? 'unknown'}`,
      postId: String(post?.id ?? ''),
    });
    if (task) {
      button.dataset.ydTaskId = String(task.id);
      if (post?.id) button.dataset.postId = String(post.id);
      ydDownloadQueue.syncDom(task);
    }
    button.innerHTML = originalHTML;
    button.title = baseName;
  } catch (error) {
    console.warn('[下载] 加入下载列表失败：', error);
    button.classList.remove('is-downloading');
    button.classList.add('is-download-error');
    button.textContent = '加入失败，重试';
    window.setTimeout(() => {
      button.classList.remove('is-download-error');
      button.innerHTML = originalHTML;
    }, 1600);
  } finally {
    delete button.dataset.ydDownloading;
    ydDownloadQueue.syncAll();
  }
};

if (typeof window !== 'undefined') window.ydDownloadQueue = ydDownloadQueue;
try {
  (typeof unsafeWindow !== 'undefined' ? unsafeWindow : window).ydDownloadQueue = ydDownloadQueue;
} catch (_) {}
  const crossSitePostCache = new Map();

  const resolveTargetSiteMeta = (card, fallbackIsDanbooru = false) => {
    const link = card?.matches?.('a[href]')
      ? card
      : card?.querySelector?.('a[href*="/post/show/"], a[href*="/posts/"], a[href]');
    const rawHref = link?.getAttribute?.('href') || card?.getAttribute?.('href') || '';
    let postUrl = '';
    let siteHost = location.hostname;
    let siteOrigin = location.origin;

    if (rawHref) {
      try {
        const parsed = new URL(rawHref, location.origin);
        const scheme = (location.protocol === 'https:' && parsed.protocol === 'http:') ? 'https:' : parsed.protocol;
        parsed.protocol = scheme;
        postUrl = parsed.href;
        siteHost = parsed.hostname;
        siteOrigin = `${scheme}//${parsed.hostname}`;
      } catch {}
    }

    const hostLower = String(siteHost || '').toLowerCase();
    const isDanbooru = hostLower.endsWith('danbooru.donmai.us')
      || /\/posts\/\d+/.test(postUrl)
      || (!postUrl && Boolean(fallbackIsDanbooru));

    const idMatch = (postUrl || rawHref || card?.id || card?.dataset?.id || card?.textContent || '')
      .match(/(?:\/post\/show\/|\/posts\/|^p|Post\s*#?)(\d+)/i);
    const postId = idMatch ? (Number(idMatch[1]) || 0) : 0;

    return {
      postUrl,
      siteHost,
      siteOrigin,
      postId,
      isDanbooru,
      isCrossSite: Boolean(siteHost && siteHost.toLowerCase() !== location.hostname.toLowerCase()),
    };
  };

  const requestJsonCrossSafe = async (url, sameOrigin) => {
    const gmXhr = typeof GM_xmlhttpRequest === 'function'
      ? GM_xmlhttpRequest
      : (typeof GM !== 'undefined' && typeof GM?.xmlHttpRequest === 'function' ? GM.xmlHttpRequest : null);

    if (!sameOrigin && gmXhr) {
      return await new Promise((resolve, reject) => {
        gmXhr({
          method: 'GET',
          url,
          headers: { Accept: 'application/json' },
          timeout: 12000,
          onload: (res) => {
            if (res.status < 200 || res.status >= 300) {
              reject(new Error(`HTTP ${res.status}`));
              return;
            }
            try {
              resolve(JSON.parse(res.responseText));
            } catch (e) {
              reject(e);
            }
          },
          onerror: () => reject(new Error('GM_xmlhttpRequest network error')),
          ontimeout: () => reject(new Error('GM_xmlhttpRequest timeout')),
        });
      });
    }

    const resp = await fetch(url, {
      credentials: sameOrigin ? 'same-origin' : 'omit',
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return await resp.json();
  };

  const fetchPostByTargetSite = async (siteOrigin, postId, isDanbooru) => {
    if (!postId) return null;
    let origin = String(siteOrigin || location.origin).replace(/\/+$/, '');
    if (location.protocol === 'https:' && origin.startsWith('http://')) {
      origin = 'https://' + origin.slice('http://'.length);
    }
    const sameOrigin = origin === location.origin;
    const cacheKey = `${isDanbooru ? 'db' : 'moe'}#${origin}#${postId}`;
    if (crossSitePostCache.has(cacheKey)) return crossSitePostCache.get(cacheKey);

    const task = (async () => {
      if (isDanbooru) {
        return await requestJsonCrossSafe(`${origin}/posts/${encodeURIComponent(postId)}.json`, sameOrigin);
      }
      const data = await requestJsonCrossSafe(
        `${origin}/post.json?api_version=2&tags=id:${encodeURIComponent(postId)}`,
        sameOrigin
      );
      return Array.isArray(data) ? data[0] : (data?.posts?.[0] || data?.post || data);
    })().catch((err) => {
      crossSitePostCache.delete(cacheKey);
      throw err;
    });

    crossSitePostCache.set(cacheKey, task);
    return task;
  };

  const extractFallbackClearUrlsFromCard = (card, img) => {
    const urls = [];
    const pushUrl = (u) => {
      if (!u || typeof u !== 'string') return;
      const trimmed = u.trim();
      if (!trimmed || trimmed.startsWith('javascript:') || trimmed.startsWith('data:')) return;
      try {
        const resolved = new URL(trimmed, location.origin).href;
        if (!urls.includes(resolved)) urls.push(resolved);
      } catch {
        if (!urls.includes(trimmed)) urls.push(trimmed);
      }
    };

    const attrs = ['data-large-url', 'data-file-url', 'data-sample-url', 'data-preview-url', 'data-src', 'data-original'];
    [card, img, card?.querySelector?.('a.thumb'), card?.querySelector?.('a.directlink')].forEach((el) => {
      if (!el || !el.getAttribute) return;
      for (const attr of attrs) pushUrl(el.getAttribute(attr));
    });

    card?.querySelectorAll?.('a[href]').forEach((a) => {
      const href = a.getAttribute('href') || '';
      if (/\.(?:jpe?g|png|webp|gif)(?:[?#].*)?$/i.test(href) || a.matches('.directlink')) {
        pushUrl(href);
      }
    });

    const imgSrc = img?.currentSrc || img?.src || img?.getAttribute?.('data-src') || '';
    if (imgSrc) {
      pushUrl(imgSrc.replace(/\/data\/preview\//i, '/data/sample/'));
      pushUrl(imgSrc.replace(/\/180x180\//i, '/sample/'));
      pushUrl(imgSrc.replace(/\/thumbs\/[^/]+\//i, '/images/'));
    }
    return urls;
  };

  const resolveSourceUrl = (source) => {
    if (!source) return '';
    const pxMatch = source.match(
      /^https:\/\/i\.pximg\.net\/img-original\/img\/[\d/]{19}\/(\d+)_p\d+\.(jpg|png)$/i
    );
    return pxMatch ? `https://pixiv.net/artworks/${pxMatch[1]}` : source;
  };

  const resolvePostPageUrl = (post, fallbackIsDanbooru = false) => {
    const rawCandidate = post?._postUrl || post?.post_url || post?.show_url || post?.page_url || '';
    if (rawCandidate) {
      try {
        return new URL(rawCandidate, location.origin).href;
      } catch {}
    }
    const id = post?.id;
    if (!id) return '';
    const host = post?._siteHost || location.hostname;
    const origin = post?._siteOrigin || (host === location.hostname ? location.origin : `https://${host}`);
    const isDb = typeof post?._isDanbooru === 'boolean'
      ? post._isDanbooru
      : (host === 'danbooru.donmai.us' || Boolean(fallbackIsDanbooru));
    return isDb ? `${origin}/posts/${encodeURIComponent(id)}` : `${origin}/post/show/${encodeURIComponent(id)}`;
  };

  const inferPostSiteMetaFromCard = (card, fallbackIsDanbooru = false) => {
    const link = card?.matches?.('a[href]')
      ? card
      : card?.querySelector?.('a[href*="/post/show/"], a[href*="/posts/"], a[href]');
    const rawHref = link?.getAttribute?.('href') || '';
    let resolvedUrl = '';
    let siteHost = location.hostname;
    let siteOrigin = location.origin;
    if (rawHref) {
      try {
        const u = new URL(rawHref, location.origin);
        resolvedUrl = u.href;
        siteHost = u.hostname;
        siteOrigin = u.origin;
      } catch {}
    }
    const isForeignSite = Boolean(siteHost && siteHost !== location.hostname);
    const isDanbooruPost = /danbooru\.donmai\.us$/i.test(siteHost)
      || /\/posts\/\d+/.test(resolvedUrl)
      || (!resolvedUrl && Boolean(fallbackIsDanbooru));
    return {
      postUrl: resolvedUrl,
      siteHost,
      siteOrigin,
      isForeignSite,
      isDanbooru: isDanbooruPost,
    };
  };

  const injectBaseStyles = (masonryOnly = false) => {
    if (document.getElementById('yd-cn-style')) return;
    const style = document.createElement('style');
    style.id = 'yd-cn-style';
    style.textContent = `
:root {
  --yd-accent: #ee8888;
  --yd-accent-hover: #d96b6b;
  --yd-bg: #18181b;
  --yd-surface: #222227;
  --yd-surface-elev: #2a2a31;
  --yd-border: rgba(238, 136, 136, 0.24);
  --yd-text: #f3f4f6;
  --yd-muted: #9ca3af;
}

body {
  font-size: 12px;
  padding: 0 0.5rem;
  overflow-x: clip;
}
body::-webkit-scrollbar {
  display: none;
  width: 0 !important;
}
body.yd-browse-lock {
  overflow: hidden !important;
  margin: 0 !important;
  padding: 0 !important;
}

/* 原站布局精简 */
div#header { margin: 0; }
div#header > div#title {
  display: flex;
  justify-content: center;
  margin: 0 !important;
  height: fit-content;
}
div#header > div#title > h2#site-title {
  display: flex !important;
  flex-direction: column;
}
div#header > div#title > h2#site-title > span {
  font-size: 12px;
  font-weight: normal;
  text-align: right;
}
div#header > div#main-menu {
  padding: 0 !important;
  margin: 0 !important;
  display: flex !important;
  justify-content: center;
  font-size: 14px;
  line-height: 2rem;
  height: 2rem;
}
div#header > div#main-menu > ul { margin: 0; }
.status-notice { text-align: center; }

li.tag-type-artist a[href^="/post"]:not(.no-browser-link)::before { content: "[画师]"; }
li.tag-type-copyright a[href^="/post"]:not(.no-browser-link)::before { content: "[原作]"; }
li.tag-type-character a[href^="/post"]:not(.no-browser-link)::before { content: "[角色]"; }
li.tag-type-circle a[href^="/post"]:not(.no-browser-link)::before { content: "[公司]"; }

#post-list { display: flex; flex-direction: row; align-items: flex-start; gap: 12px; width: 100%; }
#post-list > .sidebar { width: 210px; min-width: 190px; max-width: 220px; flex: 0 0 210px; position: relative; z-index: 2; box-sizing: border-box; }
#post-list > .content { width: auto; min-width: 0; flex: 1 1 auto; }
#post-list > div.lsidebar,
#content > div:nth-child(2) > div.sidebar { display: none; }

ul#post-list-posts {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  justify-content: center;
  align-items: center;
}
ul#post-list-posts > li {
  width: fit-content !important;
  height: 100%;
  margin: 0 !important;
  border: none;
}
ul#post-list-posts > li > div.inner { width: auto !important; height: fit-content !important; }
ul#post-list-posts > li > a.directlink {
  font-size: 12px;
  height: 12px;
  line-height: 12px;
  margin: 0;
  padding: 0;
  overflow: hidden;
  background: #101010;
}
ul#post-list-posts > li > a.directlink > span.directlink-res { display: inline; }
ul#post-list-posts > li > a.directlink > span.directlink-info { display: none; }
ul#post-list-posts > li > div.inner > a.thumb { height: auto; }
ul#post-list-posts > li > div.inner > a.thumb > img.preview { margin: 0 !important; border: none; }

div#paginator { padding: 0; }
div#paginator > div.pagination { line-height: 2rem; }
#content div.footer { font-size: 14px; margin: 1rem; }

.sidebar[data-yd-left="false"] { display: none !important; }
#post-list-posts > li > .inner[data-yd-hd="1"] { zoom: 2; }
#post-list-posts > li > .inner[data-yd-hd="2"] { zoom: 3; }
#post-list-posts > li > .inner[data-yd-hd="3"] { zoom: 4; }

/* 极简胶囊控件 */
.yd-capsule {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 5px 10px 5px 12px;
  border-radius: 999px;
  background: var(--yd-surface);
  border: 1px solid var(--yd-border);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.32);
  color: var(--yd-text);
  user-select: none;
}
#yd-toolbar { margin: 10px auto; }
.yd-toolbar-zoom { display:inline-flex; align-items:center; gap:7px; color:var(--yd-text); font-size:12px; white-space:nowrap; }
.yd-toolbar-zoom input { width:92px; accent-color:var(--yd-accent); cursor:pointer; }
.yd-toolbar-zoom output { min-width:34px; color:var(--yd-accent); font-variant-numeric:tabular-nums; }
.yd-settings-btn {
  height: 28px;
  padding: 0 12px;
  border-radius: 999px;
  border: 1px solid rgba(255,255,255,.14);
  background: var(--yd-bg);
  color: var(--yd-text);
  font-size: 12px;
  cursor: pointer;
  transition: border-color .15s ease, color .15s ease, background .15s ease;
}
.yd-settings-btn:hover { border-color: var(--yd-accent); color: var(--yd-accent); background: rgba(238,136,136,.07); }
#yd-settings-panel {
  position: fixed;
  inset: 0;
  z-index: 2147483200;
  display: none;
  align-items: center;
  justify-content: center;
  padding: 18px;
  background: rgba(0,0,0,.58);
  backdrop-filter: blur(3px);
}
#yd-settings-panel.is-open { display: flex; }
.yd-settings-card {
  width: min(360px, calc(100vw - 36px));
  padding: 18px;
  border: 1px solid var(--yd-border);
  border-radius: 14px;
  background: #222227;
  color: var(--yd-text);
  box-shadow: 0 18px 55px rgba(0,0,0,.55);
}
.yd-settings-head { display:flex; align-items:center; justify-content:space-between; margin-bottom:16px; }
.yd-settings-title { display:inline-flex; align-items:center; gap:8px; font-size:14px; font-weight:700; }
.yd-settings-site-icon { width:20px; height:20px; display:inline-flex; align-items:center; justify-content:center; border-radius:6px; font-size:11px; font-weight:800; line-height:1; flex:0 0 auto; }
.yd-settings-site-icon.yd-site-yande { color:#fff; background:#d85b91; }
.yd-settings-site-icon.yd-site-danbooru { color:#fff; background:#3579c5; }
.yd-settings-close { border:0; background:transparent; color:var(--yd-muted); font-size:20px; cursor:pointer; }
.yd-settings-row { display:flex; align-items:center; justify-content:space-between; gap:12px; margin:12px 0 8px; font-size:12px; }
.yd-settings-value { color:var(--yd-accent); font-variant-numeric:tabular-nums; font-weight:700; }
.yd-settings-range { width:100%; accent-color:var(--yd-accent); cursor:pointer; }
.yd-settings-hint { margin-top:8px; color:var(--yd-muted); font-size:11px; line-height:1.6; }
.yd-preview-demo-wrap { height:160px; margin:14px 0 4px; display:flex; align-items:center; justify-content:center; overflow:hidden; border:1px dashed var(--yd-border); border-radius:9px; background:#151519; }
.yd-preview-demo { width:34px; height:25px; position:relative; flex:none; transform:scale(var(--yd-demo-scale,1)); transform-origin:center; padding:5px; border:1px solid var(--yd-border); border-radius:8px; background:#24242a; box-shadow:0 7px 20px rgba(0,0,0,.45); transition:transform .08s linear; }
.yd-preview-demo img { display:block; width:100%; height:100%; object-fit:contain; border-radius:4px; background:#111; }
.yd-preview-demo span { position:absolute; left:7px; bottom:7px; padding:2px 5px; border-radius:4px; background:rgba(0,0,0,.72); color:#fff; font-size:9px; }
.yd-settings-footer { display:flex; justify-content:flex-end; gap:8px; margin-top:16px; }
.yd-settings-footer button { height:28px; padding:0 12px; border-radius:999px; cursor:pointer; font-size:12px; }
.yd-settings-reset { border:1px solid rgba(255,255,255,.14); background:var(--yd-bg); color:var(--yd-text); }
.yd-settings-done { border:0; background:var(--yd-accent); color:#18181b; font-weight:700; }
.yd-grip {
  color: var(--yd-muted);
  font-size: 12px;
  letter-spacing: 1px;
  line-height: 1;
}
.yd-select {
  height: 28px;
  padding: 0 10px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: var(--yd-bg);
  color: var(--yd-text);
  font-size: 12px;
  cursor: pointer;
  outline: none;
}
.yd-select:hover, .yd-select:focus { border-color: var(--yd-accent); }
.yd-btn-accent {
  height: 28px;
  padding: 0 14px;
  border-radius: 999px;
  border: none;
  background: var(--yd-accent);
  color: #18181b;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
  transition: background 0.15s ease, transform 0.15s ease;
}
.yd-btn-accent:hover {
  background: var(--yd-accent-hover);
  color: #fff;
  transform: translateY(-1px);
}
.yd-btn-ghost {
  height: 28px;
  padding: 0 11px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: var(--yd-surface-elev);
  color: var(--yd-text);
  font-size: 12px;
  cursor: pointer;
  transition: border-color 0.15s ease, color 0.15s ease;
}
.yd-btn-ghost:hover { border-color: var(--yd-accent); color: var(--yd-accent); }
.yd-btn-ghost.is-active {
  background: var(--yd-accent);
  border-color: var(--yd-accent);
  color: #18181b;
  font-weight: 700;
}
.yd-blur-toggle {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--yd-text);
  font-size: 12px;
  white-space: nowrap;
  cursor: pointer;
}
.yd-blur-toggle input {
  width: 15px;
  height: 15px;
  margin: 0;
  accent-color: var(--yd-accent);
  cursor: pointer;
}

/* 独立极简瀑布流层 */
#yd-masonry-overlay {
  position: fixed;
  inset: 0;
  z-index: 2147483000;
  display: none;
  flex-direction: column;
  background: var(--yd-bg);
  color: var(--yd-text);
  font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
}
#yd-masonry-overlay.is-open { display: flex; }
#yd-masonry-overlay::-webkit-scrollbar,
.yd-masonry-scroll::-webkit-scrollbar { display: none; width: 0 !important; }

.yd-topbar {
  position: sticky;
  top: 0;
  z-index: 20;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 8px 14px;
  background: rgba(24, 24, 27, 0.92);
  backdrop-filter: blur(10px);
  border-bottom: 1px solid rgba(238, 136, 136, 0.16);
}
.yd-stat { font-size: 12px; font-weight: 600; color: var(--yd-text); margin-left: 4px; }
.yd-spacer { flex: 1 1 auto; }
.yd-ver { font-size: 12px; color: var(--yd-accent); }

.yd-masonry-scroll {
  flex: 1 1 auto;
  overflow-y: auto;
  padding: 12px;
}
.yd-masonry-grid {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  width: 100%;
}
.yd-masonry-col {
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.yd-card {
  position: relative;
  border-radius: 8px;
  overflow: hidden;
  background: var(--yd-surface);
  border: 1px solid rgba(255, 255, 255, 0.06);
  cursor: pointer;
  contain: layout paint style;
  content-visibility: auto;
  contain-intrinsic-size: 240px 320px;
}
.yd-card:hover { transform: translateY(-2px); border-color: rgba(238, 136, 136, 0.55); }
.yd-card-box { position: relative; width: 100%; }
.yd-card-box img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
  background: #222;
  filter: blur(0);
  transform: scale(1.04);
  opacity: 1;
  transition: filter 0.45s cubic-bezier(0.22, 1, 0.36, 1), transform 0.45s cubic-bezier(0.22, 1, 0.36, 1);
}
#yd-masonry-overlay.yd-light-blur .yd-card-box img:not(.yd-img-sharp) {
  filter: blur(8px);
}
.yd-card-box img.yd-img-sharp {
  filter: blur(0);
  transform: scale(1);
  opacity: 1;
}
/* 三段加载：加载动画 → 预览图 → 大图 */
.yd-card-box.is-loading img,
.yd-card-box.is-error img { opacity: 0; }
.yd-card-box.is-loading::before {
  content: '';
  position: absolute;
  inset: 0;
  background: linear-gradient(100deg, transparent 30%, rgba(255, 255, 255, 0.09) 50%, transparent 70%) #222;
  background-size: 300% 100%;
  animation: yd-shimmer 1.4s linear infinite;
}
.yd-card-box.is-error::before {
  content: '加载失败';
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  color: var(--yd-accent);
}
@keyframes yd-shimmer { from { background-position: 100% 0; } to { background-position: 0 0; } }
@media (prefers-reduced-motion: reduce) { .yd-card-box.is-loading::before { animation: none; } }
/* 大图淡入叠化 */
.yd-card-box img.yd-sharp-layer { opacity: 0; transition: opacity 0.55s ease; }
.yd-card-box img.yd-sharp-layer.is-in { opacity: 1; }
/* 大图下载中：底部流动光条 */
.yd-card-box.is-fetching::after {
  content: '';
  position: absolute;
  left: 0;
  bottom: 0;
  width: 40%;
  height: 2px;
  z-index: 1;
  background: linear-gradient(90deg, transparent, var(--yd-accent), transparent);
  animation: yd-fetch-bar 1.1s linear infinite;
  pointer-events: none;
}
@keyframes yd-fetch-bar { from { transform: translateX(-100%); } to { transform: translateX(250%); } }
@media (prefers-reduced-motion: reduce) {
  .yd-card-box img.yd-sharp-layer { transition: none; }
  .yd-card-box.is-fetching::after { animation: none; width: 100%; }
}
.yd-card-blocked {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 18px;
  font-weight: 700;
  color: var(--yd-accent);
  background: rgba(238, 136, 136, 0.06);
}

.yd-load-footer {
  display: flex;
  justify-content: center;
  padding: 18px 0 28px;
  color: var(--yd-accent);
  font-size: 13px;
}

/* 图外操作栏灯箱 */
.yd-lightbox {
  position: fixed;
  inset: 0;
  z-index: 2147483200;
  display: none;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: rgba(0, 0, 0, 0.82);
  backdrop-filter: blur(4px);
}
.yd-lightbox.is-open { display: flex; }
.yd-lightbox-panel {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  max-width: min(1140px, 96vw);
  height: min(88vh, 860px);
  max-height: 94vh;
  padding: 12px;
  border-radius: 12px;
  background: var(--yd-surface);
  border: 1px solid var(--yd-border);
  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.65);
}
.yd-stage {
  --yd-stage-w: 100%;
  --yd-stage-h: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 1 1 auto;
  width: 100%;
  height: 100%;
  max-width: 100%;
  max-height: 100%;
  min-height: 0;
  margin: 0;
  overflow: hidden;
  border-radius: 8px;
  background: #111114;
  cursor: grab;
  touch-action: none;
}
.yd-stage.is-dragging { cursor: grabbing; }
.yd-stage img {
  max-width: 100%;
  max-height: 100%;
  width: 100%;
  height: 100%;
  object-fit: contain;
  display: block;
  user-select: none;
  -webkit-user-drag: none;
}
.yd-dock {
  width:100%; min-width:0; display:flex; flex-direction:row; flex-wrap:nowrap; align-items:center; justify-content:center; gap:7px;
  padding:8px 10px; border-radius:8px; background:var(--yd-surface-elev); overflow-x:auto; scrollbar-width:thin;
}
.yd-dock-group { display:flex; flex:0 0 auto; flex-wrap:nowrap; align-items:center; justify-content:center; gap:6px; width:auto; }
.yd-dock-section { display:flex; flex:0 0 auto; flex-direction:row; flex-wrap:nowrap; align-items:center; gap:7px; width:auto; min-height:46px; padding:6px 9px; border:1px solid var(--yd-border); border-radius:8px; background:rgba(0,0,0,.12); }
.yd-dock-section-title { color:var(--yd-muted); font-size:10px; line-height:1; white-space:nowrap; }
.yd-download-group { display:inline-flex; flex:0 0 auto; align-items:center; justify-content:center; flex-wrap:nowrap; gap:0; overflow:hidden; border:1px solid var(--yd-border); border-radius:7px; }
.yd-download-group button { height:32px; min-height:32px; padding:0 12px; border:0; border-right:1px solid var(--yd-border); border-radius:0; background:var(--yd-surface-elev); color:var(--yd-text); font-size:11px; white-space:nowrap; cursor:pointer; }
.yd-download-group button:last-child { border-right:0; }
.yd-download-group button:hover { background:rgba(238,136,136,.14); color:var(--yd-accent); }
.yd-download-group button.yd-btn-accent { background:var(--yd-accent); color:#18181b; font-weight:700; }
.yd-square-actions { display:flex; flex:0 0 auto; align-items:center; justify-content:center; gap:6px; }
.yd-square-action { width:32px; height:32px; min-width:32px; padding:0; display:inline-flex; align-items:center; justify-content:center; border:1px solid var(--yd-border); border-radius:6px; background:var(--yd-surface-elev); color:var(--yd-text); font-size:16px; line-height:1; cursor:pointer; }
.yd-square-action:hover,.yd-square-action.is-active { border-color:var(--yd-accent); color:var(--yd-accent); background:rgba(238,136,136,.12); }
.yd-info-id { height:32px; min-height:32px; box-sizing:border-box; display:inline-flex; align-items:center; padding:0 11px; border:1px solid var(--yd-border); border-radius:6px; font-size:11px; }
.yd-info-size { height:32px; min-height:32px; box-sizing:border-box; display:inline-flex; flex-direction:row; align-items:center; justify-content:center; gap:5px; padding:0 10px; border:1px solid var(--yd-border); border-radius:6px; font-size:11px; white-space:nowrap; }
.yd-info-size-value { font-variant-numeric:tabular-nums; font-weight:700; }

/* 年龄分级长条：无多余分隔线，通过不同强度的主题色区分按钮 */
.yd-filter-wrap {
  display: inline-flex;
  align-items: center;
  gap: 0;
  padding: 2px;
  border: 1px solid var(--yd-border);
  border-radius: 999px;
  background: var(--yd-surface);
  overflow: hidden;
}
.yd-filter-mode {
  height: 27px;
  padding: 0 11px;
  border: 0;
  border-radius: 999px 0 0 999px;
  background: var(--yd-accent);
  color: #18181b;
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
}
.yd-filter-items {
  display: inline-flex;
  align-items: center;
  gap: 0;
}
.yd-filter-item {
  height: 27px;
  min-width: 44px;
  padding: 0 11px;
  border: 0;
  border-radius: 0;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease, box-shadow 0.15s ease;
}
.yd-filter-item:last-child { border-radius: 0 999px 999px 0; }
.yd-filter-item[data-tone="1"] {
  background: color-mix(in srgb, var(--yd-accent) 14%, var(--yd-surface-elev));
  color: var(--yd-muted);
}
.yd-filter-item[data-tone="2"] {
  background: color-mix(in srgb, var(--yd-accent) 24%, var(--yd-surface-elev));
  color: var(--yd-muted);
}
.yd-filter-item[data-tone="3"] {
  background: color-mix(in srgb, var(--yd-accent) 34%, var(--yd-surface-elev));
  color: var(--yd-muted);
}
.yd-filter-item[data-tone="4"] {
  background: color-mix(in srgb, var(--yd-accent) 44%, var(--yd-surface-elev));
  color: var(--yd-muted);
}
.yd-filter-item[data-tone="1"].is-active {
  background: color-mix(in srgb, var(--yd-accent) 38%, #18181b);
  color: #fff;
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--yd-accent) 70%, transparent);
}
.yd-filter-item[data-tone="2"].is-active {
  background: color-mix(in srgb, var(--yd-accent) 56%, #18181b);
  color: #fff;
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--yd-accent) 82%, transparent);
}
.yd-filter-item[data-tone="3"].is-active {
  background: color-mix(in srgb, var(--yd-accent) 74%, #18181b);
  color: #fff;
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--yd-accent) 92%, transparent);
}
.yd-filter-item[data-tone="4"].is-active {
  background: var(--yd-accent);
  color: #18181b;
  font-weight: 700;
}

.yd-rating-badge { height:32px; box-sizing:border-box; display:inline-flex; align-items:center; padding:3px 9px; border:1px solid currentColor; border-radius:999px; font-size:11px; font-weight:700; white-space:nowrap; }
.yd-rating-safe { color:#58b889; background:rgba(88,184,137,.10); }
.yd-rating-mid { color:#e0ad58; background:rgba(224,173,88,.10); }
.yd-rating-adult { color:#e07878; background:rgba(224,120,120,.10); }

/* 悬停预览：按样图/参考尺寸固定外框窗口，加载高清大图时窗口尺寸保持不变 */
#yd-hover-preview {
  --yd-box-scale: 1;
  --yd-hover-w: 380px;
  --yd-hover-h: 460px;
  position: fixed;
  left: 0;
  top: 0;
  z-index: 2147483100;
  display: none;
  pointer-events: none;
  padding: 0;
  margin: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
  width: min(calc(var(--yd-hover-w) * var(--yd-box-scale)), calc(100vw - 16px));
  height: min(calc(var(--yd-hover-h) * var(--yd-box-scale)), calc(100vh - 16px));
  max-width: min(calc(380px * var(--yd-box-scale)), calc(100vw - 16px));
  max-height: min(calc(460px * var(--yd-box-scale)), calc(100vh - 16px));
  box-sizing: border-box;
  overflow: hidden;
  will-change: transform;
}
#yd-hover-preview.is-visible { display: block; }
#yd-hover-preview .yd-hover-spinner {
  position: absolute;
  top: 8px;
  right: 8px;
  z-index: 10;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: rgba(24, 24, 27, 0.82);
  border: 2px solid rgba(255, 255, 255, 0.22);
  border-top-color: var(--yd-accent, #ee8888);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.45);
  display: none;
  pointer-events: none;
  animation: yd-hover-spin 0.75s linear infinite;
}
#yd-hover-preview.is-loading .yd-hover-spinner {
  display: block;
}
@keyframes yd-hover-spin {
  to { transform: rotate(360deg); }
}
#yd-hover-preview img {
  display: block;
  width: 100%;
  height: 100%;
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
  border: 0;
  border-radius: 0;
  user-select: none;
  -webkit-user-drag: none;
  pointer-events: none;
}

.yd-badge {
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 700;
  background: var(--yd-accent);
  color: #18181b;
}
.yd-badge-outline {
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  color: var(--yd-text);
}
.yd-post-downloads {
  display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
  margin: 10px 0 14px; padding: 10px 12px;
  border: 1px solid var(--yd-border); border-radius: 10px;
  background: var(--yd-surface); color: var(--yd-text);
}
.yd-post-downloads .yd-post-download-status {
  flex-basis: 100%; color: var(--yd-muted); font-size: 11px;
}
.yd-post-downloads button {
  min-height: 30px; padding: 0 11px; border: 1px solid var(--yd-border);
  border-radius: 7px; background: var(--yd-surface-elev); color: var(--yd-text);
  font: inherit; cursor: pointer;
}
.yd-post-downloads button:hover { border-color: var(--yd-accent); color: var(--yd-accent); }
.yd-post-downloads button.yd-btn-accent { background: var(--yd-accent); color: #18181b; border-color: transparent; font-weight: 700; }
.yd-post-downloads button:disabled { opacity: .55; cursor: wait; }
.yd-download-busy { opacity: .82; cursor: wait !important; }
.yd-download-busy::before {
  content: ''; display: inline-block; width: 11px; height: 11px; margin-right: 7px;
  vertical-align: -1px; border: 2px solid currentColor; border-right-color: transparent;
  border-radius: 50%; animation: yd-download-spin .7s linear infinite;
}
@keyframes yd-download-spin { to { transform: rotate(360deg); } }
.yd-download-done { border-color: #58b889 !important; }
.yd-download-error { border-color: #d96b6b !important; color: #ff9292 !important; }
`;
    if (masonryOnly) {
      const fullCss = style.textContent;
      const overlayStart = fullCss.indexOf('/* 独立极简瀑布流层 */');
      const badgeStart = fullCss.indexOf('.yd-badge {', overlayStart);
      style.textContent = `
:root { --yd-accent:#ee8888; --yd-accent-hover:#d96b6b; --yd-bg:#18181b; --yd-surface:#222227; --yd-surface-elev:#2a2a31; --yd-border:rgba(238,136,136,.24); --yd-text:#f3f4f6; --yd-muted:#9ca3af; }
body.yd-browse-lock { overflow:hidden !important; margin:0 !important; padding:0 !important; }
.yd-capsule { display:inline-flex; align-items:center; gap:8px; padding:5px 10px 5px 12px; border-radius:999px; background:var(--yd-surface); border:1px solid var(--yd-border); color:var(--yd-text); user-select:none; }
.yd-grip { color:var(--yd-muted); font-size:12px; letter-spacing:1px; line-height:1; }
.yd-settings-site-icon { width:20px; height:20px; display:inline-flex; align-items:center; justify-content:center; border-radius:6px; font-size:11px; font-weight:800; line-height:1; flex:0 0 auto; }
.yd-settings-site-icon.yd-site-yande { color:#fff; background:#d85b91; }
.yd-settings-site-icon.yd-site-danbooru { color:#fff; background:#3579c5; }
.yd-btn-accent { height:28px; padding:0 14px; border-radius:999px; border:0; background:var(--yd-accent); color:#18181b; font-size:12px; font-weight:700; cursor:pointer; }
.yd-btn-ghost { height:28px; padding:0 11px; border-radius:999px; border:1px solid rgba(255,255,255,.14); background:var(--yd-surface-elev); color:var(--yd-text); font-size:12px; cursor:pointer; }
.yd-select { height:28px; padding:0 10px; border-radius:999px; border:1px solid rgba(255,255,255,.14); background:var(--yd-bg); color:var(--yd-text); font-size:12px; cursor:pointer; }
.yd-blur-toggle { display:inline-flex; align-items:center; gap:5px; color:var(--yd-text); font-size:12px; white-space:nowrap; cursor:pointer; }
.yd-blur-toggle input { width:15px; height:15px; margin:0; accent-color:var(--yd-accent); cursor:pointer; }
.yd-filter-wrap { display:inline-flex; align-items:center; gap:0; padding:2px; border:1px solid var(--yd-border); border-radius:999px; background:var(--yd-surface); overflow:hidden; }
.yd-filter-mode { height:27px; padding:0 11px; border:0; border-radius:999px 0 0 999px; background:var(--yd-accent); color:#18181b; font-size:11px; font-weight:700; cursor:pointer; white-space:nowrap; }
.yd-filter-items { display:inline-flex; align-items:center; gap:0; }
.yd-filter-item { height:27px; min-width:44px; padding:0 11px; border:0; border-radius:0; font-size:11px; font-weight:600; cursor:pointer; background:var(--yd-surface-elev); color:var(--yd-muted); }
.yd-filter-item:last-child { border-radius:0 999px 999px 0; }
.yd-filter-item.is-active { background:var(--yd-accent); color:#18181b; font-weight:700; }
${overlayStart >= 0 && badgeStart > overlayStart ? fullCss.slice(overlayStart, badgeStart) : ''}
${badgeStart >= 0 ? fullCss.slice(badgeStart) : ''}
`;
    }
    style.textContent += `
/* 图片右上角“父/子”角标与父子分组流 */
.yd-card-role-badge {
  position: absolute;
  top: 6px;
  right: 6px;
  z-index: 6;
  padding: 2px 6px;
  border-radius: 5px;
  font-size: 11px;
  font-weight: 700;
  line-height: 1.2;
  color: #18181b;
  background: var(--yd-accent);
  pointer-events: none;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.38);
}
.yd-card-role-badge.is-child {
  color: var(--yd-text);
  background: rgba(24, 24, 27, 0.88);
  border: 1px solid rgba(255, 255, 255, 0.2);
}
/* 父子投稿分组流 */
.yd-parent-groups {
  display: flex;
  flex-direction: column;
  gap: 16px;
  width: 100%;
}
.yd-parent-group {
  border: 1px solid var(--yd-border);
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.02);
  padding: 12px;
}
.yd-parent-group-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
  padding-bottom: 8px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
}
.yd-parent-group-title {
  font-size: 13px;
  font-weight: 700;
  color: var(--yd-accent);
}
.yd-parent-group-meta {
  font-size: 12px;
  color: var(--yd-muted);
}
.yd-parent-group-actions {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.yd-parent-group.is-collapsed .yd-parent-group-grid {
  display: none;
}
.yd-parent-group-grid {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  width: 100%;
}
.yd-parent-group-foot {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 8px;
  margin-top: 10px;
  padding-top: 8px;
  border-top: 1px dashed rgba(255, 255, 255, 0.08);
  font-size: 11px;
  color: var(--yd-muted);
}
.yd-parent-empty {
  padding: 32px 16px;
  text-align: center;
  color: var(--yd-muted);
  font-size: 13px;
}
.yd-masonry-group-box {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 6px;
  border-radius: 10px;
  border: 1.5px solid var(--yd-accent);
  background: rgba(238, 136, 136, 0.04);
}
.yd-masonry-group-box.is-grouped-child {
  border-color: rgba(87, 153, 220, 0.78);
  background: rgba(87, 153, 220, 0.04);
}
.yd-card.is-parent-post {
  border-color: var(--yd-accent);
  box-shadow: 0 0 0 1px rgba(238, 136, 136, 0.35);
}
.yd-card-footnote {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 5px 8px;
  background: var(--yd-surface-elev);
  border-top: 1px solid rgba(255, 255, 255, 0.06);
  font-size: 11px;
}
.yd-card-footnote-role.is-parent {
  color: var(--yd-accent);
  font-weight: 700;
}
.yd-card-footnote-role.is-child {
  color: var(--yd-text);
}
.yd-card-footnote-dims {
  color: var(--yd-muted);
  font-variant-numeric: tabular-nums;
}
`;
    document.head.appendChild(style);
  };

  const bindClassicHotkeys = (isBrowseOpen) => {
    window.addEventListener('keyup', (e) => {
      if (isBrowseOpen()) return;
      const tag = document.activeElement?.tagName || '';
      if (/^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(tag)) return;
      const k = e.key.toLowerCase();
      if (k === 'arrowleft' || k === 'a') {
        document.querySelector('.pagination > .previous_page')?.click();
      } else if (k === 'arrowright' || k === 'd') {
        document.querySelector('.pagination > .next_page')?.click();
      } else if (k === 'w') {
        const srcLink = Array.from(document.querySelectorAll('li')).find((li) =>
          li.textContent?.includes('Source:')
        )?.querySelector('a[href]');
        srcLink?.click();
      }
    });

    const sidebar =
      document.querySelector('#post-list > div.sidebar') ||
      document.querySelector('#post-view > div.sidebar');
    if (sidebar && !sidebar.querySelector('[data-yd-hotkeys]')) {
      const box = document.createElement('div');
      box.setAttribute('data-yd-hotkeys', '1');
      box.innerHTML = `
        <h5>快捷键说明</h5>
        <div style="color:#ee8888">上一页：A / ←</div>
        <div style="color:#ee8888">下一页：D / →</div>
        <div style="color:#ee8888">显示当前作品来源：W</div>
      `;
      sidebar.appendChild(box);
    }
  };

  const initHoverPreview = () => {
    if (document.getElementById('yd-hover-preview')) return;
    const isDanbooru = location.hostname === 'danbooru.donmai.us';
    const isSimilarPage = !isDanbooru && /similar/i.test(location.pathname);
    const cardSelector = isDanbooru
      ? 'article.post-preview, .post-preview, .iqdb-result, #iqdb-results article, #iqdb-results li'
      : (isSimilarPage
        ? '.similar-result, .similar-posts li, #similar-posts li, [class*="similar"] li, [class*="similar"] > div, #post-list-posts li, #post-list-posts a.thumb'
        : '#post-list-posts a.thumb');
    const preview = document.createElement('div');
    preview.id = 'yd-hover-preview';
    preview.innerHTML = '<img alt="悬浮大图预览"><span class="yd-hover-spinner" aria-hidden="true"></span>';
    document.body.appendChild(preview);
    const image = preview.querySelector('img');
    let activeCard = null, hideTimer = null, upgradeTimer = null, requestToken = 0, pointerX = 0, pointerY = 0;

    const getPreviewZoom = () => Math.max(1, Math.min(4, Number(readJson(STORAGE_KEYS.previewZoom, 1)) || 1));

    const positionPreview = () => {
      if (!preview.classList.contains('is-visible')) return;
      const margin = 8;
      const gap = 16;
      const viewportW = document.documentElement.clientWidth || window.innerWidth;
      const viewportH = document.documentElement.clientHeight || window.innerHeight;
      const rect = preview.getBoundingClientRect();
      const width = Math.min(rect.width || preview.offsetWidth || 380, Math.max(80, viewportW - margin * 2));
      const height = Math.min(rect.height || preview.offsetHeight || 460, Math.max(80, viewportH - margin * 2));

      let left = pointerX + gap;
      if (left + width > viewportW - margin) {
        const aboveLeft = pointerX - width - gap;
        left = aboveLeft >= margin ? aboveLeft : Math.max(margin, viewportW - width - margin);
      }

      let top = pointerY + gap;
      if (top + height > viewportH - margin) {
        const aboveTop = pointerY - height - gap;
        top = aboveTop >= margin ? aboveTop : Math.max(margin, viewportH - height - margin);
      }

      const clampedLeft = Math.max(margin, Math.min(left, viewportW - width - margin));
      const clampedTop = Math.max(margin, Math.min(top, viewportH - height - margin));
      preview.style.transform = `translate3d(${Math.round(clampedLeft)}px, ${Math.round(clampedTop)}px, 0)`;
    };

    const computeSampleWindowSize = (w, h, fallbackW = 380, fallbackH = 460) => {
      const baseMaxW = 380;
      const baseMaxH = 460;
      const nw = Number(w) || 0;
      const nh = Number(h) || 0;
      if (nw > 0 && nh > 0) {
        const scale = Math.min(baseMaxW / nw, baseMaxH / nh);
        return {
          width: Math.max(80, Math.round(nw * scale)),
          height: Math.max(80, Math.round(nh * scale)),
        };
      }
      return {
        width: Math.max(80, Math.round(fallbackW || baseMaxW)),
        height: Math.max(80, Math.round(fallbackH || baseMaxH)),
      };
    };

    const lockHoverBoxDimensions = (w, h) => {
      const dims = computeSampleWindowSize(w, h);
      preview.style.setProperty('--yd-hover-w', `${dims.width}px`);
      preview.style.setProperty('--yd-hover-h', `${dims.height}px`);
      positionPreview();
    };

    const applyBoxScale = (value = getPreviewZoom()) => {
      const scale = Math.max(1, Math.min(4, Math.round(Number(value) * 4) / 4));
      preview.style.setProperty('--yd-box-scale', String(scale));
      positionPreview();
    };

    const setHoverLoading = (loading) => { preview.classList.toggle('is-loading', Boolean(loading)); };
    const cancelUpgrade = () => { clearTimeout(upgradeTimer); upgradeTimer = null; requestToken += 1; setHoverLoading(false); };
    const hideNow = () => {
      clearTimeout(hideTimer);
      hideTimer = null;
      cancelUpgrade();
      setHoverLoading(false);
      preview.classList.remove('is-visible');
      preview.style.transform = '';
      preview.style.removeProperty('--yd-hover-w');
      preview.style.removeProperty('--yd-hover-h');
      image.removeAttribute('src');
      activeCard = null;
    };
    const scheduleHide = () => {
      clearTimeout(hideTimer);
      hideTimer = setTimeout(hideNow, 80);
    };

    const findImage = (card) => {
      if (!card) return null;
      if (card.tagName === 'IMG') return card;
      if (card.matches('a.thumb')) return card.querySelector('img');
      const thumbImg = card.querySelector('a.thumb img, img.preview, img');
      return thumbImg || null;
    };
    const getCardId = (card) => {
      if (isDanbooru) return getDanbooruPostId(card);
      const link = card?.matches?.('a[href*="/post/show/"]')
        ? card
        : card?.querySelector?.('a[href*="/post/show/"]');
      const hrefMatch = (link?.getAttribute?.('href') || card?.getAttribute?.('href') || '').match(/\/post\/show\/(\d+)/);
      if (hrefMatch) return Number(hrefMatch[1]) || 0;
      const textMatch = (card?.textContent || '').match(/Post\s*#?(\d+)/i);
      return textMatch ? (Number(textMatch[1]) || 0) : 0;
    };
    const fetchYandePost = async (id) => {
      const response = await fetch('/post.json?api_version=2&tags=id:' + id, { credentials: 'same-origin' });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const data = await response.json();
      return Array.isArray(data) ? data[0] : (data?.posts?.[0] || data?.post || data);
    };
    const tryLoadCandidates = (candidates, token, card) => {
      const queue = (candidates || []).filter((u) => u && u !== image.src);
      const step = (idx) => {
        if (token !== requestToken || card !== activeCard) {
          setHoverLoading(false);
          return;
        }
        if (idx >= queue.length) {
          setHoverLoading(false);
          return;
        }
        const candidateUrl = queue[idx];
        const loader = new Image();
        loader.decoding = 'async';
        loader.referrerPolicy = 'no-referrer';
        loader.onload = () => {
          if (token !== requestToken || card !== activeCard) {
            setHoverLoading(false);
            return;
          }
          image.src = candidateUrl;
          setHoverLoading(false);
          positionPreview();
        };
        loader.onerror = () => {
          if (token !== requestToken || card !== activeCard) {
            setHoverLoading(false);
            return;
          }
          step(idx + 1);
        };
        loader.src = candidateUrl;
      };
      step(0);
    };

    const upgradePreview = async (card, token) => {
      const siteMeta = resolveTargetSiteMeta(card, isDanbooru);
      const id = siteMeta.postId || getCardId(card);
      const fallbackUrls = extractFallbackClearUrlsFromCard(card, findImage(card));
      setHoverLoading(true);
      try {
        let post = null;
        if (id) {
          post = siteMeta.isCrossSite
            ? await fetchPostByTargetSite(siteMeta.siteOrigin, id, siteMeta.isDanbooru).catch(() => null)
            : await (siteMeta.isDanbooru ? fetchDanbooruPost(id) : fetchYandePost(id)).catch(() => null);
        }
        if (token !== requestToken || card !== activeCard) {
          setHoverLoading(false);
          return;
        }
        const candidates = [];
        if (post) {
          const sampleW = siteMeta.isDanbooru
            ? (post.large_file_width || post.preview_file_width || post.image_width)
            : (post.sample_width || post.jpeg_width || post.width);
          const sampleH = siteMeta.isDanbooru
            ? (post.large_file_height || post.preview_file_height || post.image_height)
            : (post.sample_height || post.jpeg_height || post.height);
          if (sampleW > 0 && sampleH > 0) {
            lockHoverBoxDimensions(sampleW, sampleH);
          }
          const apiUrls = siteMeta.isDanbooru
            ? [post.large_file_url, post.file_url, post.preview_file_url]
            : [post.sample_url, post.jpeg_url, post.file_url, post.preview_url];
          for (const u of apiUrls) {
            if (u && !candidates.includes(u)) candidates.push(u);
          }
        }
        for (const u of fallbackUrls) {
          if (!candidates.includes(u)) candidates.push(u);
        }
        if (!candidates.length) {
          setHoverLoading(false);
          return;
        }
        tryLoadCandidates(candidates, token, card);
      } catch {
        if (token !== requestToken || card !== activeCard) {
          setHoverLoading(false);
          return;
        }
        tryLoadCandidates(fallbackUrls, token, card);
      }
    };
    const stripNativeTitle = (card, img) => {
      if (!isDanbooru) {
        [card, img, card.parentElement].forEach((el) => {
          if (el && el.hasAttribute('title')) {
            if (!el.hasAttribute('data-yd-orig-title')) {
              el.setAttribute('data-yd-orig-title', el.getAttribute('title'));
            }
            el.removeAttribute('title');
          }
        });
      }
    };

    const showPreview = (card, event) => {
      const img = findImage(card);
      if (!img) return;
      stripNativeTitle(card, img);
      const fastUrl = img.currentSrc || img.src || img.getAttribute('data-src') || '';
      if (!fastUrl) return;
      clearTimeout(hideTimer);
      cancelUpgrade();
      activeCard = card;
      pointerX = event.clientX;
      pointerY = event.clientY;
      const resMatch = (card.querySelector?.('.directlink-res')?.textContent || '').match(/(\d+)\s*[x×]\s*(\d+)/i);
      const initW = Number(resMatch?.[1]) || Number(img.getAttribute('width')) || img.naturalWidth || 380;
      const initH = Number(resMatch?.[2]) || Number(img.getAttribute('height')) || img.naturalHeight || 460;
      lockHoverBoxDimensions(initW, initH);
      image.src = fastUrl;
      preview.classList.add('is-visible');
      applyBoxScale();
      const token = requestToken;
      upgradeTimer = setTimeout(() => upgradePreview(card, token), 320);
    };

    document.addEventListener('mouseover', (event) => {
      let card = event.target.closest(cardSelector);
      if (!card && !isDanbooru && isSimilarPage) {
        const link = event.target.closest('a[href*="/post/show/"]');
        if (link) card = link.closest('li, div.similar-result, article') || link;
      }
      if (!card && isDanbooru) {
        const link = event.target.closest('a[href*="/posts/"]');
        if (link) card = link.closest('li, article, .post-preview') || link;
      }
      if (!card) {
        if (activeCard) hideNow();
        return;
      }
      if (card === activeCard && preview.classList.contains('is-visible')) return;
      showPreview(card, event);
    });
    document.addEventListener('mousemove', (event) => {
      if (!activeCard) return;
      pointerX = event.clientX;
      pointerY = event.clientY;
      positionPreview();
    }, { passive: true });
    document.addEventListener('mouseout', (event) => {
      const card = event.target.closest(cardSelector);
      if (!card || card !== activeCard) return;
      if (event.relatedTarget && card.contains(event.relatedTarget)) return;
      scheduleHide();
    });
    document.addEventListener('scroll', () => {
      if (activeCard) hideNow();
    }, { capture: true, passive: true });
    document.getElementById('yd-preview-zoom')?.addEventListener('input', (event) => applyBoxScale(Number(event.target.value)));
    document.getElementById('yd-db-preview-zoom')?.addEventListener('input', (event) => applyBoxScale(Number(event.target.value)));
  };

  const initClassicToolbar = (onEnterBrowse) => {
    if (/^\/user\/show\/\d+/.test(location.pathname)) return;
    const postList = document.getElementById('post-list-posts');
    if (!postList || document.getElementById('yd-toolbar')) return;

    const toolbar = document.createElement('div');
    toolbar.id = 'yd-toolbar';
    toolbar.className = 'yd-capsule';
    toolbar.innerHTML = `
      <span class="yd-grip">⋮⋮</span>
      <select id="yd-left-select" class="yd-select">
        <option value="false">隐藏左侧边栏</option>
        <option value="true">显示左侧边栏</option>
      </select>
      <div class="yd-filter-wrap" data-role="classic-rating-filter">
        <button type="button" class="yd-filter-mode" data-action="rating-mode" title="点击切换年龄分级 / 原生分级">年龄分级</button>
        <div class="yd-filter-items" data-role="rating-filter-items"></div>
      </div>
      <label class="yd-toolbar-zoom" title="调整普通模式下作品预览的显示尺寸">
        <span>预览查看尺寸</span>
        <input id="yd-hd-range" type="range" min="1" max="4" step="0.25" aria-label="预览查看尺寸">
        <output id="yd-hd-value">1.0×</output>
      </label>
      <button id="yd-settings-open" class="yd-settings-btn" type="button">预览浮窗倍数</button>
      <button id="yd-enter-browse" class="yd-btn-accent" type="button">瀑布流模式</button>
    `;
    postList.parentNode.insertBefore(toolbar, postList);

    const settings = document.createElement('div');
    settings.id = 'yd-settings-panel';
    settings.innerHTML = `
      <section class="yd-settings-card" role="dialog" aria-modal="true" aria-label="脚本设置">
        <div class="yd-settings-head">
          <span class="yd-settings-title">${getSiteBadgeHtml(false)} ${location.hostname} · 预览设置</span>
          <button type="button" class="yd-settings-close" data-settings-close aria-label="关闭">×</button>
        </div>
        <div class="yd-settings-row">
          <label for="yd-preview-zoom">预览浮窗窗口倍数（基准 380×460）</label>
          <span class="yd-settings-value" data-preview-zoom-value>1.0×</span>
        </div>
        <input id="yd-preview-zoom" class="yd-settings-range" type="range" min="1" max="4" step="0.25">
        <div class="yd-preview-demo-wrap"><div class="yd-preview-demo" data-preview-demo><img data-preview-demo-image alt="预览浮窗实时示例"><span>预览浮窗</span></div></div>
        <div class="yd-settings-hint">拖动滑块调整悬停预览外框窗口倍数（1× 为 380×460），加载大图时窗口外框尺寸保持恒定。</div>
        <div class="yd-settings-footer">
          <button type="button" class="yd-settings-reset" data-settings-reset>恢复默认</button>
          <button type="button" class="yd-settings-done" data-settings-close>完成</button>
        </div>
      </section>
    `;
    document.body.appendChild(settings);
    const zoomInput = settings.querySelector('#yd-preview-zoom');
    const zoomValue = settings.querySelector('[data-preview-zoom-value]');
    const syncZoomSetting = (value) => {
      const safe = Math.max(1, Math.min(4, Math.round(Number(value) * 4) / 4));
      writeJson(STORAGE_KEYS.previewZoom, safe);
      zoomInput.value = String(safe);
      zoomValue.textContent = `${safe.toFixed(2).replace(/0$/, '').replace(/\.$/, '')}×`;
      const demo = settings.querySelector('[data-preview-demo]');
      if (demo) demo.style.setProperty('--yd-demo-scale', String(safe));
    };
    syncZoomSetting(readJson(STORAGE_KEYS.previewZoom, 1));
    const demoImage = settings.querySelector('[data-preview-demo-image]');
    const sampleThumb = document.querySelector('#post-list-posts a.thumb img');
    if (demoImage && sampleThumb) demoImage.src = sampleThumb.currentSrc || sampleThumb.src;
    document.getElementById('yd-settings-open').addEventListener('click', () => settings.classList.add('is-open'));
    settings.querySelectorAll('[data-settings-close]').forEach((button) => button.addEventListener('click', () => settings.classList.remove('is-open')));
    settings.addEventListener('click', (event) => { if (event.target === settings) settings.classList.remove('is-open'); });
    settings.querySelector('[data-settings-reset]').addEventListener('click', () => syncZoomSetting(1));
    zoomInput.addEventListener('input', () => syncZoomSetting(zoomInput.value));
    document.addEventListener('keydown', (event) => { if (event.key === 'Escape') settings.classList.remove('is-open'); });

    const applyLeft = (val) => {
      writeJson(STORAGE_KEYS.leftBar, Boolean(val));
      const el = document.querySelector('#post-list > .sidebar');
      if (el) el.setAttribute('data-yd-left', String(Boolean(val)));
    };
    const hdRange = document.getElementById('yd-hd-range');
    const hdValue = document.getElementById('yd-hd-value');
    const applyHD = (value) => {
      const safeScale = Math.max(1, Math.min(4, Math.round(Number(value || 1) * 4) / 4));
      writeJson(STORAGE_KEYS.imageHD, safeScale);
      hdRange.value = String(safeScale);
      hdValue.textContent = `${safeScale.toFixed(2).replace(/0$/, '').replace(/\.$/, '')}×`;
      document.querySelectorAll('#post-list-posts > li > .inner').forEach((el) => {
        el.style.zoom = String(safeScale);
      });
    };
    const leftSel = document.getElementById('yd-left-select');

    const initLeft = readJson(STORAGE_KEYS.leftBar, true);
    const initHD = readJson(STORAGE_KEYS.imageHD, 1);
    leftSel.value = String(Boolean(initLeft));
    applyLeft(initLeft);
    applyHD(initHD);
    leftSel.addEventListener('change', () => applyLeft(leftSel.value === 'true'));
    hdRange.addEventListener('input', () => applyHD(hdRange.value));
    bindRatingFilterControl(toolbar.querySelector('[data-role="classic-rating-filter"]'), false);
    document.getElementById('yd-enter-browse').addEventListener('click', onEnterBrowse);
  };
const saveRatingStates = (ageState, nativeState) => {
    writeJson(STORAGE_KEYS.ratingAgeState, ageState);
    writeJson(STORAGE_KEYS.ratingNativeState, nativeState);
  };

  const loadRatingStates = (isDanbooru) => {
    const legacyQ = Boolean(readJson(STORAGE_KEYS.ratingQ, true));
    const legacyE = Boolean(readJson(STORAGE_KEYS.ratingE, false));
    const mode = readJson(STORAGE_KEYS.ratingMode, 'age') === 'native' ? 'native' : 'age';
    const storedAgeState = readJson(STORAGE_KEYS.ratingAgeState, null);
    const ageState = {
      sfw: storedAgeState?.sfw ?? true,
      nsfw: storedAgeState?.nsfw ?? (
        storedAgeState && ('mid' in storedAgeState || 'adult' in storedAgeState)
          ? Boolean(storedAgeState.mid || storedAgeState.adult)
          : true
      ),
    };
    const nativeDefaults = isDanbooru
      ? { g: true, s: true, q: legacyQ, e: legacyE }
      : { s: true, q: legacyQ, e: legacyE };
    const nativeState = { ...nativeDefaults, ...(readJson(STORAGE_KEYS.ratingNativeState, {}) || {}) };
    saveRatingStates(ageState, nativeState);
    return { mode, ageState, nativeState };
  };

  const getRatingKeyByValue = (rating, isDanbooru) => {
    const r = String(rating || '').toLowerCase();
    if (isDanbooru) return ['g', 's', 'q', 'e'].includes(r) ? r : 'g';
    return ['s', 'q', 'e'].includes(r) ? r : 's';
  };

  const getRatingGroupByValue = (rating, isDanbooru) => {
    const r = getRatingKeyByValue(rating, isDanbooru);
    if (isDanbooru) return r === 'g' ? 'sfw' : 'nsfw';
    return r === 's' ? 'sfw' : 'nsfw';
  };

  const isRatingAllowed = (rating, isDanbooru) => {
    const { mode, ageState, nativeState } = loadRatingStates(isDanbooru);
    if (mode === 'age') {
      return Boolean(ageState[getRatingGroupByValue(rating, isDanbooru)] ?? true);
    }
    return Boolean(nativeState[getRatingKeyByValue(rating, isDanbooru)] ?? true);
  };

  const renderRatingFilterMarkup = (mode, ageState, nativeState, isDanbooru) => {
    const items = mode === 'age'
      ? [{ key: 'sfw', label: 'SFW' }, { key: 'nsfw', label: 'NSFW' }]
      : (isDanbooru
        ? [{ key: 'g', label: 'G' }, { key: 's', label: 'S' }, { key: 'q', label: 'Q' }, { key: 'e', label: 'E' }]
        : [{ key: 's', label: 'S' }, { key: 'q', label: 'Q' }, { key: 'e', label: 'E' }]);
    const state = mode === 'age' ? ageState : nativeState;
    return items.map(({ key, label }, index) => {
      const tone = items.length === 2 ? (index === 0 ? 1 : 4) : (index + 1);
      return `<button type="button" class="yd-filter-item ${state[key] ? 'is-active' : ''}" data-rating-key="${key}" data-tone="${tone}" aria-pressed="${Boolean(state[key])}">${label}</button>`;
    }).join('');
  };

  const yandeRatingCache = new Map();

  const extractDomRating = (card) => {
    if (!card) return '';
    const direct = card.dataset?.rating
      || card.getAttribute?.('data-rating')
      || card.querySelector?.('[data-rating]')?.getAttribute?.('data-rating')
      || '';
    if (direct) return String(direct).toLowerCase();

    const cls = String(card.className || '');
    const clsMatch = cls.match(/\brating-([gsqe])\b/i)?.[1]
      || card.querySelector?.('[class*="rating-"]')?.className?.match(/\brating-([gsqe])\b/i)?.[1];
    if (clsMatch) return String(clsMatch).toLowerCase();

    const text = String(card.textContent || '');
    const ratingAttrMatch = text.match(/\bRating\s*:\s*(Safe|Sensitive|Questionable|Explicit)\b/i)?.[1];
    if (ratingAttrMatch) {
      const map = { safe: 's', sensitive: 's', questionable: 'q', explicit: 'e' };
      return map[ratingAttrMatch.toLowerCase()] || '';
    }
    return '';
  };

  const getYandePostIdFromCard = (card) => {
    const idAttr = String(card?.id || '');
    const m1 = idAttr.match(/^p(\d+)$/i);
    if (m1) return Number(m1[1]);
    const href = card?.querySelector?.('a[href*="/post/show/"]')?.getAttribute('href') || '';
    const m2 = href.match(/\/post\/show\/(\d+)/);
    return m2 ? Number(m2[1]) : 0;
  };

  const hydrateYandeRatingsIfNeeded = async (cards) => {
    const missing = [];
    for (const card of cards) {
      if (extractDomRating(card)) continue;
      const postId = getYandePostIdFromCard(card);
      if (!postId) continue;
      if (yandeRatingCache.has(postId)) {
        card.dataset.ydRating = yandeRatingCache.get(postId);
      } else {
        missing.push({ card, postId });
      }
    }
    if (!missing.length) return false;

    let updated = false;
    try {
      const ids = [...new Set(missing.map((x) => x.postId))];
      const batchSize = 50;
      for (let i = 0; i < ids.length; i += batchSize) {
        const chunk = ids.slice(i, i + batchSize);
        const resp = await fetch(`/post.json?api_version=2&tags=id:${chunk.join(',')}`, {
          credentials: 'same-origin',
        });
        if (!resp.ok) continue;
        const data = await resp.json();
        const list = Array.isArray(data) ? data : (data?.posts || []);
        for (const post of list) {
          if (!post?.id || !post?.rating) continue;
          yandeRatingCache.set(Number(post.id), String(post.rating).toLowerCase());
        }
      }
      for (const { card, postId } of missing) {
        const r = yandeRatingCache.get(postId);
        if (r) {
          card.dataset.ydRating = r;
          updated = true;
        }
      }
    } catch (err) {
      console.warn('[Yande.re 分级过滤] 拉取分级信息失败:', err);
    }
    return updated;
  };

  const updateHiddenCountBadge = (isDanbooru, totalCount, hiddenCount) => {
    const badgeId = isDanbooru ? 'yd-db-hidden-stat' : 'yd-classic-hidden-stat';
    let el = document.getElementById(badgeId);
    if (!el) {
      el = document.createElement('span');
      el.id = badgeId;
      el.style.cssText = 'font-size:11px;color:var(--yd-muted,#9ca3af);padding:0 6px;white-space:nowrap;';
      if (isDanbooru) {
        const toolbar = document.getElementById('yd-db-toolbar');
        if (toolbar) toolbar.appendChild(el);
      } else {
        const toolbar = document.getElementById('yd-toolbar');
        if (toolbar) toolbar.appendChild(el);
      }
    }
    if (el) {
      el.textContent = hiddenCount > 0 ? `已隐藏 ${hiddenCount}/${totalCount}` : '';
    }
  };

  const applyClassicRatingFilter = (isDanbooru) => {
    const selector = isDanbooru
      ? 'article.post-preview, .post-preview, .iqdb-result, #iqdb-results article, #iqdb-results li, #post-list-posts > li'
      : '#post-list-posts > li';
    const seenCards = new Set();
    const cards = [];
    document.querySelectorAll(selector).forEach((card) => {
      if (!card || seenCards.has(card)) return;
      if (card.closest('#yd-masonry-overlay, #yd-hover-preview, #yd-settings-panel, #yd-db-preview-settings-panel')) return;
      seenCards.add(card);
      cards.push(card);
    });

    const missingYande = [];
    let hiddenCount = 0;
    for (const card of cards) {
      const ratingMatch = card.dataset?.ydRating || extractDomRating(card);
      if (!ratingMatch) {
        if (!isDanbooru) missingYande.push(card);
        card.style.display = '';
        continue;
      }
      const allowed = isRatingAllowed(ratingMatch, isDanbooru);
      card.style.display = allowed ? '' : 'none';
      if (!allowed) hiddenCount++;
    }

    updateHiddenCountBadge(isDanbooru, cards.length, hiddenCount);

    if (!isDanbooru && missingYande.length && !applyClassicRatingFilter._hydrating) {
      applyClassicRatingFilter._hydrating = true;
      hydrateYandeRatingsIfNeeded(missingYande).then((changed) => {
        applyClassicRatingFilter._hydrating = false;
        if (changed) applyClassicRatingFilter(false);
      });
    }
  };

  const bindRatingFilterControl = (container, isDanbooru, onChange) => {
    if (!container || container.dataset.ydFilterBound === '1') return;
    container.dataset.ydFilterBound = '1';
    const modeBtn = container.querySelector('[data-action="rating-mode"]');
    const itemsWrap = container.querySelector('[data-role="rating-filter-items"]');
    const sync = () => {
      const prefs = loadRatingStates(isDanbooru);
      if (modeBtn) {
        modeBtn.textContent = prefs.mode === 'age' ? '年龄分级' : '原生分级';
      }
      if (itemsWrap) {
        itemsWrap.innerHTML = renderRatingFilterMarkup(prefs.mode, prefs.ageState, prefs.nativeState, isDanbooru);
      }
      applyClassicRatingFilter(isDanbooru);
      if (typeof onChange === 'function') onChange(prefs);
    };
    modeBtn?.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const prefs = loadRatingStates(isDanbooru);
      const nextMode = prefs.mode === 'age' ? 'native' : 'age';
      writeJson(STORAGE_KEYS.ratingMode, nextMode);
      sync();
    });
    itemsWrap?.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const button = e.target.closest('[data-rating-key]');
      if (!button) return;
      const key = button.dataset.ratingKey;
      const prefs = loadRatingStates(isDanbooru);
      if (prefs.mode === 'age') {
        prefs.ageState[key] = !prefs.ageState[key];
      } else {
        prefs.nativeState[key] = !prefs.nativeState[key];
      }
      saveRatingStates(prefs.ageState, prefs.nativeState);
      sync();
    });
    sync();
    return sync;
  };

  const getSiteBadgeHtml = (isDanbooru) => {
    if (isDanbooru) {
      return '<span class="yd-settings-site-icon yd-site-danbooru" title="Danbooru">D</span>';
    }
    const initial = /konachan/i.test(location.hostname) ? 'K' : 'Y';
    return `<span class="yd-settings-site-icon yd-site-yande" title="${location.hostname}">${initial}</span>`;
  };

  const SHARP_DWELL_MS = 600; // 预览图显示后，停留多久才加载大图
  const SHARP_CONCURRENCY = 4; // 大图同时下载数

  class MasonryBrowser {
    constructor() {
      this.posts = [];
      this.seenIds = new Set();
      this.isDanbooru = location.hostname === 'danbooru.donmai.us';
      this.isDanbooruIqdb = this.isDanbooru && location.pathname === '/iqdb_queries';
      this.iqdbLoaded = false;
      this.params = new URLSearchParams(location.search);
      const startPage = Math.max(1, Number(this.params.get('page')) || 1);
      this.params.set('page', String(startPage));
      this.minLoadedPage = startPage;
      this.prevLoading = false;

      const ratingPrefs = loadRatingStates(this.isDanbooru);
      this.ratingMode = ratingPrefs.mode;
      this.ratingAgeState = ratingPrefs.ageState;
      this.ratingNativeState = ratingPrefs.nativeState;
      this.colsCount = Math.max(2, Math.min(12, Number(readJson(STORAGE_KEYS.cols, 5)) || 5));
      this.lightBlur = Boolean(readJson(STORAGE_KEYS.lightBlur, true));

      this.isOpen = false;
      applyClassicRatingFilter(this.isDanbooru);
      this.loading = false;
      this.noMore = false;
      this.activeIndex = -1;
      this.viewerVariantKey = 'sample';

      this.overlay = null;
      this.scrollArea = null;
      this.gridEl = null;
      this.footerEl = null;
      this.statEl = null;
      this.colSelect = null;

      this.lightbox = null;
      this.stageEl = null;
      this.stageImg = null;
      this.zoomScale = 1;
      this.panX = 0;
      this.panY = 0;
      this.dockMeta = null;
      this.dockActions = null;

      this.viewMode = 'normal';
      this.relationGroups = [];
      this.relationFlatPosts = [];
      this.relationPostsMap = new Map();
      this.relationFetching = false;
      this.relationSignature = '';
      this.groupsContainer = null;
      this.viewModeSelect = null;
      this.refreshRelationBtn = null;
      this.lightboxList = null;

      this.observer = null;
      this.dwellObserver = null;
      this.dwellTimers = new WeakMap();
      this.loadObserver = null;
      this.initialized = false;
    }

    getRatingKey(post) {
      const rating = String(post?.rating || '').toLowerCase();
      if (this.isDanbooru) return ['g', 's', 'q', 'e'].includes(rating) ? rating : 'g';
      return ['s', 'q', 'e'].includes(rating) ? rating : 's';
    }

    getRatingGroup(post) {
      const rating = this.getRatingKey(post);
      if (this.isDanbooru) return rating === 'g' ? 'sfw' : 'nsfw';
      return rating === 's' ? 'sfw' : 'nsfw';
    }

    getRatingDisplay(post) {
      const rating = this.getRatingKey(post);
      if (this.ratingMode === 'native') {
        const names = { g: 'G · General', s: 'S · Sensitive', q: 'Q · Questionable', e: 'E · Explicit' };
        return {
          label: names[rating] || rating.toUpperCase(),
          className: rating === 'g' || (!this.isDanbooru && rating === 's') ? 'yd-rating-safe' : rating === 's' || rating === 'q' ? 'yd-rating-mid' : 'yd-rating-adult',
        };
      }
      const group = this.getRatingGroup(post);
      const names = { sfw: 'SFW', nsfw: 'NSFW' };
      return { label: names[group], className: group === 'sfw' ? 'yd-rating-safe' : 'yd-rating-adult' };
    }

    isAllowed(post) {
      if (!post) return false;
      if (this.ratingMode === 'age') {
        return Boolean(this.ratingAgeState[this.getRatingGroup(post)] ?? true);
      }
      const rating = this.getRatingKey(post);
      return Boolean(this.ratingNativeState[rating] ?? true);
    }

    getThumbUrl(post) {
      if (!post) return '';
      if (this.isDanbooru) return post.preview_file_url || post.large_file_url || post.file_url || '';
      return post.preview_url || post.sample_url || post.jpeg_url || post.file_url || '';
    }

    getCardUpgradeUrl(post) {
      if (!post || post._isForeignSite) return '';
      const thumbUrl = this.getThumbUrl(post);
      const sharpUrl = this.isDanbooru
        ? (post.large_file_url || post.preview_file_url || post.file_url || '')
        : (post.sample_url || post.preview_url || post.jpeg_url || post.file_url || '');
      return sharpUrl && sharpUrl !== thumbUrl ? sharpUrl : '';
    }

    getPostVariants(post) {
      if (!post) return [];
      if (this.isDanbooru) {
        return [
          { key: 'sample', label: '样图', url: post.large_file_url || post.preview_file_url || post.file_url, width: post.large_file_width || post.preview_file_width || post.image_width, height: post.large_file_height || post.preview_file_height || post.image_height, size: post.large_file_size || post.preview_file_size || post.file_size },
          { key: 'original', label: '原图', url: post.file_url, width: post.image_width, height: post.image_height, size: post.file_size },
          { key: 'jpeg', label: '预览', url: post.preview_file_url, width: post.preview_file_width, height: post.preview_file_height, size: post.preview_file_size },
        ];
      }
      return [
        { key: 'sample', label: '样图', url: post.sample_url || post.jpeg_url || post.file_url, width: post.sample_width || post.jpeg_width || post.width, height: post.sample_height || post.jpeg_height || post.height, size: post.sample_file_size || post.jpeg_file_size || post.file_size },
        { key: 'original', label: '原图', url: post.file_url, width: post.width, height: post.height, size: post.file_size },
        { key: 'jpeg', label: 'JPEG', url: post.jpeg_url, width: post.jpeg_width, height: post.jpeg_height, size: post.jpeg_file_size },
      ];
    }

    getInitialViewerVariantKey(post) {
      const variants = this.getPostVariants(post);
      const sample = variants.find((v) => v.key === 'sample' && v.url);
      if (sample) return 'sample';
      const jpeg = variants.find((v) => v.key === 'jpeg' && v.url);
      if (jpeg) return 'jpeg';
      const orig = variants.find((v) => v.key === 'original' && v.url);
      return orig ? 'original' : 'sample';
    }

    getViewerUrl(post, key = this.viewerVariantKey) {
      const variants = this.getPostVariants(post);
      const matched = variants.find((v) => v.key === key && v.url);
      if (matched) return matched.url;
      return (variants.find((v) => v.url)?.url) || '';
    }

    clearDwellTimer(img) {
      const timer = this.dwellTimers.get(img);
      if (timer) {
        clearTimeout(timer);
        this.dwellTimers.delete(img);
      }
      // 滚出屏幕、重绘或关闭时：退出排队，并取消未下完的大图
      this.sharpQueue?.delete(img);
      this.sharpActive?.get(img)?.cancel();
    }

    startSharpUpgradeAfterDwell(img, token) {
      // 预览图未就绪时不计时，避免大图抢在预览图前面
      if (!img || !img.isConnected || img.dataset.thumbReady !== '1') return;
      if (!img.getAttribute('data-upgrade-src') || img.dataset.upgradeState === 'done' || img.dataset.upgradeState === 'loading') return;

      this.clearDwellTimer(img);
      const timer = window.setTimeout(() => {
        this.dwellTimers.delete(img);
        if (!this.sharpQueue) this.sharpQueue = new Map();
        this.sharpQueue.set(img, String(token));
        this.pumpSharpQueue();
      }, SHARP_DWELL_MS);

      this.dwellTimers.set(img, timer);
    }

    // 屏幕内是否还有预览图在下载；超过 8 秒的慢图不再让大图等它
    hasPendingPreview() {
      const now = Date.now();
      return [...(this.overlay?.querySelectorAll('img[data-in-view="1"][src]:not([data-thumb-ready])') || [])]
        .some((img) => {
          if (!img.offsetParent) return false;
          if (!img.dataset.waitSince) img.dataset.waitSince = String(now);
          return now - Number(img.dataset.waitSince) < 8000;
        });
    }

    pumpSharpQueue() {
      if (!this.isOpen || !this.sharpQueue?.size) return;
      if (!this.sharpActive) this.sharpActive = new Map();
      if (this.sharpActive.size >= SHARP_CONCURRENCY) return;
      if (this.hasPendingPreview()) {
        if (!this._sharpRetry) {
          this._sharpRetry = window.setTimeout(() => {
            this._sharpRetry = null;
            this.pumpSharpQueue();
          }, 500);
        }
        return;
      }
      for (const [img, token] of this.sharpQueue) {
        if (this.sharpActive.size >= SHARP_CONCURRENCY) break;
        this.sharpQueue.delete(img);
        if (img.isConnected && img.dataset.viewToken === token) this.loadSharp(img);
      }
    }

    // 大图叠在预览图上淡入，结束后交还给原来的 img，卡片里始终只留一张
    fadeInSharp(img, layer, targetUrl) {
      if (!img.isConnected) return;
      layer.alt = '';
      layer.className = 'yd-img-sharp yd-sharp-layer';
      layer.dataset.thumbReady = '1';
      img.parentElement.classList.remove('is-error');
      img.after(layer);
      requestAnimationFrame(() => requestAnimationFrame(() => layer.classList.add('is-in')));
      img.classList.add('yd-img-sharp');
      // 用定时器收尾：屏外卡片不一定触发 transitionend
      window.setTimeout(() => {
        if (!img.isConnected) return;
        img.src = targetUrl;
        const done = () => layer.remove();
        if (typeof img.decode === 'function') img.decode().then(done, done);
        else done();
      }, 650);
    }

    loadSharp(img) {
      const targetUrl = img.getAttribute('data-upgrade-src');
      if (!targetUrl) return;
      img.dataset.upgradeState = 'loading';

      const loader = new Image();
      loader.decoding = 'async';
      let timeout = null;
      const box = img.parentElement;
      box?.classList.add('is-fetching');
      const release = () => {
        box?.classList.remove('is-fetching');
        clearTimeout(timeout);
        loader.onload = loader.onerror = null;
        this.sharpActive.delete(img);
      };
      const cancel = () => {
        release();
        loader.src = '';
        img.dataset.upgradeState = 'aborted';
        queueMicrotask(() => this.pumpSharpQueue());
      };
      // 卡住的请求不能一直占着名额
      timeout = window.setTimeout(cancel, 30000);
      this.sharpActive.set(img, { cancel });

      loader.onload = () => {
        release();
        img.removeAttribute('data-upgrade-src');
        img.dataset.upgradeState = 'done';
        const show = () => this.fadeInSharp(img, loader, targetUrl);
        if (typeof loader.decode === 'function') loader.decode().then(show, show);
        else show();
        this.pumpSharpQueue();
      };
      loader.onerror = () => {
        release();
        img.dataset.upgradeState = 'failed';
        if (img.isConnected) img.classList.add('yd-img-sharp');
        this.pumpSharpQueue();
      };
      loader.src = targetUrl;
    }

    buildDom() {
      if (this.initialized) return;
      this.initialized = true;

      const overlay = document.createElement('div');
      overlay.id = 'yd-masonry-overlay';
      overlay.innerHTML = `
        <div class="yd-topbar">
          <div class="yd-capsule">
            <span class="yd-grip">⋮⋮</span>
            ${getSiteBadgeHtml(this.isDanbooru)}
            <button type="button" class="yd-btn-ghost" data-action="exit">退出浏览</button>
          </div>
          <span class="yd-stat" data-role="stat">0 Posts</span>
          <div class="yd-filter-wrap" data-role="rating-filter">
            <button type="button" class="yd-filter-mode" data-action="rating-mode" title="点击切换年龄分级 / 原生分级">年龄分级</button>
            <div class="yd-filter-items" data-role="rating-filter-items"></div>
          </div>
          <select class="yd-select yd-view-mode-select" data-role="view-mode" aria-label="浏览模式">
            <option value="normal" selected>常规瀑布流</option>
            <option value="parent-child">父子分组</option>
          </select>

          <button type="button" class="yd-btn-ghost" data-action="refresh-relations" title="重新补全并刷新父子投稿分组">刷新父子组</button>
          <select class="yd-select" data-role="cols" aria-label="列数">
            ${[2, 3, 4, 5, 6, 8, 10, 12]
              .map((n) => `<option value="${n}">${n}列</option>`)
              .join('')}
          </select>
          <label class="yd-blur-toggle" title="先加载缩略图，停留后按需加载样图">
            <input type="checkbox" data-role="light-blur">
            <span>模糊加载</span>
          </label>
          <label class="yd-blur-toggle" title="显示/隐藏卡片右下角下载按钮">
            <input type="checkbox" data-role="card-download-toggle">
            <span>卡片下载按钮</span>
          </label>
          <details class="yd-group-settings-menu">
            <summary class="yd-btn-ghost">父子组设置 ▾</summary>
            <div class="yd-group-settings-panel">
              <label><input type="checkbox" data-role="group-auto-expand"> 自动展开</label>
              <label>样式
                <select class="yd-select" data-role="group-style">
                  <option value="vertical">竖列</option>
                  <option value="horizontal">自动成组</option>
                  <option value="coord" selected>坐标系</option>
                </select>
              </label>
            </div>
          </details>
          <span class="yd-spacer"></span>
          <button type="button" class="yd-btn-ghost yd-download-list-btn" data-action="toggle-download-list" title="下载列表">
            <span>下载列表</span>
            <span class="yd-dl-count" data-role="dl-count">0</span>
          </button>
        </div>
        <div class="yd-download-panel" data-role="download-panel" hidden>
          <div class="yd-download-panel-head">
            <span class="yd-download-panel-title">下载列表</span>
            <button type="button" class="yd-btn-ghost" data-action="clear-download-done">清空已完成</button>
            <button type="button" class="yd-btn-ghost" data-action="close-download-panel"></button>
          </div>
          <div class="yd-download-panel-list" data-role="download-list"></div>
        </div>
        <div class="yd-masonry-scroll" data-role="scroll">
          <div class="yd-masonry-grid" data-role="grid"></div>
          <div class="yd-parent-groups" data-role="groups" style="display:none;"></div>
          <div class="yd-load-footer" data-role="footer">向下滚动加载更多</div>
        </div>
        <div class="yd-lightbox" data-role="lightbox">
          <div class="yd-lightbox-panel">
            <div class="yd-stage" data-role="stage">
              <img alt="preview" data-role="stage-img" />
            </div>
            <div class="yd-dock">
              <div class="yd-dock-section" data-role="dock-meta"></div>
              <div class="yd-dock-group" data-role="dock-actions"></div>
            </div>
          </div>
        </div>
      `;
      document.body.appendChild(overlay);

      const actionBarStyle = document.createElement('style');
      actionBarStyle.id = 'yd-lightbox-action-bar-style';
      actionBarStyle.textContent = `
.yd-lightbox-panel { width: min(1140px, 96vw); height: min(88vh, 860px); max-height: 94vh; box-sizing: border-box; }
.yd-dock { width: 100%; box-sizing: border-box; display: flex; flex-direction: column; align-items: stretch; gap: 7px; padding: 8px; overflow: visible; }
.yd-dock-section { display: contents; }
.yd-dock-section-title { display: none; }
.yd-dock-group { display: flex; width: 100%; min-width: 0; }
.yd-dock[data-layout="actions"] { gap: 7px; }
.yd-lightbox-info-line { display: flex; align-items: center; flex-wrap: wrap; gap: 5px 10px; min-height: 20px; padding: 0 2px; color: var(--yd-muted); font-size: 11px; line-height: 1.4; }
.yd-lightbox-info-line span { white-space: nowrap; }
.yd-lightbox-info-line strong { color: var(--yd-text); font-weight: 600; font-variant-numeric: tabular-nums; }
.yd-lightbox-current-spec { display: inline-flex; align-items: center; gap: 5px; color: var(--yd-accent); font-weight: 600; }
.yd-lightbox-current-spec.is-loading::before {
  content: '';
  display: inline-block;
  width: 10px;
  height: 10px;
  flex: 0 0 auto;
  border: 1.8px solid currentColor;
  border-right-color: transparent;
  border-radius: 50%;
  animation: yd-download-spin 0.7s linear infinite;
}
.yd-lightbox-variants { display: flex; flex: 1 1 100%; flex-wrap: wrap; gap: 6px; align-items: center; min-width: 0; }
.yd-size-badge {
  appearance: none;
  border: 1px solid var(--yd-border);
  background: rgba(255, 255, 255, 0.06);
  color: var(--yd-text);
  font: inherit;
  font-size: 11px;
  line-height: 1.35;
  padding: 2px 7px;
  border-radius: 5px;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}
.yd-size-badge:hover,
.yd-size-badge:focus-visible {
  background: rgba(238, 136, 136, 0.16);
  border-color: var(--yd-accent);
  color: var(--yd-accent);
  outline: none;
}
.yd-size-badge.is-active {
  background: rgba(238, 136, 136, 0.24);
  border-color: var(--yd-accent);
  color: #fff;
  font-weight: 600;
}
.yd-action-bar { display: flex; width: 100%; min-width: 0; min-height: 58px; overflow: hidden; border-radius: 9px; background: #fff; }
.yd-action-segment { flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px; padding: 6px 3px; border: 0; border-radius: 0; color: #fff; font: inherit; cursor: pointer; transition: filter .15s ease; }
.yd-action-segment.download { flex-grow: 1.2; }
.yd-action-segment:hover { filter: brightness(1.12); }
.yd-action-segment:disabled { opacity: .65; cursor: wait; }
.yd-action-segment svg { width: 17px; height: 17px; flex: 0 0 auto; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
.yd-action-segment span { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 10px; line-height: 1.2; }
.yd-action-segment.yd-action-site { background: #7953B8; }
.yd-action-segment.yd-action-source { background: #9673CE; }
.yd-action-segment.yd-action-fav { background: #D94C58; }
.yd-action-segment.yd-action-close { flex: .85 1 0; background: #fff; color: #555; border-left: 1px solid #e5e5e5; }
.yd-action-bar.yd-site-yande .yd-action-original { background: #D85B91; }
.yd-action-bar.yd-site-yande .yd-action-jpeg { background: #E36FA2; }
.yd-action-bar.yd-site-yande .yd-action-sample { background: #EC8BB5; }
.yd-action-bar.yd-site-danbooru .yd-action-original { background: #3579C5; }
.yd-action-bar.yd-site-danbooru .yd-action-jpeg { background: #478FD5; }
.yd-action-bar.yd-site-danbooru .yd-action-sample { background: #65A7E2; }
@media (max-width: 560px) {
  .yd-lightbox-panel { padding: 8px; }
  .yd-dock { padding: 6px; }
  .yd-action-bar { min-height: 54px; }
  .yd-action-segment { padding: 5px 1px; gap: 3px; }
  .yd-action-segment svg { width: 16px; height: 16px; }
  .yd-action-segment span { font-size: 9px; }
}
.yd-download-panel {
  position: absolute;
  top: 56px;
  right: 16px;
  z-index: 70;
  width: min(420px, 92vw);
  max-height: 70vh;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  background: rgba(20, 20, 24, 0.96);
  border: 1px solid var(--yd-border, rgba(255,255,255,0.14));
  border-radius: 10px;
  box-shadow: 0 10px 30px rgba(0,0,0,0.45);
  color: var(--yd-text, #eee);
  font-size: 12px;
}
.yd-download-panel[hidden] { display: none; }
.yd-download-panel-head { display: flex; align-items: center; gap: 6px; padding: 8px 10px; border-bottom: 1px solid rgba(255,255,255,0.08); }
.yd-download-panel-title { flex: 1; font-weight: 600; }
.yd-download-panel-list { overflow: auto; padding: 6px; display: flex; flex-direction: column; gap: 4px; }
.yd-download-row { display: flex; align-items: center; gap: 6px; padding: 6px 8px; border-radius: 6px; background: rgba(255,255,255,0.04); }
.yd-download-row-status { flex: 0 0 auto; min-width: 46px; font-size: 11px; opacity: 0.85; }
.yd-download-row-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.yd-download-row-remove { flex: 0 0 auto; width: 22px; height: 22px; padding: 0; border: 0; border-radius: 4px; background: transparent; color: inherit; cursor: pointer; }
.yd-download-row-remove:hover { background: rgba(255,255,255,0.12); }
.yd-download-row.is-done .yd-download-row-status { color: #6bd68a; }
.yd-download-row.is-error .yd-download-row-status { color: #f27a7a; }
.yd-download-row.is-running .yd-download-row-status { color: #ffd166; }
.yd-download-row.is-cancelled .yd-download-row-status { color: #999; }
.yd-download-empty { padding: 12px; text-align: center; opacity: 0.7; }
.yd-dl-count { display: inline-block; min-width: 16px; padding: 0 4px; margin-left: 4px; border-radius: 8px; background: rgba(255,255,255,0.14); font-size: 11px; line-height: 16px; text-align: center; }
.yd-dl-count.is-active { background: var(--yd-accent, #ee8888); color: #fff; }
.yd-card-download-btn { position: absolute; right: 4px; bottom: 4px; z-index: 5; width: 22px; height: 22px; padding: 0; border: 1px solid rgba(255,255,255,0.35); border-radius: 5px; background: rgba(20, 20, 20, 0.55); color: #fff; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; opacity: 0.75; transition: opacity .15s ease, background-color .15s ease; }
.yd-card-download-btn:hover { opacity: 1; background: rgba(20, 20, 20, 0.85); }
.yd-card-download-btn.is-queued { background: rgba(107, 214, 138, 0.85); }
.yd-card-download-btn svg { width: 12px; height: 12px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
.yd-masonry-overlay:not(.yd-show-card-download) .yd-card-download-btn { display: none; }
      `;
      document.head.appendChild(actionBarStyle);

      const masonryGroupStyle = document.createElement('style');
      masonryGroupStyle.id = 'yd-masonry-group-style';
      masonryGroupStyle.textContent = `
.yd-card-role-badge { font-weight: 700; text-shadow: 0 1px 2px rgba(0,0,0,0.45); }
.yd-card-role-badge.is-parent { background: rgba(238, 136, 136, 0.94) !important; color: #fff !important; }
.yd-card-role-badge.is-child { background: rgba(107, 214, 138, 0.92) !important; color: #fff !important; }
.yd-masonry-group-box { --yd-group-color: #ee8888; border: 3px solid var(--yd-group-color) !important; box-shadow: 0 0 0 2px color-mix(in srgb, var(--yd-group-color) 22%, transparent) !important; border-radius: 12px !important; box-sizing: border-box; background: color-mix(in srgb, var(--yd-group-color) 8%, transparent); padding: 6px; position: relative; }
.yd-masonry-group-box.is-grouped-child { border-style: dashed !important; }
.yd-group-children { width: 100%; box-sizing: border-box; }
.yd-group-children > .yd-card { width: 100%; }
.yd-group-children.yd-group-style-vertical { display: flex; flex-direction: column; gap: 4px; margin-top: 4px; }
.yd-group-children.yd-group-style-vertical > .yd-card { width: 100%; }
.yd-group-children.yd-group-style-horizontal { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px; margin-top: 4px; }
.yd-group-children.yd-group-style-horizontal > .yd-card { width: 100%; }
.yd-masonry-grid { position: relative; }
.yd-coord-outline-svg { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; z-index: 4; overflow: visible; }
.yd-coord-outline-path { fill: color-mix(in srgb, var(--yd-group-color) 6%, transparent); stroke: var(--yd-group-color); stroke-width: 3; stroke-linejoin: round; }
.yd-coord-spacer { width: 100%; pointer-events: none; }
.yd-card[data-group-role="parent"] { position: relative; }
.yd-group-settings-menu { position: relative; }
.yd-group-settings-menu > summary { list-style: none; cursor: pointer; user-select: none; }
.yd-group-settings-menu > summary::-webkit-details-marker { display: none; }
.yd-group-settings-menu[open] > summary { background: rgba(255,255,255,0.1); }
.yd-group-settings-panel {
  position: absolute;
  top: 100%;
  left: 0;
  margin-top: 4px;
  z-index: 60;
  min-width: 220px;
  padding: 8px 10px;
  background: rgba(20, 20, 24, 0.96);
  border: 1px solid var(--yd-border, rgba(255,255,255,0.14));
  border-radius: 8px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12px;
  color: var(--yd-text, #eee);
}
.yd-group-settings-panel label { display: flex; align-items: center; gap: 6px; cursor: pointer; }
.yd-group-settings-panel select { flex: 1; }
`;
      document.head.appendChild(masonryGroupStyle);      ['yd-topbar-unified-style','yd-topbar-floating-style','yd-topbar-segmented-style','yd-topbar-final-style','yd-topbar-segmented-v2','yd-unified-style','yd-dl-btn-fx-style','yd-masonry-dl-fx-style','yd-topbar-clean-style'].forEach((id) => {
        const old = document.getElementById(id);
        if (old) old.remove();
      });

      const ydTopbarCleanStyle = document.createElement('style');
      ydTopbarCleanStyle.id = 'yd-topbar-clean-style';
      ydTopbarCleanStyle.textContent = `
/* 卡片下载流光 */
.yd-card { position: relative; }
.yd-card.is-downloading::after,
.yd-card.is-download-progress::after,
.yd-card.is-download-done::after,
.yd-card.is-download-error::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: 8px;
  padding: 4px;
  pointer-events: none;
  z-index: 9;
  -webkit-mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
  -webkit-mask-composite: xor;
  mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
  mask-composite: exclude;
}
.yd-card.is-downloading::after {
  background: linear-gradient(90deg, transparent 0%, #ffd166 25%, #ee8888 50%, #6bd68a 75%, transparent 100%);
  background-size: 260% 100%;
  animation: yd-dl-flow 1.1s linear infinite;
}
@keyframes yd-dl-flow { 0% { background-position: 130% 0; } 100% { background-position: -130% 0; } }
.yd-card.is-download-progress::after {
  background: conic-gradient(#ffd166 0deg, #6bd68a var(--yd-dl-progress-deg, 0deg), rgba(255,255,255,0.12) var(--yd-dl-progress-deg, 0deg), rgba(255,255,255,0.12) 360deg);
}
.yd-card.is-download-done::after {
  background: conic-gradient(#6bd68a 0deg, #6bd68a 360deg);
  animation: yd-dl-fade 1.6s ease-out forwards;
}
.yd-card.is-download-error::after {
  background: conic-gradient(#f27a7a 0deg, #f27a7a 360deg);
  animation: yd-dl-fade 2s ease-out forwards;
}
@keyframes yd-dl-fade { 0%, 55% { opacity: 1; } 100% { opacity: 0; } }

/* ============ 顶部设置栏：参考灯箱操作栏的无缝彩色分段长条 ============ */
#yd-masonry-overlay .yd-topbar {
  position: sticky !important;
  top: 10px !important;
  z-index: 30 !important;
  display: flex !important;
  flex-wrap: nowrap !important;
  align-items: stretch !important;
  gap: 0 !important;
  padding: 0 !important;
  margin: 8px 14px !important;
  height: 32px !important;
  border-radius: 10px !important;
  background: #222227 !important;
  border: 1px solid rgba(238, 136, 136, 0.32) !important;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45) !important;
  overflow: visible !important;
  box-sizing: border-box !important;
  backdrop-filter: none !important;
}
#yd-masonry-overlay .yd-topbar > * {
  height: 32px !important;
  min-height: 32px !important;
  margin: 0 !important;
  padding: 0 10px !important;
  border: 0 !important;
  border-radius: 0 !important;
  background: #2a2a31 !important;
  color: #fff !important;
  display: flex !important;
  align-items: center !important;
  flex: 0 0 auto !important;
  box-sizing: border-box !important;
  font-size: 12px !important;
  position: relative !important;
  outline: none !important;
}
#yd-masonry-overlay .yd-topbar > *:first-child {
  border-radius: 9px 0 0 9px !important;
}
#yd-masonry-overlay .yd-topbar > *:last-child {
  border-radius: 0 9px 9px 0 !important;
}
#yd-masonry-overlay .yd-topbar > * + *::before {
  content: '';
  position: absolute;
  left: 0; top: 8px; bottom: 8px;
  width: 1px;
  background: rgba(255, 255, 255, 0.22);
  pointer-events: none;
  z-index: 2;
}
/* 左端胶囊 */
#yd-masonry-overlay .yd-topbar > .yd-capsule {
  background: #7953B8 !important;
  padding: 0 10px !important;
  gap: 6px !important;
}
#yd-masonry-overlay .yd-topbar > .yd-capsule .yd-grip { color: rgba(255,255,255,0.72) !important; }
#yd-masonry-overlay .yd-topbar > .yd-capsule [data-action="exit"] {
  height: 24px !important;
  padding: 0 10px !important;
  border-radius: 6px !important;
  background: rgba(255, 255, 255, 0.16) !important;
  color: #fff !important;
  border: 0 !important;
  font-size: 12px !important;
}
#yd-masonry-overlay .yd-topbar > .yd-capsule [data-action="exit"]:hover {
  background: rgba(255, 255, 255, 0.28) !important;
}
/* 统计 */
#yd-masonry-overlay .yd-topbar > .yd-stat {
  background: #6A46A3 !important;
  color: #fff !important;
  padding: 0 10px !important;
  white-space: nowrap !important;
}
/* 分级：无缝分段，保留原 S Q E 漂亮色阶 */
#yd-masonry-overlay .yd-topbar > .yd-filter-wrap {
  display: flex !important;
  align-items: stretch !important;
  gap: 0 !important;
  padding: 0 !important;
  height: 32px !important;
  background: transparent !important;
  border: 0 !important;
  border-radius: 0 !important;
  overflow: visible !important;
}
#yd-masonry-overlay .yd-topbar > .yd-filter-wrap .yd-filter-mode {
  height: 32px !important;
  border: 0 !important;
  border-radius: 0 !important;
  background: #D85B91 !important;
  color: #fff !important;
  padding: 0 10px !important;
  font-size: 12px !important;
  font-weight: 700 !important;
}
#yd-masonry-overlay .yd-topbar > .yd-filter-wrap .yd-filter-items {
  display: flex !important;
  gap: 0 !important;
  height: 32px !important;
  padding: 0 !important;
}
#yd-masonry-overlay .yd-topbar > .yd-filter-wrap .yd-filter-item {
  height: 32px !important;
  min-width: 38px !important;
  padding: 0 11px !important;
  border: 0 !important;
  border-radius: 0 !important;
  font-size: 12px !important;
  font-weight: 700 !important;
  box-shadow: inset 1px 0 0 rgba(0,0,0,0.18) !important;
}
#yd-masonry-overlay .yd-topbar .yd-filter-item[data-tone="1"] {
  background: color-mix(in srgb, var(--yd-accent) 14%, var(--yd-surface-elev)) !important;
  color: #fff !important;
}
#yd-masonry-overlay .yd-topbar .yd-filter-item[data-tone="2"] {
  background: color-mix(in srgb, var(--yd-accent) 24%, var(--yd-surface-elev)) !important;
  color: #fff !important;
}
#yd-masonry-overlay .yd-topbar .yd-filter-item[data-tone="3"] {
  background: color-mix(in srgb, var(--yd-accent) 34%, var(--yd-surface-elev)) !important;
  color: #fff !important;
}
#yd-masonry-overlay .yd-topbar .yd-filter-item[data-tone="4"] {
  background: color-mix(in srgb, var(--yd-accent) 44%, var(--yd-surface-elev)) !important;
  color: #fff !important;
}
#yd-masonry-overlay .yd-topbar .yd-filter-item[data-tone="1"].is-active {
  background: color-mix(in srgb, var(--yd-accent) 38%, #18181b) !important;
  color: #fff !important;
}
#yd-masonry-overlay .yd-topbar .yd-filter-item[data-tone="2"].is-active {
  background: color-mix(in srgb, var(--yd-accent) 56%, #18181b) !important;
  color: #fff !important;
}
#yd-masonry-overlay .yd-topbar .yd-filter-item[data-tone="3"].is-active {
  background: color-mix(in srgb, var(--yd-accent) 74%, #18181b) !important;
  color: #fff !important;
}
#yd-masonry-overlay .yd-topbar .yd-filter-item[data-tone="4"].is-active {
  background: var(--yd-accent) !important;
  color: #18181b !important;
}
/* 照灯箱操作栏的粉/紫/红阶梯 */
#yd-masonry-overlay .yd-topbar > [data-role="view-mode"] { background: #7953B8 !important; padding: 0 10px !important; }
#yd-masonry-overlay .yd-topbar > [data-action="refresh-relations"] { background: #8660C2 !important; }
#yd-masonry-overlay .yd-topbar > [data-role="cols"] { background: #9673CE !important; padding: 0 10px !important; }
#yd-masonry-overlay .yd-topbar > .yd-blur-toggle { background: #E36FA2 !important; gap: 5px !important; }
#yd-masonry-overlay .yd-topbar > .yd-blur-toggle + .yd-blur-toggle { background: #D85B91 !important; }
#yd-masonry-overlay .yd-topbar > .yd-group-settings-menu { background: #7953B8 !important; padding: 0 !important; }
#yd-masonry-overlay .yd-topbar > .yd-group-settings-menu > summary {
  height: 32px !important; padding: 0 10px !important; background: transparent !important;
  color: #fff !important; display: flex !important; align-items: center !important; gap: 4px !important;
  border: 0 !important; border-radius: 0 !important; list-style: none !important;
}
#yd-masonry-overlay .yd-topbar > .yd-group-settings-menu > summary::-webkit-details-marker { display: none !important; }
#yd-masonry-overlay .yd-topbar > .yd-group-settings-menu > summary:hover { background: rgba(255,255,255,0.12) !important; }
#yd-masonry-overlay .yd-topbar > .yd-spacer { flex: 1 1 auto !important; background: #222227 !important; padding: 0 !important; }
#yd-masonry-overlay .yd-topbar > .yd-spacer::before { display: none !important; }
#yd-masonry-overlay .yd-topbar > .yd-download-list-btn { background: #D94C58 !important; padding: 0 14px !important; font-weight: 600 !important; }
#yd-masonry-overlay .yd-topbar > .yd-download-list-btn:hover { filter: brightness(1.1) !important; }
#yd-masonry-overlay .yd-topbar select {
  appearance: none !important;
  background: transparent !important;
  color: #fff !important;
  border: 0 !important;
  height: 32px !important;
  font-size: 12px !important;
  padding: 0 10px !important;
  cursor: pointer !important;
}
#yd-masonry-overlay .yd-topbar select option {
  background: #201c24 !important;
  color: #eee !important;
}
#yd-masonry-overlay .yd-topbar input[type="checkbox"] {
  accent-color: #18181b !important;
  margin: 0 4px 0 0 !important;
}
#yd-masonry-overlay .yd-topbar button:hover,
#yd-masonry-overlay .yd-topbar select:hover,
#yd-masonry-overlay .yd-topbar label:hover,
#yd-masonry-overlay .yd-topbar details > summary:hover {
  filter: brightness(1.12) !important;
}
#yd-masonry-overlay .yd-topbar .yd-dl-count {
  background: rgba(0,0,0,0.28) !important;
  color: #fff !important;
  border-radius: 999px !important;
  padding: 0 6px !important;
  margin-left: 4px !important;
  font-size: 11px !important;
}
`;
      document.head.appendChild(ydTopbarCleanStyle);

      this.overlay = overlay;
      this.scrollArea = overlay.querySelector('[data-role="scroll"]');
      this.gridEl = overlay.querySelector('[data-role="grid"]');
      this.groupsContainer = overlay.querySelector('[data-role="groups"]');
      this.footerEl = overlay.querySelector('[data-role="footer"]');
      this.statEl = overlay.querySelector('[data-role="stat"]');
      this.ratingModeBtn = overlay.querySelector('[data-action="rating-mode"]');
      this.ratingFilterItems = overlay.querySelector('[data-role="rating-filter-items"]');
      this.viewModeSelect = overlay.querySelector('[data-role="view-mode"]');
      this.refreshRelationBtn = overlay.querySelector('[data-action="refresh-relations"]');
      this.colSelect = overlay.querySelector('[data-role="cols"]');
      this.lightBlurToggle = overlay.querySelector('[data-role="light-blur"]');
      this.lightBlurToggle.checked = this.lightBlur;
      overlay.classList.toggle('yd-light-blur', this.lightBlur);
      this.lightBlurToggle.addEventListener('change', () => {
        this.lightBlur = this.lightBlurToggle.checked;
        writeJson(STORAGE_KEYS.lightBlur, this.lightBlur);
        this.overlay.classList.toggle('yd-light-blur', this.lightBlur);
      });
      this.lightbox = overlay.querySelector('[data-role="lightbox"]');
      this.stageEl = overlay.querySelector('[data-role="stage"]');
      this.stageImg = overlay.querySelector('[data-role="stage-img"]');
      this.stageImg.addEventListener('dragstart', (e) => e.preventDefault());
      this._viewerLoadToken = 0;
      this._viewerDwellTimer = null;
      this.dockMeta = overlay.querySelector('[data-role="dock-meta"]');
      this.dockActions = overlay.querySelector('[data-role="dock-actions"]');

      this.colSelect.value = String(this.colsCount);
      this.syncFilterButtons();

      overlay.querySelector('[data-action="exit"]').addEventListener('click', () => this.close());
      this.ratingModeBtn.addEventListener('click', () => {
        this.ratingMode = this.ratingMode === 'age' ? 'native' : 'age';
        writeJson(STORAGE_KEYS.ratingMode, this.ratingMode);
        this.syncFilterButtons();
        this.renderGrid();
        if (this.activeIndex >= 0) this.renderLightbox();
      });
      this.ratingFilterItems.addEventListener('click', (event) => {
        const button = event.target.closest('[data-rating-key]');
        if (!button) return;
        const key = button.dataset.ratingKey;
        const state = this.ratingMode === 'age' ? this.ratingAgeState : this.ratingNativeState;
        state[key] = !state[key];
        saveRatingStates(this.ratingAgeState, this.ratingNativeState);
        this.syncFilterButtons();
        this.renderGrid();
      });
      this.viewModeSelect.value = this.viewMode;
      this.viewModeSelect.addEventListener('change', async () => {
        this.viewMode = this.viewModeSelect.value === 'parent-child' ? 'parent-child' : 'normal';
        if (this.viewMode === 'parent-child') {
          await this.ensureParentChildGroups(false);
        }
        this.renderGrid(false);
      });

      this.refreshRelationBtn?.addEventListener('click', async () => {
        await this.ensureParentChildGroups(true);
        this.renderGrid();
      });
      this.colSelect.addEventListener('change', () => {
        this.colsCount = Math.max(2, Math.min(12, Number(this.colSelect.value) || 5));
        writeJson(STORAGE_KEYS.cols, this.colsCount);
        this.renderGrid();
      });

      const cardDownloadToggle = overlay.querySelector('[data-role="card-download-toggle"]');
      const initShowCardDownload = Boolean(readJson(STORAGE_KEYS.showCardDownload, true));
      if (cardDownloadToggle) {
        cardDownloadToggle.checked = initShowCardDownload;
        overlay.classList.toggle('yd-show-card-download', initShowCardDownload);
        cardDownloadToggle.addEventListener('change', () => {
          const v = cardDownloadToggle.checked;
          writeJson(STORAGE_KEYS.showCardDownload, v);
          overlay.classList.toggle('yd-show-card-download', v);
        });
      }
      const groupAutoExpandToggle = overlay.querySelector('[data-role="group-auto-expand"]');
      const initGroupAutoExpand = Boolean(readJson(STORAGE_KEYS.groupAutoExpand, false));
      if (groupAutoExpandToggle) {
        groupAutoExpandToggle.checked = initGroupAutoExpand;
        groupAutoExpandToggle.addEventListener('change', () => {
          const v = groupAutoExpandToggle.checked;
          writeJson(STORAGE_KEYS.groupAutoExpand, v);
          if (this.viewMode !== 'parent-child') this.renderGrid(false);
        });
      }
      const groupStyleSelect = overlay.querySelector('[data-role="group-style"]');
      if (groupStyleSelect) {
        const validStyles = ['vertical', 'horizontal', 'coord'];
        let initGroupStyle = String(readJson(STORAGE_KEYS.groupStyle, 'horizontal') || 'horizontal');
        if (!validStyles.includes(initGroupStyle)) initGroupStyle = 'horizontal';
        groupStyleSelect.value = initGroupStyle;
        groupStyleSelect.addEventListener('change', () => {
          const v = validStyles.includes(groupStyleSelect.value) ? groupStyleSelect.value : 'horizontal';
          writeJson(STORAGE_KEYS.groupStyle, v);
          if (this.viewMode !== 'parent-child') this.renderGrid(false);
        });
      }

      const downloadPanel = overlay.querySelector('[data-role="download-panel"]');
      const downloadList = overlay.querySelector('[data-role="download-list"]');
      const dlCountEl = overlay.querySelector('[data-role="dl-count"]');
      const toggleDlBtn = overlay.querySelector('[data-action="toggle-download-list"]');
      if (toggleDlBtn && downloadPanel) {
        toggleDlBtn.addEventListener('click', () => {
          if (typeof ydDownloadQueue !== 'undefined' && typeof ydDownloadQueue.togglePanel === 'function') {
            ydDownloadQueue.togglePanel();
          } else {
            downloadPanel.hidden = !downloadPanel.hidden;
          }
        });
      }
      downloadPanel?.querySelector('[data-action="close-download-panel"]')?.addEventListener('click', () => {
        downloadPanel.hidden = true;
      });
      downloadPanel?.querySelector('[data-action="clear-download-done"]')?.addEventListener('click', () => {
        if (typeof ydDownloadQueue !== 'undefined') ydDownloadQueue.clearFinished();
      });

      const statusText = { pending: '等待中', running: '下载中', done: '已完成', error: '失败', cancelled: '已取消' };
      const renderDownloadPanel = () => {
        if (!downloadList || !dlCountEl) return;
        const tasks = (typeof ydDownloadQueue !== 'undefined' && ydDownloadQueue.tasks) ? ydDownloadQueue.tasks : [];
        const active = tasks.filter((t) => t.status === 'pending' || t.status === 'running').length;
        dlCountEl.textContent = String(tasks.length);
        dlCountEl.classList.toggle('is-active', active > 0);
        downloadList.innerHTML = '';
        if (!tasks.length) {
          const empty = document.createElement('div');
          empty.className = 'yd-download-empty';
          empty.textContent = '暂无下载任务';
          downloadList.appendChild(empty);
          return;
        }
        for (const task of tasks) {
          const row = document.createElement('div');
          row.className = `yd-download-row is-${task.status}`;
          const statusEl = document.createElement('span');
          statusEl.className = 'yd-download-row-status';
          statusEl.textContent = (task.status === 'running' && typeof task.progress === 'number') ? `${Math.round(task.progress * 100)}%` : (statusText[task.status] || task.status);
          const nameEl = document.createElement('span');
          nameEl.className = 'yd-download-row-name';
          nameEl.textContent = task.label || task.baseName || '';
          nameEl.title = task.baseName || '';
          const removeBtn = document.createElement('button');
          removeBtn.type = 'button';
          removeBtn.className = 'yd-download-row-remove';
          removeBtn.textContent = '';
          removeBtn.title = task.status === 'running' ? '取消' : '移除';
          removeBtn.addEventListener('click', () => {
            if (typeof ydDownloadQueue !== 'undefined') ydDownloadQueue.remove(task.id);
          });
          row.append(statusEl, nameEl, removeBtn);
          downloadList.appendChild(row);
        }
      };
      if (typeof ydDownloadQueue !== 'undefined') {
        ydDownloadQueue.on(() => { renderDownloadPanel(); if (typeof this.syncCardDownloadStates === 'function') this.syncCardDownloadStates(); });
      }
      renderDownloadPanel();

      this.loadObserver = new IntersectionObserver((entries) => {
        if (!this.isOpen || this.loading || this.noMore) return;
        if (entries.some((entry) => entry.isIntersecting)) this.fetchPage(false);
      }, { root: this.scrollArea, rootMargin: '900px 0px' });
      this.loadObserver.observe(this.footerEl);

      this._scrollLoadHandler = () => {
        if (this._scrollLoadRaf) return;
        this._scrollLoadRaf = requestAnimationFrame(() => {
          this._scrollLoadRaf = null;
          if (typeof this.tryLoadMore === 'function') this.tryLoadMore();
        });
      };
      this.scrollArea.addEventListener('scroll', this._scrollLoadHandler, { passive: true });

      const resolveCardIndex = (card, useRelationList) => {
        const rawIdx = Number(card.dataset.postIndex);
        const postId = Number(card.dataset.postId);
        const siteHost = card.dataset.siteHost || '';
        const list = useRelationList ? this.relationFlatPosts : this.posts;
        if (Number.isInteger(rawIdx) && rawIdx >= 0 && rawIdx < list.length) {
          const candidate = list[rawIdx];
          if (!postId || (Number(candidate?.id) === postId && (!siteHost || !candidate?._siteHost || candidate._siteHost === siteHost))) {
            return rawIdx;
          }
        }
        if (postId) {
          const matchedIdx = list.findIndex((item) => (
            Number(item?.id) === postId
            && (!siteHost || !item?._siteHost || item._siteHost === siteHost)
          ));
          if (matchedIdx >= 0) return matchedIdx;
        }
        return Number.isInteger(rawIdx) ? rawIdx : -1;
      };

      const bindCardClick = (container, useRelationList) => {
        container.addEventListener('click', (e) => {
          if (e.detail > 1) return;
          const card = e.target.closest('.yd-card[data-post-index], .yd-card[data-post-id]');
          if (!card || !container.contains(card)) return;
          const targetList = useRelationList ? this.relationFlatPosts : this.posts;
          const resolvedIdx = resolveCardIndex(card, useRelationList);
          if (resolvedIdx < 0 || resolvedIdx >= targetList.length) return;
          const isGroupAnchor = card.dataset.groupRole === 'parent' && card.closest('.yd-masonry-group-box');
          if (isGroupAnchor) {
            if (this._pendingCardClickTimer) clearTimeout(this._pendingCardClickTimer);
            this._pendingCardClickTimer = window.setTimeout(() => {
              this._pendingCardClickTimer = null;
              this.openLightbox(resolvedIdx, targetList);
            }, 500);
          } else {
            this.openLightbox(resolvedIdx, targetList);
          }
        });
        container.addEventListener('dblclick', (e) => {
          const card = e.target.closest('.yd-card[data-group-role="parent"]');
          if (!card || !container.contains(card)) return;
          const box = card.closest('.yd-masonry-group-box');
          if (!box || typeof box._toggleGroupFn !== 'function') return;
          e.preventDefault();
          e.stopPropagation();
          if (this._pendingCardClickTimer) {
            clearTimeout(this._pendingCardClickTimer);
            this._pendingCardClickTimer = null;
          }
          box._toggleGroupFn();
        });
        container.addEventListener('auxclick', (e) => {
          if (e.button !== 1) return;
          const card = e.target.closest('.yd-card[data-post-id]');
          if (!card || !container.contains(card)) return;
          e.preventDefault();
          const targetList = useRelationList ? this.relationFlatPosts : this.posts;
          const resolvedIdx = resolveCardIndex(card, useRelationList);
          const clickedPost = resolvedIdx >= 0 ? targetList[resolvedIdx] : null;
          const showPath = this.getPostPageUrl(clickedPost) || (this.isDanbooru ? `/posts/${encodeURIComponent(card.dataset.postId)}` : `/post/show/${encodeURIComponent(card.dataset.postId)}`);
          window.open(showPath, '_blank', 'noopener,noreferrer');
        });
      };
      bindCardClick(this.gridEl, false);
      bindCardClick(this.groupsContainer, true);

      this.lightbox.addEventListener('click', (e) => {
        if (e.target === this.lightbox) this.closeLightbox();
      });
      this.stageEl.addEventListener('wheel', (e) => {
        e.preventDefault();
        this.zoomLightbox(e.deltaY > 0 ? -0.1 : 0.1, e.clientX, e.clientY);
      }, { passive: false });

      this.stageEl.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || this.zoomScale <= 1) return;
        e.preventDefault();
        this._dragPointerId = e.pointerId;
        this._dragStartX = e.clientX;
        this._dragStartY = e.clientY;
        this._dragOriginX = this.panX;
        this._dragOriginY = this.panY;
        this.stageEl.classList.add('is-dragging');
        this.stageEl.setPointerCapture(e.pointerId);
      });
      this.stageEl.addEventListener('pointermove', (e) => {
        if (this._dragPointerId !== e.pointerId) return;
        this.panX = this._dragOriginX + e.clientX - this._dragStartX;
        this.panY = this._dragOriginY + e.clientY - this._dragStartY;
        this.applyLightboxTransform();
      });
      const endPan = (e) => {
        if (this._dragPointerId !== e.pointerId) return;
        this._dragPointerId = null;
        this.stageEl.classList.remove('is-dragging');
      };
      this.stageEl.addEventListener('pointerup', endPan);
      this.stageEl.addEventListener('pointercancel', endPan);
      this.stageEl.addEventListener('lostpointercapture', endPan);

      window.addEventListener('keydown', (e) => {
        if (!this.isOpen || this.activeIndex < 0) return;
        if (e.key === 'Escape') this.closeLightbox();
        else if (e.key === 'ArrowLeft' || e.key.toLowerCase() === 'a') this.stepLightbox(-1);
        else if (e.key === 'ArrowRight' || e.key.toLowerCase() === 'd') this.stepLightbox(1);
      });

      this.observer = new IntersectionObserver(
        (entries) => {
          for (let i = 0; i < entries.length; i++) {
            const entry = entries[i];
            if (!entry.isIntersecting) continue;
            const img = entry.target;
            const src = img.getAttribute('data-src');
            if (src && !img.getAttribute('src')) {
              img.decoding = 'async';
              img.loading = 'lazy';
              img.fetchPriority = 'auto';
              img.setAttribute('src', src);
              img.removeAttribute('data-src');
            }
            this.observer.unobserve(img);
          }
        },
        { root: this.scrollArea, rootMargin: '250px 0px' }
      );

      this.dwellObserver = new IntersectionObserver(
        (entries) => {
          for (let i = 0; i < entries.length; i++) {
            const entry = entries[i];
            const img = entry.target;
            if (entry.isIntersecting) {
              img.dataset.inView = '1';
              const token = Number(img.dataset.viewToken || 0);
              this.startSharpUpgradeAfterDwell(img, token);
            } else {
              img.dataset.inView = '0';
              this.clearDwellTimer(img);
              if (img.dataset.upgradeState === 'loading') {
                img.dataset.upgradeState = 'aborted';
              }
            }
          }
        },
        { root: this.scrollArea, threshold: 0.15 }
      );

      this._colEls = [];
      this._colRatios = [];
      this._renderedCount = 0;
    }

    updatePrevPageButton() {
      return;
    }

    syncFilterButtons() {
      if (!this.ratingModeBtn || !this.ratingFilterItems) return;
      this.ratingModeBtn.textContent = this.ratingMode === 'age' ? '年龄分级' : '原生分级';
      const items = this.ratingMode === 'age'
        ? [{ key: 'sfw', label: 'SFW' }, { key: 'nsfw', label: 'NSFW' }]
        : (this.isDanbooru
          ? [{ key: 'g', label: 'G' }, { key: 's', label: 'S' }, { key: 'q', label: 'Q' }, { key: 'e', label: 'E' }]
          : [{ key: 's', label: 'S' }, { key: 'q', label: 'Q' }, { key: 'e', label: 'E' }]);
      const state = this.ratingMode === 'age' ? this.ratingAgeState : this.ratingNativeState;
      this.ratingFilterItems.innerHTML = items.map(({ key, label }, index) => {
        const tone = items.length === 2 ? (index === 0 ? 1 : 4) : (index + 1);
        return `<button type="button" class="yd-filter-item ${state[key] ? 'is-active' : ''}" data-rating-key="${key}" data-tone="${tone}" aria-pressed="${Boolean(state[key])}">${label}</button>`;
      }).join('');
    }

    async open() {
      this.buildDom();
      const savedMode = this.viewMode === 'parent-child' ? 'parent-child' : 'normal';
      this.viewMode = savedMode;
      if (this.viewModeSelect) this.viewModeSelect.value = savedMode;
      if (this.refreshRelationBtn) this.refreshRelationBtn.style.display = '';
      const prefs = loadRatingStates(this.isDanbooru);
      this.ratingMode = prefs.mode;
      this.ratingAgeState = { ...prefs.ageState };
      this.ratingNativeState = { ...prefs.nativeState };
      this.syncFilterButtons();
      this.isOpen = true;
      document.body.classList.add('yd-browse-lock');
      this.overlay.classList.add('is-open');
      const curP = Math.max(1, Number(this.params.get('page')) || 1);
      if (this.posts.length === 0) {
        this.minLoadedPage = curP;
        await this.fetchPage(true);
      }
      this.updatePrevPageButton();
      if (this.viewMode === 'parent-child') {
        await this.ensureParentChildGroups(false);
      }
      this.renderGrid(false);
      if (this.loadObserver && this.footerEl) {
        this.loadObserver.unobserve(this.footerEl);
        this.loadObserver.observe(this.footerEl);
      }
    }

    close() {
      this.closeLightbox();
      applyClassicRatingFilter(this.isDanbooru);
      const classicWrap = document.querySelector('[data-role="classic-rating-filter"]');
      if (classicWrap) {
        const prefs = loadRatingStates(this.isDanbooru);
        const modeBtn = classicWrap.querySelector('[data-action="rating-mode"]');
        const itemsWrap = classicWrap.querySelector('[data-role="rating-filter-items"]');
        if (modeBtn) modeBtn.textContent = prefs.mode === 'age' ? '年龄分级' : '原生分级';
        if (itemsWrap) itemsWrap.innerHTML = renderRatingFilterMarkup(prefs.mode, prefs.ageState, prefs.nativeState, this.isDanbooru);
      }
      this.isOpen = false;
      if (this.dwellObserver) {
        this.gridEl?.querySelectorAll('img').forEach((img) => {
          this.clearDwellTimer(img);
          this.dwellObserver.unobserve(img);
        });
      }
      document.body.classList.remove('yd-browse-lock');
      this.overlay.classList.remove('is-open');
    }

    getPostPageUrl(post) {
      return resolvePostPageUrl(post, this.isDanbooru);
    }

    getPostUniqueKey(post) {
      const meta = inferPostSiteMetaFromCard(null, this.isDanbooru);
      const host = post?._siteHost || meta.siteHost || location.hostname;
      return `${host}#${post?.id ?? ''}`;
    }

    extractDomFallbackPosts() {
      const results = [];
      const seenKeys = new Set();
      const isSimilarPage = /similar|iqdb/i.test(location.pathname);

      const pushCardItem = (card, rawId) => {
        const img = card.querySelector('a.thumb img, img.preview, img') || (card.tagName === 'IMG' ? card : null);
        const thumb = img?.currentSrc || img?.src || img?.getAttribute('data-src') || '';
        const siteMeta = inferPostSiteMetaFromCard(card, this.isDanbooru);
        const id = Number(rawId) || Number((siteMeta.postUrl.match(/\/(?:post\/show|posts)\/(\d+)/)?.[1])) || (results.length + 1);
        const uniqueKey = `${siteMeta.siteHost || location.hostname}#${id}`;
        if (seenKeys.has(uniqueKey) || this.seenIds.has(uniqueKey) || (!siteMeta.isForeignSite && this.seenIds.has(id))) return;
        seenKeys.add(uniqueKey);

        const directHref = card.querySelector('a.directlink')?.getAttribute('href') || '';
        const resMatch = (card.querySelector('.directlink-res')?.textContent || '').match(/(\d+)\s*[x×]\s*(\d+)/i);
        const rating = extractDomRating(card) || (siteMeta.isDanbooru ? 'g' : 's');

        results.push({
          id,
          _uniqueKey: uniqueKey,
          _postUrl: siteMeta.postUrl,
          _siteHost: siteMeta.siteHost,
          _siteOrigin: siteMeta.siteOrigin,
          _isForeignSite: siteMeta.isForeignSite,
          _isDanbooru: siteMeta.isDanbooru,
          width: resMatch ? Number(resMatch[1]) : (Number(img?.getAttribute('width')) || 300),
          height: resMatch ? Number(resMatch[2]) : (Number(img?.getAttribute('height')) || 400),
          rating,
          preview_url: thumb,
          preview_file_url: thumb,
          sample_url: thumb,
          large_file_url: siteMeta.isForeignSite ? thumb : (directHref || thumb),
          jpeg_url: siteMeta.isForeignSite ? thumb : (directHref || thumb),
          file_url: siteMeta.isForeignSite ? thumb : (directHref || thumb),
        });
      };

      if (this.isDanbooru) {
        const cards = document.querySelectorAll('article.post-preview, .post-preview, .iqdb-result, #iqdb-results article, #iqdb-results li');
        cards.forEach((card) => {
          const id = getDanbooruPostId(card);
          if (id || isSimilarPage) pushCardItem(card, id);
        });
        return results;
      }

      const selectors = isSimilarPage
        ? '.similar-result, .similar-posts li, #similar-posts li, #post-list-posts > li, #post-list-posts li'
        : '#post-list-posts > li';
      const items = document.querySelectorAll(selectors);
      items.forEach((li) => {
        if (li.querySelector('li, .similar-result, .post-preview')) return;
        const id = getYandePostIdFromCard(li) || getDanbooruPostId(li);
        if (id || isSimilarPage) pushCardItem(li, id);
      });
      return results;
    }

    async fetchPage(isInitial) {
      if (this.loading || this.noMore) return;
      this.loading = true;
      this.footerEl.textContent = '正在加载中...';

      const isSimilarPage = /similar|iqdb/i.test(location.pathname);
      const page = Math.max(1, Number(this.params.get('page')) || 1);
      this.params.set('page', String(page));
      if (!this.params.get('tags')) {
        const inputVal = (document.querySelector('#tags, input[name="tags"]')?.value || '').trim();
        if (inputVal) this.params.set('tags', inputVal);
      }

      try {
        let list;
        if (isSimilarPage) {
          if (this.iqdbLoaded) {
            this.noMore = true;
            this.footerEl.textContent = '已显示当前相似图结果';
            return;
          }
          this.iqdbLoaded = true;
          this.footerEl.textContent = '正在整理相似图结果…';
          const domItems = this.extractDomFallbackPosts();
          if (this.isDanbooru) {
            list = await Promise.all(domItems.map(async (item) => {
              if (item._isForeignSite || !item.id) return item;
              const full = await fetchDanbooruPost(item.id).catch(() => null);
              if (!full) return item;
              return {
                ...full,
                _postUrl: item._postUrl || `${location.origin}/posts/${full.id}`,
                _siteHost: item._siteHost,
                _siteOrigin: item._siteOrigin,
                _isDanbooru: true,
              };
            }));
          } else {
            list = domItems;
          }
          this.noMore = true;
        } else {
          const apiParams = new URLSearchParams();
          if (this.isDanbooru) {
            const tags = this.params.get('tags');
            if (tags) apiParams.set('tags', tags);
            apiParams.set('limit', '100');
            apiParams.set('page', String(page));
          } else {
            for (const [key, value] of this.params.entries()) {
              if (key === 'commit') continue;
              apiParams.append(key, value);
            }
            if (!apiParams.has('api_version')) apiParams.set('api_version', '2');
          }
          let apiPath = this.isDanbooru ? '/posts.json' : `${location.pathname.replace(/\/post(?:\/index)?$/i, '/post').replace(/\/+$/, '') || '/post'}.json`;
          if (!this.isDanbooru && /^\/post(?:\/index)?$/i.test(location.pathname)) {
            apiPath = '/post.json';
          }
          const apiUrl = `${location.origin}${apiPath}?${apiParams.toString()}`;
          let res = await fetch(apiUrl, { credentials: 'same-origin' });
          if (!res.ok && !this.isDanbooru && apiPath !== '/post.json') {
            res = await fetch(`${location.origin}/post.json?${apiParams.toString()}`, { credentials: 'same-origin' });
          }
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const payload = await res.json();
          list = Array.isArray(payload) ? payload : (Array.isArray(payload?.posts) ? payload.posts : []);
        }

        if ((!Array.isArray(list) || list.length === 0) && isInitial && this.posts.length === 0) {
          const domFallback = this.extractDomFallbackPosts();
          if (domFallback.length > 0) {
            list = domFallback;
            this.noMore = true;
          }
        }

        let added = 0;
        if (Array.isArray(list) && list.length > 0) {
          if (!isInitial && !isSimilarPage) {
            history.replaceState('', '', `${location.pathname}?${this.params.toString()}`);
          }
          this.footerEl.textContent = '正在补全父子组…';
          const missing = await this.fetchMissingChildren(list);
          // 子投稿紧跟父投稿入列，同一批内即可成组
          const queue = list.flatMap((p) => [p, ...(missing.get(Number(p?.id)) || [])]);
          for (let i = 0; i < queue.length; i++) {
            const item = queue[i];
            if (!item || typeof item !== 'object') continue;
            const uniqueKey = item._uniqueKey || `${item._siteHost || location.hostname}#${item.id}`;
            if (this.seenIds.has(uniqueKey) || (!item._isForeignSite && this.seenIds.has(item.id))) continue;
            this.seenIds.add(uniqueKey);
            this.seenIds.add(item.id);
            this.posts.push(item);
            added++;
          }
          this.params.set('page', String(page + 1));
          this.footerEl.textContent = (!this.noMore && added > 0) ? '继续滚动以加载更多' : '没有更多内容';
          this.footerEl.onclick = null;
          this.footerEl.style.cursor = '';
          if (added === 0) this.noMore = true;
          if (this.viewMode === 'parent-child') {
            await this.ensureParentChildGroups(false);
          }
          if (this.isOpen) this.renderGrid(true);
        } else {
          this.noMore = true;
          this.footerEl.textContent = '没有更多内容';
          this.footerEl.onclick = null;
          this.footerEl.style.cursor = '';
        }
      } catch (err) {
        if (isInitial && this.posts.length === 0) {
          const domFallback = this.extractDomFallbackPosts();
          if (domFallback.length > 0) {
            for (const item of domFallback) {
              const uniqueKey = item._uniqueKey || `${item._siteHost || location.hostname}#${item.id}`;
              if (!this.seenIds.has(uniqueKey)) {
                this.seenIds.add(uniqueKey);
                this.seenIds.add(item.id);
                this.posts.push(item);
              }
            }
            this.noMore = true;
            this.footerEl.textContent = '已显示当前页面搜索结果';
            this.renderGrid(true);
            return;
          }
        }
        console.warn('[Yande.re 中文增强·高性能瀑布流] 加载失败:', err);
        this.footerEl.textContent = '加载失败，点击重试';
        this.footerEl.style.cursor = 'pointer';
        this.footerEl.onclick = () => {
          this.footerEl.onclick = null;
          this.footerEl.style.cursor = '';
          this.fetchPage(false);
        };
      } finally {
        this.loading = false;
        this.updatePrevPageButton();
        if (this.isOpen && !this.noMore) {
          requestAnimationFrame(() => {
            if (typeof this.tryLoadMore === 'function') this.tryLoadMore();
          });
        }
      }
    }

    async fetchMissingChildren(list) {
      const covered = new Set([...this.posts, ...list].map((p) => Number(p?.parent_id) || 0));
      const pending = list.filter((p) => p && p.has_children && !p.parent_id && !p._isForeignSite
        && !covered.has(Number(p.id))
        && !this.seenIds.has(p.id));
      const found = new Map();

      const fetchOne = async (pid) => {
        const base = this.isDanbooru
          ? `/posts.json?limit=100&tags=parent:${pid}`
          : `/post.json?api_version=2&limit=100&tags=parent:${pid}`;
        const urls = this.isDanbooru ? [base] : [base, `${base}+show_hidden:1`];
        for (const url of urls) {
          try {
            const resp = await fetch(url, { credentials: 'same-origin', signal: AbortSignal.timeout(8000) });
            if (!resp.ok) continue;
            const data = await resp.json();
            // 查询结果含父投稿本身，只取子投稿
            const children = (Array.isArray(data) ? data : (data?.posts || []))
              .filter((c) => Number(c?.parent_id) === pid);
            if (children.length) {
              found.set(pid, children.sort((a, b) => Number(a.id) - Number(b.id)));
              return;
            }
          } catch (error) {
            console.warn('[瀑布流] 拉取子投稿失败：', pid, error);
          }
        }
      };

      // 限制并发，避免触发站点限流
      let next = 0;
      const worker = async () => {
        while (next < pending.length) await fetchOne(Number(pending[next++].id));
      };
      await Promise.all(Array.from({ length: Math.min(4, pending.length) }, worker));
      return found;
    }

    tryLoadMore() {
      if (!this.isOpen || this.loading || this.noMore) return;
      if (!this.scrollArea) return;
      const scrollRect = this.scrollArea.getBoundingClientRect();
      const threshold = scrollRect.bottom + 900;
      let cols;
      if (this.viewMode === 'parent-child') {
        cols = this.groupsContainer ? this.groupsContainer.querySelectorAll('.yd-masonry-col') : [];
      } else {
        cols = this._colEls || [];
      }
      let hasAnyCol = false;
      for (const col of cols) {
        if (col && col.firstElementChild) { hasAnyCol = true; break; }
      }
      if (!hasAnyCol) return;
      for (const col of cols) {
        if (!col || !col.firstElementChild) continue;
        if (col.getBoundingClientRect().bottom <= threshold) {
          this.fetchPage(false);
          return;
        }
      }
    }

    tryLoadPrev() {
      return;
    }

    async fetchPrevPage() {
      return;
    }

    ensureColumns(safeColsCount) {
      if (this._colEls && this._colEls.length === safeColsCount) return false;
      this._colEls = [];
      this._colRatios = [];
      this.gridEl.innerHTML = '';
      for (let c = 0; c < safeColsCount; c++) {
        const colEl = document.createElement('div');
        colEl.className = 'yd-masonry-col';
        this.gridEl.appendChild(colEl);
        this._colEls.push(colEl);
        this._colRatios.push(0);
      }
      return true;
    }

    async fetchPostsByIds(ids) {
      const uniqueIds = [...new Set((ids || []).map((n) => Number(n)).filter((n) => n > 0 && !this.relationPostsMap.has(n)))];
      if (!uniqueIds.length) return;
      if (this.isDanbooru) {
        for (let i = 0; i < uniqueIds.length; i += 50) {
          const chunk = uniqueIds.slice(i, i + 50);
          try {
            const resp = await fetch(`/posts.json?tags=id:${chunk.join(',')}&limit=100`, { credentials: 'same-origin' });
            if (!resp.ok) continue;
            const list = await resp.json();
            if (Array.isArray(list)) {
              for (const item of list) {
                if (item && item.id) this.relationPostsMap.set(Number(item.id), { ...item });
              }
            }
          } catch (_) {}
        }
        return;
      }
      for (const singleId of uniqueIds) {
        if (this.relationPostsMap.has(singleId)) continue;
        try {
          const resp = await fetch(`/post.json?api_version=2&tags=id:${singleId}&limit=10`, { credentials: 'same-origin' });
          if (!resp.ok) continue;
          const data = await resp.json();
          const list = Array.isArray(data) ? data : (data?.posts || []);
          for (const item of list) {
            if (item && item.id) this.relationPostsMap.set(Number(item.id), { ...item });
          }
        } catch (_) {}
      }
    }

    async fetchChildrenByParentIds(parentIds) {
      const uniqueParents = [...new Set((parentIds || []).map((n) => Number(n)).filter((n) => n > 0))];
      for (const pid of uniqueParents) {
        try {
          const queries = this.isDanbooru
            ? [`/posts.json?tags=parent:${pid}&limit=100`]
            : [
                `/post.json?api_version=2&tags=parent:${pid}&limit=100`,
                `/post.json?api_version=2&tags=parent:${pid}+show_hidden:1&limit=100`,
              ];
          for (const url of queries) {
            const resp = await fetch(url, { credentials: 'same-origin' });
            if (!resp.ok) continue;
            const data = await resp.json();
            const list = Array.isArray(data) ? data : (data?.posts || []);
            if (Array.isArray(list) && list.length > 0) {
              for (const item of list) {
                if (item && item.id && !this.relationPostsMap.has(Number(item.id))) {
                  this.relationPostsMap.set(Number(item.id), { ...item });
                }
              }
            }
          }
        } catch (_) {}
      }
    }

    buildRelationGroupsFromMap() {
      const allPosts = [...this.relationPostsMap.values()];
      const parentToChildren = new Map();
      const candidateRoots = new Set();

      for (const post of allPosts) {
        if (!post || !post.id) continue;
        const id = Number(post.id);
        const pid = Number(post.parent_id) || 0;
        const hasChildren = Boolean(post.has_children);
        if (pid > 0) {
          candidateRoots.add(pid);
          if (!parentToChildren.has(pid)) parentToChildren.set(pid, new Set());
          parentToChildren.get(pid).add(id);
        } else if (hasChildren) {
          candidateRoots.add(id);
        }
      }

      const sortedRoots = [...candidateRoots].sort((a, b) => b - a);
      const groups = [];
      const flat = [];

      for (const rootId of sortedRoots) {
        const sourceRoot = this.relationPostsMap.get(rootId);
        const rootPost = sourceRoot
          ? { ...sourceRoot }
          : {
              id: rootId,
              parent_id: null,
              has_children: true,
              width: 1,
              height: 1,
              rating: 's',
              _missingParent: true,
            };
        const childIds = [...(parentToChildren.get(rootId) || [])].filter((cid) => cid !== rootId).sort((a, b) => a - b);
        const childPosts = childIds
          .map((cid) => {
            const found = this.relationPostsMap.get(cid);
            return found ? { ...found } : null;
          })
          .filter(Boolean);
        if (!rootPost._missingParent || childPosts.length > 0) {
          const members = [];
          if (!rootPost._missingParent) {
            rootPost._relationRole = 'parent';
            rootPost._relationRootId = rootId;
            members.push(rootPost);
          }
          for (const cp of childPosts) {
            cp._relationRole = 'child';
            cp._relationRootId = rootId;
            members.push(cp);
          }
          if (members.length >= 2 || (!rootPost._missingParent && (rootPost.has_children || Number(rootPost.parent_id) > 0))) {
            groups.push({
              rootId,
              rootPost,
              childPosts,
              members,
            });
            for (const m of members) {
              m._flatIndex = flat.length;
              flat.push(m);
            }
          }
        }
      }

      this.relationGroups = groups;
      this.relationFlatPosts = flat;
    }

    async ensureParentChildGroups(force = false) {
      if (!force && this.viewMode !== 'parent-child') return;
      const seedIds = [...this._relationSeedIds || []];
      const existingGroupIds = this.relationGroups.flatMap((g) => (g.members || []).map((m) => m?.id)).filter(Boolean);
      const sourcePosts = this.posts.length > 0
        ? this.posts
        : [...this.relationPostsMap.values()];
      const sig = [
        ...sourcePosts.map((p) => p?.id).filter(Boolean),
        ...seedIds,
      ].join(',');
      if (!force && sig === this.relationSignature && this.relationGroups.length > 0) return;
      if (this.relationFetching) return;
      this.relationFetching = true;
      if (this.refreshRelationBtn) {
        this.refreshRelationBtn.disabled = true;
        this.refreshRelationBtn.textContent = '刷新中…';
      }
      try {
        const preservedSeeds = force
          ? [...new Set([...seedIds, ...existingGroupIds, ...[...this.relationPostsMap.keys()].filter((id) => !this.posts.some((p) => Number(p?.id) === Number(id)))])]
          : [];
        if (force) {
          this.relationPostsMap.clear();
          this.relationSignature = '';
        }
        for (const p of this.posts) {
          if (p && p.id) this.relationPostsMap.set(Number(p.id), { ...p });
        }
        if (preservedSeeds.length > 0) {
          await this.fetchPostsByIds(preservedSeeds);
        }
        const neededParentIds = new Set();
        const neededChildParentIds = new Set(preservedSeeds);
        for (const p of this.relationPostsMap.values()) {
          const pid = Number(p?.parent_id) || 0;
          if (pid > 0) {
            neededParentIds.add(pid);
            neededChildParentIds.add(pid);
          }
          if (p?.has_children && p?.id) {
            neededChildParentIds.add(Number(p.id));
          }
        }
        await this.fetchPostsByIds([...neededParentIds]);
        for (const p of [...this.relationPostsMap.values()]) {
          const pid = Number(p?.parent_id) || 0;
          if (pid > 0) neededChildParentIds.add(pid);
        }
        await this.fetchChildrenByParentIds([...neededChildParentIds]);
        this.buildRelationGroupsFromMap();
        if (this.viewMode === 'parent-child') {
          for (const g of this.relationGroups) {
            const parentMembers = g.members.filter((m) => m._relationRole === 'parent');
            const childMembers = g.members.filter((m) => m._relationRole !== 'parent').sort((a, b) => Number(a.id) - Number(b.id));
            g.childPosts = childMembers;
            g.members = [...parentMembers, ...childMembers];
            g.members.forEach((m, idx) => { m._flatIndex = idx; });
          }
          this.relationFlatPosts = this.relationGroups.flatMap((g) => g.members);
        }
        this.relationSignature = sig;
      } finally {
        this.relationFetching = false;
        if (this.refreshRelationBtn) {
          this.refreshRelationBtn.disabled = false;
          this.refreshRelationBtn.textContent = '刷新父子组';
        }
      }
    }

    createCardElement(post, index, options = {}) {
      const w = Number(post.width) || 1;
      const h = Number(post.height) || 1;
      const aspect = w / h;

      const card = document.createElement('div');
      card.className = 'yd-card';
      if (options.isParent) card.classList.add('is-parent-post');
      card.dataset.postIndex = String(index);
      card.dataset.postId = String(post.id);
      if (post._siteHost) card.dataset.siteHost = String(post._siteHost);

      const box = document.createElement('div');
      box.className = 'yd-card-box';
      box.style.aspectRatio = String(aspect);

      if (this.isAllowed(post)) {
        const img = document.createElement('img');
        img.alt = `Post ${post.id}`;
        img.decoding = 'async';
        img.loading = 'lazy';
        img.fetchPriority = 'auto'; // 屏幕内的图片由浏览器自动提高优先级
        img.dataset.viewToken = String(index + 1);
        img.dataset.upgradeState = 'idle';

        const thumbUrl = this.getThumbUrl(post);
        const upgradeUrl = this.getCardUpgradeUrl(post);
        if (thumbUrl) img.setAttribute('data-src', thumbUrl);
        if (upgradeUrl) img.setAttribute('data-upgrade-src', upgradeUrl);

        // 第一段：预览图到达前显示加载动画
        box.classList.add(thumbUrl ? 'is-loading' : 'is-error');

        img.addEventListener('load', () => {
          // 第二段：显示预览图
          img.dataset.thumbReady = '1';
          box.classList.remove('is-loading');
          this.pumpSharpQueue();
          if (!img.getAttribute('data-upgrade-src')) {
            requestAnimationFrame(() => {
              if (img.isConnected) img.classList.add('yd-img-sharp');
            });
          } else if (img.dataset.inView === '1') {
            this.startSharpUpgradeAfterDwell(img, Number(img.dataset.viewToken || 0));
          }
        }, { once: true });

        img.addEventListener('error', () => {
          this.clearDwellTimer(img);
          box.classList.remove('is-loading');
          box.classList.add('is-error');
          // 预览图失败时仍尝试大图
          img.dataset.thumbReady = '1';
          this.pumpSharpQueue();
          if (img.dataset.inView === '1') this.startSharpUpgradeAfterDwell(img, Number(img.dataset.viewToken || 0));
        }, { once: true });

        box.appendChild(img);
        if (this.observer) this.observer.observe(img);
        if (this.dwellObserver) this.dwellObserver.observe(img);
      } else {
        const blocked = document.createElement('div');
        blocked.className = 'yd-card-blocked';
        blocked.textContent = String(post.rating || '?').toUpperCase();
        box.appendChild(blocked);
      }

      if (options.badgeText) {
        const topRightBadge = document.createElement('span');
        topRightBadge.className = `yd-card-role-badge ${options.isParent ? 'is-parent' : 'is-child'}`;
        topRightBadge.textContent = options.badgeText;
        box.appendChild(topRightBadge);
      }

      if (box.style) box.style.position = 'relative';
      const dlBtn = document.createElement('button');
      dlBtn.type = 'button';
      dlBtn.dataset.postId = String(post.id);
      dlBtn.className = 'yd-card-download-btn';
      dlBtn.title = '加入下载列表';
      dlBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5M12 15V3"/></svg>';
      dlBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        e.preventDefault();
        this.queueCardDownload(post, dlBtn);
      });
      dlBtn.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        e.preventDefault();
      });
      box.appendChild(dlBtn);
      card.appendChild(box);

      if (options.footnote) {
        const foot = document.createElement('div');
        foot.className = 'yd-card-footnote';
        const roleSpan = document.createElement('span');
        roleSpan.className = `yd-card-footnote-role ${options.isParent ? 'is-parent' : 'is-child'}`;
        roleSpan.textContent = options.footnote;
        const dimsSpan = document.createElement('span');
        dimsSpan.className = 'yd-card-footnote-dims';
        dimsSpan.textContent = (Number(post.width) > 0 && Number(post.height) > 0) ? `${post.width}×${post.height}` : `#${post.id}`;
        foot.append(roleSpan, dimsSpan);
        card.appendChild(foot);
      }

      if (this.isDanbooru && !post._isForeignSite) {
        const actions = document.createElement('div');
        actions.className = 'yd-db-masonry-card-tools';
        actions.append(
          makeDanbooruButton('大图', post.id, 'large'),
          makeDanbooruButton('原图', post.id, 'original', true),
        );
        card.appendChild(actions);
      }
      return { card, heightRatio: h / w };
    }

    renderRelationGroups() {
      if (!this.groupsContainer) return;
      if (this.observer) this.observer.disconnect();
      if (this.dwellObserver) this.dwellObserver.disconnect();
      this.groupsContainer.querySelectorAll('img').forEach((img) => this.clearDwellTimer(img));
      this.groupsContainer.innerHTML = '';

      this.statEl.textContent = `${this.relationGroups.length} 组  ${this.relationFlatPosts.length} Posts`;

      if (!this.relationGroups.length) {
        const empty = document.createElement('div');
        empty.className = 'yd-parent-empty';
        empty.textContent = '当前已加载作品中未发现父子投稿关联，可继续向下滚动加载更多。';
        this.groupsContainer.appendChild(empty);
        if (this.footerEl) this.footerEl.textContent = this.noMore ? '没有更多内容' : '继续滚动以加载更多作品并检测父子关系';
        return;
      }

      const maxCols = Math.max(2, Math.min(12, Number(this.colsCount) || 5));

      for (const group of this.relationGroups) {
        const groupEl = document.createElement('section');
        groupEl.className = 'yd-parent-group';

        const hasRoot = !group.rootPost?._missingParent;
        const childCount = group.childPosts.length;
        const totalCount = group.members.length;

        const head = document.createElement('div');
        head.className = 'yd-parent-group-head';
        head.innerHTML = `
          <span class="yd-parent-group-title">父子组 #${group.rootId}</span>
          <span class="yd-parent-group-meta">${hasRoot ? '1 父投稿' : '父投稿未拉取'}  ${childCount} 子投稿  共 ${totalCount} 张</span>
        `;

        const actions = document.createElement('div');
        actions.className = 'yd-parent-group-actions';

        const openParentBtn = document.createElement('button');
        openParentBtn.type = 'button';
        openParentBtn.className = 'yd-btn-ghost';
        openParentBtn.textContent = `打开父 #${group.rootId}`;
        openParentBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          const showPath = this.getPostPageUrl(group.rootPost) || (this.isDanbooru ? `/posts/${group.rootId}` : `/post/show/${group.rootId}`);
          window.open(showPath, '_blank', 'noopener,noreferrer');
        });

        const toggleBtn = document.createElement('button');
        toggleBtn.type = 'button';
        toggleBtn.className = 'yd-btn-ghost';
        toggleBtn.textContent = '折叠';
        toggleBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          const collapsed = groupEl.classList.toggle('is-collapsed');
          toggleBtn.textContent = collapsed ? '展开' : '折叠';
        });

        actions.append(openParentBtn, toggleBtn);
        head.appendChild(actions);
        groupEl.appendChild(head);

        const groupColsCount = Math.max(1, Math.min(maxCols, totalCount));
        const grid = document.createElement('div');
        grid.className = 'yd-parent-group-grid';
        const colEls = [];
        const colRatios = [];
        for (let c = 0; c < groupColsCount; c++) {
          const col = document.createElement('div');
          col.className = 'yd-masonry-col';
          grid.appendChild(col);
          colEls.push(col);
          colRatios.push(0);
        }

        const orderedMembers = [
          ...group.members.filter((m) => m._relationRole === 'parent'),
          ...group.members.filter((m) => m._relationRole !== 'parent').sort((a, b) => Number(a.id) - Number(b.id)),
        ];
        orderedMembers.forEach((member, mIdx) => {
          const isParent = member._relationRole === 'parent';
          const badgeText = isParent ? '父' : '子';
          const footnote = isParent
            ? `父投稿 #${member.id}`
            : `子投稿 #${member.id}  父 #${member._relationRootId}`;
          const flatIdx = this.relationFlatPosts.indexOf(member);
          const cardIdx = flatIdx >= 0 ? flatIdx : (typeof member._flatIndex === 'number' ? member._flatIndex : mIdx);
          const { card, heightRatio } = this.createCardElement(member, cardIdx, {
            isParent,
            badgeText,
            footnote,
          });
          const targetCol = (isParent && mIdx === 0) ? 0 : (() => {
            let minIdx = 0;
            for (let c = 1; c < colRatios.length; c++) {
              if (colRatios[c] < colRatios[minIdx]) minIdx = c;
            }
            return minIdx;
          })();
          colRatios[targetCol] += heightRatio;
          colEls[targetCol].appendChild(card);
        });

        groupEl.appendChild(grid);

        const foot = document.createElement('div');
        foot.className = 'yd-parent-group-foot';
        foot.innerHTML = `
          <span>脚标说明：父投稿为根作品，子投稿关联至父 #${group.rootId}</span>
          <span>点击任意卡片进入灯箱连续浏览</span>
        `;
        groupEl.appendChild(foot);

        this.groupsContainer.appendChild(groupEl);
      }

      this.groupsContainer.querySelectorAll('img').forEach((img) => {
        if (this.observer && img.getAttribute('data-src') && !img.getAttribute('src')) {
          this.observer.observe(img);
        }
        if (this.dwellObserver) {
          this.dwellObserver.observe(img);
        }
      });

      if (this.footerEl) {
        this.footerEl.textContent = this.noMore ? '没有更多内容' : '继续滚动以加载更多作品并补全父子组';
      }
    }

    buildMixedMasonryUnits(startIndex = 0, endIndex = null) {
      const start = Math.max(0, startIndex | 0);
      const end = endIndex == null ? this.posts.length : Math.max(start, endIndex | 0);
      const posts = this.posts.slice(start, end);

      const parentToChildren = new Map();
      const postMap = new Map();
      for (const p of posts) {
        if (!p || !p.id) continue;
        const id = Number(p.id);
        postMap.set(id, p);
        const pid = Number(p.parent_id) || 0;
        if (pid > 0) {
          if (!parentToChildren.has(pid)) parentToChildren.set(pid, []);
          parentToChildren.get(pid).push(p);
        }
      }

      const groupedIds = new Set();
      const groupMembersByAnchorId = new Map();

      for (const p of posts) {
        if (!p || !p.id) continue;
        const id = Number(p.id);
        const pid = Number(p.parent_id) || 0;
        const children = (parentToChildren.get(id) || []).sort((a, b) => Number(a.id) - Number(b.id));
        if (pid === 0 && children.length > 0) {
          const members = [p, ...children];
          members.forEach((m) => groupedIds.add(Number(m.id)));
          groupMembersByAnchorId.set(id, { members, isChildAnchor: false, parentId: id });
        }
      }

      for (const p of posts) {
        if (!p || !p.id) continue;
        const id = Number(p.id);
        if (groupedIds.has(id)) continue;
        const pid = Number(p.parent_id) || 0;
        if (pid > 0) {
          const siblings = (parentToChildren.get(pid) || [])
            .filter((c) => !groupedIds.has(Number(c.id)))
            .sort((a, b) => Number(a.id) - Number(b.id));
          if (siblings.length > 0 && Number(siblings[0].id) === id) {
            const members = postMap.has(pid) ? [postMap.get(pid), ...siblings] : siblings;
            if (members.length >= 2) {

              members.forEach((m) => groupedIds.add(Number(m.id)));

              groupMembersByAnchorId.set(id, { members, isChildAnchor: !postMap.has(pid), parentId: pid });

            }
          }
        }
      }

      const units = [];
      for (let i = 0; i < posts.length; i++) {
        const p = posts[i];
        if (!p || !p.id) continue;
        const id = Number(p.id);
        if (groupMembersByAnchorId.has(id)) {
          const g = groupMembersByAnchorId.get(id);
          units.push({ type: 'group', members: g.members, isChildAnchor: g.isChildAnchor, parentId: g.parentId });
        } else if (!groupedIds.has(id)) {
          units.push({ type: 'single', post: p, index: start + i });
        }
      }
      return units;
    }

    createUnitElement(unit) {
      if (unit.type === 'group') {
        const autoExpand = Boolean(readJson(STORAGE_KEYS.groupAutoExpand, false));
        const box = document.createElement('div');
        box.className = `yd-masonry-group-box${autoExpand ? '' : ' is-collapsed'}${unit.isChildAnchor ? ' is-grouped-child' : ''}`;

        const groupParentId = Number(unit.parentId) || 0;
        const isParentPost = (m) => Number(m.id) === groupParentId;
        const ordered = [
          ...unit.members.filter(isParentPost),
          ...unit.members.filter((m) => !isParentPost(m)).sort((a, b) => Number(a.id) - Number(b.id)),
        ];
        const anchorMember = ordered[0] || null;
        const childMembers = ordered.slice(1);
        const hasChildren = childMembers.length > 0;

        const validStyles = ['vertical', 'horizontal'];
        let groupStyle = String(readJson(STORAGE_KEYS.groupStyle, 'coord') || 'coord');
        if (!validStyles.includes(groupStyle)) groupStyle = 'horizontal';

        let anchorCard = null;
        let anchorRatio = 0;
        if (anchorMember) {
          const idx = this.posts.indexOf(anchorMember);
          const isP = isParentPost(anchorMember);
          const { card, heightRatio } = this.createCardElement(anchorMember, idx >= 0 ? idx : 0, {
            isParent: isP,
            badgeText: isP ? '父' : '子',
          });
          if (isP) card.dataset.groupRole = 'parent';
          box.appendChild(card);
          anchorCard = card;
          anchorRatio = heightRatio;
        }

        let childrenWrap = null;
        const childRatios = [];
        if (hasChildren) {
          childrenWrap = document.createElement('div');
          childrenWrap.className = `yd-group-children yd-group-style-${groupStyle}`;
          for (const cm of childMembers) {
            const idx = this.posts.indexOf(cm);
            const { card, heightRatio } = this.createCardElement(cm, idx >= 0 ? idx : 0, {
              isParent: false,
              badgeText: '子',
            });
            card.dataset.groupRole = 'child';
            childrenWrap.appendChild(card);
            childRatios.push(heightRatio);
          }
          box.appendChild(childrenWrap);

          const expandedText = unit.isChildAnchor ? '收起' : '父';
          const collapsedText = '展开';
          const toggleBtn = document.createElement('button');
          toggleBtn.type = 'button';
          toggleBtn.className = 'yd-btn-ghost yd-group-toggle-badge';
          toggleBtn.textContent = autoExpand ? expandedText : collapsedText;
          toggleBtn.title = autoExpand ? '点击折叠子投稿' : '展开子投稿';
          toggleBtn.style.cssText = 'position:absolute;top:6px;right:6px;z-index:6;padding:2px 8px;font-size:12px;line-height:1.4;cursor:pointer;';
          const doToggle = () => {
            const collapsed = box.classList.toggle('is-collapsed');
            toggleBtn.textContent = collapsed ? collapsedText : expandedText;
            toggleBtn.title = collapsed ? '展开子投稿' : '点击折叠子投稿';
            this.relayoutColumns(box);
          };
          box._toggleGroupFn = doToggle;
          toggleBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            doToggle();
          });

          const anchorBox = anchorCard?.querySelector('.yd-card-box') || anchorCard || box;
          if (anchorBox && anchorBox.style) {
            anchorBox.style.position = 'relative';
            const parentBadge = anchorBox.querySelector('.yd-card-role-badge.is-parent');
            if (parentBadge) parentBadge.style.display = 'none';
            if (typeof anchorBox.appendChild === 'function') anchorBox.appendChild(toggleBtn);
            else box.appendChild(toggleBtn);
          } else {
            box.appendChild(toggleBtn);
          }
        }

        // 自动成组是两列网格，每行高度取两张中较高者的一半
        const childrenRatio = groupStyle === 'horizontal'
          ? childRatios.reduce((sum, r, i) => (i % 2 ? sum : sum + Math.max(r, childRatios[i + 1] || 0) / 2), 0)
          : childRatios.reduce((sum, r) => sum + r, 0);
        const ratio = () => anchorRatio + (box.classList.contains('is-collapsed') ? 0 : childrenRatio);
        return { el: box, ratio };
      }

      const post = unit.post;
      const hasParentId = Number(post.parent_id || 0) > 0;
      const hasChildren = Boolean(post.has_children);
      let badgeText = null;
      let isParent = false;
      if (hasChildren) {
        const loaded = this.posts.some((p) => Number(p?.parent_id) === Number(post.id));
        badgeText = loaded ? '父' : '父缺子';
        isParent = true;
      }
      else if (hasParentId) { badgeText = '子'; }
      const { card, heightRatio } = this.createCardElement(post, unit.index, {
        isParent,
        badgeText,
      });
      return { el: card, ratio: heightRatio };
    }

    appendUnitsToColumns(units) {
      if (!this._layoutItems) this._layoutItems = [];
      const coord = String(readJson(STORAGE_KEYS.groupStyle, 'coord') || 'coord') === 'coord';
      for (const unit of units) {
        const item = coord && unit.type === 'group' && unit.members.length >= 2
          ? this.createCoordGroupItem(unit)
          : this.createUnitElement(unit);
        this._layoutItems.push(item);
        this.placeLayoutItem(item);
      }
      this.drawCoordGroupOutlines();
    }

    // 列高只按宽高比估算，不读取 DOM 高度（屏外卡片的高度是占位值）
    placeLayoutItem(item) {
      const colEls = this._colEls;
      const colRatios = this._colRatios;
      const gap = 10 / (colEls[0]?.clientWidth || this.gridEl.clientWidth / colEls.length || 240);
      const shortest = (list) => list.reduce((best, c) => (colRatios[c] < colRatios[best] ? c : best));
      const put = (el, c, ratio) => {
        colEls[c].appendChild(el);
        colRatios[c] += ratio + gap;
      };
      const c0 = shortest(colEls.map((_, i) => i));

      if (!item.children) {
        put(item.el, c0, typeof item.ratio === 'function' ? item.ratio() : item.ratio);
        return;
      }
      // 父投稿固定放最短列，子投稿填入本列和左右邻列中最短的一列，不插占位块
      put(item.el, c0, item.ratio);
      const near = [c0, c0 + 1, c0 - 1].filter((c) => c >= 0 && c < colEls.length);
      for (const child of item.children) {
        child.el.style.display = item.collapsed ? 'none' : '';
        if (item.collapsed) colEls[c0].appendChild(child.el);
        else put(child.el, shortest(near), child.ratio);
      }
    }

    // 展开/折叠后按原顺序重排已有卡片：前面的卡片位置不变，后面的自动补齐
    relayoutColumns(anchorEl) {
      const before = anchorEl.getBoundingClientRect().top;
      this._colRatios.fill(0);
      for (const item of this._layoutItems) this.placeLayoutItem(item);
      this.scrollArea.scrollTop += anchorEl.getBoundingClientRect().top - before;
      this.drawCoordGroupOutlines();
    }

    createCoordGroupItem(unit) {
      const parentId = Number(unit.parentId) || 0;
      const parentMember = unit.members.find((m) => Number(m.id) === parentId) || unit.members[0];
      const make = (member, isParent) => {
        const idx = this.posts.indexOf(member);
        const { card, heightRatio } = this.createCardElement(member, idx >= 0 ? idx : 0, {
          isParent,
          badgeText: isParent ? '父' : '子',
        });
        card.dataset.groupRole = isParent ? 'parent' : 'child';
        return { el: card, ratio: heightRatio };
      };
      const item = {
        ...make(parentMember, true),
        children: unit.members
          .filter((m) => m !== parentMember)
          .sort((a, b) => Number(a.id) - Number(b.id))
          .map((m) => make(m, false)),
        collapsed: !readJson(STORAGE_KEYS.groupAutoExpand, false),
      };

      const parentBox = item.el.querySelector('.yd-card-box');
      const parentBadge = parentBox.querySelector('.yd-card-role-badge.is-parent');
      if (parentBadge) parentBadge.style.display = 'none';
      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'yd-btn-ghost yd-group-toggle-badge';
      toggleBtn.style.cssText = 'position:absolute;top:6px;right:6px;z-index:6;padding:2px 8px;font-size:12px;line-height:1.4;cursor:pointer;';
      const syncToggle = () => {
        toggleBtn.textContent = item.collapsed ? '展开' : '父';
        toggleBtn.title = item.collapsed ? '展开子投稿' : '点击折叠子投稿';
      };
      syncToggle();
      toggleBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        item.collapsed = !item.collapsed;
        syncToggle();
        this.relayoutColumns(item.el);
      });
      parentBox.appendChild(toggleBtn);
      return item;
    }

    observeImagesInGrid() {
      this.gridEl.querySelectorAll('img').forEach((img) => {
        if (this.observer && img.getAttribute('data-src') && !img.getAttribute('src')) {
          this.observer.observe(img);
        }
        if (this.dwellObserver) {
          this.dwellObserver.observe(img);
        }
      });
    }

    queueCardDownload(post, btn) {
      if (!post || !btn || btn.disabled) return;
      btn.disabled = true;
      btn.classList.add('is-queued');
      (async () => {
        try {
          const variants = this.getPostVariants(post) || [];
          const originalVariant = variants.find((v) => v.key === 'original' && v.url);
          const sampleVariant = variants.find((v) => v.key === 'sample' && v.url);
          const jpegVariant = variants.find((v) => v.key === 'jpeg' && v.url);
          const url = (originalVariant && originalVariant.url)
            || (sampleVariant && sampleVariant.url)
            || (jpegVariant && jpegVariant.url)
            || this.getThumbUrl(post);
          if (!url) throw new Error('没有可用的下载地址');
          let baseName;
          if (this.isDanbooru && !post._isForeignSite) {
            const full = await fetchDanbooruPost(post.id);
            baseName = buildDanbooruDownloadName(full);
          } else {
            const artists = await getPostArtistTags(post);
            baseName = buildDownloadName(post, artists);
          }
          ydDownloadQueue.add({ url, baseName, label: `#${post.id}`, postId: String(post.id) });
        } catch (error) {
          console.warn('[瀑布流] 加入下载列表失败：', error);
          btn.classList.remove('is-queued');
        } finally {
          btn.disabled = false;
        }
      })();
    }

    syncCardDownloadStates() {
      if (typeof ydDownloadQueue === 'undefined') return;
      const tasks = ydDownloadQueue.tasks || [];
      const byPostId = new Map();
      for (const t of tasks) {
        if (!t.postId) continue;
        const key = String(t.postId);
        const prev = byPostId.get(key);
        const prevActive = prev && (prev.status === 'pending' || prev.status === 'running');
        const curActive = t.status === 'pending' || t.status === 'running';
        if (!prev || (!prevActive && curActive)) byPostId.set(key, t);
      }
      const roots = [this.gridEl, this.groupsContainer].filter(Boolean);
      const cardClasses = ['is-downloading', 'is-download-progress', 'is-download-done', 'is-download-error'];
      const btnClasses = ['is-queued', 'is-downloading', 'is-download-done', 'is-download-error'];
      for (const root of roots) {
        root.querySelectorAll('.yd-card[data-post-id]').forEach((card) => {
          const task = byPostId.get(String(card.dataset.postId));
          card.classList.remove(...cardClasses);
          const btn = card.querySelector('.yd-card-download-btn');
          if (btn) btn.classList.remove(...btnClasses);
          if (!task) {
            card.style.removeProperty('--yd-dl-progress-deg');
            return;
          }
          if (task.status === 'pending' || task.status === 'running') {
            const hasProgress = task.status === 'running'
              && typeof task.progress === 'number'
              && task.progress >= 0
              && task.progress < 1;
            if (hasProgress) {
              card.classList.add('is-download-progress');
              card.style.setProperty('--yd-dl-progress-deg', String(task.progress * 360) + 'deg');
            } else {
              card.classList.add('is-downloading');
              card.style.removeProperty('--yd-dl-progress-deg');
            }
            if (btn) btn.classList.add('is-downloading');
          } else if (task.status === 'done') {
            card.classList.add('is-download-done');
            card.style.removeProperty('--yd-dl-progress-deg');
            if (btn) btn.classList.add('is-download-done');
          } else if (task.status === 'error') {
            card.classList.add('is-download-error');
            card.style.removeProperty('--yd-dl-progress-deg');
            if (btn) btn.classList.add('is-download-error');
          }
        });
      }
    }

    renderGrid(appendOnly = false) {
      if (!this.gridEl) return;
      if (this.viewMode === 'parent-child') {
        this.gridEl.style.display = 'none';
        if (this.groupsContainer) this.groupsContainer.style.display = '';
        this.renderRelationGroups();
        return;
      }

      this.gridEl.style.display = '';
      if (this.groupsContainer) this.groupsContainer.style.display = 'none';

      const safeColsCount = Math.max(2, Math.min(12, Number(this.colsCount) || 5));
      this.statEl.textContent = `${this.posts.length} Posts`;

      const rebuilt = this.ensureColumns(safeColsCount);
      const canIncremental = appendOnly && !rebuilt
        && typeof this._renderedCount === 'number'
        && this._renderedCount > 0
        && this._renderedCount < this.posts.length;

      this.gridEl.style.position = 'relative';
      if (canIncremental) {
        const startIdx = this._renderedCount;
        const units = this.buildMixedMasonryUnits(startIdx);
        this.appendUnitsToColumns(units);
        this.observeImagesInGrid();
        this.drawCoordGroupOutlines();
        this._renderedCount = this.posts.length;
        this.syncCardDownloadStates();
        return;
      }

      if (this.observer) this.observer.disconnect();
      if (this.dwellObserver) this.dwellObserver.disconnect();
      this.gridEl.querySelectorAll('img').forEach((img) => this.clearDwellTimer(img));
      this._layoutItems = [];
      const oldSvg = this.gridEl.querySelector(':scope > .yd-coord-outline-svg');
      if (oldSvg) oldSvg.remove();
      for (let c = 0; c < this._colEls.length; c++) {
        this._colEls[c].innerHTML = '';
        this._colRatios[c] = 0;
      }

      const units = this.buildMixedMasonryUnits(0);
      this.appendUnitsToColumns(units);
      this.observeImagesInGrid();
      this.drawCoordGroupOutlines();
      this._renderedCount = this.posts.length;
      this.syncCardDownloadStates();
    }

    // 父子分组彩色线框（常规瀑布流）
    // drawCoordGroupOutlines 沿用原方法名，原有调用点无需修改

    drawCoordGroupOutlines() {
      this._groupMarkDirty = true;
      this.scheduleGroupFrames();
    }

    scheduleGroupFrames() {
      // 同一帧内的多次调用只绘制一次
      if (this._frameRaf) return;
      this._frameRaf = requestAnimationFrame(() => {
        this._frameRaf = null;
        this.paintGroupFrames();
      });
    }

    watchGroupLayout() {
      // 列高变化时重绘：缩放窗口、展开折叠、追加加载、屏外卡片首次渲染
      if (!this._colEls?.length || this._frameWatched === this._colEls) return;
      this._frameResizeObserver?.disconnect();
      this._frameResizeObserver = new ResizeObserver(() => this.scheduleGroupFrames());
      this._colEls.forEach((col) => this._frameResizeObserver.observe(col));
      this._frameWatched = this._colEls;
    }

    markGroupCards() {
      const familyOf = (post) => Number(post.parent_id) || Number(post.id);
      const posts = this.posts.filter((p) => p?.id && !p._isForeignSite);
      const counts = new Map();
      for (const post of posts) counts.set(familyOf(post), (counts.get(familyOf(post)) || 0) + 1);

      // 按出现顺序分配黄金角色相：先后出现的组颜色差异大，重绘和续载后不变色
      if (!this._groupColors) this._groupColors = new Map();
      const keyById = new Map();
      for (const post of posts) {
        const key = familyOf(post);
        if (counts.get(key) < 2) continue;
        keyById.set(String(post.id), key);
        if (!this._groupColors.has(key)) {
          const hue = Math.round((350 + this._groupColors.size * 137.508) % 360);
          this._groupColors.set(key, `hsl(${hue}, 80%, 65%)`);
        }
      }

      this.gridEl.querySelectorAll('.yd-card[data-post-id]').forEach((card) => {
        const key = keyById.get(card.dataset.postId);
        if (!key) return;
        card.dataset.groupKey = String(key);
        const color = this._groupColors.get(key);
        card.style.setProperty('--yd-group-color', color);
        card.closest('.yd-masonry-group-box')?.style.setProperty('--yd-group-color', color);
      });
    }

    paintGroupFrames() {
      const grid = this.gridEl;
      if (!grid || !grid.offsetWidth) return; // 已关闭或切到父子分组视图
      this.watchGroupLayout();
      if (this._groupMarkDirty) {
        this._groupMarkDirty = false;
        this.markGroupCards();
      }

      // 只画直接放在列里的卡片（坐标系模式、跨批次的零散成员），分组盒子用 CSS 边框
      // 用 offset* 读取位置，不受悬停位移影响
      const families = new Map();
      grid.querySelectorAll(':scope > .yd-masonry-col > .yd-card[data-group-key]').forEach((card) => {
        if (!card.offsetWidth) return; // 折叠隐藏
        const key = Number(card.dataset.groupKey);
        if (!families.has(key)) families.set(key, []);
        families.get(key).push({
          left: card.offsetLeft,
          top: card.offsetTop,
          right: card.offsetLeft + card.offsetWidth,
          bottom: card.offsetTop + card.offsetHeight,
        });
      });

      let svg = grid.querySelector(':scope > .yd-coord-outline-svg');
      if (!svg) {
        svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('class', 'yd-coord-outline-svg');
        svg.setAttribute('aria-hidden', 'true');
        grid.appendChild(svg);
      }
      const paths = [...families].map(([key, rects]) => {
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.setAttribute('class', 'yd-coord-outline-path');
        path.style.setProperty('--yd-group-color', this._groupColors.get(key));
        path.setAttribute('d', this.buildUnionOutlinePath(rects, 3));
        return path;
      });
      svg.replaceChildren(...paths);
    }

    buildUnionOutlinePath(rects, pad = 0, maxGap = 14, radius = 8) {
      // 1. 在相邻卡片的缝隙上搭桥，使 L 形、阶梯形连成一个整体
      const all = [...rects];
      for (const a of rects) {
        for (const b of rects) {
          const top = Math.max(a.top, b.top);
          const bottom = Math.min(a.bottom, b.bottom);
          const left = Math.max(a.left, b.left);
          const right = Math.min(a.right, b.right);
          const gapX = b.left - a.right;
          const gapY = b.top - a.bottom;
          if (gapX > 0 && gapX <= maxGap && bottom - top > 0) {
            all.push({ left: a.right, right: b.left, top, bottom });
          }
          if (gapY > 0 && gapY <= maxGap && right - left > 0) {
            all.push({ left, right, top: a.bottom, bottom: b.top });
          }
        }
      }
      // 桥只向两侧衔接处外扩同样的 pad，轮廓保持对齐
      const boxes = all.map((r) => ({
        left: r.left - pad, top: r.top - pad, right: r.right + pad, bottom: r.bottom + pad,
      }));

      // 2. 坐标压缩后求并集
      const xs = [...new Set(boxes.flatMap((r) => [r.left, r.right]))].sort((a, b) => a - b);
      const ys = [...new Set(boxes.flatMap((r) => [r.top, r.bottom]))].sort((a, b) => a - b);
      const covered = ys.slice(1).map((y1, j) => xs.slice(1).map((x1, i) => {
        const cx = (xs[i] + x1) / 2;
        const cy = (ys[j] + y1) / 2;
        return boxes.some((r) => cx > r.left && cx < r.right && cy > r.top && cy < r.bottom);
      }));
      const has = (i, j) => Boolean(covered[j]?.[i]);

      // 3. 收集有向边界边（内部在行进方向右侧）
      const out = new Map();
      const add = (x1, y1, x2, y2) => {
        const k = `${x1},${y1}`;
        if (!out.has(k)) out.set(k, []);
        out.get(k).push([x2, y2]);
      };
      covered.forEach((row, j) => row.forEach((on, i) => {
        if (!on) return;
        const [x0, x1, y0, y1] = [xs[i], xs[i + 1], ys[j], ys[j + 1]];
        if (!has(i, j - 1)) add(x0, y0, x1, y0);
        if (!has(i + 1, j)) add(x1, y0, x1, y1);
        if (!has(i, j + 1)) add(x1, y1, x0, y1);
        if (!has(i - 1, j)) add(x0, y1, x0, y0);
      }));

      // 4. 串成闭合环，去掉共线点，圆角输出
      let d = '';
      for (const [startKey, list] of out) {
        while (list.length) {
          const start = startKey.split(',').map(Number);
          const pts = [start];
          let prev = start;
          let cur = list.pop();
          while (cur[0] !== start[0] || cur[1] !== start[1]) {
            pts.push(cur);
            const nexts = out.get(`${cur[0]},${cur[1]}`);
            // 两块只在角上相接时优先右转，避免环交叉
            const turn = (n) => Math.sign(cur[0] - prev[0]) * Math.sign(n[1] - cur[1])
              - Math.sign(cur[1] - prev[1]) * Math.sign(n[0] - cur[0]);
            nexts.sort((a, b) => turn(a) - turn(b));
            prev = cur;
            cur = nexts.pop();
          }
          const corners = pts.filter((p, i) => {
            const a = pts[(i - 1 + pts.length) % pts.length];
            const b = pts[(i + 1) % pts.length];
            return !((a[0] === p[0] && p[0] === b[0]) || (a[1] === p[1] && p[1] === b[1]));
          });
          const w = Math.max(...corners.map((p) => p[0])) - Math.min(...corners.map((p) => p[0]));
          const h = Math.max(...corners.map((p) => p[1])) - Math.min(...corners.map((p) => p[1]));
          if (Math.min(w, h) <= maxGap) continue; // 卡片缝隙形成的小孔

          const toward = (p, q) => {
            const len = Math.abs(q[0] - p[0]) + Math.abs(q[1] - p[1]);
            const t = Math.min(radius, len / 2) / len;
            return `${p[0] + (q[0] - p[0]) * t} ${p[1] + (q[1] - p[1]) * t}`;
          };
          corners.forEach((p, i) => {
            const a = corners[(i - 1 + corners.length) % corners.length];
            const b = corners[(i + 1) % corners.length];
            d += `${i ? 'L' : 'M'}${toward(p, a)}Q${p[0]} ${p[1]} ${toward(p, b)}`;
          });
          d += 'Z';
        }
      }
      return d;
    }

    async openParentChildForPost(seedPost) {
      this.buildDom();
      const prefs = loadRatingStates(this.isDanbooru);
      this.ratingMode = prefs.mode;
      this.ratingAgeState = { ...prefs.ageState };
      this.ratingNativeState = { ...prefs.nativeState };
      this.syncFilterButtons();

      this.viewMode = 'parent-child';
      if (this.viewModeSelect) this.viewModeSelect.value = 'parent-child';
      if (this.refreshRelationBtn) this.refreshRelationBtn.style.display = '';

      this.isOpen = true;
      this.noMore = true;
      document.body.classList.add('yd-browse-lock');
      this.overlay.classList.add('is-open');
      if (this.footerEl) this.footerEl.textContent = '正在拉取当前作品及关联父子投稿…';

      this.relationPostsMap.clear();
      this._relationSeedIds = new Set();
      if (seedPost && seedPost.id) {
        this.relationPostsMap.set(Number(seedPost.id), { ...seedPost });
        this._relationSeedIds.add(Number(seedPost.id));
      }

      const domRelatedIds = new Set();
      const seedId = Number(seedPost?.id) || 0;
      if (seedId > 0) domRelatedIds.add(seedId);
      const pid = Number(seedPost?.parent_id) || 0;
      if (pid > 0) domRelatedIds.add(pid);

      document.querySelectorAll('.status-notice a[href*="/post/show/"], .status-notice a[href*="/posts/"], #post-view a[href*="/post/show/"]').forEach((a) => {
        const href = a.getAttribute('href') || '';
        const m = href.match(/\/(?:post\/show|posts)\/(\d+)/);
        if (m && Number(m[1]) > 0) {
          domRelatedIds.add(Number(m[1]));
          this._relationSeedIds?.add(Number(m[1]));
        }
      });

      if (domRelatedIds.size > 0) {
        await this.fetchPostsByIds([...domRelatedIds]);
      }

      const checkedParentChildren = new Set();
      let frontierRoots = new Set();
      for (const p of [...this.relationPostsMap.values()]) {
        const subPid = Number(p?.parent_id) || 0;
        if (subPid > 0) frontierRoots.add(subPid);
        if (p?.has_children && p?.id) frontierRoots.add(Number(p.id));
      }
      if (seedId > 0) frontierRoots.add(seedId);

      for (let round = 0; round < 5; round++) {
        const extraParentIds = [];
        for (const p of [...this.relationPostsMap.values()]) {
          const subPid = Number(p?.parent_id) || 0;
          if (subPid > 0 && !this.relationPostsMap.has(subPid)) {
            extraParentIds.push(subPid);
          }
        }
        if (extraParentIds.length > 0) {
          await this.fetchPostsByIds(extraParentIds);
        }

        const pendingChildRoots = [...frontierRoots].filter((rid) => rid > 0 && !checkedParentChildren.has(rid));
        frontierRoots = new Set();
        if (!pendingChildRoots.length && extraParentIds.length === 0) break;

        for (const rid of pendingChildRoots) checkedParentChildren.add(rid);
        await this.fetchChildrenByParentIds(pendingChildRoots);

        for (const p of [...this.relationPostsMap.values()]) {
          const subPid = Number(p?.parent_id) || 0;
          if (subPid > 0) {
            frontierRoots.add(subPid);
          }
          if (p?.has_children && p?.id && !checkedParentChildren.has(Number(p.id))) {
            frontierRoots.add(Number(p.id));
          }
        }
      }

      const fallbackRootIds = [...new Set([
        seedId,
        pid,
        ...[...this.relationPostsMap.values()].map((p) => Number(p?.parent_id) || 0),
        ...[...this.relationPostsMap.values()].filter((p) => p?.has_children).map((p) => Number(p?.id) || 0),
      ])].filter((id) => id > 0);
      if (fallbackRootIds.length > 0) {
        await this.fetchChildrenByParentIds(fallbackRootIds);
      }

      this.buildRelationGroupsFromMap();
      for (const g of this.relationGroups) {
        const parentMembers = g.members.filter((m) => m._relationRole === 'parent');
        const childMembers = g.members.filter((m) => m._relationRole !== 'parent').sort((a, b) => Number(a.id) - Number(b.id));
        g.childPosts = childMembers;
        g.members = [...parentMembers, ...childMembers];
        g.members.forEach((m, idx) => { m._flatIndex = idx; });
      }
      this.relationFlatPosts = this.relationGroups.flatMap((g) => g.members);

      if (!this.relationGroups.length && seedPost && seedPost.id) {
        const singlePost = {
          ...seedPost,
          _relationRole: 'parent',
          _relationRootId: Number(seedPost.id),
          _flatIndex: 0,
        };
        this.relationGroups = [{
          rootId: Number(seedPost.id),
          rootPost: singlePost,
          childPosts: [],
          members: [singlePost],
        }];
        this.relationFlatPosts = [singlePost];
      }

      this.renderGrid(false);
    }

    getLightboxList() {
      return Array.isArray(this.lightboxList) && this.lightboxList.length ? this.lightboxList : this.posts;
    }

    openLightbox(index, list = null) {
      const targetList = Array.isArray(list) && list.length ? list : this.posts;
      if (index < 0 || index >= targetList.length) return;
      this.lightboxList = targetList;
      this.activeIndex = index;
      this.viewerVariantKey = this.getInitialViewerVariantKey(targetList[index]);
      this.lightbox.classList.add('is-open');
      this.renderLightbox();
      this.zoomScale = 1;
      this.panX = 0;
      this.panY = 0;
      this.applyLightboxTransform();
    }

    closeLightbox() {
      this._viewerLoadToken += 1;
      if (this._viewerDwellTimer) {
        clearTimeout(this._viewerDwellTimer);
        this._viewerDwellTimer = null;
      }
      this.activeIndex = -1;
      this.lightboxList = null;
      if (this.lightbox) this.lightbox.classList.remove('is-open');
      this.zoomScale = 1;
      this.panX = 0;
      this.panY = 0;
      this.applyLightboxTransform();
      if (this.stageEl) this.stageEl.classList.remove('is-dragging');
    }

    stepLightbox(delta) {
      const list = this.getLightboxList();
      let next = this.activeIndex + delta;
      while (next >= 0 && next < list.length) {
        if (this.isAllowed(list[next])) {
          this.activeIndex = next;
          this.viewerVariantKey = this.getInitialViewerVariantKey(list[next]);
          this.renderLightbox();
          return;
        }
        next += delta;
      }
    }

    renderLightbox() {
      const list = this.getLightboxList();
      const post = list[this.activeIndex];
      if (!post) return;
      if (!this.isDanbooru && !post._isForeignSite) getPostArtistTags(post);
      this.zoomScale = 1;
      this.panX = 0;
      this.panY = 0;
      this.applyLightboxTransform();

      if (this._viewerDwellTimer) {
        clearTimeout(this._viewerDwellTimer);
        this._viewerDwellTimer = null;
      }

      const loadToken = ++this._viewerLoadToken;
      this.stageImg.alt = `Post ${post.id}`;
      const ratingDisplay = this.getRatingDisplay(post);
      const variantData = this.getPostVariants(post);
      const currentVariant = variantData.find((v) => v.key === this.viewerVariantKey && v.url)
        || variantData.find((v) => v.url)
        || variantData[0];
      const sampleVariant = variantData.find((v) => v.key === 'sample') || currentVariant;

      const applyFixedStageSizeFromVariant = () => {
        if (!this.stageEl) return;
        this.stageEl.style.setProperty('--yd-stage-w', '100%');
        this.stageEl.style.setProperty('--yd-stage-h', '100%');
        this.stageEl.style.width = '100%';
        this.stageEl.style.flex = '1 1 auto';
      };

      applyFixedStageSizeFromVariant();

      const isCurrentViewer = () => loadToken === this._viewerLoadToken && this.activeIndex === list.indexOf(post);

      const getActiveVariant = () =>
        variantData.find((v) => v.key === this.viewerVariantKey && v.url)
        || variantData.find((v) => v.url)
        || variantData[0];

      let isVariantLoading = false;

      const getVariantSpecText = (variant) => {
        const w = variant?.loadedWidth || variant?.width;
        const h = variant?.loadedHeight || variant?.height;
        const sz = variant?.loadedSize || variant?.size;
        return `[${formatSizeSpec(variant?.label || '', w, h, sz)}]`;
      };
      const siteText = post._siteHost ? `<span>站点：<strong>${post._siteHost}</strong></span>` : '';
      this.dockMeta.innerHTML = `
        <div class="yd-lightbox-info-line">
          <span>ID：<strong>${post.id}</strong></span>
          ${siteText}
          <span>${ratingDisplay.label}</span>
          <span class="yd-lightbox-current-spec" data-role="current-viewing"></span>
          <div class="yd-lightbox-variants" data-role="viewer-variants"></div>
        </div>`;

      const variantBox = this.dockMeta.querySelector('[data-role="viewer-variants"]');
      const currentSpecEl = this.dockMeta.querySelector('[data-role="current-viewing"]');
      const sizeTooltip = '点击切换当前查看图片的尺寸';

      const syncViewerSpecText = (loading = isVariantLoading) => {
        if (!isCurrentViewer() || !currentSpecEl) return;
        isVariantLoading = Boolean(loading);
        currentSpecEl.classList.toggle('is-loading', isVariantLoading);
        currentSpecEl.textContent = `查看${getVariantSpecText(getActiveVariant())}中…`;
      };

      const renderVariantBadges = () => {
        if (!isCurrentViewer() || !variantBox) return;
        variantBox.replaceChildren();
        variantData.forEach((variant) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'yd-size-badge' + (variant.key === this.viewerVariantKey ? ' is-active' : '');
          btn.dataset.variant = variant.key;
          btn.title = sizeTooltip;
          btn.setAttribute('aria-label', `${variant.label}，${sizeTooltip}`);
          btn.textContent = getVariantSpecText(variant);
          if (!variant.url) {
            btn.disabled = true;
            btn.title = '当前尺寸暂无可用链接';
          } else {
            btn.addEventListener('click', (e) => {
              e.stopPropagation();
              if (this.viewerVariantKey === variant.key) return;
              this.viewerVariantKey = variant.key;
              this.zoomScale = 1;
              this.panX = 0;
              this.panY = 0;
              this.applyLightboxTransform();
              renderVariantBadges();
              syncViewerSpecText();
              loadVariantImage(variant, false);
            });
          }
          variantBox.appendChild(btn);
        });
      };

      const updateVariantInfo = (variant, width, height, size) => {
        if (!isCurrentViewer()) return;
        if (width > 0) variant.loadedWidth = width;
        if (height > 0) variant.loadedHeight = height;
        if (size > 0) variant.loadedSize = size;
        if (variant?.key === 'sample' && width > 0 && height > 0) {
          applyFixedStageSizeFromVariant();
        }
        const btn = variantBox?.querySelector(`[data-variant="${variant.key}"]`);
        if (btn) {
          btn.textContent = getVariantSpecText(variant);
        }
        if (variant.key === this.viewerVariantKey) {
          syncViewerSpecText();
        }
      };

      const loadVariantImage = (targetVariant, delayUpgrade = false) => {
        if (this._viewerDwellTimer) {
          clearTimeout(this._viewerDwellTimer);
          this._viewerDwellTimer = null;
        }
        const desiredUrl = targetVariant?.url || this.getViewerUrl(post, this.viewerVariantKey);
        const thumbFallback = this.getThumbUrl(post) || desiredUrl;

        const applyLoaded = (urlToShow) => {
          if (!isCurrentViewer() || !urlToShow) return;
          this.stageImg.src = urlToShow;
          syncViewerSpecText(false);
        };

        if (delayUpgrade && desiredUrl && desiredUrl !== thumbFallback && !post._isForeignSite) {
          if (thumbFallback) this.stageImg.src = thumbFallback;
          syncViewerSpecText(false);
          this._viewerDwellTimer = window.setTimeout(() => {
            this._viewerDwellTimer = null;
            if (!isCurrentViewer()) return;
            syncViewerSpecText(true);
            const loader = new Image();
            loader.decoding = 'async';
            loader.onload = () => {
              if (!isCurrentViewer() || this.viewerVariantKey !== targetVariant.key) return;
              const finishSwap = () => {
                if (!isCurrentViewer() || this.viewerVariantKey !== targetVariant.key) return;
                applyLoaded(desiredUrl);
                updateVariantInfo(targetVariant, loader.naturalWidth, loader.naturalHeight, targetVariant.size);
              };
              if (typeof loader.decode === 'function') {
                loader.decode().then(finishSwap).catch(finishSwap);
              } else {
                finishSwap();
              }
            };
            loader.onerror = () => {
              if (!isCurrentViewer() || this.viewerVariantKey !== targetVariant.key) return;
              syncViewerSpecText(false);
            };
            loader.src = desiredUrl;
          }, 250);
        } else if (desiredUrl) {
          const prevSrc = this.stageImg.src;
          syncViewerSpecText(true);
          const loader = new Image();
          loader.decoding = 'async';
          loader.onload = () => {
            if (!isCurrentViewer() || this.viewerVariantKey !== targetVariant.key) return;
            applyLoaded(desiredUrl);
            updateVariantInfo(targetVariant, loader.naturalWidth, loader.naturalHeight, targetVariant.size);
          };
          loader.onerror = () => {
            if (!isCurrentViewer() || this.viewerVariantKey !== targetVariant.key) return;
            if (prevSrc) this.stageImg.src = prevSrc;
            syncViewerSpecText(false);
          };
          loader.src = desiredUrl;
        } else {
          syncViewerSpecText(false);
        }
      };

      renderVariantBadges();

      if (!post._isForeignSite) {
        variantData.forEach((variant) => {
          if (!variant.url) return;
          if (!variant.size) {
            fetch(variant.url, { method: 'HEAD', credentials: 'same-origin' }).then((response) => {
              const length = response.ok ? response.headers.get('content-length') : null;
              if (length) updateVariantInfo(variant, variant.loadedWidth || variant.width, variant.loadedHeight || variant.height, Number(length));
            }).catch(() => {});
          }
        });
      }

      loadVariantImage(currentVariant, true);

      this.dockActions.innerHTML = '';
      this.dockActions.className = 'yd-dock-group';

      const actionBar = document.createElement('div');
      actionBar.className = `yd-action-bar ${this.isDanbooru ? 'yd-site-danbooru' : 'yd-site-yande'}`;
      this.dockActions.appendChild(actionBar);
      const icons = {
        download: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5M12 15V3"/></svg>',
        link: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>',
        share: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V3m-5 5 5-5 5 5"/><path d="M5 13v7h14v-7"/></svg>',
        heart: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8l1.1 1.1L12 21l7.8-7.5 1.1-1.1a5.5 5.5 0 0 0-.1-7.8Z"/></svg>',
        close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m18 6-12 12M6 6l12 12"/></svg>'
      };
      const addSegment = (label, icon, className, onClick) => {
        if (!onClick) return null;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.dataset.postId = String(post.id);
        btn.className = `yd-action-segment ${className}`;
        btn.innerHTML = `${icons[icon]}<span>${label}</span>`;
        btn.addEventListener('click', onClick);
        actionBar.appendChild(btn);
        return btn;
      };
      const addDownload = (label, className, url, size, downloadFn) => {
        if (!url) return;
        const btn = addSegment(label, 'download', `download ${className}`, () => downloadFn(btn));
        if (btn && size) btn.title = `${label} · ${formatBytes(size)}`;
      };
      if (this.isDanbooru) {
        if (!post._isForeignSite) {
          addDownload('原图', 'yd-action-original', post.file_url, post.file_size, (btn) => runDanbooruDownloadButton(btn, post.id, 'original'));
          addDownload('JPEG', 'yd-action-jpeg', post.large_file_url || post.file_url, post.large_file_size || post.file_size, (btn) => runDanbooruDownloadButton(btn, post.id, 'large'));
          addDownload('样图', 'yd-action-sample', post.preview_file_url, post.preview_file_size, (btn) => runDanbooruDownloadButton(btn, post.id, 'large'));
        }
        const pageUrl = this.getPostPageUrl(post);
        if (pageUrl) addSegment('本站', 'link', 'yd-action-site', () => window.open(pageUrl, '_blank', 'noopener,noreferrer'));
        const sourceUrl = resolveSourceUrl(post.source);
        if (sourceUrl) addSegment('来源', 'share', 'yd-action-source', () => window.open(sourceUrl, '_blank', 'noopener,noreferrer'));
      } else {
        if (!post._isForeignSite) {
          addDownload('原图', 'yd-action-original', post.file_url, post.file_size, (btn) => runDownloadButton(btn, post.file_url, post));
          addDownload('JPEG', 'yd-action-jpeg', post.jpeg_url, post.jpeg_file_size, (btn) => runDownloadButton(btn, post.jpeg_url, post));
          addDownload('样图', 'yd-action-sample', post.sample_url, post.sample_file_size, (btn) => runDownloadButton(btn, post.sample_url, post));
        }
        const pageUrl = this.getPostPageUrl(post);
        if (pageUrl) addSegment('本站', 'link', 'yd-action-site', () => window.open(pageUrl, '_blank', 'noopener,noreferrer'));
        const sourceUrl = resolveSourceUrl(post.source);
        if (sourceUrl) addSegment('来源', 'share', 'yd-action-source', () => window.open(sourceUrl, '_blank', 'noopener,noreferrer'));
        if (!post._isForeignSite) {
          addSegment(post._fav ? '已收藏' : '收藏', 'heart', 'yd-action-fav', async (event) => {
            const favBtn = event.currentTarget;
            if (post._fav) return;
            const token = getCsrfToken();
            try {
              const resp = await fetch(`${location.origin}/post/vote.json`, {
                method: 'POST', credentials: 'same-origin',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', ...(token ? { 'x-csrf-token': token } : {}) },
                body: new URLSearchParams({ id: String(post.id), score: '3' }).toString(),
              });
              const data = await resp.json();
              if (data && data.success === true) {
                post._fav = true;
                favBtn.querySelector('span').textContent = '已收藏';
                favBtn.classList.add('is-active');
              }
            } catch (err) { console.warn('[Yande.re & Danbooru Plus Max] 收藏失败:', err); }
          });
        }
      }
      addSegment('离开', 'close', 'yd-action-close', () => this.closeLightbox());
      if (typeof ydDownloadQueue !== 'undefined' && typeof ydDownloadQueue.syncAll === 'function') {
        ydDownloadQueue.syncAll();
      }
    }

    zoomLightbox(delta, clientX, clientY) {
      if (!this.stageImg || !this.stageEl) return;
      const oldScale = this.zoomScale || 1;
      const nextScale = Math.max(0.2, Math.min(5, oldScale + delta));
      if (nextScale === oldScale) return;

      const rect = this.stageEl.getBoundingClientRect();
      const anchorX = (Number.isFinite(clientX) ? clientX : rect.left + rect.width / 2) - (rect.left + rect.width / 2);
      const anchorY = (Number.isFinite(clientY) ? clientY : rect.top + rect.height / 2) - (rect.top + rect.height / 2);
      const ratio = nextScale / oldScale;
      this.panX = anchorX - (anchorX - this.panX) * ratio;
      this.panY = anchorY - (anchorY - this.panY) * ratio;
      if (nextScale <= 1) {
        this.panX = 0;
        this.panY = 0;
      }
      this.zoomScale = nextScale;
      this.applyLightboxTransform();
    }

    applyLightboxTransform() {
      if (!this.stageImg) return;
      this.stageImg.style.transformOrigin = 'center center';
      this.stageImg.style.transform = `translate(${this.panX || 0}px, ${this.panY || 0}px) scale(${this.zoomScale || 1})`;
    }
  }

  const TAG_MAP_CHUNKS = [
    "=5iamdv09PD0jWa1QWb0Wbva707DXX73hSdvd0dQbciafaPW2dhi2cha1a3vl2FcWjWavTS15de0WbvaX9FQe2FcWjWa5P208300i3bMbDsMbsWHWL7DXMiafaPrWrheFrcW3vhgRcHicv+ckdHiddcfac+WOvcc",
    "QvhLArHXvccLavha1aWs6kFvM9EAXAdvbbdQg42Q8422g47QM28Df4MD6X73c273D4rDD2r3i42vlSTEakSs5bHY293ev2dFQ2vD3AcDsXWvLMrim2TEakSs5bHY293ev2dFQ2vD3AcDsXWvLMriMchc1dhs3dha",
    "1a32LSTDW4rDMXiafald8d+fMdha1aPvv9Fv8kPsWNbXbF9iisWHW582hM7AWjWavTS1/re0Wbvam2Tv54TDv4SAMAiafald1W+i0vha1aPAMAiafa3f1chrcdha1al3m2r3L462hMT2L27AWjWabr20r7d0Wbva",
    "h4T3X27AWjWakdQ0jds1Wbvah4dv5brD62TEakSs5bHY293ev2dFQ2vD3AcDsXWvLMriMOFQjkTDXAiafa3v+3+fMdha1al3m2r35MdQ8kPsWQ9hLYDcM29bcmbLMsWHW2dvX67FXAiafalWDW+f8Wha1aW3i9FQ",
    "lkdv7kPsWabWbeehLF9srsWHWvrDc9iDMkdQ7kPsW5airDsWMsWHW5r3i2dvh2iafalbXWcfRWha1al2hM73m2r3L0dAWjWavTS1SvQ0WbvalSd28kF2L0dAWjWaQP00S7Q0F7Q0WbvaW47DWkF2L0dAWjWaOP10",
    "scc0WbvaL2r3ibiDMbrD6kPsW9kiLsWHWRTDf2r3W6dAWjWaQWv0frv1Dds1Wbva0kr3M97F09EAMkE3D2dD6bFAg42Qg2iafalWbccr2vha1aPDXMr3i9FA5kPsW5QiLY2iLi9vMedhL/PLSWhXkWHdvcha1a3D",
    "mMTEakSs5bHY293ev2dFQ2vD3AcDsXWvLMriHWc0YPQ1irc05Ha1Wbvai0TEakSs5bHY293ev2dFQ2vD3AcDsXWvLMriiW+h/chf8d+Mgd+Xdvha1aP2M9FQfbiDXkEAWjWa+cD05de0Wbvaf27Ai9iafa3hdvHi",
    "93ha1a3AiXdAi9iafalbXWHgscha1al3MXTAik7QD0r3i9iafaWhEdhf3r+d1WhW93ha1al3m2TDj4TAWjWambF2hgr3X9Ramdv0s190SlQ01cQ0WbvambF2hgr3X97F6k8FM28Df46D5kPsW5DcMibviFavMe2X",
    "MsWHWvi3D2rAik7Fi9iafaW5s2i3X2TEakSs5bHY293ev2dFQ2vD3AcDsXWvLMriiQPAlSd2aOlDvkWHWLl3MMr3MbESD9i3X2TvD4TAWjWa27D0hh00rrs0Ov102He0v7v1Wbva92T2hM7Fi07F6bEA6cdQg42A",
    "lS7Fi9iafaWePccsvccgvccX7WHXvchcgdcLicHLDvha1aWD6ATEakSs5bHY293ev2dFQ2vD3AcDsXWvLMrivW+Mgdcs93ha1al2h4TEakSs5bHY293ev2dFQ2vD3AcDsXWvLMrib9iafa3d4dhfkWHsNWhdFrHW",
    "9d+cLd+vQdhgOdha1al3l4TDib7F00dvbb8Fl2TAmOvDf4T2c422b9iafaWh3dHfHc+X93hi2cHW9d+cLd+vQdhgOdha1a3aM2Fvf4MDiMTDfMdDDkF25bE2gk7DLM7FMXTAWjWac7v0mdv0QWv09cv0jT90aWD0",
    "i3v0YHQ07TQ0Wbvamkr3cA7FXkTDMkF2L0dvv4M3M983N6TDi9dvD2Tv5kPsWsahMDScM/9sMDDsMsWHWaF25bE2gk7DLM7FMXTAWjWaflc0Evc0Wbva5XF25kPsWfQWrD1cbsWHW5F2fbdQ50d25kPsW5aLiE2i",
    "isWHW5Fvh0d25kPsWfdhbDbMrsWHW37D59FQ5kPsW3ehis2rrF1MrsWHW5F2hMTDD0dQ5kPsW9sfM8DXMsWHWjdvX9iafaWigc+Xsvha1a32gAdQ5kPsWvdvrv2riYDhLYDhLsWHW3rDcg7Qi97FfS7QckEAM6dD",
    "0biafaliDdhiMccLkdHsadha1a32hMTDh47F5kFQD9r3iA83WjWa9rQ0NWQ0WbvaLk8D8biafalbXW+fmvha1al35MdAm6dv8biafalbXW+rivha1aW3M9FQMA83WjWaOHQ1i+D0Rd00Mcc0MWc0e1v0kcQ0Wbva",
    "6bEA62FA046Dh42vb2i3XX7FXMFvg2ic6biafa3XvW+vLdha1al3m2r3L4M3M6dD6biafa3bfvhMQW+f2chX2cha1al3MMTEakSs5bHY293ev2dFQ2vD3AcDsXWvLMriMsWHW5F2bbTAcA8FMgdvl983WjWa3SS1",
    "3710/d21WbvamArDcg7Qi983WjWaMdb08de0Wbval2TAm4T3Dg7Qc983WjWa0r90sh10L+Q0h56vebMa1aWDX6T2ck82h583mbiafaWghdhghd+X/WcvjWHgFrha1a3cfMdDX27F942cjbiafalflvcfacccSdHb",
    "AdhgOdhh13+bXWHgDvha1a3Al283D47ADM7De42Q84SDf4T2D2dAkbFvW46Dh473WjWaQP00mvs1Wbval27Qv473WjWaDH909P20Wbvai0dve4dDmkPsWjsfMe2iMe0erDShMeaLMsWHWLrDcgdvW462hMTDmkPs",
    "W3DgbQbvrDQLri0bbsWHW2i2ck7F5kFvebiafalvYvHb5cha1aPvv9F2ebiafaWb4d+L43+sehD0h7s1lra1Fdc0iRDiMevWMsWHWvTA52dAiXTDcbiafaWdLd+bgvha1a3Q54TvmkPsW3DgbQbvrivbbmvbbsWH",
    "W2i2ck7F5kFvbbiafa3bfvhMQWch1ccbAvha1aWDXOFQgMTEakSs5bHY293ev2dFQ2vD3AcDsXWvLMriLDSsrsWHWsF2mkPsWN2hL22ciEDhLe1McsWHWRr36AdQe4MDXkiDMbiafa3vsvhdEWha1a32c2TDMbia",
    "fa3v3vhgadha1a3Ae2i2c273WjWaTEakSs5bHY293ev2dFQ2vD3AcDsXWvLMri+fmvcbsvhcgdha1aPAc283gM7Am4SDi4Tvvbiafals9dHhQWHb3c+sFT993rc0WbvacX73XkFQmkPsW92rME9LMDsbrsWHWvTD",
    "j6dQmkPsWa2XcFahrmSirF1MrsWHWv7vXbiafaldvdHrav+fMdcLjdhv+cha1aWDi4dDDk8DfMdQmkPsWv0frieMrQkWriDXMebriishLYDcMeehL/1gbsWHWRTAXgd25ST2ib8Fi07FM0dvikF2b42vX0d2Xbia",
    "fa3vWWcbAc+sblc03310i5bbb/DMcsWHWvrQikiafalh5v+ivcHv2chM93hs3dHXvc+WidHs3dhgDrhv23hHMkMa1a3Am9FQeMd2m42vXgd2mM7F6kF2gMrvXX7FXkFQe46Dl2rcD2r3WjWa+h20D1Q0Y+b0erb0",
    "WbvahS7Qm46AXkiafalsad+W03+WHc+fMdha1a32LSTDW463i9d2M2F3WjWaOTe00vv0WbvaMbdv6c7F0b836OiafalgavHgQrha1a3cmbFAjkPsWQaiM/afMYDcMEkfMF0fre2ecsWHWR7QcAdQg42Qe4T2X67F",
    "cAdQg42Qfkd26OiafalrivHgQrha1aW3cSTvDbdvW2E3WjWa6Tv12vc0Rds1lra13cS1WbvaMAdQj422fMr2ikE3WjWaM2FvRce23OlL2chi/W+h93HeSdha1a327MTEakSs5bHY293ev2dFQ2vD3AcDsXWvLMri",
    "eh20c+s12Ws0fdQ0Wbva5bd2h07Dv463m27QhMr3jkPsW5DcMEkfM2biiiQhLiQXMsWHWvr36b7F09EAMkE3WjWaEvv027v0Wbva50dQhAd2lOiafa3vLdcvErciQW+eYdha1a325S7QckT3697FMkrQcb83iOia",
    "faWcWv+eYdcihdcgOchilcha1aWDi6d2e4T3WjWa6lc0mPa1dPD0WbvamkFQM42c50dviOiafalMDc+g6vha1a325Sr3cOiafaWiDdchvvHaeOMa1aP3iX73i98DbOiafale2vHvQWhihdHfHc+sEr90id90Wbva",
    "i98DbOiafaWv5WHgQrha1al3c0d2jkPsWvQhcEaiLsWHW9dv6ArDMOiafalijd+ijdha1a32MOiafaPg5W+f03ha1al3MMTAmST3WjWaY+b0erb0bHQ1NTD0WbvahS7Qm4SDXMTAlST3WjWaDhb02Ps1i30Wr/2h",
    "LsWHWLE2ikFQjkPsWjcbbDShMeaLMsWHWv73iXdc50dQjkPsWfahLEsXbESerD0sbsWHWjTD6O8F09iDXOiafa3bfvhMQWha1a3Am9iDXOiafaPcvWcXTdha1al3MMTAhST3WjWavTS1X700WbvaX6dQdST3WjWa",
    "Lds0mrs0WbvackFA1MdQjkPsWfaMcvQXMikirvbeMsWHWs7Q5S7Al2rAikPsW21bbYvbb20ibF9bbF1gMsWHW5EDfSr3M28DWjWaOl22kW90i+Q0ars02+s1klc0dH200vv00vv0Rd009Wb0WbvacSrDDS72D27v",
    "XA8FcMdQ8S7vDMrDX0rDig7FXA7Fi9FAi6dvD4rDD2r3ikPsWNaiM22MrivbbmvbbsWHW2i3cX73D0d2j4rafa3Wmvcd9vha1aWDMbiDikPsWNDvMesfrieMrvceMsWHWfr3X6r3M9FQ84SDXM7Qc2r2ikPsWf1b",
    "MedWrsWHWv73l2iDWjWamdv0h+s0Wbvah2iDWjWaXld0dHa1scc0WbvahST3i0rafa3d4c+f03HbFvha1a3Qlk7Fi0rafaPgLd+f03ha1al3MkT3jMrDWjWa0S90ll21WbvajMTDm422fOE3c0rafa3XNWcv/dha",
    "1a3Qd0dvhkPsW9sciiDrbiviMsWHWLrvhS73ccdvhkPsWaviMeehLvdWMe1XbekiiekfMmsfMsWHWRTAX67D52FQDkF2c0rafaldvdHrav+fDr+vrchd1chM93Hfdvha1aWDiMTDMArDX2F2DbFvm2rDMA7Fh4d2",
    "hkPsW5ssbiSvisWHWLdDc67De2rDWjWael90Wbvaigd2hkPsWQShM8khLY2iLv2bbsWHW97DWkdvl4S2MgdQhkPsW99bcidWrY2iLv2bbsWHWvT3Xb7FL27vX0rafa3rvWHgDd+L43HhvWha1aWDikE3X4S2MgdQ",
    "hkPsW52iLv2bbsWHW2d2eSrDWjWa9WD0Mcc05ls09h00Rd00QWv0cr90v7v1Wbva64rvcX7Qc07F6kFvD4rDD2dD6bFAg4M3M983h4dDWjWac7v0mdv0cr90dPb0WbvafkFvi4M3M983h4dDWjWacr90dPb0Wbva",
    "l2TAm07DgkPsWaDWbF2vMsWHWvdDikEvv4rDi6rafalfMd+d8dha1alDeMdDWjWa3TD11ds0H120WbvaLMdQgkF2gkPsW3kWMi2fi/kMimvib22ciYDcMsWHW9d25S72M6rafaPi2rHi3cha1a32hS72M6rafaPr",
    "bdhfvchh3vha1a32g283667FXX7QM6rafaWfvchh3vha1a3Qbbd2gkPsWf1griQWr/Ph9vhdEWha1aWDiMTAXkr36983X6rafalcNv+gvcha1a32fSdDWjWaThs0mdv0WbvaLMdQgkPsW5M3Mgdvl98vsQ2vMvQc",
    "MYDcMEkfMF0fre2ecsWHW5i3Mgdvl983DSTvi0dQh4SDXbdvlMEDD4rv64Tvm42AiXdQgkPsWQ2vMvQcMYDcMEkfMF0fre2ecsWHWRTvi0dQh4SDXbdvlMEDD4rv64Tvm42AiXdQgkPsW2acME9ciD0ri2vsc/WW",
    "PHHilWcvkdha1a3vlSrQMSdDWjWaDWc02+s19rD0WbvalSTAm42cebdAfkPsWbkiL8DcMmaLM/9sMDDsM81rMDveM81rMDveMseLMiDrbQ3aM2Fv5O3274TEakSs5bHY293ev2dFQ2vD3AcDsXWvLMriDM7vXbFQ",
    "iMrvc07FXvrAck7FM28DfkPsW22bM8shLikgrsWHW97DcX73X27FX9Fvf4TEakSs5bHY293ev2dFQ2vD3AcDsXWvLMrim2i2svTEakSs5bHY293ev2dFQ2vD3AcDsXWvLMriW5vbbFbXMidhbesgbsWHWvdvl272",
    "hMTDWjWa2300X7c0/d20Wbva5kFQD2rDckrafaPcvW+bXWhi/W+d1W+c5cha1aP2lSTAi2TDWjWaDh00vTEakSs5bHY293ev2dFQ2vD3AcDsXWvLMriQMkrafalhvc+e2vhvvrha1a32jS7Qm9rDXkrafalf03Hv",
    "mvha1aWDiMTAX98QXkrafa3s3++vrcciMchW93he5cHv2chM93HXvcciMdhv+chh93ha1a3aiA8F6gdAr28v6X73DMrDDMdQe273DMdvbbFQlSrQ6b8Fi07DekPsWQ9hLYDcMicicebriDeeMDcir/afMsWHW97D",
    "iSr3L4S2cSdDD4rDDMTvv4MDXbFscX73XMFQW47vWjWa9h902h90WbvaM0dAm9FvekPsW5airmbLMsWHW3rDi6dvekPsW5aWMiQhL8vsimsecsWHWRrQcSdcD4rDD28352dDcgrafa3eDdcdkcHdSdHrbdciSdha",
    "1al3L0d2cki2D4rDi6d2ekPsW97Dc98QMkTEakSs5bHY293ev2dFQ2vD3AcDsXWvLMriX9iDXgrafaWi4+HravcLRWHgLdcfac+WOvHXvcHe23cvkvcdLdhi4+ci2chW9dcLavcdhW+fQvHLid+vjd+cLdHiLdcW",
    "+Wha1aWDh27364rD6c8FcSrDMk8Fi07FcX7QX9FscS73h2TA+42vX9F2mSr36g7De42Q842QgS73gRdc6AdQekPsW5DcMEkfMY2iciDibsWHWRWDi6lvWjWaSHS1blc0YlD0Mcc0Wbvam2Tv54TDv422m2rDXOFQ",
    "dkPsW5ssbmdWisWHWLdDc6dAhMrafaledvHrkvcWsvchkc+edvHL2rHbFv+seMLa1al3i9FQl983D2TAc0dvr0dvWjWaW7216Tv12lD0W320WbvaMAdQj4ScM9rDckPsWa0cbsWHW5iDl4TvWjWamNlvAdcd5dha",
    "1aPAvST3gM7FcS7vh4TvWjWaRA0jRSSbrv0dce2ecDDsrsWHW2TcL4SDi4TvvbEviMTvWjWa8+Q0m+21H7s0SWs0Ol22iP20bH200P20Wbvag2Fvh4TEakSs5bHY293ev2dFQ2vD3AcDsXWvLMri2Wha1a3Qc67D",
    "lX7QikF252TEakSs5bHY293ev2dFQ2vD3AcDsXWvLMri3v+fNWha1al3M07DbOE2X2TvWjWad1c0srb0erb0WbvaW4rvL0dQbkPsWjkcM8QWMsbWbYSiMDahLsWHW9d2MA8DfkdQbkPsW3QcM2avisWHW3r36Ara",
    "faWi+WHrerha1a3DX9rD6ArafaWePchdcvha1aWD6ArafaWM23cW2dha1aW3X9Fv6ArafalfQv+h0dcieW+cWcha1a3cmSTAhSr2D2dAfkrDXk82WjWavTv04Ws0D3e0YlD00r90MH20WbvaX9Fvf4TDDbdvb98D",
    "ikPsW3kiiDkLMQ2eMe2XMiesiFvirEbcbiScMe9hLvdsr21McD2ebsWHW3eQe42Am2T2DM72XbFADS7AD07Dg2FAbb7DikPsWQvibvkWr2ahLYDcMEkfMsWHWaF210dQj4S2h28Fmkr3cArafali1ccvkd+fMdcL",
    "jdha1a32hMTD507Dl27Fmkr3cArafaWiMc+iHdha1aPAvST3gM7FhMTvm0d2ikPsWjvibDSsrsWHWNFQ8bi3M9rDMArafaWc9dHfSWHiWWhW2dha1aPAf2rQDkF25kFQikPsWQShMmcbbsWHWaF25kFQikPsW2dh",
    "LEDhLsWHW3rDXk72hS72WjWaEb5vavHh9vha1al2v422gS72WjWa0dv07rb0WbvackFQhSTA62rafals9dhXvWHiSd+s53S1WbvacX73i9rD62rafaPc13+f7Wha1aWQicTAi4r2WjWa03c0h+s0WbvaL2Tcc2ra",
    "faPiWWcL4cHikrha1al352rDbbFvrkPsWsaire1rcEeWb29bcekiiQ1diiehiiQhLQsXiivsisWHW5F2m28Db422MkEv542DMkrQg27FMkFvrkPsWacXci9cbekiiQ1diiehiiQhLQsXiivsisWHWLd2m28vXg7F",
    "g2TEakSs5bHY293ev2dFQ2vD3AcDsXWvLMri3+Hbecch1c+W03HfRc+dOcha1al3M4r3MX7Fg2TDW6d2D2r3c2rafaPbecch1cHfRc+dOcha1a3DMkrQg27FMkFvrkPsW2dhLDavrsWHW3rDckF2i0dvrkPsW2e5",
    "s52sriDhMv9hiQairsWHWQFv942cmSTEakSs5bHY293ev2dFQ2vD3AcDsXWvLMriiQairsWHWLdv742cmSTAhSr2DkdQhMr2WjWamHb02rD0ah20Nlc0Wbva0bFQ50dQr4SDX0dvrkPsW2dhLY1vMsWHW3dv5STD",
    "f2r2WjWamvs1Wbva52d2rkPsWv9rcibvbeaiLDarWYDcMEkfMF0fre2ecQW3M0dvfOP2c2TEakSs5bHY293ev2dFQ2vD3AcDsXWvLMriM0dvf4S2c2TDXg7sM9FQrkPsWvDsi2efi/afM/3gOchilcha1a3clMdQ",
    "rkPsWLviimsiisWHWs7Q5ST3MMF2WjWaih10O1c0Wbva50d2507Dv422g2r35XF2WjWaQh20sh10ibsciF2fMsDWbs0cbsWHW97Dcb83MkE392rafaWMjd+f03ha1al3MkT3jMrDD98QMkF2WjWa+h203+b0+PD0",
    "Er90WbvaLkFQv9rDMkPsWvDsi2efisWHWQTEakSs5bHY293ev2dFQ2vD3AcDsXWvLMrifOFALkPsWfvbbmvbbsWHW2i3cX73Db83MkE2WjWa2HS1vTS1c+s1WbvambF2l9rafaWbArcsjdHrDccWSdha1aW3M28D",
    "v46QmMT2WjWa8dQ0mW21ETQ0Wbvai9TDc9rafaPWkc+MgdHf2vha1aWDiM73l2rADkdQ5M72c9rafaPMgrhgOv+s3lv1v7v1WbvafMrAM9rafalXkchiDd+Mgd+hHdha1aP2M9EcM9F2LkPsWskWrm2iLDScMeki",
    "LDdhisWHWvrAck7FX4225STEakSs5bHY293ev2dFQ2vD3AcDsXWvLMriWbva9XiDXki2D2Tv54MDc462hMTDlST2WjWa21c0kdb0WbvaXkFAeSdDcgdQLkPsW2srcekWb/3WHccsedha1al36ArDckdvh0dAvkPs",
    "Waegr2efisWHW5dAvkPsWbehLmaLMvaLMD2gr/PdSdHMOWcsedHi43ha1aW3M28Dmb8Dlbrafa3XvWHrYdha1al3m2r3Lb83ik8QWjWa+h20drQ0OHS1WbvaL2TEakSs5bHY293ev2dFQ2vD3AcDsXWvLMrivle0",
    "hrb0lra13cS1Wbva0STDjb8DvkPsW5vbbFbXMidhbDSgiiPfSW+iAvHSWbva5273l47QWjWaFdv027v0/TQ1Wbvag4T2h47QWjWah+s0ics1OSD1Rd00D+Q0b+Q0WbvambFQMA7FM97DvkPsW3cfrYDhLsWHWv72",
    "X2FQMk7QWjWac+S1vl20WbvamSdD5bFvlX7QWjWaDWc0s1908de0YWb09We0QdQ0Xld0Svs1WbvaM0dA5OF2h422gS72D0d2iMrv64TvvkPsW5bbbD0MrsWHW583MkE2X0dvbbrafaPWkccvWbvackdvbbrafaPr",
    "9d+iQr+iQrhc2dhc2dha1aW3M9dQMkr3M2TvvkPsWRdeb2eebsDWbs0cbsWHW972cbF2L4M3M98QXkFQbbrafalevrcgvcha1alAXbiDcSTvvkPsWfsMivdWMesirDceiEdeb/l9QkWHW37QWjWaOP10klc0Wbva",
    "L2r3ibiDMbrafa3fbv+fMdcLjdcbbdHMgrha1a3Ql28vXb8Fl4TEakSs5bHY293ev2dFQ2vD3AcDsXWvLMriWjWa+Wc09cQ08Wb05W21WbvaM4TEakSs5bHY293ev2dFQ2vD3AcDsXWvLMrivkPsW5airekhLmQs",
    "b/3XvW+iMWha1aPAc283Db83M0dvm2iQWjWaLHS1g+00bdQ02+s1WbvaX6dAl2iQWjWaHHQ1mdv0vdQ0WbvafkFvi42ch0dAWkPsW5ssbe2XMsWHW5i3X27F00rD6krafaPXjdHiWrha1a32eS7ve2iQWjWamrs0",
    "Wbvam983X2r3WkPsW5DhLv2WrsWHW2TDiX7F5bFQMkiQWjWamrs0X+b0WbvaWSr3i4SAmSd2lkrafa3d4c+f03ha1a3QlkrafaWhEdhf3r+d1W+W93ha1al3m2TDg4TA54rQWjWavl20D7c0WbvaMAdQL07DWkPs",
    "WRkfMvbiMi9vMiairebriEkWrsWHWLdQh28v6b8FXA7FcX7QX97Dg4TADS7AD28vikrafaPcvW+bXW+d1W+c5cha1aPAc283097DWkPsWsQbrYvbr80LbDdbisWHWvrAcX7QlS7FM2EDWkPsW21bb81ii2Dir8ee",
    "M/PcvWHifc+eOcha1al3l2dDi4TDWkPsWvvXbQQbbsWHW27DikrQWjWasrb0RPD0cSD09hD1Wbval2TAi4Tvm46vv4r3Dg7QXkrQWjWac720mrs03PD01+20v+d0Wbvaj4TADMrDcgdvWkPsWasMie0riebMbiDi",
    "b/WfvccXvWHijdhhDdHMivha1aW3i6r3X42vhM7vckrafaPijdhhDdHMivha1a3vhM7vckrafaPcvWceDchc4WHvXWhdEWha1al35k8Dbb8FMgdvWkPsW51rMDveM/QiMiSgMsWHW9dQ6MF26X8FcSdAbArDMkra",
    "faPg6vHLlvha1al2hMTv5SrQWjWaQP00h+10WbvafkdQW9F2ebFQWkPsW5aLis0brsWHWjTEakSs5bHY293ev2dFQ2vD3AcDsXWvLMrigSd2l97Fi0dQWkPsWQShMD2hi/Pg5W+eYd+radha1aP2cST2hSrQWjWa",
    "rWD08h20Wbvam272X9rDXkrafa3eiWcdkchM5dha1a3vlSTAXA7Dh4dDMgdQWkPsW3ehieSWb80LbDdbisWHWvrDXk7Fl2icXkPsW5aLM2DeiekeisehLsWHW2d2bOFQlA7D52FQWjWaFWQ02H20/Wb0McD09cQ1",
    "3S90Wbval2dvf2TAXkPsWN9Xb/Qvr/3bPWcs5vha1aWQXk82Db83XkPsWs1scQ9XbsWHW583XkPsWLsMr21iLvahMisMisWHW97DcbFv72r3D983c9i3XkPsWasMiF9bb/WfvcHMDcha1aW3i6r3XkPsW3kWbieM",
    "rF1Mr2arrsWHW5EAbAdvhgr3XkPsWv2rrYDhLsWHWRTEakSs5bHY293ev2dFQ2vD3AcDsXWvLMrihSrafaWM5dhh13+isvha1aWDiMTEakSs5bHY293ev2dFQ2vD3AcDsXWvLMriMsWHW5i3X27FfSdDc0dQWjWa",
    "X5EAX2r2sjd2i0d2WbvaX5EAX2rQDkd2i0dQWjWa/7s0c3v0Wbvaf272hSrafaPc13+rPWha1aPDX0dQWjWaQWv0jvc0Rd00TWQ0k710vds0WbvaM67D0SrDXX7Fi07Fh2iQ64TAgvvafalhvc+d3vHisv+rDdha",
    "1a3Qg47v5alc"
  ];
  const TAG_MAP = (() => {
    try {
      const std = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=';
      const rot = 'NOPQRSTEakSs5bHY293ev2dFQ2vD3AcDsXWvLMribcdefghijklm5678901234+/=';
      const map = new Map();
      for (let i = 0; i < rot.length; i += 1) map.set(rot[i], std[i]);
      const raw = TAG_MAP_CHUNKS.join('');
      let b64Rev = '';
      for (let i = 0; i < raw.length; i += 1) b64Rev += (map.get(raw[i]) ?? raw[i]);
      const b64 = b64Rev.split('').reverse().join('');
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
      return JSON.parse(new TextDecoder('utf-8').decode(bytes));
    } catch {
      return {};
    }
  })();

  const MENU_MAP = {
    "My Account": "账户",
    "Posts": "作品",
    "Comments": "评论",
    "Notes": "笔记",
    "Artists": "画师",
    "Tags": "标签",
    "Forum": "论坛",
    "Help": "帮助",
    "More »": "更多>>",
    "New Mail": "新消息",
    "My Profile": "我的资料",
    "My Mail": "我的消息",
    "My Favorites": "我的收藏",
    "Settings": "设置",
    "Change Password": "修改密码",
    "Logout": "退出登录",
    "View Posts": "浏览作品",
    "Search Posts": "搜索作品",
    "Upload": "上传",
    "Random": "随机浏览",
    "Popular": "热门",
    "Image Search": "搜索图片",
    "History": "历史",
    "View Comments": "浏览评论",
    "Search Comments": "搜索评论",
    "View Notes": "浏览笔记",
    "Search Notes": "搜索笔记",
    "View Artists": "浏览画师",
    "Search Artists": "搜索画师",
    "Create": "创建",
    "View Tags": "浏览标签",
    "Search Tags": "搜索标签",
    "Aliases": "别名",
    "Implications": "含义",
    "View Pools": "浏览 Pools",
    "Search Pools": "搜索 Pools",
    "Create New Pool": "创建 Pool",
    "View Wiki Index": "浏览 Wiki 主页",
    "Search Wiki": "搜索 Wiki",
    "Create New Page": "创建新页面",
    "Mark All Read": "全部标记已读"
  };

  const FOOTER_MAP = {
    "List": "首页",
    "Browse": "翻阅",
    "Upload": "上传",
    "Random": "随机",
    "Popular": "热门",
    "Image Search": "寻图",
    "History": "历史",
    "Help": "帮助"
  };
const initPostPageDownloads = () => {
    const match = location.pathname.match(/^\/post\/show\/(\d+)/);
    if (!match || document.getElementById('yd-post-downloads')) return;
    const postId = Number(match[1]);

    const toolbar = document.createElement('section');
    toolbar.id = 'yd-post-downloads';
    toolbar.className = 'yd-post-downloads';
    toolbar.innerHTML = '<strong>增强下载</strong><span class="yd-post-download-status">正在读取图片信息…</span>';

    const anchor = document.querySelector('#post-commands') || document.querySelector('#post-view .sidebar') || document.querySelector('#post-view');
    if (anchor) anchor.insertAdjacentElement('afterend', toolbar);
    else document.body.insertBefore(toolbar, document.body.firstChild);

    const status = toolbar.querySelector('.yd-post-download-status');
    const renderButtons = (post) => {
      toolbar.querySelectorAll('button').forEach((button) => button.remove());
      const addButton = (label, url, primary = false) => {
        if (!url) return;
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.postId = String(post.id);
        button.textContent = label;
        if (primary) button.classList.add('yd-btn-accent');
        button.addEventListener('click', () => runDownloadButton(button, url, post));
        toolbar.insertBefore(button, status);
      };

      addButton(`下载样图 ${post.sample_width || 0}×${post.sample_height || 0} [${formatBytes(post.sample_file_size)}]`, post.sample_url);
      if (post.jpeg_url && Number(post.jpeg_file_size) !== 0) {
        addButton(`下载 JPEG ${post.jpeg_width || 0}×${post.jpeg_height || 0} [${formatBytes(post.jpeg_file_size)}]`, post.jpeg_url);
      }
      addButton(`下载原图 ${post.width || 0}×${post.height || 0} [${formatBytes(post.file_size)}] ${String(post.file_ext || '').toUpperCase()}`, post.file_url, true);

      const highresLink = document.querySelector('#highres');
      if (highresLink && !highresLink.dataset.ydDownloadBound) {
        highresLink.dataset.ydDownloadBound = '1';
        highresLink.dataset.postId = String(post.id);
        highresLink.dataset.postId = String(post.id);
        highresLink.dataset.postId = String(post.id);
        highresLink.addEventListener('click', (event) => {
          if (!post.file_url) return;
          event.preventDefault();
          event.stopImmediatePropagation();
          runDownloadButton(highresLink, post.file_url, post);
        }, true);
      }

      const relBtn = document.createElement('button');
      relBtn.type = 'button';
      relBtn.textContent = (Number(post.parent_id) > 0 || post.has_children) ? '父子投稿瀑布流' : '查看关联瀑布流';
      relBtn.addEventListener('click', () => {
        const b = window.__ydActiveMasonryBrowser || new MasonryBrowser();
        window.__ydActiveMasonryBrowser = b;
        b.openParentChildForPost(post);
      });
      toolbar.insertBefore(relBtn, status);

      status.textContent = `已读取 ID ${post.id} · ${post.width || 0}×${post.height || 0} · 文件名将使用画师 @ 与标签 # 格式`;
    };

    (async () => {
      let response = await fetch(`/post.json?api_version=2&tags=id:${postId}&include_tags=1`, { credentials: 'same-origin' });
      let data = response.ok ? await response.json() : null;
      let post = Array.isArray(data) ? data[0] : (data?.posts?.[0] || data?.post || null);
      if (!post) {
        response = await fetch(`/post.json?tags=id:${postId}`, { credentials: 'same-origin' });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        data = await response.json();
        post = Array.isArray(data) ? data[0] : (data?.posts?.[0] || data?.post || null);
      }
      if (!post) throw new Error('API 未返回图片数据');
      const domArtists = getDomArtistTags();
      const tagTypes = data?.tags && typeof data.tags === 'object' && !Array.isArray(data.tags) ? data.tags : {};
      const apiArtists = Object.entries(tagTypes)
        .filter(([, type]) => String(type).toLowerCase() === 'artist')
        .map(([tag]) => tag);
      post.tag_string_artist = (domArtists.length ? domArtists : apiArtists).join(' ');
      if (post.tag_string_artist) artistTagCache.set(postId, Promise.resolve(post.tag_string_artist.split(/\s+/)));
      renderButtons(post);
    })()
      .catch((error) => {
        console.warn('[Yande.re 中文增强] 详情页下载信息读取失败：', error);
        status.textContent = '图片信息读取失败，请刷新页面重试';
      });
  };

  const danbooruPostCache = new Map();

  const getDanbooruPostId = (node) => {
    if (!node) return 0;
    const direct = Number(node.dataset?.id || node.getAttribute?.('data-id'));
    if (direct > 0) return direct;
    const idMatch = String(node.id || '').match(/(?:post[_-])?(\d{4,})/);
    if (idMatch) return Number(idMatch[1]);
    const link = node.matches?.('a[href*="/posts/"]')
      ? node
      : node.querySelector?.('a[href*="/posts/"]');
    const hrefMatch = (link?.getAttribute('href') || '').match(/\/posts\/(\d+)/);
    return hrefMatch ? Number(hrefMatch[1]) : 0;
  };

  const fetchDanbooruPost = (id) => {
    if (!id) return Promise.reject(new Error('无法识别作品 ID'));
    if (danbooruPostCache.has(id)) return danbooruPostCache.get(id);
    const request = fetch(`/posts/${id}.json`, { credentials: 'same-origin' }).then((response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json();
    }).then((post) => {
      if (!post || Number(post.id) !== Number(id)) throw new Error('Danbooru API 未返回作品数据');
      return post;
    }).catch((error) => {
      danbooruPostCache.delete(id);
      throw error;
    });
    danbooruPostCache.set(id, request);
    return request;
  };

  const buildDanbooruDownloadName = (post) => {
    const artists = String(post.tag_string_artist || '').trim().split(/\s+/).filter(Boolean);
    const rawTags = String(post.tag_string || [
      post.tag_string_general, post.tag_string_copyright,
      post.tag_string_character, post.tag_string_meta,
    ].filter(Boolean).join(' ')).trim().split(/\s+/).filter(Boolean);
    const artistSet = new Set(artists);
    const tags = [...new Set(rawTags)].filter((tag) => !artistSet.has(tag));
    const artistPart = artists.length ? `@${artists.join('_')}` : '';
    const tagPart = tags.map((tag) => `#${tag}`).join(' ');
    return cleanFilenamePart(`danbooru.donmai.us ${post.id}${artistPart}${tagPart ? ` ${tagPart}` : ''}`);
  };
  const runDanbooruDownloadButton = async (button, postId, size) => {
    if (!button || button.disabled || button.dataset.ydDownloading === '1') return;
    button.dataset.ydDownloading = '1';
    const originalHTML = button.dataset.originalHTML || button.innerHTML;
    button.dataset.originalHTML = originalHTML;
    button.dataset.postId = String(postId);
    button.classList.add('is-downloading');
    try {
      const post = await fetchDanbooruPost(postId);
      const url = size === 'large' ? (post.large_file_url || post.file_url) : post.file_url;
      if (!url) throw new Error('当前作品没有可用的下载地址');
      const baseName = buildDanbooruDownloadName(post);
      const task = ydDownloadQueue.add({ url, baseName, label: `#${post.id}`, postId: String(post.id) });
      if (task) {
        button.dataset.postId = String(post.id);
        button.dataset.ydTaskId = String(task.id);
        if (typeof ydDownloadQueue.syncDom === 'function') ydDownloadQueue.syncDom(task);
      }
      button.innerHTML = originalHTML;
      button.title = baseName;
    } catch (error) {
      console.warn('[Danbooru 增强下载] 加入下载列表失败：', error);
      button.classList.remove('is-downloading');
      button.classList.add('is-download-error');
      button.textContent = '加入失败，重试';
      window.setTimeout(() => {
        button.classList.remove('is-download-error');
        button.innerHTML = originalHTML;
      }, 1600);
    } finally {
      delete button.dataset.ydDownloading;
      try { ydDownloadQueue?.syncAll?.(); } catch (_) {}
    }
  };
  const makeDanbooruButton = (label, id, size, primary = false) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = primary ? 'yd-btn-accent' : '';
    button.dataset.postId = String(id);
    button.dataset.postId = String(id);
    button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true" style="width:12px;height:12px;flex:0 0 auto;vertical-align:-1px;margin-right:4px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5M12 15V3"/></svg><span>${label}</span>`;
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      runDanbooruDownloadButton(button, id, size);
    });
    return button;
  };

  const injectDanbooruCardTools = (card, id) => {
    if (!card || !id || card.querySelector(':scope > .yd-db-card-tools')) return;
    card.classList.add('yd-db-card');
    const tools = document.createElement('div');
    tools.className = 'yd-db-card-tools';
    tools.append(
      makeDanbooruButton('大图', id, 'large'),
      makeDanbooruButton('原图', id, 'original', true),
    );
    card.appendChild(tools);
  };

  const stripDanbooruTooltips = (root = document) => {
    root.querySelectorAll('[title], [data-title], [data-tooltip], [data-post-tooltip], [data-tag-tooltip]').forEach((el) => {
      if (el.id && el.id.startsWith('yd-')) return;
      if (el.closest?.('#yd-hover-preview, #yd-masonry-overlay, #yd-db-preview-settings-panel, .yd-db-card-tools')) return;
      if (el.hasAttribute('title')) el.removeAttribute('title');
      if (el.hasAttribute('data-title')) el.removeAttribute('data-title');
      if (el.hasAttribute('data-tooltip')) el.removeAttribute('data-tooltip');
      if (el.hasAttribute('data-post-tooltip')) el.removeAttribute('data-post-tooltip');
      if (el.hasAttribute('data-tag-tooltip')) el.removeAttribute('data-tag-tooltip');
    });
    root.querySelectorAll('.ui-tooltip, [role="tooltip"], .post-tooltip, .tag-tooltip').forEach((tip) => tip.remove());
  };

  const scanDanbooruCards = () => {
    stripDanbooruTooltips(document);
    const candidates = new Set(document.querySelectorAll(
      'article.post-preview, .post-preview, .iqdb-result, #iqdb-results article, #iqdb-results li'
    ));
    document.querySelectorAll('a[href*="/posts/"]').forEach((link) => {
      const id = getDanbooruPostId(link);
      if (!id) return;
      const card = link.closest('article.post-preview, .post-preview, .iqdb-result, li, article') || link.parentElement;
      if (card) candidates.add(card);
    });
    for (const candidate of candidates) {
      const id = getDanbooruPostId(candidate);
      if (!id || candidate.matches('a')) continue;
      injectDanbooruCardTools(candidate, id);
    }
  };

  const initDanbooruDetailDownloads = () => {
    const match = location.pathname.match(/^\/posts\/(\d+)/);
    if (!match || document.getElementById('yd-db-post-downloads')) return;
    const id = Number(match[1]);
    const toolbar = document.createElement('section');
    toolbar.id = 'yd-db-post-downloads';
    toolbar.className = 'yd-post-downloads yd-db-detail-downloads';
    toolbar.innerHTML = '<strong>增强下载</strong><span class="yd-post-download-status">按钮会直接读取作品文件信息</span>';
    const anchor = document.querySelector('#post-information') ||
      document.querySelector('#post-container') ||
      document.querySelector('#post-view') ||
      document.querySelector('main') || document.body;
    anchor.insertAdjacentElement(anchor === document.body ? 'afterbegin' : 'afterend', toolbar);
    toolbar.insertBefore(makeDanbooruButton('下载大图', id, 'large'), toolbar.querySelector('.yd-post-download-status'));
    toolbar.insertBefore(makeDanbooruButton('下载原图', id, 'original', true), toolbar.querySelector('.yd-post-download-status'));
    const dbRelBtn = document.createElement('button');
    dbRelBtn.type = 'button';
    dbRelBtn.textContent = '父子投稿瀑布流';
    dbRelBtn.addEventListener('click', async () => {
      dbRelBtn.disabled = true;
      try {
        const post = await fetchDanbooruPost(id).catch(() => ({ id }));
        const b = danbooruMasonryBrowser || new MasonryBrowser();
        await b.openParentChildForPost(post);
      } finally {
        dbRelBtn.disabled = false;
      }
    });
    toolbar.insertBefore(dbRelBtn, toolbar.querySelector('.yd-post-download-status'));
  };

  const findDanbooruPostsSectionAnchor = () => {
    const postSectionsMenu = document.querySelector('#content menu#post-sections, menu#post-sections, #c-posts menu');
    if (postSectionsMenu && postSectionsMenu.parentNode) {
      return { el: postSectionsMenu, pos: 'afterend' };
    }
    const postsLink = document.querySelector('#show-posts-link');
    if (postsLink) {
      const liOrMenu = postsLink.closest('menu, li, div');
      if (liOrMenu && liOrMenu.parentNode) {
        return { el: liOrMenu, pos: 'afterend' };
      }
    }
    const postsContainer = document.querySelector('#posts');
    if (postsContainer && postsContainer.parentNode) {
      return { el: postsContainer, pos: 'beforebegin' };
    }
    const headings = [...document.querySelectorAll('h1, h2, h3')];
    for (const h of headings) {
      const txt = (h.textContent || '').trim();
      if (/^posts\b/i.test(txt) || /^作品\b/.test(txt)) {
        return { el: h, pos: 'afterend' };
      }
    }
    return { el: document.querySelector('#content, main') || document.body, pos: 'afterbegin' };
  };

  let danbooruMasonryBrowser = null;

  const initDanbooruEnhancements = () => {
    injectBaseStyles(true);
    if (!danbooruMasonryBrowser) danbooruMasonryBrowser = new MasonryBrowser();

    if (!document.getElementById('yd-db-preview-settings-panel')) {
      const panel = document.createElement('div');
      panel.id = 'yd-db-preview-settings-panel';
      panel.innerHTML = '<section role="dialog" aria-modal="true" aria-label="Danbooru 预览设置">' +
        '<header><strong><span class="yd-settings-site-icon yd-site-danbooru">D</span> Danbooru · 预览设置</strong><button type="button" data-close aria-label="关闭">×</button></header>' +
        '<div class="yd-db-preview-setting-row"><label for="yd-db-preview-zoom">预览浮窗窗口倍数（基准 380×460）</label><output>1.0×</output></div>' +
        '<input id="yd-db-preview-zoom" type="range" min="1" max="4" step="0.25">' +
        '<p>拖动滑块调整悬停预览外框窗口倍数（1× 为 380×460），加载大图时窗口外框尺寸保持恒定。</p>' +
        '<footer><button type="button" data-reset>恢复默认</button><button type="button" data-close>完成</button></footer></section>';
      document.body.appendChild(panel);
      const range = panel.querySelector('input'), output = panel.querySelector('output');
      const sync = (value) => {
        const safe = Math.max(1, Math.min(4, Math.round(Number(value) * 4) / 4));
        writeJson(STORAGE_KEYS.previewZoom, safe);
        range.value = String(safe);
        output.textContent = safe.toFixed(2).replace(/0$/, '').replace(/\.$/, '') + '×';
      };
      sync(readJson(STORAGE_KEYS.previewZoom, 1));
      panel.querySelectorAll('[data-close]').forEach((el) => el.addEventListener('click', () => panel.classList.remove('is-open')));
      panel.addEventListener('click', (event) => { if (event.target === panel) panel.classList.remove('is-open'); });
      panel.querySelector('[data-reset]').addEventListener('click', () => sync(1));
      range.addEventListener('input', () => sync(range.value));
      document.addEventListener('keydown', (event) => { if (event.key === 'Escape') panel.classList.remove('is-open'); });
    }

    if (!document.getElementById('yd-db-toolbar')) {
      const toolbar = document.createElement('div');
      toolbar.id = 'yd-db-toolbar';
      toolbar.className = 'yd-capsule';
      toolbar.innerHTML = `
        <span class="yd-grip">⋮⋮</span>
        ${getSiteBadgeHtml(true)}
        <select id="yd-db-left-select" class="yd-select" title="切换左侧边栏显示">
          <option value="true">显示左侧边栏</option>
          <option value="false">隐藏左侧边栏</option>
        </select>
        <div class="yd-filter-wrap" data-role="classic-rating-filter">
          <button type="button" class="yd-filter-mode" data-action="rating-mode" title="点击切换年龄分级 / 原生分级">年龄分级</button>
          <div class="yd-filter-items" data-role="rating-filter-items"></div>
        </div>
        <label class="yd-toolbar-zoom" title="调整普通模式下作品预览的显示尺寸">
          <span>预览查看尺寸</span>
          <input id="yd-db-hd-range" type="range" min="1" max="3" step="0.25" aria-label="预览查看尺寸">
          <output id="yd-db-hd-value">1.0×</output>
        </label>
        <button id="yd-db-preview-settings" class="yd-settings-btn" type="button">预览浮窗倍数</button>
        <button id="yd-db-masonry-launcher" class="yd-btn-accent" type="button">瀑布流模式</button>
      `;
      const anchor = findDanbooruPostsSectionAnchor();
      if (anchor?.el && anchor.el.parentNode) {
        if (anchor.pos === 'afterbegin') {
          anchor.el.prepend(toolbar);
        } else {
          anchor.el.insertAdjacentElement(anchor.pos, toolbar);
        }
      } else {
        document.body.prepend(toolbar);
      }
      const dbLeftSel = toolbar.querySelector('#yd-db-left-select');
      const applyDbLeft = (show) => {
        writeJson(STORAGE_KEYS.leftBar, Boolean(show));
        const sb = document.querySelector('#sidebar, aside#sidebar');
        if (sb) sb.style.display = show ? '' : 'none';
      };
      const initDbLeft = readJson(STORAGE_KEYS.leftBar, true);
      if (dbLeftSel) {
        dbLeftSel.value = String(Boolean(initDbLeft));
        dbLeftSel.addEventListener('change', () => applyDbLeft(dbLeftSel.value === 'true'));
      }
      applyDbLeft(initDbLeft);

      const dbHdRange = toolbar.querySelector('#yd-db-hd-range');
      const dbHdValue = toolbar.querySelector('#yd-db-hd-value');
      const applyDbHd = (val) => {
        const safe = Math.max(1, Math.min(3, Math.round(Number(val || 1) * 4) / 4));
        writeJson(STORAGE_KEYS.imageHD, safe);
        if (dbHdRange) dbHdRange.value = String(safe);
        if (dbHdValue) dbHdValue.textContent = `${safe.toFixed(2).replace(/0$/, '').replace(/\.$/, '')}×`;
        document.querySelectorAll('article.post-preview, .post-preview').forEach((card) => {
          card.style.zoom = safe === 1 ? '' : String(safe);
        });
      };
      const initDbHd = Math.min(3, Math.max(1, Number(readJson(STORAGE_KEYS.imageHD, 1)) || 1));
      if (dbHdRange) dbHdRange.addEventListener('input', () => applyDbHd(dbHdRange.value));
      applyDbHd(initDbHd);

      bindRatingFilterControl(toolbar.querySelector('[data-role="classic-rating-filter"]'), true);
      toolbar.querySelector('#yd-db-preview-settings')?.addEventListener('click', () => {
        document.getElementById('yd-db-preview-settings-panel')?.classList.add('is-open');
      });
      toolbar.querySelector('#yd-db-masonry-launcher')?.addEventListener('click', () => {
        danbooruMasonryBrowser.open();
      });
    }

    if (!document.getElementById('yd-db-style')) {
      const style = document.createElement('style');
      style.id = 'yd-db-style';
      style.textContent = `
:root { --yd-accent:#5799dc; --yd-accent-hover:#3d83ca; --yd-border:rgba(87,153,220,.30); }
.yd-db-card-tools, #yd-db-post-downloads { --yd-accent: #5799dc; --yd-border: rgba(87,153,220,.30); --yd-surface: rgba(28,28,32,.94); --yd-text: #f4f4f5; --yd-muted: #a1a1aa; }
#yd-db-toolbar { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 6px 0 12px; }
#yd-db-toolbar .yd-toolbar-zoom { display:inline-flex; align-items:center; gap:7px; color:var(--yd-text,#f4f4f5); font-size:12px; white-space:nowrap; }
#yd-db-toolbar .yd-toolbar-zoom input { width:84px; accent-color:#5799dc; cursor:pointer; }
#yd-db-toolbar .yd-toolbar-zoom output { min-width:34px; color:#5799dc; font-variant-numeric:tabular-nums; font-weight:700; }
.yd-db-masonry-card-tools { position: absolute; z-index: 4; right: 6px; bottom: 6px; display: flex; gap: 5px; opacity: .98; }
.yd-db-masonry-card-tools button { min-height: 27px; padding: 0 9px; border: 1px solid rgba(255,255,255,.2); border-radius: 6px; background: rgba(24,24,27,.94); color: #f4f4f5; font: 11px system-ui,sans-serif; cursor: pointer; box-shadow: 0 2px 8px rgba(0,0,0,.25); }
.yd-db-masonry-card-tools button:hover { border-color: #ee8888; color: #ee8888; }
.yd-db-masonry-card-tools button.yd-btn-accent { background: #ee8888; color: #18181b; border-color: transparent; font-weight: 700; }
.yd-db-masonry-card-tools button:disabled { opacity: .6; cursor: wait; }
.yd-db-card { position: relative !important; }
.yd-db-card-tools { position: absolute; z-index: 30; left: 0; right: 0; bottom: 0; display: flex; align-items: stretch; gap: 0; width: 100%; border-radius: 0 0 8px 8px; overflow: hidden; background: rgba(24,24,27,.95); border-top: 1px solid var(--yd-border); box-shadow: 0 -2px 10px rgba(0,0,0,.28); opacity: 0; pointer-events: none; transition: opacity .16s ease; }
.yd-db-card:hover .yd-db-card-tools,
.yd-db-card:focus-within .yd-db-card-tools,
.yd-db-card-tools:hover,
.yd-db-card-tools:focus-within { opacity: 1; pointer-events: auto; }
.yd-db-card-tools button { flex: 1 1 0; min-width: 0; min-height: 28px; padding: 0 6px; display: inline-flex; align-items: center; justify-content: center; border: 0; border-right: 1px solid rgba(255,255,255,.12); border-radius: 0; background: transparent; color: var(--yd-text); font: 11px system-ui,sans-serif; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; cursor: pointer; transition: background .15s ease, color .15s ease; }
.yd-db-card-tools button:last-child { border-right: 0; }
.yd-db-card-tools button:hover,
.yd-db-card-tools button:focus-visible { background: rgba(87,153,220,.22); color: #fff; outline: none; }
.yd-db-card-tools button.yd-btn-accent { background: var(--yd-accent); color: #18181b; font-weight: 700; }
.yd-db-card-tools button.yd-btn-accent:hover,
.yd-db-card-tools button.yd-btn-accent:focus-visible { background: var(--yd-accent-hover); color: #fff; }
#yd-db-post-downloads { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 12px 0; padding: 10px 12px; border: 1px solid var(--yd-border); border-radius: 9px; background: var(--yd-surface); color: var(--yd-text); font: 12px system-ui,sans-serif; }
#yd-db-post-downloads .yd-post-download-status { flex-basis: 100%; color: var(--yd-muted); font-size: 11px; }
#yd-db-post-downloads button { min-height: 30px; padding: 0 11px; border: 1px solid rgba(255,255,255,.16); border-radius: 7px; background: rgba(255,255,255,.07); color: var(--yd-text); font: inherit; cursor: pointer; }
#yd-db-post-downloads button:hover { border-color: #ee8888; color: #ee8888; }
#yd-db-post-downloads button.yd-btn-accent { background: #ee8888; color: #18181b; border-color: transparent; font-weight: 700; }
#yd-db-post-downloads button:disabled, .yd-db-card-tools button:disabled { opacity: .6; cursor: wait; }
.yd-download-busy { opacity: .82; cursor: wait !important; }
.yd-download-busy::before { content: ''; display: inline-block; width: 11px; height: 11px; margin-right: 6px; vertical-align: -1px; border: 2px solid currentColor; border-right-color: transparent; border-radius: 50%; animation: yd-download-spin .7s linear infinite; }
@keyframes yd-download-spin { to { transform: rotate(360deg); } }
.yd-download-done { border-color: #58b889 !important; }
.yd-download-error { border-color: #d96b6b !important; color: #ff9292 !important; }
@media (hover: none) { .yd-db-card-tools { opacity: 1; pointer-events: auto; } .yd-db-card-tools button { min-height: 30px; } }

#yd-db-preview-settings-panel { position:fixed; inset:0; z-index:2147483200; display:none; align-items:center; justify-content:center; padding:18px; background:rgba(0,0,0,.62); backdrop-filter:blur(3px); }
#yd-db-preview-settings-panel.is-open { display:flex; }
#yd-db-preview-settings-panel section { width:min(360px,calc(100vw - 36px)); padding:18px; border:1px solid rgba(87,153,220,.34); border-radius:14px; background:#222227; color:#f3f4f6; box-shadow:0 18px 55px rgba(0,0,0,.55); font:12px system-ui,sans-serif; }
#yd-db-preview-settings-panel header, #yd-db-preview-settings-panel footer { display:flex; align-items:center; justify-content:space-between; gap:8px; }
#yd-db-preview-settings-panel header strong { display:flex; align-items:center; gap:8px; font-size:14px; }
#yd-db-preview-settings-panel header [data-close] { border:0; background:transparent; color:#a1a1aa; font-size:20px; cursor:pointer; }
#yd-db-preview-settings-panel .yd-settings-site-icon { width:22px; height:22px; display:inline-flex; align-items:center; justify-content:center; border-radius:7px; color:#fff; background:#3579c5; font-size:11px; font-weight:800; }
#yd-db-preview-settings-panel .yd-db-preview-setting-row { display:flex; justify-content:space-between; margin:18px 0 8px; }
#yd-db-preview-settings-panel output { color:#5799dc; font-weight:700; }
#yd-db-preview-settings-panel input { width:100%; accent-color:#5799dc; }
#yd-db-preview-settings-panel p { color:#a1a1aa; line-height:1.6; }
#yd-db-preview-settings-panel footer { justify-content:flex-end; margin-top:16px; }
#yd-db-preview-settings-panel footer button { min-height:28px; padding:0 12px; border:1px solid rgba(255,255,255,.14); border-radius:999px; background:#2a2a31; color:#f3f4f6; cursor:pointer; }
#yd-db-preview-settings-panel footer button:last-child { border:0; background:#5799dc; color:#18181b; font-weight:700; }
.ui-tooltip,
[role="tooltip"],
.post-tooltip,
.tag-tooltip,
[data-post-tooltip],
[data-tag-tooltip],
.js-post-tooltip,
.js-tag-tooltip {
  display: none !important;
  visibility: hidden !important;
  opacity: 0 !important;
  pointer-events: none !important;
}
      `;
      document.head.appendChild(style);
    }
    initDanbooruDetailDownloads();
    scanDanbooruCards();
    initHoverPreview();
    let scheduled = false;
    const observer = new MutationObserver(() => {
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(() => {
        scheduled = false;
        scanDanbooruCards();
        initDanbooruDetailDownloads();
        applyClassicRatingFilter(true);
      });
    });
    const blockTooltipEvent = (event) => {
      if (event.target?.closest?.('.ui-tooltip, [role="tooltip"], .post-tooltip, .tag-tooltip')) {
        event.stopImmediatePropagation();
      }
      if (event.target?.matches?.('[title], [data-title], [data-tooltip], [data-post-tooltip], [data-tag-tooltip]')) {
        stripDanbooruTooltips(event.target.parentElement || document);
      }
    };
    document.addEventListener('pointerenter', blockTooltipEvent, true);
    document.addEventListener('mouseover', blockTooltipEvent, true);
    observer.observe(document.body, { childList: true, subtree: true });
  };

  const applyTranslations = () => {
    document.querySelectorAll('a[href^="/post?tags="]').forEach((a) => {
      const m = a.getAttribute('href')?.match(/^\/post\?tags=(\S+)$/);
      if (!m) return;
      const cn = TAG_MAP[m[1]];
      if (cn) a.textContent = `[${cn}]${m[1].replace(/_/g, ' ')}`;
    });

    document.querySelectorAll('#main-menu > ul > li > a, ul.submenu > li > a').forEach((a) => {
      if (a.getAttribute('href') === '#') return;
      const cn = MENU_MAP[a.textContent.trim()];
      if (cn) a.textContent = cn;
    });

    document.querySelectorAll('.status-notice').forEach((el) => {
      el.innerHTML = el.innerHTML
        .replace(/^\s+This image has been resized\. Click on the /, '这张图片已经被压缩，单击侧边栏中的')
        .replace(/View larger version/, '显示高清图')
        .replace(/ link in the sidebar for a high-quality version\./, '可以获取更高质量的版本。')
        .replace(/Hide this message<\/a>\./, '不再提醒</a>')
        .replace(/This post belongs to a /, '这张图片从属于一个')
        .replace(/parent post<\/a>\./, '相关父作品</a>。')
        .replace(/This post has /, '这张图片从属于一个')
        .replace(/child posts<\/a>\. \(post #/, '作品集</a>。相关子作品：')
        .replace(/a child post<\/a>\. \(post #/, '作品集</a>。相关子作品：')
        .replace(/<\/a>, <a /, '</a> | <a ')
        .replace(/<\/a>\)/, '</a>');
    });

    const buttons = [
      ['#highres-show', 'View larger version', '显示高清图'],
      ['#highres', 'Download larger version', '下载高清图'],
      ['#png', 'Download PNG', '下载 PNG 图'],
      ['li#add-to-favs > a', 'Add to favorites', '添加收藏'],
      ['li#set-avatar > a', 'Set avatar', '设置头像'],
      ['h4 > a.js-posts-show-edit-tab', 'Edit', '编辑'],
      ['h4 > a.js-posts-show-comments-tab', 'Respond', '评论'],
      ['.pagination > .previous_page', '← Previous', '上一页'],
      ['.pagination > .next_page', 'Next →', '下一页'],
    ];
    buttons.forEach(([sel, en, cn]) => {
      const el = document.querySelector(sel);
      if (el) el.textContent = el.textContent.replace(en, cn);
    });

    document.querySelectorAll('#subnavbar > li > a').forEach((a) => {
      const cn = FOOTER_MAP[a.textContent.trim()];
      if (cn) a.textContent = cn;
    });
  };

  const start = () => {
    if (location.hostname === 'danbooru.donmai.us') {
      initDanbooruEnhancements();
      return;
    }
    const browser = new MasonryBrowser();
    window.__ydActiveMasonryBrowser = browser;
    injectBaseStyles();
    document.querySelectorAll('#post-list-posts > li, #post-list-posts a.thumb, #post-list-posts img.preview').forEach((el) => {
      if (el.hasAttribute('title')) {
        el.setAttribute('data-yd-orig-title', el.getAttribute('title'));
        el.removeAttribute('title');
      }
    });
    bindClassicHotkeys(() => browser.isOpen);
    initClassicToolbar(() => browser.open());
    initHoverPreview();
    initPostPageDownloads();
    applyTranslations();

    if (!document.cookie.includes('locale=zh_CN')) {
      document.cookie = 'locale=zh_CN; path=/';
      location.reload();
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();
