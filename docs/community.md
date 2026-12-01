# Phase 2: Wallspace Community

A place inside Wallspace where students share their portfolios with students at their
school or everywhere, and get reactions and feedback to keep improving them.
This is the brief agreed with the owner on 2026-12-01. Nothing here is built yet.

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
