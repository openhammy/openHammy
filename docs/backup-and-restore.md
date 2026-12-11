# Back up and restore

Everything openHammy keeps is in one folder, your **data folder** (`openhammy-data` next to
`compose.yaml` unless you set `OPENHAMMY_DATA` in `.env`; the container sees it as `/data`). The one
file that matters is `openhammy.sqlite`: every rider's details, rides and samples, workouts, Plan,
collections and settings. Nothing is stored anywhere else, and nothing is stored encrypted: anyone who
can read the folder can read your riders' rides and heart rate.

There are three ways to keep a copy. They answer different questions.

| | What it is | Use it to |
|---|---|---|
| **Download everything** | A zip you save from the browser | Keep your data in files you can open, or move it somewhere that is not openHammy |
| **Keep a nightly copy** | The database, copied every night into `backups/` | Go back to how it was a few days ago |
| **The copy before an update** | The database, copied into `backups/` before an update changes it | Go back if an update goes wrong |

None of them replaces copying the data folder to another disk or another computer now and then: a
copy inside the folder does not survive that disk failing.

## Download everything

**Profile › Backups › Download everything** (on a phone, **Profile › Backups**). The server builds
one zip, `openhammy-export-<day>.zip`, and your browser saves it. It holds:

- `openhammy-export.json`: every rider's details, FTP history, workouts, Plan entries, collections
  and rides with their second-by-second samples.
- `rides/<rider>/`: every ride as a FIT activity file, named `<day>-<workout>-<first 8 letters of the id>.fit`.
- `workouts/<rider>/`: every workout of the rider's own as a FIT workout file. Another trainer app
  can read these, and so can the Library's *Import*.

A rider's heart rate is in the zip only if they said yes to saving it, and not for rides whose heart
rate they have deleted. A ride that has no samples is only in the JSON; so is a workout the FIT format
cannot hold. The zip is a way out of openHammy, not a way back in: restoring is done with a backup of
the database (below).

## Keep a nightly copy

**Profile › Backups › Keep a nightly copy** is off until you turn it on. When it is on, the server makes
one copy of the database every night at 3:00, in the time of the computer it runs on, and keeps the
newest 14. (Inside the Docker container that time is UTC. To use your own, add a line such as
`TZ: Europe/Berlin` under `environment:` of the `openhammy` service in `compose.yaml` and run
`docker compose up -d` again.)

```
openhammy-data/backups/openhammy-2026-11-08.sqlite
openhammy-data/backups/openhammy-2026-11-09.sqlite
…
```

Each file is a complete, consistent database (made with SQLite's `VACUUM INTO`, so it is safe while
you ride). If the computer was off at 3:00, the copy is made when it is next running. Turning the
switch on does not copy at once: the first copy is that night's. **Last copy** shows when the
latest one was made; if a try fails, it says so, the server tries again within the hour, and
`docker compose logs openhammy` says why (a full disk is the usual reason).

A copy holds the Strava app's client secret, each rider's Strava tokens and each rider's intervals.icu API key, as the database does.
Treat the `backups/` folder like the database itself.

## The copy before an update

When a new version of openHammy changes how the database is laid out, the server first copies the
database to `backups/openhammy-before-<step>-<day>.sqlite`. This happens whether or not the nightly
copy is on, only when there is data to protect, and only when a change is about to run. These copies
are never deleted for you; remove the ones you no longer need.

## Restore a backup

You need the computer that runs openHammy. Run the commands from the `docker` folder.

1. **Stop openHammy**, so nothing writes to the database while you replace it:

   ```sh
   docker compose stop openhammy
   ```

2. **Keep what is there**, in case you chose the wrong copy:

   ```sh
   cd openhammy-data
   mkdir -p before-restore
   mv openhammy.sqlite openhammy.sqlite-wal openhammy.sqlite-shm before-restore/ 2>/dev/null
   ```

   The `-wal` and `-shm` files may not exist; that is fine. They must not stay: they belong to the
   database you are replacing, and SQLite would apply them to the restored one.

3. **Copy the backup over `openhammy.sqlite`**:

   ```sh
   cp backups/openhammy-2026-11-08.sqlite openhammy.sqlite
   ```

   Docker gives the file to the right owner when openHammy starts.

4. **Start openHammy**:

   ```sh
   cd ..
   docker compose start openhammy
   ```

Open it and check your riders and your latest ride. Everything you did after the copy was made is
gone. A backup made by an older version is brought up to date when openHammy starts (and, as always, a
copy is kept first). Do not restore a backup made by a newer version into an older one: update first.

Signed-in browsers stay signed in only if the backup contains their session: after a restore from an
older copy some devices may ask for the household password again.

When you are happy, delete `openhammy-data/before-restore`.

### Moving to another computer

Stop openHammy on the old computer, copy the whole data folder (it includes `tailscale/`, which keeps
the address) and start openHammy on the new one with the same `compose.yaml` and `.env`. To move only
the data, copy `openhammy.sqlite` as in the steps above into a fresh data folder.

## If the database is damaged

If openHammy will not start and its log talks about a "malformed" or "corrupt" database, restore the
newest nightly copy as above. If there is none, the zip from *Download everything* still has your
files.
