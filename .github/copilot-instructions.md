## Quick orientation

eNews builds one newspaper front page per day for a BLOOMIN8 28.5" colour e-ink frame (2160×3060, portrait). A Linux machine on the same network as the frame runs it.

Delivery is **Schedule Pull**: the frame sleeps with Wi-Fi off, wakes itself at a set time, calls a small HTTP server on the Linux machine, downloads the image it is pointed to, and sleeps until the next time it is given. The Linux machine never has to wake the frame. Setup, operation and troubleshooting for humans are in `docs/frame-setup.md`.

**Verification status.** The code is covered by unit tests and was exercised over HTTP against a local imitation of the frame's documented API. One Schedule Pull of the morning newspaper has completed on the real frame (Living Room, firmware 0.3.1, panel EL285TW2, 2160×3060). The afternoon photo slot has not been run on the frame. NordVPN and systemd have not been confirmed. The frame-side endpoints come from the official BLOOMIN8 API reference (v1.1.0); the reply format of `/eink_pull` comes from the `fwmone/bloomin8_pull` Home Assistant integration, which targets another BLOOMIN8 model. Treat protocol details that are not in that one pull as assumptions until `docs/frame-setup.md` ("Verify on the real frame") has been worked through.

## Commands

- `npm start` — the service (`src/scheduler.ts`): generates the edition at `EDITION_CRON` (default 07:00 Europe/Amsterdam), serves it to the frame, and watches for missed pulls. Refuses to start without `BLOOMIN8_PULL_TOKEN` (32+ characters) and `FRAME_SERVER_BIND`. With the photo slot on it also refuses to start without `PLAYLIST_UI_TOKEN` (8+ characters, not the pull token).
- `npm run generate` — one-shot edition. Exit 0 on success or same-day skip, 1 on failure. `-- --force` repeats today's edition. `npm run generate:trial` renders the JPEG while ignoring seen titles; it stores nothing and does not publish, so it can be repeated freely.
- `npm run frame -- status|arm|disarm|push` — talks to the frame directly (`src/frameCli.ts`). All but the local half of `status` need the frame awake.
- `npm run dev` — preview on `127.0.0.1:3000`. Returns HTML, stores nothing, publishes nothing.
- `npm test` — Jest.

## Daily flow

1. 07:00: `EditionPipeline.run()` fetches the feeds, picks stories, renders `output/frontpage.jpg`, publishes it as `output/editions/frontpage-YYYY-MM-DD.jpg`, and only then stores volume, date lock and seen titles.
2. 07:30 (`FRAME_PULL_TIME`): the frame calls `GET /eink_pull?device_id=&pull_id=&cron_time=&battery=` with header `X-Access-Token`.
3. The server answers HTTP 200 with `{"status":200,"type":"SHOW","message":"..","data":{"next_cron_time":"<UTC>","image_url":"<publicUrl>/frame/<name>"}}`, or `{"status":204,"message":"..","data":{"next_cron_time":"<UTC>"}}` when there is nothing new.
4. The frame downloads `GET /frame/<name>` and then calls `GET /eink_signal?pull_id=&success=1`.
5. When `PLAYLIST_PULL_TIME` is set (default 11:00), the 07:30 reply names today's photo slot. At that time the frame is given one JPEG from `playlist/ready/` (published as `output/playlist/playlist-YYYY-MM-DD.jpg`, a new name every offer) and the next wake is the following morning's paper. One photo stays up. An empty pool leaves the newspaper up. An empty `PLAYLIST_PULL_TIME` disables the photo slot and the phone page, and the next wake after the paper is tomorrow morning.

The edition is made only half an hour before the pull so it carries the morning's news. The frame may wake up to 30 minutes early (reported, not measured); a pull that arrives before the edition is ready gets "nothing new" and a wake time 30 minutes later, and that retry is not placed on or after the photo slot.

Every accepted pull must be answered with a `next_cron_time` in the future. Without one the frame has no next wake and has to be woken and re-armed by hand. `frameServer.ts` therefore answers "nothing new" with a wake time even when handling the pull throws.

The phone-app playlist cannot do the 11:00 switch while Schedule Pull is on. Do not turn upstream off to make it run. Design and constraints are in `docs/playlist-plan.md`. The slot is chosen from the appointment (`cron_time`, else the previous `nextCronTime`), not from the wall clock alone. `arm` with no flags arms the next slot that is still at least `EARLY_WAKE_WINDOW_MS` (45 minutes) ahead.

