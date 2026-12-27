<br />
<div align="center">

<img src=".github/assets/banner.png" alt="Nextcloud Calendar on iPhone and Android" />

# Nextcloud Calendar

**A calendar app for your Nextcloud, on iPhone and Android.**

[![License: GPL-3.0](https://img.shields.io/badge/License-GPL--3.0-blue)](LICENSE)
[![React Native](https://img.shields.io/badge/React%20Native-0.86-61DAFB?logo=react&logoColor=white)](https://reactnative.dev)
[![Expo](https://img.shields.io/badge/Expo-57-000020?logo=expo&logoColor=white)](https://expo.dev)
[![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Platform](https://img.shields.io/badge/Platform-iOS%20%7C%20Android-lightgrey)](#download)

</div>

---

## Overview

Nextcloud Calendar shows and edits the calendars and tasks on your Nextcloud server. It talks to your
server directly: there is no account to create and no service of ours in between.

Events are kept on the phone, so the app opens straight onto your week and still works offline. What you
change is sent to the server in the background and every calendar is kept up to date with delta sync.

This is not an official Nextcloud app. Soluce Technologies built it for its own clients and shares it
under the GPL. It is under active development, and behaviour may change between versions.

---

## Download

<p>
  <a href="https://apps.apple.com/app/nextcloud-calendar/id6766678698">
    <img src="https://img.shields.io/badge/App%20Store-Download-414141?logo=apple&logoColor=white&style=for-the-badge" alt="Get it on App Store" height="28" />
  </a>
  &nbsp;
  <a href="https://play.google.com/store/apps/details?id=com.soluce.nextcloudcalendar">
    <img src="https://img.shields.io/badge/Google%20Play-Download-414141?logo=googleplay&logoColor=white&style=for-the-badge" alt="Get it on Google Play" height="28" />
  </a>
  &nbsp;
  <a href="https://github.com/SoluceTechnologies/nextcloud-calendar-mobile/releases/latest">
    <img src="https://img.shields.io/badge/Download-APK-3DDC84?logo=android&logoColor=white&style=for-the-badge" alt="Download the latest APK" height="28" />
  </a>
</p>

- **Android**: on [Google Play](https://play.google.com/store/apps/details?id=com.soluce.nextcloudcalendar), or the APK
  attached to the [latest release](https://github.com/SoluceTechnologies/nextcloud-calendar-mobile/releases/latest).
- **iOS**: on the [App Store](https://apps.apple.com/app/nextcloud-calendar/id6766678698).

Want early access? Beta builds are available, reach out at
[contact@soluce-technologies.com](mailto:contact@soluce-technologies.com).

---

## Features

### Views
- Month grid, week, work week, 3 days, day and agenda
- Pinch the time grid to zoom, drag an event to move it, drag its bottom edge to change its length
- Week start, 12 or 24-hour time, light and dark themes

### Accounts and calendars
- Several Nextcloud accounts, each with its own calendars, colours and default calendar for new events
- Sign in through your server's login page in the browser, or with an app password or the QR code from Nextcloud's security settings
- Hide a calendar from every view with its switch in the drawer

### Events
- Recurrence with an interval, several reminders per event, all-day events
- Status (confirmed, tentative, cancelled) and availability (busy or free)
- Attendees, picked from your Nextcloud contacts
- A Nextcloud Talk room created with the event, joined from its detail screen
- Attachments stored on your Nextcloud, opened with your account
- Duplicate an event, or import a `.ics` file from the drawer, the share sheet or "Open with"

### Tasks
- Tasks from your Nextcloud task lists and Deck cards sit next to your events
- Complete or reopen a task from its detail screen; completed tasks can be hidden

### Search
- Searches titles, places, descriptions, attendees and calendars on the phone, offline
- Filters for calendar, attendee and date, and results from the server for events not on the phone

### Widgets
- iOS: home-screen widgets in three sizes, lock-screen widgets, and a Live Activity for the next event
- Android: upcoming events in four sizes and a month grid with previous and next month

### Languages
English, French, German, Spanish, Italian, Dutch, Portuguese, Russian, Danish, Luxembourgish, Occitan, Japanese and Ukrainian.

---

## Demo

<div align="center">

| Switch views | Move and resize |
| :---: | :---: |
| <img src=".github/assets/switch-views.gif" alt="Switching between week, month, agenda and 3-day views" width="260" /> | <img src=".github/assets/drag-resize.gif" alt="Moving an event to Wednesday, then making it longer" width="260" /> |

| Search | Zoom |
| :---: | :---: |
| <img src=".github/assets/search.gif" alt="Searching for review in the Work calendar" width="260" /> | <img src=".github/assets/pinch-zoom.gif" alt="Pinching the week grid in and out" width="260" /> |

</div>

---

## Screenshots

<div align="center">

| Week | Month | Agenda |
| :---: | :---: | :---: |
| <img src=".github/assets/week.png" alt="Week view" width="230" /> | <img src=".github/assets/month.png" alt="Month grid" width="230" /> | <img src=".github/assets/agenda.png" alt="Agenda" width="230" /> |

| Event with a Talk room | Attachment | New event |
| :---: | :---: | :---: |
| <img src=".github/assets/event.png" alt="Event with attendees and a Talk room" width="230" /> | <img src=".github/assets/event-attachment.png" alt="Event with a PDF attachment" width="230" /> | <img src=".github/assets/new-event.png" alt="New event form" width="230" /> |

| Search | Calendars | Settings |
| :---: | :---: | :---: |
| <img src=".github/assets/search.png" alt="Search results" width="230" /> | <img src=".github/assets/drawer.png" alt="Calendars drawer" width="230" /> | <img src=".github/assets/settings.png" alt="Settings" width="230" /> |

| Sign in | Nextcloud login | Grant access |
| :---: | :---: | :---: |
| <img src=".github/assets/login.png" alt="Sign-in screen with the Log in button" width="230" /> | <img src=".github/assets/login-browser.png" alt="Nextcloud login page opened in the browser" width="230" /> | <img src=".github/assets/login-grant.png" alt="Nextcloud asking to grant the app access to the account" width="230" /> |

| Dark mode | Dark mode |
| :---: | :---: |
| <img src=".github/assets/week-dark.png" alt="Week view in dark mode" width="230" /> | <img src=".github/assets/event-dark.png" alt="Event in dark mode" width="230" /> |

| Android | Android | Android widget |
| :---: | :---: | :---: |
| <img src=".github/assets/android-week.png" alt="Week view on Android" width="230" /> | <img src=".github/assets/android-event.png" alt="Event on Android" width="230" /> | <img src=".github/assets/android-widgets.png" alt="Month widget on the Android home screen" width="230" /> |

</div>

<sub>Screenshots show demo data from a local test server; every name in them is fictional.</sub>

---

## Build

### Requirements

- Node.js LTS and Yarn 4 (`corepack enable`)
- Android: JDK 17 and Android Studio with the SDK, platform tools and an emulator
- iOS: macOS with Xcode and CocoaPods

The app needs a development build: Expo Go does not ship its native modules.

### Run

```bash
yarn install
yarn ios          # or yarn android
```

### Local server

`just demo` runs Nextcloud in Docker on `http://localhost:8080` and fills it with the demo week shown above,
for `alex` / `Demo-Calendar-2026`. The Android emulator reaches it at `http://10.0.2.2:8080`. `just demo` again
resets the data, `just demo-stop` removes the server.

---

## Tests

```bash
yarn tsc --noEmit
yarn test
just e2e-all
```

Unit tests live in `__tests__/` and run with Jest. `just e2e-all` builds the release APK and runs the Maestro
flows in `e2e/` on an Android emulator against a Nextcloud started in Docker.

---

## Contributing

Contributions are welcome. For anything larger than a fix, open an issue first so we can agree on the
approach. [CONTRIBUTING.md](.github/CONTRIBUTING.md) covers the setup, tests, the README captures and how
releases are made.

Found a bug or have an idea? [Open an issue](https://github.com/SoluceTechnologies/nextcloud-calendar-mobile/issues/new/choose).

---

## License

[GNU General Public License v3.0](LICENSE).
