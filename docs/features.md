# Features

What exists in openHammy today, in full. The [README](../README.md#a-look-around) shows most of it in
pictures; [the demo](demo.md) lets you click through it.

The server keeps the household's data in one SQLite file in its data folder and serves the web client,
which syncs with it.

## Library and workouts

- **Library.** The curated workouts and collections, and an editor for your own workouts with a profile
  chart.
- **Add step** asks for the length and the zone (seven zone keys, a fine-tune value you can type in % of FTP
  or watts). **Select** picks several steps to set together, and one **Undo** puts them back.
- **FIT files.** Any workout can be exported as a FIT workout file, and a FIT workout file can be imported
  as one of your own.
- **Your own collections.** Put workouts together for a goal (*Add to collection* on any workout), reorder
  and edit them, and add the whole collection to your Plan.

## Plan and History

- **Plan.** Week and month views, adding workouts and collections (curated or your own) to days, planned
  load. A planned workout you ride is marked done once the ride reaches the server.
- **History.** Rides with a power chart, details and weekly training load. A ride exported as a FIT file
  names openHammy and its version as its source.

## The ride screen

- It keeps the screen on, and with a heart rate strap draws the live heart rate as a line over the
  workout's profile, with its average and highest reading.
- **Riding** (Phase 2, in progress): a smart trainer in ERG mode, heart rate and cadence over Web
  Bluetooth. The ride screens are in. A finished ride is saved in the browser, uploaded to your server as
  soon as it answers (a ride finished while the server is out of reach waits, and survives a reload), and
  shows in History on every device; deleting it there deletes it on the server.
- The built-in FTP tests can be ridden from the Library (the Ramp Test even before you know your FTP):
  afterwards Completion suggests an FTP, and you accept or dismiss it. Accepting adds a dated FTP entry;
  your answer is kept in your account, so the suggestion is not offered again on another device.
- **Free ride** (Today and the Library): ride with no plan and no FTP until you press End. You set the
  resistance with virtual gears: "Gear n of 24" with the − and + buttons, the left and right arrow keys
  or Page Up and Page Down. The gears are Zwift's 24 ratios when the trainer reports speed and cadence,
  and plain road steepness when it does not. A resistance-only trainer maps the gears onto its levels. A
  trainer openHammy can only read starts the ride with no gears, and tells you to use the bike's own.
  The ride is saved as a finished "Free ride", with its power drawn as a line.
  A Zwift Click, Play or Ride can shift too: pair it in "Ready to ride?" beside the trainer. The left
  hood (or the Click's minus) shifts easier, the right hood (or plus) harder, one gear per press. It is
  optional and works without the Zwift app or an account, but a controller on firmware 1.3 or newer needs
  the Zwift app to connect it about once a day. Losing the controller never stops a ride.
- **Free ride blocks** in a workout: in the editor, Add step › Free ride, or the Free ride switch on a
  steady step (also for several selected steps). While a block runs the trainer leaves ERG and you set
  the resistance with the same virtual gears; the block's target is only an aim, counted in the planned
  TSS and IF, and charts draw it hatched. Entering a block keeps your current gear; leaving it brings
  back ERG through the idle floor and the start ramp. A FIT export writes the block with an open target.
  The AI tools take `"free": true` on a steady step.
- Riding is new: a full workout has been ridden on a real trainer in Chrome on a Mac, and other browsers
  and trainers are not confirmed yet. See [devices.md](devices.md) for which browsers can ride, and
  [bluetooth.md](bluetooth.md) if a trainer does not connect.

## The household

- **Household login.** One household password, created on the first visit and entered once per device
  (sessions last a year); there is no setting that turns it off.
- **Profiles.** "Who's riding?", with up to eight riders, each with FTP and power zones, weight, goals,
  units and heart rate consent.

## Connections

- **Strava, with an app of your own.** Connect each rider to Strava through an app you create on your own
  Strava account (a Strava subscription is needed to create one). Rides upload from the server, with a
  note of what is waiting; see [strava.md](strava.md).
- **intervals.icu, with your own account.** Each rider pastes their own intervals.icu API key. Rides upload
  from the server like Strava's, the rider's FTP and weight are sent too, and planned workouts go both ways
  between Plan and the intervals.icu calendar, each side editing what it made; see [intervals.md](intervals.md). Planned workouts can reach a Garmin
  watch or bike computer through intervals.icu, or as a FIT file from Plan's **Export as FIT**; see
  [watch.md](watch.md).
- **Connect your own AI.** *Profile › Settings › AI connection* makes access tokens for AI apps on your own
  computer (Claude Code, Codex, Cursor, VS Code, Kimi Code, LM Studio and others), which can then read your
  rides (down to their samples), plan and workouts through an MCP server, add workouts, plan entries and
  collections (marked AI), change or remove only what it added itself (each change can be undone), and
  suggest an FTP that changes only if you accept it. Your own subscription pays for the AI; openHammy never
  calls one. See [ai.md](ai.md).

## Your data and the app itself

- **Your data is yours.** *Profile › Backups* has *Download everything*: one zip with your rides as FIT
  files, your own workouts as FIT workout files and a JSON file with the rest. An optional nightly copy of
  the database (off until you turn it on) keeps the last 14 in the data folder, and a copy is made before
  any update changes the database. To put one back, see [backup-and-restore.md](backup-and-restore.md).
- **An update notice.** Once a day the server asks GitHub whether a newer release exists, and Profile says
  so. You can turn the check off there; it is the only call openHammy makes besides Strava and intervals.icu, which
  you connect yourself.
- **Settings of this device, and About.** *Keep screen awake* is on unless you turn it off, and asks the
  browser's Screen Wake Lock for the screen while openHammy is open. *About openHammy* shows the version,
  the licence and support links, and the licences of the libraries openHammy is built with.
- **Installable.** A web app manifest and a service worker keep the app shell available offline.
- **One command to run.** `./start.sh` (or `docker compose up -d`) starts the server and, if you want
  access from other devices, a Tailscale container that provides the HTTPS address. The script prints that
  address and a QR code of it.

The order things are being built in is the [roadmap](../README.md#roadmap).
