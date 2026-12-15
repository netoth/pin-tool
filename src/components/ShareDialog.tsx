import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { Camera, Check, ClipboardCopy, Loader2, MonitorSmartphone, QrCode, Send, Share2 } from 'lucide-react';
import { buildSnapshotForNote, db, deviceId, deviceName, getStunEnabled } from '../db';
import type { NoteOrBoard, PairedDevice } from '../types';
import { Modal } from './Modal';
import { QrScanner } from './QrScanner';
import { createOffer, PeerLink } from '../sync/link';
import { SyncSession } from '../sync/session';
import { toast } from '../lib/toast';
import { useLive } from '../lib/useLive';
import { useDevices } from '../lib/useDevices';
import { formatWhen } from '../lib/format';
import { presence } from '../net/presence';
import { fill, messages, pluralize, useI18n } from '../i18n';

type Stage = 'choose' | 'starting' | 'host-wait' | 'host-answer' | 'connecting' | 'sending' | 'done';

interface ShareDialogProps {
  open: boolean;
  note: NoteOrBoard | null;
  onClose: () => void;
  onPair?: () => void;
}

function errText(error: unknown): string {
  return error instanceof Error ? error.message : messages().common.genericError;
}

export function ShareDialog({ open, note, onClose, onPair }: ShareDialogProps) {
  const { m } = useI18n();
  const devices = useLive(() => db.pairedDevices.toArray(), [], [] as PairedDevice[]);
  const { online } = useDevices();
  const [stage, setStage] = useState<Stage>('choose');
  const [busy, setBusy] = useState(false);
  const [offerCode, setOfferCode] = useState('');
  const [inputCode, setInputCode] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [qr, setQr] = useState<string | null>(null);
  const [scan, setScan] = useState<null | 'answer'>(null);
  const [sendingTo, setSendingTo] = useState<PairedDevice | null>(null);

  const linkRef = useRef<PeerLink | null>(null);
  const sessionRef = useRef<SyncSession | null>(null);
  const noteRef = useRef<NoteOrBoard | null>(null);
  const closingRef = useRef(false);
  const openRef = useRef(false);

  const label = note?.title.trim() || m.common.untitled;
  const sorted = [...devices].sort((a, b) => {
    const aOnline = online[a.id] ? 1 : 0;
    const bOnline = online[b.id] ? 1 : 0;
    if (aOnline !== bOnline) return bOnline - aOnline;
    return b.pairedAt - a.pairedAt;
  });

  const closeLink = () => {
    closingRef.current = true;
    sessionRef.current?.dispose();
    sessionRef.current = null;
    linkRef.current?.close();
    linkRef.current = null;
    closingRef.current = false;
  };

  const resetView = () => {
    closeLink();
    setStage('choose');
    setBusy(false);
    setOfferCode('');
    setInputCode('');
    setStatus('');
    setError('');
    setQr(null);
    setScan(null);
    setSendingTo(null);
  };

  useEffect(() => {
    openRef.current = open;
    if (!open) {
      resetView();
      return;
    }
    noteRef.current = note;
    resetView();
    // Only reset when the dialog opens or switches note.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, note?.id]);

  useEffect(() => {
    return () => {
      openRef.current = false;
      closingRef.current = true;
      sessionRef.current?.dispose();
      linkRef.current?.close();
      closingRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (stage !== 'host-wait' || !offerCode) {
      setQr(null);
      return;
    }
    let alive = true;
    QRCode.toDataURL(offerCode, {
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
  }, [stage, offerCode]);

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast(m.common.copied);
    } catch {
      toast(m.common.copyFailed, 'error');
    }
  };

  const sendToDevice = async (device: PairedDevice) => {
    const active = noteRef.current;
    if (!active) return;
    setBusy(true);
    setError('');
    setSendingTo(device);
    setStage('sending');
    setStatus(m.share.waitingConfirm);
    try {
      await presence.send(device.id, active.id, (next) => {
        if (next.phase === 'waiting') setStatus(m.share.waitingConfirm);
        else if (next.phase === 'sending') {
          setStatus(fill(m.share.sendingImages, { sent: next.sent ?? 0, total: next.total ?? 0 }));
        } else setStatus(m.share.finishing);
      });
      setStage('done');
      setStatus(fill(m.share.sentTo, { name: device.name }));
      toast(active.kind === 'board' ? m.share.boardSent : m.share.sent);
    } catch (err) {
      setError(errText(err));
      setStatus('');
      setStage('choose');
      toast(errText(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const beginQr = async () => {
    const active = noteRef.current;
    if (!active) return;
    closeLink();
    setStage('starting');
    setBusy(true);
    setError('');
    setStatus(m.share.preparing);
    setOfferCode('');
    setInputCode('');
    try {
      const stun = await getStunEnabled().catch(() => true);
      const { link, code } = await createOffer({ deviceId: deviceId(), name: deviceName() }, stun, true);
      if (!openRef.current) {
        link.close();
        return;
      }
      linkRef.current = link;
      setOfferCode(code);
      setStage('host-wait');
      setStatus(m.share.showQr);
    } catch (err) {
      setError(errText(err));
      setStage('choose');
      setStatus('');
    } finally {
      setBusy(false);
    }
  };

  const send = async (link: PeerLink) => {
    const active = noteRef.current;
    if (!active) throw new Error(m.share.nothingToSend);
    await link.waitOpen(30_000);
    const session = new SyncSession(link, {
      onStatus: setStatus,
      snapshot: () => buildSnapshotForNote(active.id),
      onClosed: () => {
        if (closingRef.current) return;
        setStatus(m.share.connectionClosed);
      },
    });
    sessionRef.current = session;
    setStage('sending');
    const result = await session.push();
    setStage('done');
    const files = result.files ? ` · ${result.files} ${pluralize(result.files, 'file')}` : '';
    setStatus(
      fill(m.sync.sentSummary, {
        objects: `${result.entities} ${pluralize(result.entities, 'object')}`,
        images: `${result.images} ${pluralize(result.images, 'image')}${files}`,
      }),
    );
    toast(active.kind === 'board' ? m.share.boardSent : m.share.sent);
  };

  const applyAnswer = async (code: string) => {
    const link = linkRef.current;
    if (!link) return;
    setBusy(true);
    setError('');
    setStage('connecting');
    setStatus(m.share.connecting);
    try {
      await link.applyAnswer(code);
      await send(link);
    } catch (err) {
      setError(errText(err));
      setStage('host-answer');
      toast(errText(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const onScanResult = (code: string) => {
    setScan(null);
    setInputCode(code);
    void applyAnswer(code);
  };

  const backToChoose = () => {
    closeLink();
    setStage('choose');
    setError('');
    setStatus('');
    setOfferCode('');
    setInputCode('');
    setScan(null);
  };

  return (
    <>
      <Modal open={open} title={m.share.title} onClose={onClose} wide>
        <div className="sync-panel share-panel">
          <div className="share-note">
            <span className="share-note-icon">
              <Share2 size={18} strokeWidth={1.7} />
            </span>
            <div>
              <strong>{label}</strong>
              <span className="muted small">
                {note?.kind === 'board' ? m.share.onlyBoard : m.share.onlyNote}
              </span>
            </div>
          </div>

          {stage === 'choose' && (
            <>
              {sorted.length === 0 ? (
                <div className="sync-actions">
                  <p className="step-note">{m.share.noDevices}</p>
                  {onPair && (
                    <button className="btn" onClick={onPair}>
                      <MonitorSmartphone size={15} /> {m.share.pairDevice}
                    </button>
                  )}
                </div>
              ) : (
                <div className="share-devices">
                  <ul className="peer-list">
                    {sorted.map((device) => (
                      <li key={device.id}>
                        <div>
                          <strong>{device.name}</strong>
                          <span className="muted small device-state">
                            <span className={`device-dot ${online[device.id] ? 'is-online' : ''}`} />
                            {online[device.id]
                              ? m.devices.online
                              : device.lastSeenAt
                                ? fill(m.devices.lastSeen, { when: formatWhen(device.lastSeenAt) })
                                : m.devices.offline}
                          </span>
                        </div>
                        <button
                          className="btn btn-sm btn-primary"
                          disabled={!online[device.id] || busy}
                          onClick={() => void sendToDevice(device)}
                        >
                          <Send size={14} /> {m.share.sendTo}
                        </button>
                      </li>
                    ))}
                  </ul>
                  <p className="muted small">{m.share.pairedHint}</p>
                </div>
              )}

              <button className="btn share-qr-button" onClick={() => void beginQr()} disabled={busy}>
                <QrCode size={15} /> {m.share.qrFallback}
              </button>
              {error && <p className="form-error">{error}</p>}
              <div className="row row-end">
                <button className="btn" onClick={onClose}>
                  {m.common.close}
                </button>
              </div>
              <p className="muted small">{m.share.privacy}</p>
            </>
          )}

          {stage === 'starting' && (
            <div className="sync-waiting">
              <Loader2 size={18} className="spin" /> {status || m.share.preparing}
            </div>
          )}

          {stage === 'host-wait' && (
            <>
              <p className="step-note">{m.share.step1}</p>
              <p className="step-note">{m.share.step2}</p>
              <div className="sync-code">
                <div className="sync-qr">
                  {qr ? <img src={qr} alt={m.common.qrAlt} /> : <div className="sync-qr-empty">{m.common.qrDoesNotFit}</div>}
                </div>
                <p className="muted small center">{qr ? m.share.qrInvitation : m.common.qrTooLong}</p>
                <textarea className="code-field" readOnly value={offerCode} onFocus={(e) => e.currentTarget.select()} />
                <div className="row">
                  <button className="btn" onClick={() => copy(offerCode)}>
                    <ClipboardCopy size={15} /> {m.common.copy}
                  </button>
                </div>
              </div>
              {error && <p className="form-error">{error}</p>}
              <div className="row row-end">
                <button className="btn" onClick={backToChoose}>
                  {m.share.back}
                </button>
                <button className="btn btn-primary" disabled={!offerCode} onClick={() => setStage('host-answer')}>
                  {m.share.pasteAnswer}
                </button>
              </div>
              <p className="muted small">{m.share.privacy}</p>
            </>
          )}

          {stage === 'host-answer' && (
            <>
              <p className="step-note">{m.share.pasteAnswerHint}</p>
              <textarea
                className="code-field tall"
                value={inputCode}
                onChange={(e) => setInputCode(e.target.value)}
                placeholder={m.share.insertAnswerPlaceholder}
                autoFocus
              />
              <div className="row">
                <button className="btn" onClick={() => setScan('answer')}>
                  <Camera size={15} /> {m.common.scan}
                </button>
                <button className="btn btn-primary" disabled={!inputCode.trim() || busy} onClick={() => void applyAnswer(inputCode)}>
                  {busy ? <Loader2 size={15} className="spin" /> : <Check size={15} />} {m.share.send}
                </button>
              </div>
              {error && <p className="form-error">{error}</p>}
              <div className="row row-end">
                <button className="btn" onClick={() => setStage('host-wait')}>
                  {m.share.back}
                </button>
              </div>
            </>
          )}

          {stage === 'connecting' || stage === 'sending' ? (
            <div className="sync-waiting sync-waiting-big">
              <Loader2 size={22} className="spin" />
              <span>{status || (stage === 'sending' ? m.share.sending : m.share.connecting)}</span>
            </div>
          ) : null}

          {stage === 'done' && (
            <>
              <p className="step-note">
                {note?.kind === 'board' ? m.share.doneBoard : m.share.doneNote}
              </p>
              <p className="sync-status">{status}</p>
              <div className="row row-end">
                <button className="btn btn-primary" onClick={onClose}>
                  {m.common.close}
                </button>
              </div>
            </>
          )}
        </div>
      </Modal>

      <QrScanner open={scan !== null} onClose={() => setScan(null)} onResult={onScanResult} />
    </>
  );
}
