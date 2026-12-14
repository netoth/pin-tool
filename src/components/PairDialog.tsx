import { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { Camera, ClipboardCopy, Loader2, RefreshCw, ShieldCheck } from 'lucide-react';
import {
  extractPairPin,
  formatPairPin,
  makePairPin,
  normalizePin,
  PairSession,
  PAIR_TTL_MS,
  pairLink,
  type PairPeer,
  type PairSession as PairSessionType,
} from '../net/pairing';
import type { PairedDevice } from '../types';
import { fill, useI18n } from '../i18n';
import { toast } from '../lib/toast';
import { Modal } from './Modal';
import { QrScanner } from './QrScanner';

type Role = 'host' | 'join';
type Stage = 'choose' | 'wait' | 'verify' | 'done';

interface PairDialogProps {
  open: boolean;
  initialPin?: string | null;
  onClose: () => void;
}

function formatRemaining(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function errText(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

export function PairDialog({ open, initialPin, onClose }: PairDialogProps) {
  const { m } = useI18n();
  const [stage, setStage] = useState<Stage>('choose');
  const [role, setRole] = useState<Role>('host');
  const [pin, setPin] = useState('');
  const [sas, setSas] = useState('');
  const [peer, setPeer] = useState<PairPeer | null>(null);
  const [paired, setPaired] = useState<PairedDevice | null>(null);
  const [selfConfirmed, setSelfConfirmed] = useState(false);
  const [peerConfirmed, setPeerConfirmed] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');
  const [expired, setExpired] = useState(false);
  const [expiresAt, setExpiresAt] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [entering, setEntering] = useState(false);
  const [joinInput, setJoinInput] = useState('');
  const [scan, setScan] = useState(false);
  const [qr, setQr] = useState<string | null>(null);

  const sessionRef = useRef<PairSessionType | null>(null);
  const aliveRef = useRef(false);

  const closeSession = () => {
    sessionRef.current?.close();
    sessionRef.current = null;
  };

  const resetView = () => {
    setStage('choose');
    setRole('host');
    setPin('');
    setSas('');
    setPeer(null);
    setPaired(null);
    setSelfConfirmed(false);
    setPeerConfirmed(false);
    setStarting(false);
    setError('');
    setExpired(false);
    setExpiresAt(0);
    setEntering(false);
    setJoinInput('');
    setScan(false);
  };

  const start = useCallback(
    (nextRole: Role, value: string) => {
      closeSession();
      setRole(nextRole);
      setPin(value);
      setStage('wait');
      setSas('');
      setPeer(null);
      setPaired(null);
      setSelfConfirmed(false);
      setPeerConfirmed(false);
      setStarting(true);
      setError('');
      setExpired(false);
      setExpiresAt(Date.now() + PAIR_TTL_MS);
      setNow(Date.now());

      PairSession.open(value, {
        onPeer: setPeer,
        onSas: (code) => {
          if (!aliveRef.current) return;
          setSas(code);
          setStarting(false);
          setStage('verify');
        },
        onPeerConfirmed: () => {
          if (aliveRef.current) setPeerConfirmed(true);
        },
        onPaired: (device) => {
          if (!aliveRef.current) return;
          setPaired(device);
          setStarting(false);
          setStage('done');
          sessionRef.current?.close();
          sessionRef.current = null;
        },
        onPeerLeft: () => {
          if (!aliveRef.current) return;
          setPeer(null);
          setSas('');
          setSelfConfirmed(false);
          setPeerConfirmed(false);
          setStarting(false);
          setStage('wait');
          toast(m.pair.peerLeft, 'error');
        },
        onExpire: () => {
          if (aliveRef.current) setExpired(true);
        },
        onError: (err) => {
          if (!aliveRef.current) return;
          setStarting(false);
          setError(err.message);
        },
      })
        .then((session) => {
          if (!aliveRef.current) {
            session.close();
            return;
          }
          sessionRef.current = session;
          setStarting(false);
          setExpiresAt(session.expiresAt);
        })
        .catch((err) => {
          if (!aliveRef.current) return;
          setStarting(false);
          setError(errText(err, m.common.genericError));
        });
    },
    [m],
  );

  useEffect(() => {
    if (!open) {
      aliveRef.current = false;
      closeSession();
      return;
    }
    aliveRef.current = true;
    resetView();
    const deepPin = normalizePin(initialPin);
    if (deepPin) start('join', deepPin);
    return () => {
      aliveRef.current = false;
      closeSession();
    };
    // Only react to opening the dialog; the session owns everything after that.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialPin]);

  useEffect(() => {
    if (!open || role !== 'host' || !pin || stage === 'done') {
      setQr(null);
      return;
    }
    let alive = true;
    QRCode.toDataURL(pairLink(pin), {
      errorCorrectionLevel: 'M',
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
  }, [open, role, pin, stage]);

  useEffect(() => {
    if (!open || stage === 'choose' || stage === 'done' || !expiresAt) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [open, stage, expiresAt]);

  const handleClose = () => {
    aliveRef.current = false;
    closeSession();
    resetView();
    onClose();
  };

  const beginHost = () => {
    setEntering(false);
    setError('');
    start('host', makePairPin());
  };

  const beginJoin = () => {
    const value = normalizePin(joinInput);
    if (!value) {
      setError(m.pair.wrongPin);
      return;
    }
    setError('');
    start('join', value);
  };

  const backToEnter = () => {
    closeSession();
    setStage('choose');
    setEntering(true);
    setSas('');
    setPeer(null);
    setSelfConfirmed(false);
    setPeerConfirmed(false);
    setError('');
    setExpired(false);
    setStarting(false);
  };

  const cancelVerify = () => {
    sessionRef.current?.decline();
    sessionRef.current = null;
    setStage('choose');
    setEntering(false);
    setSas('');
    setPeer(null);
    setSelfConfirmed(false);
    setPeerConfirmed(false);
    setError('');
  };

  const confirmMatch = () => {
    sessionRef.current?.confirmMatch();
    setSelfConfirmed(true);
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(pairLink(pin));
      toast(m.pair.linkCopied);
    } catch {
      toast(m.common.copyFailed, 'error');
    }
  };

  const onScanResult = (text: string) => {
    setScan(false);
    const value = extractPairPin(text);
    if (!value) {
      setError(m.pair.wrongPin);
      setEntering(true);
      return;
    }
    setJoinInput(value);
    setError('');
    start('join', value);
  };

  const remaining = expiresAt ? expiresAt - now : PAIR_TTL_MS;

  return (
    <>
      <Modal open={open} title={m.pair.title} onClose={handleClose} wide>
        <div className="sync-panel">
          {stage === 'choose' && !entering && (
            <>
              <p className="step-note">{m.pair.chooseHint}</p>
              <div className="create-options">
                <button className="create-option" onClick={beginHost}>
                  <span className="create-option-icon">
                    <ShieldCheck size={22} strokeWidth={1.6} />
                  </span>
                  <span>
                    <strong>{m.pair.showPin}</strong>
                    <span className="muted small">{m.pair.showPinHint}</span>
                  </span>
                </button>
                <button className="create-option" onClick={() => setEntering(true)}>
                  <span className="create-option-icon">
                    <Camera size={22} strokeWidth={1.6} />
                  </span>
                  <span>
                    <strong>{m.pair.enterPin}</strong>
                    <span className="muted small">{m.pair.enterPinHint}</span>
                  </span>
                </button>
              </div>
            </>
          )}

          {stage === 'choose' && entering && (
            <>
              <p className="step-note">{m.pair.enterHint}</p>
              <input
                className="pair-pin-input"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={joinInput}
                onChange={(e) => {
                  setJoinInput(e.target.value.replace(/[^\d\s]/g, '').slice(0, 7));
                  setError('');
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') beginJoin();
                }}
                placeholder="000 000"
                autoFocus
              />
              <div className="row">
                <button className="btn" onClick={() => setScan(true)}>
                  <Camera size={15} /> {m.pair.scanQr}
                </button>
                <button className="btn btn-primary" onClick={beginJoin} disabled={!normalizePin(joinInput)}>
                  {m.pair.connect}
                </button>
              </div>
              {error && <p className="form-error">{error}</p>}
              <div className="row row-end">
                <button className="btn" onClick={() => { setEntering(false); setError(''); }}>
                  {m.common.back}
                </button>
              </div>
            </>
          )}

          {stage === 'wait' && role === 'host' && (
            <>
              <div className="pair-pin">{formatPairPin(pin)}</div>
              {expired ? (
                <>
                  <p className="form-error">{m.pair.expired}</p>
                  <div className="row row-end">
                    <button className="btn btn-primary" onClick={beginHost}>
                      <RefreshCw size={15} /> {m.pair.newPin}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <p className="muted small center">{fill(m.pair.expiresIn, { time: formatRemaining(remaining) })}</p>
                  <p className="step-note">{m.pair.pinHint}</p>
                  <div className="sync-code">
                    <div className="sync-qr">
                      {qr ? <img src={qr} alt={m.common.qrAlt} /> : <div className="sync-qr-empty">{m.common.qrDoesNotFit}</div>}
                    </div>
                    <p className="muted small center">{m.pair.qrHint}</p>
                    <div className="row">
                      <button className="btn" onClick={copyLink}>
                        <ClipboardCopy size={15} /> {m.pair.copyLink}
                      </button>
                    </div>
                  </div>
                  <div className="sync-waiting">
                    <Loader2 size={16} className="spin" /> {m.pair.waitingHost}
                  </div>
                  {error && <p className="form-error">{error}</p>}
                  <div className="row row-end">
                    <button className="btn" onClick={beginHost}>
                      <RefreshCw size={15} /> {m.pair.newPin}
                    </button>
                    <button className="btn" onClick={handleClose}>
                      {m.common.close}
                    </button>
                  </div>
                </>
              )}
            </>
          )}

          {stage === 'wait' && role === 'join' && (
            <>
              <div className="pair-pin">{formatPairPin(pin)}</div>
              <p className="muted small center">{fill(m.pair.expiresIn, { time: formatRemaining(remaining) })}</p>
              {expired ? (
                <>
                  <p className="form-error">{m.pair.expired}</p>
                  <div className="row row-end">
                    <button className="btn" onClick={handleClose}>
                      {m.common.close}
                    </button>
                    <button className="btn btn-primary" onClick={backToEnter}>
                      {m.pair.changePin}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="sync-waiting">
                    <Loader2 size={16} className="spin" /> {m.pair.waitingJoin}
                  </div>
                  {error && <p className="form-error">{error}</p>}
                  <div className="row row-end">
                    <button className="btn" onClick={handleClose}>
                      {m.common.close}
                    </button>
                    <button className="btn" onClick={backToEnter}>
                      {starting ? m.common.cancel : m.pair.changePin}
                    </button>
                  </div>
                </>
              )}
            </>
          )}

          {stage === 'verify' && (
            <>
              <p className="step-note center">{m.pair.verifyTitle}</p>
              <div className="pair-sas">{sas}</div>
              {peer && <p className="muted small center">{fill(m.pair.peerFound, { name: peer.name })}</p>}
              <p className="step-note">{m.pair.verifyHint}</p>
              {peerConfirmed && !selfConfirmed && <p className="muted small center">{m.pair.peerConfirmed}</p>}
              {error && <p className="form-error">{error}</p>}
              {selfConfirmed ? (
                <div className="sync-waiting">
                  <Loader2 size={16} className="spin" /> {peerConfirmed ? m.pair.saving : m.pair.verifyWaiting}
                </div>
              ) : (
                <div className="row">
                  <button className="btn" onClick={cancelVerify}>
                    {m.common.cancel}
                  </button>
                  <button className="btn btn-primary" onClick={confirmMatch}>
                    <ShieldCheck size={15} /> {m.pair.verifyMatch}
                  </button>
                </div>
              )}
            </>
          )}

          {stage === 'done' && (
            <>
              <div className="pair-done">
                <ShieldCheck size={26} strokeWidth={1.5} />
              </div>
              <p className="step-note center">
                {fill(m.pair.doneText, { name: paired?.name ?? peer?.name ?? m.common.device })}
              </p>
              <p className="muted small center">{m.pair.doneHint}</p>
              <div className="row row-end">
                <button className="btn btn-primary" onClick={handleClose}>
                  {m.common.done}
                </button>
              </div>
            </>
          )}
        </div>
      </Modal>

      <QrScanner open={scan} onClose={() => setScan(false)} onResult={onScanResult} />
    </>
  );
}
