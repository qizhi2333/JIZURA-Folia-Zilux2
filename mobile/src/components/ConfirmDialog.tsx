/**
 * src/components/ConfirmDialog.tsx —— 应用内确认对话框
 * ---------------------------------------------------------------------------
 * ★ 为什么不用 window.confirm：
 *   Android WebView / Capacitor 下 `window.confirm()` **不可靠** —— 实测它可能
 *   不弹框、或弹出后瞬间被关闭并立即返回 `false`。用它做「导出前二次确认」会
 *   导致导出被静默拦掉（用户看到界面闪一瞬就没了，导出根本没开始）。
 *   本组件用应用内浮层实现同样的语义，不依赖任何 WebView 原生对话框。
 *
 * 用法（可在任意事件处理器里 await）：
 *   if (!(await askConfirm({ message: '要删除这一行吗？', danger: true }))) return;
 *
 * 安全回退：宿主未挂载时返回 **false**（宁可不动，也不静默执行破坏性操作）。
 */

import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export interface ConfirmOptions {
  /** 标题（可选） */
  title?: ReactNode;
  /** 正文（必填） */
  message: ReactNode;
  /** 确认按钮文案（默认「确定」） */
  okLabel?: string;
  /** 取消按钮文案（默认「取消」） */
  cancelLabel?: string;
  /** 破坏性操作：确认按钮用危险色 */
  danger?: boolean;
}

interface ConfirmRequest extends Required<Omit<ConfirmOptions, 'title'>> {
  id: number;
  title?: ReactNode;
  resolve: (v: boolean) => void;
}

let seq = 0;
let push: ((req: ConfirmRequest | null) => void) | null = null;

/**
 * 请求一次应用内确认。返回用户是否点了「确定」。
 * 宿主未挂载时返回 false（安全回退，绝不静默确认）。
 */
export function askConfirm(opts: ConfirmOptions): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const req: ConfirmRequest = {
      id: ++seq,
      title: opts.title,
      message: opts.message,
      okLabel: opts.okLabel || '确定',
      cancelLabel: opts.cancelLabel || '取消',
      danger: !!opts.danger,
      resolve,
    };
    if (push) push(req);
    else resolve(false);
  });
}

/** 确认对话框宿主（在 App 里挂一次即可）。 */
export function ConfirmHost(): ReactNode {
  const [req, setReq] = useState<ConfirmRequest | null>(null);

  useEffect(() => {
    push = setReq;
    return () => {
      // 卸载时把未决请求按「取消」结算，避免调用方永远挂着
      setReq((cur) => {
        if (cur) cur.resolve(false);
        return null;
      });
      push = null;
    };
  }, []);

  // 物理返回键 / ESC 视为取消
  useEffect(() => {
    if (!req) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        req.resolve(false);
        setReq(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [req]);

  if (!req) return null;

  const settle = (v: boolean): void => {
    req.resolve(v);
    setReq(null);
  };

  return createPortal(
    <div className="jz-confirm-root">
      <button
        type="button"
        className="jz-confirm-backdrop"
        aria-label={req.cancelLabel}
        tabIndex={-1}
        onClick={() => settle(false)}
      />
      <div className="jz-confirm-panel" role="alertdialog" aria-modal="true">
        {req.title ? <h3 className="jz-confirm-title">{req.title}</h3> : null}
        <div className="jz-confirm-msg">{req.message}</div>
        <div className="jz-confirm-btns">
          <button type="button" className="jz-chip" onClick={() => settle(false)}>
            {req.cancelLabel}
          </button>
          <button
            type="button"
            className={req.danger ? 'jz-chip jz-chip--danger' : 'jz-btn-primary'}
            onClick={() => settle(true)}
          >
            {req.okLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export default ConfirmHost;
