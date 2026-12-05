import { PLAYLIST_MAX_ZOOM } from '@services/PlaylistImage';
import { PlaylistPhoto } from '@services/PlaylistLibrary';
import { strings } from '@src/resources/strings';

/** Matches the upload limit in the page server. A larger pick is refused. */
export const PLAYLIST_PAGE_MAX_FILES = 40;

export function renderLoginPage(error: string | null): string {
    const message = error ? `<p class="note">${escapeHtml(error)}</p>` : '';
    return layout(strings.playlistPageTitle, 'login-body', `
        <main class="login-card">
            <p class="eyebrow">${escapeHtml(strings.playlistEyebrow)}</p>
            <h1>${escapeHtml(strings.playlistPageTitle)}</h1>
            <p class="intro">${escapeHtml(strings.playlistPageIntro)}</p>
            ${message}
            <form method="post" action="/login">
                <label for="passphrase">${escapeHtml(strings.playlistLoginLabel)}</label>
                <input id="passphrase" name="passphrase" type="password" autocomplete="current-password" required>
                <button class="primary" type="submit">${escapeHtml(strings.playlistLoginButton)}</button>
            </form>
        </main>
    `);
}

export function renderPoolPage(
    photos: readonly PlaylistPhoto[],
    nextId: string | null,
    photoTime: string,
    notes: readonly string[],
): string {
    const next = nextId ? photos.find(photo => photo.id === nextId) : undefined;
    const noteBlock = notes.map(note => `<p class="note">${escapeHtml(note)}</p>`).join('');
    const summary = photos.length === 0
        ? `<div class="empty"><p>${escapeHtml(strings.playlistEmptyPool)}</p></div>`
        : `<section class="summary">
            <img src="/thumb/${escapeHtml(next?.id ?? photos[0].id)}" alt="">
            <div>
                <p class="next">${escapeHtml(strings.playlistNextPhoto(next?.label ?? '', photoTime))}</p>
                <p class="count">${escapeHtml(strings.playlistCount(photos.length))}</p>
            </div>
        </section>`;
    const tiles = photos.map(photo => {
        const when = photo.lastShown
            ? strings.playlistLastShown(photo.lastShown)
            : strings.playlistNeverShown;
        const badge = photo.id === next?.id
            ? `<span class="badge">${escapeHtml(strings.playlistNextBadge)}</span>`
            : '';
        return `
            <li class="card${photo.id === next?.id ? ' is-next' : ''}">
                <button type="button" class="open-crop"
                    data-id="${escapeHtml(photo.id)}"
                    data-zoom="${photo.zoom}"
                    data-focus-x="${photo.focusX}"
                    data-original="${photo.hasOriginal ? '1' : '0'}"
                    data-label="${escapeHtml(photo.label)}"
                    aria-label="${escapeHtml(strings.playlistOpenCrop)}: ${escapeHtml(photo.label)}">
                    ${badge}
                    <img src="/thumb/${escapeHtml(photo.id)}" alt="${escapeHtml(photo.label)}">
                </button>
                <div class="meta">
                    <p class="name">${escapeHtml(photo.label)}</p>
                    <p class="when">${escapeHtml(when)}</p>
                    <form class="remove" method="post" action="/remove">
                        <input type="hidden" name="id" value="${escapeHtml(photo.id)}">
                        <button type="submit">${escapeHtml(strings.playlistRemove)}</button>
                    </form>
                </div>
            </li>`;
    }).join('');
    return layout(strings.playlistPageTitle, '', `
        <main>
            <header class="top">
                <p class="eyebrow">${escapeHtml(strings.playlistEyebrow)}</p>
                <h1>${escapeHtml(strings.playlistPageTitle)}</h1>
                <p class="intro">${escapeHtml(strings.playlistPageIntro)}</p>
            </header>
            <div class="notes">${noteBlock}<p id="page-note" class="note" hidden></p></div>
            ${summary}
            <form class="add" method="post" action="/upload" enctype="multipart/form-data">
                <label class="add-button" for="photos">${escapeHtml(strings.playlistAddButton)}</label>
                <input id="photos" class="file-input" name="photos" type="file" accept="image/jpeg,image/png,image/heic,image/heif,.heic,.heif,.jpg,.jpeg,.png" multiple>
                <p class="hint">${escapeHtml(strings.playlistAddHint)}</p>
                <noscript>
                    <p class="hint">${escapeHtml(strings.playlistNoScript)}</p>
                    <button class="primary" type="submit">${escapeHtml(strings.playlistAddButton)}</button>
                </noscript>
            </form>
            <ul class="grid">${tiles}</ul>
        </main>
        <div id="editor" class="editor" hidden>
            <div class="editor-card" role="dialog" aria-modal="true" aria-labelledby="editor-title">
                <header class="editor-bar">
                    <button type="button" id="editor-close" class="text-button">${escapeHtml(strings.playlistCropClose)}</button>
                    <div class="editor-heading">
                        <p id="editor-title"></p>
                        <p id="editor-progress"></p>
                    </div>
                </header>
                <p id="editor-status" class="note" hidden></p>
                <div class="stage">
                    <div id="frame" class="frame">
                        <img id="editor-img" alt="">
                    </div>
                </div>
                <p id="editor-hint" class="hint">${escapeHtml(strings.playlistCropDrag)}</p>
                <label class="slider" for="focus">
                    <span>${escapeHtml(strings.playlistCropPosition)}</span>
                    <input id="focus" type="range" min="0" max="1000" value="500" step="1">
                    <span class="ends"><span>${escapeHtml(strings.playlistCropLeft)}</span><span>${escapeHtml(strings.playlistCropRight)}</span></span>
                </label>
                <label class="slider" for="zoom">
                    <span>${escapeHtml(strings.playlistCropZoom)} <span id="zoom-value">1,0×</span></span>
                    <input id="zoom" type="range" min="100" max="${PLAYLIST_MAX_ZOOM * 100}" value="100" step="1">
                </label>
                <p class="later">${escapeHtml(strings.playlistCropLater)}</p>
                <div class="editor-actions">
                    <button type="button" id="editor-skip" class="quiet">${escapeHtml(strings.playlistCropSkip)}</button>
                    <button type="button" id="editor-reset" class="quiet">${escapeHtml(strings.playlistCropReset)}</button>
                    <button type="button" id="editor-save" class="primary">${escapeHtml(strings.playlistCropSave)}</button>
                </div>
            </div>
        </div>
    `, pageScript(clientCopy()));
}

