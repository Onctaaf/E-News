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

**Seen once on the real frame:** one Schedule Pull of the morning newspaper (Living Room,
firmware 0.3.1, panel EL285TW2, 2160×3060). The afternoon photo has not been run on
the frame. NordVPN and systemd have not been confirmed for this project. The section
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
3. The service answers with the image URL and the next wake time. With the photo
   slot on, that is today 11:00; otherwise it is tomorrow 07:30. The frame receives
   that time as UTC.
4. The frame downloads `GET /frame/frontpage-YYYY-MM-DD.jpg`, paints it, calls
   `GET /eink_signal?pull_id=..&success=1`, and sleeps.

When `PLAYLIST_PULL_TIME` is set, 11:00 is a second wake. The frame downloads one
photo and is told to sleep until the next morning. That photo stays up for the
afternoon, evening and night. There is no slideshow. If the photo pool is empty the
newspaper stays up and the next wake is still the next morning. Leave the phone-app
playlist alone: it does not run while this upstream schedule is on. Clearing
`PLAYLIST_PULL_TIME` turns the photo off. The 11:00 change has not yet been seen on
the frame; the morning pull has.

The times are local to `EDITION_TZ`, so summer and winter time need no attention.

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
| `PLAYLIST_PULL_TIME` | `11:00`, or empty to keep the morning-only schedule |
| `PLAYLIST_UI_TOKEN` | a passphrase of at least 8 characters. Not the pull token |
| `EDITION_CRON` | `0 7 * * *` |

`npm start` refuses to start without a pull token of at least 32 characters, or with
`FRAME_SERVER_BIND` empty or `0.0.0.0`. With `PLAYLIST_PULL_TIME` left at its default
of 11:00 it also refuses to start until `PLAYLIST_UI_TOKEN` is set. To keep the
morning-only schedule, set `PLAYLIST_PULL_TIME` empty instead.

`npm ci` installs the Node packages and, in that same command, downloads Chrome
into `PUPPETEER_CACHE_DIR`. `npm run generate` does not download it. If that
variable was unset during `npm ci`, Chrome went to the home cache of the user who
ran it. For root that is `/root/.cache/puppeteer`, which is the path in
`Could not find Chrome (ver. 134.0.6998.35)`.

The packages are already installed when `npm run generate` gets as far as that
message. Install the browser only, into the project cache, and point this shell
at it:

```bash
cd /opt/enews
PUPPETEER_CACHE_DIR=/opt/enews/.cache/puppeteer npx puppeteer browsers install chrome
export PUPPETEER_CACHE_DIR=/opt/enews/.cache/puppeteer
```

Use the directory this checkout actually lives in (`/opt/E-News` if that is where
you cloned it). Repeat the `export` in every terminal where you run
`npm run generate` or `npm start`. The systemd unit sets the same variable later.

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
# The phone page. Phones on the LAN, not only the frame, and not the public internet.
sudo ufw allow from 192.168.1.0/24 to any port 8091 proto tcp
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
`{"upstream_on":true,"upstream_url":"http://192.168.1.25:8080","token":"<token>","cron_time":"<next slot in UTC>"}`
and reads the settings back. The token comes from `.env`, so it stays out of the shell
history. Do not change "Upstream configuration" in the phone app afterwards: that
overwrites this URL and token.

Step 5 is done when the second `status` shows all of these:

- `schedule pull: aan`
- `haalt op bij: http://192.168.1.25:8080 (deze dienst)`
- `token: komt overeen met BLOOMIN8_PULL_TOKEN`
- `volgende wake:` the next slot that is still at least 45 minutes away, as UTC. Before 07:30 that is the paper (`06:30:00Z` in winter, `05:30:00Z` in summer, for a 07:30 local pull). Between the paper and 11:00 it is the photo (`10:00:00Z` in winter, `09:00:00Z` in summer) when the photo slot is on.

These lines are normal here. They are not a failure, and they stay until step 6:

- `huidige editie: geen` — no page has been generated yet
- `laatste pull: nog geen`
- `LET OP: Het scherm heeft nog nooit een pull gedaan`

`arm` only writes settings onto the frame. The frame has not asked this machine for a
page, and `npm start` does not have to be running for `arm`. It does have to be
running for the pull.

