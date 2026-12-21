import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import en from '../locales/en.json';
import fr from '../locales/fr.json';
import de from '../locales/de.json';
import es from '../locales/es.json';

export type LocaleCode = 'en' | 'fr' | 'de' | 'es';

export const LOCALE_OPTIONS: { code: LocaleCode; label: string; nativeName: string }[] = [
  { code: 'en', label: 'EN', nativeName: 'English' },
  { code: 'fr', label: 'FR', nativeName: 'Français' },
  { code: 'de', label: 'DE', nativeName: 'Deutsch' },
  { code: 'es', label: 'ES', nativeName: 'Español' },
];

type TranslationDict = Record<string, Record<string, string>>;

const DICTIONARIES: Record<LocaleCode, TranslationDict> = {
  en: en as TranslationDict,
  fr: fr as TranslationDict,
  de: de as TranslationDict,
  es: es as TranslationDict,
};

const STORAGE_KEY = 'stopframe-locale';

function readSavedLocale(): LocaleCode {
  // Always default to English unless the user explicitly chose a language before.
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === 'en' || saved === 'fr' || saved === 'de' || saved === 'es') {
      return saved;
    }
  } catch {
    // ignore
  }
  return 'en';
}

interface I18nContextValue {
  locale: LocaleCode;
  setLocale: (code: LocaleCode) => void;
  t: (key: string, vars?: Record<string, string | number>) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<LocaleCode>(readSavedLocale);

  const value = useMemo<I18nContextValue>(() => {
    const setLocale = (code: LocaleCode) => {
      setLocaleState(code);
      try {
        window.localStorage.setItem(STORAGE_KEY, code);
      } catch {
        // ignore
      }
    };

    const t = (key: string, vars?: Record<string, string | number>): string => {
      const [section, field] = key.split('.');
      const activeDict = DICTIONARIES[locale];
      const fallbackDict = DICTIONARIES.en;
      let template =
        (section && field ? activeDict?.[section]?.[field] : undefined) ??
        (section && field ? fallbackDict?.[section]?.[field] : undefined) ??
        key;

      if (vars) {
        for (const [k, v] of Object.entries(vars)) {
          template = template.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
        }
      }
      return template;
    };

    return { locale, setLocale, t };
  }, [locale]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error('useI18n must be used inside I18nProvider');
  return ctx;
}
