/* ============================================================================
 * desktop/gpu-health.cjs — GPU 崩溃健康记录与软件渲染降级判定（纯函数 · 零 electron 依赖）
 * ----------------------------------------------------------------------------
 * 降级策略：
 *   - 24 小时窗口内累计 >= 2 次不同的 GPU 进程异常退出，才临时启用软件渲染（disableHardwareAcceleration）。
 *     同一次崩溃会被 Electron 同时派发为 child-process-gone 与 gpu-process-crashed，短时间内的重复通知只计一次。
 *   - 单次偶发崩溃不降级（避免一次驱动抖动让后续所有启动都退回软件渲染）。
 *   - 显式 --soft-gpu / JIZURA_SOFT_GPU=1 通过 opts.forceSoft === true 强制软件渲染。
 * ========================================================================== */
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const WINDOW_MS = 24 * 3600 * 1000;
const MONTH_MS = 30 * 24 * 3600 * 1000;
/** 同一次 GPU 崩溃在不同事件源中重复派发的去重窗口。 */
const DEDUP_MS = 1000;

function emptyHealth() {
  return { count: 0, lastAt: 0, reason: '' };
}

function normalizeRecord(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return emptyHealth();
  const countNum = Number(raw.count);
  const lastAtNum = Number(raw.lastAt);
  return {
    count: Number.isFinite(countNum) && countNum > 0 ? Math.floor(countNum) : 0,
    lastAt: Number.isFinite(lastAtNum) && lastAtNum > 0 ? lastAtNum : 0,
    reason: raw.reason == null ? '' : String(raw.reason).slice(0, 200),
  };
}

/**
 * 读取健康记录 JSON。文件不存在或 JSON 解析失败返回 { count: 0, lastAt: 0, reason: '' }。
 * 对旧版纯文本标记文件（*.flag，如 soft-gpu.flag）兼容读取文本内容存入 reason。
 */
function loadHealth(filePath) {
  let text;
  try {
    text = fs.readFileSync(filePath, 'utf8');
  } catch (e) {
    return emptyHealth();
  }
  try {
    return normalizeRecord(JSON.parse(text));
  } catch (e) {
    if (/\.flag$/i.test(String(filePath))) {
      const reason = String(text || '').trim();
      return { count: 0, lastAt: 0, reason: reason.slice(0, 200) };
    }
    return emptyHealth();
  }
}

/** 原子写入健康记录：先写同目录 .tmp 文件再 rename 覆盖目标。 */
function saveHealth(filePath, record) {
  const payload = normalizeRecord(record);
  const tmpPath = filePath + '.tmp';
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2) + '\n', 'utf8');
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try { fs.rmSync(tmpPath, { force: true }); } catch (e) { /* 忽略清理失败 */ }
    throw err;
  }
}

/**
 * 记录一次 GPU 崩溃：
 *   - 距上次崩溃时间倒退（系统时钟回拨 / 未来时间戳），或间隔超过 24h 窗口 → 开启新窗口重新计 1；
 *   - 距上次不足 DEDUP_MS（1s）→ 视为同一事件的重复派发，幂等返回归一化后的原记录；
 *   - 其余情况累加 count 并刷新 lastAt。
 */
function recordGpuCrash(record, nowMs, reason) {
  const ts = typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now();
  const prevLastAt = record && Number.isFinite(Number(record.lastAt)) ? Number(record.lastAt) : 0;
  const prevCount = record && Number.isFinite(Number(record.count)) ? Number(record.count) : 0;
  const delta = ts - prevLastAt;
  if (prevCount > 0 && prevLastAt > 0 && delta >= 0 && delta < DEDUP_MS) {
    const cur = normalizeRecord(record);
    return { count: cur.count, lastAt: cur.lastAt, reason: cur.reason };
  }
  const count = (delta < 0 || delta > WINDOW_MS) ? 1 : (prevCount > 0 ? Math.floor(prevCount) + 1 : 1);
  return {
    count,
    lastAt: ts,
    reason: String(reason == null ? '' : reason).slice(0, 200),
  };
}

/** 是否使用软件渲染：forceSoft 恒 true；否则需 24h 内崩溃 >= 2 次。 */
function shouldUseSoftwareGpu(record, nowMs, opts) {
  if (opts && opts.forceSoft === true) return true;
  const r = record && typeof record === 'object' ? record : {};
  const count = Number(r.count) || 0;
  const lastAt = Number(r.lastAt) || 0;
  const ts = typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now();
  return count >= 2 && (ts - lastAt) <= WINDOW_MS;
}

module.exports = {
  WINDOW_MS,
  DEDUP_MS,
  loadHealth,
  saveHealth,
  recordGpuCrash,
  shouldUseSoftwareGpu,
};