function clientCopy(): string {
    return JSON.stringify({
        hint: strings.playlistCropHint,
        noSlide: strings.playlistCropNoSlide,
        drag: strings.playlistCropDrag,
        busy: strings.playlistCropBusy,
        failed: strings.playlistCropFailed,
        noOriginal: strings.playlistCropNoOriginal,
        progress: strings.playlistCropProgress,
        remove: strings.playlistRemove,
        removeConfirm: strings.playlistRemoveConfirm,
        fallbackName: strings.playlistFallbackName,
        save: strings.playlistCropSave,
        saveNext: strings.playlistCropSaveNext,
        tooMany: strings.playlistTooMany,
        maxZoom: PLAYLIST_MAX_ZOOM,
        maxFiles: PLAYLIST_PAGE_MAX_FILES,
    }).replace(/</g, '\\u003c');
}

function layout(title: string, bodyClass: string, body: string, script = ''): string {
    const klass = bodyClass ? ` class="${bodyClass}"` : '';
    return `<!DOCTYPE html>
<html lang="nl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#1e3a2f">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="${escapeHtml(title)}">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='7' fill='%231e3a2f'/%3E%3Crect x='11' y='5' width='10' height='22' rx='1.5' fill='%23f6f3ee'/%3E%3C/svg%3E">
<title>${escapeHtml(title)}</title>
<style>
:root {
    --bg: #ebe6dc;
    --surface: #fbfaf7;
    --ink: #1c1916;
    --muted: #6d665e;
    --line: #e3dcd2;
    --accent: #1e3a2f;
    --accent-ink: #f6f3ee;
    --danger: #8d3b32;
}
* { box-sizing: border-box; }
body {
    margin: 0;
    background:
        radial-gradient(1200px 480px at 50% -180px, #f7f4ee 0%, rgba(247, 244, 238, 0) 70%),
        var(--bg);
    color: var(--ink);
    font: 16px/1.45 "Segoe UI", "Avenir Next", "Helvetica Neue", sans-serif;
}
body.editing { overflow: hidden; }
button, input { font: inherit; color: inherit; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
main {
    width: min(880px, 100%);
    margin: 0 auto;
    padding: max(22px, env(safe-area-inset-top)) 16px calc(32px + env(safe-area-inset-bottom));
}
.eyebrow {
    margin: 0;
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.16em;
    text-transform: uppercase;
    color: var(--accent);
}
h1 {
    margin: 4px 0 0;
    font-size: 2rem;
    line-height: 1.05;
    letter-spacing: -0.03em;
}
.intro { margin: 8px 0 0; color: var(--muted); max-width: 40em; }
.note {
    margin: 12px 0 0;
    padding: 12px 14px;
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: 12px;
}
.summary {
    display: flex;
    gap: 14px;
    align-items: center;
    margin-top: 18px;
    padding: 12px;
    background: var(--surface);
    border-radius: 18px;
    box-shadow: 0 1px 2px rgba(28, 25, 22, 0.05), 0 12px 28px rgba(28, 25, 22, 0.05);
}
.summary img {
    width: 54px;
    aspect-ratio: 2160 / 3060;
    object-fit: cover;
    border-radius: 8px;
    background: #ddd8d0;
}
.summary .next { margin: 0; font-weight: 650; }
.summary .count { margin: 4px 0 0; color: var(--muted); font-size: 14px; }
.empty {
    margin-top: 18px;
    padding: 22px 16px;
    background: var(--surface);
    border-radius: 18px;
    color: var(--muted);
}
.empty p { margin: 0; }
.add { margin-top: 16px; }
.add-button, button.primary {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    min-height: 52px;
    border: 0;
    border-radius: 14px;
    background: var(--accent);
    color: var(--accent-ink);
    font-weight: 650;
    cursor: pointer;
}
.add-button:active, button.primary:active { transform: translateY(1px); }
.hint, .later { margin: 8px 2px 0; color: var(--muted); font-size: 13px; }
.later { margin-top: 12px; }
.file-input {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    border: 0;
}
.grid {
    list-style: none;
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 14px;
    margin: 18px 0 0;
    padding: 0;
}
.card {
    background: var(--surface);
    border-radius: 18px;
    overflow: hidden;
    box-shadow: 0 1px 2px rgba(28, 25, 22, 0.05), 0 10px 24px rgba(28, 25, 22, 0.05);
}
.card.is-next { box-shadow: 0 0 0 2px var(--accent), 0 10px 24px rgba(28, 25, 22, 0.06); }
.open-crop {
    display: block;
    position: relative;
    width: 100%;
    padding: 0;
    border: 0;
    background: #d9d3c8;
    cursor: pointer;
}
.open-crop img {
    display: block;
    width: 100%;
    aspect-ratio: 2160 / 3060;
    object-fit: cover;
    background: #d9d3c8;
}
.badge {
    position: absolute;
    top: 8px;
    left: 8px;
    padding: 4px 8px;
    border-radius: 999px;
    background: var(--accent);
    color: var(--accent-ink);
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
}
.meta { padding: 10px 12px 12px; }
.card .name {
    margin: 0;
    font-size: 14px;
    font-weight: 650;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.card .when { margin: 2px 0 0; color: var(--muted); font-size: 12px; }
.remove button {
    width: 100%;
    margin-top: 8px;
    min-height: 36px;
    border: 0;
    border-radius: 10px;
    background: transparent;
    color: var(--danger);
    font-size: 14px;
    cursor: pointer;
}
.remove button[data-confirm="yes"] { background: var(--danger); color: white; }
.login-body {
    min-height: 100dvh;
    display: grid;
    place-items: center;
    padding: 24px 16px;
}
.login-card {
    width: min(420px, 100%);
    padding: 28px 22px 22px;
    background: var(--surface);
    border-radius: 22px;
    box-shadow: 0 1px 2px rgba(28, 25, 22, 0.05), 0 18px 40px rgba(28, 25, 22, 0.08);
}
.login-card label { display: block; margin-top: 18px; font-weight: 600; }
.login-card input[type="password"] {
    display: block;
    width: 100%;
    min-height: 48px;
    margin: 8px 0 14px;
    padding: 0 14px;
    border: 1px solid var(--line);
    border-radius: 12px;
    background: white;
}
.editor {
    position: fixed;
    inset: 0;
    z-index: 30;
    display: flex;
    padding: max(8px, env(safe-area-inset-top)) 8px max(8px, env(safe-area-inset-bottom));
    background: rgba(22, 20, 17, 0.55);
}
.editor[hidden] { display: none; }
.editor-card {
    display: flex;
    flex-direction: column;
    width: min(480px, 100%);
    height: 100%;
    min-height: 0;
    margin: 0 auto;
    padding: 8px 14px 12px;
    overflow: hidden;
    background: var(--surface);
    border-radius: 22px;
    box-shadow: 0 24px 60px rgba(22, 20, 17, 0.28);
}
.editor-card > * { flex-shrink: 0; }
.editor-bar {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 40px;
    margin-bottom: 4px;
    padding: 0 76px;
}
.text-button {
    position: absolute;
    left: 0;
    min-height: 40px;
    padding: 0 8px;
    border: 0;
    background: transparent;
    color: var(--accent);
    font-weight: 650;
    cursor: pointer;
}
.editor-heading { min-width: 0; text-align: center; }
#editor-title {
    margin: 0;
    font-weight: 700;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
#editor-progress { margin: 0; color: var(--muted); font-size: 13px; }
.stage {
    display: flex;
    flex: 1 1 auto;
    align-items: center;
    justify-content: center;
    min-height: 0;
    padding: 8px;
    border-radius: 16px;
    background: #161411;
}
.frame {
    position: relative;
    width: auto;
    height: 100%;
    max-width: 100%;
    max-height: 100%;
    aspect-ratio: 2160 / 3060;
    overflow: hidden;
    background: #2c2824;
    touch-action: none;
    cursor: grab;
}
.frame.is-locked { cursor: default; }
.frame:active { cursor: grabbing; }
#editor-img {
    position: absolute;
    top: 0;
    left: 0;
    max-width: none;
    transform-origin: 0 0;
    -webkit-user-drag: none;
    user-select: none;
    pointer-events: none;
}
.slider { display: block; margin-top: 10px; }
.slider > span, .ends {
    display: flex;
    justify-content: space-between;
    color: var(--muted);
    font-size: 13px;
    font-weight: 600;
}
.ends { font-weight: 500; }
#zoom-value { font-variant-numeric: tabular-nums; }
input[type="range"] {
    width: 100%;
    height: 36px;
    margin: 2px 0 0;
    accent-color: var(--accent);
}
.editor-actions {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
    margin-top: 12px;
}
#editor-save { grid-column: 1 / -1; }
.editor-actions:has(#editor-skip[hidden]) #editor-save { grid-column: auto; }
.editor-actions button {
    width: auto;
    min-height: 48px;
    border-radius: 12px;
    font-weight: 650;
    cursor: pointer;
}
button.quiet {
    border: 1px solid var(--line);
    background: transparent;
}
button.primary:disabled, button.quiet:disabled { opacity: 0.45; cursor: default; }
@media (min-width: 720px) {
    .grid { grid-template-columns: repeat(3, 1fr); }
}
@media (min-width: 1040px) {
    .grid { grid-template-columns: repeat(4, 1fr); }
}
</style>
</head>
<body${klass}>
${body}
${script}
</body>
</html>`;
}

