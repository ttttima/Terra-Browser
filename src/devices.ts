// Websites connecting to devices (WebHID, WebUSB, Web Serial, Web Bluetooth):
// keyboard and mouse settings sites, flashing tools, game controllers and the
// like. Electron has no device picker of its own, so Terra asks in the bar
// under the toolbar which device the site may use. Like in Chrome the choice
// is remembered for that site and that device only (except Bluetooth, which
// asks every time); it can be taken back on the Privacy page.
import type {
  BluetoothDevice,
  HIDDevice,
  SerialPort,
  Session,
  USBDevice,
  WebContents,
  WebFrameMain,
} from 'electron';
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
  /** The tab a page (or its pop-up) belongs to. */
  tabOfContents: (contents: WebContents) => number | null;
  ask: (notice: Omit<Notice, 'id'> & { kind: string }) => Promise<{
    action: string | null;
    choice: string;
    fields: Record<string, string>;
  }>;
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

/** Devices allowed in private tabs: "origin key", never saved. */
const privateDevices = new Set<string>();

export const forgetPrivateDevices = () => privateDevices.clear();

/** The same for every interface of a device, and after plugging it back in. */
const hidKey = (device: HIDDevice) =>
  ['hid', device.vendorId, device.productId, device.serialNumber ?? '']
    .join(':')
    .slice(0, 512);

const usbKey = (device: USBDevice) =>
  ['usb', device.vendorId, device.productId, device.serialNumber ?? '']
    .join(':')
    .slice(0, 512);

const serialKey = (port: SerialPort) =>
  [
    'serial',
    port.vendorId ?? '',
    port.productId ?? '',
    port.serialNumber ?? '',
    // The name of the port (COM3) can change; the device instance can't.
    port.deviceInstanceId ?? port.portName,
  ]
    .join(':')
    .slice(0, 512);

const hex = (id: number | string) =>
  typeof id === 'number' ? id.toString(16).padStart(4, '0') : id;

const hidName = (device: HIDDevice) =>
  device.name.trim().slice(0, 256) ||
  `Unknown device (${hex(device.vendorId)}:${hex(device.productId)})`;

const usbName = (device: USBDevice) =>
  (device.productName ?? '').trim().slice(0, 256) ||
  `USB device (${hex(device.vendorId)}:${hex(device.productId)})`;

const serialName = (port: SerialPort) =>
  (port.displayName ?? '').trim().slice(0, 256) ||
  port.portName ||
  'Serial port';

/** Any device type's key, for the permission checks. */
function keyFor(
  deviceType: 'hid' | 'serial' | 'usb',
  device: HIDDevice | SerialPort | USBDevice,
) {
  if (deviceType === 'hid') return hidKey(device as HIDDevice);
  if (deviceType === 'usb') return usbKey(device as USBDevice);
  return serialKey(device as SerialPort);
}

/**
 * The question "site wants to connect to ...", kept up to date while devices
 * come and go. Resolves to the chosen item, or null.
 */
async function pickDevice<T>(
  hooks: DeviceHooks,
  options: {
    kind: string;
    tabId: number;
    origin: string;
    /** "a device", "a USB device"... */
    thing: string;
    items: Map<string, T>;
    nameOf: (item: T) => string;
    /** Calls add / remove while the question is open; returns "stop". */
    watch: (
      add: (id: string, item: T) => void,
      remove: (id: string) => void,
    ) => () => void;
  },
): Promise<T | null> {
  const { items } = options;
  const question = () => {
    const host = new URL(options.origin).host;
    const found = items.size > 0;
    return {
      text: found
        ? `${host} wants to connect to ${options.thing}:`
        : `${host} wants to connect to ${options.thing}, but none it supports is plugged in`,
      choices: found
        ? [...items.entries()].map(([value, item]) => ({
            value,
            label: options.nameOf(item),
          }))
        : undefined,
      actions: [
        ...(found ? [{ id: 'connect', label: 'Connect' }] : []),
        { id: 'cancel', label: 'Cancel' },
      ],
    };
  };
  const refresh = () => hooks.update(options.kind, options.tabId, question());
  const stop = options.watch(
    (id, item) => {
      items.set(id, item);
      refresh();
    },
    (id) => {
      if (items.delete(id)) refresh();
    },
  );
  const response = await hooks.ask({
    kind: options.kind,
    tabId: options.tabId,
    ...question(),
  });
  stop();
  return response.action === 'connect'
    ? (items.get(response.choice) ?? null)
    : null;
}

