# Install openHammy

You run openHammy on one computer at home, with Docker. It keeps everything in one folder. There are
two equal ways to use it, and you can start with the first and add the second any time:

1. **On this computer only** ([step 2](#2-use-it-on-this-computer)): no Tailscale, no account, no
   network setup. You ride in Chrome or Edge on the computer that hosts openHammy, with a Bluetooth
   trainer, and add it as an app from the browser. It cannot do three things: other devices cannot
   reach it, Safari has no Web Bluetooth, and the computer must be awake.
2. **Also on phones, tablets and other computers** ([step 3](#3-optional-other-devices-tailscale)):
   add Tailscale, which gives openHammy an HTTPS address that your devices can open from anywhere (a
   free account and a few clicks in its admin console), or use your own HTTPS ([https.md](https.md)).

It takes about half an hour the first time, most of it waiting for downloads.

Other ways in: an AI agent doing it for you ([Install with an AI agent](#install-with-an-ai-agent)), a
Windows PC ([On Windows](#on-windows)), and the phone steps in order on one page ([phone.md](phone.md)).

What you need:

- **A computer that stays on** while anyone rides or plans: a Mac, a Linux box, a Raspberry Pi 4 or 5,
  or a NAS that runs Docker. Both Intel/AMD and ARM (64-bit) work. openHammy needs about 100 MB of memory.
  [hosts.md](hosts.md) has the details.
- **Docker** with Compose, and **git**.
- **A Tailscale account**, only if you want other devices (step 3). The free Personal plan is enough
  (up to 6 users, unlimited devices). Each phone or computer that opens openHammy that way needs the
  Tailscale app.

On a Mac, read [On a Mac](#on-a-mac) first.

> **Until the first release.** openHammy has no released image yet, so there is nothing for Docker to
> download. Wherever this guide says `./start.sh`, type `./start.sh --build` instead: it builds the image
> from the files you downloaded, which takes a few minutes the first time: it also downloads Node's base
> image and the npm packages, so allow a good connection. (Without the script, the
> command is `docker compose -f compose.yaml -f compose.build.yaml up -d --build`.) Building needs Docker's
> BuildKit (the `buildx` plugin): Docker Desktop and OrbStack have it; with Colima, or on Linux, see
> [Building from source needs buildx](#building-from-source-needs-buildx). To update, the same way:
> `git pull`, then `./start.sh --build`; skip `docker compose pull` (see [Update](#update)). These notes
> disappear with the first release.

## One-command install

The shortest way to install openHammy on macOS, Linux, or Windows (inside WSL2 Ubuntu or Git Bash;
a native PowerShell installer is not built yet) is:

```sh
curl -fsSL https://raw.githubusercontent.com/openhammy/openHammy/main/install.sh | sh
```

The installer checks `docker`, Compose (and `docker-compose`), and `buildx` (until a public release
image exists). It asks where to install (`~/openhammy` by default), whether to use openHammy on this
computer only (no account, no keys) or also on phones via Tailscale, and which port to use (`8080`
by default). Interactive prompts read from `/dev/tty`, so piping into `sh` works; any Tailscale auth
key is typed hidden (`stty -echo`) and written atomically to `docker/.env` with mode `0600`.

To update later, keeping `.env` and `openhammy-data/`:

```sh
curl -fsSL https://raw.githubusercontent.com/openhammy/openHammy/main/install.sh | sh -s -- --update
```

To let an AI coding agent run the install for you, see [Install with an AI agent](#install-with-an-ai-agent).
If you prefer to run each step yourself, continue with step 1 below.

## 1. Get the files

```sh
git clone https://github.com/openhammy/openHammy.git
cd openHammy/docker
cp .env.example .env
```

The repository is public, so `git clone` needs no GitHub sign-in.

Run every `docker compose` command below, and `./start.sh`, from this `docker` folder. Your data will
live in `docker/openhammy-data`, inside the clone. To keep it somewhere else, set `OPENHAMMY_DATA` in
`.env`.

## 2. Use it on this computer

```sh
./start.sh
```

(Until the first release: `./start.sh --build`.)

The script runs `docker compose up -d`, waits until openHammy answers and prints where to open it. The
first time, it downloads openHammy's image (about 65 MB) and Tailscale's, which takes a minute or two
(with `--build`, it builds the image instead; see the note above).
With no Tailscale key, it ends with `openHammy is running at http://127.0.0.1:8080`: open that in a
browser on the same computer. This is a complete setup, not a trial: you can stop here.

`./start.sh` is a convenience. You can run `docker compose up -d` yourself, which starts the same
containers and prints nothing about where to open them. The script also tells you in plain words what is
wrong when it can see it: Tailscale not signed in, a folder Docker's Linux machine cannot see (Colima), or
a folder written with other capital letters than the disk has. It needs nothing beyond Docker on the
computer. When the folder is a git clone, it also asks the clone's own remote whether there is a newer
version of these files (a `git fetch` of a few seconds at most) and only tells you; see [Update](#update).

1. Choose the **household password**. Everyone in the household signs in with it, once per device.
   There is no email and no way to turn it off. Do this before you share any address: the first person
   to open a new openHammy sets the password.
2. Add the first rider.
3. To ride, use Chrome or Edge on this computer and connect your trainer over Bluetooth
   ([bluetooth.md](bluetooth.md)). `http://127.0.0.1` counts as a secure address, so Web Bluetooth and
   the service worker work without HTTPS. To add it as an app, use the install icon at the right end of
   the address bar.

What this way cannot do: no other device can reach it (the port is open on this computer only), Safari
has no Web Bluetooth, and the computer has to be awake while you use it. For other devices, go on to
step 3.

To check that everything is running, `docker compose ps` should list `openhammy` as `healthy` (it can take
about 30 seconds to say so), and `curl http://127.0.0.1:8080/api/health` should print `{"ok":true}`. Use the
port the script printed if it is not 8080.

While you have no Tailscale key, the Tailscale container does not start Tailscale at all: it only holds
the network for the app, and its log (`docker compose logs tailscale`) says so. This is why this step needs
no account, and only this computer can reach openHammy, because the port is published on
`127.0.0.1` and nowhere else. Apart from an optional once-a-day check for a new release on GitHub (Profile › Updates turns it off), nothing in openHammy contacts anyone.

### Only openHammy, no Tailscale container

The setup above also starts a Tailscale container, which does nothing without a key: it only holds the
network for the app. If you want just openHammy on this computer, one container and nothing from Tailscale
(no second image to download, nothing but `openhammy` in `docker compose ps`), use `compose.local.yaml`.
If the setup above is running, stop it first with `docker compose down`. Then put this line in `.env` (it
is in `.env.example`, commented out) and start it as before:

```
COMPOSE_FILE=compose.local.yaml
```

```sh
./start.sh          # until the first release: ./start.sh --build
```

Everything else in this guide stays the same: the address is `http://127.0.0.1:8080`, `docker compose ps`,
`docker compose exec openhammy openhammy reset-password`, the update and the backup work as written,
because Docker Compose reads `COMPOSE_FILE` from `.env` too. Without `./start.sh`, make the data folder
yourself first, as you, so the app can write to it, then start it:

```sh
mkdir -p openhammy-data
docker compose -f compose.local.yaml -f compose.build.yaml up -d --build   # until the first release
docker compose -f compose.local.yaml up -d                                 # once there is one
```

On Linux, if `id -u` prints a number other than 1000, set `OPENHAMMY_UID` and `OPENHAMMY_GID` in `.env`
to what `id -u` and `id -g` print (a Mac needs nothing). This setup is for this computer only: for a
phone, run `docker compose down`, take the line out of `.env`, and go on to step 3. Your data folder is
the same in both, so nothing is lost by switching.

### Port 8080 is already in use

If port 8080 is already in use on this computer, add `OPENHAMMY_PORT=8081` to `.env` and run `./start.sh`
again; open `http://127.0.0.1:8081` instead. Docker does not always report the clash (with Colima it
prints nothing and the port just answers as the other program); `./start.sh` checks that openHammy answers at
the address and stops with this advice if it does not. Without the script, `curl` the health address from
step 2 to check. (Do not edit the `ports` line in `compose.yaml`: `git pull`
refuses to update a file you changed. `.env` is yours and is never touched by an update.)

## 3. Optional: other devices (Tailscale)

> **Last checked: 22 November 2026**, against Tailscale's own pages
> ([enabling HTTPS](https://tailscale.com/kb/1153/enabling-https),
> [auth keys](https://tailscale.com/kb/1085/auth-keys),
> [key expiry](https://tailscale.com/kb/1028/key-expiry)). The admin console itself was not opened for that
> check. Tailscale renames buttons now and then; if one below is not where it says, those pages show the
> current names, and a pull request that fixes this page is welcome.

Only do this if you want to open openHammy on phones, tablets or other computers. Skip it to use
openHammy on this computer alone. Another device cannot reach `127.0.0.1` on the computer, and a plain
`http://` address on your home network is not enough: browsers only install a web app, keep it working offline and allow Bluetooth on an HTTPS
address. Tailscale gives openHammy a real HTTPS address that works at home and away, and only for the
devices you have signed in to your Tailscale account.

If you would rather not use Tailscale, the other way is your own HTTPS certificate on your home network.
It is harder and every device must be set up to trust it: see [https.md](https.md).

**a. Install Tailscale on your devices.** Make an account at <https://login.tailscale.com>, then install
the Tailscale app on your phone and on each computer you want to use, and sign in to the same account.
Leave it switched on.

**b. Turn on two settings, once.** In the [admin console](https://login.tailscale.com/admin/dns), on the
**DNS** page:

- make sure **MagicDNS** is on;
- under **HTTPS Certificates**, press **Enable HTTPS**.

Tailscale's own page about this is <https://tailscale.com/kb/1153/enabling-https>, which also has you
acknowledge what comes next. Know what it means: the
full name of a machine with an HTTPS certificate, here `openhammy.<your-tailnet>.ts.net`, is written to
the public certificate-transparency logs, so that name becomes publicly visible. Only the name does:
the address can still be opened only from devices on your tailnet, and nothing is exposed to the internet.

**c. Make a key.** In the admin console, open the **Keys** page (under Settings) and press **Generate auth
key**. Leave **Reusable** and **Ephemeral** off (an ephemeral machine is deleted when it goes offline),
keep the default expiry, and copy the key. (If your tailnet asks for device approval, switch
**Pre-approved** on too, or approve the machine yourself on the Machines page afterwards.) Put it in `.env`, in the `docker` folder:

```
TS_AUTHKEY=tskey-auth-...
```

The key is used once, the first time the container starts, to sign the machine in. Leave the line in
`.env` afterwards: Tailscale only starts while it is set, and once the machine is signed in the key is not
sent again.

**d. Start it again.**

```sh
./start.sh
```

This time the script waits for Tailscale to sign in, then prints the address and a QR code of it (see e).
After a minute a machine called **openhammy** appears on the **Machines** page of the admin console.
Open its menu (**...**) and choose **Disable Key Expiry**. Without this, the machine signs itself out
after the key's expiry date, usually 180 days, and the address stops working until you sign it in again.

**On a phone,** [phone.md](phone.md) has the rest in order for an iPhone and for Android.

**e. Open the address.** The script printed it as `openHammy is running at https://openhammy.<your-tailnet>.ts.net`,
with a QR code under it: scan the code with the phone's camera (Tailscale switched on in the phone) to open it. The
address is the machine's full name, which the admin console shows too (and `docker compose logs tailscale`).
Run `./start.sh` again any time to see it again. The first visit can take up to half a minute while
Tailscale gets the certificate. Sign in with your household password.

**f. Tell openHammy its own address.** Put the address from step e in `.env`, in the `docker` folder:

```
OPENHAMMY_ORIGIN=https://openhammy.<your-tailnet>.ts.net
```

Then run `./start.sh` (or `docker compose up -d`) again; the script reminds you of this line while it is
missing. openHammy only accepts changes (signing in, saving a workout) that
come from its own pages, and it has to know its own address to tell: it does not believe the address
that Tailscale passes on, because anyone on your tailnet could forge that. Current browsers prove where
a request comes from by themselves, so everything seems to work without this line. A browser from before
2023 (iOS before 16.4, some in-app browsers) does not, and it cannot even sign in until the line is set.
Strava needs the line too: it is the address Strava sends a rider's browser back to ([strava.md](strava.md)).
It is safe to set: only requests that name exactly this address are added, nothing else is let in.
Write the address as it is in the address bar, with `https://` and without a path.

To check it, this prints `401` (wrong password, as it should be) and not `403` (change `8080` to your port if you set `OPENHAMMY_PORT`):

```sh
curl -s -o /dev/null -w '%{http_code}\n' -X POST http://127.0.0.1:8080/api/auth/sign-in \
  -H 'Content-Type: application/json' -H 'Origin: https://openhammy.<your-tailnet>.ts.net' \
  -d '{"password":"wrong password"}'
```

Use the `https://` address. The app's own port is also reachable on your tailnet as
`http://openhammy:8080`, without HTTPS. It asks for the same password, but a browser cannot stay signed
in there, because the sign-in cookie is only sent over HTTPS. Behind Tailscale openHammy cannot tell your
devices apart, so the sign-in limit (5 tries a minute) is shared: a few wrong passwords on one phone make
the others wait a minute too.

If you already run Tailscale on this computer and do not want a second machine, see
[If Tailscale is already on this computer](#if-tailscale-is-already-on-this-computer). The script
can print the command for you: `./start.sh --tailscale` prints the `tailscale serve` command for your computer
and the address you would get (and `./start.sh` alone tells you only when it already serves openHammy).

## 4. Put it on the home screen

On the computer that hosts openHammy, use the install icon in Chrome or Edge's address bar at
`http://127.0.0.1:8080`. On other devices, open the `https://openhammy...ts.net` address on the device, with Tailscale switched on:

- **iPhone or iPad (Safari):** Share button, then **Add to Home Screen**.
- **Android (Chrome):** the **⋮** menu, then **Install app** (or **Add to Home screen**).
- **Computer (Chrome or Edge):** the install icon at the right end of the address bar, or just keep it as
  a bookmark.

The app opens full screen. It keeps the app itself available offline; your data still comes from the
computer at home. Everyone signs in once on each device.

A note for iPhone and iPad: a home-screen shortcut cannot use Bluetooth. To ride, open the same address
in the Bluefy browser. [ios.md](ios.md) has the steps, and [phone.md](phone.md) puts the whole phone way
in order.

## Update

Which command you use depends on how you run the image.

**You built it yourself** (you started it with `./start.sh --build`, which is everyone until the first
release):

```sh
cd openHammy
git pull
cd docker
./start.sh --build
```

**Do not run `docker compose pull`** there. It asks GitHub for an image that has not been published yet
(and that you do not use), and stops with `denied`. If you have seen that word, this is why: skip the
command. (If you also run Tailscale's container and want its newest image, `docker compose pull
tailscale` pulls only that one and leaves your own build alone.)

**You run the released image** (plain `./start.sh`; possible once the first release is out):

```sh
cd openHammy
git pull
cd docker
docker compose pull
./start.sh
```

`git pull` brings the newest `start.sh`, `compose.yaml` and documentation (`docker compose pull` only
updates the image, not these files). `docker compose pull` downloads the newest release, and `./start.sh`
restarts openHammy with it and prints the address again (`docker compose up -d` alone does the same
without the address). Your data stays in its folder, and the
database is brought up to date on start (if that changes it, a copy is kept in `backups/` first).
Profile tells you when a new release is out. Read the release notes first (they say if anything needs
doing by hand). [update.md](update.md) covers following one release, going back, and a change to the
compose files.

## Forgot the password

There is no email reset. Whoever can run commands on the computer can choose a new password:

```sh
docker compose exec openhammy openhammy reset-password
```

It asks for the new password twice, then signs every device out. Each one signs in again with the new
password. The server can keep running.

## Back up your data

Everything the household owns is in the data folder (`docker/openhammy-data`, or wherever
`OPENHAMMY_DATA` points; `openhammy-data` in the repository folder if you used the `docker run` command
under [If Tailscale is already on this computer](#if-tailscale-is-already-on-this-computer)): the database, and the Tailscale machine's identity. It includes every
rider's rides and heart rate, and it is not encrypted, so keep copies somewhere private.

Do not copy the folder while openHammy is running: a database that is being written can give you a
broken copy. Stop it, copy the folder, start it again:

```sh
docker compose stop
sudo cp -a openhammy-data /somewhere/safe/openhammy-data-copy   # on a Mac, plain cp -a is enough
docker compose start
```

On Linux the copy needs `sudo` (on a Mac it does not): the Tailscale identity belongs to root and the rest to user 1000, and
some of it only they can read. `cp -a` also keeps those owners, so the copy works when you put it back.

To restore, stop openHammy, put the copy back in place of the folder (`sudo cp -a` again), and start it.
The nightly copy, *Download everything* and restoring a single database copy are in
[backup-and-restore.md](backup-and-restore.md).

## If Tailscale is already on this computer

If this computer is already on your tailnet, you can skip the Tailscale container and let the Tailscale
you have serve openHammy. You get `https://<this-computer>.<your-tailnet>.ts.net`. Do the settings in
step 3b, then, from the repository folder:

```sh
mkdir -p openhammy-data   # in the repository folder, not in docker/
docker run -d --name openhammy --restart unless-stopped \
  --user "$(id -u):$(id -g)" \
  -p 127.0.0.1:8080:8080 \
  -v "$PWD/openhammy-data:/data" \
  -e OPENHAMMY_ORIGIN=https://<this-computer>.<your-tailnet>.ts.net \
  -e OPENHAMMY_TRUSTED_PROXIES= \
  ghcr.io/openhammy/openhammy:1
tailscale serve --bg 8080
```

Tailscale keeps one Serve setting for this computer's HTTPS address, and `serve --bg` replaces what it
points at now. If you already serve something else there, run `tailscale serve status` first to see it.

**On a Mac with the Tailscale app, `tailscale` is not a command you can type**: the app keeps it inside
itself, and the shell answers "command not found". Write the whole path instead:

```sh
/Applications/Tailscale.app/Contents/MacOS/Tailscale serve --bg 8080
/Applications/Tailscale.app/Contents/MacOS/Tailscale serve status
```

or give it a short name once, in the terminal you use (add the line to `~/.zshrc` to keep it):

```sh
alias tailscale=/Applications/Tailscale.app/Contents/MacOS/Tailscale
```

(That is the command line of the app that is already on your Mac. Homebrew's separate `tailscale` package is
a different program that would run a second Tailscale: do not install it for this.) `./start.sh --tailscale`
prints the right `serve` command for your computer, with the whole path where it is needed.

`OPENHAMMY_ORIGIN` is the HTTPS address the browsers use. Without it the server does not know its own
address and refuses changes from browsers that do not send `Sec-Fetch-Site` (see step 3f).
`OPENHAMMY_TRUSTED_PROXIES=` (empty) makes it believe no
forwarded headers, as in the compose setup, so here too the household shares one sign-in limit.
Update with `docker pull ghcr.io/openhammy/openhammy:1`, then remove the container (`docker rm -f openhammy`) and run the same command again ([update.md](update.md)). Run `tailscale serve status` (on a Mac: with the whole path, as above) to see the address.

Until the first release there is no `ghcr.io/openhammy/openhammy:1` to pull: build the image from the clone
instead (`docker build -f docker/Dockerfile -t ghcr.io/openhammy/openhammy:1 .` from the repository folder,
which needs buildx, see [Building from source needs buildx](#building-from-source-needs-buildx)), and then
run the same `docker run` command.

## Install with an AI agent

For an AI coding agent (Claude Code, Codex, Cursor and others) that has been told "install openHammy for
me", and for the person who told it. [AGENTS.md](../AGENTS.md) is for agents that change the code; this is for
agents that set it up. ([ai.md](ai.md) is something else: it connects your AI to a running openHammy.)

### Copyable prompt

Paste this prompt into your agent on the computer that will host openHammy:

```text
Install openHammy on this computer using its official installer.

Before changing anything:
1. Check whether docker, docker compose (or docker-compose), and docker buildx (if needed) are installed and running, and run `docker ps -a`.
2. If an openHammy container or server is already running (check ports 8080 and 8081), stop and ask me before touching it.
3. Ask me only whether I want "this computer only" (default, no accounts or keys) or "also on phones via Tailscale", and where to install it (default ~/openhammy; keep it inside my home folder on a Mac).

If Docker is missing or stopped, stop and give me the exact step to install or start it on my OS. Do not run sudo without asking.

Install command (this computer only, non-interactive):
curl -fsSL https://raw.githubusercontent.com/openhammy/openHammy/main/install.sh | sh -s -- --non-interactive --mode local --dir "$HOME/openhammy"

If I chose Tailscale:
- Do not ask me to paste any Tailscale auth key into this chat, and never put a key on a command line.
- Create or point me to ~/openhammy/docker/.env (chmod 600), tell me to add TS_AUTHKEY=... myself after turning on MagicDNS and HTTPS Certificates in Tailscale, and wait for me to say done.
- Then run the installer with `--non-interactive --mode tailscale --dir "$HOME/openhammy"`, and remind me to click Disable Key Expiry on the Machines page.

Rules:
- Never set, guess, or invent the household password, and never run reset-password.
- Never expose openHammy to the public internet (no port forwarding, no Tailscale Funnel).
- If port 8080 is busy, pick a free port and pass `--port <port>` (never stop the other program).

When finished, verify `curl -fsSL http://127.0.0.1:<port>/api/health` returns `{"ok":true}` and `docker compose ps` shows openhammy healthy, then tell me:
- the address to open first so I can choose the household password,
- where my data lives (~/openhammy/docker/openhammy-data) to back up,
- how to stop it (`docker compose stop`) and update it (`curl -fsSL https://raw.githubusercontent.com/openhammy/openHammy/main/install.sh | sh -s -- --update`).
```

**Ask before you start.** Two setups are possible and only the person can choose:

1. **On this computer only.** Docker, nothing else, no account anywhere. Ride in Chrome or Edge on the
   computer that hosts it.
2. **Also on phones and other computers.** Adds Tailscale: a free account, two clicks in its admin
   console, a key. Only do this if the person says so; every part of it that needs an account is theirs.

If they do not say, do the first (it can be extended to the second later) and say so. Also ask where to
put it (the clone and its `openhammy-data` folder; on a Mac, inside the home folder, see
[On a Mac](#on-a-mac)), and look first at what Docker already runs (`docker ps -a`): do not stop, change or
rebuild anything that is not openHammy's own new containers, and if an openHammy is there already, ask.

**What only a person can do.** Stop and hand over at each of these, and wait:

- Installing Docker on a Mac or a Windows PC (it is a download and an installer), and starting it. On Linux,
  `docker` and `git` come from the system's package manager and may need `sudo`.
- Creating the **Tailscale account**, installing the Tailscale app on their devices, and in the admin
  console turning on MagicDNS and **Enable HTTPS** and making the key (step 3 below). The key is a secret:
  do not ask for it in the chat. Have them put it in `docker/.env` as `TS_AUTHKEY=` themselves, then go on.
  They also press **Disable Key Expiry** on the Machines page afterwards.
- **Choosing the household password.** The first person to open a new openHammy sets it, in the browser.
  Do not set it for them (the API can do it, and that is exactly why you should not), do not invent one,
  and do not run `reset-password`. Give them the address as soon as it runs, and tell them to open it first.

**The commands** (Linux or Mac; on Windows see [On Windows](#on-windows)):

```sh
git clone https://github.com/openhammy/openHammy.git
cd openHammy/docker
cp .env.example .env
# Only if they chose "this computer only" and want the one-container setup (see "Only openHammy"):
echo 'COMPOSE_FILE=compose.local.yaml' >> .env
./start.sh --build --quiet     # until the first release. Afterwards: ./start.sh --quiet
```

`--quiet` hides Docker's progress (it is printed if something fails) so the output is the one line you
need. It runs for a few minutes the first time, while it builds the image. Run `./start.sh --help` for the
options. If port 8080 is taken, add `OPENHAMMY_PORT=8081` (or another free port) to `.env` and run it again.
Never edit `compose.yaml`; settings go in `.env`.

**Check that it works.** All three should hold:

```sh
# 1. The script exits with 0 and its last line is the address:
#      openHammy is running at http://127.0.0.1:8080
# 2. The server answers:
curl -s http://127.0.0.1:8080/api/health        # {"ok":true}
# 3. Docker agrees (it can take up to a minute to say healthy):
docker compose ps                                # openhammy ... healthy
```

Use the port the script printed, if it is not 8080. A non-zero exit and a message on standard error say what
went wrong, with the fix; the usual ones are Docker not running, Docker's `buildx` plugin missing on a Mac with
Colima, and a clone outside the home folder with Colima (both in [On a Mac](#on-a-mac)).

**Then tell the person** the address, that they should open it in Chrome or Edge on this computer and
choose the household password, add the first rider, and that everything they own is in the
`openhammy-data` folder inside `docker/` (back it up, [Back up your data](#back-up-your-data)). Mention
how to stop it (`docker compose stop`, in the `docker` folder) and to update it ([Update](#update)). Do not
expose it to the internet (no port forwarding, no Tailscale Funnel).

## On a Mac

Docker needs a small Linux machine on a Mac. Pick one:

- **Docker Desktop:** free for personal use. Install it from docker.com, start it, and let it start at login.
- **OrbStack:** a lighter alternative, <https://orbstack.dev>. Install it and start it.
- **Colima:** free and open source, from the command line:

  ```sh
  brew install colima docker docker-compose
  colima start
  ```

  (If you will build the image from source with `./start.sh --build`, also run `brew install docker-buildx`;
  see [Building from source needs buildx](#building-from-source-needs-buildx).)

  Homebrew installs the Compose plugin, but the Docker command does not look in its folder, so
  `docker compose up -d` fails with "unknown shorthand flag: d" (or "unknown command"). Tell Docker where
  the plugin is: add this line to `~/.docker/config.json`, inside the outer braces (create the file with
  `{ ... }` around it if it does not exist), then try again:

  ```json
  "cliPluginsExtraDirs": ["/opt/homebrew/lib/docker/cli-plugins"]
  ```

  The file usually has other entries already (Colima adds `"currentContext": "colima"`), so put a comma
  between the new line and the entry before it. Without the comma Docker cannot read the file at all. A
  finished file looks like this:

  ```json
  {
    "currentContext": "colima",
    "cliPluginsExtraDirs": ["/opt/homebrew/lib/docker/cli-plugins"]
  }
  ```

  `brew install docker-compose` prints the same hint. If you would rather not edit the file, the
  separate `docker-compose` command does the same job: type `docker-compose up -d` wherever this guide
  says `docker compose up -d`. Run `brew services start colima` to bring Colima back after a restart.

Three things are specific to a Mac:

- **Keep the clone inside your home folder.** Colima and Docker Desktop share it with the Linux machine by
  default, and a data folder somewhere else may silently end up inside the machine instead of on your disk.
  Colima shares nothing but your home folder, so a clone on another disk (for example under `/Volumes/...`)
  is the usual trap: `serve.json` and `openhammy-data` turn into empty folders inside the machine, and
  nothing is saved on the Mac. If you want the clone elsewhere, share that folder with Colima, then start
  openHammy again:

  ```sh
  colima stop
  colima start --mount $HOME:w --mount /Volumes/MyDisk/dev:w
  ```

  Use your own folder in place of `/Volumes/MyDisk/dev`. Keep `--mount $HOME:w` in the command: `--mount`
  replaces Colima's default list of shared folders, so without it your home folder stops being shared.
  Paths are case-sensitive inside Colima: spell the folder exactly as macOS shows it (for example
  `/Volumes/MyDisk`, not `/volumes/mydisk`). If an earlier try left an empty `serve.json` or
  `openhammy-data` folder in the clone, delete it before you start again.
- **The Mac has to be awake.** While it sleeps, openHammy cannot be reached. In System Settings, under
  Energy (or Battery), allow it to stay awake when the display is off. A Mac that is also your everyday
  laptop is fine for trying it out; a Mac mini or a Raspberry Pi is better for good.
- **Chrome on this Mac needs no Tailscale** for step 2: `127.0.0.1` counts as a secure address.

## On Windows

> **Not yet confirmed on Windows.** These steps are written from how the pieces work, and nobody has
> followed them on a Windows PC yet. They are kept simple on purpose. If one fails, or you find what is
> missing, please say so in [Discussions](https://github.com/openhammy/openHammy/discussions/categories/q-a).

openHammy runs in Docker, which on Windows is **Docker Desktop**. `./start.sh` is a script for a Unix shell
and does not run in PowerShell or the Command Prompt, so pick one of these:

**a. WSL2 (the most reliable).** Windows' built-in Linux.

1. In PowerShell as administrator: `wsl --install`, restart, and finish setting up Ubuntu.
2. Install [Docker Desktop](https://docs.docker.com/desktop/setup/install/windows-install/) with its WSL 2
   engine, and in its settings (Resources, WSL integration) switch it on for Ubuntu.
3. In the Ubuntu terminal, work inside the Linux home folder (`cd ~`), not under `/mnt/c`, and follow the
   normal steps: `git clone ...`, `cd openHammy/docker`, `cp .env.example .env`, `./start.sh --build`.
4. Open `http://127.0.0.1:8080` in Chrome or Edge on Windows. `127.0.0.1` counts as secure, so Bluetooth
   works there, and Windows reaches what Docker Desktop publishes.

**b. Git Bash** (comes with [Git for Windows](https://git-scm.com/download/win)), with Docker Desktop running.
Open Git Bash, and type the same four commands as above (`./start.sh --build` included). It works only if
`docker` runs inside Git Bash too (`docker compose version` prints a version).

**c. Type the Docker commands yourself in PowerShell**, without `start.sh` (this skips its checks and its
messages, and you open the address yourself):

```powershell
git clone https://github.com/openhammy/openHammy.git
cd openHammy\docker
copy .env.example .env
docker compose -f compose.yaml -f compose.build.yaml up -d --build
docker compose ps
```

(Until the first release the build file is needed; afterwards `docker compose up -d` is all.) For the
one-container setup, use `compose.local.yaml` in place of `compose.yaml`, after `mkdir openhammy-data`. Open
`http://127.0.0.1:8080` when `docker compose ps` says `healthy`. To update: `git pull`, then the same
`docker compose ... up -d --build` line.

Keep Docker Desktop running, and the PC awake, while anyone uses openHammy. Windows Defender Firewall asks
about Docker's network the first time: openHammy needs nothing from it, since the port is only open on
this computer.

## Building from source needs buildx

`./start.sh --build` builds the image from the files you cloned, and the Dockerfile needs Docker's
BuildKit, which comes as the `buildx` plugin. Docker Desktop and OrbStack have it. Colima with Homebrew's
`docker` command does not, and the build then stops with `failed to parse platform : "" is an invalid OS
component`, which does not mention buildx. The script checks for it first (`docker buildx version`) and
tells you what to install:

- **Mac with Homebrew (Colima):** `brew install docker-buildx`. Homebrew puts it in the same folder as
  the Compose plugin, so the `cliPluginsExtraDirs` line you added to `~/.docker/config.json` for Compose
  (see [On a Mac](#on-a-mac)) covers it too. Only if that line is missing, add it; keep one, not two:

  ```json
  "cliPluginsExtraDirs": ["/opt/homebrew/lib/docker/cli-plugins"]
  ```

- **Linux:** install the `docker-buildx-plugin` package (see
  [Docker's install guide](https://docs.docker.com/engine/install/)).

Running the release image needs none of this; it is only for building.

## When something does not work

- **The address does not open on the phone.** Is the Tailscale app on the phone switched on? Is **HTTPS
  Certificates** enabled on the DNS page (step 3b)? Does the machine show as connected on the
  **Machines** page?
- **A certificate or "not private" warning.** The same: HTTPS certificates are not enabled yet, or
  Tailscale is still getting the certificate. Wait a minute and reload. Check
  `docker compose logs tailscale` for the reason.
- **Saving or signing in fails with "did not come from its own page" (`cross_site_request`) on one device.**
  That browser is older and does not say where a request comes from. Set `OPENHAMMY_ORIGIN` in `.env`
  (step 3f) and run `docker compose up -d`.
- **`openhammy` is not `healthy` in `docker compose ps`.** Read `docker compose logs openhammy`. A
  line about permissions on `/data` means the folder cannot be written; restart with
  `docker compose up -d` so the helper container can set the owner, or on a share that refuses that, make
  the folder writable for user 1000.
- **`./start.sh` says the folder is spelled differently from the disk.** On a Mac you opened the folder with other
  capital letters than it has (for example `/volumes/mydisk` for `/Volumes/MyDisk`). The Mac does not mind,
  but Docker's Linux machine does, and would not find `serve.json`. Run the `cd` command the script prints,
  with the exact spelling, and start again.
- **`./start.sh` says Tailscale is not signed in, or that the Tailscale container keeps restarting.** The key in
  `.env` has expired, was used up, or has a typo. Make a new one (step 3c), put it in `.env`, and run
  `./start.sh` again. The end of the container's log is printed with the message.
- **`docker compose pull` says `denied`.** You run an image you built yourself, and there is no released
  image yet to pull. Skip the command: update with `git pull` and `./start.sh --build` ([Update](#update)).
- **`unknown shorthand flag: 'd' in -d` (or `docker: unknown command: docker compose`).** Docker cannot find
  the Compose plugin. See [On a Mac](#on-a-mac): add `cliPluginsExtraDirs` to `~/.docker/config.json`, or
  use `docker-compose` instead of `docker compose`.
- **The Tailscale log says `read /config/serve.json: is a directory`, or starts with `ERROR: /config/serve.json
  is a folder`.** Docker's Linux machine cannot see the openHammy folder, so it made empty folders in
  place of `serve.json` and `openhammy-data`. This is Colima with a clone outside your home folder. Run
  `docker compose down`, then either move the clone under your home folder or share its folder with
  `colima stop; colima start --mount $HOME:w --mount <folder>:w` (see [On a Mac](#on-a-mac); `--mount`
  replaces the default list, so keep `$HOME:w` in it). Check that the folder name is spelled exactly,
  capitals included, and delete an empty `serve.json` folder if one was left in the clone.
- **The Tailscale log says `TS_AUTHKEY is empty`, or keeps showing a sign-in link.** There is no key in
  `.env`, or the key has expired or was used up. Make a new one (step 3c) and run `docker compose up -d`.

For riding and Bluetooth, see [bluetooth.md](bluetooth.md). If it is still stuck, ask in
[Discussions › Q&A](https://github.com/openhammy/openHammy/discussions/categories/q-a) and say what the
two commands `docker compose ps` and `docker compose logs --tail 50` print. Remove any key from the
output first.
