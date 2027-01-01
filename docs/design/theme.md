# GOAL theme

The reference is the web score shell in `apps/web/src/app/globals.css`. Apply the
`.goal-score-shell` overrides after the root defaults. The web header and league
heading also set their own surface colors. Mobile reads the corresponding semantic
values from `packages/design-tokens/src/tokens.json` through NativeWind and
`semanticColors`. Keep the palette ramps separate from these UI roles.

Notification switches use the elevated surface when off, primary when on and
a white thumb. The theme check verifies the web switch classes. The mobile
Community test checks the rendered controls for alert types, quiet hours,
match alerts and live alerts during quiet hours.

| Role                                   | Value                      |
| -------------------------------------- | -------------------------- |
| Background, navigation, league heading | #121317, #0D0E12, #1A1B1F  |
| Surface, elevated surface, divider     | #1E1F23, #292A2E, #343539  |
| Primary action and its text            | #EAEA00, #1D1D00           |
| Foreground, secondary text             | #FFFFFF, #CFC4C5           |
| Accent, error, success                 | #00F1FF, #FF5D73, #69D98F  |
| Display and scores                     | Anton 400                  |
| Labels                                 | JetBrains Mono 600         |
| Body and team names                    | Hanken Grotesk 400 and 600 |
| Thai body and headings                 | Noto Sans Thai 400 and 700 |
| Small through extra-large radii        | 8, 12, 14, 22              |

Use square tabs and score rows. Keep a single heading for consecutive fixtures
in the same competition, season, stage and round. Show kickoff in Bangkok time
and keep missing scores distinct from a recorded zero.

Home uses a primary live label with ordinary score text. Fixtures uses a
destructive label and border with primary live scores. After an update failure
or ten minutes without a fresh observation, retain the score and remove live
emphasis. The Mobile theme workflow runs `pnpm test:theme:fixtures` to render
both clients and verify live, saved and refreshed rows. Match detail keeps the
numeric score in the foreground color and uses primary for confirmed match
status. Saved and unconfirmed status labels use the muted color until refreshed.

Community and followed matches use primary for live scores, foreground for
confirmed results and muted text for saved scores. A failed refresh removes the
live label and changes the cached live score to muted. A confirmed final keeps
its normal color. CI renders both clients and checks the score classes.

News uses primary text for article category labels and recommendation reasons.
Use muted text for the public feed notice when recommendations are empty or
unavailable. CI renders both feeds, checks the colors and verifies that readers
can retry recommendations without losing access to public articles.

Email sign-in uses primary actions with contrasting text and a dimmed disabled
state. Errors use destructive text and an alert role. A successful email request
replaces the error with muted instructions and a polite status announcement.
The `pnpm test:email` step renders the web and mobile states, including retries
after an expired link.

## Native brand assets

The wordmark in `apps/web/public/brand/goal-logo.svg` is the source for the
native icons and splash screen. After changing it or the background token, run
`pnpm mobile:assets` at the repository root. Review and commit the four PNGs in
`apps/mobile/assets/brand/` alongside the source change. The app icon is opaque,
the adaptive and monochrome Android icons share a transparent foreground, and
the small notification icon uses the G alone. These changes need a new native
build to appear on an installed device.

## Verification

Run `pnpm test:theme` after changing the web shell, shared tokens, fonts or mobile
styles. It checks CSS utility bindings and resolved NativeWind values, registered typefaces, logo paths,
fill, viewBox and transform, tab order, icons, routes and Thai and English labels.
It checks that the Expo root layout imports the stylesheet and compiles it for
iOS and Android with the app's NativeWind preset and content paths. Missing or
overridden navigation, score row, text and font styles fail CI even if the
shared token values are correct.
It compares both states of the account, search and LIVE buttons with the web
header and its button variants. Bottom tab icons and labels are checked in both states.
The AI Compare and match analysis checks compare the background and label colors
of each mobile submit button with the corresponding web button variant and any
color overrides. `pnpm test:theme:fixtures` also exercises account changes during
AI requests on both clients.
The web header and bottom bar must share the same base color. The native safe area,
navigation bars, content and Expo screen backgrounds are checked separately, along with
the league heading and the default and pressed backgrounds of fixture rows. It checks Expo appearance,
status bar contrast, launch colors and selected text pairs at 4.5:1. It also
checks the Expo image paths, PNG dimensions, transparency and decoded pixels
against fresh renders of the web logo. Android requires `expo-system-ui` for
the configured appearance.
For mobile headings from 2xl to 5xl, keep the Tailwind type scale and let the
native font determine line height so Thai tone marks and capitals fit on iOS.
It also flags literal colors and custom pixel radii in mobile UI code.
The check runs inside `pnpm check` and in the Mobile theme workflow on relevant
pushes to main. No application credentials are needed.

For visual verification, open the Thai and English views on a device. Check the
status bar and bottom insets, long team names, Thai vowels and tone marks,
keyboard access, loading and error states, and larger text sizes. The static
check cannot assess wrapping or touch behavior.