let sharedHooks: DeviceHooks | null = null;

export function setUpDevices(
  ses: Session,
  isPrivate: boolean,
  hooks: DeviceHooks,
) {
  sharedHooks = hooks;
  const allowed = (origin: string, key: string) =>
    isPrivate
      ? privateDevices.has(`${origin} ${key}`)
      : deviceAllowed(origin, key);
  const allow = (origin: string, device: SiteDevice) => {
    if (isPrivate) privateDevices.add(`${origin} ${device.key}`);
    else allowDevice(origin, device);
  };
  const forget = (origin: string | undefined, key: string) => {
    const site = originOf(origin ?? '');
    if (!site) return;
    if (isPrivate) privateDevices.delete(`${site} ${key}`);
    else forgetDevice(site, key);
  };

  ses.setDevicePermissionHandler(({ deviceType, origin, device }) => {
    if (
      deviceType !== 'hid' &&
      deviceType !== 'usb' &&
      deviceType !== 'serial'
    ) {
      return false;
    }
    const site = originOf(origin);
    return !!site && allowed(site, keyFor(deviceType, device));
  });

  // ---- HID
  ses.on('select-hid-device', (event, details, callback) => {
    event.preventDefault();
    const { frame } = details;
    const origin = frame ? originOf(frame.url) : '';
    const tabId = frame ? hooks.tabOf(frame) : null;
    if (!frame || !origin || tabId === null) return callback();

    // One device has several interfaces; it's listed once.
    const items = new Map<string, HIDDevice>();
    for (const device of details.deviceList) items.set(device.deviceId, device);
    // Devices plugged in or out while the question waits.
    const token = frame.frameToken;
    const ours = (change: DeviceChange) =>
      !change.frame || change.frame.frameToken === token;
    void pickDevice(hooks, {
      kind: 'hid-device',
      tabId,
      origin,
      thing: 'a device',
      items,
      nameOf: hidName,
      watch: (add, remove) => {
        const added = (_event: unknown, change: DeviceChange) => {
          if (ours(change)) add(change.device.deviceId, change.device);
        };
        const removed = (_event: unknown, change: DeviceChange) => {
          if (ours(change)) remove(change.device.deviceId);
        };
        ses.on('hid-device-added', added);
        ses.on('hid-device-removed', removed);
        return () => {
          ses.off('hid-device-added', added);
          ses.off('hid-device-removed', removed);
        };
      },
    }).then((device) => {
      if (!device) return callback();
      allow(origin, { key: hidKey(device), name: hidName(device) });
      callback(device.deviceId);
    });
  });
  // The site gave a device back (HIDDevice.forget()).
  ses.on('hid-device-revoked', (_event, { device, origin }) =>
    forget(origin, hidKey(device)),
  );

  // ---- USB
  ses.on('select-usb-device', (event, details, callback) => {
    event.preventDefault();
    const { frame } = details;
    const origin = frame ? originOf(frame.url) : '';
    const tabId = frame ? hooks.tabOf(frame) : null;
    if (!frame || !origin || tabId === null) return callback();
    const items = new Map<string, USBDevice>();
    for (const device of details.deviceList) items.set(device.deviceId, device);
    void pickDevice(hooks, {
      kind: 'usb-device',
      tabId,
      origin,
      thing: 'a USB device',
      items,
      nameOf: usbName,
      watch: (add, remove) => {
        const added = (_event: unknown, device: USBDevice) =>
          add(device.deviceId, device);
        const removed = (_event: unknown, device: USBDevice) =>
          remove(device.deviceId);
        ses.on('usb-device-added', added);
        ses.on('usb-device-removed', removed);
        return () => {
          ses.off('usb-device-added', added);
          ses.off('usb-device-removed', removed);
        };
      },
    }).then((device) => {
      if (!device) return callback();
      allow(origin, { key: usbKey(device), name: usbName(device) });
      callback(device.deviceId);
    });
  });
  ses.on('usb-device-revoked', (_event, { device, origin }) =>
    forget(origin, usbKey(device)),
  );

  // ---- Serial
  ses.on('select-serial-port', (event, portList, contents, callback) => {
    event.preventDefault();
    const origin = originOf(contents.getURL());
    const tabId = hooks.tabOfContents(contents);
    if (!origin || tabId === null) return callback('');
    const items = new Map<string, SerialPort>();
    for (const port of portList) items.set(port.portId, port);
    void pickDevice(hooks, {
      kind: 'serial-port',
      tabId,
      origin,
      thing: 'a serial port',
      items,
      nameOf: serialName,
      watch: (add, remove) => {
        const added = (_event: unknown, port: SerialPort) =>
          add(port.portId, port);
        const removed = (_event: unknown, port: SerialPort) =>
          remove(port.portId);
        ses.on('serial-port-added', added);
        ses.on('serial-port-removed', removed);
        return () => {
          ses.off('serial-port-added', added);
          ses.off('serial-port-removed', removed);
        };
      },
    }).then((port) => {
      if (!port) return callback('');
      allow(origin, { key: serialKey(port), name: serialName(port) });
      callback(port.portId);
    });
  });
  ses.on('serial-port-revoked', (_event, { port, origin }) =>
    forget(origin, serialKey(port)),
  );

  // ---- Bluetooth: the PIN or "is this the device?" step of pairing.
  ses.setBluetoothPairingHandler((details, callback) => {
    const frame = details.frame;
    const origin = frame ? originOf(frame.url) : '';
    const tabId = frame ? hooks.tabOf(frame) : null;
    if (!frame || !origin || tabId === null)
      return callback({ confirmed: false });
    const host = new URL(origin).host;
    const kind = 'bluetooth-pairing';
    if (details.pairingKind === 'providePin') {
      void hooks
        .ask({
          kind,
          tabId,
          text: `Enter the PIN of the Bluetooth device to pair with ${host}`,
          fields: [{ name: 'pin', label: 'PIN', type: 'text' }],
          actions: [
            { id: 'pair', label: 'Pair' },
            { id: 'cancel', label: 'Cancel' },
          ],
        })
        .then((response) =>
          callback(
            response.action === 'pair' && response.fields.pin
              ? { confirmed: true, pin: response.fields.pin }
              : { confirmed: false },
          ),
        );
      return;
    }
    void hooks
      .ask({
        kind,
        tabId,
        text:
          details.pairingKind === 'confirmPin'
            ? `Does the Bluetooth device show the PIN ${details.pin ?? ''}? (${host})`
            : `${host} wants to pair with a Bluetooth device`,
        actions: [
          {
            id: 'pair',
            label: details.pairingKind === 'confirmPin' ? 'Yes' : 'Pair',
          },
          {
            id: 'cancel',
            label: details.pairingKind === 'confirmPin' ? 'No' : 'Cancel',
          },
        ],
      })
      .then((response) => callback({ confirmed: response.action === 'pair' }));
  });
}

