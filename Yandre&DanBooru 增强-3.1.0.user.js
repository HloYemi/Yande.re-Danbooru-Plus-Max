// ==UserScript==
// @name         Yandre&DanBooru 增强
// @namespace    com.coderzhaoziwei.yandere
// @version      3.3.0
// @author       Coder Zhao coderzhaoziwei@outlook.com
// @description  Yande.re / Konachan / Danbooru 下载增强 | 瀑布流 | 高清预览
// @homepage     https://greasyfork.org/scripts/421970
// @license      MIT
// @match        https://yande.re/*
// @match        https://danbooru.donmai.us/*
// @exclude      https://yande.re/forum/*
// @match        https://konachan.com/*
// @exclude      https://konachan.com/forum/*
// @match        https://konachan.net/*
// @exclude      https://konachan.net/forum/*
// @supportURL   https://github.com/coderzhaoziwei/yande-re-chinese-patch/issues
// @grant        GM_download
// @downloadURL https://update.greasyfork.org/scripts/421970/Yandere%20%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87.user.js
// @updateURL https://update.greasyfork.org/scripts/421970/Yandere%20%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87.meta.js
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
    imageHD: 'yd_show_image_hd',
    lightBlur: 'yd_light_blur',
    cols: 'yd_masonry_cols',
    previewZoom: 'yd_hover_preview_zoom',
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

  const cleanFilenamePart = (value) => String(value || '')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/[\s\u3000]+/g, ' ')
    .trim();

  const splitPostTags = (post, artistOverride = null) => {
    const rawTags = Array.isArray(post?.tags)
      ? post.tags
      : String(post?.tags || '').split(/\s+/);
    const allTags = [...new Set(rawTags.map((tag) => cleanFilenamePart(tag)).filter(Boolean))];

    // 仅使用明确的 artist 分类；普通标签中即使出现画师名，也不猜测其身份。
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
    // Yande.re 详情页会把画师标签放在 li.tag-type-artist 中；这是页面实际使用的分类标记。
    const items = [...document.querySelectorAll('li.tag-type-artist')];
    const names = [];
    for (const item of items) {
      const postTagLink = item.querySelector('a[href*="/post?tags="]');
      const artistLink = item.querySelector('a[href*="/artist/show?name="]');
      let name = '';
      if (postTagLink) {
        try {
          name = new URL(postTagLink.href, location.origin).searchParams.get('tags') || '';
        } catch {}
      }
      if (!name && artistLink) {
        try {
          name = new URL(artistLink.href, location.origin).searchParams.get('name') || '';
        } catch {}
      }
      name = name.trim();
      if (name) names.push(name);
    }
    return [...new Set(names)];
  };

  const getPostArtistTags = async (post) => {
    const id = Number(post?.id);
    // 优先读取详情页明确标记的 artist 分类，避免把同名普通标签误判或漏判。
    const domArtists = getDomArtistTags();
    if (domArtists.length && (!id || !/yande\.re$/i.test(location.hostname) || Number(location.pathname.match(/\/post\/show\/(\d+)/)?.[1]) === id)) {
      return domArtists;
    }
    const direct = post?.tag_string_artist ?? post?.tagStringArtist ?? post?.artist_tags ?? post?.artists;
    if (direct && (Array.isArray(direct) ? direct.length : String(direct).trim())) {
      return (Array.isArray(direct) ? direct : String(direct).split(/\s+/)).filter(Boolean);
    }
    if (!id || !/yande\.re$/i.test(location.hostname)) return [];
    if (artistTagCache.has(id)) return artistTagCache.get(id);

    const request = (async () => {
      try {
        const response = await fetch(`/post.json?api_version=2&tags=id:${id}&include_tags=1`, { credentials: 'same-origin' });
        if (!response.ok) return [];
        const data = await response.json();
        const typedTags = data?.tags;
        if (!typedTags || typeof typedTags !== 'object' || Array.isArray(typedTags)) return [];
        return Object.entries(typedTags)
          .filter(([, type]) => String(type).toLowerCase() === 'artist')
          .map(([tag]) => tag);
      } catch (error) {
        console.warn('[Yande.re 中文增强] 获取画师分类失败：', error);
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
    return cleanFilenamePart(`yande.re ${post?.id || 'unknown'}${artistPart}${tagPart ? ` ${tagPart}` : ''}`);
  };

  const triggerPostDownload = async (url, post) => {
    if (!url) throw new Error('下载地址不存在');
    // 先使用已缓存的画师分类；缺失时才读取详情页/API。
    const artists = await getPostArtistTags(post);
    return triggerDownload(url, buildDownloadName(post, artists));
  };

  const triggerDownload = (url, baseName) => new Promise((resolve, reject) => {
    if (!url) return reject(new Error('下载地址不存在'));
    const extMatch = url.match(/\.(png|jpe?g|webp|gif)(?:[?#].*)?$/i);
    const filename = extMatch ? `${baseName}.${extMatch[1].toLowerCase()}` : baseName;
    if (typeof GM_download === 'function') {
      try {
        GM_download({
          url,
          name: filename,
          saveAs: false,
          timeout: 0,
          onload: () => resolve({ completed: true, filename }),
          onerror: (error) => reject(error instanceof Error ? error : new Error('下载失败')),
          ontimeout: () => reject(new Error('下载超时')),
        });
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
      resolve({ completed: false, filename });
    } catch (error) {
      reject(error);
    }
  });

  const runDownloadButton = async (button, url, post) => {
    if (!button || button.disabled || button.dataset.ydDownloading === '1') return;
    button.dataset.ydDownloading = '1';
    const originalLabel = button.dataset.originalLabel || button.textContent.trim();
    button.dataset.originalLabel = originalLabel;
    button.disabled = true;
    button.classList.add('yd-download-busy');
    button.setAttribute('aria-busy', 'true');
    button.textContent = '准备下载…';
    try {
      const result = await triggerPostDownload(url, post);
      button.classList.remove('yd-download-busy');
      button.classList.add('yd-download-done');
      button.textContent = result?.completed ? '下载完成' : '已交给浏览器';
      button.title = result?.filename || '';
    } catch (error) {
      console.warn('[Yande.re 中文增强] 下载失败：', error);
      button.classList.remove('yd-download-busy');
      button.classList.add('yd-download-error');
      button.textContent = '下载失败，重试';
    } finally {
      button.removeAttribute('aria-busy');
      window.setTimeout(() => {
        button.disabled = false;
        delete button.dataset.ydDownloading;
        button.classList.remove('yd-download-done', 'yd-download-error', 'yd-download-busy');
        button.textContent = originalLabel;
      }, 1800);
    }
  };

  const resolveSourceUrl = (source) => {
    if (!source) return '';
    const pxMatch = source.match(
      /^https:\/\/i\.pximg\.net\/img-original\/img\/[\d/]{19}\/(\d+)_p\d+\.(jpg|png)$/i
    );
    return pxMatch ? `https://pixiv.net/artworks/${pxMatch[1]}` : source;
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

#post-list { display: flex; flex-direction: row; }
#post-list > .sidebar { width: auto; max-width: 200px; flex: 0 0 auto; }
#post-list > .content { width: auto; flex: 1 1 auto; }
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
.javascript-hide[data-yd-rating-e="true"] { display: block !important; position: relative; }
.javascript-hide[data-yd-rating-e="true"]::after {
  content: "";
  position: absolute;
  inset: 0;
  box-shadow: 0 0 12px rgba(238, 136, 136, 0.75) inset;
  pointer-events: none;
}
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
.yd-settings-title { font-size:14px; font-weight:700; }
.yd-settings-close { border:0; background:transparent; color:var(--yd-muted); font-size:20px; cursor:pointer; }
.yd-settings-row { display:flex; align-items:center; justify-content:space-between; gap:12px; margin:12px 0 8px; font-size:12px; }
.yd-settings-value { color:var(--yd-accent); font-variant-numeric:tabular-nums; font-weight:700; }
.yd-settings-range { width:100%; accent-color:var(--yd-accent); cursor:pointer; }
.yd-settings-hint { margin-top:8px; color:var(--yd-muted); font-size:11px; line-height:1.6; }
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
  opacity: 0.88;
  transition: filter 0.38s ease, transform 0.38s ease, opacity 0.38s ease;
}
@keyframes yd-skeleton-pulse {
  0%, 100% { background-color: #222; }
  50% { background-color: #383838; }
}
.yd-card-box img.yd-img-loading {
  animation: yd-skeleton-pulse 1.5s infinite ease-in-out;
}
#yd-masonry-overlay.yd-light-blur .yd-card-box img:not(.yd-img-sharp) {
  filter: blur(3px);
}
.yd-card-box img.yd-img-sharp {
  filter: blur(0);
  transform: scale(1);
  opacity: 1;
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
  max-height: 94vh;
  padding: 12px;
  border-radius: 12px;
  background: var(--yd-surface);
  border: 1px solid var(--yd-border);
  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.65);
}
.yd-stage {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  max-height: 76vh;
  overflow: hidden;
  border-radius: 8px;
  background: #111114;
  cursor: grab;
  touch-action: none;
}
.yd-stage.is-dragging { cursor: grabbing; }
.yd-stage img {
  max-width: 100%;
  max-height: 76vh;
  width: auto;
  height: auto;
  object-fit: contain;
  display: block;
  user-select: none;
  -webkit-user-drag: none;
}
.yd-dock {
  width: 100%;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 12px;
  border-radius: 8px;
  background: var(--yd-surface-elev);
}
.yd-dock-group {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

#yd-hover-preview {
  position: fixed;
  z-index: 2147483100;
  display: none;
  pointer-events: none;
  padding: 6px;
  border-radius: 10px;
  background: rgba(20, 20, 24, 0.96);
  border: 1px solid var(--yd-border);
  box-shadow: 0 12px 36px rgba(0, 0, 0, 0.65);
  width: max-content;
  max-width: 76vw;
  max-height: 94vh;
  pointer-events: auto;
  overflow: hidden;
}
.yd-hover-stage {
  max-width: 75vw;
  max-height: calc(94vh - 46px);
  overflow: auto;
  border-radius: 6px;
  background: #111114;
  scrollbar-width: thin;
  scrollbar-color: rgba(238,136,136,.55) rgba(255,255,255,.06);
}
#yd-hover-preview img {
  display: block;
  max-width: 75vw;
  max-height: calc(94vh - 46px);
  width: auto;
  height: auto;
  object-fit: contain;
  border-radius: 6px;
  transform-origin: top left;
}
.yd-hover-tools {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 2px 0 6px;
}
.yd-hover-tools button {
  min-width: 28px;
  height: 25px;
  padding: 0 8px;
  border: 1px solid rgba(255,255,255,.13);
  border-radius: 6px;
  background: rgba(255,255,255,.07);
  color: #f4f4f5;
  font: 12px system-ui, sans-serif;
  cursor: pointer;
  transition: background .15s ease, border-color .15s ease, color .15s ease;
}
.yd-hover-tools button:hover {
  background: rgba(238,136,136,.18);
  border-color: var(--yd-accent);
  color: var(--yd-accent);
}
.yd-hover-zoom-label {
  min-width: 42px;
  color: var(--yd-text);
  font: 11px system-ui, sans-serif;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
#yd-hover-preview.is-visible { display: block; }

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
      const hoverStart = fullCss.indexOf('.yd-hover-stage', overlayStart);
      const badgeStart = fullCss.indexOf('.yd-badge {', hoverStart);
      style.textContent = `
:root { --yd-accent:#ee8888; --yd-accent-hover:#d96b6b; --yd-bg:#18181b; --yd-surface:#222227; --yd-surface-elev:#2a2a31; --yd-border:rgba(238,136,136,.24); --yd-text:#f3f4f6; --yd-muted:#9ca3af; }
body.yd-browse-lock { overflow:hidden !important; margin:0 !important; padding:0 !important; }
.yd-capsule { display:inline-flex; align-items:center; gap:8px; padding:5px 10px 5px 12px; border-radius:999px; background:var(--yd-surface); border:1px solid var(--yd-border); color:var(--yd-text); user-select:none; }
.yd-grip { color:var(--yd-muted); font-size:12px; letter-spacing:1px; line-height:1; }
.yd-btn-accent { height:28px; padding:0 14px; border-radius:999px; border:0; background:var(--yd-accent); color:#18181b; font-size:12px; font-weight:700; cursor:pointer; }
.yd-btn-ghost { height:28px; padding:0 11px; border-radius:999px; border:1px solid rgba(255,255,255,.14); background:var(--yd-surface-elev); color:var(--yd-text); font-size:12px; cursor:pointer; }
.yd-select { height:28px; padding:0 10px; border-radius:999px; border:1px solid rgba(255,255,255,.14); background:var(--yd-bg); color:var(--yd-text); font-size:12px; cursor:pointer; }
.yd-blur-toggle { display:inline-flex; align-items:center; gap:5px; color:var(--yd-text); font-size:12px; white-space:nowrap; cursor:pointer; }
.yd-blur-toggle input { width:15px; height:15px; margin:0; accent-color:var(--yd-accent); cursor:pointer; }
${overlayStart >= 0 && hoverStart > overlayStart ? fullCss.slice(overlayStart, hoverStart) : ''}
${badgeStart >= 0 ? fullCss.slice(badgeStart) : ''}
`;
    }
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

    const preview = document.createElement('div');
    preview.id = 'yd-hover-preview';
    preview.innerHTML = `<div class="yd-hover-stage"><img alt="悬浮大图预览"></div>`;
    document.body.appendChild(preview);

    const image = preview.querySelector('img');
    const stage = preview.querySelector('.yd-hover-stage');
    let activeThumb = null;
    let hideTimer = null;
    const getPreviewZoom = () => Math.max(1, Math.min(4, Number(readJson(STORAGE_KEYS.previewZoom, 1)) || 1));

    const applyZoom = () => {
      image.style.zoom = String(getPreviewZoom());
      stage.scrollTop = 0;
      stage.scrollLeft = 0;
    };

    const scheduleHide = () => {
      clearTimeout(hideTimer);
      hideTimer = setTimeout(() => {
        preview.classList.remove('is-visible');
        image.removeAttribute('src');
        activeThumb = null;
      }, 180);
    };

    preview.addEventListener('mouseenter', () => clearTimeout(hideTimer));
    preview.addEventListener('mouseleave', scheduleHide);

    const showPreview = (thumb) => {
      const img = thumb.querySelector('img');
      if (!img) return;
      const fastUrl = img.currentSrc || img.src || img.getAttribute('data-src') || '';
      if (!fastUrl) return;
      if (image.src !== fastUrl) image.src = fastUrl;
      applyZoom();

      const rect = thumb.getBoundingClientRect();
      preview.classList.add('is-visible');
      const previewWidth = preview.offsetWidth;
      const previewHeight = preview.offsetHeight;
      const gap = 16;
      let left = rect.right + gap;
      if (left + previewWidth > window.innerWidth - 12) left = rect.left - previewWidth - gap;
      left = Math.max(12, Math.min(left, window.innerWidth - previewWidth - 12));
      const top = Math.max(12, Math.min(rect.top, window.innerHeight - previewHeight - 12));
      preview.style.left = `${left}px`;
      preview.style.top = `${top}px`;
      activeThumb = thumb;
    };

    document.addEventListener('mouseover', (e) => {
      const thumb = e.target.closest('#post-list-posts a.thumb');
      if (!thumb) return;
      clearTimeout(hideTimer);
      showPreview(thumb);
    });

    document.addEventListener('mouseout', (e) => {
      const thumb = e.target.closest('#post-list-posts a.thumb');
      if (!thumb || thumb !== activeThumb) return;
      if (preview.contains(e.relatedTarget)) return;
      scheduleHide();
    });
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
        <option value="false">隐藏左栏</option>
        <option value="true">显示左栏</option>
      </select>
      <select id="yd-rating-e-select" class="yd-select">
        <option value="false">隐藏默认</option>
        <option value="true">显示全部</option>
      </select>
      <select id="yd-hd-select" class="yd-select">
        <option value="0">默认尺寸</option>
        <option value="1">二倍尺寸</option>
        <option value="2">三倍尺寸</option>
        <option value="3">四倍尺寸</option>
      </select>
      <button id="yd-settings-open" class="yd-settings-btn" type="button">设置</button>
      <button id="yd-enter-browse" class="yd-btn-accent" type="button">打开瀑布流</button>
    `;
    postList.parentNode.insertBefore(toolbar, postList);

    const settings = document.createElement('div');
    settings.id = 'yd-settings-panel';
    settings.innerHTML = `
      <section class="yd-settings-card" role="dialog" aria-modal="true" aria-label="脚本设置">
        <div class="yd-settings-head">
          <span class="yd-settings-title">脚本设置</span>
          <button type="button" class="yd-settings-close" data-settings-close aria-label="关闭">×</button>
        </div>
        <div class="yd-settings-row">
          <label for="yd-preview-zoom">悬浮预览倍率</label>
          <span class="yd-settings-value" data-preview-zoom-value>1.0×</span>
        </div>
        <input id="yd-preview-zoom" class="yd-settings-range" type="range" min="1" max="4" step="0.25">
        <div class="yd-settings-hint">调整鼠标悬停缩略图时的预览大小。设置会自动保存，预览窗口本身不放置操作按钮。</div>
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
    };
    syncZoomSetting(readJson(STORAGE_KEYS.previewZoom, 1));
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
    const applyRatingE = (val) => {
      writeJson(STORAGE_KEYS.ratingE, Boolean(val));
      document.querySelectorAll('.javascript-hide').forEach((el) => {
        el.setAttribute('data-yd-rating-e', String(Boolean(val)));
      });
    };
    const applyHD = (idx) => {
      const safeIdx = Math.max(0, Math.min(3, Number(idx) || 0));
      writeJson(STORAGE_KEYS.imageHD, safeIdx);
      document.querySelectorAll('#post-list-posts > li > .inner').forEach((el) => {
        el.setAttribute('data-yd-hd', String(safeIdx));
      });
    };
    const leftSel = document.getElementById('yd-left-select');
    const ratingESel = document.getElementById('yd-rating-e-select');
    const hdSel = document.getElementById('yd-hd-select');

    const initLeft = readJson(STORAGE_KEYS.leftBar, true);
    const initRatingE = readJson(STORAGE_KEYS.ratingE, true);
    const initHD = readJson(STORAGE_KEYS.imageHD, 0);
    leftSel.value = String(Boolean(initLeft));
    ratingESel.value = String(Boolean(initRatingE));
    hdSel.value = String(initHD);
    applyLeft(initLeft);
    applyRatingE(initRatingE);
    applyHD(initHD);
    leftSel.addEventListener('change', () => applyLeft(leftSel.value === 'true'));
    ratingESel.addEventListener('change', () => applyRatingE(ratingESel.value === 'true'));
    hdSel.addEventListener('change', () => applyHD(hdSel.value));
    document.getElementById('yd-enter-browse').addEventListener('click', onEnterBrowse);
  };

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

      this.showQ = Boolean(readJson(STORAGE_KEYS.ratingQ, true));
      this.showE = Boolean(readJson(STORAGE_KEYS.ratingE, false));
      this.colsCount = Math.max(2, Math.min(12, Number(readJson(STORAGE_KEYS.cols, 5)) || 5));
      this.lightBlur = Boolean(readJson(STORAGE_KEYS.lightBlur, true));

      this.isOpen = false;
      this.loading = false;
      this.noMore = false;
      this.userScrolled = false;
      this.activeIndex = -1;

      this.overlay = null;
      this.scrollArea = null;
      this.gridEl = null;
      this.footerEl = null;
      this.statEl = null;
      this.qBtn = null;
      this.eBtn = null;
      this.colSelect = null;

      this.lightbox = null;
      this.stageEl = null;
      this.stageImg = null;
      this.zoomScale = 1;
      this.panX = 0;
      this.panY = 0;
      this.dockMeta = null;
      this.dockActions = null;

      this.observer = null;
      this.loadObserver = null;
      this.pollTimer = null;
      this.initialized = false;
    }

    isAllowed(post) {
      if (!post) return false;
      if (post.rating === 's') return true;
      if (post.rating === 'q') return this.showQ;
      if (post.rating === 'e') return this.showE;
      return true;
    }

    getCardUrl(post) {
      if (!post) return '';
      if (this.isDanbooru) return post.preview_file_url || post.large_file_url || post.file_url || '';
      // 卡片先加载轻量预览图，避免一开始就请求较大的样图。
      return post.preview_url || post.sample_url || post.jpeg_url || post.file_url || '';
    }

    getCardUpgradeUrl(post) {
      if (!post) return '';
      if (this.isDanbooru) {
        const previewUrl = post.preview_file_url || post.large_file_url || post.file_url || '';
        const largeUrl = post.large_file_url || post.file_url || '';
        return largeUrl && largeUrl !== previewUrl ? largeUrl : '';
      }
      // 预览图显示后，再在后台加载样图并替换。
      const previewUrl = post.preview_url || post.sample_url || post.jpeg_url || post.file_url || '';
      const sampleUrl = post.sample_url || post.jpeg_url || post.file_url || '';
      return sampleUrl && sampleUrl !== previewUrl ? sampleUrl : '';
    }

    getViewerUrl(post) {
      if (!post) return '';
      if (this.isDanbooru) return post.large_file_url || post.file_url || post.preview_file_url || '';
      return post.sample_url || post.jpeg_url || post.preview_url || post.file_url || '';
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
            <button type="button" class="yd-btn-ghost" data-action="exit">退出浏览</button>
          </div>
          <span class="yd-stat" data-role="stat">0 Posts</span>
          <button type="button" class="yd-btn-ghost" data-action="q">擦边</button>
          <button type="button" class="yd-btn-ghost" data-action="e">NSFW</button>
          <select class="yd-select" data-role="cols" aria-label="列数">
            ${[2, 3, 4, 5, 6, 8, 10, 12]
              .map((n) => `<option value="${n}">${n}列</option>`)
              .join('')}
          </select>
          <label class="yd-blur-toggle" title="瀑布流预览图使用 3px 轻度模糊，清晰图不受影响">
            <input type="checkbox" data-role="light-blur">
            <span>轻度模糊</span>
          </label>
          <span class="yd-spacer"></span>
          <span class="yd-ver">v3.3.0</span>
        </div>
        <div class="yd-masonry-scroll" data-role="scroll">
          <div class="yd-masonry-grid" data-role="grid"></div>
          <div class="yd-load-footer" data-role="footer">向下滚动加载更多</div>
        </div>
        <div class="yd-lightbox" data-role="lightbox">
          <div class="yd-lightbox-panel">
            <div class="yd-stage" data-role="stage">
              <img alt="preview" data-role="stage-img" />
            </div>
            <div class="yd-dock">
              <div class="yd-dock-group" data-role="dock-meta"></div>
              <div class="yd-dock-group" data-role="dock-actions"></div>
            </div>
          </div>
        </div>
      `;
      document.body.appendChild(overlay);

      this.overlay = overlay;
      this.scrollArea = overlay.querySelector('[data-role="scroll"]');
      this.gridEl = overlay.querySelector('[data-role="grid"]');
      this.footerEl = overlay.querySelector('[data-role="footer"]');
      this.statEl = overlay.querySelector('[data-role="stat"]');
      this.qBtn = overlay.querySelector('[data-action="q"]');
      this.eBtn = overlay.querySelector('[data-action="e"]');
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
      this.dockMeta = overlay.querySelector('[data-role="dock-meta"]');
      this.dockActions = overlay.querySelector('[data-role="dock-actions"]');

      this.colSelect.value = String(this.colsCount);
      this.syncFilterButtons();

      overlay.querySelector('[data-action="exit"]').addEventListener('click', () => this.close());
      this.qBtn.addEventListener('click', () => {
        this.showQ = !this.showQ;
        writeJson(STORAGE_KEYS.ratingQ, this.showQ);
        this.syncFilterButtons();
        this.renderGrid();
      });
      this.eBtn.addEventListener('click', () => {
        this.showE = !this.showE;
        writeJson(STORAGE_KEYS.ratingE, this.showE);
        this.syncFilterButtons();
        this.renderGrid();
      });
      this.colSelect.addEventListener('change', () => {
        this.colsCount = Math.max(2, Math.min(12, Number(this.colSelect.value) || 5));
        writeJson(STORAGE_KEYS.cols, this.colsCount);
        this.renderGrid();
      });

      // 用滚动容器内的哨兵触发预加载，避免每次滚动都执行几何计算。
      // 内容不足一屏时也会自动补齐，避免必须先滚动才能加载下一页。
      this.loadObserver = new IntersectionObserver((entries) => {
        if (!this.isOpen || this.loading || this.noMore) return;
        if (entries.some((entry) => entry.isIntersecting)) this.fetchPage(false);
      }, { root: this.scrollArea, rootMargin: '900px 0px' });
      this.loadObserver.observe(this.footerEl);

      // 事件委托：避免为每张卡片分别注册 click / auxclick 监听器。
      this.gridEl.addEventListener('click', (e) => {
        const card = e.target.closest('.yd-card[data-post-index]');
        if (!card || !this.gridEl.contains(card)) return;
        this.openLightbox(Number(card.dataset.postIndex));
      });
      this.gridEl.addEventListener('auxclick', (e) => {
        if (e.button !== 1) return;
        const card = e.target.closest('.yd-card[data-post-id]');
        if (!card || !this.gridEl.contains(card)) return;
        e.preventDefault();
        window.open(`/post/show/${encodeURIComponent(card.dataset.postId)}`, '_blank', 'noopener,noreferrer');
      });

      this.lightbox.addEventListener('click', (e) => {
        if (e.target === this.lightbox) this.closeLightbox();
      });
      this.stageEl.addEventListener('wheel', (e) => {
        e.preventDefault();
        this.zoomLightbox(e.deltaY > 0 ? -0.1 : 0.1, e.clientX, e.clientY);
      }, { passive: false });

      // 放大后按住鼠标左键拖动图片；缩放倍率为 1 时保留普通鼠标行为。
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
              img.fetchPriority = 'low';
              img.setAttribute('src', src);
              img.removeAttribute('data-src');
            }
            this.observer.unobserve(img);
          }
        },
        { root: this.scrollArea, rootMargin: '250px 0px' }
      );

      this._colEls = [];
      this._colRatios = [];
      this._renderedCount = 0;
    }

    syncFilterButtons() {
      this.qBtn.classList.toggle('is-active', this.showQ);
      this.eBtn.classList.toggle('is-active', this.showE);
    }

    async open() {
      this.buildDom();
      this.isOpen = true;
      document.body.classList.add('yd-browse-lock');
      this.overlay.classList.add('is-open');
      if (this.posts.length === 0) {
        await this.fetchPage(true);
      } else {
        this.renderGrid(false);
        if (this.loadObserver && this.footerEl) {
          this.loadObserver.unobserve(this.footerEl);
          this.loadObserver.observe(this.footerEl);
        }
      }
    }

    close() {
      this.closeLightbox();
      this.isOpen = false;
      document.body.classList.remove('yd-browse-lock');
      this.overlay.classList.remove('is-open');
    }

    async fetchPage(isInitial) {
      if (this.loading || this.noMore) return;
      this.loading = true;
      this.footerEl.textContent = '正在加载中...';

      const page = Math.max(1, Number(this.params.get('page')) || 1);
      this.params.set('page', String(page));

      try {
        let list;
        if (this.isDanbooru && this.isDanbooruIqdb) {
          if (this.iqdbLoaded) {
            this.noMore = true;
            this.footerEl.textContent = '已显示当前相似图结果';
            return;
          }
          this.iqdbLoaded = true;
          this.footerEl.textContent = '正在整理相似图结果…';
          const ids = [...new Set([...document.querySelectorAll('a[href*="/posts/"]')]
            .map((a) => Number((a.getAttribute('href') || '').match(/\/posts\/(\d+)/)?.[1]))
            .filter((id) => id > 0))];
          const records = await Promise.all(ids.map((id) => fetchDanbooruPost(id).catch(() => null)));
          list = records.filter(Boolean);
          this.noMore = true;
        } else {
          const apiParams = new URLSearchParams();
          if (this.isDanbooru) {
            const tags = this.params.get('tags');
            if (tags) apiParams.set('tags', tags);
            apiParams.set('limit', '100');
            apiParams.set('page', String(page));
          } else {
            for (const [key, value] of this.params.entries()) apiParams.append(key, value);
          }
          const apiPath = this.isDanbooru ? '/posts.json' : `${location.pathname}.json`;
          const apiUrl = `${location.origin}${apiPath}?${apiParams.toString()}`;
          const res = await fetch(apiUrl, { credentials: 'same-origin' });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          list = await res.json();
        }
        let added = 0;
        if (Array.isArray(list) && list.length > 0) {
          if (!isInitial) {
            history.replaceState('', '', `${location.pathname}?${this.params.toString()}`);
          }
          for (let i = 0; i < list.length; i++) {
            const item = list[i];
            if (!item || typeof item !== 'object' || this.seenIds.has(item.id)) continue;
            this.seenIds.add(item.id);
            this.posts.push(item);
            added++;
          }
          this.params.set('page', String(page + 1));
          this.footerEl.textContent = added > 0 ? '继续滚动以加载更多' : '没有更多内容';
          this.footerEl.onclick = null;
          this.footerEl.style.cursor = '';
          if (added === 0) this.noMore = true;
          this.renderGrid(true);
        } else {
          this.noMore = true;
          this.footerEl.textContent = '没有更多内容';
          this.footerEl.onclick = null;
          this.footerEl.style.cursor = '';
        }
      } catch (err) {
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
        // 若首屏内容仍未填满，或哨兵仍在预加载范围内，继续补页。
        if (this.isOpen && !this.noMore) {
          requestAnimationFrame(() => {
            if (!this.isOpen || this.loading || this.noMore) return;
            const footerRect = this.footerEl.getBoundingClientRect();
            const scrollRect = this.scrollArea.getBoundingClientRect();
            if (footerRect.top <= scrollRect.bottom + 900) this.fetchPage(false);
          });
        }
      }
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

    createCardElement(post, index) {
      const w = Number(post.width) || 1;
      const h = Number(post.height) || 1;
      const aspect = w / h;

      const card = document.createElement('div');
      card.className = 'yd-card';
      card.dataset.postIndex = String(index);
      card.dataset.postId = String(post.id);

      const box = document.createElement('div');
      box.className = 'yd-card-box';
      box.style.aspectRatio = String(aspect);

      if (this.isAllowed(post)) {
        const img = document.createElement('img');
        img.alt = `Post ${post.id}`;
        img.decoding = 'async';
        img.loading = 'lazy';
        img.fetchPriority = 'low';
        img.classList.add('yd-img-loading');

        const previewUrl = this.getCardUrl(post);
        const upgradeUrl = this.getCardUpgradeUrl(post);
        if (previewUrl) img.setAttribute('data-src', previewUrl);
        if (upgradeUrl) img.setAttribute('data-upgrade-src', upgradeUrl);

        // 预览图先显示为轻度模糊；样图预加载完成后再无闪烁替换并淡入清晰状态。
        img.addEventListener('load', () => {
          img.classList.remove('yd-img-loading');

          const nextUrl = img.getAttribute('data-upgrade-src');
          if (!nextUrl || img.dataset.upgradeStarted === 'true') {
            img.classList.add('yd-img-sharp');
            return;
          }

          img.dataset.upgradeStarted = 'true';
          const upgradeImage = new Image();
          upgradeImage.decoding = 'async';
          upgradeImage.onload = () => {
            if (!img.isConnected) return;
            img.removeAttribute('data-upgrade-src');
            img.src = nextUrl;
            img.classList.add('yd-img-sharp');
          };
          upgradeImage.onerror = () => {
            // 样图加载失败时保留已显示的预览图，不让它一直模糊。
            if (img.isConnected) img.classList.add('yd-img-sharp');
          };
          upgradeImage.src = nextUrl;
        }, { once: true });

        img.addEventListener('error', () => {
          img.classList.remove('yd-img-loading');
          const fallbackUrl = img.getAttribute('data-upgrade-src');
          if (fallbackUrl && img.dataset.upgradeStarted !== 'true') {
            img.dataset.upgradeStarted = 'true';
            const fallbackImage = new Image();
            fallbackImage.onload = () => {
              if (!img.isConnected) return;
              img.removeAttribute('data-upgrade-src');
              img.src = fallbackUrl;
              img.classList.add('yd-img-sharp');
            };
            fallbackImage.onerror = () => {
              if (img.isConnected) img.classList.add('yd-img-sharp');
            };
            fallbackImage.src = fallbackUrl;
          }
        }, { once: true });

        box.appendChild(img);
        if (this.observer) this.observer.observe(img);
      } else {
        const blocked = document.createElement('div');
        blocked.className = 'yd-card-blocked';
        blocked.textContent = String(post.rating || '?').toUpperCase();
        box.appendChild(blocked);
      }

      card.appendChild(box);
      if (this.isDanbooru) {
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

    renderGrid(appendOnly = false) {
      if (!this.gridEl) return;
      const safeColsCount = Math.max(2, Math.min(12, Number(this.colsCount) || 5));
      this.statEl.textContent = `${this.posts.length} Posts`;

      const rebuilt = this.ensureColumns(safeColsCount);
      const startIdx = appendOnly && !rebuilt ? this._renderedCount : 0;

      if (!appendOnly || rebuilt) {
        if (this.observer) this.observer.disconnect();
        for (let c = 0; c < this._colEls.length; c++) {
          this._colEls[c].innerHTML = '';
          this._colRatios[c] = 0;
        }
      }

      const frags = this._colEls.map(() => document.createDocumentFragment());

      for (let i = startIdx; i < this.posts.length; i++) {
        const post = this.posts[i];
        if (!post || typeof post !== 'object') continue;

        let minIdx = 0;
        for (let c = 1; c < this._colRatios.length; c++) {
          if (this._colRatios[c] < this._colRatios[minIdx]) {
            minIdx = c;
          }
        }

        const { card, heightRatio } = this.createCardElement(post, i);
        this._colRatios[minIdx] += heightRatio;
        frags[minIdx].appendChild(card);
      }

      for (let c = 0; c < this._colEls.length; c++) {
        if (frags[c].childNodes.length > 0) {
          this._colEls[c].appendChild(frags[c]);
        }
      }

      this._renderedCount = this.posts.length;
    }

    openLightbox(index) {
      if (index < 0 || index >= this.posts.length) return;
      this.activeIndex = index;
      this.lightbox.classList.add('is-open');
      this.renderLightbox();
      this.zoomScale = 1;
      this.panX = 0;
      this.panY = 0;
      this.applyLightboxTransform();
    }

    closeLightbox() {
      this.activeIndex = -1;
      if (this.lightbox) this.lightbox.classList.remove('is-open');
      this.zoomScale = 1;
      this.panX = 0;
      this.panY = 0;
      this.applyLightboxTransform();
      if (this.stageEl) this.stageEl.classList.remove('is-dragging');
    }

    stepLightbox(delta) {
      let next = this.activeIndex + delta;
      while (next >= 0 && next < this.posts.length) {
        if (this.isAllowed(this.posts[next])) {
          this.activeIndex = next;
              this.renderLightbox();
          return;
        }
        next += delta;
      }
    }

    renderLightbox() {
      const post = this.posts[this.activeIndex];
      if (!post) return;
      // Yande.re 需要额外读取画师分类；Danbooru 的 API 已直接提供分类标签。
      if (!this.isDanbooru) getPostArtistTags(post);

      this.zoomScale = 1;
      this.panX = 0;
      this.panY = 0;
      this.applyLightboxTransform();
      const viewerUrl = this.getViewerUrl(post);
      const loadToken = ++this._viewerLoadToken;
      this.stageImg.alt = `Post ${post.id}`;

      this.dockMeta.innerHTML = `
        <span class="yd-badge">ID: ${post.id}</span>
        <span class="yd-badge-outline">${String(post.rating || 's').toUpperCase()}</span>
        <span class="yd-badge-outline">原图尺寸 ${post.width || 0}×${post.height || 0}</span>
        <span class="yd-badge-outline" data-role="viewer-status">预览图加载中…</span>
      `;
      const viewerStatus = this.dockMeta.querySelector('[data-role="viewer-status"]');
      this.stageImg.onload = () => {
        if (loadToken !== this._viewerLoadToken || this.activeIndex !== this.posts.indexOf(post)) return;
        const actualSize = `${this.stageImg.naturalWidth}×${this.stageImg.naturalHeight}`;
        viewerStatus.textContent = `预览图 ${actualSize}`;
      };
      this.stageImg.onerror = () => {
        if (loadToken !== this._viewerLoadToken || this.activeIndex !== this.posts.indexOf(post)) return;
        viewerStatus.textContent = '预览图加载失败';
      };
      this.stageImg.src = viewerUrl;

      this.dockActions.innerHTML = '';
      const addAction = (label, className, onClick) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = className;
        btn.textContent = label;
        btn.addEventListener('click', onClick);
        this.dockActions.appendChild(btn);
        return btn;
      };


      if (this.isDanbooru) {
        const largeBtn = addAction('下载大图', 'yd-btn-ghost', () =>
          runDanbooruDownloadButton(largeBtn, post.id, 'large')
        );
        const originalBtn = addAction('下载原图', 'yd-btn-accent', () =>
          runDanbooruDownloadButton(originalBtn, post.id, 'original')
        );
        addAction('作品页面', 'yd-btn-ghost', () =>
          window.open(`/posts/${post.id}`, '_blank', 'noopener,noreferrer')
        );
        addAction('关闭', 'yd-btn-ghost', () => this.closeLightbox());
      } else {
      if (post.sample_url) {
        const sampleDownloadBtn = addAction(
          `下载样图 ${post.sample_width || 0}×${post.sample_height || 0} [${formatBytes(post.sample_file_size)}]`,
          'yd-btn-ghost',
          () => runDownloadButton(sampleDownloadBtn, post.sample_url, post)
        );
      }

      if (post.jpeg_url && Number(post.jpeg_file_size) !== 0) {
        const jpegDownloadBtn = addAction(
          `JPEG ${post.jpeg_width || 0}×${post.jpeg_height || 0} [${formatBytes(post.jpeg_file_size)}]`,
          'yd-btn-ghost',
          () => runDownloadButton(jpegDownloadBtn, post.jpeg_url, post)
        );
      }

      if (post.file_url) {
        const originalDownloadBtn = addAction(
          `下载原图 ${post.width || 0}×${post.height || 0} [${formatBytes(post.file_size)}] ${String(post.file_ext || '').toUpperCase()}`,
          'yd-btn-accent',
          () => runDownloadButton(originalDownloadBtn, post.file_url, post)
        );
      }

      const srcUrl = resolveSourceUrl(post.source);
      if (srcUrl) {
        addAction('来源链接', 'yd-btn-ghost', () =>
          window.open(srcUrl, '_blank', 'noopener,noreferrer')
        );
      }

      addAction('本站链接', 'yd-btn-ghost', () =>
        window.open(`/post/show/${post.id}`, '_blank', 'noopener,noreferrer')
      );

      const favBtn = addAction(
        post._fav ? '已收藏' : '添加收藏',
        `yd-btn-ghost ${post._fav ? 'is-active' : ''}`,
        async () => {
          if (post._fav) return;
          const token = getCsrfToken();
          try {
            const resp = await fetch(`${location.origin}/post/vote.json`, {
              method: 'POST',
              credentials: 'same-origin',
              headers: {
                'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
                ...(token ? { 'x-csrf-token': token } : {}),
              },
              body: new URLSearchParams({ id: String(post.id), score: '3' }).toString(),
            });
            const data = await resp.json();
            if (data && data.success === true) {
              post._fav = true;
              favBtn.textContent = '已收藏';
              favBtn.classList.add('is-active');
            }
          } catch (err) {
            console.warn('[Yande.re 中文增强·高性能瀑布流] 收藏失败:', err);
          }
        }
      );

      addAction('关闭', 'yd-btn-ghost', () => this.closeLightbox());
      }
     }

    zoomLightbox(delta, clientX, clientY) {
      if (!this.stageImg || !this.stageEl) return;
      const oldScale = this.zoomScale || 1;
      const nextScale = Math.max(0.2, Math.min(5, oldScale + delta));
      if (nextScale === oldScale) return;

      // 以鼠标所在点为缩放锚点，缩放前后该点保持在同一屏幕位置。
      const rect = this.stageEl.getBoundingClientRect();
      const anchorX = (Number.isFinite(clientX) ? clientX : rect.left + rect.width / 2) - (rect.left + rect.width / 2);
      const anchorY = (Number.isFinite(clientY) ? clientY : rect.top + rect.height / 2) - (rect.top + rect.height / 2);
      const ratio = nextScale / oldScale;
      this.panX = anchorX - (anchorX - this.panX) * ratio;
      this.panY = anchorY - (anchorY - this.panY) * ratio;
      this.zoomScale = nextScale;
      this.applyLightboxTransform();
    }

    applyLightboxTransform() {
      if (!this.stageImg) return;
      this.stageImg.style.transformOrigin = 'center center';
      this.stageImg.style.transform = `translate(${this.panX || 0}px, ${this.panY || 0}px) scale(${this.zoomScale || 1})`;
    }
  }

  const TAG_MAP = {
    "4koma": "四格漫画",
    "5-toubun_no_hanayome": "五等分的新娘",
    "anal": "肛交",
    "angel": "天使",
    "angel_beats!": "Angel Beats!",
    "animal_ears": "兽耳",
    "anthropomorphization": "拟人化",
    "anus": "肛门露出",
    "areola": "乳晕",
    "arknights": "明日方舟",
    "armor": "盔甲/装甲",
    "artist_revision": "画师修改",
    "ass": "臀部",
    "ass_grab": "持股/捏臀",
    "atelier": "炼金工房系列",
    "autographed": "亲笔签名",
    "azur_lane": "碧蓝航线",
    "bakemonogatari": "化物语",
    "bandages": "绷带",
    "bandaid": "创可贴/绷带",
    "bang_dream!": "BanG Dream!",
    "baseball": "棒球",
    "basketball": "篮球",
    "bathing": "沐浴",
    "benghuai_xueyuan": "崩坏学园",
    "bike_shorts": "自行车短裤",
    "bikini": "比基尼",
    "bikini_armor": "比基尼装甲/轻薄盔甲",
    "bikini_top": "比基尼乳罩",
    "black_rock_shooter": "黑岩射手",
    "blood": "血腥",
    "bloomers": "灯笼裤/宽松短裤",
    "blue_archive": "碧蓝档案",
    "bodysuit": "紧身衣裤",
    "boku_wa_tomodachi_ga_sukunai": "我的朋友很少",
    "bondage": "束缚",
    "bottomless": "下身露出",
    "bra": "乳罩",
    "breast_grab": "握乳",
    "breast_hold": "托乳",
    "breasts": "乳",
    "bukkake": "颜射",
    "bunny_ears": "兔耳",
    "bunny_girl": "兔女郎",
    "buruma": "运动短裤",
    "business_suit": "西装/职业服",
    "calendar": "日历",
    "cameltoe": "阴户凸显",
    "card": "卡牌",
    "card_captor_sakura": "魔卡少女樱",
    "censored": "有码",
    "cg": "CG/计算机动画",
    "chainsaw": "电锯",
    "character_design": "角色设计",
    "cheerleader": "啦啦队队员",
    "chibi": "Q版",
    "chinadress": "旗袍",
    "choujigen_game_neptune": "超次元游戏海王星",
    "christmas": "圣诞",
    "cleavage": "乳沟",
    "code_geass": "反叛的鲁路修",
    "condom": "避孕套",
    "corset": "(束腰)紧身内衣",
    "cosplay": "角色扮演",
    "cream": "奶油",
    "cropped": "裁剪图",
    "crossdress": "变装",
    "crossover": "作品联动/混合同人",
    "cum": "精液",
    "cunnilingus": "品玉/舔阴",
    "dakimakura": "抱枕",
    "darling_in_the_franxx": "DARLING in the FRANXX",
    "date_a_live": "约会大作战",
    "detexted": "去字图片",
    "devil": "魔鬼/恶魔",
    "digital_version": "数字版",
    "dildo": "假阳具",
    "disc_cover": "光盘封面",
    "dress": "连衣裙",
    "dress_shirt": "衬衫",
    "duplicate": "重复图片",
    "elf": "精灵",
    "endcard": "片尾插图",
    "erect_nipples": "乳尖",
    "expression": "角色展示/立绘",
    "extreme_content": "极端",
    "eyepatch": "眼罩",
    "fairy": "精灵/小精灵",
    "fate/kaleid_liner_prisma_illya": "Fate/kaleid liner 魔法少女☆伊莉雅",
    "feet": "足",
    "fellatio": "口交",
    "final_fantasy": "最终幻想",
    "final_fantasy_vii": "最终幻想 VII",
    "final_fantasy_xiv": "最终幻想 14",
    "fingering": "指交",
    "fire_emblem": "火焰纹章",
    "fire_emblem_heroes": "火焰之纹章：英雄云集",
    "fire_emblem_kakusei": "火焰之纹章：觉醒",
    "fire_emblem_three_houses": "火焰之纹章：风花雪月",
    "fishnets": "鱼网袜",
    "fixed": "修改",
    "footjob": "足交",
    "fundoshi": "褌/兜裆布",
    "futanari": "扶她",
    "game_cg": "游戏CG",
    "gangbang": "乱交",
    "garter": "袜带",
    "garter_belt": "吊袜腰带",
    "genderswap": "性转",
    "genshin_impact": "原神",
    "girls_frontline": "少女前线",
    "girls_und_panzer": "少女与战车",
    "gochuumon_wa_usagi_desu_ka?": "请问您今天要来点兔子吗？",
    "gothic_lolita": "哥特式洛丽塔",
    "granblue_fantasy": "碧蓝幻想",
    "guitar": "吉他",
    "gun": "枪炮",
    "gundam": "高达",
    "guro": "猎奇",
    "halloween": "万圣节前夜",
    "handjob": "打手枪",
    "headphones": "耳机",
    "heels": "高跟鞋",
    "heterochromia": "虹膜异色",
    "hibike!_euphonium": "吹响吧！上低音号",
    "highschool_dxd": "恶魔高校D×D",
    "honkai_impact": "崩坏 3",
    "horns": "角",
    "index_page": "索引页面",
    "infinite_stratos": "IS/无限斯特拉托斯",
    "inumimi": "犬耳",
    "japanese_clothes": "日式服装",
    "k-on!": "轻音少女",
    "kaguya-sama_wa_kokurasetai_~tensai-tachi_no_renai_zunousen~": "辉夜大小姐想让我告白～天才们的恋爱头脑战～",
    "kantai_collection": "舰队 Collection",
    "kemono_friends": "兽娘动物园",
    "kimetsu_no_yaiba": "鬼灭之刃",
    "kimono": "和服",
    "kitsune": "狐狸",
    "kobayashi-san_chi_no_maid_dragon": "小林家的龙女仆",
    "kono_subarashii_sekai_ni_shukufuku_wo!": "为美好的世界献上祝福！",
    "lactation": "泌乳",
    "landscape": "风景画",
    "league_of_legends": "英雄联盟",
    "leotard": "紧身连衣裤",
    "line_art": "线条画",
    "lingerie": "贴身内衣",
    "little_busters!": "Little Busters!",
    "loli": "萝莉",
    "lolita_fashion": "洛丽塔",
    "love_live!_nijigasaki_high_school_idol_club": "Love Live! 虹咲学园学园偶像同好会",
    "lucky_star": "幸运星",
    "maebari": "前貼り/遮盖私处",
    "mahou_shoujo_lyrical_nanoha": "魔法少女奈叶",
    "mahou_shoujo_lyrical_nanoha_strikers": "魔法少女奈叶 StrikerS",
    "maid": "女仆",
    "male": "男性",
    "masturbation": "自摸/手淫",
    "mecha": "机甲",
    "mecha_musume": "机甲娘",
    "megane": "眼镜",
    "megaten": "女神转生系列",
    "mermaid": "美人鱼",
    "miko": "巫女",
    "monochrome": "单色",
    "monster": "怪物",
    "monster_girl": "怪物女孩",
    "monster_musume_no_iru_nichijou": "魔物娘的相伴日常",
    "naked": "裸体",
    "naked_apron": "裸体围裙",
    "naked_cape": "裸体披风",
    "naked_ribbon": "裸体丝带",
    "neko": "猫",
    "nekomimi": "猫耳",
    "neon_genesis_evangelion": "新世纪福音战士",
    "nier_automata": "尼尔：自动人形",
    "nijisanji": "彩虹社",
    "ninja": "忍者",
    "nipple_slip": "露点",
    "nipples": "乳头",
    "no_bra": "无乳罩",
    "nopan": "无胖次",
    "nun": "修女",
    "nurse": "护士",
    "official_watermark": "官方水印",
    "onsen": "温泉",
    "open_shirt": "衬衫敞开",
    "ore_no_imouto_ga_konnani_kawaii_wake_ga_nai": "我的妹妹哪有这么可爱！",
    "overalls": "工装连衣裤",
    "overwatch": "守望先锋",
    "paizuri": "乳交",
    "pajama": "睡衣",
    "panties": "内裤",
    "pantsu": "胖次",
    "panty_pull": "胖次脱下",
    "pantyhose": "吊带袜",
    "parody": "仿拟/谐拟",
    "partial_scan": "局部扫描",
    "pasties": "乳贴",
    "pee": "尿尿",
    "penguin": "企鹅",
    "penis": "阴茎",
    "photo": "照片/现实背景",
    "photoshop": "PS 改图",
    "pirate": "海盗",
    "pointy_ears": "尖耳朵",
    "pokemon": "精灵宝可梦",
    "possible_duplicate": "可能重复",
    "pregnant": "孕妇",
    "pretty_cure": "光之美少女",
    "princess_connect": "公主连结",
    "princess_connect!_re:dive": "公主连结 Re:Dive",
    "profile_page": "角色资料页",
    "pubic_hair": "阴毛",
    "puella_magi_madoka_magica": "魔法少女小圆",
    "pussy": "阴户",
    "pussy_juice": "妹汁",
    "queen's_blade": "女王之刃",
    "raw_scan": "扫描原图",
    "re_zero_kara_hajimeru_isekai_seikatsu": "Re:从零开始的异世界生活",
    "robe": "长袍/礼服/睡袍",
    "saenai_heroine_no_sodatekata": "路人女主的养成方法",
    "sailor_moon": "美少女战士",
    "sake": "日本清酒",
    "sample": "样品图",
    "sarashi": "晒し/缠胸布",
    "school_swimsuit": "学校泳衣",
    "see_through": "透视",
    "seifuku": "制服",
    "selfie": "自拍",
    "senran_kagura": "闪乱神乐",
    "sex": "性交",
    "sheets": "床单",
    "shimapan": "条纹胖次",
    "shirt_lift": "衬衫掀起",
    "shota": "正太",
    "silhouette": "剪影/暗色轮廓/体形",
    "sketch": "素描",
    "skirt_lift": "裙摆掀起",
    "sling_bikini": "吊带比基尼",
    "smoking": "吸烟",
    "soccer": "足球",
    "sono_bisque_doll_wa_koi_wo_suru": "更衣人偶坠入爱河",
    "spy_x_family": "间谍过家家",
    "ssss.gridman": "SSSS.古立特",
    "stick_poster": "海报",
    "stockings": "长筒袜",
    "strike_witches": "强袭魔女",
    "string_panties": "细绳胖次",
    "summer_dress": "夏装",
    "suzumiya_haruhi_no_yuuutsu": "凉宫春日的忧郁",
    "sweater": "毛衣",
    "swimsuits": "泳衣",
    "sword": "刀剑",
    "sword_art_online": "刀剑神域",
    "symmetrical_docking": "乳乳相接",
    "tagme": "标签",
    "tail": "兽尾",
    "tan_lines": "日晒线",
    "tattoo": "文身",
    "tennis": "网球",
    "tentacles": "触手",
    "text": "文本",
    "the_idolm@ster": "偶像大师",
    "the_idolm@ster_cinderella_girls": "偶像大师灰姑娘女孩",
    "the_idolm@ster_million_live!": "偶像大师百万现场",
    "the_idolm@ster_shiny_colors": "偶像大师闪耀色彩",
    "thighhighs": "过膝袜",
    "thong": "丁字裤",
    "to_aru_kagaku_no_railgun": "某科学的超电磁炮",
    "to_aru_majutsu_no_index": "魔法禁书目录",
    "to_heart_(series)": "To Heart 系列",
    "to_heart_2": "To Heart 2",
    "to_love_ru": "出包王女",
    "to_love_ru_darkness": "出包王女 Darkness",
    "topless": "上身露出",
    "torn_clothes": "破衣",
    "touhou": "东方",
    "towel": "浴巾",
    "translated": "文字已翻译(英文)",
    "transparent_png": "背景透明",
    "trap": "伪娘",
    "tribadism": "磨豆腐/交叉体位",
    "tutorial": "教程",
    "uma_musume_pretty_derby": "赛马娘",
    "umbrella": "伞",
    "uncensored": "无码",
    "underboob": "南半球",
    "underwear": "内衣",
    "undressing": "脱衣",
    "uniform": "制服",
    "valentine": "情人节",
    "vibrator": "跳蛋",
    "wa_maid": "和风女仆",
    "waitress": "女侍",
    "wallpaper": "壁纸",
    "wardrobe_malfunction": "走光",
    "weapon": "武器",
    "wedding_dress": "婚纱",
    "wet": "湿身",
    "wet_clothes": "湿衣",
    "wings": "翅膀",
    "witch": "女巫",
    "xenoblade": "异度神剑",
    "xenoblade_chronicles_2": "异度神剑 2",
    "yahari_ore_no_seishun_lovecome_wa_machigatteiru.": "我的青春恋爱喜剧果然有问题",
    "yaoi": "蔷薇/男同",
    "yukata": "浴衣",
    "yuri": "百合",
    "zhanjianshaonv": "战舰少女"
  };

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

  // Similar-image search: automatically enable every available search service.
  const initSimilarSearchAllServices = () => {
    if (!/^\/post\/similar\/?$/.test(location.pathname)) return;

    const currentUrl = new URL(location.href);
    if (currentUrl.searchParams.get('services') === 'all') return;

    // Prefer the site's own link because it may carry additional search parameters.
    const allServicesLink = Array.from(document.querySelectorAll('a[href]')).find((link) => {
      const href = link.getAttribute('href') || '';
      const text = (link.textContent || '').trim();
      return /(?:[?&])services=all(?:&|$)/.test(href) || /开启所有服务|enable all services/i.test(text);
    });

    let targetUrl = null;
    if (allServicesLink) {
      try {
        const candidate = new URL(allServicesLink.href, location.origin);
        if (candidate.origin === location.origin && candidate.pathname.replace(/\/$/, '') === '/post/similar') {
          targetUrl = candidate;
        }
      } catch (_) {}
    }

    // Fallback for the direct /post/similar?search_id=... entry point.
    if (!targetUrl && currentUrl.searchParams.has('search_id')) {
      targetUrl = new URL(currentUrl.href);
      targetUrl.searchParams.set('services', 'all');
    }

    if (targetUrl && targetUrl.href !== currentUrl.href) {
      location.replace(targetUrl.href);
    }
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
        highresLink.addEventListener('click', (event) => {
          if (!post.file_url) return;
          event.preventDefault();
          event.stopImmediatePropagation();
          runDownloadButton(highresLink, post.file_url, post);
        }, true);
      }

      status.textContent = `已读取 ID ${post.id} · ${post.width || 0}×${post.height || 0} · 文件名将使用画师 @ 与标签 # 格式`;
    };

    fetch(`/post.json?api_version=2&tags=id:${postId}&include_tags=1`, { credentials: 'same-origin' })
      .then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.json();
      })
      .then((data) => {
        const post = Array.isArray(data) ? data[0] : (data?.posts?.[0] || data?.post || null);
        if (!post) throw new Error('API 未返回图片数据');
        const domArtists = getDomArtistTags();
        const tagTypes = data?.tags && typeof data.tags === 'object' && !Array.isArray(data.tags) ? data.tags : {};
        const apiArtists = Object.entries(tagTypes)
          .filter(([, type]) => String(type).toLowerCase() === 'artist')
          .map(([tag]) => tag);
        post.tag_string_artist = (domArtists.length ? domArtists : apiArtists).join(' ');
        if (post.tag_string_artist) artistTagCache.set(postId, Promise.resolve(post.tag_string_artist.split(/\s+/)));
        renderButtons(post);
      })
      .catch((error) => {
        console.warn('[Yande.re 中文增强] 详情页下载信息读取失败：', error);
        status.textContent = '图片信息读取失败，请刷新页面重试';
      });
  };

  // Danbooru integration: keep the same compact download language as the Yande.re tools,
  // but use Danbooru's own post API and tag-category fields.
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
    const originalLabel = button.dataset.originalLabel || button.textContent.trim();
    button.dataset.originalLabel = originalLabel;
    button.disabled = true;
    button.classList.add('yd-download-busy');
    button.setAttribute('aria-busy', 'true');
    button.textContent = '准备下载…';
    try {
      const post = await fetchDanbooruPost(postId);
      const url = size === 'large' ? (post.large_file_url || post.file_url) : post.file_url;
      if (!url) throw new Error('当前作品没有可用的下载地址');
      const result = await triggerDownload(url, buildDanbooruDownloadName(post));
      button.classList.remove('yd-download-busy');
      button.classList.add('yd-download-done');
      button.textContent = result?.completed ? '下载完成' : '已交给浏览器';
      button.title = result?.filename || '';
    } catch (error) {
      console.warn('[Danbooru 增强下载] 下载失败：', error);
      button.classList.remove('yd-download-busy');
      button.classList.add('yd-download-error');
      button.textContent = '下载失败，重试';
      button.title = error?.message || '下载失败';
    } finally {
      button.removeAttribute('aria-busy');
      window.setTimeout(() => {
        button.disabled = false;
        delete button.dataset.ydDownloading;
        button.classList.remove('yd-download-done', 'yd-download-error', 'yd-download-busy');
        button.textContent = originalLabel;
      }, 1800);
    }
  };

  const makeDanbooruButton = (label, id, size, primary = false) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = primary ? 'yd-btn-accent' : '';
    button.textContent = label;
    button.dataset.originalLabel = label;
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

  const scanDanbooruCards = () => {
    const candidates = new Set(document.querySelectorAll(
      'article.post-preview, .post-preview, .iqdb-result, #iqdb-results article, #iqdb-results li'
    ));
    // IQDB result layouts vary; discover any result container by its canonical post link.
    document.querySelectorAll('a[href*="/posts/"]').forEach((link) => {
      const id = getDanbooruPostId(link);
      if (!id) return;
      const card = link.closest('article.post-preview, .post-preview, .iqdb-result, li, article') || link.parentElement;
      if (card) candidates.add(card);
    });
    for (const candidate of candidates) {
      const id = getDanbooruPostId(candidate);
      if (!id) continue;
      // Avoid placing controls inside a nested link or the full-page post body.
      if (candidate.matches('a')) continue;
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
  };

  let danbooruMasonryBrowser = null;

  const initDanbooruEnhancements = () => {
    injectBaseStyles(true);
    if (!danbooruMasonryBrowser) danbooruMasonryBrowser = new MasonryBrowser();
    if (!document.getElementById('yd-db-masonry-launcher')) {
      const launcher = document.createElement('button');
      launcher.id = 'yd-db-masonry-launcher';
      launcher.type = 'button';
      launcher.textContent = '瀑布流浏览';
      launcher.addEventListener('click', () => danbooruMasonryBrowser.open());
      document.body.appendChild(launcher);
    }
    if (!document.getElementById('yd-db-style')) {
      const style = document.createElement('style');
      style.id = 'yd-db-style';
      style.textContent = `
.yd-db-card-tools, #yd-db-post-downloads { --yd-accent: #ee8888; --yd-border: rgba(238,136,136,.28); --yd-surface: rgba(28,28,32,.94); --yd-text: #f4f4f5; --yd-muted: #a1a1aa; }
#yd-db-masonry-launcher { position: fixed; right: 22px; bottom: 22px; z-index: 2147482000; min-height: 38px; padding: 0 15px; border: 1px solid rgba(238,136,136,.5); border-radius: 9px; background: rgba(28,28,32,.96); color: #f4f4f5; font: 12px system-ui,sans-serif; box-shadow: 0 4px 18px rgba(0,0,0,.28); cursor: pointer; }
#yd-db-masonry-launcher:hover { border-color: #ee8888; color: #ee8888; }
.yd-db-masonry-card-tools { position: absolute; z-index: 4; right: 6px; bottom: 6px; display: flex; gap: 5px; opacity: .98; }
.yd-db-masonry-card-tools button { min-height: 27px; padding: 0 9px; border: 1px solid rgba(255,255,255,.2); border-radius: 6px; background: rgba(24,24,27,.94); color: #f4f4f5; font: 11px system-ui,sans-serif; cursor: pointer; box-shadow: 0 2px 8px rgba(0,0,0,.25); }
.yd-db-masonry-card-tools button:hover { border-color: #ee8888; color: #ee8888; }
.yd-db-masonry-card-tools button.yd-btn-accent { background: #ee8888; color: #18181b; border-color: transparent; font-weight: 700; }
.yd-db-masonry-card-tools button:disabled { opacity: .6; cursor: wait; }
.yd-db-card { position: relative !important; }
.yd-db-card-tools { position: absolute; z-index: 30; right: 6px; bottom: 6px; display: flex; gap: 5px; opacity: .97; }
.yd-db-card-tools button { min-height: 27px; padding: 0 9px; border: 1px solid rgba(255,255,255,.2); border-radius: 6px; background: rgba(24,24,27,.94); color: #f4f4f5; font: 11px system-ui,sans-serif; cursor: pointer; box-shadow: 0 2px 8px rgba(0,0,0,.25); transition: border-color .15s ease, color .15s ease, background .15s ease; }
.yd-db-card-tools button:hover { border-color: #ee8888; color: #ee8888; }
.yd-db-card-tools button.yd-btn-accent { background: #ee8888; color: #18181b; border-color: transparent; font-weight: 700; }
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
@media (hover: none) { .yd-db-card-tools { right: 4px; bottom: 4px; } .yd-db-card-tools button { min-height: 30px; } }
      `;
      document.head.appendChild(style);
    }
    initDanbooruDetailDownloads();
    scanDanbooruCards();
    let scheduled = false;
    const observer = new MutationObserver(() => {
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(() => {
        scheduled = false;
        scanDanbooruCards();
        initDanbooruDetailDownloads();
      });
    });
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
    injectBaseStyles();
    bindClassicHotkeys(() => browser.isOpen);
    initClassicToolbar(() => browser.open());
    initHoverPreview();
    initPostPageDownloads();
    initSimilarSearchAllServices();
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