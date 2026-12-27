/**
 * src/engine/useEngine.ts
 * ---------------------------------------------------------------------------
 * React 侧桥接：把 engineStore 的订阅 / 快照 / 事件总线包成 hooks。
 * T04 的业务页面全部经这里接引擎，**不要直接摸 window.JIZURA_APP**。
 *
 * 提供：
 *   useEngineState()            整棵快照（引用稳定，整树订阅）
 *   useEngineSelector(sel, eq) 细粒度选择器（避免整树重渲染）
 *   useEngine()                 { app, state } 便捷组合
 *   useActions() / useQueries() 稳定引用
 *   useHost()                   当前宿主适配器
 *   useEngineEvent(evt, fn)     订阅瞬时事件（toast / busy / tap / …）
 */

import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import type { AppSnapshot, HostAdapter, JizuraApp } from '../../../core/engine-globals';
import {
  actions,
  getApp,
  getHost,
  getSnapshot,
  on,
  queries,
  subscribe,
  type EngineEvents,
} from './engineStore';

/** 整棵快照（控制器已缓存，引用稳定）。 */
export function useEngineState(): AppSnapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/**
 * 细粒度选择器：仅当 `selector(snapshot)` 的返回值按 `isEqual` 变化时才重渲染。
 * 内部缓存上次结果，满足 useSyncExternalStore 对 getSnapshot 引用稳定性的要求。
 *
 * @example
 *   const playing = useEngineSelector((s) => s.playing);
 *   const lines = useEngineSelector((s) => s.plan?.lines?.length ?? 0);
 */
export function useEngineSelector<T>(
  selector: (snapshot: AppSnapshot) => T,
  isEqual: (a: T, b: T) => boolean = Object.is,
): T {
  const cache = useRef<{ has: boolean; value: T }>({ has: false, value: undefined as unknown as T });

  const getSelected = useCallback(() => {
    const next = selector(getSnapshot());
    if (!cache.current.has || !isEqual(cache.current.value, next)) {
      cache.current = { has: true, value: next };
    }
    return cache.current.value;
  }, [selector, isEqual]);

  return useSyncExternalStore(subscribe, getSelected, getSelected);
}

/** 便捷组合：拿控制器引用 + 当前快照。 */
export function useEngine(): { app: JizuraApp | null; state: AppSnapshot } {
  const state = useEngineState();
  return { app: getApp(), state };
}

/** 动作集合（引用稳定，未就绪返回 null）。 */
export function useActions(): JizuraApp['actions'] | null {
  return actions();
}

/** 查询集合（引用稳定，未就绪返回 null）。 */
export function useQueries(): JizuraApp['queries'] | null {
  return queries();
}

/** 当前宿主适配器。 */
export function useHost(): HostAdapter | null {
  return getHost();
}

/**
 * 订阅引擎瞬时事件（toast / busy / tap / audio / lyrics / exportProgress / …）。
 * handler 始终使用最新引用（经 ref 转发），无需在调用方 useCallback。
 */
export function useEngineEvent<K extends keyof EngineEvents>(
  event: K,
  handler: (payload: EngineEvents[K]) => void,
): void {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => on(event, (payload) => ref.current(payload)), [event]);
}
