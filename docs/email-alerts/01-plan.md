# Email alerts anyone can sign up for

Matt, 2026-12-23: "I like the idea of emails that don't need an account - any email. Let's make
alerts / emails / newsletters way easier. Alerting on tags / keywords, venues, Thursdays."

Today every email needs an account, and signed-out people who tap the Top 30 bell are told to
create one.

## What someone can do

Type an email address, open the link in the confirmation email, tap Confirm, done. No account, no
password.

| They pick                                                                                                   | They get                                                  |
| ----------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| **An alert**: any search on the events feed (words, tags, venue, organizer, town, price, days, time of day) | New events that match, at most one email a day, or weekly |
| **The Thursday email**                                                                                      | 6 things to do on Fri, Sat, and Sun                       |
| **New in the Top 30**                                                                                       | The whole list once, then what's new on it each Thursday  |

One alert is just the feed's own filters saved with a label, so tags, keywords and venues are one
feature, not three. `queryFilteredEvents` already understands all of them.

All of one person's alerts go out in **one** email, never one each.

## Where it shows up

1. **The events feed**, whenever a search or filter is on: "Email me new events like these". It saves
   exactly what is on screen and shows it in words ("Trivia in West Asheville").
2. **An event's page**, under the description: "Email me when The Grey Eagle adds something". Uses the
   venue when we know it, otherwise the organizer, otherwise the event's main tag.
3. **`/emails`**: one page to set up any of the three from scratch (tick Thursday, tick Top 30, pick
   tags, type words, choose a venue). Linked from the footer and the Events menu.
4. **The Top 30 bell** for signed-out people: the email box, in place of "Create Account".

A signed-in visitor sees their own address filled in and still changes nothing about their account.
The account digest on `/profile` stays exactly as it is.

## Rules

- **Nothing is sent until they confirm.** The confirm link opens a page that shows what was asked for and one
  button. Opening it changes nothing, so a mail scanner can't confirm anyone, even one that runs the page.
- **The confirmation email repeats nothing the person typed**, only how many alerts were asked for: anyone
  can type in a stranger's address.
- **No sign-in to change or stop.** Every email has "Change what I get" (a private link to
  `/emails/manage`) and one-tap unsubscribe in the mail app (`List-Unsubscribe` + `List-Unsubscribe-Post`).
  The unsubscribe link in the email itself opens a page with one button. A plain GET never unsubscribes. The
  manage page also deletes the address for good.
- **New means new.** An event is sent for an alert once, only if we first listed it after the alert was
  made, and not when it's another date of something already listed (same title and the same named
  organizer, venue or street address). Match on a "not sent yet" list, never on "created since the last run": tags are written by
  the AI hours after an event is saved, so a time window would lose tag matches.
- At most 10 events per alert and 20 in one email, then "and 14 more" linking to the feed with that filter on.
  Gmail cuts off a message past 102 KB, and with it the unsubscribe link.
- No email when there's nothing new.
- **How often:** two choices, "When something new is added (at most once a day)" or "Once a week, on
  Thursday". Default to the first for words, venues and organizers, the second for a tag on its own.
- Same answer whether or not the address is already signed up, so nobody can test who is on the list.
- Limits stored in the database, not memory: 3 confirmation emails a day per mailbox (+tags, and dots at Gmail,
  are one mailbox), 10 sign-ups per IP an hour whoever the address belongs to (store hashes, not the IP or the
  address), 20 alerts per address. Past the daily limit the answer is the usual one and nothing changes, so the
  links already sent keep working. A hidden field catches bots.
- Addresses are never logged, never sent to PostHog (`ph-no-capture` on the form), and never in a URL.

## The Thursday email

- Thursday morning, Eastern. "6 things to do on Fri, Sat, and Sun" (Matt, 2026-12-23): for each day, the two
  best of each Top 30 list (overall, weird, meet people). One that is in already gives its place to the next in
  that list. Each day shows them under three headers: "Top rated", "Top AVL weird" and "Top social" (Matt,
  2026-12-24). Say plainly when one suits going alone or is free.
