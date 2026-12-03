# BLOOMIN8 frame setup (Schedule Pull)

How the daily front page reaches the BLOOMIN8 28.5" frame, how to set it up once, and
what to do when it stops working.

## Status: what has and has not been tested

Tested on the development machine (Windows):

- The unit tests (`npm test`).
- A real edition rendered from the live NOS feeds with the hardened renderer.
- The pull server and `npm run frame` commands, over real HTTP on `127.0.0.1`, against
  a small script that imitates the frame's documented API. That script was written from
  the documentation, so it proves this code sends what the documentation describes,
  not that the frame behaves that way.

**Not tested: everything involving the real frame, the Linux machine, NordVPN and
systemd.** No request has been sent to a real BLOOMIN8 frame. The section
[Verify on the real frame](#verify-on-the-real-frame) lists what to check during
setup. Sources for the protocol:

- Frame side (`/deviceInfo`, `/upload`, `/upstream/pull_settings`): the official
  BLOOMIN8 API reference, v1.1.0.
- Server side (what `/eink_pull` must answer): the `fwmone/bloomin8_pull` Home
  Assistant integration, written for a different BLOOMIN8 model.

## How it works

The frame sleeps with Wi-Fi off, so the Linux machine cannot push to it in the
morning. Instead the frame wakes itself and asks:

1. 07:00: the service fetches the feeds and renders
   `output/editions/frontpage-YYYY-MM-DD.jpg`.
2. 07:30: the frame wakes and calls
   `GET http://<linux-ip>:8080/eink_pull?device_id=..&pull_id=..&battery=..` with the
   header `X-Access-Token`.
3. The service answers with the image URL and the next wake time (tomorrow 07:30,
   as UTC).
4. The frame downloads `GET /frame/frontpage-YYYY-MM-DD.jpg`, paints it, calls
   `GET /eink_signal?pull_id=..&success=1`, and sleeps.

Both times are local to `EDITION_TZ`, so summer and winter time need no attention.

The half hour between the two is deliberate: late enough for the morning's news, with
room for the edition to be made (it normally takes well under a minute). The frame is
reported to wake up to 30 minutes early. If it arrives before the edition is ready it
is told to come back 30 minutes later, which costs one extra wake-up that day. If that
happens often, move `FRAME_PULL_TIME` later rather than `EDITION_CRON` earlier.

`npm start` runs both the 07:00 job and the pull server. It must be running, and
reachable from the frame, at pull time.

## One-time setup

### 1. Fixed addresses

In the router, reserve a fixed IP for the frame and for the Linux machine. The
examples use `192.168.1.50` (frame) and `192.168.1.25` (Linux).

### 2. Install and configure on the Linux machine

Node 20 or newer, installed system-wide.

```bash
cd /opt/enews
PUPPETEER_CACHE_DIR=/opt/enews/.cache/puppeteer npm ci
cp .env.example .env && chmod 600 .env
openssl rand -hex 32          # paste the result into BLOOMIN8_PULL_TOKEN
```

Set in `.env`:

| Variable | Value |
| --- | --- |
| `BLOOMIN8_HOST` | `http://192.168.1.50` (the frame; use the IP, not a name) |
| `BLOOMIN8_PULL_TOKEN` | the 64-character value from `openssl` |
| `FRAME_SERVER_BIND` | `192.168.1.25` (this machine's LAN address) |
| `FRAME_SERVER_PORT` | `8080` |
| `FRAME_PULL_TIME` | `07:30` |
| `EDITION_CRON` | `0 7 * * *` |

`npm start` refuses to start without a token of at least 32 characters, or with
`FRAME_SERVER_BIND` empty or `0.0.0.0`.

### 3. Let the frame through NordVPN and the firewall

NordVPN runs on the Linux machine only. While connected, its firewall can drop
connections coming in from the LAN, and replies can be routed into the tunnel. The
frame would then never get an answer. Meshnet is not needed for any of this.

The commands below are what the NordVPN Linux client is expected to offer. **They
have not been run for this project.** Check what your version has first:

```bash
nordvpn settings
nordvpn allowlist --help      # older versions call this "whitelist"
```

Then one of:

```bash
nordvpn set lan-discovery on                    # allows the whole local network
# or, narrower:
nordvpn allowlist add subnet 192.168.1.0/24
```

If the machine also runs `ufw` or another firewall:

```bash
sudo ufw allow from 192.168.1.50 to any port 8080 proto tcp
```

If Meshnet is on, do not give Meshnet peers "local network access" unless you mean
them to reach this server as well.

### 4. Start the service and test reachability

Start by hand first (`npm start`) so problems show in the terminal. The first run
after 07:00 generates today's edition straight away.

From **another device on the LAN** (not the Linux machine itself):

```bash
curl -i -H "X-Access-Token: <token>" \
  "http://192.168.1.25:8080/eink_pull?device_id=test&pull_id=test&battery=80"
```

Any JSON answer means the request got through NordVPN and the firewall. The expected
answer is a refusal, because the request does not come from the frame:
`403 Source address not allowed`. A timeout or "connection refused" means step 3 is
not done yet.

### 5. Arm the frame

1. Wake the frame with the BLOOMIN8 phone app or the button on the frame.
2. While it is awake:

   ```bash
   npm run frame -- status      # frame reachable? resolution 2160x3060?
   npm run frame -- arm
   npm run frame -- status      # "schedule pull: aan", this service, next wake
   ```

`arm` sends `PUT http://192.168.1.50/upstream/pull_settings` with
`{"upstream_on":true,"upstream_url":"http://192.168.1.25:8080","token":"<token>","cron_time":"<next 07:30 in UTC>"}`
and reads the settings back. The token comes from `.env`, so it stays out of the shell
history. The same settings can be entered in the phone app: Devices, your frame,
Settings, "Upstream configuration".

### 6. Rehearse

```bash
npm run frame -- arm --in 5
```

Let the frame go to sleep and watch the service log. A complete pull looks like:

```
Pull: scherm krijgt frontpage-2026-12-04.jpg (batterij 81%), volgende pull 2026-12-05T06:30:00Z
Scherm heeft frontpage-2026-12-04.jpg opgehaald
Scherm bevestigt dat frontpage-2026-12-04.jpg wordt getoond
```

After the rehearsal the frame is on the daily schedule; no second `arm` is needed.

### 7. Pin the frame

The log of the first pull prints the frame's `device_id`. Put it in `.env` as
`BLOOMIN8_DEVICE_ID` and restart the service. Pulls from any other device are then
refused.

### 8. Run as a service

`deploy/enews.service` is a systemd unit for this. **It has never been started**; treat
it as a draft.

```bash
sudo useradd --system --home-dir /opt/enews --shell /usr/sbin/nologin enews
sudo install -d -o enews -g enews /opt/enews/data /opt/enews/output
sudo chown -R enews:enews /opt/enews
sudo cp deploy/enews.service /etc/systemd/system/enews.service
sudo systemctl daemon-reload
sudo systemctl enable --now enews
journalctl -u enews -f
```

Things that may need changing:

- **Chromium reports "No usable sandbox".** Ubuntu 23.10 and later restrict the user
  namespaces Chromium's sandbox uses. Prefer an AppArmor profile for the Chromium
  binary under `.cache/puppeteer`, or
  `sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0`. Setting
  `PUPPETEER_NO_SANDBOX=1` also works but removes the protection around the one
  component that handles content from the internet.
- **`status=226/NAMESPACE`.** One of the `ReadWritePaths` directories does not exist.
- **`node: not found`.** Node is not on the system path (for example installed with
  nvm). Put the full path to `node` in front of the `ExecStart` command.
- **Chromium missing.** `npm ci` ran without `PUPPETEER_CACHE_DIR`, so the browser
  went to a home directory the service cannot see.

Check the result with `systemctl status enews` and, once, `npm run frame -- status`
run as the `enews` user.

## Verify on the real frame

Tick these off during steps 5 and 6. Each one is an assumption in the code.

| Check | How | If it fails |
| --- | --- | --- |
| The 28.5" model has `/upstream/pull_settings` | `npm run frame -- status` shows a "schedule pull" line and no error | Schedule Pull is not available on this firmware. Update the firmware, or use `push` from a job that runs while the frame is awake. |
| `arm` is accepted and kept | second `status` shows this service and the wake time | Compare with what the phone app writes; the field names may differ. |
| The frame accepts the pull reply | rehearsal shows the three log lines | No download after "Pull: scherm krijgt": the reply format or the image URL is not accepted. |
| The frame confirms | third log line appears | Without `/eink_signal` the service logs a warning after 15 minutes. Harmless: a completed download already counts as shown. |
| The frame sends its token on the pull | no "token ontbreekt of klopt niet" in the log | The header name differs on this model. |
| Wake time drift | compare log time with the armed time | Up to 30 minutes early is expected and handled. Later than 90 minutes is logged as a missed pull. |
| Next day works unattended | the day after, `npm run frame -- status` | See troubleshooting. |
| Server down at pull time | stop the service, rehearse with `arm --in 5`, start it again | Unknown whether the frame retries or gives up. If it gives up: wake it and `arm` again. |
| Colours and cropping | look at the frame | The JPEG is 2160x3060, baseline, quality 90. |

## Daily operation

| Command | What it does |
| --- | --- |
| `npm start` | The service: 07:00 edition, pull server, watchdog. |
| `npm run frame -- status` | Last pull, battery, what is on the screen, known problems. With the frame awake also its settings. Never prints the token. |
| `npm run frame -- arm` | Switch Schedule Pull on, first pull at the next `FRAME_PULL_TIME`. `--in <minutes>` or `--at <UTC time>` for another moment. Frame must be awake. |
| `npm run frame -- disarm` | Switch Schedule Pull off. Frame must be awake. |
| `npm run frame -- push` | Upload the current edition directly. Frame must be awake. Each push adds one file to the frame's gallery. |
| `npm run generate` | Generate today's edition now, without the service. The service serves it at the next pull. `-- --force` to redo today's. |

Changing `FRAME_PULL_TIME`: edit `.env` and restart the service. The frame learns the
new time at its next pull; no wake needed.

## When something fails

| Situation | What happens |
| --- | --- |
| One feed is down or slow | 15 s timeout, two retries, then that category is empty. The edition is still made. |
| No main story, or rendering fails | Nothing is stored. Retried every 10 minutes for an hour. |
| Edition not ready when the frame pulls | The frame is told "nothing new" and to come back in 30 minutes, at most three times that day, then tomorrow. Yesterday's page stays up. |
| Weather service down or hanging | 10 s timeout, the page says the weather is unknown. |
| Machine was off at 07:00 | On start the service generates today's edition if 07:00 has passed. |
| `data/seenTitles.json` is corrupt | Set aside as `seenTitles.json.corrupt-<time>`, the list starts empty. A headline may repeat once. |
| The frame does not pull | Logged as an error 90 minutes after the expected time, and shown by `status`. |
| The frame pulled but did not download | Logged as an error after 15 minutes. |
| The same edition is generated twice in a day | The second gets a new name (`frontpage-<date>-2.jpg`), so the frame does not show a cached image. |

### The frame shows yesterday's page

1. `npm run frame -- status`. Look at "laatste pull".
2. No pull today: is the service running (`systemctl status enews`)? Can the frame
   reach it (repeat the `curl` test from step 4)? NordVPN updates can reset the LAN
   setting.
3. Pull today but "niets nieuws": the edition failed. `journalctl -u enews --since today`.
4. In all cases, to recover: wake the frame, then `npm run frame -- push` for today and
   `npm run frame -- arm` for tomorrow.

## Security

The frame's own API has no password and no encryption, and that cannot be changed from
this side. Anyone on the LAN can upload to it, read its settings (including the pull
token) or reset it. Keep it on a network you trust, with no port forwarding to the
frame or to the Linux machine.

What this project does on its side:

- **Token** on `/eink_pull` and `/eink_signal`, at least 32 characters, compared in
  constant time. It travels unencrypted and is readable from the frame, so it is not the
  only check.
- **Source address**: when `BLOOMIN8_HOST` is an IP, requests from any other address
  are refused. Off when it is a hostname, and meaningless behind container NAT.
- **Device id**: with `BLOOMIN8_DEVICE_ID` set, other ids are refused.
- **Bind address**: the server listens on the LAN address only, so it is not reachable
  through the NordVPN or Meshnet interfaces. The preview (`npm run dev`) listens on
  `127.0.0.1`.
- **Image route**: serves only the current edition, by exact name. It has no token
  check, because it is not known whether the frame sends the token on the download.
  The image is a newspaper page built from public feeds.
- **Rendering**: feed content is reduced to plain text paragraphs, JavaScript is off in
  the headless browser, and the browser may only load from public internet addresses.
  A manipulated feed therefore cannot make the renderer call the frame or other
  devices on the LAN.
