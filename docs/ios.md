# iPhone and iPad

On an iPhone or iPad you use openHammy in two ways. The first one is for everything except riding. To
ride, you use the second.

| | Library, Plan, History, Profile | Riding |
|---|---|---|
| **The home-screen icon** (Safari › Share › Add to Home Screen) | Yes | **No** |
| **Bluefy**, a free browser | Yes | Yes |
| Safari, Chrome, Firefox or Edge on iOS | Yes | **No** |

## Why riding needs a different browser

A trainer talks to openHammy over Web Bluetooth, which lets a web page use Bluetooth. Apple's browser
engine, WebKit, does not have it, and every browser on an iPhone or iPad, Chrome and Firefox included, has
to use WebKit. So Safari, the home-screen icon and the other browsers cannot reach a trainer. They show
"This browser cannot use Bluetooth on an iPhone or iPad. To ride, open openHammy in Bluefy."

[Bluefy](https://bluefy.app) is an iPhone and iPad browser that adds Web Bluetooth. It is free in the App
Store. Nothing else changes: it opens the same openHammy address and shows the same data.

## Set it up

Do this once. ([phone.md](phone.md) has the whole way in one page, for an iPhone and for Android.)

1. **Install openHammy on the home screen** as in [install.md](install.md#4-put-it-on-the-home-screen).
   Use it for everything but riding. It needs the Tailscale app on the phone, switched on.
2. **Install Bluefy** from the App Store.
3. **Open your openHammy address in Bluefy:** type `https://openhammy.<your-tailnet>.ts.net` into its
   address bar, with Tailscale on. Bluefy is a separate browser, so it does not have your sign-in from
   Safari or the home-screen icon: sign in with the household password again and choose the rider.

## Ride

1. Switch Tailscale on, if it is not, and open openHammy in **Bluefy**.
2. Choose a workout and press **Ride**. On the "Ready to ride?" sheet, connect the trainer (and a heart
   rate strap or a cadence sensor, if you have them). iOS asks whether Bluefy may use Bluetooth: allow it.
3. Ride. Keep Bluefy in front and the screen on while you ride (see below).
4. When you finish, the ride is saved to your openHammy server. If the server cannot be reached at that
   moment, it waits on the phone and goes up as soon as the server answers.

Your phone and your computer show the same Library, Plan and History, because they all come from the
server.

## While you ride

- **Keep Bluefy on screen.** openHammy asks the phone to keep the screen on during a ride. A browser,
  unlike the Hammy app for iPhone, is not allowed to keep a Bluetooth connection running while it is in
  the background or the phone is locked. If you switch to another app or lock the phone, the readings
  stop until you come back, and the seconds in between are missing from the ride; they are not filled in.
- **Turn off Auto-Lock** for the length of the ride if the screen still dims (Settings › Display &
  Brightness › Auto-Lock).
- A short drop of the Bluetooth connection reconnects by itself, without asking you to pick the trainer
  again.

## What is and is not known

Riding from an iPhone or iPad in Bluefy is untested: the project has not yet ridden it on a real trainer.
Bluefy is made by someone else and publishes little about what it supports. If something fails, the other places
that definitely work are Chrome or Edge on a computer, and Chrome on an Android phone or tablet. Tell us what
you saw, with your iPhone or iPad model, the iOS version, the Bluefy version and the trainer, in
[Discussions](https://github.com/openhammy/openHammy/discussions/categories/q-a).

See also [Troubleshooting Bluetooth](bluetooth.md).
