/**
 * src/export/nativeSave.ts —— 保存链路（原生 JizuraSaver + Web/桌面回退）
 * ---------------------------------------------------------------------------
 * 原生（Capacitor）：
 *   blob ──分块 base64──> Filesystem 写 Directory.Cache 临时文件
 *        ──getUri()────> sourceUri
 *        ──JizuraSaver.saveToMovies / pickAndSave──> 真实落点
 *        ──成功/失败都 deleteFile(临时文件)
 *
 * ★ 为什么必须 base64（而不是 Blob）：
 *   Capacitor 原生桥是 **JSON-only**（native-bridge 用 `JSON.stringify` 把插件入参过桥），
 *   而 `@capacitor/filesystem` 的原生实现只接受字符串（其 `WriteFileOptions.data` 类型虽是
 *   `string | Blob`，但文档明写「Blob data is only supported on Web」）——传 Blob 到原生端
 *   会序列化成 `{}` → 原生 `getString("data")` 得 null → 报 NO_DATA。
 *   整块 base64 会让内存同时驻留 blob + 1.33× 字符串（视频动辄上百 MB，必 OOM），
 *   故按 `CHUNK_BYTES` **分块串行**写入，峰值内存 ≈ 单块。
 *
 * Web / Electron：沿用原有链路（FSA 流式写盘 / `<a download>` / `navigator.share`）。
 * 私有目录仅作临时缓存，不作最终落点。
 */

import { getHost } from '../engine/engineStore';
import { canPickAndSave, canSaveToMovies, capPlugin, isCapacitor } from './capability';

export type SavePlace = 'movies' | 'saf' | 'share' | 'download' | 'declined' | 'ask';

export interface SaveOutcome {
  place: SavePlace;
  name: string;
  /** 真实落点（相册路径 / SAF 用户所选路径）；无则为空 */
  displayPath?: string;
  /** 兼容旧字段：SAF 流式写盘目标名 */
  path?: string;
  /** 失败原因（面向用户）；place==='declined' 且因失败而为非空 */
  error?: string;
}

/** 「保存位置」偏好（仅原生生效）：相册（默认）/ 每次询问。 */
export type SavePlacePref = 'movies' | 'ask';

/** 偏好持久化键（与桌面端 `jizura.previewVolume` 同风格）。 */
const SAVE_PLACE_KEY = 'jizura.savePlace';
/** Filesystem 的 Cache 目录枚举值（避免为取常量而硬依赖 @capacitor/filesystem 包）。 */
const DIRECTORY_CACHE = 'CACHE';
/** 分块大小（base64 前）：4MB。 */
const CHUNK_BYTES = 4 * 1024 * 1024;

/** 读取「保存位置」偏好（默认相册）。 */
export function getSavePlacePref(): SavePlacePref {
  try {
    return localStorage.getItem(SAVE_PLACE_KEY) === 'ask' ? 'ask' : 'movies';
  } catch {
    return 'movies';
  }
}

/** 写入「保存位置」偏好。 */
export function setSavePlacePref(v: SavePlacePref): void {
  try {
    localStorage.setItem(SAVE_PLACE_KEY, v === 'ask' ? 'ask' : 'movies');
  } catch {
    /* 隐私模式 / 配额：静默 */
  }
}

/**
 * 是否可保存到相册（**旧 Camera 通路**，真机恒为 false —— Camera 无此方法）。
 * 保留仅为 Web/Electron 回退链的兼容位，并在原生缺 JizuraSaver 时不误报可用。
 */
export function canSaveToGallery(): boolean {
  const cam = capPlugin('Camera');
  return isCapacitor() && !!cam && typeof cam.saveToGallery === 'function';
}

/** Uint8Array → base64（分片 fromCharCode，避免超长参数列表触发 RangeError）。 */
function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x8000; // 32768 参数/次，远低于引擎上限
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + step) as unknown as number[]);
  }
  return btoa(binary);
}

