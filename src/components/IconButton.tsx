import type { LucideIcon } from 'lucide-react';

interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  icon: LucideIcon;
  label: string;
  active?: boolean;
  danger?: boolean;
  size?: 'sm' | 'md' | 'lg';
}

export function IconButton({ icon: Icon, label, active, danger, size = 'md', className, ...rest }: IconButtonProps) {
  return (
    <button
      type="button"
      className={`icon-btn icon-btn-${size} ${active ? 'is-active' : ''} ${danger ? 'is-danger' : ''} ${className ?? ''}`}
      aria-label={label}
      title={label}
      {...rest}
    >
      <Icon size={size === 'lg' ? 22 : size === 'sm' ? 15 : 18} strokeWidth={1.7} />
    </button>
  );
}
