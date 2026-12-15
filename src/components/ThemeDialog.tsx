import { Monitor, Moon, Sun } from 'lucide-react';
import { Modal } from './Modal';
import { fill, useI18n } from '../i18n';
import { getSystemTheme, useTheme, type ThemePreference } from '../lib/theme';

interface ThemeDialogProps {
  open: boolean;
  onClose: () => void;
}

export function ThemeDialog({ open, onClose }: ThemeDialogProps) {
  const { m } = useI18n();
  const { preference, setPreference } = useTheme();

  const systemTheme = getSystemTheme();
  const options: Array<{ value: ThemePreference; title: string; hint: string; icon: typeof Sun }> = [
    {
      value: 'system',
      title: m.theme.system,
      hint: fill(m.theme.systemHint, { theme: systemTheme === 'light' ? m.theme.light : m.theme.dark }),
      icon: Monitor,
    },
    { value: 'dark', title: m.theme.dark, hint: m.theme.darkHint, icon: Moon },
    { value: 'light', title: m.theme.light, hint: m.theme.lightHint, icon: Sun },
  ];

  const choose = (value: ThemePreference) => {
    setPreference(value);
    onClose();
  };

  return (
    <Modal open={open} title={m.theme.title} onClose={onClose}>
      <p className="muted small dialog-subtitle">{m.theme.subtitle}</p>
      <div className="create-options">
        {options.map((option) => {
          const Icon = option.icon;
          return (
            <button
              key={option.value}
              className={`create-option ${preference === option.value ? 'is-active' : ''}`}
              aria-pressed={preference === option.value}
              onClick={() => choose(option.value)}
            >
              <span className="create-option-icon">
                <Icon size={22} strokeWidth={1.6} />
              </span>
              <span>
                <strong>{option.title}</strong>
                <span className="muted small">{option.hint}</span>
              </span>
            </button>
          );
        })}
      </div>
    </Modal>
  );
}
