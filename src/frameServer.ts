import fs from 'fs';
import http from 'http';
import express, { NextFunction, Request, Response } from 'express';
import { strings } from '@src/resources/strings';
import { FrameServerSettings } from '@src/config';
import { FramePullService, FrameReply } from '@services/FramePullService';
import { normalizeIp } from '@utils/NetworkGuard';
import { tokenMatches } from '@utils/Token';

export interface FrameAppOptions {
    token: string;
    /** When set, requests from any other address are refused. */
    allowedSourceIp?: string;
    now?: () => Date;
}

function queryValue(value: unknown): string | undefined {
    return typeof value === 'string' && value.length > 0 ? value.slice(0, 128) : undefined;
}

/**
 * The three routes of the BLOOMIN8 Schedule Pull protocol:
 *
 * - `GET /eink_pull`   the frame asks what to show and when to wake next
 * - `GET /frame/:name` the frame downloads the JPEG named in the pull reply
 * - `GET /eink_signal` the frame reports whether it painted the image
 *
 * The frame sends its token only to the two control routes, so the image route is
 * guarded by source address and by serving nothing but the current edition
 * or the playlist file last offered.
 */
export function createFrameApp(service: FramePullService, options: FrameAppOptions): express.Express {
    const app = express();
    app.disable('x-powered-by');
    app.disable('etag');
    const clock = (): Date => (options.now ? options.now() : new Date());

    const send = (res: Response, reply: FrameReply): void => {
        res.status(reply.httpStatus)
            .set('X-Server-Timestamp', String(Math.floor(clock().getTime() / 1000)))
            .set('Cache-Control', 'no-store')
            .json(reply.body);
    };
    const refuse = (res: Response, status: number, message: string): void => {
        send(res, { httpStatus: status, body: { status, type: 'ERROR', message } });
    };
    const fromFrame = (req: Request): boolean =>
        !options.allowedSourceIp || normalizeIp(req.socket.remoteAddress) === options.allowedSourceIp;

    const requireToken = (req: Request, res: Response, next: NextFunction): void => {
        if (!tokenMatches(req.get('X-Access-Token'), options.token)) {
            console.warn(strings.frameRejectedToken(normalizeIp(req.socket.remoteAddress), req.path));
            refuse(res, 401, strings.frameReplyUnauthorized);
            return;
        }
        next();
    };
    const requireFrameAddress = (req: Request, res: Response, next: NextFunction): void => {
        if (!fromFrame(req)) {
            console.warn(strings.frameRejectedSource(normalizeIp(req.socket.remoteAddress), req.path));
            refuse(res, 403, strings.frameReplyForbidden);
            return;
        }
        next();
    };

    app.get('/eink_pull', requireToken, (req, res) => {
        const deviceId = queryValue(req.query.device_id);
        if (deviceId && !service.isKnownDevice(deviceId)) {
            console.warn(strings.frameRejectedDevice(deviceId));
            refuse(res, 400, strings.frameReplyUnknownDevice);
            return;
        }
        if (!fromFrame(req)) {
            console.warn(strings.frameRejectedSource(normalizeIp(req.socket.remoteAddress), req.path));
            refuse(res, 403, strings.frameReplyForbidden);
            return;
        }

        const batteryRaw = queryValue(req.query.battery);
        const battery = batteryRaw !== undefined && /^\d{1,3}$/.test(batteryRaw) ? Number(batteryRaw) : null;
        const now = clock();
        try {
            send(res, service.handlePull({
                deviceId,
                pullId: queryValue(req.query.pull_id),
                cronTime: queryValue(req.query.cron_time),
                battery,
            }, now));
        } catch (error) {
            // Whatever went wrong here, the frame must leave with a wake time.
            const message = error instanceof Error ? error.message : String(error);
            console.error(strings.framePullFailed(message));
            send(res, service.nothingReply(service.nextPullTime(now)));
        }
    });

    app.get('/eink_signal', requireToken, requireFrameAddress, (req, res) => {
        const success = queryValue(req.query.success);
        try {
            send(res, service.handleSignal({
                pullId: queryValue(req.query.pull_id),
                success: success === '1' || success === 'true',
            }, clock()));
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            console.error(strings.framePullFailed(message));
            refuse(res, 500, strings.frameReplyError);
        }
    });

    app.get('/frame/:name', requireFrameAddress, (req, res) => {
        const image = service.servable(req.params.name);
        if (!image) {
            refuse(res, 404, strings.frameReplyNotFound);
            return;
        }
        fs.readFile(image.path, (error, bytes) => {
            if (error) {
                console.error(strings.frameImageUnreadable(image.name, error.message));
                refuse(res, 404, strings.frameReplyNotFound);
                return;
            }
            if (req.method === 'GET') {
                res.once('finish', () => service.recordDownload(image.name, clock()));
            }
            // One buffer with an exact Content-Length: no chunked encoding, no compression.
            res.status(200)
                .set('Content-Type', 'image/jpeg')
                .set('Content-Length', String(bytes.length))
                .set('Cache-Control', 'no-store')
                .end(bytes);
        });
    });

    app.use((_req, res) => {
        refuse(res, 404, strings.frameReplyNotFound);
    });

    return app;
}

/** Starts the pull server on the configured LAN address. Rejects when the address cannot be bound. */
export function startFrameServer(service: FramePullService, settings: FrameServerSettings): Promise<http.Server> {
    const app = createFrameApp(service, {
        token: settings.token,
        allowedSourceIp: settings.allowedSourceIp,
    });
    return new Promise((resolve, reject) => {
        const server = app.listen(settings.port, settings.bind);
        server.once('error', (error: NodeJS.ErrnoException) => {
            reject(new Error(strings.frameServerListenFailed(settings.bind, settings.port, error.code ?? error.message)));
        });
        server.once('listening', () => {
            console.log(strings.frameServerRunning(settings.bind, settings.port, settings.publicUrl));
            resolve(server);
        });
    });
}
