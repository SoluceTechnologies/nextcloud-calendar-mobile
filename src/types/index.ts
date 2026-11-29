export type Account = {
    id: string;
    displayName: string;
    baseUrl: string;
    username: string;
    appPassword: string;
    davUserId: string;
    timezone?: string;
    email?: string;
};

export type CalendarMeta = {
    id: string;
    accountId: string;
    displayName: string;
    color: string;
    ctag: string;
    url: string;
    slug: string;
    isSubscribed?: boolean;
    isReadOnly?: boolean;
    sourceUrl?: string;
    supportsEvents?: boolean;
    order?: number;
    isShared?: boolean;
};

export type Attendee = {
    email: string;
    displayName?: string;
    partstat?: string;
    role?: string;
    rsvp?: boolean;
    cutype?: string;
    member?: string[];
    delegatedTo?: string[];
    delegatedFrom?: string[];
    sentBy?: string;
    scheduleAgent?: string;
    scheduleStatus?: string;
    scheduleForceSend?: string;
    extraParams?: Record<string, string | string[]>;
};

export type RecurrenceFreq = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';

export type RecurrenceRule = {
    freq: RecurrenceFreq;
    interval?: number;
    count?: number;
    until?: Date;
    byDay?: string[];
    byMonth?: number[];
    byWeekNo?: number[];
};

export type RecurrenceEditScope = 'this' | 'thisAndFollowing' | 'all';

export type EventAttachment = {
    uri?: string;
    base64?: string;
    inline?: boolean;
    digest?: string;
    filename?: string;
    fmttype?: string;
    size?: number;
    /** Nextcloud file id — written as X-NC-FILE-ID so the web app can preview. */
    fileId?: number;
};

/** A file picked on the device, buffered until the event is saved. */
export type PendingAttachment = {
    name: string;
    contentBase64: string;
    mimeType?: string;
    size?: number;
};

export type TalkRoomType = 'public' | 'private';

export type TalkOpenMode = 'app' | 'browser' | 'ask';

export type EventTransp = 'opaque' | 'transparent';

export type EventStatus = 'confirmed' | 'tentative' | 'cancelled';

export type CalendarEvent = {
    uid: string;
    href: string;
    calendarId: string;
    accountId: string;
    summary: string;
    description?: string;
    location?: string;
    dtstart: Date;
    dtend: Date;
    allDay: boolean;
    color: string;
    eventColor?: string;
    attendees: Attendee[];
    organizerEmail?: string;
    talkUrl?: string;
    geo?: { lat: number; lon: number };
    isRecurring: boolean;
    rrule?: string;
    recurrenceId?: Date;
    alarms?: number[];
    isTask?: boolean;
    taskStatus?: string;
    taskCompletedAt?: Date;
    taskPercent?: number;
    taskCompleted?: boolean;
    readOnly?: boolean;
    transp?: EventTransp;
    status?: EventStatus;
    attachments?: EventAttachment[];
};

export type CreateEventInput = {
    summary: string;
    calendarId: string;
    dtstart: Date;
    dtend: Date;
    allDay: boolean;
    description?: string;
    location?: string;
    geo?: { lat: number; lon: number };
    attendees: Attendee[];
    withTalkRoom: boolean;
    talkRoomType?: TalkRoomType;
    organizerEmail: string;
    organizerName: string;
    rrule?: RecurrenceRule;
    alarms?: number[];
    uid?: string;
    extraLines?: string[];
    transp?: EventTransp;
    status?: EventStatus;
    /** Device files to upload to Nextcloud and attach on save. */
    pendingAttachments?: PendingAttachment[];
    /** Files already on Nextcloud to attach by URI on save (no upload). */
    remoteAttachments?: EventAttachment[];
    /** Write new attachments as public `/s/<token>` links (for events with attendees). */
    shareAttachments?: boolean;
    /** Existing ATTACH properties to strip on save (edit only). */
    removedAttachments?: EventAttachment[];
};

export type CalendarAppStatus = 'unknown' | 'available' | 'unconfigured';

export type ServerCapabilities = {
    talkEnabled: boolean;
    calendarApp: CalendarAppStatus;
};

export type ViewMode = 'month' | 'week' | 'workweek' | '3days' | 'day' | 'schedule';
