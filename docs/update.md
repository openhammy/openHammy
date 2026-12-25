# Update openHammy

With the one-command installer, update with one command (it preserves `.env` and `openhammy-data/`
and skips `docker compose pull` while building from source):

```sh
curl -fsSL https://raw.githubusercontent.com/openhammy/openHammy/main/install.sh | sh -s -- --update
```

Or update manually in three steps: get the newest files, get the newest image, start it again. Your
data stays in its folder. Which command gets the newest image depends on how you run it:

**You built the image yourself** (you started it with `./start.sh --build`: everyone, until the first
release). The build is the update, so there is nothing to pull:

```sh
cd openHammy
git pull
cd docker
./start.sh --build
```

**Do not run `docker compose pull` for this.** It asks GitHub for an image that has not been published yet,
and stops with `denied`. If you have seen that, skip the command. (`docker compose pull tailscale`
pulls only Tailscale's container and leaves the image you build alone.)

**You run the released image** (plain `./start.sh`; possible once the first release is out):

```sh
cd openHammy
git pull
cd docker
docker compose pull
./start.sh
```

- `git pull` updates the files that come with the repository: `start.sh`, `compose.yaml`, `serve.json` and
  the documentation. `docker compose pull` does not touch them, because they are not in the image, so a
  new release that needs a change there only works after `git pull`.
- `docker compose pull` downloads the newest release of the image, and also the newest Tailscale
  container (not in the one-container setup).
- `./start.sh` runs `docker compose up -d`, which replaces the running containers with the new ones, and
  prints the address again. (`docker compose up -d` alone does the same without the address.) It takes a
  few seconds, and nobody can use openHammy while it restarts. A ride in progress on a phone keeps going,
  and is saved to the server when it answers again.

`./start.sh` also checks, when the folder is a git clone, whether the clone is behind its remote, and
prints the `git pull` command if it is. It only tells you: it never updates anything by itself, it says
nothing when you are offline or when the folder is not a clone, and it gives up on the check after a few
seconds.

More about building it yourself: [Build it yourself instead](#build-it-yourself-instead).

With the one-container setup (`COMPOSE_FILE=compose.local.yaml` in `.env`, [install.md](install.md#only-openhammy-no-tailscale-container)),
the same commands apply, and `docker compose pull` fetches only openHammy's image.

To see which version is running:

```sh
docker compose exec openhammy openhammy --version
```

openHammy never updates itself. The new version is announced in
[Releases](https://github.com/openhammy/openHammy/releases).

## Before you update

1. **Read what changed.** Each release on the
   [Releases page](https://github.com/openhammy/openHammy/releases) says what is new and whether
   anything needs doing by hand. The same text is collected in the [CHANGELOG](../CHANGELOG.md).
2. **Copy your data**, if the release is a big one or you want to be safe. The steps are under
   [Back up your data](install.md#back-up-your-data).

When the server starts on a new release, it brings the database up to date by itself. Before it changes
a database that already holds data, it keeps a copy in the `backups` folder inside your data folder
(`openhammy-before-...sqlite`).

## Which release you follow

The compose file runs `ghcr.io/openhammy/openhammy:1`: the newest release whose number starts with 1.
`pull` therefore brings every 1.x update and stops before 2.0, which may ask you to do something first.

You can follow something else by setting `OPENHAMMY_VERSION` in `docker/.env`, then running
`docker compose up -d`:

| Value | You get |
|---|---|
| `1` (the default) | The newest 1.x release. A new major version (2.0) is never taken on its own. |
| `1.2.3` | Exactly that release, and nothing else until you change the line. |
| `latest` | The newest release of any version, including a new major one. |

## Go back to the release before

If a release does not work for you, put the old one back:

1. Stop openHammy: `docker compose stop`.
2. In `docker/.env`, set `OPENHAMMY_VERSION` to the number you ran before (for example `1.2.2`).
3. If you copied your data before updating, put that copy back (see
   [Back up your data](install.md#back-up-your-data)).
4. `docker compose up -d`.

Step 3 matters when the update changed the database. A release knows how to move a database forward,
not how to move it back, and an older release may not open a database that a newer one has already
changed. The copy in `backups/` that the update made on its way is such a copy.

Then tell us what went wrong, in
[Discussions › Q&A](https://github.com/openhammy/openHammy/discussions/categories/q-a) or as a
[bug report](https://github.com/openhammy/openHammy/issues/new/choose).

## When the compose file changes

The files in the `docker` folder (`compose.yaml`, `serve.json`, `start.sh`) come with the repository, not
with the image, which is why the update above starts with `git pull`. A release that needs a change in
them says so in its notes. Your `.env` and your data folder are not in the repository, so `git pull` leaves
them alone.

## Build it yourself instead

To run the code of the repository, not a release (a change that is not released yet, or a computer that
cannot reach GitHub's container registry), use the script with `--build`, which adds `compose.build.yaml` and builds the image:

```sh
./start.sh --build
```

(That is `docker compose -f compose.yaml -f compose.build.yaml up -d --build` without the message at the
end.) Building needs Docker's BuildKit, the `buildx` plugin; the script checks for it and says what to
install if it is missing ([install.md](install.md#building-from-source-needs-buildx)). The first build
takes a few minutes. Update the same way: `git pull`, then `./start.sh --build`. A build from source
reports version 0.0.0 (Profile › Updates, and `openhammy --version`).

## If Tailscale is already on this computer

If you run the image yourself with `docker run` (see
[If Tailscale is already on this computer](install.md#if-tailscale-is-already-on-this-computer)), pull it
and create the container again with the same command as before:

```sh
docker pull ghcr.io/openhammy/openhammy:1
docker rm -f openhammy
# ...then the same "docker run" command you used to start it.
```

## The Tailscale container

`docker compose pull` also updates `tailscale/tailscale:stable`, Tailscale's own image. It follows
Tailscale's release line that gets security fixes, and it keeps its identity in your data folder, so it
signs back in by itself.
