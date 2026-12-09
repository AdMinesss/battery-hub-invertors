# Putting Battery Hub in the Microsoft Store

The Store copy is the same app, packed as an MSIX package. Microsoft signs it, so people get no
SmartScreen warning. The normal installer, winget and GitHub releases stay as they are.

## What is ready

- `npm run store` builds `dist/store/Battery-Hub-Store-<version>.msix`. This is the file to upload.
- `npm run store:test` builds a `-TEST.msix` you can install on this PC to try it first
  (`packaging/store/test-install.ps1`). Never upload the TEST file.
- The Store identity lives in one place: `packaging/store/identity.js`. It holds placeholders now.

## Part 1: things only you can do (Partner Center)

1. **Make the account.** Go to <https://storedeveloper.microsoft.com> and sign up as an
   **Individual** developer. It is free. Use any Microsoft account.
   - You choose a **publisher display name**. This is what the Store shows as the maker.
     Pick `Battery Hub` to stay anonymous (if it is taken, try `Battery Hub Project`).
2. **Verify your ID.** Microsoft asks for a photo of a government ID and a selfie, through its
   verification partner. Only Microsoft sees this; it is not shown in the Store. It can take a few days.
3. **Reserve the name.** In Partner Center: **Apps and games → New product → MSIX or PWA app**,
   type `Battery Hub`, click **Check availability**, then **Reserve product name**.
4. **Copy the identity.** Open the app, then **Product management → Product identity**. Copy these
   three values into `packaging/store/identity.js` (or send them to Claude to paste):

   | Partner Center shows                | Goes into `identity.js` as |
   |-------------------------------------|----------------------------|
   | Package/Identity/Name               | `identityName`             |
   | Package/Identity/Publisher          | `publisher`                |
   | Package/Properties/PublisherDisplayName | `publisherDisplayName` |

   Then run `npm run store` and upload the new `.msix`.

## Part 2: the Store listing (one submission form)

Click **Start your submission**. Fill in each section:

- **Pricing and availability:** Free. All markets is fine.
- **Properties:**
  - Category: **Utilities & tools**.
  - Privacy policy URL: `https://battery-hub.github.io/battery-hub/privacy.html`
    (the page is `docs/privacy.html`; it goes live once this branch is merged and pushed).
  - Support contact: `https://github.com/battery-hub/battery-hub/issues`. Using the issues page
    instead of an email keeps you anonymous.
  - Website: `https://battery-hub.github.io/battery-hub/`
- **Age ratings:** answer the questionnaire. Battery Hub has no violence, no chat with other people,
  no purchases and no user accounts, so every answer is "No". The result should be 3+ / Everyone.
- **Packages:** upload `dist/store/Battery-Hub-Store-<version>.msix` (the one *without* TEST).
- **Store listings (English, then other languages if you want):**
  - Description: you can start from the README's first paragraphs. Short is fine.
  - Screenshots: at least 1, up to 10. PNG, at least 1366×768. `docs/screenshot.png` works, or take
    new ones of the main window and the tray panel.
  - Store logo: optional (the package already has one).
- **Submission options → Restricted capabilities.** The form asks why the app needs **runFullTrust**.
  Write: *"Battery Hub is a desktop (Win32) app. It reads the battery level of USB and Bluetooth
  mice, keyboards and headsets through Windows' HID and Bluetooth APIs, which needs a full-trust
  desktop process."*

Then **Submit to the Store**. Microsoft's check usually takes 1–3 days. If they ask for changes,
the email says what.

### What the app sends over the network (for the privacy questions)

Checked in the code on 2026-12-09. Battery Hub collects no personal data and has no analytics.
It only talks to GitHub:

| When                                   | What it asks                                       | Store copy |
|----------------------------------------|----------------------------------------------------|------------|
| A few times a day                      | GitHub releases: is there a new version? (updater) | **Off** — the Store updates it |
| You run Settings → Help → Run check    | GitHub: the latest version number                  | Yes |
| You report a device                    | GitHub issue search: was this USB id reported?     | Yes |
| You send a report or reply             | Your browser opens a GitHub form; you submit it    | Yes |
| "Your reports" (send without account)  | The project relay and GitHub comments              | Off in every copy today (no relay address set). If it is ever turned on, update `docs/privacy.html` first. |

## What changes for people who install from the Store

Tested on this PC on 2026-12-10 with the test build (`npm run store:test`), unless marked
*(not tested)*.

- **No SmartScreen warning**: Microsoft signs the package. *(not tested: only the real Store
  signature does this)*
- **Updates come from the Store**, a few days after a GitHub release (after Microsoft's check). The
  app's own updater is off (no update check in the log), and **Check for updates** is gone from
  Settings → About.
- **Launch at login** uses Windows' startup list. Switching it on and off in the app turned
  Windows' startup task on and off. People can also switch it in Task Manager → Startup apps. If
  they turned it off there, the app asks them to turn it back on there.
- **Devices, readings and helpers work the same**: USB devices, the MCHOSE headset through Python,
  the Windows battery helper and the USB watcher all ran from inside the package, and Settings →
  Help → Run check passed (all 1390 installed files matched).
- **Settings and battery history**: someone who had the installer copy first keeps everything. The
  Store copy used the existing `%APPDATA%\battery-hub` folder directly. That folder then stays
  when the Store app is removed. For someone who only ever had the Store copy, Windows keeps the
  data in the package's own storage and removes it with the app. *(the Store-only case is not
  tested)*
- **One copy at a time**: opening the Store copy again only brought up its window. *(installer copy
  and Store copy side by side: not tested, but they share the same settings folder, so the second
  one should just open the first)*
- **Tray icon**: Windows registered the Store copy's icon and lists it under Settings →
  Personalization → Taskbar → Other system tray icons. Windows files it under the versioned install
  folder (`..._2.0.13.0_x64__...`), so **after each Store update people may need to show the icon
  on the taskbar again**. *(The icon itself couldn't be seen on this PC's customised taskbar.)*
- **Headsets that need Python** work the same: Python must be installed, as with the installer.

## Every new version after that

1. Release on GitHub as usual.
2. `npm run store`.
3. Partner Center → Battery Hub → **Update** → Packages → upload the new `.msix` → **Submit**.

The version in `package.json` must go up each time (the Store refuses the same or a lower one).

## How it is built (for Claude, or anyone changing it)

- `packaging/store/store.config.js`: electron-builder settings (the `appx` target), built on top
  of `build` in `package.json`. `packaging/store/AppxManifest.xml`: the manifest template, with the
  startup task (`BatteryHubStartup`) and the Bluetooth capability.
- `packaging/store/appx/*.png`: the Start menu and tile images, drawn by
  `npx electron scripts/make-store-assets.js` from `assets/brand/watcher.png`.
- In the app, `src/main/msix.js` knows it is the Store copy (`process.windowsStore`). Then
  `main.js` turns the updater off, skips its own app id (the package has one), and switches
  Launch at login through `startup-task.exe` (`src/main/batteries/StartupTask.cs`).
- The test build is signed with a throwaway certificate made by `npm run store:test` in
  `dist/store/test-cert` (never committed). `test-install.ps1 uninstall` removes the package and
  the certificate.