/**
 * Web Bluetooth in one tab. Electron lists the devices it finds again and
 * again while it scans: one question stays open and its list grows. Nothing
 * is remembered: the next connection asks again (the site can't list
 * earlier devices).
 */
export function setUpBluetooth(contents: WebContents, tabId: number) {
  let answer: ((deviceId: string) => void) | null = null;
  let devices = new Map<string, BluetoothDevice>();
  const kind = 'bluetooth-device';
  const question = () => {
    const host = new URL(originOf(contents.getURL()) || 'https://this.page')
      .host;
    const found = devices.size > 0;
    return {
      text: found
        ? `${host} wants to connect to a Bluetooth device:`
        : `${host} is looking for a Bluetooth device…`,
      choices: found
        ? [...devices.values()].map((d) => ({
            value: d.deviceId,
            label: d.deviceName.trim() || `Unnamed device (${d.deviceId})`,
          }))
        : undefined,
      actions: [
        ...(found ? [{ id: 'connect', label: 'Connect' }] : []),
        { id: 'cancel', label: 'Cancel' },
      ],
    };
  };
  contents.on('select-bluetooth-device', (event, list, callback) => {
    event.preventDefault();
    const hooks = sharedHooks;
    if (!hooks || !originOf(contents.getURL())) return callback('');
    devices = new Map(list.map((d) => [d.deviceId, d]));
    const open = answer !== null;
    answer = callback;
    if (open) return hooks.update(kind, tabId, question());
    void hooks.ask({ kind, tabId, ...question() }).then((response) => {
      const done = answer;
      const chosen =
        response.action === 'connect' && devices.has(response.choice)
          ? response.choice
          : '';
      answer = null;
      devices = new Map();
      done?.(chosen);
    });
  });
}
