import type {ExpoConfig} from 'expo/config';
import {version} from './package.json';

const [major, minor, patch] = version.split('.').map(Number);

if (![major, minor, patch].every(Number.isInteger)) {
    throw new Error(
        `package.json: version "${version}" invalid`,
    );
}

const versionCode = 11200;

if (versionCode !== major * 10000 + minor * 100 + patch) {
    throw new Error(
        `app.config.ts: versionCode ${versionCode} does not match version "${version}" ` +
        `(expected ${major * 10000 + minor * 100 + patch})`,
    );
}

const config: ExpoConfig = {
    name: 'Nextcloud Calendar',
    slug: 'nextcloud-calendar',
    scheme: 'nextcloud-calendar',
    version,
    orientation: 'default',
    userInterfaceStyle: 'automatic',
    platforms: ['ios', 'android'],
    icon: './assets/icon.png',
    assetBundlePatterns: ['**/*'],

    ios: {
        supportsTablet: true,
        bundleIdentifier: 'com.soluce.nextcloud-calendar',
        icon: './assets/icon-ios.icon',
        infoPlist: {
            CFBundleDisplayName: 'Nextcloud Calendar',
            CFBundleLocalizations: ['en', 'fr', 'de', 'es', 'it', 'ru', 'pt', 'nl', 'oc', 'da', 'lb'],
            CFBundleAllowMixedLocalizations: true,
            LSApplicationQueriesSchemes: ['nextcloudtalk', 'comgooglemaps', 'waze'],
            ITSAppUsesNonExemptEncryption: false,
            NSAppTransportSecurity: {
                NSAllowsArbitraryLoads: true,
            },
            CFBundleDocumentTypes: [
                {
                    CFBundleTypeName: 'iCalendar File',
                    CFBundleTypeRole: 'Editor',
                    LSHandlerRank: 'Alternate',
                    LSItemContentTypes: [
                        'com.apple.ical.ics',
                        'com.soluce.nextcloud-calendar.ics',
                    ],
                },
            ],
            UTImportedTypeDeclarations: [
                {
                    UTTypeConformsTo: ['public.data', 'public.content'],
                    UTTypeDescription: 'iCalendar File',
                    UTTypeIdentifier: 'com.soluce.nextcloud-calendar.ics',
                    UTTypeTagSpecification: {
                        'public.filename-extension': ['ics'],
                        'public.mime-type': ['text/calendar', 'application/ics'],
                    },
                },
            ],
        },
        entitlements: {
            'com.apple.security.application-groups': ['group.com.soluce.nextcloud-calendar'],
        },
    },

    android: {
        package: 'com.soluce.nextcloudcalendar',
        versionCode,
        permissions: ['USE_EXACT_ALARM', 'SCHEDULE_EXACT_ALARM'],
        // The Expo base template ships SYSTEM_ALERT_WINDOW as a leftover of the
        // old dev-menu overlay. Nothing in this app draws over other apps, and
        // Google Play flags it as abuse-prone — block it explicitly.
        blockedPermissions: ['android.permission.SYSTEM_ALERT_WINDOW'],
        adaptiveIcon: {
            foregroundImage: './assets/adaptive-icon.png',
            backgroundColor: '#109be6',
        },
        softwareKeyboardLayoutMode: 'resize',
        intentFilters: [
            {
                action: 'VIEW',
                category: ['DEFAULT', 'BROWSABLE'],
                data: [
                    { scheme: 'content', mimeType: 'text/calendar' },
                    { scheme: 'content', mimeType: 'application/ics' },
                    { scheme: 'file', mimeType: 'text/calendar' },
                    { scheme: 'file', mimeType: 'application/ics' },
                ],
            },
            {
                action: 'VIEW',
                category: ['DEFAULT', 'BROWSABLE'],
                data: [
                    { scheme: 'content', mimeType: '*/*', pathPattern: '/.*\\.ics' },
                    { scheme: 'file', mimeType: '*/*', pathPattern: '/.*\\.ics' },
                ],
            },
            {
                action: 'SEND',
                category: ['DEFAULT'],
                data: [
                    { mimeType: 'text/calendar' },
                    { mimeType: 'application/ics' },
                    { mimeType: 'text/x-vcalendar' },
                ],
            },
        ],
    },

    web: {
        favicon: './assets/favicon.png',
    },

    extra: {
        eas: {
            projectId: 'b344d590-32ff-417f-8c5a-f8e453288f60',
        },
    },
    owner: 'soluce',

    plugins: [
        './plugins/withAndroidNetworkSecurityConfig',
        './plugins/withAndroidMultiDisplay',
        [
            'expo-build-properties',
            {
                android: {
                    enableMinifyInReleaseBuilds: true,
                    enableShrinkResourcesInReleaseBuilds: true,
                    extraProguardRules: '-keep class expo.modules.adapters.react.apploader.RNHeadlessAppLoader { *; }',
                },
            },
        ],
        '@morrowdigital/watermelondb-expo-plugin',
        '@react-native-community/datetimepicker',
        'expo-router',
        'expo-secure-store',
        'expo-sharing',
        'expo-web-browser',
        [
            'expo-camera',
            {
                cameraPermission:
                    'Allow Calendar to access the camera to scan a Nextcloud login QR code.',
                // The camera is only used to scan login QR codes — never to
                // record video. Don't request RECORD_AUDIO (defaults to true).
                recordAudioAndroid: false,
            },
        ],
        [
            'expo-splash-screen',
            {
                backgroundColor: '#ffffff',
                dark: { backgroundColor: '#000000' },
                android: {
                    image: './assets/splash-icon.png',
                    imageWidth: 200,
                    resizeMode: 'contain',
                    backgroundColor: '#109be6',
                    dark: { image: './assets/splash-icon.png', backgroundColor: '#109be6' },
                },
            },
        ],
        'expo-localization',
        'expo-status-bar',
        'expo-font',
        'expo-notifications',
        'expo-background-task',
        [
            'expo-widgets',
            {
                bundleIdentifier: "com.soluce.nextcloud-calendar.ExpoWidgetsTarget",
                groupIdentifier: 'group.com.soluce.nextcloud-calendar',
                widgets: [
                    {
                        name: 'NextcloudCalendarWidget',
                        displayName: 'Nextcloud Calendar',
                        description: 'Your upcoming events',
                        contentMarginsDisabled: true,
                        supportedFamilies: [
                            'systemSmall',
                            'systemMedium',
                            'systemLarge',
                            'accessoryInline',
                            'accessoryCircular',
                            'accessoryRectangular',
                        ],
                    },
                ],
            },
        ],
        [
            'react-native-android-widget',
            {
                widgets: [
                    {
                        name: 'CalendarSmallWidget',
                        label: 'Nextcloud Calendar',
                        minWidth: '110dp',
                        minHeight: '110dp',
                        targetCellWidth: 2,
                        targetCellHeight: 2,
                        description: 'Shows the next upcoming event',
                        previewImage: './assets/icon.png',
                        updatePeriodMillis: 1800000,
                        resizeMode: 'horizontal|vertical',
                    },
                    {
                        name: 'CalendarMediumWidget',
                        label: 'Nextcloud Calendar',
                        minWidth: '250dp',
                        minHeight: '110dp',
                        targetCellWidth: 4,
                        targetCellHeight: 2,
                        description: 'Shows up to three upcoming events',
                        previewImage: './assets/icon.png',
                        updatePeriodMillis: 1800000,
                        resizeMode: 'horizontal|vertical',
                    },
                    {
                        name: 'CalendarLargeWidget',
                        label: 'Nextcloud Calendar',
                        minWidth: '250dp',
                        minHeight: '180dp',
                        targetCellWidth: 4,
                        targetCellHeight: 3,
                        description: 'Multi-day agenda grouped by day',
                        previewImage: './assets/icon.png',
                        updatePeriodMillis: 1800000,
                        resizeMode: 'horizontal|vertical',
                    },
                    {
                        name: 'CalendarNextEventsWidget',
                        label: 'Nextcloud Calendar',
                        minWidth: '250dp',
                        minHeight: '110dp',
                        targetCellWidth: 4,
                        targetCellHeight: 2,
                        description: 'Scrollable list of the next events',
                        previewImage: './assets/icon.png',
                        updatePeriodMillis: 1800000,
                        resizeMode: 'horizontal|vertical',
                    },
                    {
                        name: 'CalendarMonthWidget',
                        label: 'Nextcloud Calendar month',
                        minWidth: '250dp',
                        minHeight: '250dp',
                        targetCellWidth: 4,
                        targetCellHeight: 4,
                        description: 'A six-week month view with events',
                        previewImage: './assets/icon.png',
                        updatePeriodMillis: 1800000,
                        resizeMode: 'horizontal|vertical',
                    },
                ],
            },
        ],
    ],
};

export default config;
