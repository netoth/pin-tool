import { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { Modal } from './Modal';
import { useI18n } from '../i18n';

interface QrScannerProps {
  open: boolean;
  onClose: () => void;
  onResult: (code: string) => void;
}

export function QrScanner({ open, onClose, onResult }: QrScannerProps) {
  const { m } = useI18n();
  const videoRef = useRef<HTMLVideoElement>(null);
  const resultRef = useRef(onResult);
  resultRef.current = onResult;
  const [error, setError] = useState('');
  const [hint, setHint] = useState(m.qr.hint);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    let stream: MediaStream | null = null;
    let raf = 0;
    setError('');
    setHint(m.qr.hint);

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error(m.qr.cameraUnavailableBrowser);
        }
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        const video = videoRef.current;
        if (!video || !ctx) {
          throw new Error(m.qr.cameraUnavailable);
        }
        video.srcObject = stream;
        video.setAttribute('playsinline', 'true');
        await video.play();

        const tick = () => {
          if (cancelled) return;
          const v = videoRef.current;
          if (!v) return;
          if (v.readyState === v.HAVE_ENOUGH_DATA && v.videoWidth && v.videoHeight) {
            canvas.width = v.videoWidth;
            canvas.height = v.videoHeight;
            ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
            const frame = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const found = jsQR(frame.data, frame.width, frame.height, { inversionAttempts: 'dontInvert' });
            if (found?.data) {
              cancelled = true;
              stream?.getTracks().forEach((t) => t.stop());
              setHint(m.qr.found);
              resultRef.current(found.data.trim());
              return;
            }
          }
          raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : m.qr.openError);
      }
    })();

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [open, m]);

  return (
    <Modal open={open} title={m.qr.title} onClose={onClose}>
      <div className="scanner">
        <video ref={videoRef} muted playsInline />
        <div className="scanner-frame" aria-hidden="true" />
        {error ? <p className="form-error">{error}</p> : <p className="muted small center">{hint}</p>}
      </div>
    </Modal>
  );
}
