# Plan: afternoon photo after the newspaper

Implemented. Human setup is in `docs/frame-setup.md`. This file is the design the code follows.

The two-slot day has not been confirmed on the real frame. Only one morning newspaper pull has been seen (Living Room, firmware 0.3.1, panel EL285TW2). Do not describe the 11:00 photo change as already seen on the frame.

## What the user wants

The frame shows the newspaper from the morning pull until about 11:00. At 11:00 it switches to one vacation photo and keeps that photo until the next morning's newspaper. The photo is chosen from a pool on the Linux machine, a different one most days.

The BLOOMIN8 phone-app playlist cannot do the 11:00 switch. Official support ("Playlist or Schedule is set, but the Canvas doesn't change images") says a playlist only runs when Upstream Configuration is off and empty. `npm run frame -- arm` turns that upstream on, and the frame then sleeps until the `next_cron_time` this server sends. Leave the app playlist alone. Do not turn upstream off to make the app playlist run.

## What already works

Schedule Pull on the real frame (Living Room, firmware 0.3.1, panel EL285TW2, 2160×3060) has completed one pull. The server answers `/eink_pull` with a JPEG URL and a future `next_cron_time`. The frame downloads it, paints it, and sleeps until that time.

Today there is one slot, `FRAME_PULL_TIME` (07:30, `EDITION_TZ`). `FramePullService.nextWake` always aims at the next 07:30, except when today's edition is missing: then it asks the frame to come back in 30 minutes, at most three times. `handlePull` offers `EditionStore.current()` only when `shownEdition` is a different filename. The same filename is not sent again, because the frame can keep a cached image for a reused name.

`/frame/:name` serves only the current edition or the last offered name (`servable`). One buffer, exact `Content-Length`, baseline JPEG, no token on that route.

## Scheduling

Two slots per day, local to `EDITION_TZ`. Times are config, not hardcoded:

| Slot | Config | Default | What is served |
| --- | --- | --- | --- |
| paper | `FRAME_PULL_TIME` | `07:30` | today's edition, same rules as now |
| photo | `PLAYLIST_PULL_TIME` | `11:00` | one playlist image |

`PLAYLIST_PULL_TIME` empty means the feature is off and every current behaviour stays, including "next wake is the next 07:30".

The frame does not know about slots. It only knows the next absolute time we put in `next_cron_time`. Chaining is entirely in `FramePullService`:

- A paper pull whose image is shown (or refused as already shown) sets the next wake to today's photo slot, when that slot is still in the future.
- A photo pull sets the next wake to tomorrow's paper slot.
- There is no third wake. One photo stays up all afternoon, evening and night. More wakes would cost battery and were not asked for.
- Every accepted pull still gets a `next_cron_time` in the future. A missing one strands the frame.

Decide the slot from the appointment, not from the wall clock alone. The frame wakes up to 30 minutes early (`EARLY_WAKE_WINDOW_MS` is 45 minutes). An early paper wake must still be the paper, not the photo. Remember the slot in `data/frame-state.json` on the offer (`slot: "paper" | "photo"`). On the next pull, the slot due is the one named by the previous `nextCronTime` when that time matches a slot. `arm --in` / `arm --at` is a one-off appointment: serve the paper if an edition exists, then chain to the next real slot after now.

`npm run frame -- arm` with no flags arms the next slot that is still far enough ahead (`EARLY_WAKE_WINDOW_MS`), not always the next 07:30. At 08:00 that is today's 11:00 photo. At 01:00 it is today's 07:30 paper. After that pull, the reply does the chaining above.

Paper-not-ready retries stay "+30 minutes, at most three", and must not be placed on or after the photo slot. If the edition is still missing at the last legal retry, answer "nothing new", keep yesterday's page, and use the photo slot as the next wake when it is still ahead. The photo then shows. The next paper is tomorrow.

An empty playlist at the photo slot is "nothing new": the newspaper stays up, the next wake is tomorrow's paper slot, and `status` shows a warning. Do not fail the HTTP pull.

A missed pull is still an error 90 minutes after the `nextCronTime` we sent (`PULL_GRACE_MS`). That already covers both slots once `nextCronTime` is the photo time.

## Images the frame is given

Keep playlist files out of `output/editions/`. `EditionStore.current()` must remain the newspaper. A photo published into the edition store would become "the current edition" and the morning rules would offer it again.

