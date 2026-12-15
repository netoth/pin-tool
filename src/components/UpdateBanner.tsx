import { useEffect, useState } from 'react';
import { ArrowUpRight, AlertTriangle } from 'lucide-react';
import { useI18n, fill } from '../i18n';
import { APP_VERSION, RELEASES_URL, fetchLatestRelease, isNewerVersion } from '../lib/update';

const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

export function UpdateBanner() {
  const { m } = useI18n();
  const [latest, setLatest] = useState<{ version: string; url: string } | null>(null);

  useEffect(() => {
    let alive = true;
    const check = async () => {
      const info = await fetchLatestRelease();
      if (!alive || !info) return;
      if (isNewerVersion(info.version, APP_VERSION)) {
        setLatest({ version: info.version, url: info.url || RELEASES_URL });
      }
    };

    void check();
    const timer = window.setInterval(() => void check(), CHECK_EVERY_MS);
    const onFocus = () => void check();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void check();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  useEffect(() => {
    document.body.classList.toggle('has-update-banner', Boolean(latest));
    return () => {
      document.body.classList.remove('has-update-banner');
    };
  }, [latest]);

  useEffect(() => {
    if (!latest) return;
    const el = document.querySelector<HTMLElement>('.update-banner');
    const apply = () => {
      const h = el?.offsetHeight ?? 0;
      document.body.style.setProperty('--update-banner-h', `${h}px`);
    };
    apply();
    window.addEventListener('resize', apply);
    return () => {
      window.removeEventListener('resize', apply);
      document.body.style.removeProperty('--update-banner-h');
    };
  }, [latest]);

  if (!latest) return null;

  return (
    <div className="update-banner" role="status" aria-live="polite">
      <div className="update-banner-inner">
        <span className="update-banner-icon" aria-hidden="true">
          <AlertTriangle size={18} />
        </span>
        <div className="update-banner-text">
          <strong className="update-banner-title">{fill(m.update.available, { version: latest.version })}</strong>
          <span className="update-banner-note">{m.update.required}</span>
        </div>
        <a className="btn btn-primary update-banner-action" href={latest.url || RELEASES_URL} target="_blank" rel="noreferrer noopener">
          {m.update.download}
          <ArrowUpRight size={15} />
        </a>
      </div>
    </div>
  );
}