### 6. Rehearse

Do this once, now, before trusting the 07:30 pull. It is the first time the real frame
downloads a page. A failed 07:30 pull is only visible the next morning.

`arm --in 5` replaces the first wake with "about five minutes from now". When that
pull succeeds, the service answers with tomorrow's `FRAME_PULL_TIME`. Do not run
`arm` again after that.

Two terminals, both in `/opt/enews`. Leave the first one running for the whole test.

**Terminal 1 — make today's page, then start the service**

Before 07:00, `npm start` waits until 07:00 to make a page. A pull with no page is
answered "nothing new": the screen does not change, and the frame is told to come
back in 30 minutes. Make a page first.

Run these as a normal user. Chrome refuses to start as root and exits with
`Running as root without --no-sandbox is not supported`. Create the service user
from step 8 now if it does not exist yet, and give it the checkout (use the real
directory, `/opt/E-News` if that is where you cloned it):

```bash
id enews >/dev/null 2>&1 || sudo useradd --system --home-dir /opt/enews --shell /usr/sbin/nologin enews
sudo chown -R enews:enews /opt/enews
sudo -u enews env PATH="$PATH" PUPPETEER_CACHE_DIR=/opt/enews/.cache/puppeteer npm run generate
```

`Could not find Chrome` means the browser download from step 2 has not been done
for this cache directory. Run the `npx puppeteer browsers install chrome` command
there, `chown` again, then `generate` again. `No usable sandbox!` means AppArmor
is blocking Chrome's sandbox. Apply the profile under step 8, then run `generate`
again. Wait until the last line is `Editie gegenereerd`. That is usually under a
minute. Then, in the same terminal, still as `enews`:

```bash
sudo -u enews env PATH="$PATH" PUPPETEER_CACHE_DIR=/opt/enews/.cache/puppeteer npm start
```

Wait until both of these lines have appeared (the address comes from `.env`):

```
Pull-server luistert op 192.168.1.25:8080; het scherm gebruikt http://192.168.1.25:8080
Dagelijkse editie gepland (0 7 * * *, Europe/Amsterdam)
```

Leave this process running. Stop it with Ctrl+C only after the three pull lines
below have appeared, or the frame gets no answer.

If step 4's `curl` from another LAN device has not been done yet, do it now, before
waking the frame. A timeout there means the rehearsal will also fail.

**Terminal 2 — wake in 5 minutes**

The frame must be awake. If a command says the frame is unreachable, wake it with
the phone app or the button, then repeat the command.

```bash
npm run frame -- arm --in 5
npm run frame -- status
```

`status` must show `schedule pull: aan`, this service's URL, a matching token, and a
`volgende wake` about five minutes ahead (UTC). Then leave the frame alone and leave
the device screen in the phone app. The frame sleeps with Wi-Fi off and wakes itself.

Watch terminal 1 from this moment. The frame can arrive before the five minutes are
up.

**A complete pull is these three lines, in this order**

```
Pull: scherm krijgt frontpage-2026-12-04.jpg (batterij 100%), volgende pull 2026-12-05T06:30:00Z
Scherm heeft frontpage-2026-12-04.jpg opgehaald
Scherm bevestigt dat frontpage-2026-12-04.jpg wordt getoond
```

The filename uses today's date. `volgende pull` is the next real slot after this
one-off wake. In the evening that is tomorrow's `FRAME_PULL_TIME`. During the
morning, with the photo slot on, it is today's 11:00. The page on the frame changes
to the edition `generate` just made. That page
uses whatever the feeds contained at that moment. Tomorrow at 07:00 the service
makes a new one, and the frame fetches it at 07:30, as long as `npm start` (or,
later, the systemd service) is running then.

In terminal 2:

```bash
npm run frame -- status
```

The frame may already be asleep. The "Dienst" half of `status` does not need it.
`huidige editie` names the jpg, `laatste pull` is filled in, and the "nog nooit een
pull" warning is gone. Copy `device_id` from the pull log into `.env` (step 7) and
restart the service. Stay on `npm start` in a terminal until this rehearsal has
succeeded. systemd is step 8.

**If those three lines do not appear**

