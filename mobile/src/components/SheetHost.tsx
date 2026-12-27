import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from 'react';
import { useEngineState } from '../engine/useEngine';

/** 每个抽屉组件收到的标准 props（由 SheetHost 注入）。 */
export interface SheetViewProps {
  open: boolean;
  onClose: () => void;
}

export interface SheetStackItem {
  key: number;
  name: string;
  props: Record<string, unknown>;
}

export interface SheetApi {
  /** 打开命名抽屉（可带 props）；已在栈上则叠加一层（支持嵌套两层） */
  open: (name: string, props?: Record<string, unknown>) => void;
  /** 关闭栈顶 */
  close: () => void;
  /** 关闭全部 */
  closeAll: () => void;
  /** 当前栈深度 */
  depth: number;
  /** 栈顶项 */
  top: SheetStackItem | null;
}

const SheetCtx = createContext<SheetApi | null>(null);

/** 取抽屉路由 API（必须在 <SheetHost> 内）。 */
export function useSheet(): SheetApi {
  const api = useContext(SheetCtx);
  if (!api) throw new Error('useSheet 必须在 <SheetHost> 内使用');
  return api;
}

export interface SheetHostProps {
  /**
   * 名称 → 组件映射（T04 在此注册 12 个业务抽屉）。
   * 组件除 `SheetViewProps` 外可声明额外的命名 props（经 `open(name, props)` 注入）。
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  registry: Record<string, ComponentType<any>>;
  children: ReactNode;
}

/**
 * 抽屉路由：命名打开 / 返回栈 / 嵌套两层。
 * 栈内所有抽屉同时挂载（父抽屉保持在下方），只有栈顶可交互。
 */
export function SheetHost({ registry, children }: SheetHostProps) {
  /* ★ 订阅引擎变更（关键）：抽屉由本组件渲染（与 AppShell 并列、经 portal 挂到 body），
     不会随 AppShell 的重渲染而更新；而抽屉内常用的 `useEngineSelector((s) => s.project)`
     因 `state.project` 被**就地修改**、引用恒定，按 isEqual 判定「未变化」→ 永不触发重渲染。
     后果：抽屉里一切由引擎状态驱动的控件（主题 / 统一感 / 文字排列 / 和风·新增开关 / 颜色 / 字体…）
     都会「点了没反应」——状态确实改了，界面不动（与「包含音乐」开关同一类症状）。
     在此订阅整份快照：emit() 令 snapshot 引用变化 → 本组件重渲染 → 已挂载的抽屉随之重渲染并读到新值。 */
  useEngineState();

  const [stack, setStack] = useState<SheetStackItem[]>([]);
  const keyRef = useRef(0);

  const open = useCallback((name: string, props?: Record<string, unknown>) => {
    keyRef.current += 1;
    const item: SheetStackItem = { key: keyRef.current, name, props: props ?? {} };
    setStack((prev) => [...prev, item]);
  }, []);

  const close = useCallback(() => setStack((prev) => prev.slice(0, -1)), []);
  const closeAll = useCallback(() => setStack([]), []);

  const api = useMemo<SheetApi>(
    () => ({ open, close, closeAll, depth: stack.length, top: stack[stack.length - 1] ?? null }),
    [open, close, closeAll, stack],
  );

  return (
    <SheetCtx.Provider value={api}>
      {children}
      {stack.map((item) => {
        const Comp = registry[item.name];
        if (!Comp) {
          // eslint-disable-next-line no-console
          console.warn(`[SheetHost] 未注册的抽屉：${item.name}`);
          return null;
        }
        return <Comp key={item.key} {...item.props} open onClose={close} />;
      })}
    </SheetCtx.Provider>
  );
}
