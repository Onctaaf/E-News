const battery = (level: number | null): string => (level === null ? 'onbekend' : `${level}%`);

export const strings = {
    // Front page
    weatherUnknown: 'Weer onbekend',
    noMainStory: 'Geen hoofdartikel beschikbaar',

    // Edition job
    editionSkipped: 'Editie voor vandaag bestaat al',
    editionReady: 'Editie gegenereerd',
    trialReady: (filePath: string) =>
        `Proefeditie staat klaar op ${filePath}. Geziene koppen en volumenummer zijn niet aangepast.`,
    editionPublished: (name: string) => `Editie klaargezet voor het scherm: ${name}`,
    editionSourceEmpty: (filePath: string) => `Afbeelding ${filePath} ontbreekt of is leeg`,
    editionDateInvalid: (date: string) => `Ongeldige editiedatum: ${date}`,
    editionFailedRetry: (message: string, minutes: number, attempt: number, max: number) =>
        `Editie mislukt: ${message}. Nieuwe poging over ${minutes} minuten (${attempt}/${max}).`,
    editionFailedGaveUp: (message: string) =>
        `Editie mislukt: ${message}. Geen pogingen meer vandaag; de editie van gisteren blijft op het scherm.`,
    pageError: 'Er ging iets mis bij het maken van de pagina',
    schedulerStarted: (cron: string, timezone: string) =>
        `Dagelijkse editie gepland (${cron}, ${timezone})`,
    serverRunning: (url: string) => `Server draait op ${url}`,

    // Feeds, weather and rendering
    feedFailed: (category: string, message: string) =>
        `Feed ${category} mislukt: ${message}`,
    feedRetry: (category: string, attempt: number, message: string) =>
        `Feed ${category} gaf een fout (poging ${attempt}): ${message}. Opnieuw proberen.`,
    feedInvalid: 'Invalid feed format',
    itemSkipped: (link: string, message: string) =>
        `Item overgeslagen (${link}): ${message}`,
    itemIncomplete: 'titel of inhoud ontbreekt',
    itemLinkInvalid: (link: string) => `Invalid URL: ${link}`,
    weatherFailed: (message: string) => `Weer ophalen mislukt: ${message}`,
    weatherTimeout: (seconds: number) => `geen antwoord binnen ${seconds} seconden`,
    imagesPending: 'Afbeeldingen waren nog niet allemaal geladen',
    requestBlocked: (url: string) => `Verzoek geblokkeerd tijdens het renderen: ${url}`,
    seenTitlesCorrupt: (filePath: string, backup: string) =>
        `${filePath} is onleesbaar en is opzijgezet als ${backup}. Geziene koppen beginnen opnieuw.`,
    stateFileUnreadable: (filePath: string, message: string) =>
        `${filePath} is onleesbaar (${message}) en wordt genegeerd`,

    // Configuration
    urlInvalid: (value: string) => `Ongeldige URL: ${value}`,
    frameHostMissing: 'BLOOMIN8_HOST ontbreekt in .env (het adres van het scherm, bijvoorbeeld http://192.168.1.50)',
    frameTokenInvalid: (min: number) =>
        `BLOOMIN8_PULL_TOKEN ontbreekt of is korter dan ${min} tekens. Maak er een met: openssl rand -hex 32`,
    frameBindInvalid:
        'FRAME_SERVER_BIND moet het LAN-adres van deze machine zijn (bijvoorbeeld 192.168.1.25), niet leeg en niet 0.0.0.0',
    framePortInvalid: 'FRAME_SERVER_PORT moet een poortnummer tussen 1 en 65535 zijn',
    framePullTimeInvalid: (value: string) => `FRAME_PULL_TIME moet HH:MM zijn, kreeg "${value}"`,
    playlistPullTimeInvalid: (value: string) => `PLAYLIST_PULL_TIME moet HH:MM zijn of leeg, kreeg "${value}"`,
    playlistPullTimeSame: 'PLAYLIST_PULL_TIME moet een ander tijdstip zijn dan FRAME_PULL_TIME',
    playlistTokenInvalid: (min: number) =>
        `PLAYLIST_UI_TOKEN ontbreekt of is korter dan ${min} tekens. Zet een wachtzin in .env. Zonder fotolijst: zet PLAYLIST_PULL_TIME leeg (de standaard is 11:00).`,
    playlistTokenReused:
        'PLAYLIST_UI_TOKEN moet een andere wachtzin zijn dan BLOOMIN8_PULL_TOKEN. Die waarde staat op het scherm.',
    playlistPortInvalid: 'PLAYLIST_UI_PORT moet een poortnummer tussen 1 en 65535 zijn',
    playlistPortClash: 'PLAYLIST_UI_PORT moet een andere poort zijn dan FRAME_SERVER_PORT',
    playlistDitherUnsupported: (value: string) => `PLAYLIST_DITHER ondersteunt alleen "off", kreeg "${value}"`,
    frameSourceCheckOff:
        'BLOOMIN8_HOST is geen IP-adres: de controle op het bronadres van het scherm staat uit',

    // Pull server
    frameServerRunning: (bind: string, port: number, publicUrl: string) =>
        `Pull-server luistert op ${bind}:${port}; het scherm gebruikt ${publicUrl}`,
    frameServerListenFailed: (bind: string, port: number, code: string) =>
        `Pull-server kan niet luisteren op ${bind}:${port} (${code}). Klopt FRAME_SERVER_BIND en is het netwerk actief?`,
    frameDeviceNotPinned: (deviceId: string) =>
        `Pull van device_id ${deviceId}. Zet BLOOMIN8_DEVICE_ID=${deviceId} in .env om alleen dit scherm toe te laten.`,
    framePullShow: (name: string, level: number | null, next: string) =>
        `Pull: scherm krijgt ${name} (batterij ${battery(level)}), volgende pull ${next}`,
    framePullNothing: (level: number | null, next: string, todayReady: boolean) =>
        `Pull: niets nieuws${todayReady ? '' : ', editie van vandaag is nog niet klaar'} (batterij ${battery(level)}), volgende pull ${next}`,
    framePullPhotoEmpty: (level: number | null, next: string) =>
        `Pull: geen foto in de fotolijst, de krant blijft staan (batterij ${battery(level)}), volgende pull ${next}`,
    playlistEmpty: (time: string) =>
        `De fotolijst is leeg. Om ${time} blijft de krant op het scherm tot de volgende ochtend.`,
    playlistOfferFailed: (message: string) => `Foto klaarzetten mislukt: ${message}. De krant blijft staan.`,
    playlistStateCorrupt: (filePath: string, backup: string) =>
        `${filePath} is onleesbaar en is opzijgezet als ${backup}. De fotogeschiedenis begint opnieuw.`,
    playlistUiRunning: (bind: string, port: number) => `Fotolijst-pagina luistert op http://${bind}:${port}`,
    playlistUiListenFailed: (bind: string, port: number, code: string) =>
        `Fotolijst-pagina kan niet luisteren op ${bind}:${port} (${code}). Klopt PLAYLIST_UI_PORT?`,
    playlistLoginRejected: 'Fotolijst-pagina: wachtzin geweigerd',
    framePullFailed: (message: string) => `Fout bij het afhandelen van een verzoek van het scherm: ${message}`,
    frameDownloaded: (name: string) => `Scherm heeft ${name} opgehaald`,
    frameConfirmed: (name: string) => `Scherm bevestigt dat ${name} wordt getoond`,
    frameReportedFailure: (name: string) => `Scherm meldt dat het tonen van ${name} is mislukt`,
    frameSignalUnknown: (pullId: string) => `Bevestiging voor onbekende pull ${pullId} genegeerd`,
    frameRejectedToken: (address: string, path: string) =>
        `Verzoek ${path} van ${address} geweigerd: token ontbreekt of klopt niet`,
    frameRejectedSource: (address: string, path: string) =>
        `Verzoek ${path} van ${address} geweigerd: niet het adres van het scherm`,
    frameRejectedDevice: (deviceId: string) =>
        `Pull van onbekend device_id ${deviceId} geweigerd. Controleer BLOOMIN8_DEVICE_ID.`,
    frameImageUnreadable: (name: string, message: string) => `Editie ${name} kan niet worden gelezen: ${message}`,
    frameStateWriteFailed: (message: string) => `frame-state.json kan niet worden geschreven: ${message}`,
    frameNeverPulled:
        'Het scherm heeft nog nooit een pull gedaan. Maak het wakker en voer "npm run frame -- arm" uit.',
    frameMissedPull: (expected: string) =>
        `Het scherm had om ${expected} een pull moeten doen en heeft dat niet gedaan. Maak het wakker en voer "npm run frame -- arm" uit.`,
    frameNotDownloaded: (name: string) => `Het scherm kreeg ${name} aangeboden maar heeft de afbeelding niet opgehaald`,
    frameNotConfirmed: (name: string) => `Het scherm heeft ${name} opgehaald maar niet bevestigd dat het wordt getoond`,

    // Replies sent to the frame. Protocol text, kept ASCII.
    frameReplyShow: 'Image retrieved successfully',
    frameReplyNothing: 'No new image',
    frameReplySignal: 'Feedback recorded',
    frameReplyUnauthorized: 'Unauthorized',
    frameReplyForbidden: 'Source address not allowed',
    frameReplyUnknownDevice: 'Unknown device_id',
    frameReplyUnknownPull: 'Unknown pull_id',
    frameReplyMissingParameters: 'device_id and pull_id are required',
    frameReplyNotFound: 'Not found',
    frameReplyError: 'Internal error',

    // Frame client and command line
    frameUnreachable: (host: string, detail: string) =>
        `Scherm op ${host} is niet bereikbaar (${detail}). Waarschijnlijk slaapt het: maak het wakker met de BLOOMIN8-app of de knop op het scherm.`,
    frameHttpError: (path: string, status: number) => `Scherm antwoordde met HTTP ${status} op ${path}`,
    frameBadResponse: (path: string) => `Onverwacht antwoord van het scherm op ${path}`,
    frameUploadRejected: (status: number, detail: string) =>
        `Scherm kon de afbeelding niet verwerken (status ${status}): ${detail}`,
    frameUploadDone: (filename: string, gallery: string) =>
        `Afbeelding ${filename} staat op het scherm (galerij ${gallery})`,
    frameUploadUnconfirmed: (filename: string, body: string) =>
        `Afbeelding ${filename} is verstuurd, maar het scherm gaf geen status terug. Antwoord: ${body}`,
    cliUsage: [
        'Gebruik: npm run frame -- <opdracht>',
        '  status                 toont de laatste pull en, als het scherm wakker is, de instellingen ervan',
        '  arm                    zet schedule pull aan met het eerstvolgende slot (krant of foto)',
        '  arm --in <minuten>     zet schedule pull aan met een eerste pull over zoveel minuten (om te testen)',
        '  arm --at <UTC-tijd>    zet schedule pull aan met een eerste pull op bijvoorbeeld 2026-12-05T06:30:00Z',
        '  disarm                 zet schedule pull uit',
        '  push                   stuurt de huidige editie direct naar het scherm (het scherm moet wakker zijn)',
    ].join('\n'),
    cliUnknownCommand: (command: string) => `Onbekende opdracht: ${command}`,
    cliBadMinutes: '--in verwacht een aantal minuten groter dan 0',
    cliBadTime: '--at verwacht een UTC-tijd in de toekomst, bijvoorbeeld 2026-12-05T06:30:00Z',
    cliNoEdition: 'Er is nog geen editie om te versturen. Voer eerst "npm run generate" uit.',
    cliArmed: (url: string, cronTime: string) =>
        `Schedule pull staat aan. Het scherm haalt op bij ${url}; eerste pull om ${cronTime} (UTC).`,
    cliArmReminder: 'De dienst (npm start) moet op dat moment draaien en bereikbaar zijn voor het scherm.',
    cliArmNotApplied: 'Het scherm nam de instellingen niet over. Controleer de uitvoer van "npm run frame -- status".',
    cliDisarmed: 'Schedule pull staat uit.',
    cliStatusLocal: 'Dienst',
    cliStatusDevice: 'Scherm',
    cliStatusConfigProblem: (message: string) => `  instellingen onvolledig: ${message}`,
    cliStatusEdition: (name: string | null) => `  huidige editie: ${name ?? 'geen'}`,
    cliStatusNoPull: '  laatste pull: nog geen',
    cliStatusLastPull: (at: string, level: number | null, edition: string | null) =>
        `  laatste pull: ${at}, batterij ${battery(level)}, ${edition ? `kreeg ${edition}` : 'niets nieuws'}`,
    cliStatusNextPull: (next: string) => `  volgende pull verwacht: ${next}`,
    cliStatusDeviceId: (deviceId: string) => `  device_id: ${deviceId}`,
    cliStatusShown: (name: string | null) => `  op het scherm: ${name ?? 'onbekend'}`,
    cliStatusProblem: (severity: string, message: string) => `  ${severity === 'error' ? 'FOUT' : 'LET OP'}: ${message}`,
    cliStatusNoProblems: '  geen problemen bekend',
    cliStatusDeviceName: (name: string, version: string, screen: string) =>
        `  naam: ${name}, firmware ${version}, paneel ${screen}`,
    cliStatusResolution: (width: number, height: number, matches: boolean) =>
        `  resolutie: ${width}x${height} (${matches ? 'komt overeen met de editie' : 'WIJKT AF van de editie'})`,
    cliStatusBattery: (level: number | null) => `  batterij: ${battery(level)}`,
    cliStatusStorage: (freeMb: number, ready: boolean) =>
        `  vrije opslag: ${freeMb} MB${ready ? '' : ' (opslag is NIET gereed)'}`,
    cliStatusPull: (on: boolean) => `  schedule pull: ${on ? 'aan' : 'uit'}`,
    cliStatusUpstream: (url: string, matches: boolean) =>
        `  haalt op bij: ${url || '(niet ingesteld)'} (${matches ? 'deze dienst' : 'NIET deze dienst'})`,
    cliStatusToken: (matches: boolean) =>
        `  token: ${matches ? 'komt overeen met BLOOMIN8_PULL_TOKEN' : 'WIJKT AF van BLOOMIN8_PULL_TOKEN'}`,
    cliStatusNextWake: (next: string | null) => `  volgende wake: ${next ?? 'niet ingesteld'}`,
    cliStatusClock: (driftSeconds: number) => `  klok van het scherm wijkt ${driftSeconds} s af van deze machine`,
    cliStatusPullUnsupported: (message: string) => `  schedule pull kon niet worden uitgelezen: ${message}`,
    cliStatusPlaylist: (on: boolean) => `  fotolijst: ${on ? 'aan' : 'uit'}`,
    cliStatusPhotoWake: (next: string | null) => `  foto-slot: ${next ?? 'uit'}`,
    cliStatusLastPhoto: (id: string | null) => `  laatste foto: ${id ?? 'geen'}`,

    // Phone page for the afternoon photo. Dutch, shown on the home Wi-Fi only.
    playlistPageTitle: 'Fotolijst',
    playlistPageIntro: 'Na de krant toont het scherm één foto tot de volgende ochtend.',
    playlistLoginLabel: 'Wachtzin',
    playlistLoginButton: 'Openen',
    playlistLoginFailed: 'Wachtzin klopt niet.',
    playlistLoginRequired: 'Eerst de wachtzin invullen.',
    playlistEmptyPool: 'Er staan geen foto\'s klaar. De krant blijft de hele dag op het scherm.',
    playlistNextPhoto: (label: string, time: string) => `Volgende foto om ${time}: ${label}`,
    playlistLastShown: (date: string) => `laatst getoond op ${date}`,
    playlistNeverShown: 'nog niet getoond',
    playlistAddHint: 'JPEG, PNG of HEIC, tot 30 MB. Het kader kun je daarna nog verschuiven.',
    playlistAddButton: 'Foto\'s toevoegen',
    playlistNoScript: 'Kies de foto\'s hierboven. Zonder JavaScript worden ze in het midden bijgesneden.',
    playlistRemove: 'Verwijder',
    playlistRemoveConfirm: 'Zeker verwijderen?',
    playlistRemoved: 'Foto verwijderd.',
    playlistAdded: (name: string) => `${name} staat in de lijst.`,
    playlistRejected: (name: string) => `${name} is geen bruikbare foto en is niet toegevoegd.`,
    playlistTooBig: (name: string) => `${name} is groter dan 30 MB en is niet toegevoegd.`,
    playlistFileEmpty: (name: string) => `${name} is leeg en is niet toegevoegd.`,
    playlistNoneChosen: 'Geen bestand gekozen.',
    playlistTooMany: 'Te veel bestanden tegelijk. Voeg ze in een kleiner groepje toe.',
    playlistUploadFailed: (message: string) => `Toevoegen mislukt: ${message}`,
    playlistFallbackName: 'foto',
    playlistEyebrow: 'Middagfoto',
    playlistCount: (count: number) => (count === 1 ? '1 foto' : `${count} foto's`),
    playlistNextBadge: 'Volgende',
    playlistOpenCrop: 'Kader verschuiven',
    playlistEdit: 'Bijsnijden',
    playlistCropHint: 'Schuif de foto naar links of rechts. Inzoomen snijdt een kleiner stuk uit. Boven en onder blijven in het midden.',
    playlistCropNoSlide: 'Deze foto vult de breedte. Zoom in om naar links of rechts te schuiven.',
    playlistCropDrag: 'Sleep de foto in het kader.',
    playlistCropPosition: 'Links en rechts',
    playlistCropLeft: 'Links',
    playlistCropRight: 'Rechts',
    playlistCropZoom: 'Inzoomen',
    playlistCropSave: 'Bewaar',
    playlistCropSaveNext: 'Bewaar en verder',
    playlistCropReset: 'Midden',
    playlistCropClose: 'Sluiten',
    playlistCropSkip: 'Overslaan',
    playlistCropSaved: 'Bijsnijden opgeslagen.',
    playlistCropNoOriginal: 'Van deze foto is het origineel niet bewaard, dus het kader kan niet meer verschuiven.',
    playlistCropBusy: 'Foto voorbereiden…',
    playlistCropFailed: 'Dit lukte niet. Probeer het opnieuw.',
    playlistCropLater: 'Het scherm gebruikt deze uitsnede de volgende keer dat de foto aan de beurt is.',
    playlistCropProgress: '{current} van {total}',
};
