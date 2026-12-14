# Study Pad: Two-Button Gamepad and Study Log

Study your RemNote flashcards with a game controller, with separate settings for **computer, iPad/iPhone and Android**, a **flag-for-review** button and a **daily study log**.

Based on the official [RemNote Gamepad plugin](https://github.com/remnoteio/remnote-gamepad) (MIT licence), rewritten.

## Features

- **Two-button studying by default**: A = Remembered, B = Forgot. Y flags the card for review, minus (−) undoes. Every other button is switched off, so stray presses do nothing.
- **Separate settings per device type**: Computer, iPad/iPhone and Android each have their own button map and options. The plugin detects the device; you can override it per device.
- **Setup wizard**: press the buttons you want, one at a time. It also works out whether your controller has Xbox-style or Nintendo-style letters, so the on-screen hints match what's printed on your buttons.
- **Live tester**: shows exactly which button you pressed and what it will do.
- **Double-press guard**: ratings are ignored for a moment (350 ms by default) after the answer appears, so one double-press can't flip and rate a card.
- **Flag for review**: one button tags the current card (default tag "Review with Claude"; change it in Plugin Settings). Pressing it again on the same card removes the flag. The command "Study Pad: Open flagged cards" lists them all.
- **Hint bar and session timer**: a thin bar above the cards shows your buttons, cards done, cards forgotten and minutes, with a reminder at your session goal (10 minutes by default).
- **Daily study log**: after each session, a summary line per device per day goes on a log page ("Study Pad Log" by default):
  - cards, forgot rate, minutes, flagged count
  - breakdown by topic (taken from where the card lives, e.g. Medicine › Cardiovascular › Hypertension)
  - links to the cards you forgot and the cards you flagged

  Ratings made by tapping the screen are logged too, not just controller presses.
- **Rumble** on Forgot and Flag (optional; computers and Android only).

## Setup

1. Pair your controller with the device over Bluetooth. Most controllers should be in their Xbox / X-input mode.
2. Run the command **Study Pad: Controller settings** (quick code `pad`) and press **Start setup**.
3. Open a flashcard queue and press any button once to wake the controller.

## Commands

- **Study Pad: Controller settings**
- **Study Pad: Write today's log now**
- **Study Pad: Open flagged cards**

## Plugin settings

- Write a daily study log (on/off)
- Log page name
- Flag tag name
- Debug logging

## Permissions and data

- The plugin reads cards in your queue and their parent pages (to label topics in the log).
- It creates its own log page and the flag tag, and adds the flag tag to cards you flag (pressing flag again on the same card removes the tag).
- **It never deletes anything** (permission level ReadCreateModify, no Delete). The log remembers the IDs of the rows it created and only ever updates those rows in place. Anything you add to the log page, under a day's line or inside its sections, is left alone. A flag you remove later stays listed, marked "flag removed".
- Settings are stored in RemNote plugin storage. **No data leaves RemNote**: there are no network requests and no third-party services.

## Development

```
npm install
npm run dev     # then in RemNote: Settings > Plugins > Build > Develop from localhost
npm run build   # makes PluginZip.zip for upload
npx ts-node --compiler-options '{"module":"commonjs","esModuleInterop":true}' test/logic.test.ts
npx ts-node --compiler-options '{"module":"commonjs","esModuleInterop":true}' test/log.test.ts   # log never deletes, keeps user notes
```

## Changes

- **1.1.1:** listed in the plugin marketplace (was unlisted). No change to how the plugin works.
- **1.1.0:** the daily log no longer deletes and rewrites a day's rows. It tracks the rows it creates, updates only those, and keeps anything you add. Delete permission removed. Flagging fixed for image occlusion (all boxes share one Rem, so flags used to cancel out): the flag button now only adds a flag, and a second press on the same card removes it. A flag is written to the log straight away.
- **1.0.0:** first release.
