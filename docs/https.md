# HTTPS without Tailscale

This is the advanced way to open openHammy on other devices, such as phones. (To use it on the computer that hosts it, you need neither this nor Tailscale: [install.md](install.md#2-use-it-on-this-computer).) **Most people should use Tailscale for other devices**
([install.md](install.md)): it needs no certificates, no DNS settings and nothing installed on your
devices except Tailscale itself. Read on only if you do not want Tailscale, and you are comfortable with
certificates.

## What the browsers ask for

Three things in openHammy only work on a secure page: the home-screen install, the offline app shell, and
Bluetooth for riding. A page is secure if it is served over HTTPS **with a certificate the device
trusts**, or if it is `http://127.0.0.1` on the same computer. A plain `http://192.168.1.20:8080` on your
home network is not secure.

"Trusts" matters. Clicking through the browser's "not private" warning does not make the page secure:
browsers refuse to start the service worker on a page with a certificate error, so the home-screen
install and the offline app fail even though the page opens. The certificate has to be one that each
device accepts without a warning. There are two ways to get that:

1. **Your own certificate authority (CA)**, made with [mkcert](https://github.com/FiloSottile/mkcert) or
   a similar tool. Each device must be told to trust it, once. This guide uses it.
2. **A certificate from a public authority** such as Let's Encrypt, for a domain you own, with a name
   that points at your computer's address on your home network (a DNS record at your registrar, and the
   DNS challenge to prove the domain is yours). Devices trust it with no setup, but it needs a domain,
   and a tool that gets and renews certificates (`certbot`, `lego`, Caddy). It ends the same way as
   below: a certificate file and a key file.

## How openHammy serves HTTPS itself

Give the server a certificate and its key and it speaks HTTPS on its own port, with nothing in front:

| Setting | Meaning |
|---|---|
| `TLS_CERT` | The certificate file (PEM). Include the intermediate certificates after it if your authority gave you any. |
| `TLS_KEY` | The private key file (PEM). |
| `PORT` | The port to listen on. The image listens on 8080 by default. |

Set both or neither: with only one of them the server stops and says so. The two files are read once,
when the server starts, so after renewing the certificate restart it. With these set, the server no longer
answers plain HTTP on its port.

The image does not run as root, so it cannot listen on port 443 itself. It listens on 8443 inside the
container and Docker publishes it as 443 on the computer. The file `docker/compose.tls.yaml` does exactly
that.

## Set it up with mkcert

You do this once. It takes about twenty minutes.

**1. Give the computer a name that your devices can find.** A certificate is made for a name, so you need
one. Two ways:

- A name in your router's DNS settings (many routers call it "local DNS", "hostnames" or "DNS
  records"), pointing at the computer's address, for example `openhammy.home.arpa` →
  `192.168.1.20`. `.home.arpa` is the ending reserved for home networks. First give the computer a fixed
  address in the router ("DHCP reservation" or "static lease"), or the name will point at the wrong place one day.
- The computer's own `.local` name, such as `mini.local`. Apple devices and current Windows find these
  by themselves; Android does not always, so a router name is safer.

The rest of this page uses `openhammy.home.arpa`.

**2. Make the certificate.** On the computer that runs openHammy (or any computer: you only need the
two files it makes):

```sh
brew install mkcert         # macOS. On Linux and Windows see the mkcert page for your system.
mkcert -install             # makes your own CA, and trusts it on this computer
cd openHammy/docker
mkdir certs
mkcert -cert-file certs/openhammy.crt -key-file certs/openhammy.key openhammy.home.arpa
```

Git ignores the `docker/certs` folder, so the key cannot be committed by accident. Keep it that way.

`mkcert -install` makes two files in the folder that `mkcert -CAROOT` prints: `rootCA.pem` (the
certificate you hand to your devices) and `rootCA-key.pem` (**never copy this one anywhere**: whoever has
it can make a certificate for any website that your devices will trust).

The container runs as user 1000. If your account is another user, it cannot read files that only you
may read, and the server will stop with "TLS_KEY points at ... which cannot be read". Hand the folder
over:

```sh
sudo chown -R 1000:1000 certs
chmod 600 certs/openhammy.key
```

(On a Mac with Docker Desktop, OrbStack or Colima, this step is usually not needed.)

**3. Start openHammy.** Put the address in `.env` (create the file with `cp .env.example .env` if you
have not), then start the compose file for this setup, **instead of** `compose.yaml`:

```
OPENHAMMY_ORIGIN=https://openhammy.home.arpa
```

```sh
docker compose -f compose.tls.yaml up -d
```

Until the first release there is no image to download. Build it from the files you cloned instead, by
adding `-f compose.build.yaml` and `--build`:

```sh
docker compose -f compose.tls.yaml -f compose.build.yaml up -d --build
```

If you started openHammy with `compose.yaml` before, stop that one first (`docker compose down`): both use
the same data folder, and port 443 is taken once. `compose.tls.yaml` does not start a Tailscale
container; your data stays where it was.

Check that it answers, from the computer:

```sh
curl --cacert "$(mkcert -CAROOT)/rootCA.pem" https://openhammy.home.arpa/api/health
```

That prints `{"ok":true}`. If it complains about the certificate, the name in the address is not the
one you gave mkcert.

To see the address again, with a QR code of it, put `COMPOSE_FILE=compose.tls.yaml` in `.env` and run
`./start.sh` (until the first release, `./start.sh --build`, which keeps that setting and adds the build
file). The script reads the address from `OPENHAMMY_ORIGIN`.

**4. Trust your CA on every device that opens openHammy.** Send `rootCA.pem` to each one (AirDrop,
email to yourself, a USB cable) and install it. The exact menus change with the system version; these are
the usual places:

- **iPhone and iPad:** open the file and allow the profile to be downloaded. Then Settings › General ›
  VPN & Device Management › the mkcert profile › Install. Then, **a second step that is easy to miss**:
  Settings › General › About › Certificate Trust Settings › switch the mkcert certificate on.
- **Android:** Settings › Security (or Security & privacy) › More security settings › Encryption &
  credentials › Install a certificate › **CA certificate**. Android warns that this lets someone watch
  your traffic; you are the someone. Chrome on Android uses it.
- **Windows:** double-click the file › Install Certificate › Local Machine › put it in
  **Trusted Root Certification Authorities**. Restart Chrome or Edge.
- **macOS:** `mkcert -install` does it for the Mac that made the CA. On another Mac, open the file in
  Keychain Access and set it to Always Trust.
- **Linux:** `mkcert -install` handles Chrome and Chromium on the computer that made the CA. For another
  Linux computer, run `mkcert -install` there with the same `rootCA.pem` in its `-CAROOT` folder, or use
  your distribution's way to add a trusted certificate.

Then open `https://openhammy.home.arpa` on the device. There must be no warning. Add it to the home
screen as in [install.md](install.md#4-put-it-on-the-home-screen), and for riding from an iPhone or iPad
see [ios.md](ios.md).

The steps for each system are the ones the system's maker documents; the project has tried only some of
them. If one does not work for you, tell us in
[Discussions](https://github.com/openhammy/openHammy/discussions/categories/q-a).

## Without Docker Compose

The same thing with `docker run`:

```sh
docker run -d --name openhammy --restart unless-stopped \
  --user 1000:1000 \
  -p 443:8443 \
  -v "$PWD/openhammy-data:/data" \
  -v "$PWD/certs:/certs:ro" \
  -e PORT=8443 \
  -e TLS_CERT=/certs/openhammy.crt -e TLS_KEY=/certs/openhammy.key \
  -e OPENHAMMY_ORIGIN=https://openhammy.home.arpa \
  -e OPENHAMMY_TRUSTED_PROXIES= \
  ghcr.io/openhammy/openhammy:1
```

## Behind a reverse proxy

If you already run Caddy, nginx, Traefik or similar and it ends HTTPS for your other services, point it
at openHammy (port 8080, plain HTTP) and leave `TLS_CERT` and `TLS_KEY` unset. Then tell openHammy to
believe that proxy, and what its address is:

- `OPENHAMMY_TRUSTED_PROXIES`: the address of the proxy as openHammy sees it, so that it believes the
  `X-Forwarded-For` and `X-Forwarded-Proto` headers the proxy adds. It is empty in the compose files, which
  believe no proxy. Trusting an address that is not your proxy lets anyone there pretend to be someone else, so
  name it exactly.
- `OPENHAMMY_ORIGIN`: the HTTPS address the browsers use.

Both are described in [apps/server/README.md](../apps/server/README.md). This setup is not covered by the
project's tests beyond that.

## Renewing

A certificate made by mkcert lasts a little over two years. When it runs out, devices show a warning
and the home-screen app cannot load. Make a new one with the same `mkcert` command, replace the two files,
and restart: `docker compose -f compose.tls.yaml restart openhammy`. Devices keep trusting your CA, so they
need nothing. Put the date in your calendar when you make the certificate.

## When something does not work

- **The server stops at start and the log says `TLS_CERT points at ... which cannot be read`.** The path is
  wrong, or the container's user (1000) may not read the file. See the `chown` in step 2.
- **`TLS_CERT and TLS_KEY go together`.** One of the two is set and the other is empty.
- **A device shows "not private" or "certificate invalid".** The device does not trust your CA yet (step 4,
  and on an iPhone the second switch), or the address you typed is not a name in the certificate.
- **The page opens but "Install" or "Add to Home Screen" does nothing useful, or the offline app does not
  work.** The page is not really secure: a certificate error was clicked through. Fix the trust, then reload.
- **The address does not open at all.** The name does not point at the computer (step 1), or something
  else on the computer already uses port 443. Add `OPENHAMMY_TLS_PORT=8443` to `.env` (not to
  `compose.tls.yaml`: `git pull` refuses to update a file you changed), start again and open
  `https://openhammy.home.arpa:8443`. Set `OPENHAMMY_ORIGIN` to the address with the port.