| What terminal 1 shows | What to do |
| --- | --- |
| `Pull: niets nieuws, editie van vandaag is nog niet klaar` | `generate` did not finish, or `npm start` is running from another directory. Run `npm run generate` again, keep `npm start` running, wake the frame, and run `arm --in 5` again. |
| `token ontbreekt of klopt niet` | The frame is not sending the token stored by `arm`. Wake it and run `arm --in 5` again, then `status`, and check the token line. |
| `niet het adres van het scherm` | The request did not come from `BLOOMIN8_HOST`. |
| `Pull: scherm krijgt …` and then nothing else | The frame accepted the reply but did not download the image. See the verify table below. |
| No new line for 10 minutes after `volgende wake` | The frame cannot reach this machine. Repeat the `curl` from step 4 from another LAN device. NordVPN is the usual cause. Then wake the frame and run `arm --in 5` again. |

### 7. Pin the frame

The log of the first pull prints the frame's `device_id`. Put it in `.env` as
`BLOOMIN8_DEVICE_ID` and restart the service. Pulls from any other device are then
refused.

### 8. Run as a service

`deploy/enews.service` is a systemd unit for this. **It has never been started**; treat
it as a draft.

```bash
sudo useradd --system --home-dir /opt/enews --shell /usr/sbin/nologin enews
sudo install -d -o enews -g enews /opt/enews/data /opt/enews/output /opt/enews/playlist /opt/enews/output/playlist
sudo chown -R enews:enews /opt/enews
sudo cp deploy/enews.service /etc/systemd/system/enews.service
sudo systemctl daemon-reload
sudo systemctl enable --now enews
journalctl -u enews -f
```

Things that may need changing:

- **Chromium reports "No usable sandbox!".** Ubuntu 23.10 and later block
  unprivileged user namespaces unless the binary has an AppArmor profile that
  allows them. Chrome's own sandbox needs that namespace. Allow it only for the
  Chrome that Puppeteer downloaded (replace `/opt/enews` with the real checkout
  path, such as `/opt/E-News`):

  ```bash
  sudo tee /etc/apparmor.d/enews-chrome >/dev/null <<'EOF'
  abi <abi/4.0>,
  include <tunables/global>

  profile enews-chrome /opt/enews/.cache/puppeteer/chrome/**/chrome flags=(unconfined) {
    userns,
  }
  EOF
  sudo apparmor_parser -r /etc/apparmor.d/enews-chrome
  ```

  Then run `npm run generate` again as `enews`. This survives a reboot. A profile
  load error means this machine's AppArmor is older than the `abi` line. In that
  case the broader switch is
  `echo 0 | sudo tee /proc/sys/kernel/apparmor_restrict_unprivileged_userns`,
  made permanent with
  `echo kernel.apparmor_restrict_unprivileged_userns=0 | sudo tee /etc/sysctl.d/60-apparmor-namespace.conf`.
  That switch applies to every program, not only this Chrome. Leave
  `PUPPETEER_NO_SANDBOX` unset. It turns Chrome's sandbox off.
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
| 11:00 photo replaces the newspaper | one full day, service left running | Not yet seen on the frame. Morning log names today's 11:00; at 11:00 the log names `playlist-YYYY-MM-DD.jpg` and the next wake is the next morning. |

## Daily operation

| Command | What it does |
| --- | --- |
| `npm start` | The service: 07:00 edition, pull server, watchdog. |
| `npm run frame -- status` | Last pull, battery, what is on the screen, known problems. With the frame awake also its settings. Never prints the token. |
| `npm run frame -- arm` | Switch Schedule Pull on, first pull at the next slot that is still at least 45 minutes away (paper, or the photo once that slot is on). `--in <minutes>` or `--at <UTC time>` is a one-off: the frame shows the paper if an edition exists, then continues with the next real slot. Frame must be awake. |
| `npm run frame -- disarm` | Switch Schedule Pull off. Frame must be awake. |
| `npm run frame -- push` | Upload the current edition directly. Frame must be awake. Each push adds one file to the frame's gallery. |
| `npm run generate` | Generate today's edition now, without the service. The service serves it at the next pull. `-- --force` to redo today's. |

