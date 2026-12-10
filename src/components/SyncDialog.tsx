import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  Camera,
  Check,
  ClipboardCopy,
  Link2,
  Loader2,
  QrCode,
  RefreshCw,
  Save,
  Shuffle,
  Unlink,
} from 'lucide-react';
import {
  db,
  deviceId,
  deviceName,
  getStunEnabled,
  setDeviceName,
  setStunEnabled,
  touchPeer,
  upsertPeer,
} from '../db';
import { Modal } from './Modal';
import { QrScanner } from './QrScanner';
import { acceptOffer, createOffer, PeerLink } from '../sync/link';
import { SyncSession } from '../sync/session';
import type { DeviceInfo } from '../sync/link';
import { toast } from '../lib/toast';
import { formatWhen } from '../lib/format';
import { useLive } from '../lib/useLive';

type Stage = 'idle' | 'host-wait' | 'host-answer' | 'guest-input' | 'guest-wait' | 'connecting' | 'connected';
type Busy = null | 'connect' | 'push' | 'pull';

interface SyncDialogProps {
  open: boolean;
  onClose: () => void;
}

function errText(error: unknown): string {
  return error instanceof Error ? error.message : 'Что-то пошло не так';
}

export function SyncDialog({ open, onClose }: SyncDialogProps) {
  const [stage, setStage] = useState<Stage>('idle');
  const [busy, setBusy] = useState<Busy>(null);
  const [name, setName] = useState(deviceName());
  const [stun, setStun] = useState(true);
  const [offerCode, setOfferCode] = useState('');
  const [answerCode, setAnswerCode] = useState('');
  const [inputCode, setInputCode] = useState('');
  const [remote, setRemote] = useState<DeviceInfo | null>(null);
  const [safety, setSafety] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [qr, setQr] = useState<string | null>(null);
  const [scan, setScan] = useState<null | 'offer' | 'answer'>(null);
  const [shared, setShared] = useState(false);

  const linkRef = useRef<PeerLink | null>(null);
  const sessionRef = useRef<SyncSession | null>(null);
  const closingRef = useRef(false);
  const sharedRef = useRef(false);

  const peers = useLive(() => db.peers.toArray(), [], []);

  const displayName = name.trim() || deviceName();

  useEffect(() => {
    if (!open) return;
    setError('');
    setStatus('');
    setName(deviceName());
    getStunEnabled().then(setStun).catch(() => undefined);
  }, [open]);

  useEffect(() => {
    if (open) return;
    closingRef.current = true;
    sessionRef.current?.dispose();
    sessionRef.current = null;
    linkRef.current?.close();
    linkRef.current = null;
    closingRef.current = false;
    setStage('idle');
    setBusy(null);
    setOfferCode('');
    setAnswerCode('');
    setInputCode('');
    setRemote(null);
    setSafety('');
    setStatus('');
    setError('');
    setQr(null);
    setScan(null);
    setShared(false);
    sharedRef.current = false;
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
    const code = stage === 'host-wait' ? offerCode : stage === 'guest-wait' ? answerCode : '';
    if (!code) {
      setQr(null);
      return;
    }
    let alive = true;
    QRCode.toDataURL(code, {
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
  }, [stage, offerCode, answerCode]);

  const persistName = async () => {
    await setDeviceName(displayName);
    setName(displayName);
  };

  const closeLink = () => {
    closingRef.current = true;
    sessionRef.current?.dispose();
    sessionRef.current = null;
    linkRef.current?.close();
    linkRef.current = null;
    closingRef.current = false;
  };

  const toIdle = () => {
    closeLink();
    setStage('idle');
    setBusy(null);
    setOfferCode('');
    setAnswerCode('');
    setInputCode('');
    setRemote(null);
    setSafety('');
    setStatus('');
    setError('');
    setQr(null);
    setScan(null);
    setShared(false);
    sharedRef.current = false;
  };

  const finish = async (link: PeerLink, waitingStage: Stage) => {
    setStage(waitingStage);
    setStatus(waitingStage === 'guest-wait' ? 'Покажите ответный код первому устройству' : 'Устанавливаем соединение…');
    try {
      await link.waitOpen(30_000);
      const info = link.remote;
      if (!info) throw new Error('Не удалось определить устройство');
      setRemote(info);
      await upsertPeer(info.deviceId, info.name);
      setSafety(await link.computeSafetyCode());
      sessionRef.current = new SyncSession(link, {
        onStatus: setStatus,
        onRemoteChanged: (count) => {
          if (count > 0) {
            toast(`Получены изменения: ${count}`);
            if (sharedRef.current) setStatus(`Получено записей: ${count}. Доска обновлена.`);
          }
        },
        onRemoteImages: (count) => {
          if (count > 0) toast(`Получено изображений: ${count}`);
        },
        onClosed: () => {
          if (closingRef.current) return;
          setStage('idle');
          setRemote(null);
          setStatus('');
          toast('Соединение закрыто');
        },
      });
      setStage('connected');
      setStatus('Соединено напрямую');
    } catch (error) {
      setError(errText(error));
      setStage('idle');
      link.close();
      linkRef.current = null;
    }
  };

  const startHost = async () => {
    setError('');
    setStatus('');
    setOfferCode('');
    setStage('host-wait');
    setBusy('connect');
    try {
      await persistName();
      const { link, code } = await createOffer({ deviceId: deviceId(), name: displayName }, stun);
      linkRef.current = link;
      setOfferCode(code);
      setStatus('Покажите QR второму устройству');
    } catch (error) {
      setError(errText(error));
      setStage('idle');
    } finally {
      setBusy(null);
    }
  };

  const applyAnswer = async (code: string) => {
    const link = linkRef.current;
    if (!link) return;
    setBusy('connect');
    setError('');
    try {
      const info = await link.applyAnswer(code);
      setRemote(info);
      await finish(link, 'connecting');
    } catch (error) {
      setError(errText(error));
      setStage('host-answer');
    } finally {
      setBusy(null);
    }
  };

  const joinAsGuest = async (code: string) => {
    setBusy('connect');
    setError('');
    setStage('connecting');
    setStatus('Разбираем код…');
    try {
      await persistName();
      const result = await acceptOffer(code, { deviceId: deviceId(), name: displayName }, stun);
      linkRef.current = result.link;
      setRemote(result.remote);
      setAnswerCode(result.answerCode);
      sharedRef.current = result.share;
      setShared(result.share);
      await finish(result.link, 'guest-wait');
    } catch (error) {
      setError(errText(error));
      setStage('guest-input');
    } finally {
      setBusy(null);
    }
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast('Код скопирован');
    } catch {
      toast('Не удалось скопировать — выделите код вручную', 'error');
    }
  };

  const push = async () => {
    const session = sessionRef.current;
    if (!session) return;
    setBusy('push');
    setError('');
    try {
      const result = await session.push();
      if (remote) await touchPeer(remote.deviceId);
      setStatus(`Сохранено · ${result.entities} объектов · ${result.images} изображений`);
      toast('Данные отправлены');
    } catch (error) {
      setError(errText(error));
      toast(errText(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const pull = async () => {
    const session = sessionRef.current;
    if (!session) return;
    setBusy('pull');
    setError('');
    try {
      const result = await session.pull();
      if (remote) await touchPeer(remote.deviceId);
      setStatus(`Обновлено · ${result.changed} записей · ${result.images} изображений`);
      toast(result.changed > 0 ? `Получено изменений: ${result.changed}` : 'Изменений нет');
    } catch (error) {
      setError(errText(error));
      toast(errText(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const unlink = async (id: string) => {
    await db.peers.delete(id);
    toast('Устройство отвязано');
  };

  const toggleStun = async (on: boolean) => {
    setStun(on);
    await setStunEnabled(on);
  };

  const onScanResult = (code: string) => {
    const purpose = scan;
    setScan(null);
    setInputCode(code);
    if (purpose === 'answer') void applyAnswer(code);
    else void joinAsGuest(code);
  };

  const codePanel = (code: string, caption: string, scanPurpose?: 'offer' | 'answer') => (
    <div className="sync-code">
      <div className="sync-qr">{qr ? <img src={qr} alt="QR-код" /> : <div className="sync-qr-empty">QR не поместился</div>}</div>
      <p className="muted small center">{qr ? caption : 'Код слишком длинный для QR — используйте копирование'}</p>
      <textarea className="code-field" readOnly value={code} onFocus={(e) => e.currentTarget.select()} />
      <div className="row">
        <button className="btn" onClick={() => copy(code)}>
          <ClipboardCopy size={15} /> Скопировать
        </button>
        {scanPurpose && (
          <button className="btn" onClick={() => setScan(scanPurpose)}>
            <Camera size={15} /> Сканировать
          </button>
        )}
      </div>
    </div>
  );

  return (
    <>
      <Modal open={open} title="Связка устройств" onClose={onClose} wide>
        {stage === 'idle' && (
          <div className="sync-panel">
            <label className="field">
              <span>Это устройство</span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                onBlur={() => persistName().catch(() => undefined)}
                placeholder="Имя устройства"
              />
            </label>

            <div className="sync-peers">
              <div className="sync-section-title">
                <Link2 size={15} /> Связанные устройства
              </div>
              {peers.length === 0 ? (
                <p className="muted small">Пока никого. Свяжите телефон и компьютер один раз.</p>
              ) : (
                <ul className="peer-list">
                  {peers.map((peer) => (
                    <li key={peer.id}>
                      <div>
                        <strong>{peer.name}</strong>
                        <span className="muted small">{peer.lastSyncAt ? `синхр. ${formatWhen(peer.lastSyncAt)}` : 'ещё не синхронизировано'}</span>
                      </div>
                      <button className="icon-btn" title="Отвязать" aria-label="Отвязать" onClick={() => unlink(peer.id)}>
                        <Unlink size={16} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="sync-actions">
              <button className="create-option" onClick={startHost} disabled={busy === 'connect'}>
                <span className="create-option-icon">
                  <QrCode size={21} strokeWidth={1.6} />
                </span>
                <span>
                  <strong>Показать код</strong>
                  <span className="muted small">второе устройство вводит или сканирует</span>
                </span>
              </button>
              <button className="create-option" onClick={() => setStage('guest-input')}>
                <span className="create-option-icon">
                  <Shuffle size={21} strokeWidth={1.6} />
                </span>
                <span>
                  <strong>Ввести код</strong>
                  <span className="muted small">сканировать QR или вставить текст</span>
                </span>
              </button>
            </div>

            <label className="check">
              <input type="checkbox" checked={stun} onChange={(e) => toggleStun(e.target.checked)} />
              <span>Публичный STUN для связи через интернет</span>
            </label>
            <p className="muted small">
              Оба устройства должны быть открыты одновременно. Данные идут напрямую между ними и не хранятся на серверах.
            </p>
            {error && <p className="form-error">{error}</p>}
          </div>
        )}

        {stage === 'host-wait' && (
          <div className="sync-panel">
            <p className="step-note">1. На втором устройстве откройте «Связка» → «Ввести код».</p>
            <p className="step-note">2. Покажите этот QR или скопируйте код.</p>
            {offerCode ? (
              codePanel(offerCode, 'QR-приглашение', 'answer')
            ) : (
              <div className="sync-waiting">
                <Loader2 size={18} className="spin" /> Готовим код…
              </div>
            )}
            {error && <p className="form-error">{error}</p>}
            <div className="row row-end">
              <button className="btn" onClick={toIdle}>
                Отмена
              </button>
              <button className="btn btn-primary" disabled={!offerCode || busy === 'connect'} onClick={() => setStage('host-answer')}>
                Вставить ответ
              </button>
            </div>
          </div>
        )}

        {stage === 'host-answer' && (
          <div className="sync-panel">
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
              <button className="btn btn-primary" disabled={!inputCode.trim() || busy === 'connect'} onClick={() => applyAnswer(inputCode)}>
                {busy === 'connect' ? <Loader2 size={15} className="spin" /> : <Check size={15} />} Соединить
              </button>
            </div>
            {error && <p className="form-error">{error}</p>}
            <div className="row row-end">
              <button className="btn" onClick={() => setStage('host-wait')}>
                Назад
              </button>
            </div>
          </div>
        )}

        {stage === 'guest-input' && (
          <div className="sync-panel">
            <p className="step-note">Отсканируйте QR с первого устройства или вставьте его код.</p>
            <textarea
              className="code-field tall"
              value={inputCode}
              onChange={(e) => setInputCode(e.target.value)}
              placeholder="Вставьте код-приглашение PT1.…"
              autoFocus
            />
            <div className="row">
              <button className="btn" onClick={() => setScan('offer')}>
                <Camera size={15} /> Сканировать
              </button>
              <button className="btn btn-primary" disabled={!inputCode.trim() || busy === 'connect'} onClick={() => joinAsGuest(inputCode)}>
                {busy === 'connect' ? <Loader2 size={15} className="spin" /> : <Check size={15} />} Продолжить
              </button>
            </div>
            {error && <p className="form-error">{error}</p>}
            <div className="row row-end">
              <button className="btn" onClick={toIdle}>
                Отмена
              </button>
            </div>
          </div>
        )}

        {stage === 'guest-wait' && (
          <div className="sync-panel">
            <p className="step-note">Покажите этот ответный код первому устройству — оно отсканирует его и подключится.</p>
            {codePanel(answerCode, 'QR-ответ')}
            <div className="sync-waiting">
              <Loader2 size={18} className="spin" /> Ожидание соединения…
            </div>
            {error && <p className="form-error">{error}</p>}
            <div className="row row-end">
              <button className="btn" onClick={toIdle}>
                Отмена
              </button>
            </div>
          </div>
        )}

        {stage === 'connecting' && (
          <div className="sync-waiting sync-waiting-big">
            <Loader2 size={22} className="spin" />
            <span>{status || 'Соединяем…'}</span>
          </div>
        )}

        {stage === 'connected' && (
          <div className="sync-panel">
            <div className="sync-connected">
              <span className="dot-live" />
              <div>
                <strong>{remote?.name ?? 'Устройство'}</strong>
                <span className="muted small">
                  {safety ? `код сверки: ${safety}` : 'прямое соединение'}
                </span>
              </div>
            </div>
            {safety && (
              <p className="muted small">
                Код сверки должен совпадать на обоих устройствах. Если он другой — отключитесь и свяжитесь заново.
              </p>
            )}

            {shared ? (
              <p className="step-note">
                Это код отдельной доски — данные придут автоматически и только по ней. Сохранять или обновлять
                вручную не нужно.
              </p>
            ) : (
              <div className="sync-actions">
                <button className="create-option" onClick={push} disabled={busy !== null}>
                  <span className="create-option-icon">{busy === 'push' ? <Loader2 size={21} className="spin" /> : <Save size={21} strokeWidth={1.6} />}</span>
                  <span>
                    <strong>Сохранить</strong>
                    <span className="muted small">отправить изменения на это устройство</span>
                  </span>
                </button>
                <button className="create-option" onClick={pull} disabled={busy !== null}>
                  <span className="create-option-icon">{busy === 'pull' ? <Loader2 size={21} className="spin" /> : <RefreshCw size={21} strokeWidth={1.6} />}</span>
                  <span>
                    <strong>Обновить</strong>
                    <span className="muted small">забрать изменения и слить</span>
                  </span>
                </button>
              </div>
            )}

            {status && <p className="sync-status">{status}</p>}
            {error && <p className="form-error">{error}</p>}

            <div className="row row-end">
              <button className="btn" onClick={toIdle}>
                Отключиться
              </button>
            </div>
          </div>
        )}
      </Modal>

      <QrScanner open={scan !== null} onClose={() => setScan(null)} onResult={onScanResult} />
    </>
  );
}
