import { useEffect, useState } from 'react';
import { ChevronDown, Plus, Trash2 } from 'lucide-react';
import { db } from '../db';
import { formatWhen } from '../lib/format';
import { fill, useI18n } from '../i18n';
import { useLive } from '../lib/useLive';
import { useDevices } from '../lib/useDevices';
import { parseRelayUrls, readRelayText, resetRelayText, writeRelayText } from '../net/config';
import { toast } from '../lib/toast';
import { Modal } from './Modal';
import { ConfirmDialog } from './ConfirmDialog';
import type { PairedDevice } from '../types';

interface DevicesDialogProps {
  open: boolean;
  onClose: () => void;
  onPair: () => void;
}

export function DevicesDialog({ open, onClose, onPair }: DevicesDialogProps) {
  const { m } = useI18n();
  const devices = useLive(() => db.pairedDevices.toArray(), [], [] as PairedDevice[]);
  const { online, errors } = useDevices();
  const [removing, setRemoving] = useState<PairedDevice | null>(null);
  const [advanced, setAdvanced] = useState(false);
  const [relays, setRelays] = useState('');

  useEffect(() => {
    if (!open) return;
    setRemoving(null);
    setAdvanced(false);
    setRelays(readRelayText());
  }, [open]);

  const sorted = [...devices].sort((a, b) => b.pairedAt - a.pairedAt);

  const unpair = async () => {
    if (!removing) return;
    await db.pairedDevices.delete(removing.id);
    setRemoving(null);
    toast(m.devices.unpaired);
  };

  const toggleAutoAccept = async (device: PairedDevice, on: boolean) => {
    await db.pairedDevices.update(device.id, { autoAccept: on });
  };

  const saveRelays = () => {
    const text = relays.trim();
    if (text && parseRelayUrls(text).length === 0) {
      toast(m.devices.relaysInvalid, 'error');
      return;
    }
    writeRelayText(text);
    setRelays(text);
    toast(m.devices.relaysSaved);
  };

  const clearRelays = () => {
    resetRelayText();
    setRelays('');
    toast(m.devices.relaysReset);
  };

  return (
    <Modal open={open} title={m.devices.title} onClose={onClose} wide>
      <div className="sync-panel">
        <p className="step-note">{m.devices.hint}</p>

        {sorted.length === 0 ? (
          <div className="sync-waiting">{m.devices.empty}</div>
        ) : (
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
                  {errors[device.id] && <span className="muted small device-error">{errors[device.id]}</span>}
                  <label className="check check-sm" title={m.devices.autoAcceptHint}>
                    <input
                      type="checkbox"
                      checked={device.autoAccept === true}
                      onChange={(e) => void toggleAutoAccept(device, e.target.checked)}
                    />
                    <span>{m.devices.autoAccept}</span>
                  </label>
                </div>
                <button
                  className="icon-btn icon-btn-sm"
                  title={m.devices.unpair}
                  aria-label={m.devices.unpair}
                  onClick={() => setRemoving(device)}
                >
                  <Trash2 size={15} strokeWidth={1.7} />
                </button>
              </li>
            ))}
          </ul>
        )}

        <div className="row row-end">
          <button
            className="btn btn-primary"
            onClick={() => {
              onClose();
              onPair();
            }}
          >
            <Plus size={16} /> {m.devices.pairNew}
          </button>
        </div>

        <div className="devices-advanced">
          <button className={`devices-advanced-toggle ${advanced ? 'is-open' : ''}`} onClick={() => setAdvanced((v) => !v)}>
            <span>{m.devices.advanced}</span>
            <ChevronDown size={16} />
          </button>
          {advanced && (
            <div className="devices-advanced-body">
              <label className="field">
                <span>{m.devices.relays}</span>
                <textarea
                  className="code-field"
                  value={relays}
                  onChange={(e) => setRelays(e.target.value)}
                  placeholder={m.devices.relaysPlaceholder}
                  spellCheck={false}
                />
              </label>
              <p className="muted small">{m.devices.relaysHint}</p>
              <div className="row row-end">
                <button className="btn" onClick={clearRelays}>
                  {m.devices.relaysReset}
                </button>
                <button className="btn btn-primary" onClick={saveRelays}>
                  {m.common.save}
                </button>
              </div>
              <p className="muted small">{m.devices.relaysApply}</p>
            </div>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(removing)}
        title={m.devices.unpairTitle}
        message={removing ? fill(m.devices.unpairMessage, { name: removing.name }) : ''}
        confirmLabel={m.devices.unpair}
        onConfirm={unpair}
        onCancel={() => setRemoving(null)}
      />
    </Modal>
  );
}
