/**
 * src/i18n/index.ts —— 轻量 i18n（无第三方依赖）
 * ---------------------------------------------------------------------------
 * 本次**只交付简体中文**（zh-Hans）。语言入口保留 7 项，非 zh-Hans 一律
 * 「语言包待补」并置灰（见 LANG_LIST.available），其文案回退 zh-Hans。
 *
 * 用法：
 *   const { t, lang, setLang } = useI18n();
 *   t('tab.preview')            // '预览'
 *   t('meta.hint', {})          // 支持 {name} 变量替换
 */

import { useSyncExternalStore } from 'react';
import zhHans, { type Messages } from './locales/zh-Hans';
import ja from './locales/ja';
import en from './locales/en';
import zhHant from './locales/zh-Hant';
import ko from './locales/ko';
import id from './locales/id';
import vi from './locales/vi';

export type { Messages };

export type LangCode = 'ja' | 'en' | 'zh-Hant' | 'zh-Hans' | 'ko' | 'id' | 'vi';

export interface LangMeta {
  code: LangCode;
  label: string;
  /** 是否有可用语言包（本次仅 zh-Hans 为 true） */
  available: boolean;
}

/** 语言入口（顺序与 PRD 一致：7 项）。 */
export const LANG_LIST: LangMeta[] = [
  { code: 'ja', label: '日本語', available: false },
  { code: 'en', label: 'English', available: false },
  { code: 'zh-Hant', label: '繁體中文', available: false },
  { code: 'zh-Hans', label: '简体中文', available: true },
  { code: 'ko', label: '한국어', available: false },
  { code: 'id', label: 'Bahasa Indonesia', available: false },
  { code: 'vi', label: 'Tiếng Việt', available: false },
];

/** 各语言覆盖词典（非 zh-Hans 为空 → 回退基准）。 */
const OVERRIDES: Record<LangCode, Partial<Messages>> = {
  ja,
  en,
  'zh-Hant': zhHant,
  'zh-Hans': zhHans,
  ko,
  id,
  vi,
};

const listeners = new Set<() => void>();
let current: LangCode = 'zh-Hans';

export function getLang(): LangCode {
  return current;
}

export function setLang(code: LangCode): void {
  if (!(code in OVERRIDES) || code === current) return;
  current = code;
  listeners.forEach((l) => l());
}

export function subscribeLang(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** 当前生效词典（基准 + 覆盖合并）。 */
export function messages(): Messages {
  return { ...zhHans, ...OVERRIDES[current] };
}

/** 取文案；缺失回退键名本身。支持 `{name}` 变量替换。 */
export function t(key: keyof Messages, vars?: Record<string, string | number>): string {
  const dict = messages();
  let out: string = dict[key] ?? String(key);
  if (vars) {
    for (const k of Object.keys(vars)) out = out.split(`{${k}}`).join(String(vars[k]));
  }
  return out;
}

/** React hook：语言状态 + t + setLang。 */
export function useI18n(): {
  lang: LangCode;
  t: typeof t;
  setLang: typeof setLang;
  messages: Messages;
} {
  const lang = useSyncExternalStore(subscribeLang, getLang, getLang);
  // lang 参与依赖，保证切换后组件拿到新词典
  void lang;
  return { lang, t, setLang, messages: messages() };
}
