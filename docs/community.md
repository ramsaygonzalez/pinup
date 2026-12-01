# Phase 2: Wallspace Community

A place inside Wallspace where students share their portfolios with students at their
school or everywhere, and get reactions and feedback to keep improving them.
This is the brief agreed with the owner on 2026-12-01. **It is built and live**; the
section at the end says what was decided along the way and where it differs from the
brief below. `docs/architecture.md` describes how it works.

## Decisions made with the owner

1. **Name: "Wallspace Community"** ("Community" in menus).
2. **Free students can share.** Any drafted site can be shared, paid or not. The
   Community is visible **only to signed-in students**. A public web address that anyone
   (recruiters) can open still needs a paid plan, so paying stays worth it.
3. **Schools are verified by school email.** A student confirms a school address
   (e.g. `name@clemson.edu`) with a 6-digit code, the same way sign-in works. Verified
   students get a school badge. "My school" visibility is only meaningful because of this.
4. **Only verified students can comment and react.**

## What students get

- **A visibility choice per portfolio**, in the wizard (onboarding and the Publish tab):
  *Not shared* (default) · *My school* · *Everyone*. Changing it is instant.
- **Community pages**: browse portfolios, filter by school, major/discipline, newest and
  most appreciated. A shared portfolio opens in a Community view: the student's own site
  design plus a comments and reactions panel (per site and per project).
- **Reactions**: a small fixed set (e.g. 👏 🔥 💡 📌), one of each per person.
- **Comments and feedback**: a plain comment, or a "Feedback" post tagged by type
  (layout, writing, images, overall) that the owner can mark *helpful* or *done*.
- **Owner as moderator** of their own portfolio: hide or delete any comment, turn
  comments off, require approval before comments show, block a person.
- **Notifications**: email digest ("3 new comments on your portfolio"), with an off switch.

## Safety (as important as the features)

- Report a comment or a portfolio; reports go to the admin pages with hide/remove/ban.
- Wallspace AI screens each comment before it shows and holds back abuse, harassment
  and personal information (comments held for the owner or admin to review).
- Rate limits on comments and reactions; new accounts limited until verified.
- Community guidelines page, linked from the terms; terms and privacy updated
  (who can see shared work, how comments are moderated, how to leave).
- Deleting an account deletes the student's comments and reactions too.
- Students can be under 18: no direct messages, no public profiles outside the
  Community, only first name + last initial and school shown to other students
  (to be confirmed with the owner).

## Suggested build order

1. Schools and school-email verification (table of schools by email domain, a
   `school_verifications` flow reusing the sign-in code helpers, badge on the account).
2. Visibility setting on sites, Community browse pages and the Community view of a
   portfolio (signed-in, verified-school rules enforced on the server).
3. Reactions, then comments and feedback, with owner moderation.
4. Reports, AI screening, admin moderation queue, rate limits.
5. Email digests, guidelines page, terms and privacy updates.

New D1 migrations (schools, verifications, comments, reactions, reports, blocks, a
visibility column on sites) must be applied to production as described in
`HANDOFF.md` before the code that needs them is pushed to `main`.

## What was built (2026-12-01)

All five steps are live. Decisions the owner made while it was being built, and choices
that differ from the brief above:

- **Verified students only, for everything.** The brief let any signed-in account
  browse; the owner chose that nobody sees shared work without a confirmed school email.
- **Names:** first name + last initial · school, confirmed. The portfolio itself shows
  the name as the student wrote it.
- **Contact details** are hidden in the Community view unless the student switches them
  on, and then only email and links. The contact form and résumé never show there: a
  form would be a private message to a student's inbox.
- **Schools:** any `.edu` verifies at once; other domains after an admin adds them.
  Alumni addresses are refused. A verification lasts 12 months.
- **Reactions are "crit stickers"** (Applause, Fire, Idea, Pin it), drawn by us.
- **Comments shipped together with their safety**, not before it (the brief's order had
  comments in step 3 and screening in step 4).
- **A comment the screening holds goes to an admin, not to the portfolio's owner**, so a
  student is never shown abuse aimed at them. The owner approves only comments that
  already passed screening, when they turned "approve first" on.
- **Classmates see the latest saved draft**, not the paid live version.
- **Sharing in onboarding is only a question.** Nothing is shared before the student has
  seen their draft; the editor then offers to share.
- The digest is one email a day at most, with counts and a link, never anyone's words.

Not built: a reminder before a verification lapses; a list of schools to filter the Wall
by (there is "Everyone" and "My school"); comment counts in the digest per project.
