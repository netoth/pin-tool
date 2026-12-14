import { useSyncExternalStore } from 'react';
import { presence, type DevicesSnapshot } from '../net/presence';

/**
 * Online state is owned by the presence manager rather than React so that
 * pairing rooms stay connected while the user moves between screens.
 */
export function useDevices(): DevicesSnapshot {
  return useSyncExternalStore(presence.subscribe, presence.getSnapshot, presence.getSnapshot);
}