/** 缓存临时文件名（加前缀 + 时间戳，避免与用户文件冲突 / 覆盖）。 */
function cacheNameFor(name: string): string {
  const safe = String(name || 'jizura').replace(/[\\/:*?"<>|]+/g, '_');
  return `jizura-save-${Date.now()}-${safe}`;
}

/** 规整任意抛出物为可读文案。 */
function errText(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  return String(err);
}

/**
 * 把 blob **分块 base64** 写入应用缓存目录，返回其 URI（sourceUri）。
 * ★ 首块 `writeFile`（含 recursive 建目录）、其余 `appendFile`；**串行 await**，绝不并发。
 *   任一块失败即抛错，由调用方负责清理半截缓存文件（绝不谎报成功）。
 */
async function writeBlobToCache(fs: any, blob: Blob, path: string): Promise<string> {
  const total = Math.max(1, Math.ceil(blob.size / CHUNK_BYTES));
  for (let i = 0; i < total; i++) {
    const start = i * CHUNK_BYTES;
    const end = Math.min(blob.size, start + CHUNK_BYTES);
    const buf = await blob.slice(start, end).arrayBuffer();
    const data = bytesToBase64(new Uint8Array(buf));
    if (i === 0) {
      await fs.writeFile({ path, data, directory: DIRECTORY_CACHE, recursive: true });
    } else {
      await fs.appendFile({ path, data, directory: DIRECTORY_CACHE });
    }
  }
  const r = await fs.getUri({ path, directory: DIRECTORY_CACHE });
  const uri = r && r.uri;
  if (!uri) throw new Error('无法获取缓存文件 URI');
  return String(uri);
}

/** 删除缓存临时文件（清理失败不影响结果）。 */
async function deleteCacheFile(fs: any, path: string): Promise<void> {
  try {
    await fs.deleteFile({ path, directory: DIRECTORY_CACHE });
  } catch {
    /* 忽略 */
  }
}

/** 原生保存结果。 */
export interface NativeSaveResult {
  ok: boolean;
  /** 用户取消（仅 pickAndSave） */
  cancelled?: boolean;
  /** 真实落点（相册路径 / 用户所选路径） */
  displayPath?: string;
  /** 失败原因（面向用户） */
  error?: string;
}

/**
 * 通用原生保存：blob → 分块写缓存 → 调 JizuraSaver → 清缓存。
 * `method` 二选一：`saveToMovies`（相册）/ `pickAndSave`（自选位置）。
 */
async function saveViaNative(
  method: 'saveToMovies' | 'pickAndSave',
  blob: Blob,
  name: string,
  mime: string,
): Promise<NativeSaveResult> {
  const saver = capPlugin('JizuraSaver');
  const fs = capPlugin('Filesystem');
  if (!saver || typeof saver[method] !== 'function') return { ok: false, error: '原生保存不可用' };
  if (!fs || typeof fs.writeFile !== 'function' || typeof fs.appendFile !== 'function') {
    return { ok: false, error: '文件系统不可用' };
  }

  const path = cacheNameFor(name);
  let sourceUri = '';
  try {
    sourceUri = await writeBlobToCache(fs, blob, path);
  } catch (err) {
    await deleteCacheFile(fs, path);
    return { ok: false, error: errText(err) };
  }
  try {
    const r = await saver[method]({ sourceUri, fileName: name, mime });
    if (r && r.ok) return { ok: true, displayPath: r.displayPath };
    if (r && r.cancelled) return { ok: false, cancelled: true };
    return { ok: false, error: (r && r.error) || '保存失败' };
  } catch (err) {
    return { ok: false, error: errText(err) };
  } finally {
    await deleteCacheFile(fs, path);
  }
}

/** ① 保存到相册（MediaStore，落点 Movies/JIZURA）。 */
export function saveToMovies(blob: Blob, name: string, mime: string): Promise<NativeSaveResult> {
  return saveViaNative('saveToMovies', blob, name, mime);
}

/** ② 另存到其他位置（SAF ACTION_CREATE_DOCUMENT，用户自选目录 / 文件名）。 */
export function pickAndSave(blob: Blob, name: string, mime: string): Promise<NativeSaveResult> {
  return saveViaNative('pickAndSave', blob, name, mime);
}

/** Blob → base64（**旧 Camera 通路**入参需要；大文件仅走分块路径，不经此处）。 */
function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => {
      const s = String(fr.result || '');
      resolve(s.slice(s.indexOf(',') + 1));
    };
    fr.onerror = () => reject(fr.error || new Error('read failed'));
    fr.readAsDataURL(blob);
  });
}

/** ①（旧）保存到相册（Camera.saveToGallery）。真机恒不可用，仅回退链兼容。 */
export async function saveToGallery(blob: Blob, name: string): Promise<boolean> {
  const Camera = capPlugin('Camera');
  if (!Camera || typeof Camera.saveToGallery !== 'function') return false;
  try {
    const base64 = await blobToBase64(blob);
    const isVideo = /video/i.test(blob.type);
    await Camera.saveToGallery({
      data: base64,
      fileName: name,
      album: 'JIZURA',
      ...(isVideo ? { mediaType: 'video' } : { mediaType: 'image' }),
    });
    return true;
  } catch {
    return false;
  }
}

