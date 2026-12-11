# intervals.icu

openHammy can send your rides, and your FTP and weight, to [intervals.icu](https://intervals.icu), and keep
your Plan and your intervals.icu calendar together.
Each rider connects **their own intervals.icu account** with their own API key. openHammy does not
ship with an intervals.icu app, and nobody has to apply to intervals.icu for one.

intervals.icu is optional. Without it, every ride is still saved, shown in History and can be downloaded
as a FIT file to upload on intervals.icu by hand.

## Connect a rider

1. On intervals.icu open **Settings**, scroll to **Developer Settings** and press **Generate API Key**
   (or copy the one that is there). Free accounts have one.
2. In openHammy open **Profile › intervals.icu**, paste the key into **API key** and press **Connect**.
3. openHammy checks the key with intervals.icu. If it is accepted, the page shows
   "Connected as" and your name there, and the key is kept on your server. It is never shown again and
   never reaches the browser, and it is not in any API answer. Like Strava's tokens, it sits in plain
   text in `openhammy.sqlite` and in its backups, so treat the data folder like the key itself.

One intervals.icu account belongs to one rider. Connect each rider with their own account.

The API key is the account's own key to its data. If you stop using openHammy, **Disconnect** deletes
it from your server. intervals.icu has no call to end a key, so to make the key itself useless, generate
a new one in Developer Settings.

## What is sent

- **Rides.** A ride finished after connecting, with samples and not simulated, uploads by itself from the
  server as a FIT file (the same file as the download), named for the workout, with `device_name` openHammy
  and an `external_id` of `openhammy-<ride id>`. intervals.icu removes a second copy of the same file, so a
  ride never appears twice. Older rides have **Upload to intervals.icu** on their page, and **Retry** if
  intervals.icu refused the file. The page shows **On intervals.icu** with a link once it is there.
- **FTP and weight.** The FTP in effect is set as the **indoor FTP** of your Ride settings, and the weight
  in effect as the weight of the day you entered it, by the time zone your browser reported when you connected. They are sent when you connect and again whenever you change them,
  and not again when nothing changed. An indoor FTP you type on intervals.icu is replaced at openHammy's
  next change; openHammy is the source.

Rides, FTP and weight only go one way: nothing is read back except your name when you connect and the
answer to each upload.

## Planned workouts

Your Plan and your intervals.icu calendar go both ways, and **each side edits what it made**.

- **From openHammy to intervals.icu.** A workout you plan (or an AI app plans for you) on a day from the day
  you connected becomes an indoor workout on that day of your calendar, with its steps as a FIT workout and
  an `external_id` of `openhammy-plan-<entry id>`. Moving it in openHammy moves the event, and removing it
  deletes the event. A workout you have ridden stays on your calendar. A ride linked to its Plan entry uploads with
  `paired_event_id`, so intervals.icu shows how it matched the plan; openHammy does not link rides to entries
  yet, so for now rides upload without a pairing.
- **From intervals.icu to openHammy.** The server reads your calendar's workouts from a week back to four
  weeks ahead every 15 minutes, and when you open Plan. Each ride workout that has steps openHammy can ride
  appears in Plan marked **intervals.icu**. You can ride it, but openHammy does not move or delete it: do that
  on intervals.icu, and the change arrives at the next read. A workout you have ridden stays as it was ridden.
- **Not imported.** Workouts openHammy cannot ride (a run, a workout with no steps, or steps with a target
  it cannot ride, such as pace) are listed under **Plan** with the reason, and not imported. A workout openHammy
  cannot turn into a file is listed the same way and is sent when you change it.
- **The owner rule.** An event openHammy made is never read back as a second workout. If you edit it on
  intervals.icu, openHammy's next change to that workout overwrites your edit. If you delete it on intervals.icu,
  it stays deleted there: openHammy keeps its own entry and stops sending it.
- **Disconnecting** takes the workouts read from intervals.icu out of Plan, except ones you rode, which stay
  as your own. Events openHammy made stay on intervals.icu; after you connect again, openHammy finds them by
  their mark and updates them rather than making a second one.

The plan sync uses the same API key and needs nothing more from you. To get these workouts onto a Garmin
watch or bike computer, see [watch.md](watch.md).

## If it stops

- **intervals.icu cannot be reached or answers with an error.** The ride (or the plan sync) waits and the server tries
  again after 15 seconds, then 30, 60 and so on, up to an hour. When intervals.icu says to wait (a 429 with
  a Retry-After), the server waits at least that long.
- **intervals.icu refused the file.** The ride shows its reason and **Retry**.
- **The key stopped working** (you generated a new one, or deleted it). The connection is dropped, the
  waiting rides are held, and the ride pages say **Reconnect intervals.icu to upload**. Paste the new key
  in Profile and they go. The same goes when the key is refused while sending your FTP or weight with no ride
  waiting: Profile says to connect again, and new rides are held and go up when you do. The workouts
  already read from intervals.icu stay in Plan, and you can still ride them, until you connect again or press
  **Disconnect** beside the message. Disconnect takes them out of Plan, except ones you rode, which stay as your
  own, and ends the wait of any held rides.
- **intervals.icu refused your FTP or weight.** It is not sent again until the value changes, and the server
  log says which one and the status.

## Terms

intervals.icu's API terms (from 31 December 2026) say an app that serves several users should use OAuth
rather than collect their personal API keys. openHammy serves one household and keeps each key on that
household's own server, but intervals.icu may read that differently. If it asks for a change, the sign-in is
the only part that has to change.