Changing `FRAME_PULL_TIME` or `PLAYLIST_PULL_TIME`: edit `.env` and restart the service. The frame learns the
new time at its next pull; no wake needed.

## The afternoon photo

The phone page is how photos get into the pool. It is a second address, not a page
on the pull server.

Bookmark `http://192.168.1.25:8091/` (the Linux machine's LAN address and
`PLAYLIST_UI_PORT`). The passphrase is `PLAYLIST_UI_TOKEN` in `.env` on that
machine. Do not reuse `BLOOMIN8_PULL_TOKEN`: that value sits on the frame and
travels in clear text. Do not give this page a public name, and do not forward
the port. The first visit asks for the passphrase. The phone then keeps a cookie
for about a year, so later visits open the pool directly. The cookie is not
marked Secure, because the page is plain HTTP on the home network.

The page shows the prepared photos. Add several at a time with the phone's own
photo picker (JPEG, PNG or HEIC, up to 30 MB each). Each photo opens in a frame
the shape of the panel: drag it left or right, or zoom in, then save. Open a
photo already in the list to move that crop again. Top and bottom stay centred.
A file that is not a photo is refused in Dutch; the other files in the same pick
still go in. Remove a photo with the button on its tile; it asks once more
before it deletes. The line at the top names the photo the next 11:00 slot will
use, and each tile names the last day that photo was shown. An empty pool says
the newspaper stays up all day.

Photos are prepared when they are saved: 2160×3060, cover crop, baseline JPEG.
The original file is kept next to it so the crop can be changed later. The 11:00
wake only copies the prepared file. Changing the crop does not change a photo
the frame was already given today; it uses the new crop the next time that photo
is chosen. Dithering stays off; the panel dithers the JPEG itself.
`PLAYLIST_DITHER` accepts only `off`.

The page runs as the `enews` user and writes under `playlist/` itself (`ready/`,
`originals/` and `drafts/`). That user must be able to read `playlist/` and write
`playlist/`, `output/playlist/` and `data/`. `deploy/enews.service` lists
`playlist/` in `ReadWritePaths`, which covers those three directories. If
`PLAYLIST_DIR` is somewhere else, add that path to the unit as well or the
service fails with `status=226/NAMESPACE`. Unfinished uploads in `drafts/` are
removed when they are saved, discarded, or after 12 hours.

One real day, with the service left running, is still the check that this works
on the frame. The morning log should offer the edition and name today's 11:00 in
UTC. At 11:00 the log should offer `playlist-YYYY-MM-DD.jpg`, the panel should
change, and the following wake in the log should be the next morning. Then
`npm run frame -- status` shows that photo as the last pull. If the panel stays
on the newspaper, the reply was "nothing new" (empty pool) or the filename was
reused. That day has not been done yet.

## When something fails

| Situation | What happens |
| --- | --- |
| One feed is down or slow | 15 s timeout, two retries, then that category is empty. The edition is still made. |
| No main story, or rendering fails | Nothing is stored. Retried every 10 minutes for an hour. |
| Edition not ready when the frame pulls | The frame is told "nothing new" and to come back in 30 minutes, at most three times that day. Those retries stay before the photo slot. After the last one, the photo slot is next when it is still ahead; otherwise tomorrow's paper. Yesterday's page stays up until something new is shown. |
| Photo pool empty at 11:00 | "nothing new", the newspaper stays, next wake is tomorrow's paper. `status` shows a warning. |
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
- **Image route**: serves only the current edition, the last offered edition, or the
  last offered playlist file, by exact name. It has no token check, because it is
  not known whether the frame sends the token on the download. The newspaper is
  built from public feeds. A playlist file is a photo you added on the phone page.
- **Phone page**: its own port, its own passphrase (`PLAYLIST_UI_TOKEN`), compared
  in constant time. After that the phone keeps an HttpOnly cookie. The page is
  HTTP on the LAN, so the cookie is not Secure, and the page must not be given a
  public name. It is not protected with the pull token.
- **Rendering**: feed content is reduced to plain text paragraphs, JavaScript is off in
  the headless browser, and the browser may only load from public internet addresses.
  A manipulated feed therefore cannot make the renderer call the frame or other
  devices on the LAN.