## Layout

Entry points:

- `src/scheduler.ts` — the service. Resolves frame settings, starts the pull server and (when the photo slot is on) the phone page, schedules the edition, catches up at start when today's cron time has passed, logs each frame problem once (checked every 15 minutes).
- `src/cli.ts` — one-shot edition.
- `src/frameCli.ts` — thin wiring for `npm run frame`. Logic is in `src/services/FrameCommands.ts`.
- `src/app.ts` — preview server. Calls the pipeline with `dryRun: true`.
- `src/createEditionPipeline.ts` — wiring: `createEditionPipeline`, `createEditionStore`, `createEditionState`, `createFramePullService`. The pull side reads the directories the pipeline writes, so `npm run generate` and a running service see each other's work.
- `src/config.ts` — environment via `dotenv` (`loadConfig`), plus `resolveFrameServerSettings` and `resolvePlaylistUi`. A missing playlist passphrase fails startup while the photo slot is on. See `.env.example`.

Edition:

- `src/services/EditionPipeline.ts` — fetch, pick, render, publish, then store state. A failed feed becomes an empty category. The run fails only when no main story can be chosen or rendering or publishing fails; then nothing is stored and the day can be retried.
- `src/services/EditionRunner.ts` — retries a failed run every 10 minutes, six times.
- `src/services/RssService.ts` — 15 s timeout and two retries per feed; drops items without title or content, and links that are not http(s).
- `src/services/WeatherService.ts` — Open-Meteo with a 10 s deadline. Failure gives the "weather unknown" text, never a failed edition.
- `src/services/HtmlService.ts` — fills `src/templates/NewTemplate.html` and `NewStyle.css`. Article content goes through `src/utils/ArticleText.ts` (`toPlainParagraphs`): plain escaped text in `<p>` elements, no other markup from the feed survives.
- `src/services/ImageService.ts` — Puppeteer, viewport 2160×3060, JPEG quality 90. JavaScript is disabled and every request is screened by `src/utils/NetworkGuard.ts`: only `data:` URLs and http(s) URLs that resolve to public addresses load. Keep both in place; the frame's own API on the LAN has no authentication.
- `src/services/EditionState.ts` — `data/volume.txt`, `data/last-edition.txt`, `data/seenTitles.json`, `data/frame-state.json`. Writes are write-to-temp then rename. Volume and seen titles are seeded on first use from `src/services/volume.txt` and `src/services/seenTitles.json`, which are not written at runtime.
- `src/services/StorageService.ts` — seen titles. A corrupt file is renamed to `<file>.corrupt-<timestamp>` and treated as empty.

Frame:

- `src/services/DisplayPublisher.ts` — `EditionStorePublisher` (default; puts the edition where the frame pulls from) and `Bloomin8UploadPublisher` (direct upload, used by `frame push`).
- `src/services/EditionStore.ts` — `output/editions/`. Atomic copy, dated names (`-2`, `-3` for same-day re-runs, because the frame can show a cached image for a reused name), keeps the two newest.
- `src/services/FramePullService.ts` — all pull decisions, no sockets: which image to offer, the next wake time, retries when today's edition is not ready (30 minutes, three per day, never on or after the photo slot), and `problems()` for the watchdog and `status`. Constants for the windows are at the top of the file. With `photoTime` unset, the next wake stays the next paper slot.
- `src/services/PlaylistLibrary.ts` — prepare at upload, pick, and history (`data/playlist-state.json`). `src/services/PlaylistImage.ts` — cover-crop to 2160×3060 and baseline JPEG. `encodePlaylistJpeg` is the dither seam; only `off` exists, and it does not touch the newspaper.
- `src/playlistServer.ts` — the phone page, its own listener on `PLAYLIST_UI_PORT` (default 8091). Passphrase cookie. Not mounted on the pull server. Not `BLOOMIN8_PULL_TOKEN`.
- `src/frameServer.ts` — Express routes `/eink_pull`, `/eink_signal`, `/frame/:name`. Checks, in order: token, `device_id`, source address. `/frame/:name` serves the current edition, the last offered edition, or the last offered playlist file, by exact name.
- `src/services/Bloomin8Client.ts` — HTTP client for the frame: `deviceInfo`, `pullSettings`, `configurePull`, `upload`. Errors are `Bloomin8Error` with `kind` `unreachable | http | response | device`.
- `src/models/FrameState.ts` — shape of `data/frame-state.json`, including `slot` on the offer and on `lastPull`.
- `src/utils/ZonedTime.ts` — local time in a zone to UTC and back (the frame takes UTC, the schedule is local). `src/utils/Token.ts` — constant-time token comparison. `src/utils/Scheduler.ts` — node-cron wrapper and `missedToday`.

