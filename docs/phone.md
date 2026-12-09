# Phone quick path

openHammy on an iPhone, iPad or Android phone, in order. Each section is the whole way, start to finish.
The computer that hosts openHammy has to be on, and the details live in the pages linked at each step.

## Before you start (once, on the computer)

Phones reach openHammy through Tailscale, which gives it an HTTPS address that only your own devices can
open. If that is not done yet, do [step 3 of the install guide](install.md#3-optional-other-devices-tailscale)
first: a Tailscale account, two settings in its admin console, a key in `.env`, and `./start.sh`. It ends
with an address like `https://openhammy.<your-tailnet>.ts.net`, printed together with a QR code. You need
that address. Run `./start.sh` again on the computer any time to see it again.

(You can also use your own HTTPS certificate instead: [https.md](https.md). The phone steps below are the
same once there is an `https://` address.)

## iPhone and iPad

1. **Install the Tailscale app** from the App Store, sign in with the same account as the computer, and
   leave it switched on.
2. **Open the address in Safari**: type it, or scan the QR code the computer printed with the Camera app.
   The first visit can take up to half a minute while Tailscale gets the certificate. Sign in with the
   household password (the first person to open a new openHammy chooses it, so do this on the computer
   first), and choose the rider.
3. **Put it on the home screen:** the Share button, then **Add to Home Screen**. Use that icon for
   everything except riding: the Library, the Plan, History, your profile.
4. **To ride, use Bluefy.** A home-screen icon, Safari, and every other iPhone browser have no Bluetooth
   for web pages; [Bluefy](https://bluefy.app) is a free browser that does.
   - Install **Bluefy** from the App Store.
   - Open the same `https://openhammy...ts.net` address in Bluefy, with Tailscale on, and sign in again:
     Bluefy is a separate browser and does not have your sign-in from Safari.
   - Optional: make an icon that opens openHammy in Bluefy directly, with the Shortcuts app
     ([ios.md](ios.md#put-a-bluefy-icon-on-the-home-screen)).
   - Choose a workout, press **Ride**, connect your trainer on the "Ready to ride?" sheet, and allow
     Bluetooth for Bluefy when iOS asks.
   - Keep Bluefy in front with the screen on for the whole ride.

Riding in Bluefy has not yet been confirmed against real trainers. If it does not work for you, the places
that are expected to work are Chrome or Edge on a computer and Chrome on an Android phone. Everything and
the reasons are in [ios.md](ios.md); tell us what you saw.

## Android

1. **Install the Tailscale app** from Google Play, sign in with the same account as the computer, and leave
   it switched on.
2. **Open the address in Chrome**: type it, or scan the QR code with the camera. The first visit can take
   up to half a minute. Sign in with the household password (chosen on the computer first) and choose the
   rider.
3. **Install it as an app:** Chrome's **⋮** menu, then **Install app** (or **Add to Home screen**).
4. **Ride.** Open openHammy (in Chrome or from the home-screen icon, both work), choose a workout, press
   **Ride**, and connect your trainer on the "Ready to ride?" sheet.
   - Chrome needs the **Nearby devices** permission on Android 12 and later (Location on older versions) and
     Bluetooth on. It asks when you connect; otherwise Settings › Apps › Chrome › Permissions.
   - Keep the screen on and openHammy in front while you ride.

Riding on Android uses the same Web Bluetooth as Chrome on a computer, which is the best-supported way.
It is still new: a full workout has been ridden on a real trainer in Chrome on a Mac, but not yet from
Android; see [devices.md](devices.md).

## When something does not work

- **The address does not open.** Is Tailscale switched on in the phone, and on the same account? Is
  **Enable HTTPS** pressed in the admin console ([install.md](install.md#3-optional-other-devices-tailscale),
  step b)? Is the computer awake?
- **It opens but will not sign in.** Use the `https://` address, not `http://openhammy:8080`: a browser cannot
  stay signed in over plain `http://`. More in [install.md](install.md#when-something-does-not-work).
- **Ride: no trainer in the list, no ERG, drops.** [bluetooth.md](bluetooth.md) goes through it in order.
- Still stuck: ask in
  [Discussions › Q&A](https://github.com/openhammy/openHammy/discussions/categories/q-a).
