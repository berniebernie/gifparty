import { useEffect, useRef, useState } from 'react';
import { Globe, Check } from 'lucide-react';
import { LOCALE_OPTIONS, useI18n } from '../lib/i18n';

export function LanguageSwitcher() {
  const { locale, setLocale, t } = useI18n();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener('pointerdown', onOutside);
    return () => window.removeEventListener('pointerdown', onOutside);
  }, [open]);

  const active = LOCALE_OPTIONS.find((o) => o.code === locale) ?? LOCALE_OPTIONS[0];

  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label={t('app.language')}
        aria-expanded={open}
        className="min-h-[36px] px-2 rounded-md bg-[#111214] hover:bg-[#22252b] border border-white/8 text-[11px] font-mono font-semibold text-[#d4d7dd] flex items-center gap-1 whitespace-nowrap transition"
      >
        <Globe className="w-3.5 h-3.5 text-[#9aa0aa]" />
        <span>{active.label}</span>
      </button>

      {open && (
        <div className="absolute right-0 top-[calc(100%+6px)] z-50 w-36 bg-[#191b1f] border border-white/12 rounded-lg shadow-2xl p-1 flex flex-col">
          {LOCALE_OPTIONS.map((opt) => {
            const isSelected = opt.code === locale;
            return (
              <button
                key={opt.code}
                type="button"
                onClick={() => {
                  setLocale(opt.code);
                  setOpen(false);
                }}
                className={`min-h-[38px] px-2.5 rounded-md text-left text-xs flex items-center justify-between transition ${
                  isSelected
                    ? 'bg-[#2a2e36] text-[#f4f4f6] font-semibold'
                    : 'text-[#9aa0aa] hover:text-[#f4f4f6] hover:bg-white/[0.06]'
                }`}
              >
                <span>{opt.nativeName}</span>
                {isSelected && <Check className="w-3.5 h-3.5 text-[#f04438]" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
