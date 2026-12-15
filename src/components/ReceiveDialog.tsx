import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { Camera, Check, ClipboardCopy, Loader2 } from 'lucide-react';
import { deviceId, deviceName, getStunEnabled, setDeviceName, setStunEnabled } from '../db';
import { Modal } from './Modal';
import { QrScanner } from './QrScanner';
import { acceptOffer, PeerLink } from '../sync/link';
import { SyncSession } from '../sync/session';
import type { DeviceInfo } from '../sync/link';
import { toast } from '../lib/toast';
import { fill, messages, pluralize, useI18n } from '../i18n';

type Stage = 'input' | 'waiting' | 'connecting' | 'connected';

interface ReceiveDialogProps {
  open: boolean;
  onClose: () => void;
}

function errText(error: unknown): string {
  return error instanceof Error ? error.message : messages().common.genericError;
}

export function ReceiveDialog({ open, onClose }: ReceiveDialogProps) {
  const { m } = useI18n();
  const [stage, setStage] = useState<Stage>('input');
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState(deviceName());
  const [stun, setStun] = useState(true);
  const [inputCode, setInputCode] = useState('');
  const [answerCode, setAnswerCode] = useState('');
  const [remote, setRemote] = useState<DeviceInfo | null>(null);
  const [safety, setSafety] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [qr, setQr] = useState<string | null>(null);
  const [scan, setScan] = useState(false);

  const linkRef = useRef<PeerLink | null>(null);
  const sessionRef = useRef<SyncSession | null>(null);
  const closingRef = useRef(false);

  const displayName = name.trim() || deviceName();

  const closeLink = () => {
    closingRef.current = true;
    sessionRef.current?.dispose();
    sessionRef.current = null;
    linkRef.current?.close();
    linkRef.current = null;
    closingRef.current = false;
  };

  const reset = () => {
    closeLink();
    setStage('input');
    setBusy(false);
    setInputCode('');
    setAnswerCode('');
    setRemote(null);
    setSafety('');
    setStatus('');
    setError('');
    setQr(null);
    setScan(false);
  };

  useEffect(() => {
    if (!open) {
      reset();
      return;
    }
    setError('');
    setStatus('');
    setName(deviceName());
    getStunEnabled().then(setStun).catch(() => undefined);
    // Only reset when the dialog opens; `reset` is stable enough for that.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    return () => {
      closingRef.current = true;
      sessionRef.current?.dispose();
      linkRef.current?.close();
      closingRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (stage !== 'waiting' || !answerCode) {
      setQr(null);
      return;
    }
    let alive = true;
    QRCode.toDataURL(answerCode, {
      errorCorrectionLevel: 'L',
      margin: 1,
      width: 420,
      color: { dark: '#e8e8e8', light: '#151515' },
    })
      .then((url) => {
        if (alive) setQr(url);
      })
      .catch(() => {
        if (alive) setQr(null);
      });
    return () => {
      alive = false;
    };
  }, [stage, answerCode]);

  const persistName = async () => {
    await setDeviceName(displayName);
    setName(displayName);
  };

  const join = async (code: string) => {
    setBusy(true);
    setError('');
    setStage('connecting');
    setStatus(m.sync.parsing);
    try {
      await persistName();
      const result = await acceptOffer(code, { deviceId: deviceId(), name: displayName }, stun);
      linkRef.current = result.link;
      setRemote(result.remote);
      setAnswerCode(result.answerCode);
      setStage('waiting');
      setStatus(m.sync.answerHint);
      await result.link.waitOpen(30_000);
      if (closingRef.current) return;
      setSafety(await result.link.computeSafetyCode());
      sessionRef.current = new SyncSession(result.link, {
        onStatus: setStatus,
        onRemoteChanged: (count) => {
          if (count > 0) toast(fill(m.sync.changesReceived, { count }));
        },
        onRemoteImages: (count) => {
          if (count > 0) toast(fill(m.sync.imagesReceived, { images: `${count} ${pluralize(count, 'object')}` }));
        },
        onClosed: () => {
          if (closingRef.current) return;
          setStage('input');
          setRemote(null);
          setSafety('');
          setStatus('');
          toast(m.sync.connectionClosed);
        },
      });
      setStage('connected');
      setStatus(m.sync.connected);
    } catch (err) {
      setError(errText(err));
      setStage('input');
      setAnswerCode('');
      setRemote(null);
      linkRef.current?.close();
      linkRef.current = null;
    } finally {
      setBusy(false);
    }
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast(m.common.copied);
    } catch {
      toast(m.common.copyFailed, 'error');
    }
  };

  const toggleStun = async (on: boolean) => {
    setStun(on);
    await setStunEnabled(on);
  };

  const onScanResult = (code: string) => {
    setScan(false);
    setInputCode(code);
    void join(code);
  };

  return (
    <>
      <Modal open={open} title={m.sync.title} onClose={onClose} wide>
        {stage === 'input' && (
          <div className="sync-panel">
            <label className="field">
              <span>{m.sync.thisDevice}</span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                onBlur={() => persistName().catch(() => undefined)}
                placeholder={m.sync.deviceNamePlaceholder}
              />
            </label>

            <p className="step-note">{m.sync.scanFirst}</p>
            <textarea
              className="code-field tall"
              value={inputCode}
              onChange={(e) => setInputCode(e.target.value)}
              placeholder={m.sync.insertOfferPlaceholder}
              autoFocus
            />
            <div className="row">
              <button className="btn" onClick={() => setScan(true)}>
                <Camera size={15} /> {m.sync.scan}
              </button>
              <button className="btn btn-primary" disabled={!inputCode.trim() || busy} onClick={() => join(inputCode)}>
                {busy ? <Loader2 size={15} className="spin" /> : <Check size={15} />} {m.sync.connect}
              </button>
            </div>

            <label className="check">
              <input type="checkbox" checked={stun} onChange={(e) => toggleStun(e.target.checked)} />
              <span>{m.sync.stun}</span>
            </label>
            <p className="muted small">{m.sync.privacy}</p>
            {error && <p className="form-error">{error}</p>}
          </div>
        )}

        {stage === 'waiting' && (
          <div className="sync-panel">
            <p className="step-note">{m.sync.answerHint}</p>
            <div className="sync-code">
              <div className="sync-qr">
                {qr ? <img src={qr} alt={m.common.qrAlt} /> : <div className="sync-qr-empty">{m.common.qrDoesNotFit}</div>}
              </div>
              <p className="muted small center">{qr ? m.sync.qrAnswer : m.common.qrTooLong}</p>
              <textarea className="code-field" readOnly value={answerCode} onFocus={(e) => e.currentTarget.select()} />
              <div className="row">
                <button className="btn" onClick={() => copy(answerCode)}>
                  <ClipboardCopy size={15} /> {m.common.copy}
                </button>
              </div>
            </div>
            <div className="sync-waiting">
              <Loader2 size={18} className="spin" /> {m.sync.waiting}
            </div>
            {error && <p className="form-error">{error}</p>}
            <div className="row row-end">
              <button className="btn" onClick={reset}>
                {m.common.cancel}
              </button>
            </div>
          </div>
        )}

        {stage === 'connecting' && (
          <div className="sync-waiting sync-waiting-big">
            <Loader2 size={22} className="spin" />
            <span>{status || m.sync.connecting}</span>
          </div>
        )}

        {stage === 'connected' && (
          <div className="sync-panel">
            <div className="sync-connected">
              <span className="dot-live" />
              <div>
                <strong>{remote?.name ?? m.sync.deviceFallback}</strong>
                <span className="muted small">
                  {safety ? fill(m.sync.verificationCode, { code: safety }) : m.sync.directConnection}
                </span>
              </div>
            </div>
            {safety && <p className="muted small">{m.sync.safetyNote}</p>}
            <p className="step-note">{m.sync.autoReceiveNote}</p>

            {status && <p className="sync-status">{status}</p>}
            {error && <p className="form-error">{error}</p>}

            <div className="row row-end">
              <button className="btn" onClick={reset}>
                {m.sync.disconnect}
              </button>
            </div>
          </div>
        )}
      </Modal>

      <QrScanner open={scan} onClose={() => setScan(false)} onResult={onScanResult} />
    </>
  );
}
