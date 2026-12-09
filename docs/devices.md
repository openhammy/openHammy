# Devices and browsers

Everything except riding works in any modern browser. Riding needs Web Bluetooth, which only Chromium
browsers have, and which iPhones and iPads do not have in any browser except Bluefy. Riding is new. A full
workout has been ridden on a real smart trainer in ERG mode, with a heart-rate strap, in Chrome on a Mac;
for every other row of this table, riding is the plan until someone confirms it on a real trainer.

| Where you open it | The app (Library, Plan, History, Profile) | Riding |
|---|---|---|
| Chrome or Edge on Windows, macOS, Linux | Yes | Yes (Linux may need a Chrome flag) |
| Other Chromium browsers (Brave, Opera) | Yes | Yes (Brave needs a setting turned on) |
| Firefox or Safari on a computer | Yes | No: no Web Bluetooth |
| Chrome on Android, in the browser or installed | Yes | Yes |
| iPhone or iPad, **home-screen shortcut** | Yes | No: a home-screen shortcut cannot reach Bluetooth |
| iPhone or iPad, **in Bluefy** | Yes | Yes: open the same openHammy address in Bluefy |

On an iPhone or iPad, add openHammy to the home screen for everyday use. To ride, open the same address in
Bluefy ([ios.md](ios.md); the steps in order: [phone.md](phone.md)). Or ride from a laptop or an Android device. If a trainer does not connect, see
[bluetooth.md](bluetooth.md).

HTTPS is required for the service worker, the home-screen install and Web Bluetooth, except on the
computer that hosts openHammy, where `http://127.0.0.1` counts as secure. For other devices the install
guide uses Tailscale to provide HTTPS; [https.md](https.md) shows the way without Tailscale, with a
certificate of your own.

The [demo](demo.md) rides on a made-up trainer, so it works in every browser, Safari and Firefox included.