Other:

- `src/resources/strings.ts` — all user-facing Dutch copy, log lines and CLI output. New text goes here. The `frameReply*` entries are protocol text sent to the frame and stay ASCII English.
- `deploy/enews.service` — systemd unit, a draft that has never been started.

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `EDITION_CRON` / `EDITION_TZ` | `0 7 * * *` / `Europe/Amsterdam` | When the edition is generated. |
| `OUTPUT_PATH` / `DATA_DIR` | `output/frontpage.jpg` / `data` | Editions are published to `editions/` next to `OUTPUT_PATH`. |
| `BLOOMIN8_HOST` | none | The frame. As an IP literal it also enables the source-address check. |
| `BLOOMIN8_PULL_TOKEN` | none, required for `npm start` | Shared secret, 32+ characters. |
| `BLOOMIN8_DEVICE_ID` | none | When set, only this frame may pull. |
| `FRAME_SERVER_BIND` | none, required for `npm start` | LAN address to listen on. `0.0.0.0` and `::` are refused. |
| `FRAME_SERVER_PORT` | `8080` | |
| `FRAME_PUBLIC_URL` | `http://<bind>:<port>` | Base URL the frame is told to use. |
| `FRAME_PULL_TIME` | `07:30` | Morning paper pull, local to `EDITION_TZ`. |
| `PLAYLIST_PULL_TIME` | `11:00` | Afternoon photo. Empty disables the photo slot and the phone page. |
| `PLAYLIST_DIR` | `playlist` | Source pool. Prepared files are `playlist/ready/<id>.jpg`. |
| `PLAYLIST_UI_PORT` | `8091` | Phone page. Same bind address as the pull server, never a wildcard. |
| `PLAYLIST_UI_TOKEN` | none | Passphrase for that page, at least 8 characters, not the pull token. |
| `PLAYLIST_DITHER` | `off` | Only `off` is implemented. |
| `BLOOMIN8_GALLERY` / `BLOOMIN8_SHOW_NOW` | `default` / on | Only for `frame push`. |
| `PUPPETEER_NO_SANDBOX` | off | Containers only. |

## Security constraints to keep

- The frame's API is unauthenticated and unencrypted; this cannot be fixed here. The pull token is readable from the frame and travels in clear text, so the source-address and `device_id` checks back it up.
- The pull server binds to one LAN address, never a wildcard, so it is not exposed on the NordVPN or Meshnet interfaces of the host. NordVPN on the host may block inbound LAN traffic; see `docs/frame-setup.md`.
- `/frame/:name` has no token check (it is not known whether the frame sends the token on the download). It serves only the current edition, the last-offered edition, or the last-offered playlist file, by exact name.
- The phone page is a second listener. Its passphrase is compared in constant time and then kept in an HttpOnly, SameSite=Lax cookie that is not `Secure` (the page is HTTP on the LAN). Do not publish that page under a public name, and do not protect it with the pull token.
- The CLI never prints the pull token or the playlist passphrase, only whether the frame's copy of the pull token matches.
- Feed content is untrusted: keep `toPlainParagraphs`, the disabled JavaScript and the request screening.

## State and preview

`ItemPicker` reads seen titles from the injected `StorageService` and writes them only through `remember`, which the pipeline calls after the edition is rendered and published. Preview passes `persist: false` and never calls `remember`, so refreshing localhost does not burn headlines or the issue number. `AdditionalData` only holds the volume it is given; it does not touch the disk.

## Tests

`npm test` runs Jest. Puppeteer, RSS, Open-Meteo and the frame are mocked or injected; `__tests__/src/frameServer.test.ts` uses real HTTP on `127.0.0.1` with a random port. Tests that need files use a temporary directory. Do not point tests at `data/`, `output/` or a real frame. `npm run generate` needs network access and a local Chromium (Puppeteer downloads one).

Do not schedule the edition on a GitHub-hosted runner: it cannot reach the frame. `.github/workflows/test.yml` stays pull-request unit tests only.

`src/frameCli.ts` sets `process.exitCode` instead of calling `process.exit()`: on Windows, exiting while `fetch` is still closing its connection aborts Node with an assertion and a wrong exit code.
