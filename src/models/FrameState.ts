/** Which wake the frame was answering. A one-off rehearsal is recorded as `paper`. */
export type FrameSlot = 'paper' | 'photo';

/** What the pull server remembers about the frame. Stored in `data/frame-state.json`. */
export interface FrameState {
    /** The most recent accepted `/eink_pull`. */
    lastPull?: {
        at: string;
        deviceId: string;
        pullId: string;
        battery: number | null;
        reply: 'show' | 'none';
        edition: string | null;
        /** The wake time the frame was given in that reply. */
        nextCronTime: string;
        /** The slot this pull was for. Missing on files written before the photo slot existed. */
        slot?: FrameSlot;
    };
    /** The image most recently handed out in a SHOW reply. */
    offered?: {
        name: string;
        pullId: string;
        at: string;
        slot?: FrameSlot;
    };
    /** The last complete image download. */
    downloaded?: {
        name: string;
        at: string;
    };
    /** The last `/eink_signal` that matched an offer. */
    signal?: {
        pullId: string;
        success: boolean;
        at: string;
    };
    /** Edition file name the frame is assumed to be showing. */
    shownEdition?: string | null;
    /** Extra wake-ups handed out on a day whose edition was not ready. */
    retry?: {
        date: string;
        count: number;
    };
}
