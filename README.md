![Cloud Fetch web UI showing a seeding torrent with its files open, a finished paused torrent, one still downloading, and the downloads folder with copy-link buttons](docs/screenshot.png)

**Cloud Fetch** is a self-hosted remote torrent client written in Go. You add torrents from the browser, they download to the server's disk, and you fetch or stream the files over HTTP(S) with a browser, a download manager such as IDM, or a player such as VLC.

### Features

* Single binary, cross platform
* Torrents, their metadata and their started/stopped state survive restarts
* Files already on disk are hash-checked when you add a torrent, so wrong or partial data is downloaded again
* Optional HTTPS with a free, auto-renewing Let's Encrypt certificate
* Resumable, seekable downloads (HTTP Range) for download managers and media players
* Watch a file while it downloads: its link streams it, fetching the pieces just ahead of wherever the player is
* Embedded torrent search, with the provider list kept in this repo
* Optional cleanup: **Delete Downloads After Days** in Settings (0, the default, keeps everything) deletes downloads nothing has changed in for that long, hourly and whenever settings are saved. Anything an unfinished or paused torrent still needs is kept
* Low-disk guard: below **Minimum Free Space GB** in Settings (5 GB by default, 0 turns it off) downloads go on hold, and they resume on their own once 1 GB more than that is free
* Speed limits: **Max Download KB/s** and **Max Upload KB/s** in Settings cap all peer traffic (0, the default, is unlimited). Caps hold on average: after a quiet spell up to a second's worth (at least 256 KiB down, 1 MiB up) can go at once. A download cap also slows streaming a file that's still downloading
* Download queue: with **Max Active Torrents** set (0, the default, is no limit), torrents beyond that many wait as Queued and start in the order they were started as others finish or are paused. **Start now** on a queued torrent, or streaming one of its files, starts it straight away as an extra
* Live download speed, active torrent count and free space, with torrents and downloads side by side on wide screens. Active torrents include downloads and seeds
* Press **⌘ K** on Mac or **Ctrl K** elsewhere to focus the search bar, or drop a `.torrent` file anywhere on the page

### Install