- Only events we can stand behind: they have a known start time and a venue or street address, and nothing
  looks cancelled or sold out. One whose listing has no description shows without one, never with a guess. "Free" only when the listing itself says so
  (`parsePublicOfferPrice`).
- Goes out by itself. Admins can see the next issue at `/admin/emails`, drop a pick (the next one takes its
  place), and send a test to themselves.
- Its picks end with a line pointing to Nathan's Newsletter (nathansnewsletter.com), a free, hand-picked weekend
  guide.
- **Off until `THURSDAY_EMAIL_ENABLED=true`**, when Matt decides. While it's off, the option isn't offered.

## Sending

- On Postmark's `outbound` stream, like every other email the site sends (2026-12-24). See "Postmark" below
  for giving them a stream of their own.
- **While `EMAIL_POSTAL_ADDRESS` is empty, nothing is offered and nothing is sent**: every sign-up box is
  hidden and the job does nothing. So the code can go live before the tables exist.
- One job, `/api/cron/email-alerts`, daily at 11:30 UTC, and again at 12:30 for anyone the first run didn't get
  to. It sends daily alerts, and on Thursdays the
  weekly ones and the Thursday email as one message per person. Recorded in
  `cron_job_runs`, and a run that ends with a problem posts to Slack.
- Safe to run twice: claim a person's send in the database before sending, and record what went out per
  alert. A crash may skip one person's email for a day; it must never send it twice.