- Source pool: `playlist/` (config `PLAYLIST_DIR`), read by the service.
- Prepared files, written at add time: `playlist/ready/<id>.jpg`.
- The file the frame actually downloads, written when the photo slot is offered: `output/playlist/playlist-YYYY-MM-DD.jpg`, then `-2`, `-3` if the slot is offered again that day. New name every offer, even when the same source photo is picked again. `EditionStore`'s comment is the reason.

`servable` must return that offered playlist file by exact name, and still refuse every other name. Same response rules as the edition: `image/jpeg`, exact `Content-Length`, `Cache-Control: no-store`, no redirect, no chunked encoding. `recordDownload` may set `shownEdition` to the playlist name. The next paper has a different name, so the morning SHOW still happens.

Prepare when the photo is saved, not at 11:00. The wake should only copy a file that is already the right size.

Prepared JPEG, matching the newspaper that already painted on this panel:

- 2160×3060, portrait.
- Baseline JPEG, not progressive. Quality around 90.
- Default crop is cover: scale until the panel is full, cut the overflow, centred. The phone can slide that window left or right (`focusX` 0–1) and zoom in from 1× to 3×. The vertical position stays centred. A `fit` mode (letterbox) is not offered.
- The original bytes stay in `playlist/originals/<id>` so the same crop can be changed later. `playlist/ready/<id>.json` stores the label, zoom and focusX. A photo saved before originals existed cannot be recropped.
- Reject a file that is not a decodable image, or that is empty.

## How pictures get into the pool

The phone is the management tool. A page on the home Wi-Fi shows the pool as a grid of the prepared photos. Adding photos is the phone's own photo picker, several at a time. Each file is staged in `playlist/drafts/` and opened in a frame the shape of the panel: drag it left or right, or zoom in, then save. The same editor opens from a tile already in the list. Removing a tile asks for a second tap, then deletes the prepared file and the original. The page names the photo the next 11:00 slot would use, and the last day each photo was shown. An empty pool says the newspaper stays up all day. A draft that is never saved is removed after 12 hours. Without JavaScript the form still uploads, using the centred crop.

The page is a second HTTP listener, started with the service, not a route on the pull server. The pull server stays without a login, and `/frame/:name` stays a bare JPEG for the frame. The page binds to `FRAME_SERVER_BIND` on `PLAYLIST_UI_PORT` (default `8091`). It refuses `0.0.0.0` and `::`, the same rule as the pull server. It is only reachable on the home LAN. On this Linux machine `8080` is the frame server and `8081` is published by the `tvtracker-gluetun` container. `8091` had no listener when checked on 2026-12-05.

Access is one passphrase, `PLAYLIST_UI_TOKEN` in `.env`, compared in constant time. The first visit is a single field; the phone then keeps an HttpOnly, SameSite=Lax cookie long enough that it is not asked again on later visits. Do not reuse `BLOOMIN8_PULL_TOKEN`. That value sits on the frame and travels in clear text. Thumbnails, drafts, the crop preview, upload, and remove all require the cookie. There is no account system. The page is HTTP on the LAN, so the cookie is not `Secure`, and the page must not be given a public name. Human setup (the bookmark and where the passphrase lives) goes in `docs/frame-setup.md` when this is built.

Each accepted photo is prepared when it is saved, then stored as `playlist/ready/<id>.jpg`, with the original filename as the label. The running pull service only reads the `.jpg` files in that directory, so saving while it is up is safe. Drafts and originals live beside it (`playlist/drafts/`, `playlist/originals/`) and are never offered to the frame. A file that does not decode, or that is empty, is refused with a Dutch message; the other files in the same pick still go in. Accept JPEG, PNG, and HEIC, because a phone library sends HEIC. Cap the upload (30 MB is enough for a phone photo). Changing the crop rewrites the prepared JPEG only. A photo already offered today stays as it was copied; the frame gets the new crop the next time that photo is chosen.

Removing a tile deletes that prepared file and its original. A history entry whose file is gone is skipped at pick time.

There is no shell workflow for adding and removing photos. Prepare, pick, and history live in the playlist module; the page calls them. New user-facing text goes in `src/resources/strings.ts`, Dutch.

Picking, when the photo slot is offered:

- Mode `random` (default): uniform among ready files that are not in the recent history.
- History length defaults to the pool size minus one, so a photo is not repeated until the others have been used. A pool of one repeats every day, with a new dated filename so the frame repaints.
- Record the pick in `data/playlist-state.json` (shown id, date, published filename). Write temp-file then rename, same as the other state files. A corrupt file is set aside and the history starts empty.
- Do not use `data/seenTitles.json`. That list is for headlines.