**From source** (needs [Go](https://go.dev/dl/) 1.27 or later, but `go install` builds with the Go you run, so use 1.27.5 or later as the releases do, for its security fixes; the Go in Ubuntu's `apt` is too old)

``` sh
go install github.com/LeonardCooray/cloud-fetch@latest
```

**Binaries and packages**

Every `v*` tag publishes binaries for Linux, macOS and Windows, plus `.deb`, `.rpm` and `.apk` packages, on the [releases page](https://github.com/LeonardCooray/cloud-fetch/releases), and a multi-arch Docker image at `ghcr.io/leonardcooray/cloud-fetch`. To try it on your own machine, run `cloud-fetch` and open http://localhost:3000. To run it on a server, follow the next section.

### Run it on a server

Pick **Docker** or **no Docker** below; the steps are the same shape. Before you start:

* Point a DNS record (for example `fetch.example.com`) at the server. This is only needed for HTTPS.
* Open ports **80** and **443** (HTTPS and the Let's Encrypt check) and **50007** over TCP and UDP (incoming peers; optional, but downloads are slower without it). Open them in your provider's firewall as well as on the machine, for example `sudo ufw allow 80,443/tcp` and `sudo ufw allow 50007`.
* Choose a login. Without `--auth` (or the `AUTH` variable) the server only listens on localhost, so a forgotten password fails closed rather than leaving it open.

Both setups below use `/srv/cloud-fetch` for data. Torrents, settings and certificates all live under it, so they survive upgrades.

#### With Docker

Install Docker if you don't have it (`curl -fsSL https://get.docker.com | sh`), then create the folders:

``` sh
sudo mkdir -p /srv/cloud-fetch/downloads /srv/cloud-fetch/config
```

Start it with HTTPS. Use `--acme-staging` first: its certificates are untrusted by browsers, but a mistake there doesn't count against Let's Encrypt's rate limits.

``` sh
docker run -d --name cloud-fetch --restart always \
  -p 80:80 -p 443:443 -p 50007:50007 -p 50007:50007/udp \
  -v /srv/cloud-fetch/downloads:/app/downloads \
  -v /srv/cloud-fetch/config:/config \
  -e AUTH=user:password \
  ghcr.io/leonardcooray/cloud-fetch \
  --domain fetch.example.com --port 443 --acme-staging \
  --config-path /config/cloud-fetch.json
```

Watch the logs with `docker logs -f cloud-fetch`, then open `https://fetch.example.com`. The first HTTPS request fetches the certificate; the browser warns that it's untrusted, which is expected for staging. Once it loads and asks for your login, switch to the real certificate:

``` sh
docker rm -f cloud-fetch && sudo rm -rf /srv/cloud-fetch/config/certs
```

Run the same `docker run` command again without `--acme-staging`. The certificate is stored in `/srv/cloud-fetch/config/certs` and renews itself about 30 days before it expires.

For plain HTTP (a home network, or a reverse proxy in front), drop `--domain`, `--port 443` and `--acme-staging`, publish `-p 3000:3000` instead of 80 and 443, and keep `-e AUTH=...`.

To upgrade, pull the new image and recreate the container with the same command:

``` sh
docker pull ghcr.io/leonardcooray/cloud-fetch && docker rm -f cloud-fetch
```

Pin a version by adding a tag, for example `ghcr.io/leonardcooray/cloud-fetch:0.1.0`.

#### Without Docker (Linux binary and systemd)

Any Linux works; Ubuntu 24.04 LTS or Debian 12 are good choices. Run these as root, or put `sudo` in front.

1. Install the updater, a script that downloads release binaries, checks them against the release checksums and restarts the service (step 4 uses it for the first install too):

   ``` sh
   curl -fsSL https://raw.githubusercontent.com/LeonardCooray/cloud-fetch/master/scripts/update.sh -o /usr/local/sbin/cloud-fetch-update && chmod 755 /usr/local/sbin/cloud-fetch-update
   ```

2. Create a user to run it, and keep the login in a file only root can read:

   ``` sh
   useradd --system --create-home --home-dir /srv/cloud-fetch --shell /usr/sbin/nologin cloudfetch
   install -m 600 /dev/null /etc/cloud-fetch.env && echo 'AUTH=user:password' > /etc/cloud-fetch.env
   ```

3. Create the service. `AmbientCapabilities` lets it bind ports 80 and 443 without running as root.

   ``` sh
   cat > /etc/systemd/system/cloud-fetch.service <<'EOF'
   [Unit]
   Description=Cloud Fetch
   After=network-online.target
   Wants=network-online.target

   [Service]
   User=cloudfetch
   WorkingDirectory=/srv/cloud-fetch
   EnvironmentFile=/etc/cloud-fetch.env
   ExecStart=/usr/local/bin/cloud-fetch --domain fetch.example.com --port 443 --acme-staging
   AmbientCapabilities=CAP_NET_BIND_SERVICE
   Restart=always

   [Install]
   WantedBy=multi-user.target
   EOF
   ```

   For plain HTTP, use `ExecStart=/usr/local/bin/cloud-fetch --port 3000` instead. Settings and downloads land in `/srv/cloud-fetch`, and certificates in `/srv/cloud-fetch/certs`.

4. Install the latest release binary, start it and watch the log:

   ``` sh
   systemctl daemon-reload && systemctl enable cloud-fetch && cloud-fetch-update
   journalctl -u cloud-fetch -f
   ```

   You should see `Enabled HTTP authentication` and a listen address of `0.0.0.0:443`. Open `https://fetch.example.com`; the staging certificate warning is expected.

5. Switch to the real certificate:

   ``` sh
   systemctl stop cloud-fetch && rm -rf /srv/cloud-fetch/certs
   sed -i 's/ --acme-staging//' /etc/systemd/system/cloud-fetch.service
   systemctl daemon-reload && systemctl start cloud-fetch
   ```

To upgrade, run `cloud-fetch-update`. It installs the latest release, restarts the service and puts the previous binary back if the new one doesn't stay up, or if its [health check](#health-check) still says `unavailable`, or nothing answers it, 30 seconds after the restart settles (with `--domain` and no certificate cached yet, a timeout or TLS failure is let through, since the first certificate may still be being issued). It works out the health check URL from the running service's port, host and domain, whether they're flags in `ExecStart` or `PORT` and `DOMAIN` in the environment file, and connects to the address the server listens on, on this machine, so the domain's DNS doesn't matter. It skips the check if the service's main process isn't the installed binary, for example a wrapper script that doesn't `exec` it. To use a different URL, run `HEALTH_URL=http://127.0.0.1:3000/healthz cloud-fetch-update`, or skip the check with `HEALTH_URL= cloud-fetch-update` (with sudo, put the variable after it: `sudo HEALTH_URL= cloud-fetch-update`). Releases from before the health check (0.1.3 and earlier) answer it with 401 or 404, and the updater then relies on systemd alone, so rolling back to one still works. `cloud-fetch-update --check` shows the installed and latest versions, `cloud-fetch-update 0.1.1` installs a specific release, and `cloud-fetch-update --rollback` undoes the last update. To get a newer updater, rerun step 1.

To run a build from source instead of a release, build it with a current Go and copy it over the binary, then restart:

``` sh
tgz=$(mktemp) && curl -fsSLo "$tgz" https://go.dev/dl/go1.27.5.linux-amd64.tar.gz && rm -rf /usr/local/go && tar -C /usr/local -xzf "$tgz"; rm -f "$tgz"
export PATH=/usr/local/go/bin:$HOME/go/bin:$PATH
go install github.com/LeonardCooray/cloud-fetch@latest
install -m 755 ~/go/bin/cloud-fetch /usr/local/bin/cloud-fetch && systemctl restart cloud-fetch
```

Source builds report version `0.0.0-src` and can be newer than the latest release, so `cloud-fetch-update` won't replace one unless you add `--force`.

### Usage

```
$ cloud-fetch --help

  Usage: cloud-fetch [options]

  Options:
  --title, -t          Title of this instance (default Cloud Fetch)
  --port, -p           Listening port (default 3000)
  --host, -h           Listening interface (default: all with --auth, localhost only without)
  --auth, -a           Optional basic auth in form 'user:password'
  --config-path, -c    Configuration file path (default cloud-fetch.json)
  --key-path, -k       TLS Key file path
  --cert-path          TLS Certicate file path
  --log, -l            Enable request logging
  --open, -o           Open now with your default browser
  --domain             Serve HTTPS with a free, auto-renewing Let's Encrypt certificate for this
                       domain (needs --http-port reachable from the internet)
  --http-port          Plain HTTP port for Let's Encrypt checks and the redirect to HTTPS (only
                       with --domain, default 80)
  --cert-cache         Where to keep Let's Encrypt certificates (default: certs/ next to the config
                       file)
  --acme-staging       Use Let's Encrypt's staging server (untrusted test certificates, generous
                       rate limits)
  --acme-directory     ACME directory URL, to use a certificate authority other than Let's Encrypt
  --search-config-url  URL of the search provider list, re-checked every 30 minutes; empty uses
                       only the built-in list (default
                       https://raw.githubusercontent.com/LeonardCooray/cloud-fetch/master/server/search-config.json)
  --version, -v        display version
  --help               display help
```

`TITLE`, `PORT`, `AUTH` and `DOMAIN` can also be set as environment variables (from v0.1.0; earlier builds ignored them).

### Security defaults

Without `--auth` the server only listens on localhost. To expose it, set `--auth user:password`, or pass `--host 0.0.0.0` if something in front of it already handles access.

`--auth` uses HTTP basic auth, which browsers, IDM and VLC all support (VLC also accepts `https://user:password@host/...` links). Over plain HTTP that password crosses the network unencrypted, so use HTTPS for anything reachable from the internet.

An address that gets the login wrong 5 times within 15 minutes is locked out for 15 minutes (HTTP 429, and a `Blocked` line in the log); IPv6 addresses are grouped by /64. Opening the page without credentials, which is how the browser shows its login prompt, doesn't count. Credentials that have already worked are never held back, so IDM's parallel connections are fine. The lockout keys on the connecting address, so behind a reverse proxy every client shares one address and five bad logins from anyone lock everyone out.

With `--auth` set, another website open in the same browser can't use your login to add torrents, change your settings or delete files, and can't show the UI inside one of its own pages. Behind a reverse proxy that serves plain HTTP, make the proxy pass on the original `Host` header (`proxy_set_header Host $http_host;` in nginx), or the buttons in the UI answer 403.

Web pages and SVG images in your downloads open with scripts switched off, because they're served from the same address as the UI. If one doesn't look right, save it to your computer and open it there.

### HTTPS with Let's Encrypt

Point a DNS record at the server, open ports 80 and 443, then:

``` sh
cloud-fetch --domain fetch.example.com --port 443 --auth user:password
```

The first HTTPS request obtains the certificate. It's cached in `certs/` next to the config file and renewed in the background about 30 days before it expires, as long as the process is running and port 80 is reachable. Anything else arriving on port 80 is redirected to HTTPS.

Binding ports 80 and 443 needs root or the `CAP_NET_BIND_SERVICE` capability, for example `sudo setcap cap_net_bind_service=+ep ./cloud-fetch` or `AmbientCapabilities=CAP_NET_BIND_SERVICE` in a systemd unit.

Run once with `--acme-staging` first. Staging certificates aren't trusted by browsers, but a mistake there doesn't count against Let's Encrypt's rate limits. Delete `certs/` before switching to the real server.

### Share links

To give someone a file without giving them the password, use the link button on its row in Downloads and pick how long the link lasts: 1 hour, 24 hours or 7 days. The link is copied to the clipboard and downloads without a login until it expires. Range requests work, so VLC can seek and IDM can resume. On a folder, you get one link per finished file. Links only download; they can't delete or list anything.

Links are signed with a random key kept in `share.key` next to the config file, so they survive restarts. **Revoke all share links** in Settings replaces that key, which stops every link shared so far. There's no way to revoke a single link.

### Health check

`GET /healthz` answers `ok` (200) when the server is up and the torrent engine is running and responding, and `unavailable` (503) otherwise, including for a couple of seconds while settings that restart the torrent client are applied. It needs no login and doesn't count toward the login lockout, so point an uptime monitor at `https://fetch.example.com/healthz`. It says nothing else, not even the version, since anyone can call it, and it reuses an answer for up to a second, so polling it hard doesn't load the server. The reason for a failure goes to the log (`Health check failing: ...`) when the result changes.

### Search providers

The built-in provider list is [`server/search-config.json`](server/search-config.json). Running instances re-read it from this repo's `master` branch every 30 minutes, so a pushed edit reaches them without a new release. Set `--search-config-url ""` to use only the list compiled into the binary.

Every provider is searched live once a week, and on any pull request that changes the list, by `go test -count=1 -tags live -run TestLiveSearchProviders ./server`. A new provider needs a query in that test's `liveQueries`. A provider whose search gets a Cloudflare challenge is skipped rather than failed, since some sites challenge GitHub's runners but not home connections; skips are listed on the run's summary page.

### Upgrading from Cloud Torrent

On first start, an existing `cloud-torrent.json` next to the default config path is renamed to `cloud-fetch.json`. A custom `--config-path` is never touched.

### Development

The web UI is plain ES modules in `static/files/`, with Preact and htm vendored in `static/files/js/vendor/` (versions and checksums in `VENDOR.md`). There is no build step: edit a file, run `go build`, reload the page. The UI logic has unit tests that run on Node 22 or later:

``` sh
node --test "static/files/js/**/*.test.mjs"
```

Browser tests live in `e2e/` (Playwright, dev-only; nothing there is embedded or needed by `go install`). They build the binary and run it offline against temporary folders:

``` sh
cd e2e && npm ci && npx playwright install chromium
npx playwright test
```

### Credits

Cloud Fetch is based on [jpillora/cloud-torrent](https://github.com/jpillora/cloud-torrent), Copyright (c) 2017 Jaime Pillora, itself a rewrite of [node-torrent-cloud](https://github.com/jpillora/node-torrent-cloud). The torrent engine is [anacrolix/torrent](https://github.com/anacrolix/torrent).

Licensed under the [GNU Affero General Public License v3.0](LICENSE).
