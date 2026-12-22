import type { Language } from '../state/config';
import { session } from '../state/session.svelte';
import { commonLocales } from './locales/common';
import { panelLocales } from './locales/panel';
import { asideLocales } from './locales/aside';
import { pagesLocales } from './locales/pages';

export type Locale = Language;

export const LOCALE_OPTIONS: ReadonlyArray<{ value: Locale; label: string; short: string }> = [
  { value: 'en', label: 'English', short: 'EN' },
  { value: 'zh-CN', label: '简体中文', short: '简' },
  { value: 'zh-TW', label: '繁體中文', short: '繁' },
];

export type CommonKey = keyof typeof commonLocales.en;
export type PanelKey = keyof typeof panelLocales.en;
export type AsideKey = keyof typeof asideLocales.en;
export type PagesKey = keyof typeof pagesLocales.en;
export type I18nKey = CommonKey | PanelKey | AsideKey | PagesKey;

const dicts: Record<Locale, Record<string, string>> = {
  en: {
    ...commonLocales.en,
    ...panelLocales.en,
    ...asideLocales.en,
    ...pagesLocales.en,
  },
  'zh-CN': {
    ...commonLocales['zh-CN'],
    ...panelLocales['zh-CN'],
    ...asideLocales['zh-CN'],
    ...pagesLocales['zh-CN'],
  },
  'zh-TW': {
    ...commonLocales['zh-TW'],
    ...panelLocales['zh-TW'],
    ...asideLocales['zh-TW'],
    ...pagesLocales['zh-TW'],
  },
};

export function getLocale(): Locale {
  const lang = session.settings.language;
  if (lang === 'zh-CN' || lang === 'zh-TW' || lang === 'en') return lang;
  return 'en';
}

export function setLocale(lang: Locale) {
  session.settings.language = lang;
  session.saveSettings();
  if (typeof document !== 'undefined') {
    document.documentElement.lang = lang;
  }
}

export function t(key: I18nKey, vars?: Record<string, string | number>): string {
  const locale = getLocale();
  let str = dicts[locale][key] ?? dicts.en[key] ?? String(key);
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      str = str.replaceAll(`{${k}}`, String(v));
    }
  }
  return str;
}

export const i18n = {
  get locale(): Locale {
    return getLocale();
  },
  setLocale,
  t,
};
