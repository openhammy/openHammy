# Troubleshooting Bluetooth

Riding connects the browser to your trainer, and to a heart rate strap or a cadence sensor, over
Bluetooth. If it does not connect, go through these in order. Most problems are the first three.

## 1. Is this browser able to ride?

| Where you open openHammy | Can it ride? |
|---|---|
| Chrome or Edge on Windows, macOS, Linux, ChromeOS | Yes (Linux: see below) |
| Opera | Yes |
| Brave | Yes, after you turn on its Web Bluetooth setting (see below) |
| Chrome on Android, Samsung Internet | Yes |
| iPhone or iPad | **Only in Bluefy.** See [ios.md](ios.md). |
| Firefox, Safari on a computer | No: they have no Web Bluetooth |

When the browser cannot ride, the Ready to ride sheet says so, and names a browser to use.

## 2. Is the address secure?

Bluetooth only works on an HTTPS address, or `http://127.0.0.1` on the same computer. If the sheet says
"Bluetooth only works on a secure address", open openHammy through the `https://openhammy...ts.net`
address from [install.md](install.md), not through `http://<ip>:8080` or `http://openhammy:8080`.

## 3. Is anything else connected to the trainer?

A smart trainer takes **one** connection that can control it, and many only take one at all. If another
app, a phone, a cycling computer, a watch or a head unit is connected to it, openHammy does not see it in
the list or cannot control it. Close the other app completely, or turn Bluetooth off on the other device,
then try again. A phone that was paired in the past may still reconnect by itself when you are near: turn
its Bluetooth off.

A heart rate strap usually allows one or two connections; a watch that broadcasts heart rate may need its
broadcast switched on.

## The list of devices is empty

Pressing connect opens the browser's own chooser. If your trainer is not in it:

- **Wake the trainer.** Most sleep until you pedal. Spin the crank a few turns, and press connect again.
- **Is Bluetooth on?** On the computer or phone, and in the browser's permissions (below).
- **Is it close?** Within a few metres, with nothing big in between. A trainer behind a closed door or
  under the bike can be heard badly.
- **Is it a Bluetooth trainer?** A trainer that only speaks ANT+ is not found. openHammy looks for trainers
  that offer the standard Bluetooth "Fitness Machine" service (FTMS), or "Cycling Power" if the trainer is
  only a power meter. A heart rate strap needs the standard "Heart Rate" service, and a cadence sensor the
  "Cycling Speed and Cadence" service. Check the trainer's manual for "FTMS".
- **Stale pairing on Windows:** remove the trainer from Windows Settings › Bluetooth & devices, switch the
  trainer off and on, and try again.
- **Reload the page**, or close the browser completely and open it again.

## It connects, but the power does not follow the workout (no ERG)

- The trainer has to accept control. If it connects but the target power is not applied, or it stops
  following the workout part way, another app or device has probably taken control: see step 3.
- A trainer that is only a **power meter** shows power but cannot be controlled. openHammy then cannot hold
  a target. ERG needs a trainer that offers FTMS control.
- Unplug the trainer for a minute, plug it in, and connect it to openHammy first, before any other app.

## The browser says Bluetooth is not allowed

The browser refused Bluetooth for this site, because the pairing did not start from a tap, or you said
no earlier. Tap the connect button yourself (it cannot start by itself). If you refused it before, click the lock or
settings icon in the address bar, open the site's settings and set Bluetooth (or "Nearby devices") to
Ask or Allow, then reload.

## Per system

**Windows and macOS (Chrome, Edge)**
- Bluetooth has to be on in the system. A USB Bluetooth dongle next to a USB 3 port or a Wi-Fi
  antenna can be disturbed: move it on a short USB extension cable.

**Linux**
- Chrome's Web Bluetooth can need switching on: open `chrome://flags/#enable-experimental-web-platform-features`,
  set it to Enabled and restart the browser. Bluetooth itself (BlueZ) must be running: `systemctl status bluetooth`.

**Brave**
- Brave has Web Bluetooth switched off. Open `brave://flags` and look for "Web Bluetooth API".

**Android (Chrome)**
- Chrome needs the **Nearby devices** permission on Android 12 and later, and **Location** on older
  versions: Settings › Apps › Chrome › Permissions. Bluetooth has to be on.
- Keep the screen on and the openHammy tab in front while you ride: a browser in the background is
  slowed down or paused.
- An installed openHammy app (the home-screen icon on Android) works the same as the browser.

**iPhone and iPad**
- Riding is only possible in Bluefy. See [ios.md](ios.md).

## It dropped while I was riding

- A short drop reconnects by itself, without asking again. If it does not, press connect for that sensor.
- Keep the screen on and openHammy in front. On an iPhone, a browser cannot keep Bluetooth running when it
  is in the background.
- A computer that saves power may switch its Bluetooth off: turn off power saving for Bluetooth in the
  system settings.
- Radio noise slows Bluetooth: a Wi-Fi router, a microwave oven, USB 3 cables and other trainers' fans. Move
  the computer or phone closer to the trainer, in line of sight.
- Seconds in which no reading arrived stay empty in the ride. They are not made up afterwards.

## Still stuck

Ask in [Discussions › Q&A](https://github.com/openhammy/openHammy/discussions/categories/q-a), or
[open a bug report](https://github.com/openhammy/openHammy/issues/new/choose) if you are sure it is a mistake in
openHammy. Say:

- the device and browser, with versions (for example "Pixel 8, Chrome 130" or "MacBook, Edge 130");
- the trainer's make and model, and the strap or sensor if the problem is with it;
- what the sheet or the browser said, word for word;
- what you already tried from this page.

Leave out your household password and anything else private.
