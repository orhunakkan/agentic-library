# Folio for Android: plan from first commit to Google Play

Written 21 December 2026, against commit `6f2ce4c4`. This is the only document an agent needs to start. Every decision
is made, so don't reopen them. If a fact here turns out to be wrong, fix it here, note it in the [status](#status)
table and carry on.

## The result

A public Android app on Google Play, **Folio: Read and Listen** (`app.agenticlibrary`), that opens
https://agenticlibrary.app full screen. It is a **Trusted Web Activity** (TWA): a small Android wrapper that shows the
live site in the reader's own Chrome, with Chrome's sign-ins, passkeys, downloads and offline copies. A website deploy
reaches the app at once. The app itself changes only for its icon, name, links, share types or Android version.

## How to work through this

1. Read [CLAUDE.md](../CLAUDE.md) and [CODE_STANDARDS.md](../CODE_STANDARDS.md), then this whole file.
2. Do the tasks in order. Tasks 6 to 9 don't depend on tasks 2 to 5 and may be done first if those are waiting.
3. After each task, update the [status](#status) table in the same commit, so a new session can pick up from here.
4. Test first, as the code standards say. Android project files are configuration: their test is the repo check in
   task 4, together with a build.
5. New text on the site needs Spanish and German: `pnpm i18n:extract`, `pnpm i18n:todo es de`, then `pnpm i18n:fill`
   for each ([TRANSLATING.md](../TRANSLATING.md)).

**What the agent may do without asking** (the owner's choice, 21 December 2026): commit and push to main, add the one
setting in task 2 to the dev and production services over SSH, promote to production, and upload releases to Play with
the service account. Nothing else on the server or in Play Console is covered.

**On this PC, `sudo` works without a password.** Use it when a task needs it, such as installing a missing package or
giving the emulator access to `/dev/kvm`, and say what you ran. Check with `sudo -n true`. Nothing in the plan is known
to need it: the JDK, the Android SDK and the emulator already work without it, and Gradle, `pnpm` and `git` must never
run as root, which would leave files the owner can't change.

**What only the owner can do** is listed under [Owner actions](#owner-actions). Ask for each one as soon as its task is
reached, carry on with any task that doesn't need it, and stop only when nothing else is left.

**This repository is public.** Never commit the owner's email address, tester addresses, passwords, keys, the review
account's details or the service account file. They live in `~/.config/folio-android/` (folder mode 700, files 600).

## Status

| Task | State | Commit or note |
| --- | --- | --- |
| 1 Check the machine | done | Emulator, SSH, `gh` and Postgres work; `pnpm check` passed at `a6b7aafb` |
| 2 `assetlinks.json` | done | `feat: name the Android apps a site trusts in assetlinks.json` |
| 3 Android project | done | `feat: add the Android app` |
| 4 Repo check | done | `test: keep the Android app in step with the web manifest` |
| 5 Verified on dev | emulator done | Verified with no address bar and no bypass, signed in and out: [test results](#test-results). The phone waits for owner action D |
| 6 Report endpoint | done | `feat: take reports of AI answers` |
| 7 Report button in Ask | done | `feat: report an answer in Ask` |
| 8 Report button elsewhere | done | `feat: report AI summaries, X-Ray, note answers and translations`. X-Ray entries are in `XrayIndex.tsx` |
| 9 Account deletion page | done | `feat: say how to delete an account on a public page` |
| 10 CI job | done | `ci: build the Android app` |
| 11 Upload key and publish script | done | Key made 21 December 2026, and `check` signs in. `feat: publish the Android app from a script` |
| 12 Docs | done | `docs: explain the Android app` |
| 13 Production | emulator done | Promoted 21 December 2026 with `ANDROID_APPS`; the phone waits for owner action D |
| 14 Store graphics and text | done | All in Play Console since 21 December 2026, in three languages; each claim checked against the app. `feat: add the Ask picture to the Play listing` |
| 15 Review account | done | On production, with an article summary and one kept Ask conversation, and no AI key left on it |
| 16 First internal release | done | Version code 1 released to Internal testing on 21 December 2026 |
| 17 Play’s signing keys | emulator done | Play signs with three keys, and all are in production’s `ANDROID_APPS`. Google’s own signed copy opens with no address bar; the phone waits for owner action D |
| 18 Play declarations | done | Filled in on 22 December 2026; the Dashboard shows setup complete. Sent for review with the closed test |
| 19 Closed test | in review | Version code 2 on alpha, uploaded as a draft (a draft app takes no other), rolled out to 178 countries and sent for review with everything else on 22 December 2026. Next: owner action I once Google approves |
| 20 Public release | not started | |

## Decisions

| Question | Decision | Why |
| --- | --- | --- |
| Kind of app | TWA with `androidbrowserhelper` 2.8.0, as a plain Gradle project | Folio renders on a server, so Capacitor has nothing to bundle, and a native app would rebuild the whole interface. Bubblewrap would add a generator to look after. |
| Where | `android/` in this repository | One place to keep the app and the site in step. |
| Package name | `app.agenticlibrary` | The site's address, reversed. **It can never change after the first upload.** |
| Names | Store: `Folio: Read and Listen`. Under the icon: `Folio` | The owner's choice. |
| Two flavours | `prod` opens agenticlibrary.app; `dev` (`app.agenticlibrary.dev`, "Folio Dev") opens dev.agenticlibrary.app | Site verification can be tested for real before production changes. Only `prod` is ever uploaded. |
| Android versions | `minSdk` 26, `targetSdk` 36, `compileSdk` 37 | Play has required 36 since 31 August 2026. 26 has adaptive icons, so no PNG icons are needed. |
| Site verification | A new setting, `ANDROID_APPS`; without it the route answers 404 | A self-hosted Folio must not vouch for someone else's app. |
| Pages that answer 404 | Never crash the app: override the library's callback | By default the library crashes the app when a page fails, and Folio has ordinary "not found" pages. |
| Links that open in the app | `/library`, `/read/`, `/works/`, `/account`, `/signup`, `/confirm-email`, `/reset-password` | `/oauth/` stays out: signing in to Claude or another app must finish in the browser it started in. |
| Reports of AI answers | Emailed to `SITE_CONTACT`, not stored | Play requires in-app reporting. Mail needs no table and leaves nothing to look after. |
| Play uploads | A script in this repository, run on the owner's PC | `tests/repo/workflows.test.ts` forbids secrets in CI. |
| Notifications, widgets, billing, file opening | Not in this plan | Folio has no push messages and no paid plan. |
| Languages | Store listing in English, Spanish and German | The three languages the site has. |

## Already proven

A throwaway copy of the files in the [appendix](#appendix-the-android-project) was built and run on this PC on
21 December 2026:

- Gradle 9.9.4, Android Gradle Plugin 9.5.3 and `androidbrowserhelper` 2.8.0 build together on Android Studio's JDK 25,
  with R8 on and lint warnings as errors. The signed release APK is about 0.2 MB.
- On the `medium_phone` emulator (Android 16, Chrome 133) the release build showed the splash screen, then Folio's
  library full screen with no address bar, with verification bypassed. Sharing a link reached Folio's share page, which
  asked to sign in.
- **Chrome's own guide leaves out `ManageDataLauncherActivity`. Without it the app crashes at launch.** The appendix has
  it, and task 4's check keeps it.
- `https://agenticlibrary.app/.well-known/assetlinks.json` answers 404, as expected before task 2.

Not yet proven: verification against a real `assetlinks.json`, sharing a file, a real phone, and anything in Play
Console.

## Facts to rely on

| Thing | Value |
| --- | --- |
| JDK | `export JAVA_HOME=~/.local/share/JetBrains/Toolbox/apps/android-studio/jbr` (no `java` on `PATH`; `apksigner` needs `PATH=$JAVA_HOME/bin:$PATH`) |
| SDK | `export ANDROID_HOME=~/Android/Sdk`, with build tools 37.0.0 and platforms 37.0 and 37.2 |
| Node and pnpm | `export PATH=~/.local/share/mise/shims:$PATH` when a shell can't find `pnpm` |
| Emulator | `$ANDROID_HOME/emulator/emulator -avd medium_phone`; `adb` is in `$ANDROID_HOME/platform-tools` |
| Local rights | Passwordless `sudo`; `gh` is signed in as the repository's owner |
| Server | Reached over SSH; the host alias and what the login may do are in the agent's memory, not here. Services: `agentic-library` (production) and `agentic-library-dev`. Settings are drop-ins in `/etc/systemd/system/<service>.service.d/*.conf` |
| Production | Updated on 21 December 2026 with the fixes the [test results](#test-results) name |
| Sign-up | Open on both sites; accounts need an email address and are for people aged 16 or over |
| Contact | `SITE_CONTACT` is an email address on both sites; mail goes through Resend |

## Owner actions

Tell the owner about **A, B and C on the first day**, because they take the longest. The exact steps, with the text to
paste, are in `~/.config/folio-android/owner-steps.md` on the owner's PC.

| | When | What |
| --- | --- | --- |
| A | Now | **Find testers.** Google makes personal accounts created after 13 November 2023 run a closed test: at least 12 people, opted in for 14 days in a row. Find 15 to 20, so a dropout doesn't restart the wait. Each needs an Android phone, a Google account and a free Folio account. Send the agent nothing: the addresses go straight into Play Console. |
| B | Now | **Create the app** in [Play Console](https://play.google.com/console): Create app, name `Folio: Read and Listen`, package `app.agenticlibrary`, English (United States), App, Free, and the site’s contact address. That also registers the package name for Android’s developer verification. Accept the declarations and the Play App Signing terms. If Play says the package name is taken, stop and tell the agent. |
| C | Now | **Make the service account.** In [Google Cloud](https://console.cloud.google.com) create a project, enable "Google Play Android Developer API", create a service account with no roles and download a JSON key to `~/.config/folio-android/play-service-account.json`. In Play Console, Users and permissions, invite its address **for this app only**, with: view app information, release to testing tracks, release to production, manage testing tracks, manage store presence. It costs nothing, and needs no billing account. |
| D | Task 5 | **Connect the phone**: Settings, Developer options, Wireless debugging on, then in Android Studio's Device Manager, Pair Devices Using Wi-Fi. |
| E | Task 11 | **Back up** `~/.config/folio-android/` in a password manager. |
| F | Task 15 | **Lend an AI key for two minutes** to the review account, as task 15 says. |
| G | Task 16 | **Upload the first bundle** and roll it out to Internal testing. Google's API can't do the first one. |
| H | Task 18 | **Fill in the declarations** under App content from the answers in task 18, and submit. |
| I | Task 19 | **Add the testers** to the closed test and send them the link. |
| J | Task 20 | **Apply for production access** with the answers the agent drafts. |

---

## Phase 1: the app, verified on dev

### Task 1: Check the machine

- [ ] Run the emulator, `adb devices`, `gh auth status`, and `true` over SSH.
- [ ] `docker compose up -d --wait`, then `pnpm check` passes before anything changes.
- [ ] `mkdir -p ~/.config/folio-android && chmod 700 ~/.config/folio-android`.
- [ ] Give the owner actions A, B and C.

**Size:** no files. **Depends on:** nothing.

### Task 2: Serve `/.well-known/assetlinks.json`

The site names the Android apps it trusts. Chrome hides the address bar only when it does.

**The setting.** `ANDROID_APPS` is a comma-separated list of `<package>=<SHA-256 fingerprint>`. A package may appear
more than once: Play now signs a new app with several keys, and each fingerprint must be listed. Example:
`app.agenticlibrary=AB:CD:…,app.agenticlibrary=12:34:…`.

- [ ] Parse it in `src/server/config.ts` to `androidApps: { packageName: string; fingerprints: string[] }[]`, grouped by
      package and empty when unset. Accept lower-case hex and store upper case. A bad entry throws `ConfigError` naming
      `ANDROID_APPS`. A package matches `/^[A-Za-z]\w*(\.[A-Za-z]\w*)+$/`; a fingerprint is 32 hex pairs joined by colons.
- [ ] `src/server/android/asset-links.ts` exports `handleAssetLinks()`: 404 with no apps, otherwise JSON with
      `cache-control: public, max-age=3600`, one statement a package:

      ```json
      [{
        "relation": ["delegate_permission/common.handle_all_urls"],
        "target": {
          "namespace": "android_app",
          "package_name": "app.agenticlibrary",
          "sha256_cert_fingerprints": ["AB:CD:…"]
        }
      }]
      ```

- [ ] Route `src/routes/[.]well-known/assetlinks[.]json.ts`, in the form of the OAuth metadata routes beside it.
      `src/routeTree.gen.ts` regenerates itself.
- [ ] Add the path to `PUBLIC_PATHS` in `src/server/private-pages.ts`.
- [ ] List the setting in `.env.example`, `selfhost/.env.example` and `selfhost/compose.yaml`.

**Tests first:** `tests/unit/server/config.test.ts` (unset, one, two fingerprints for one package, lower case, each kind
of bad entry), `tests/unit/server/android/asset-links.test.ts` (404, exact body and headers) and
`tests/unit/server/private-pages.test.ts` (public with a session cookie).

**Done when** `ANDROID_APPS=… pnpm dev` serves the JSON at `http://localhost:3000/.well-known/assetlinks.json`, and
`pnpm check` passes.

**Size:** medium. **Depends on:** 1. **Commit:** `feat: name the Android apps a site trusts in assetlinks.json`

### Task 3: Add the Android project

- [ ] Create `android/` with the files in the [appendix](#appendix-the-android-project), exactly.
- [ ] Add the Gradle wrapper. There is no system Gradle, so fetch it once into a new temporary folder:

      ```sh
      dir=$(mktemp -d) && curl -fsSL -o "$dir/gradle.zip" https://services.gradle.org/distributions/gradle-9.9.4-bin.zip
      echo "b2e9488498a2495d12f499d55c9a16fc48b1961ef051d384e13276e333de9f9b  $dir/gradle.zip" | sha256sum -c
      unzip -q "$dir/gradle.zip" -d "$dir"
      cd android && "$dir/gradle-9.9.4/bin/gradle" wrapper --gradle-version 9.9.4 --distribution-type bin \
        --gradle-distribution-sha256-sum b2e9488498a2495d12f499d55c9a16fc48b1961ef051d384e13276e333de9f9b
      sha256sum gradle/wrapper/gradle-wrapper.jar  # 621008afc4f5d59357fcf06ffa644dd5aade5e091bdc363742710445f73cdaf8
      ```

- [ ] Commit the wrapper's four files, `gradle-wrapper.jar` included.
- [ ] `.gitignore`: `.idea/`, `android/.gradle/`, `android/.kotlin/`, `android/build/`, `android/app/build/`,
      `android/local.properties`, `*.jks`, `*.keystore`.
- [ ] `.dockerignore`: `android`.

**Done when** this passes from `android/`:
`./gradlew assembleDevDebug bundleProdRelease lintProdRelease`

**Size:** configuration, about 15 small files. **Depends on:** 1. **Commit:** `feat: add the Android app`

### Task 4: Keep the app and the site in step

`tests/repo/android.test.ts` reads the Android files as text and fails when they drift from the site.

- [ ] The MIME types in `shareTypes` (`android/app/build.gradle.kts`) and in the manifest's `SEND` filter both equal the
      entries of `BOOK_FILE_ACCEPT` that contain a `/`.
- [ ] The share target's action, method and field names match `webManifest().share_target`.
- [ ] The default page is `webManifest().start_url`, and the two colours are `THEME_COLOR` and `ICON_LIME`.
- [ ] The manifest declares `ManageDataLauncherActivity`, and its link filter has no `/oauth`.
- [ ] `version.properties` holds a whole `versionCode` above 0 and a `versionName` like `1.0.0`.
- [ ] The Kotlin comments follow the repository's rule (`/** … */`).

Check that each one can fail: break the file, see the named failure, put it back.

**Size:** small. **Depends on:** 3. **Commit:** `test: keep the Android app in step with the web manifest`

### Task 5: See it verified on dev

- [ ] Push to main, let the pre-push hook run, and follow CI until dev has the commit.
- [ ] Get this PC's debug fingerprint:
      `$JAVA_HOME/bin/keytool -list -v -keystore ~/.android/debug.keystore -storepass android | grep SHA256`
- [ ] On the server, write `/etc/systemd/system/agentic-library-dev.service.d/android.conf`, reload systemd and restart
      **only** the dev service:

      ```ini
      # The Android apps this site trusts (README, "Android app").
      [Service]
      Environment="ANDROID_APPS=app.agenticlibrary.dev=<debug fingerprint>"
      ```

- [ ] Google can read it: `https://digitalassetlinks.googleapis.com/v1/statements:list?source.web.site=https://dev.agenticlibrary.app&relation=delegate_permission/common.handle_all_urls`
      lists the app and no error. If Cloudflare blocks it, stop and tell the owner which rule did.
- [ ] Install `app-dev-debug.apk` on the emulator and, once the owner has done D, on the phone. Open Chrome once first
      and finish its welcome screens: until then the app shows those instead.
- [ ] `adb shell pm get-app-links app.agenticlibrary.dev` says `verified`. If not, run
      `adb shell pm verify-app-links --re-verify app.agenticlibrary.dev` and wait a minute.
- [ ] Go through the [test list](#test-list) on both.

If the address bar stays, look at `adb logcat | grep -E 'OriginVerifier|digital_asset|TWA'`. A wrong fingerprint is the
usual cause. Chrome remembers a failure, so force-stop it and clear the app before trying again.

**Depends on:** 2, 3.

### Checkpoint 1

- [ ] "Folio Dev" opens with no address bar on the emulator and the phone, with no bypass flag set.
- [ ] CI is green, and the status table is up to date.

---

## Phase 2: what Google Play requires of the site

Play's [AI-generated content policy](https://support.google.com/googleplay/android-developer/answer/13985936) asks for
a way to report offensive AI output without leaving the app. Its
[account deletion rule](https://support.google.com/googleplay/android-developer/answer/13327111) asks for a way in the
app, which Folio has at `/account#delete`, and a public page on the web, which it doesn't.

### Task 6: Take a report of an AI answer

- [ ] `src/shared/ai-reports/contract.ts`: the path `/account/ai-reports`, the types and the parser.
  - `surface`: `ask`, `quiz`, `cards`, `guide`, `repo`, `xray`, `summary`, `note`, `lookup`
  - `reason`: `harmful`, `hateful`, `sexual`, `false`, `other`
  - `answer`: 1 to 4,000 characters; the browser cuts it with `cutAtWord`
  - `comment`: optional, at most 1,000 characters
- [ ] `src/server/ai-reports/actions.ts`, with `signedInEndpoints` as in `src/server/book-journal/actions.ts`, and the
      route `src/routes/account/ai-reports.ts`. It answers 201 once the mail is sent, 400 for a bad body, 429 at the
      limit and 503 when mail fails or is off.
- [ ] A pacer `ai-report` in `src/server/pace.ts`, 20 an hour a reader (`AI_REPORT_LIMIT` in `rate-limit.ts`).
- [ ] A mail kind `ai-report` in `src/server/mail/messages.ts`, in English, to `SITE_CONTACT` when that is an email
      address: surface, reason, the reader's chosen model, comment and answer. **Not the username, the book or the
      question.**
- [ ] An audit event `ai.reported` with `{ surface, reason }` only: `src/shared/activity/events.ts` and
      `src/client/features/admin/activity-names.ts`.
- [ ] `aiReports: boolean` in what `getNavData` returns: true when mail is on and `SITE_CONTACT` is an email address.

**Tests first:** the parser and message in `tests/unit/`; the endpoint in
`tests/integration/server/ai-reports/ai-reports.integration.test.ts`: signed out, cross-site, sent, limit, mail off, mail
failing, and an audit row without the answer's text.

**Size:** medium, in two commits if clearer. **Depends on:** 1. **Commit:** `feat: take reports of AI answers`

### Task 7: The report button, in Ask

- [ ] `src/client/features/ai-reports/ReportAnswer.tsx`: a "Report" button with a flag icon that opens a native modal
      (`Modal`, as `NoteAi.tsx` uses; a Base UI dialog would open underneath that one), with the five reasons as radio buttons, a comment box, Send and Cancel. The dialog
      says exactly what goes: "This sends the answer and your comment by email to the people who run this site. It
      doesn't include your name, the book or your question." After sending, a toast says "Report sent. Thank you."
- [ ] A context, false unless `RootComponent` sets it from `nav.aiReports`. The button shows nothing when it is false,
      so component tests need no root route and a server without mail offers no dead button.
- [ ] Put it under each finished answer in `AskPanel.tsx`, beside Copy, and in `QuizTurn.tsx`, `CardsTurn.tsx`,
      `QuizResults.tsx` (the study guide) and `RepoAsk.tsx`. The audiobook player uses `AskPanel`, so it gets one too.

**Tests first:** `tests/component/client/features/ai-reports/ReportAnswer.browser.test.tsx`: hidden when off, sends the
right body, needs a reason, shows a failure and keeps the text, returns focus, works by keyboard, and passes axe with the
app's CSS open and closed (`tests/repo/axe-pages.test.ts` checks popups). Then one test in each host's own file.

**Size:** medium. **Depends on:** 6. **Commit:** `feat: report an answer in Ask`

### Task 8: The report button, everywhere else AI writes

- [ ] The article summary in `ArticleCard.tsx`, X-Ray entries in `XrayTab.tsx`, answers and summaries in `NoteAi.tsx`,
      and AI translations in `LookupCard.tsx` (not the device's own translator, dictionary or Wikipedia).
- [ ] Not on handwriting read as text or on Organise's shelf names: neither is written for the reader to read. If Google
      disagrees, add them.
- [ ] `git grep` for users of `src/server/ai-call.ts` and confirm that nothing else shows AI text without the button.

**Tests first:** one in each component's own test file. **Size:** medium. **Depends on:** 7.
**Commit:** `feat: report AI summaries, X-Ray, note answers and translations`

### Task 9: A public page on deleting an account

- [ ] `src/routes/delete-account.tsx` with `LegalPage`, `legalHead` and `Part`, as `credits.tsx` does; readable signed
      out. It says:
  - **Title:** Delete your Folio account.
  - **How:** sign in, open your account page, choose Delete account and confirm. It happens at once. Link
    `/account#delete`.
  - **Can't sign in?** Reset your password, or write to the site's contact (`Contact`) from the account's email address.
  - **What goes:** the account and everything in it.
  - **What stays, and for how long:** activity log entries, no longer linked to you, until a year old, with a record of
    the deletion that has your username; server logs 14 days; encrypted backups up to eight months.
  - **Part of your data only:** books, notes, highlights and conversations can each be deleted without closing the
    account.
- [ ] Link it from "Your choices and rights" in `privacy.tsx`.
- [ ] In `privacy.tsx`, say what a report sends and that Resend carries it, that the Android app opens this same site in
      the reader's browser and collects nothing of its own, and that Google Play tells the operator about installs and
      crashes in totals. Set `PRIVACY_UPDATED` to the day.
- [ ] `docs/data-inventory.md`: the `audit_events` and `pace_events` rows mention reports. `docs/threat-model.md`: a
      short entry point for the Android app (the exported activity takes only links to Folio, a share needs the sender's
      read grant, a wrong fingerprint only brings the address bar back) and one for reports.

**Tests first:** `tests/component/client/features/legal/legal-pages.browser.test.tsx` and its axe check.
**Size:** medium. **Depends on:** 6. **Commit:** `feat: say how to delete an account on a public page`

### Checkpoint 2

- [ ] `pnpm check`, `pnpm test:integration`, `pnpm test:browser` and `pnpm coverage:changed` pass.
- [ ] On dev, one real report arrives at the site's contact address. Ask the owner to confirm it.

---

## Phase 3: releasing

### Task 10: Build the app in CI

- [ ] Add a job `android` to `.github/workflows/ci.yml`: `ubuntu-24.04`, 15 minutes, no secrets, the pinned checkout
      the other jobs use, then:

      ```yaml
      - name: Build the app and lint it
        working-directory: android
        run: |
          export JAVA_HOME="$JAVA_HOME_21_X64"
          yes | "$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" "platforms;android-37.0" "build-tools;37.0.0" > /dev/null
          ./gradlew --no-daemon assembleDevDebug bundleProdRelease lintProdRelease
      ```

- [ ] Add `android` to `needs` of `request-dev-deploy`: the server refuses a commit whose run fails after the request.
      Leave the image jobs alone.

**Done when** CI is green on main and `tests/repo/workflows.test.ts` passes. **Size:** small. **Depends on:** 3.
**Commit:** `ci: build the Android app`

### Task 11: The upload key and the publish script

**The key.** Google keeps the key readers' phones check. This one only proves that an upload is ours, and Google can
replace it if it is lost.

- [ ] Make it once, and never over an existing file:

      ```sh
      cd ~/.config/folio-android && umask 077 && test ! -e upload.jks && openssl rand -base64 24 | tr -d '\n' > upload.password
      $JAVA_HOME/bin/keytool -genkeypair -keystore upload.jks -alias upload -keyalg RSA -keysize 4096 -validity 10000 \
        -dname "CN=Folio" -storepass:file upload.password -keypass:file upload.password
      printf 'storeFile=%s\nstorePassword=%s\nkeyAlias=upload\nkeyPassword=%s\n' "$PWD/upload.jks" \
        "$(cat upload.password)" "$(cat upload.password)" > keystore.properties
      ```

- [ ] `./gradlew assembleProdRelease`, then `apksigner verify --print-certs` names `CN=Folio`. Keep its SHA-256 for
      task 13. Give the owner action E.

**The script.** `scripts/android/publish.ts`, run as `pnpm android:publish <command>`, uses `fetch` and `node:crypto` and
adds no dependency. It reads `~/.config/folio-android/play-service-account.json` or the path in `PLAY_SERVICE_ACCOUNT`.
That is no server setting, so it stays out of `.env.example`.

| Command | What it does |
| --- | --- |
| `check` | Signs in, opens an edit, prints each track's releases and deletes the edit |
| `fingerprints <versionCode>` | Prints every `certificateSha256Hash` from `generatedApks`, in colon form |
| `upload --track <track> [--status draft\|completed] [--rollout 0.2]` | Uploads the `prodRelease` bundle, sets the track with the release notes and commits |
| `promote --from <track> --to <track> [--rollout 0.2]` | Puts a tested version on another track |
| `listing` | Sends the text and pictures in `android/play/` |

- [ ] Sign in with an RS256 JWT for the scope `https://www.googleapis.com/auth/androidpublisher`, posted to
      `https://oauth2.googleapis.com/token`. The API is `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/app.agenticlibrary/…`,
      and uploads go to the same path under `/upload/`, with `uploadType=media`. See the
      [API reference](https://developers.google.com/android-publisher/api-ref/rest).
- [ ] Tracks are `internal`, `alpha` (the default closed test), `beta` and `production`.
- [ ] Everything happens in one edit, committed last; a failure deletes the edit. It prints Google's error text, never
      the key or token, and treats every answer as `unknown` until checked.
- [ ] Until the app's setup is finished, Play accepts only `draft` releases by API. When Google says so, the script
      says: "Finish setup in Play Console, or upload with `--status draft` and roll it out there."

**Tests first:** `tests/unit/scripts/android/publish.test.ts` with a stubbed `fetch`: the JWT checks out against a key
made in the test, the order of calls, a failure deletes the edit, draft and rollout bodies, fingerprints in colon form,
and no secret in any message.

**Size:** medium. **Depends on:** 3; `check` also needs C. **Commit:** `feat: publish the Android app from a script`

### Task 12: Docs

- [ ] `README.md`: a section "Android app": what it is, building it, the two flavours, `ANDROID_APPS`, publishing, and
      how a self-hoster makes their own (change the flavour's host, label and `applicationId`, use their own key, and set
      `ANDROID_APPS` on their server).
- [ ] `CLAUDE.md`: `android/` and `scripts/android/` under Layout, and the Gradle and publish commands.
- [ ] `CONTRIBUTING.md`: the build needs a JDK 21 or newer and the Android SDK; nothing else in the repository does.

`tests/repo/docs.test.ts` allows no billing words in these files, so write "free" and avoid the words it lists.

**Size:** small. **Depends on:** 11. **Commit:** `docs: explain the Android app`

### Task 13: Production

- [ ] Dev has run the newest commit and its [test list](#test-list) passes.
- [ ] Write the production drop-in as in task 5, with `ANDROID_APPS=app.agenticlibrary=<upload key fingerprint>`. **Don't
      restart production yet**: the deploy does.
- [ ] `gh workflow run deploy-prod.yml -f sha=<full sha>`, follow it, then check `/healthz`, `/login` and
      `/delete-account`, and that `assetlinks.json` has the fingerprint and Google's checker (task 5) reads it.
- [ ] Install `app-prod-release.apk` on the phone: no address bar.
- [ ] Something wrong? Run the workflow again with the previous production commit. `ANDROID_APPS` does nothing on
      older commits, so it can stay.

**Depends on:** 5, 9, 11.

### Checkpoint 3

- [ ] The release build is verified against production on the phone, and the owner has backed up the key folder.

---

## Phase 4: into Play Console

### Task 14: Store graphics and text

Everything goes in `android/play/<en-US|es-ES|de-DE>/`: `title.txt`, `short.txt`, `full.txt`, `whats-new.txt` and
`images/`. The Spanish and German text says the same as the English below.

- [ ] `scripts/android/store-graphics.ts` draws, with Resvg and `src/shared/pwa/app-icon.ts`, the icon (512 × 512, 32-bit
      PNG, at most 1 MB) and the feature graphic (1024 × 500, PNG without alpha: the mark, "Folio" and the tagline on
      navy, nothing important near the edges).
- [ ] Six phone screenshots and four for each tablet size, all 9:16, from the app on the emulator. Set the size with
      `adb shell wm size` and `wm density`, and **reset both after**:

      | Device | Size | Density |
      | --- | --- | --- |
      | Phone | 1080x1920 | 420 |
      | 7-inch tablet | 1080x1920 | 240 |
      | 10-inch tablet | 1440x2560 | 288 |

  Show, in this order: a page of a book, the library, Ask with an answer that links to its pages, highlights, the
  audiobook player, the dark theme. Use the review account and public-domain books only. No real name, address or
  modern cover may show. From 800 px wide the top bar shows the review account's username, which must stay private:
  replace it on the page with "reader" before taking the picture. Play takes no alpha channel, so save 24-bit PNGs.
  Android's demo mode (`com.android.systemui.demo`) gives a clean status bar.
- [ ] `tests/repo/android.test.ts` also checks each language's text lengths (title 30, short 80, full 4,000, notes 500)
      and the size of each picture.

**Title:** `Folio: Read and Listen`

**Short description:** `Read and listen to your own books, take notes, and ask questions as you go.`

**Full description:**

> Folio is a quiet place to read and listen to the books you already have.
>
> Bring your own books: EPUB, PDF, Kindle files without copy protection, Word, FictionBook, Markdown and plain text, or
> pick a free classic from Project Gutenberg. Save articles from the web, and share a link or a file to Folio from
> another app.
>
> READ YOUR WAY
> • Pages or scrolling, light, dark, high-contrast and e-ink themes
> • Your choice of type, size, spacing and margins, or a font of your own
> • Right-to-left and vertical books
>
> LISTEN
> • Have your books read aloud, or import your audiobooks
> • Pick up where you left off, on any device
>
> REMEMBER WHAT YOU READ
> • Highlights, bookmarks, and notes typed or written by hand
> • Flashcards and a short daily review
> • Export to Markdown, CSV and more
>
> ASK THE BOOK
> • Ask about what you have read, with links to the pages an answer comes from
> • Quizzes, recaps and a guide to a book's people and places
> • These use your own key from Anthropic or OpenAI, or a model you run yourself, and that provider may charge you.
>   Reading, listening, highlights and flashcards work without one
>
> PRIVATE BY DESIGN
> • Your books are for you alone
> • No ads and no tracking
> • Download your data or delete your account at any time
> • Open source, so you can run your own
>
> Folio is free. You need an account, and to be 16 or older. Books you download can be read offline.

**What's new:** `Folio's first Android release.`

Check each claim against the app before sending it, and drop any that isn't true in the release.

**Size:** medium. **Depends on:** 13, 15. **Commit:** `feat: add the Play listing`

### Task 15: The review account

Google's reviewers need an account that works at any time, from anywhere, with no code to enter.

- [ ] On production, make a member with `scripts/db/users.ts` on the server: `create <username> --role member`. Choose a
      username that can't be guessed and keep it out of the repository: wrong passwords from strangers could lock it. It
      prints a generated password once: save both in `~/.config/folio-android/review-account.txt`. No two-step sign-in.
- [ ] Signed in as it: add two English Project Gutenberg classics, save one article in the public domain, and make three
      highlights, a note, a bookmark and a shelf.
- [ ] Owner action F: the owner signs in to the review account, adds their own AI key, presses Turn on summaries and then
      Summarise on the article, turns summaries off again, and removes the key. The summary stays, so a reviewer can see AI text and its Report button with no key and no cost.
- [ ] Check both signed in on the emulator.

If Google refuses the app because it can't try Ask, the owner adds a key with a spending limit at the provider and
leaves it there. Tell them then, not before: it is the only thing in this plan that could cost money.

**Depends on:** 13.

### Task 16: The first internal release

- [ ] `./gradlew bundleProdRelease` with `versionCode=1`, and give the owner the path
      `android/app/build/outputs/bundle/prodRelease/app-prod-release.aab` with these steps (action G): Play Console,
      Testing, Internal testing, Create new release, upload it, paste the notes, save and roll out. On the Testers tab
      make a list with their own address, and open the invitation link on the phone.
- [ ] Until task 17 is done, the app from Play **shows an address bar**. Say so beforehand.

**Depends on:** 13, owner action B.

### Task 17: Trust Play's signing keys

Play signs the app again with its own keys, and may use up to three for a new app.

- [ ] `pnpm android:publish fingerprints 1`. Compare with Play Console (Protected with Play, Play Store distribution,
      Manage Play app signing) and use every SHA-256 under "App signing key", even one the API didn't list.
      **The API lists one key of three.** `apksigner verify --print-certs` on the universal APK from `generatedApks`
      shows them all: one for Android 16 and older, and two ("V3.2 Hybrid") for Android 17 and newer. The source stamp
      isn't one of them. A copy that didn't come from the store sends its reader there, because Play's automatic
      protection is on, so test with the `unprotectedGeneratedSplitApks`.
- [ ] Add them all to production's `ANDROID_APPS`, keep the upload key's, reload systemd and restart the production
      service. Check `/healthz` and Google's checker.
- [ ] On the phone, install from Play: no address bar, `pm get-app-links app.agenticlibrary` says `verified`, and the
      [test list](#test-list) passes.
- [ ] Tag the released commit: `git tag android-v1.0.0 && git push origin android-v1.0.0`.

**Depends on:** 16, owner action C.

### Task 18: Play's declarations

The owner fills these in under App content (action H). Before handing them over, compare each answer with
`docs/data-inventory.md` and the privacy page, and correct this table if something has changed.

| Section | Answer |
| --- | --- |
| Privacy policy | `https://agenticlibrary.app/privacy` |
| Ads | No |
| App access | Restricted. Username and password from `review-account.txt`. Instructions: "Sign in with this username and password. No code is needed. The account already has books, an audiobook, an article, highlights, a note, a bookmark and a shelf. The AI features use the reader's own key from Anthropic or OpenAI, or their own server, so without one they show how to add it. To see AI-written text with its Report button, open Articles: "Self-Reliance" has a summary. To delete an account: Account, Delete account." |
| Content rating | Category: all other app types. No violence, sexual content, drugs, gambling or bad language of its own. Readers can't contact each other or share content in the app. It doesn't share location or sell anything. Say yes if asked whether it has generative AI |
| Target audience | Ages 16-17, and Ages 18 and over. Not meant for children. Google notes that 16-17 counts as children in some countries |
| News, government, health | None |
| Financial features | "My app doesn't provide any financial features" |
| Advertising ID | Not used; the app asks for no Android permission at all |
| AI-generated content | Yes: text only, about the reader's own books. Report is under every answer |
| Category and contact | Books & Reference; email: the site's contact; website: `https://agenticlibrary.app` |
| Countries | Every country Play offers |

**Data safety.** Data is collected, encrypted in transit, and can be deleted at
`https://agenticlibrary.app/delete-account`. Accounts are made with a username and password; a passkey can be added.

| Data type | Collected | Required | Purpose |
| --- | --- | --- | --- |
| Email address | Yes | Yes | Account management |
| User IDs (username) | Yes | Yes | App functionality; Account management |
| Other user-generated content (highlights, notes, journal, questions kept) | Yes | No | App functionality |
| Files and docs (imported books) | Yes | No | App functionality |
| Other audio files (audiobooks) | Yes | No | App functionality |
| Photos (a cover picture the reader chooses) | Yes | No | App functionality |
| App interactions (reading time and places, activity log) | Yes | Yes | App functionality; Fraud prevention, security, and compliance |
| Diagnostics (request and error logs) | Yes | Yes | App functionality; Fraud prevention, security, and compliance |
| Everything else | No | | |

None of it is processed only in memory, so "ephemeral" is No throughout. Why the near misses are No, on 21 December 2026:

- **Approximate location:** Google asks for it when an IP address is used to work out a place. Folio keeps addresses for
  security and never does that.
- **Device or other IDs:** a session, a reading place and the reader's settings keep the browser's name, such as "Chrome
  on Android", and no identifier.
- **Voice recordings:** the browser turns speech into text, and Folio gets the text.
- **Emails:** receiving mail is off on agenticlibrary.app. Turning on `MAIL_IN_DOMAIN` there makes this a Yes.
- **Search and browsing history:** searches aren't kept, and the request log leaves out the query.

**Shared: none.** Text goes to an AI or voice provider, Readwise or a webhook only when the reader sets it up and asks,
which the form treats as a user-initiated transfer. Open Library is asked for a book's ISBN with nothing about the reader. Cloudflare and Resend work for the site as service providers. If the form's own
wording disagrees on the day, follow the form.

- [ ] `pnpm android:publish listing`, then the owner looks at the store page and submits. Until the app is
      published, the service account also needs the app permission "Edit and delete draft apps": without it Play takes
      every text and picture and refuses only the commit, with "The caller does not have permission".

**Depends on:** 9, 14, 15, 17.

### Checkpoint 4

- [ ] The app installs from Play on the phone, verified, and Play Console's dashboard shows setup complete.

---

## Phase 5: closed test, then public

### Task 19: The closed test

- [ ] Raise `versionCode`, then `pnpm android:publish upload --track alpha --status completed`. Google reviews it first.
      Until the app's first review Play calls it a draft app and takes only `--status draft`. The owner then rolls the
      release out under Closed testing, adds the countries, and sends it all for review from Publishing overview.
- [ ] Owner action I: add the testers' addresses, set the feedback address to the site's contact, and send the link. A
      message to send:

      > I'm testing Folio, an app for reading and listening to your own books. Open this link on your Android phone, tap
      > "Become a tester", install it, and make a free account. Please keep it installed and stay in the test for at
      > least 14 days, and use it a few times. Tell me anything that's broken or confusing. Thank you!

- [ ] Note in the status table the day the 12th tester opted in. **Production can be asked for 14 full days after it**, if
      at least 12 stayed the whole time.
- [ ] Meanwhile look at Android vitals and the feedback twice a week, fix what matters (a site fix needs no new
      release), and keep a list of feedback and changes in `~/.config/folio-android/closed-test.md`. Google asks for it.

**Depends on:** 18, owner action A.

### Task 20: The public release

- [ ] Draft, from that list, the answers for "Apply for production" (action J): how testers were found, what they used,
      their feedback, what changed because of it, who the app is for, what it offers, installs expected in the first year
      (0 to 10,000), and why it is ready. Only what happened: no invented feedback. Google's answer usually takes up to
      seven days. If it asks for more testing, do what it says and apply again.
- [ ] `pnpm android:publish promote --from alpha --to production --rollout 0.2`. If Play refuses a staged rollout for
      an app's first public release, leave `--rollout` out.
- [ ] After two days with no crash above 1% of users and no serious report, raise it to 0.5 and then to 1 with
      `promote --from production --to production --rollout 0.5`, which takes the release already there.
- [ ] Add a "Get it on Google Play" badge, following
      [Google's badge rules](https://play.google.com/intl/en_us/badges/), to the home page and README, with a test. Show
      it on agenticlibrary.app only: put it behind a true `ANDROID_APPS` entry for `app.agenticlibrary`.
- [ ] Set every row of the status table, record in the agent's memory what the next session needs, and delete this file:
      git keeps it.

**Depends on:** 19.

### Done

- [ ] Anyone can install Folio from Google Play, and it opens with no address bar.
- [ ] All CI jobs pass, and the README says how to release again.

## Looking after it

- **A new release:** raise both lines in `android/version.properties`, build, `upload --track internal`, try it,
  `promote`. A `versionCode` can never be used twice.
- **Once a year** Play raises the required `targetSdk`, by 31 August. Raise it and run the test list on that Android
  version.
- **Changing `BOOK_FILE_ACCEPT`** makes task 4's check fail until the app's types match. That needs an app release.
- **Never remove a fingerprint from `ANDROID_APPS`** while anyone may have an app signed with it.
- **A lost upload key:** Play Console, Manage Play app signing, Request upload key reset.

## Test list

Run on the emulator and a real phone, signed in with a test account.

1. A cold start shows the splash screen, then the library with no address bar, in light and dark mode.
2. Sign in with a password, then with a passkey; sign out. Close the app and open it: still signed in.
3. Import an EPUB from the file picker, open it, turn pages, highlight, rotate the phone. The top bar and the page aren't
   hidden by the status bar, the camera cut-out or the navigation buttons.
4. Share an EPUB, then a PDF, from Files to Folio: the importer opens with it. Share a link from Chrome: it's offered as
   an article.
5. Play an audiobook and read aloud with the screen locked; the lock screen's controls work. Read aloud needs the Folio
   voice for this: Chrome on Android stops the phone's own voices as soon as the page is hidden.
6. Ask by voice: the microphone prompt appears once and works.
7. Download a book, turn on flight mode, close the app, open it and read. Turn it off: highlights sync.
8. Open a Folio link from an email: the app opens there. An `/oauth/authorize` link opens in the browser.
9. Open a page that doesn't exist: Folio's "not found" page, and **no crash**.
10. Open an outside link: it opens above Folio with its own bar, and Back returns.
11. Back from a book goes to the library, and Back from the library leaves the app.
12. The install offer doesn't show inside the app.
13. Export your data: the file arrives in Downloads.
14. TalkBack reads the library and a page. Text is still usable at the phone's largest font size.
15. Long-press the icon, Site Settings: Chrome's settings for Folio open.
16. With Chrome disabled and another browser as the default, the app still opens Folio, with an address bar at worst.
17. `adb logcat -d | grep 'FATAL EXCEPTION'` shows nothing from Folio.

## Test results

On the emulator (Android 16, Chrome 133), signed in on dev as a member made for it, on 21 December 2026. What failed was
fixed the same day with a test.

| Item | Result |
| --- | --- |
| 1 Cold start | Passed: splash screen, library, no address bar |
| 2 Signing in | Password: passed, and still signed in after the app and Chrome were stopped. Passkey: needs a phone |
| 3 Importing and reading | Passed from the file picker and Project Gutenberg, with page turns, a highlight by touch, rotation, a camera cut-out and three-button navigation |
| 4 Sharing | EPUB and link passed. **PDF failed:** pdf.js called methods that only Chrome 140 has, and Android 8 and 9 stop at 138. Fixed |
| 5 Locked screen | Audiobook passed, with pause, play, next and previous. Read aloud passed with the Folio voice. **The phone's own voice stopped, and Folio blamed the voice** and lost the place. It now keeps the place and says why |
| 6 Asking by voice | Needs a phone and an AI key |
| 7 Offline | Passed: a cold start offline lists the download, it opens, and a highlight made there syncs. **The page lost the dark theme and the reader's settings.** Fixed |
| 8 to 13 Links, missing page, outside link, Back, install offer, export | Passed |
| 14 TalkBack and font size | TalkBack focuses, names and opens things; a person should still listen to it. Usable at the largest font size, which Chrome doesn't apply to pages: the reader has its own |
| 15 Site Settings | Passed |
| 16 Another browser | Passed with Firefox as the default and Chrome disabled: an address bar, and no crash |
| 17 Crashes | None |

Found on the way and fixed: **a pen couldn't write in Notes on Android**, as Chrome scrolled under it; an audiobook's page
was wider than a phone when an ebook to pair it with had a long title; the player's Next button was cut off on tablets; and
the sign-in and sign-up pages said that reading needs no account.

Reports of AI answers: dev accepted one marked as a test and handed it to Resend. The owner checks that it arrived.

## Risks

| Risk | What to do |
| --- | --- |
| Fewer than 12 testers stay for 14 days | Recruit 15 to 20 from day one; the count restarts for anyone who leaves |
| Google calls the app "just a website" | Point to sharing files in, offline books, links, lock-screen playback and passkeys, all in the test list |
| Google can't try Ask | Task 15's fallback |
| The address bar shows after a Play install | A Play fingerprint is missing: task 17 |
| Cloudflare blocks Google's checker | Allow `/.well-known/assetlinks.json` through; the owner changes the rule |
| The package name is taken | Stop before any upload. Only the owner can choose another, and it changes tasks 2, 3, 5, 11 and 13 |
| Copyright complaints through Play | The site's Copyright page and removal process already cover the app |

## Appendix: the Android project

These exact files built and ran on 21 December 2026.

`android/settings.gradle.kts`

```kotlin
pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode = RepositoriesMode.FAIL_ON_PROJECT_REPOS
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "folio-android"
include(":app")
```

`android/build.gradle.kts`

```kotlin
plugins {
    id("com.android.application") version "9.5.3" apply false
}
```

`android/gradle.properties`

```properties
android.useAndroidX=true
org.gradle.jvmargs=-Xmx2g
org.gradle.caching=true
```

`android/version.properties`

```properties
versionCode=1
versionName=1.0.0
```

`android/app/build.gradle.kts`

```kotlin
import com.android.build.api.dsl.ApplicationProductFlavor
import java.util.Properties

plugins {
    id("com.android.application")
}

fun properties(file: File) = Properties().apply { if (file.exists()) file.inputStream().use { load(it) } }

val version = properties(rootProject.file("version.properties"))

/** The upload key's settings, kept outside the repository. Without them, as in CI, a release is built unsigned. */
val signing = properties(
    File(System.getenv("FOLIO_ANDROID_SIGNING") ?: "${System.getProperty("user.home")}/.config/folio-android/keystore.properties"),
)

/** The MIME types in the web manifest's share_target. tests/repo/android.test.ts keeps the two lists the same. */
val shareTypes = listOf(
    "application/epub+zip",
    "application/pdf",
    "text/markdown",
    "application/zip",
    "text/plain",
    "text/html",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/x-fictionbook+xml",
    "application/x-mobipocket-ebook",
    "application/vnd.amazon.ebook",
)

/** Points a flavour at one Folio site. The site must name the app in its /.well-known/assetlinks.json. */
fun ApplicationProductFlavor.site(host: String, label: String) {
    fun json(text: String) = text.replace("\"", "\\\"")
    val accept = shareTypes.joinToString(",") { "\"$it\"" }
    manifestPlaceholders["siteHost"] = host
    resValue("string", "app_name", label)
    resValue(
        "string",
        "asset_statements",
        json("""[{"relation":["delegate_permission/common.handle_all_urls"],"target":{"namespace":"web","site":"https://$host"}}]"""),
    )
    resValue(
        "string",
        "share_target",
        json("""{"action":"https://$host/share","method":"POST","enctype":"multipart/form-data","params":{"title":"title","text":"text","url":"url","files":[{"name":"files","accept":[$accept]}]}}"""),
    )
}

android {
    namespace = "app.agenticlibrary"
    compileSdk = 37

    defaultConfig {
        applicationId = "app.agenticlibrary"
        minSdk = 26
        targetSdk = 36
        versionCode = version.getProperty("versionCode").toInt()
        versionName = version.getProperty("versionName")
    }

    buildFeatures {
        resValues = true
    }

    flavorDimensions += "site"
    productFlavors {
        create("prod") {
            dimension = "site"
            site("agenticlibrary.app", "Folio")
        }
        create("dev") {
            dimension = "site"
            applicationIdSuffix = ".dev"
            site("dev.agenticlibrary.app", "Folio Dev")
        }
    }

    signingConfigs {
        if (signing.containsKey("storeFile")) {
            create("upload") {
                storeFile = file(signing.getProperty("storeFile"))
                storePassword = signing.getProperty("storePassword")
                keyAlias = signing.getProperty("keyAlias")
                keyPassword = signing.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            signingConfig = signingConfigs.findByName("upload")
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
        }
    }

    lint {
        warningsAsErrors = true
        /** Play asks for 36, the version the emulator tests on; newer library versions are taken on purpose, not at once. */
        disable += setOf("OldTargetApi", "GradleDependency", "AndroidGradlePluginVersion", "NewerVersionAvailable")
    }
}

dependencies {
    implementation("com.google.androidbrowserhelper:androidbrowserhelper:2.8.0")
}
```

`android/app/src/main/AndroidManifest.xml`

```xml
<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android"
    xmlns:tools="http://schemas.android.com/tools">

    <application
        android:allowBackup="false"
        android:dataExtractionRules="@xml/data_extraction_rules"
        android:fullBackupContent="@xml/backup_rules"
        android:icon="@mipmap/ic_launcher"
        android:label="@string/app_name"
        android:manageSpaceActivity="com.google.androidbrowserhelper.trusted.ManageDataLauncherActivity">

        <meta-data android:name="asset_statements" android:resource="@string/asset_statements" />

        <activity
            android:name=".FolioLauncherActivity"
            android:exported="true"
            android:theme="@android:style/Theme.Translucent.NoTitleBar">
            <meta-data android:name="android.support.customtabs.trusted.DEFAULT_URL" android:value="https://${siteHost}/library" />
            <meta-data android:name="android.support.customtabs.trusted.STATUS_BAR_COLOR" android:resource="@color/folio_navy" />
            <meta-data android:name="android.support.customtabs.trusted.NAVIGATION_BAR_COLOR" android:resource="@color/folio_navy" />
            <meta-data android:name="android.support.customtabs.trusted.SPLASH_IMAGE_DRAWABLE" android:resource="@drawable/splash" />
            <meta-data android:name="android.support.customtabs.trusted.SPLASH_SCREEN_BACKGROUND_COLOR" android:resource="@color/folio_navy" />
            <meta-data android:name="android.support.customtabs.trusted.SPLASH_SCREEN_FADE_OUT_DURATION" android:value="300" />
            <meta-data android:name="android.support.customtabs.trusted.FILE_PROVIDER_AUTHORITY" android:value="${applicationId}.fileprovider" />
            <meta-data android:name="android.support.customtabs.trusted.METADATA_SHARE_TARGET" android:resource="@string/share_target" />

            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>

            <!-- Links that open in the app. /oauth/ stays out: another app's sign-in must end in the browser it began in. -->
            <intent-filter android:autoVerify="true">
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="https" />
                <data android:host="${siteHost}" />
                <data android:pathPrefix="/library" />
                <data android:pathPrefix="/read/" />
                <data android:pathPrefix="/works/" />
                <data android:pathPrefix="/account" />
                <data android:path="/signup" />
                <data android:path="/confirm-email" />
                <data android:path="/reset-password" />
            </intent-filter>

            <intent-filter>
                <action android:name="android.intent.action.SEND" />
                <action android:name="android.intent.action.SEND_MULTIPLE" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="application/epub+zip" />
                <data android:mimeType="application/pdf" />
                <data android:mimeType="text/markdown" />
                <data android:mimeType="application/zip" />
                <data android:mimeType="text/plain" />
                <data android:mimeType="text/html" />
                <data android:mimeType="application/vnd.openxmlformats-officedocument.wordprocessingml.document" />
                <data android:mimeType="application/x-fictionbook+xml" />
                <data android:mimeType="application/x-mobipocket-ebook" />
                <data android:mimeType="application/vnd.amazon.ebook" />
            </intent-filter>
        </activity>

        <!-- LauncherActivity enables or disables this activity at every launch, and crashes when it isn't declared. -->
        <activity
            android:name="com.google.androidbrowserhelper.trusted.ManageDataLauncherActivity"
            android:exported="false"
            android:theme="@android:style/Theme.Translucent.NoTitleBar">
            <meta-data android:name="android.support.customtabs.trusted.MANAGE_SPACE_URL" android:value="https://${siteHost}/account" />
            <intent-filter>
                <action android:name="android.support.customtabs.action.ACTION_MANAGE_TRUSTED_WEB_ACTIVITY_DATA" />
                <category android:name="android.intent.category.DEFAULT" />
            </intent-filter>
        </activity>

        <!-- The browser connects to this service, and the library checks that the caller is the verified browser. -->
        <service
            android:name="com.google.androidbrowserhelper.trusted.DelegationService"
            android:exported="true"
            tools:ignore="ExportedService">
            <intent-filter>
                <action android:name="android.support.customtabs.trusted.TRUSTED_WEB_ACTIVITY_SERVICE" />
                <category android:name="android.intent.category.DEFAULT" />
            </intent-filter>
        </service>

        <provider
            android:name="androidx.core.content.FileProvider"
            android:authorities="${applicationId}.fileprovider"
            android:exported="false"
            android:grantUriPermissions="true">
            <meta-data android:name="android.support.FILE_PROVIDER_PATHS" android:resource="@xml/filepaths" />
        </provider>
    </application>
</manifest>
```

`android/app/src/main/java/app/agenticlibrary/FolioLauncherActivity.kt`

```kotlin
package app.agenticlibrary

import androidx.browser.customtabs.CustomTabsCallback
import com.google.androidbrowserhelper.trusted.LauncherActivity

/**
 * Opens Folio full screen in the reader's browser. The library's own callback crashes the app when a page answers 404 or
 * 5xx, but Folio's "not found" page is an ordinary page, as for a book since deleted, so this one does nothing.
 */
class FolioLauncherActivity : LauncherActivity() {
    override fun getCustomTabsCallback(): CustomTabsCallback = object : CustomTabsCallback() {}
}
```

`android/app/src/main/res/values/colors.xml`

```xml
<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="folio_navy">#0B0D17</color>
    <color name="folio_lime">#B8F35C</color>
</resources>
```

`android/app/src/main/res/mipmap-anydpi/ic_launcher.xml`

```xml
<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/folio_lime" />
    <foreground android:drawable="@drawable/ic_launcher_foreground" />
    <monochrome android:drawable="@drawable/ic_launcher_foreground" />
</adaptive-icon>
```

The two drawings below are the F from `src/shared/pwa/app-icon.ts`. In the icon, its 64-unit grid is placed on the 72
units a launcher shows.

`android/app/src/main/res/drawable/ic_launcher_foreground.xml`

```xml
<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp"
    android:height="108dp"
    android:viewportWidth="108"
    android:viewportHeight="108">
    <group android:scaleX="1.125" android:scaleY="1.125" android:translateX="18" android:translateY="18">
        <path android:fillColor="#0B0D17" android:pathData="M22.5,14H27A2.5,2.5 0 0 1 29.5,16.5V48.5A2.5,2.5 0 0 1 27,51H22.5A2.5,2.5 0 0 1 20,48.5V16.5A2.5,2.5 0 0 1 22.5,14Z"/>
        <path android:fillColor="#0B0D17" android:pathData="M24,14H37L45,22V23.5H24Z"/>
        <path android:fillColor="#B8F35C" android:fillAlpha="0.4" android:pathData="M37,14V22H45Z"/>
        <path android:fillColor="#0B0D17" android:pathData="M22.5,30H35.5A2.5,2.5 0 0 1 38,32.5V36.5A2.5,2.5 0 0 1 35.5,39H22.5A2.5,2.5 0 0 1 20,36.5V32.5A2.5,2.5 0 0 1 22.5,30Z"/>
    </group>
</vector>
```

`android/app/src/main/res/drawable/splash.xml`

```xml
<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="160dp"
    android:height="160dp"
    android:viewportWidth="64"
    android:viewportHeight="64">
    <path android:fillColor="#B8F35C" android:pathData="M14,0H50A14,14 0 0 1 64,14V50A14,14 0 0 1 50,64H14A14,14 0 0 1 0,50V14A14,14 0 0 1 14,0Z"/>
    <path android:fillColor="#0B0D17" android:pathData="M22.5,14H27A2.5,2.5 0 0 1 29.5,16.5V48.5A2.5,2.5 0 0 1 27,51H22.5A2.5,2.5 0 0 1 20,48.5V16.5A2.5,2.5 0 0 1 22.5,14Z"/>
    <path android:fillColor="#0B0D17" android:pathData="M24,14H37L45,22V23.5H24Z"/>
    <path android:fillColor="#B8F35C" android:fillAlpha="0.4" android:pathData="M37,14V22H45Z"/>
    <path android:fillColor="#0B0D17" android:pathData="M22.5,30H35.5A2.5,2.5 0 0 1 38,32.5V36.5A2.5,2.5 0 0 1 35.5,39H22.5A2.5,2.5 0 0 1 20,36.5V32.5A2.5,2.5 0 0 1 22.5,30Z"/>
</vector>
```

`android/app/src/main/res/xml/filepaths.xml`

```xml
<?xml version="1.0" encoding="utf-8"?>
<paths>
    <files-path name="twa_splash" path="twa_splash/" />
</paths>
```

`android/app/src/main/res/xml/backup_rules.xml`

```xml
<?xml version="1.0" encoding="utf-8"?>
<full-backup-content>
    <exclude domain="root" path="." />
</full-backup-content>
```

`android/app/src/main/res/xml/data_extraction_rules.xml`

```xml
<?xml version="1.0" encoding="utf-8"?>
<data-extraction-rules>
    <cloud-backup>
        <exclude domain="root" />
    </cloud-backup>
    <device-transfer>
        <exclude domain="root" />
    </device-transfer>
</data-extraction-rules>
```

## Sources

Google's rules change. Check the page again at the task that uses it.

- [Trusted Web Activity guide](https://developer.chrome.com/docs/android/trusted-web-activity/integration-guide) and
  [sharing to one](https://developer.chrome.com/docs/android/trusted-web-activity/web-share-target)
- [android-browser-helper](https://github.com/GoogleChrome/android-browser-helper), whose README explains the crashes
- [Target API level](https://support.google.com/googleplay/android-developer/answer/11926878)
- [Testing for new personal accounts](https://support.google.com/googleplay/android-developer/answer/14151465)
- [Play App Signing](https://support.google.com/googleplay/android-developer/answer/9842756)
- [Data safety](https://support.google.com/googleplay/android-developer/answer/10787469)
- [Store graphics](https://support.google.com/googleplay/android-developer/answer/9866151)
- [Publishing API](https://developers.google.com/android-publisher/getting_started)
