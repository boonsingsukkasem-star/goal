# Notification defaults and quiet-hours policy

## Permission strategy

Do not ask for notification permission on first launch. Ask after the user follows a team, player,
or match and show the exact value they will receive. Core football content remains usable after a
denial. After permission has been granted, refresh the Expo token at authenticated app startup and
whenever the app returns to the foreground without showing another prompt.
Turning push off for this device persists across restarts for that account. Permission
revocation disables the registered device. Failed removals retry on a later refresh.

Each mobile registration attempt has a random ID. The app keeps the ID in secure storage
for the current account until it saves the server's device ID. After a lost response, the
app cancels that attempt before trying again, opting out or signing out. A cancellation
blocks a late request for 24 hours and leaves later registrations intact.

## Inbox

The inbox orders items by their first publication after quiet hours and eligibility checks.
Members without a device or push credentials still receive eligible items here. A rejected
push remains readable. Pending jobs, canceled deliveries, expired items and links to withdrawn
or expired articles cannot be listed or marked read. A refresh replaces the range returned
by the server and preserves previously confirmed reads.

The first page includes the unread count across the owner's visible inbox. Opening an item
reduces the total only once, after the server confirms the read. When the count is unavailable,
the inbox still opens and shows an unread indicator for loaded items without a numeric total.

Opening an inbox item or choosing the mark-as-read action records the first read time for
the signed-in owner. The inbox updates after server confirmation. Retrying preserves the
original timestamp. A push delivery receipt alone does not mark an item as read.

Lineup alerts open the selected fixture's lineup first, including after sign-in.
News alerts open the identified article in its published language. Trending alerts
return to Trending and breaking alerts return to Latest. Older alerts without a
story ID open the feed directly.

## Default preferences

| Event                                                | Default                      |
| ---------------------------------------------------- | ---------------------------- |
| Kickoff reminder, 15 minutes before a followed match | On                           |
| Goal and score correction for a followed match       | On                           |
| Half-time and full-time result                       | On                           |
| Red card for a followed match                        | On                           |
| Lineup available                                     | On                           |
| Substitution and yellow card                         | Off                          |
| AI momentum/context alert                            | On, high-confidence only     |
| Team/player breaking news                            | Off until explicitly enabled |
| Trending or promotional football news                | Off                          |

## Quiet hours and frequency

- Default quiet hours: 22:30–07:30 in the device timezone; fallback timezone is Asia/Bangkok.
- An explicitly chosen timezone takes precedence over future device registrations.
- Quiet hours apply to every category by default, including live matches.
- Users may explicitly enable “allow followed-match live alerts during quiet hours.” It is off by
  default and is never enabled through a dark pattern.
- AI context alerts: at most one per 15 minutes and three per match.
- News: at most two notifications per day per user.
- Each bilingual story counts once. Match published editions from the same research,
  topic, category, primary URL and complete citation set. Prefer the profile language
  when both editions qualify. Only explicit links to current favorites can trigger alerts.
- A story eligible for both news categories uses breaking when enabled, otherwise
  trending when enabled. Recheck publication, expiry, preferences and favorites before
  sending a queued alert, including after quiet hours.
- Deduplicate by user, fixture/event, category, and score/event version.

Match messages use the profile language and carry that language into the match
link. Only a live flag checked within ten minutes, from kickoff through six
hours after kickoff, can override quiet hours. A delayed update must not present
an old live flag as a new event.

Show the home and away score at the time of a goal only when the ordered
API-Football events reconcile to both match totals. Count an own goal for
the team credited by the feed. Exclude missed penalties and shootout kicks.
Report the shootout separately at full-time. A missing score becoming known,
or a previously known score becoming unknown, must not generate a second
alert for the same goal.

Store every device independently. Process Expo push receipts, disable `DeviceNotRegistered` tokens,
and require an Expo push access token. On Android, create the notification channel before requesting
permission. When Expo rotates a token, persist the replacement before disabling the previous device.
Notification bodies must avoid sensitive account or AI prompt content on lock screens.

Check receipts after 15 minutes. Retry pending tickets separately from sending messages.
Reconciliation picks up unchecked tickets from the last 24 hours in batches of 100.
An invalid token disables a device only while its owner and last registration timestamp
still match the original delivery. An accepted ticket does not prove device delivery.
