# Where it runs, and what it needs

openHammy is one small container. Almost any computer that stays on and runs Docker will do.

## Computers that work

The image is built for two kinds of processor, so Docker picks the right one by itself:

| Processor | Examples |
|---|---|
| **amd64** (Intel and AMD, 64-bit) | A PC or a mini PC, a Linux server, a Windows PC with Docker Desktop, most NAS boxes, an Intel Mac |
| **arm64** (ARM, 64-bit) | A Raspberry Pi 4 or 5, a Mac with an Apple chip, many newer NAS boxes, an ARM cloud server |

What does not work: a 32-bit system (a Raspberry Pi running the 32-bit Raspberry Pi OS, a Pi Zero or
a Pi 1 or 2). On a Raspberry Pi 3, 4 or 5, install the **64-bit** Raspberry Pi OS. `uname -m` prints
`aarch64` on a system that can run the image and `armv7l` on one that cannot.

The software it needs is [Docker](https://docs.docker.com/get-started/get-docker/) with the Compose
plugin (`docker compose version` prints a version), and `git` to download the compose files. On a Mac,
read [On a Mac](install.md#on-a-mac) first: Docker needs a small Linux machine there, and which one you
pick matters. A NAS that runs Docker (Synology Container Manager, Unraid, TrueNAS, QNAP Container
Station) can run the same compose file; use its terminal, or its own "compose" or "project" screen.

The computer has to be on whenever someone rides or plans, because it holds the data and serves the
app. A Mac or a laptop that goes to sleep stops answering; a Raspberry Pi or a mini PC does not mind.

## What it uses

| | |
|---|---|
| **Memory** | Under 100 MB for openHammy: about 25 MB when nobody is using it, more while people ride or sync. The Tailscale container takes some more. |
| **Processor** | Next to nothing. A few people riding at once is not noticeable, even on a Raspberry Pi. |
| **Download** | The openHammy image is about 65 MB. Tailscale's image is a little larger. The first start downloads both. |
| **Disk** | The data grows by about 20 KB per hour ridden, plus the workouts and the Plan you create. A year of daily riding adds well under 10 MB. Nightly backups, if you turn them on, keep a few copies of the database next to it. A small SD card or a NAS volume is plenty. |

`docker stats` shows what each container uses at the moment.

A Raspberry Pi writes to its card all day with a database on it. A good card, or a small SSD, lasts
longer, and a backup of the data folder (see [Back up your data](install.md#back-up-your-data)) is
worth more there than anywhere.

## The network

- openHammy listens on port 8080, published on the computer's `127.0.0.1` only. Nothing is opened on
  your router and nothing can reach it from outside your home.
- On the computer that hosts it, you open it at `http://127.0.0.1:8080`: no Tailscale needed.
- Other devices reach it through Tailscale on `https://openhammy.<your-tailnet>.ts.net`, at home and away,
  if you add Tailscale. See [install.md](install.md). Each device that opens it that way needs the Tailscale app.
- You do not need a fixed IP address, a domain name or an open port.

## What it talks to

The browser only ever talks to your own openHammy: the page forbids any other address. The containers, and
the start script, talk to the outside in these cases and no others:

| Who | To | Why |
|---|---|---|
| Docker | `ghcr.io` and `registry-1.docker.io` | Download the openHammy image and Tailscale's image, when you install and update. |
| The Tailscale container | Tailscale's servers | Sign in, find your other devices, relay traffic when two devices cannot reach each other directly, and get the HTTPS certificate. Only if you set a Tailscale key. |
| `docker/start.sh`, on the computer itself | The `git` remote you cloned from (GitHub) | Only if the folder is a git clone: a `git fetch` of a few seconds at most, to tell you when the clone is behind. It changes nothing. |
| openHammy | `www.strava.com` | Only if you connect a rider to Strava ([strava.md](strava.md)): to upload that rider's rides. |
| openHammy | `intervals.icu` | Only if you connect a rider to intervals.icu ([intervals.md](intervals.md)): to check their key, upload their rides and send their FTP and weight. |

There is no analytics, no tracking and no account anywhere else.

## Other ways to run it

- **Without Tailscale, on your home network only:** your own certificate. See
  [https.md](https.md). It works, and takes more care.
- **On a computer that already runs Tailscale:** see
  [If Tailscale is already on this computer](install.md#if-tailscale-is-already-on-this-computer).
