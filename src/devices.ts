// Websites connecting to devices (WebHID): keyboard and mouse settings sites
// and the like. Electron has no device picker of its own, so Terra asks in
// the bar under the toolbar which device the site may use. Like in Chrome
// the choice is remembered for that site and that device only; it can be
// taken back on the Privacy page.
import type { HIDDevice, Session, WebFrameMain } from 'electron';
import type { Notice, SiteDevice } from './shared';
import {
  allowDevice,
  deviceAllowed,
  forgetDevice,
  originOf,
} from './site-settings';

interface DeviceHooks {
  /** The tab a frame is in, or null when it isn't one of ours. */
  tabOf: (frame: WebFrameMain) => number | null;
  ask: (
    notice: Omit<Notice, 'id'> & { kind: string },
  ) => Promise<{ action: string | null; choice: string }>;
  update: (
    kind: string,
    tabId: number,
    changes: Pick<Notice, 'text' | 'choices' | 'actions'>,
  ) => void;
}

interface DeviceChange {
  device: HIDDevice;
  frame: WebFrameMain | null;
}

const KIND = 'hid-device';

/** Devices allowed in private tabs: "origin key", never saved. */
const privateDevices = new Set<string>();

export const forgetPrivateDevices = () => privateDevices.clear();

/** The same for every interface of a device, and after plugging it back in. */
const keyOf = (device: HIDDevice) =>
  ['hid', device.vendorId, device.productId, device.serialNumber ?? '']
    .join(':')
    .slice(0, 512);

const hex = (id: number) => id.toString(16).padStart(4, '0');

const nameOf = (device: HIDDevice) =>
  device.name.trim().slice(0, 256) ||
  `Unknown device (${hex(device.vendorId)}:${hex(device.productId)})`;

export function setUpDevices(
  ses: Session,
  isPrivate: boolean,
  hooks: DeviceHooks,
) {
  const allowed = (origin: string, key: string) =>
    isPrivate
      ? privateDevices.has(`${origin} ${key}`)
      : deviceAllowed(origin, key);
  const allow = (origin: string, device: SiteDevice) => {
    if (isPrivate) privateDevices.add(`${origin} ${device.key}`);
    else allowDevice(origin, device);
  };

  ses.setDevicePermissionHandler(({ deviceType, origin, device }) => {
    if (deviceType !== 'hid') return false;
    const site = originOf(origin);
    return !!site && allowed(site, keyOf(device as HIDDevice));
  });

  ses.on('select-hid-device', (event, details, callback) => {
    event.preventDefault();
    const { frame } = details;
    const origin = frame ? originOf(frame.url) : '';
    const tabId = frame ? hooks.tabOf(frame) : null;
    if (!frame || !origin || tabId === null) return callback();

    // One device has several interfaces; it's listed once.
    const devices = new Map<string, HIDDevice>();
    for (const device of details.deviceList) {
      devices.set(device.deviceId, device);
    }
    const question = () => {
      const host = new URL(origin).host;
      const found = devices.size > 0;
      return {
        text: found
          ? `${host} wants to connect to a device:`
          : `${host} wants to connect to a device, but none it supports is plugged in`,
        choices: found
          ? [...devices.values()].map((d) => ({
              value: d.deviceId,
              label: nameOf(d),
            }))
          : undefined,
        actions: [
          ...(found ? [{ id: 'connect', label: 'Connect' }] : []),
          { id: 'cancel', label: 'Cancel' },
        ],
      };
    };
    // Devices plugged in or out while the question waits.
    const token = frame.frameToken;
    const ours = (change: DeviceChange) =>
      !change.frame || change.frame.frameToken === token;
    const refresh = () => hooks.update(KIND, tabId, question());
    const added = (_event: unknown, change: DeviceChange) => {
      if (!ours(change)) return;
      devices.set(change.device.deviceId, change.device);
      refresh();
    };
    const removed = (_event: unknown, change: DeviceChange) => {
      if (ours(change) && devices.delete(change.device.deviceId)) refresh();
    };
    const answer = hooks.ask({ kind: KIND, tabId, ...question() });
    ses.on('hid-device-added', added);
    ses.on('hid-device-removed', removed);
    void answer.then((response) => {
      ses.off('hid-device-added', added);
      ses.off('hid-device-removed', removed);
      const device =
        response.action === 'connect' ? devices.get(response.choice) : null;
      if (!device) return callback();
      allow(origin, { key: keyOf(device), name: nameOf(device) });
      callback(device.deviceId);
    });
  });

  // The site gave a device back (HIDDevice.forget()).
  ses.on('hid-device-revoked', (_event, { device, origin }) => {
    const site = originOf(origin ?? '');
    if (!site) return;
    if (isPrivate) privateDevices.delete(`${site} ${keyOf(device)}`);
    else forgetDevice(site, keyOf(device));
  });
}