/** SAF / 文件选择器流式写盘（Web / Electron）。declined 表示用户取消。 */
export async function pickAndWrite(
  blob: Blob,
  name: string,
  mime: string,
): Promise<{ ok: boolean; declined: boolean; path?: string }> {
  const host = getHost();
  if (!host || typeof host.pickSaveTarget !== 'function') return { ok: false, declined: false };
  try {
    const target = await host.pickSaveTarget(name, mime);
    if (!target) return { ok: false, declined: false };
    const w = await target.createWritable();
    await w.write(blob);
    await w.close();
    return { ok: true, declined: false, path: target.name };
  } catch (err) {
    if (err && (err as Error).name === 'AbortError') return { ok: false, declined: true };
    return { ok: false, declined: false };
  }
}

/** 分享面板（复用 host.shareFile → navigator.share + canShare）。 */
export async function shareBlob(blob: Blob, name: string, mime: string): Promise<boolean> {
  const host = getHost();
  if (!host || typeof host.shareFile !== 'function') return false;
  try {
    let file: File;
    try {
      file = new File([blob], name, { type: mime || blob.type || 'application/octet-stream' });
    } catch {
      return false;
    }
    return await host.shareFile(file);
  } catch {
    return false;
  }
}

/** 兜底：下载（host.saveFile → `<a download>`）。原生环境 host 已如实返回 declined。 */
export async function downloadBlob(blob: Blob, name: string): Promise<boolean> {
  const host = getHost();
  if (!host || typeof host.saveFile !== 'function') return false;
  try {
    const r = await host.saveFile(name, blob);
    return r === 'saved';
  } catch {
    return false;
  }
}

export interface SmartSaveOptions {
  /** 首选落点（默认按 相册→SAF→分享→下载 顺序） */
  prefer?: SavePlace;
  /** 是否尝试相册（旧 Camera 通路） */
  allowGallery?: boolean;
  /** 是否尝试分享 */
  allowShare?: boolean;
  /** 是否允许 SAF 选择器 */
  allowSaf?: boolean;
  /** 本次导出的保存位置偏好（覆盖持久化偏好） */
  savePlace?: SavePlacePref;
}

/**
 * 智能保存：按保存位置偏好 / 三级优先自动落地。
 * 返回实际落点；全部失败返回 `{ place:'declined', error }`。
 *
 * ★ 原生（有 JizuraSaver）：走真实链路 —— 相册偏好自动 `saveToMovies`；
 *   「每次询问」偏好**不自动保存**，返回 `place:'ask'` 交由 UI 询问。
 * ★ 其余（Web / Electron / 原生缺插件）：沿用原有链路。
 */
export async function saveFileSmart(
  blob: Blob,
  name: string,
  mime: string,
  opts: SmartSaveOptions = {},
): Promise<SaveOutcome> {
  const { allowGallery = true, allowShare = true, allowSaf = true } = opts;

  /* ---- 原生：真实 JizuraSaver 链路（绝不谎报）---- */
  if (canSaveToMovies()) {
    const pref: SavePlacePref = opts.savePlace ?? getSavePlacePref();
    if (pref === 'movies') {
      const r = await saveToMovies(blob, name, mime);
      if (r.ok) return { place: 'movies', name, displayPath: r.displayPath };
      return { place: 'declined', name, error: r.error };
    }
    // 'ask' → 交由 UI 询问（相册 / 自选位置）
    return { place: 'ask', name };
  }

  /* ---- Web / Electron（或原生缺插件）---- */
  if (allowGallery && canSaveToGallery()) {
    if (await saveToGallery(blob, name)) return { place: 'movies', name, displayPath: '相册' };
  }
  if (allowSaf) {
    const r = await pickAndWrite(blob, name, mime);
    if (r.ok) return { place: 'saf', name, displayPath: r.path, path: r.path };
    if (r.declined) return { place: 'declined', name };
  }
  if (allowShare && (await shareBlob(blob, name, mime))) return { place: 'share', name };
  if (await downloadBlob(blob, name)) return { place: 'download', name };
  return { place: 'declined', name };
}

/** 当前可用的落点清单（供 UI 渲染）。 */
export function availablePlaces(): SavePlace[] {
  const out: SavePlace[] = [];
  if (canSaveToMovies()) out.push('movies');
  out.push('saf');
  const host = getHost();
  if (host && typeof host.shareFile === 'function') out.push('share');
  out.push('download');
  return out;
}

/* ---------------------------------------------------------------------------
 * QA 探针钩子 —— 仅供运行时探针直接驱动「分块保存」原语（不参与任何业务逻辑）。
 * 生产环境无人调用即零开销；与既有 window.__jzSigStat 同风格。
 * ------------------------------------------------------------------------- */
if (typeof window !== 'undefined') {
  (window as unknown as { __jzNativeSave?: unknown }).__jzNativeSave = {
    saveToMovies,
    pickAndSave,
    saveFileSmart,
    getSavePlacePref,
    setSavePlacePref,
  };
}
