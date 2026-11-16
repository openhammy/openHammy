# Strava

openHammy can send your rides to Strava. It does this through a Strava app that **you create
yourself**, on your own Strava account. openHammy does not ship with a Strava connection, and nobody
else's app, key or secret is involved.

Strava is optional. Without it, every ride is still saved, shown in History and can be downloaded as a
FIT file to upload on strava.com by hand.

## What you need

- **A Strava subscription.** Since 1 June 2026 Strava only lets accounts with a paid subscription
  create an API app. If you do not have one, use the free route above: download the ride's FIT file
  and upload it on strava.com.
- **openHammy on its https address**, such as `https://openhammy.<your-tailnet>.ts.net` (see
  [install.md](install.md)). Strava sends your browser back to that address, so it must be the address
  you use. If you open openHammy through a Tailscale Serve address, `OPENHAMMY_ORIGIN` must be set in
  `.env`, or openHammy cannot tell Strava where to send you (see
  [Troubleshooting](#troubleshooting)).

Your Strava app belongs to your household. Strava's API agreement allows one token per application and
does not let you share an app's secret. Create your own, keep its Client Secret to yourself, and never
copy anyone else's into openHammy.

## Set it up

Open **Profile › Strava** and press **Set up Strava**. The helper there shows the same steps, with your
own values filled in.

1. Go to <https://www.strava.com/settings/api> and create an application.
   - **Application name:** anything, except that it must not contain "Strava". For example
     "openHammy at home".
   - **Category and description:** anything that fits.
   - **Website:** your openHammy address, or the project's GitHub page.
   - **Authorization Callback Domain:** exactly the host the helper shows, for example
     `openhammy.tail1234.ts.net`. It is the host only, with no `https://`, no port and no path. The
     helper has a **Copy** button.
2. Strava shows the app's **Client ID** (a number) and **Client Secret** (40 letters and digits). Paste
   both into the helper and press **Save**.
3. The server keeps the id and the secret. The secret is never shown again and never leaves the server:
   your browser gets only the Client ID back.

You do this once for the household.

## Connect a rider

Each rider who wants Strava opens **Profile › Strava** and presses **Connect with Strava**.

1. The browser goes to Strava, which asks whether your app may upload activities for your account.
   Leave that permission switched on: it is the only one openHammy asks for, and it never reads
   anything from Strava.
2. Strava sends the browser back to `https://<your address>/strava/callback`. The server (not the
   browser) trades the one-time code for tokens by calling Strava, then takes you to Profile.

The connection is per rider. Switch riders, and the other rider connects with their own Strava account.

### A second rider needs more capacity

A new Strava app is in "Single Player Mode": it connects **one athlete**, the owner of the app. For a
second rider with their own Strava account, open your app's settings on strava.com and raise the
athlete capacity (up to 10; this needs no review by Strava). openHammy reminds you of this on the
Strava screen of a rider when another rider is already connected. A Strava account can be connected to
one rider only.

## What is uploaded

- **Rides you ride after connecting** upload by themselves, as soon as the ride is saved on the server.
  Rides that were already in History when you connected do not; their ride page has **Upload to
  Strava**. A ride with no samples cannot be uploaded, and rides ridden on the simulated trainer are
  not sent unless you ask.
- The activity is a **trainer (indoor) ride** built from your recorded power, cadence and, if you allow
  it, heart rate, titled with the workout's name. Nothing is made up for a sensor you did not have.
- **Heart rate goes to Strava only if you have said yes to saving it** (Profile › Heart rate). Without
  it, the file has none, whatever was recorded. A file already on Strava stays as it is.
- The file is named `openhammy-<ride id>.fit` to Strava, so a ride can never become two activities:
  Strava answers a repeat with "duplicate", and openHammy counts that as done.
- The activity's local time comes from your browser's time zone, noted when you connect and each time
  you press Upload to Strava.

## Which app the ride comes from

Every ride that leaves openHammy (to Strava, or as a FIT file from the ride's page and the backup zip) is
the same kind of file, and it names openHammy as its source: `file_id` and `device_info` carry the product
name "openHammy" ("openHammy (simulated)" for a simulated ride), and `device_info` and a `file_creator`
message carry the version of the openHammy that made the file (1.4.2 is written as 1.04, the major and the
minor in hundredths; left out when the version is not a number like that). The manufacturer stays FIT's
development id 255: openHammy has no id of its own and never borrows another vendor's, so the file does not
pose as someone else's device.

What openHammy cannot set: the name Strava shows next to an upload comes from your own Strava app's
name (the one you made in step 1), and a device name comes from a registered manufacturer id, which
openHammy has not got, so Strava may show only the product name.

## How uploads are run

The server does the uploading, not your phone, so it carries on after you close the app.

| State on the ride page | What it means |
|---|---|
| Waiting to upload / Waiting to try again | In the queue. After a failure the server waits 15 s, 30 s, 60 s and so on, doubling up to one hour, then tries again. |
| Strava is processing it | Strava has the file. The server asks again every 10 seconds. |
| On Strava, **View on Strava** | Done. The link opens the activity. |
| Strava refused the file | Strava did not accept it (its reason is shown). **Retry** sends the file again. |
| Reconnect Strava to upload | Strava stopped accepting your connection (see below). Rides wait, and go by themselves once you connect again. |

Strava being away, rate limiting or unreachable only delays an upload; it never loses one.

Access tokens last about six hours. openHammy renews them before they run out, and Strava hands out a
new refresh token each time; the server stores the new one.

### If you remove openHammy on strava.com

openHammy cannot be told: Strava reaches out to a public address, and a `ts.net` address is private.
It notices at the next upload, when Strava answers "unauthorized". The rider's connection is then
removed and the Strava screen says to reconnect. Rides still waiting are held, and upload once the
rider connects again. Press **Connect with Strava** again.

## Disconnect

**Profile › Strava › Disconnect** asks Strava to revoke the authorization, then deletes this rider's
tokens and upload records from the server. openHammy disappears from
<https://www.strava.com/settings/apps>. Activities already on Strava stay there; delete them on Strava
if you want them gone. If Strava cannot be reached, nothing is deleted and the screen tells you to try
again.

**Remove** on the app row forgets the Client ID and Secret, and works only when no rider is connected.
You can only change the Client ID while nobody is connected, because tokens belong to the app that made
them. Changing just the secret is fine.

## Where the secrets are

The Client Secret and every rider's tokens are stored **in plain text in `openhammy.sqlite`**, in the
data folder, and so in its backups. Treat that folder like the household password: protect the
computer, do not share the folder or a backup, and keep it out of git. See [SECURITY.md](../SECURITY.md).
The browser never receives a token or the secret, and it never talks to Strava: its Content-Security-Policy
only allows its own server. The server's only calls to Strava are the OAuth and upload calls above,
made when a rider connects, disconnects or has a ride to upload.

Strava's limits (200 requests per 15 minutes and 2,000 a day overall) are far above what a household
uses: a ride costs a handful of calls.

## Without Tailscale

The callback domain is whatever name your browser uses to reach openHammy over HTTPS, for example
`openhammy.home.arpa` with a certificate you made for it (see the advanced HTTPS notes in
[install.md](install.md)). Strava's page accepts "localhost or any domain". Whether it accepts a bare IP
address is not known, so use a name.

## Troubleshooting

| What you see | What to do |
|---|---|
| Strava says `redirect_uri` is invalid or "Bad Request" on its page | The Authorization Callback Domain in your Strava app is not exactly the host the helper shows. Fix it on strava.com/settings/api. |
| The helper shows an address that is not your `https://` one (such as `127.0.0.1` or `http://`) | Set `OPENHAMMY_ORIGIN` in `docker/.env` to your https address and run `docker compose up -d` again. Open openHammy at that address, then look at the helper again. |
| "Strava didn't accept the connection" after you allowed it | The Client ID or Client Secret is wrong or from another app. Edit them in the helper. |
| "That Strava athlete is already connected to another rider" | One Strava account can be connected to one rider. Disconnect it there first. |
| Strava shows an error about the number of athletes | Your app is in Single Player Mode. Raise the athlete capacity in your app's settings, as above. |
| A ride stays on "Strava is processing it" | Strava is slow. It is asked every 10 seconds; it will finish or report why it refused the file. |
| "Strava refused the file" | Read the reason shown; **Retry** sends the file afresh. If it keeps failing, download the FIT file and upload it on strava.com, and report the reason. |
| Times on Strava are off by hours | Press **Upload to Strava** again from a browser in your own time zone. The time zone noted at the last connect or upload is used. |

## For developers

The server's Strava calls go to `https://www.strava.com`. `OPENHAMMY_STRAVA_URL` points them at a
stand-in instead, which is how the tests and `npm run e2e` run a connection with no real Strava: a fake
host with the OAuth and upload endpoints lives in `apps/server/test/fakeStrava.ts`. Do not set it for a
household: it exists only so a test never needs a real account. The API is in
[server-api.md](server-api.md#strava); the code is in `apps/server/src/strava/`.