- A bounced or suppressed address (Postmark's inactive-recipient error) is marked and not tried again.

## Data

Migration `drizzle/0034_email_alerts.sql`, additive, RLS on with no policies (deny all), run on the live
database by hand by Matt before deploying.

- `email_subscribers`: id, email (unique, lower-cased), status (`pending` | `confirmed` | `unsubscribed`
  | `bounced`), manage token, created/confirmed/unsubscribed times, the page they signed up on, last send claim.
- `email_alerts`: id, subscriber, kind (`search` | `thursday` | `top30`), filters (jsonb), label,
  frequency (`daily` | `weekly`), created time. One row per distinct filter set per person.
- `email_alert_events`: alert, event, title key, sent time. Primary key on alert + event.
- `email_signups`: one row per sign-up attempt, for the limits: hash of the IP, hash of the mailbox, time. Cleared
  after a day.

## Not in this version

Text messages, push notifications, an app, an email per event, merging the account digest into this,
alerts for news, camps or food trucks. Those can be new `kind`s later.

## As built (2026-12-23)

Where the code differs from the plan above, and why.

- **Each alert is confirmed, not just the address.** Otherwise anyone could add alerts to a confirmed
  stranger's address. The browser that confirmed remembers it, so its owner's next alert goes on at once;
  from anywhere else a new alert waits for a tap from a new email. A link turns on only what was asked for when
  its own email was sent. Signing out, or "Forget this device", makes the browser forget.
- **Unsubscribing keeps the alerts**, switched off, so "Turn them back on" works. "Delete my address"
  removes everything. Signing up again after stopping starts with only what was just asked for.
- **No title key column.** Whether an event is another date of a known series is worked out by comparing it
  with events of the same title starting within 180 days of it, hidden and removed copies included.
- **Matching runs in memory** over one read of the upcoming events, using the feed's client-side filter code,
  rather than one `queryFilteredEvents` per alert. The default spam filter applies, and events that run daily are left out.
- **"Today", "tomorrow" and "this weekend" aren't kept**, since they're over by the time there is something new. The
  box says so: "Covers any date, not just today."
- **The Top 30 is only what's new on it** (Matt, 2026-12-24): someone's first email has the whole list, and later ones
  the events that joined it since, each with its place ("#4"), or nothing when none did. Another date of an event
  they had isn't new, nor is one that dropped off and came back.
- **The Top 30 is part of the Thursday message**, as a short ranked list, not the Friday email. One message
  per person per day was the stronger rule. The Friday email still goes to accounts, unchanged.
- **The frequency choice reads "When something new is added"**; the longer wording was cut off in a phone's
  select. "At most one email a day" is said under the box.
- **An event is shown once per message**: a Thursday pick that also fits an alert counts as sent for both.
- **Extra settings**: `EMAIL_POSTAL_ADDRESS` (US law wants a postal address in commercial email) and
  `EMAIL_OUTBOX_DIR` (local and tests only: emails become files).
- **PostHog never starts on `/emails/manage`**, whose URL has a token when it's opened from an email.
- **Forgetting**: sign-ups nobody confirmed go after 14 days, the sign-up attempts after a day.
- **An issue of the Thursday email is stored once**, its picks and the dropped ones, in `season_picks`, not per
  person.
- **An alert that leaves tags out waits for the AI to tag an event**, since until then it could be what they don't
  want.

Known limits:

- A run that dies between writing a send down and Postmark taking it costs that person those events. That is
  the price of never sending twice.
- Sources that reuse a URL for a new event (Mountain Xpress, shared AVL Today links) update the old row, so the
  new event isn't seen as new.
- Someone with 20 stopped alerts who asks for 20 others and then turns both sets on has 40.
- A visitor's own blocked hosts and keywords don't apply: they live on their device.
- The feed's URL has no zip filter, so "And 14 more" under an alert with a zip opens a wider list.

## Postmark

What the code relies on, from Postmark's documentation (read 2026-12-23 and 24):

- Postmark recommends a Broadcast stream for newsletters, to keep them apart from account mail. The pages read
  don't say it is required:
  [transactional vs broadcast](https://postmarkapp.com/support/article/transactional-vs-broadcast),
  [can I send bulk emails](https://postmarkapp.com/support/article/can-i-send-bulk-emails),
  [best practices](https://postmarkapp.com/guides/best-practices-for-broadcast-sending).
- The `outbound` stream adds no unsubscribe link of its own and sends our `List-Unsubscribe` headers as they are.
- **If the list grows enough to want its own stream**, set `POSTMARK_BROADCAST_STREAM` to its ID. By default a Broadcast stream adds Postmark's own unsubscribe link and headers. Using ours needs the stream
  set to **Custom** unsubscribe handling, which Postmark's support has to approve:
  [managing your own unsubscribe process](https://postmarkapp.com/support/article/managing-your-own-unsubscribe-process),
  [the List-Unsubscribe header](https://postmarkapp.com/support/article/1299-how-to-include-a-list-unsubscribe-header),
  [`UnsubscribeHandlingType`](https://postmarkapp.com/developer/api/message-streams-api).
  **This has to be approved before the variable is set**: until then every email would carry two
  unsubscribe links, and someone who used Postmark's would be marked `bounced` here on the next send.
- An inactive recipient is error 406 on HTTP 422:
  [error codes](https://postmarkapp.com/developer/api/overview). Such an address is marked `bounced`.
- When someone confirms again, or turns their emails back on, after that, the block is lifted through the
  [suppressions API](https://postmarkapp.com/developer/api/suppressions-api). Postmark doesn't allow
  that for spam complaints, and then the page says their emails may not arrive.
- Each person's email is its own request, five at a time, so the
  [batch limit](https://postmarkapp.com/developer/api/email-api) of 500 doesn't come up.

## Switching it on

1. Run `drizzle/0034_email_alerts.sql` on the live database (the file, not `drizzle-kit push`, which turns RLS
   off), then deploy. Nothing shows yet.
2. In Vercel, set `EMAIL_POSTAL_ADDRESS` and redeploy. **Not before step 1**: it switches the sign-up boxes on.
3. Later, set `THURSDAY_EMAIL_ENABLED=true` and redeploy. Look at `/admin/emails` first and send yourself a test.