Ownership on the server: the page runs as the `enews` user and writes the prepared files, originals and drafts itself. Those three sit under `playlist/`. That user must be able to read `playlist/` and write `playlist/`, `output/playlist/` and `data/`. `deploy/enews.service` `ReadWritePaths` lists `playlist/`, which covers `ready/`, `originals/` and `drafts/`. If `PLAYLIST_DIR` is somewhere else, add that path too or the unit fails with `status=226/NAMESPACE`.

`npm run frame -- status` gains three lines under the local half: playlist on or off, the photo slot's next wake, and the last photo id. It still must not print the pull token.

## Dithering

Leave it off. This panel already dithered the newspaper JPEG itself during the rehearsal on 2026-12-04. The pull API only accepts the JPEG we serve. Pre-dithering and then JPEG-compressing smears the dots. The E-Ink Hub note for this brand is the same: send a full-colour baseline JPEG and let the Canvas dither.

When a custom dither is wanted later, add it as an ingest step on playlist photos only, behind `PLAYLIST_DITHER=off` by default. Do not run it on the newspaper. Shape it as one function: RGB 2160×3060 in, baseline JPEG bytes out, called when a photo is uploaded, result stored in `playlist/ready/`. The 11:00 path stays a file copy. The first implementation is a named no-op (`off`). A real algorithm (a Spectra 6 palette is the likely one for EL285TW2) is a separate change and is not done until a prepared sample has been pulled onto this frame and looked at. If it looks worse than `off`, keep `off`.

Do not read dither settings from the phone app. The app is not in this path.

## Code to touch

- `src/services/FramePullService.ts` — slot choice, next wake, which file is fresh, `servable` for the playlist name. This is the behaviour. Keep it free of sockets, as now.
- `src/models/FrameState.ts` — slot on the offer and on `lastPull`.
- `src/frameServer.ts` — only if `servable` needs a path that is not an `EditionStore` entry. Prefer extending the return type over a second route.
- `src/config.ts`, `.env.example` — `PLAYLIST_PULL_TIME`, `PLAYLIST_DIR`, `PLAYLIST_UI_PORT`, `PLAYLIST_UI_TOKEN`. Empty pull time disables the photo slot and the page.
- `src/services/FrameCommands.ts` — `arm` targets the next slot; `status` prints the playlist lines.
- New playlist module under `src/services/` for prepare, pick, and history.
- A separate listener for the phone page (grid, upload, remove, next-pick line, passphrase cookie). Started from `src/scheduler.ts`. Not mounted on the pull server.
- `src/resources/strings.ts` — every new log line and page sentence.
- `deploy/enews.service` — `ReadWritePaths` for the new directories.
- `__tests__/src/services/FramePullService.test.ts` — the cases below. Temporary directories only. Do not point tests at `data/`, `output/`, or the real frame.

## Tests that must exist before calling it done

- Paper pull at 07:30 offers the edition and `next_cron_time` is today 11:00 as UTC (`10:00Z` in winter, `09:00Z` in summer, for `Europe/Amsterdam`).
- Photo pull at 11:00 offers the dated playlist JPEG and the next wake is tomorrow 07:30.
- The same playlist source on the next day gets a new filename.
- Empty pool: photo pull is "nothing new", newspaper name stays `shownEdition`, next wake is tomorrow's paper.
- A wake 20 minutes before 07:30 is still the paper. A wake 20 minutes before 11:00 is still the photo.
- Edition missing at 07:30 schedules +30 minutes, and that time is before 11:00. It never replaces the photo slot.
- `PLAYLIST_PULL_TIME` empty: next wake after the paper is tomorrow 07:30, and no playlist file is read.
- `/frame/<playlist name>` returns the offered file. A neighbour filename returns 404.
- The phone page refuses a request without the cookie and writes nothing. An upload of a real JPEG appears in `playlist/ready/`. A non-image is refused.

## Verify on the frame, after the tests

One real day, service left running. Morning log offers the edition and names today's 11:00 UTC time. At 11:00 the log offers `playlist-YYYY-MM-DD.jpg`, the panel changes, and the following wake in the log is the next morning. Then `npm run frame -- status` shows the photo as the last pull. If the panel stays on the newspaper, the reply was "nothing new" or the filename was reused.

## Do not

- Do not turn Schedule Pull off, and do not drive the 11:00 change from the phone app.
- Do not add a slideshow, or a dither that runs on the newspaper.
- Do not mount the phone page on the pull server, and do not protect it with `BLOOMIN8_PULL_TOKEN`.
- Do not publish playlist JPEGs through `EditionStore`.
- Do not describe the two-slot schedule as already confirmed on the frame. Only the single morning pull has been seen.
