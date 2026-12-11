import { Languages } from 'lucide-react';
import { Modal } from './Modal';
import { fill, getSystemLanguage, languageName, useI18n, type LanguagePreference } from '../i18n';

interface LanguageDialogProps {
  open: boolean;
  onClose: () => void;
}

export function LanguageDialog({ open, onClose }: LanguageDialogProps) {
  const { m, preference, setPreference } = useI18n();

  const options: Array<{ value: LanguagePreference; title: string; hint: string }> = [
    {
      value: 'system',
      title: m.language.system,
      hint: fill(m.language.systemHint, { lang: languageName(getSystemLanguage()) }),
    },
    { value: 'ru', title: m.language.russian, hint: m.language.russianHint },
    { value: 'en', title: m.language.english, hint: m.language.englishHint },
  ];

  const choose = (value: LanguagePreference) => {
    setPreference(value);
    onClose();
  };

  return (
    <Modal open={open} title={m.language.title} onClose={onClose}>
      <p className="muted small language-subtitle">{m.language.subtitle}</p>
      <div className="create-options">
        {options.map((option) => (
          <button
            key={option.value}
            className={`create-option ${preference === option.value ? 'is-active' : ''}`}
            aria-pressed={preference === option.value}
            onClick={() => choose(option.value)}
          >
            <span className="create-option-icon">
              <Languages size={22} strokeWidth={1.6} />
            </span>
            <span>
              <strong>{option.title}</strong>
              <span className="muted small">{option.hint}</span>
            </span>
          </button>
        ))}
      </div>
    </Modal>
  );
}