function pageScript(copyJson: string): string {
    return `<script>
(function () {
    var copy = ${copyJson};
    var editor = document.getElementById('editor');
    var frame = document.getElementById('frame');
    var img = document.getElementById('editor-img');
    var title = document.getElementById('editor-title');
    var progress = document.getElementById('editor-progress');
    var statusEl = document.getElementById('editor-status');
    var hint = document.getElementById('editor-hint');
    var focusInput = document.getElementById('focus');
    var zoomInput = document.getElementById('zoom');
    var zoomValue = document.getElementById('zoom-value');
    var saveButton = document.getElementById('editor-save');
    var skipButton = document.getElementById('editor-skip');
    var pageNote = document.getElementById('page-note');
    var photos = document.getElementById('photos');

    var mode = 'edit';
    var queue = [];
    var queueIndex = 0;
    var token = 0;
    var draftId = null;
    var editId = '';
    var objectUrl = null;
    var focusX = 0.5;
    var zoom = 1;
    var busy = false;
    var saveAllowed = false;
    var savedAny = false;
    var dragging = null;

    function clamp(value, min, max) {
        return Math.min(max, Math.max(min, value));
    }

    function formatZoom(value) {
        return value.toFixed(1).replace('.', ',') + '×';
    }

    function setStatus(message) {
        statusEl.hidden = !message;
        statusEl.textContent = message || '';
    }

    function setBusy(on) {
        busy = on;
        saveButton.disabled = on || !saveAllowed;
    }

    function showEditor() {
        editor.hidden = false;
        document.body.classList.add('editing');
    }

    function hideEditor() {
        editor.hidden = true;
        document.body.classList.remove('editing');
        clearImage();
    }

    function clearImage() {
        if (objectUrl) {
            URL.revokeObjectURL(objectUrl);
            objectUrl = null;
        }
        img.removeAttribute('src');
    }

    function setProgress() {
        if (mode !== 'add' || queue.length < 2) {
            progress.textContent = '';
            return;
        }
        progress.textContent = copy.progress
            .replace('{current}', String(queueIndex + 1))
            .replace('{total}', String(queue.length));
    }

    function setSaveLabel() {
        saveButton.textContent = mode === 'add' && queueIndex < queue.length - 1 ? copy.saveNext : copy.save;
    }

    function syncControls() {
        focusInput.value = String(Math.round(focusX * 1000));
        zoomInput.value = String(Math.round(zoom * 100));
        zoomValue.textContent = formatZoom(zoom);
        setSaveLabel();
        apply();
    }

    function apply() {
        var naturalW = img.naturalWidth;
        var naturalH = img.naturalHeight;
        var frameW = frame.clientWidth;
        var frameH = frame.clientHeight;
        if (!naturalW || !naturalH || !frameW || !frameH) {
            return;
        }
        var cover = Math.max(frameW / naturalW, frameH / naturalH);
        var dispW = naturalW * cover * zoom;
        var dispH = naturalH * cover * zoom;
        var overflowX = Math.max(0, dispW - frameW);
        var overflowY = Math.max(0, dispH - frameH);
        img.style.width = dispW + 'px';
        img.style.height = dispH + 'px';
        img.style.transform = 'translate(' + (-overflowX * focusX) + 'px, ' + (-overflowY / 2) + 'px)';
        var slide = overflowX >= 2;
        focusInput.disabled = !slide;
        frame.classList.toggle('is-locked', !slide);
        hint.textContent = slide ? copy.hint : copy.noSlide;
    }

    function loadImage(src) {
        return new Promise(function (resolve) {
            function finish(ok) {
                img.onload = null;
                img.onerror = null;
                resolve(ok);
            }
            img.onload = function () { finish(true); };
            img.onerror = function () { finish(false); };
            img.src = src;
        });
    }

    function readJson(res) {
        return res.text().then(function (text) {
            try {
                return JSON.parse(text);
            } catch (error) {
                return { ok: false, message: copy.failed };
            }
        });
    }

    function stageFile(file) {
        var body = new FormData();
        body.append('photos', file, file.name || copy.fallbackName);
        return fetch('/draft', { method: 'POST', body: body }).then(function (res) {
            return readJson(res).then(function (data) {
                if (!res.ok || !data.ok || !data.id) {
                    throw new Error(data.message || copy.failed);
                }
                return data;
            });
        });
    }

    function postForm(url, fields) {
        var body = new URLSearchParams();
        Object.keys(fields).forEach(function (key) {
            body.set(key, String(fields[key]));
        });
        return fetch(url, {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded;charset=UTF-8' },
            body: body,
        }).then(function (res) {
            return readJson(res).then(function (data) {
                if (!res.ok || !data.ok) {
                    throw new Error(data.message || copy.failed);
                }
                return data;
            });
        });
    }

    function discardQuiet(id) {
        fetch('/draft/' + id + '/discard', { method: 'POST' }).catch(function () { return undefined; });
    }

    function showQueueItem() {
        if (queueIndex >= queue.length) {
            hideEditor();
            if (savedAny) {
                window.location.reload();
            }
            return Promise.resolve();
        }
        var my = ++token;
        var file = queue[queueIndex];
        mode = 'add';
        editId = '';
        draftId = null;
        focusX = 0.5;
        zoom = 1;
        saveAllowed = false;
        skipButton.hidden = false;
        showEditor();
        title.textContent = file.name || copy.fallbackName;
        img.alt = title.textContent;
        setProgress();
        setStatus(copy.busy);
        setBusy(true);
        syncControls();
        clearImage();
        var localUrl = URL.createObjectURL(file);
        return loadImage(localUrl).then(function (localOk) {
            if (my !== token) {
                URL.revokeObjectURL(localUrl);
                return null;
            }
            if (localOk) {
                objectUrl = localUrl;
                setStatus('');
                apply();
            } else {
                URL.revokeObjectURL(localUrl);
            }
            return stageFile(file);
        }).then(function (staged) {
            if (!staged || my !== token) {
                if (staged && staged.id) {
                    discardQuiet(staged.id);
                }
                return null;
            }
            draftId = staged.id;
            if (img.naturalWidth) {
                return true;
            }
            return loadImage('/draft/' + staged.id + '/preview?ts=' + Date.now());
        }).then(function (ready) {
            if (my !== token || ready === null) {
                return;
            }
            if (!ready) {
                saveAllowed = false;
                setStatus(copy.failed);
                setBusy(false);
                return;
            }
            saveAllowed = true;
            setStatus('');
            setBusy(false);
            syncControls();
            requestAnimationFrame(apply);
        }).catch(function (error) {
            if (my !== token) {
                return;
            }
            saveAllowed = false;
            setStatus(error && error.message ? error.message : copy.failed);
            setBusy(false);
        });
    }

    function startAdd(files) {
        token += 1;
        if (draftId) {
            discardQuiet(draftId);
            draftId = null;
        }
        queue = files;
        queueIndex = 0;
        savedAny = false;
        return showQueueItem();
    }

    function openExisting(button) {
        token += 1;
        if (draftId) {
            discardQuiet(draftId);
            draftId = null;
        }
        mode = 'edit';
        editId = button.getAttribute('data-id') || '';
        var original = button.getAttribute('data-original') === '1';
        focusX = Number(button.getAttribute('data-focus-x'));
        zoom = Number(button.getAttribute('data-zoom'));
        if (!isFinite(focusX)) focusX = 0.5;
        if (!isFinite(zoom)) zoom = 1;
        zoom = clamp(zoom, 1, copy.maxZoom);
        focusX = clamp(focusX, 0, 1);
        skipButton.hidden = true;
        showEditor();
        title.textContent = button.getAttribute('data-label') || '';
        img.alt = title.textContent;
        setProgress();
        clearImage();
        syncControls();
        if (!original) {
            saveAllowed = false;
            setStatus(copy.noOriginal);
            setBusy(false);
            focusInput.disabled = true;
            zoomInput.disabled = true;
            return;
        }
        saveAllowed = false;
        setStatus(copy.busy);
        setBusy(true);
        var requested = editId;
        loadImage('/photo/' + editId + '/preview?ts=' + Date.now()).then(function (ok) {
            if (mode !== 'edit' || editId !== requested) {
                return;
            }
            if (!ok) {
                saveAllowed = false;
                setStatus(copy.failed);
                setBusy(false);
                return;
            }
            saveAllowed = true;
            setStatus('');
            setBusy(false);
            syncControls();
            requestAnimationFrame(apply);
        });
    }

    function onSave() {
        if (busy || !saveAllowed || (mode === 'add' && !draftId)) {
            return;
        }
        setBusy(true);
        skipButton.disabled = true;
        setStatus('');
        var pending = mode === 'add'
            ? postForm('/draft/' + draftId + '/save', { zoom: zoom, focusX: focusX })
            : postForm('/crop', { id: editId, zoom: zoom, focusX: focusX });
        pending.then(function () {
            if (mode === 'add') {
                draftId = null;
                savedAny = true;
                queueIndex += 1;
                skipButton.disabled = false;
                setBusy(false);
                return showQueueItem();
            }
            window.location.reload();
            return null;
        }).catch(function (error) {
            skipButton.disabled = false;
            setStatus(error && error.message ? error.message : copy.failed);
            setBusy(false);
        });
    }

    function onSkip() {
        if (mode !== 'add' || skipButton.disabled) {
            return;
        }
        token += 1;
        var id = draftId;
        draftId = null;
        queueIndex += 1;
        if (id) {
            discardQuiet(id);
        }
        showQueueItem();
    }

    function onClose() {
        token += 1;
        var id = draftId;
        draftId = null;
        if (id) {
            discardQuiet(id);
        }
        var reload = savedAny;
        savedAny = false;
        queue = [];
        hideEditor();
        if (reload) {
            window.location.reload();
        }
    }

    photos.addEventListener('change', function () {
        var files = photos.files ? Array.prototype.slice.call(photos.files) : [];
        photos.value = '';
        if (!files.length) {
            return;
        }
        if (files.length > copy.maxFiles) {
            pageNote.hidden = false;
            pageNote.textContent = copy.tooMany;
            return;
        }
        pageNote.hidden = true;
        startAdd(files);
    });

    document.querySelectorAll('.open-crop').forEach(function (button) {
        button.addEventListener('click', function () { openExisting(button); });
    });

    saveButton.addEventListener('click', onSave);
    skipButton.addEventListener('click', onSkip);
    document.getElementById('editor-close').addEventListener('click', onClose);
    document.getElementById('editor-reset').addEventListener('click', function () {
        focusX = 0.5;
        zoom = 1;
        syncControls();
    });
    focusInput.addEventListener('input', function () {
        focusX = clamp(Number(focusInput.value) / 1000, 0, 1);
        apply();
    });
    zoomInput.addEventListener('input', function () {
        zoom = clamp(Number(zoomInput.value) / 100, 1, copy.maxZoom);
        zoomValue.textContent = formatZoom(zoom);
        apply();
    });

    frame.addEventListener('pointerdown', function (event) {
        if (focusInput.disabled || busy) {
            return;
        }
        var frameW = frame.clientWidth;
        var naturalW = img.naturalWidth;
        var naturalH = img.naturalHeight;
        if (!frameW || !naturalW || !naturalH) {
            return;
        }
        var cover = Math.max(frameW / naturalW, frame.clientHeight / naturalH);
        var overflow = Math.max(0, naturalW * cover * zoom - frameW);
        if (overflow < 2) {
            return;
        }
        frame.setPointerCapture(event.pointerId);
        dragging = { id: event.pointerId, x: event.clientX, focus: focusX, overflow: overflow };
    });
    frame.addEventListener('pointermove', function (event) {
        if (!dragging || event.pointerId !== dragging.id) {
            return;
        }
        focusX = clamp(dragging.focus - (event.clientX - dragging.x) / dragging.overflow, 0, 1);
        focusInput.value = String(Math.round(focusX * 1000));
        apply();
    });
    function endDrag(event) {
        if (dragging && event.pointerId === dragging.id) {
            dragging = null;
        }
    }
    frame.addEventListener('pointerup', endDrag);
    frame.addEventListener('pointercancel', endDrag);
    window.addEventListener('resize', function () {
        if (!editor.hidden) {
            apply();
        }
    });
    document.addEventListener('keydown', function (event) {
        if (event.key === 'Escape' && !editor.hidden) {
            onClose();
        }
    });

    document.querySelectorAll('.remove').forEach(function (form) {
        form.addEventListener('submit', function (event) {
            var button = form.querySelector('button');
            if (button.getAttribute('data-confirm') !== 'yes') {
                event.preventDefault();
                button.setAttribute('data-confirm', 'yes');
                button.textContent = copy.removeConfirm;
            }
        });
    });
    document.addEventListener('click', function (event) {
        document.querySelectorAll('.remove button[data-confirm="yes"]').forEach(function (button) {
            if (button.closest('form') && button.closest('form').contains(event.target)) {
                return;
            }
            button.removeAttribute('data-confirm');
            button.textContent = copy.remove;
        });
    });
})();
</script>`;
}

function escapeHtml(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}
