import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { Camera, Check, ClipboardCopy, Loader2, Share2 } from 'lucide-react';
import { buildSnapshotForNote, deviceId, deviceName, getStunEnabled } from '../db';
import type { NoteOrBoard } from '../types';
import { Modal } from './Modal';
import { QrScanner } from './QrScanner';
import { createOffer, PeerLink } from '../sync/link';
import { SyncSession } from '../sync/session';
import { toast } from '../lib/toast';

type Stage = 'starting' | 'host-wait' | 'host-answer' | 'connecting' | 'sending' | 'done';

interface ShareDialogProps {
  open: boolean;
  note: NoteOrBoard | null;
  onClose: () => void;
}

function errText(error: unknown): string {
  return error instanceof Error ? error.message : 'Что-то пошло не так';
}

export function ShareDialog({ open, note, onClose }: ShareDialogProps) {
  const [stage, setStage] = useState<Stage>('starting');
  const [busy, setBusy] = useState(false);
  const [offerCode, setOfferCode] = useState('');
  const [inputCode, setInputCode] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [qr, setQr] = useState<string | null>(null);
  const [scan, setScan] = useState<null | 'answer'>(null);

  const linkRef = useRef<PeerLink | null>(null);
  const sessionRef = useRef<SyncSession | null>(null);
  const noteRef = useRef<NoteOrBoard | null>(null);
  const closingRef = useRef(false);

  const label = note ? note.title.trim() || 'Без названия' : 'Без названия';

  const closeLink = () => {
    closingRef.current = true;
    sessionRef.current?.dispose();
    sessionRef.current = null;
    linkRef.current?.close();
    linkRef.current = null;
    closingRef.current = false;
  };

  useEffect(() => {
    if (!open || !note) return;
    let cancelled = false;
    noteRef.current = note;
    closeLink();
    setStage('starting');
    setBusy(false);
    setOfferCode('');
    setInputCode('');
    setStatus('');
    setError('');
    setQr(null);
    setScan(null);

    (async () => {
      const stun = await getStunEnabled().catch(() => true);
      const { link, code } = await createOffer({ deviceId: deviceId(), name: deviceName() }, stun, true);
      if (cancelled) {
        link.close();
        return;
      }
      linkRef.current = link;
      setOfferCode(code);
      setStage('host-wait');
      setStatus('Покажите QR второму устройству');
    })().catch((err) => {
      if (cancelled) return;
      setError(errText(err));
      setStage('starting');
    });

    return () => {
      cancelled = true;
    };
  }, [open, note?.id]);

  useEffect(() => {
    if (open) return;
    closeLink();
    setStage('starting');
    setBusy(false);
    setOfferCode('');
    setInputCode('');
    setStatus('');
    setError('');
    setQr(null);
    setScan(null);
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
      toast('Код скопирован');
    } catch {
      toast('Не удалось скопировать — выделите код вручную', 'error');
    }
  };

  const send = async (link: PeerLink) => {
    const active = noteRef.current;
    if (!active) throw new Error('Нечего отправлять');
    await link.waitOpen(30_000);
    const session = new SyncSession(link, {
      onStatus: setStatus,
      snapshot: () => buildSnapshotForNote(active.id),
      onClosed: () => {
        if (closingRef.current) return;
        setStatus('Соединение закрыто');
      },
    });
    sessionRef.current = session;
    setStage('sending');
    const result = await session.push();
    setStage('done');
    setStatus(`Отправлено · ${result.entities} объектов · ${result.images} изображений`);
    toast('Доска отправлена');
  };

  const applyAnswer = async (code: string) => {
    const link = linkRef.current;
    if (!link) return;
    setBusy(true);
    setError('');
    setStage('connecting');
    setStatus('Соединяем…');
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

  return (
    <>
      <Modal open={open} title="Поделиться" onClose={onClose} wide>
        <div className="sync-panel share-panel">
          <div className="share-note">
            <span className="share-note-icon">
              <Share2 size={18} strokeWidth={1.7} />
            </span>
            <div>
              <strong>{label}</strong>
              <span className="muted small">Передаётся только эта {note?.kind === 'board' ? 'доска' : 'заметка'}</span>
            </div>
          </div>

          {stage === 'starting' && (
            <div className="sync-waiting">
              <Loader2 size={18} className="spin" /> Готовим код…
            </div>
          )}

          {stage === 'host-wait' && (
            <>
              <p className="step-note">
                1. На втором устройстве откройте «Связка» → «Ввести код».
              </p>
              <p className="step-note">2. Покажите этот QR или скопируйте код.</p>
              <div className="sync-code">
                <div className="sync-qr">
                  {qr ? <img src={qr} alt="QR-код" /> : <div className="sync-qr-empty">QR не поместился</div>}
                </div>
                <p className="muted small center">
                  {qr ? 'QR-приглашение' : 'Код слишком длинный для QR — используйте копирование'}
                </p>
                <textarea className="code-field" readOnly value={offerCode} onFocus={(e) => e.currentTarget.select()} />
                <div className="row">
                  <button className="btn" onClick={() => copy(offerCode)}>
                    <ClipboardCopy size={15} /> Скопировать
                  </button>
                </div>
              </div>
              {error && <p className="form-error">{error}</p>}
              <div className="row row-end">
                <button className="btn" onClick={onClose}>
                  Закрыть
                </button>
                <button className="btn btn-primary" disabled={!offerCode} onClick={() => setStage('host-answer')}>
                  Вставить ответ
                </button>
              </div>
            </>
          )}

          {stage === 'host-answer' && (
            <>
              <p className="step-note">Вставьте ответный код со второго устройства или отсканируйте его QR.</p>
              <textarea
                className="code-field tall"
                value={inputCode}
                onChange={(e) => setInputCode(e.target.value)}
                placeholder="Вставьте ответный код PT1.…"
                autoFocus
              />
              <div className="row">
                <button className="btn" onClick={() => setScan('answer')}>
                  <Camera size={15} /> Сканировать
                </button>
                <button className="btn btn-primary" disabled={!inputCode.trim() || busy} onClick={() => applyAnswer(inputCode)}>
                  {busy ? <Loader2 size={15} className="spin" /> : <Check size={15} />} Отправить
                </button>
              </div>
              {error && <p className="form-error">{error}</p>}
              <div className="row row-end">
                <button className="btn" onClick={() => setStage('host-wait')}>
                  Назад
                </button>
              </div>
            </>
          )}

          {(stage === 'connecting' || stage === 'sending') && (
            <div className="sync-waiting sync-waiting-big">
              <Loader2 size={22} className="spin" />
              <span>{status || (stage === 'sending' ? 'Отправляем данные…' : 'Соединяем…')}</span>
            </div>
          )}

          {stage === 'done' && (
            <>
              <p className="step-note">Готово. Второе устройство получило {note?.kind === 'board' ? 'доску' : 'заметку'}.</p>
              <p className="sync-status">{status}</p>
              <div className="row row-end">
                <button className="btn btn-primary" onClick={onClose}>
                  Закрыть
                </button>
              </div>
            </>
          )}

          {stage === 'host-wait' && (
            <p className="muted small">
              Пока соединение не установлено, данные никуда не отправляются. Изображения передаются напрямую между
              устройствами.
            </p>
          )}
        </div>
      </Modal>

      <QrScanner open={scan !== null} onClose={() => setScan(null)} onResult={onScanResult} />
    </>
  );
}
