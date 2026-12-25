# Fork changes (web)

**What this fork adds.** Every feature below has been **tested by hand on a real library and works**, in addition
to the automated tests listed at the end. The two newest additions, Collapse all and the settings search on
Administration > Settings, have only been checked with automated tests so far.

1. [Face preview on hover](#1-face-preview-on-hover): see a photo of an unnamed person before naming or merging.
2. [People page](#2-people-page-people): Hide unnamed / Hide named filter, and select mode with bulk merge and
   bulk delete.
3. [Merge picker](#3-merge-picker): Hide named people, selected people listed first.
4. [Show & hide people](#4-show--hide-people-peoplemanage): the eye menu filters instantly; Done saves only the
   people you clicked.
5. [Settings search and Collapse all](#5-search-in-settings) on the user and admin settings pages.
6. [Trash retention quick setting](#6-trash-retention-quick-setting) for admins.
7. [Robustness](#7-robustness): a corrupt saved browser setting no longer breaks a page.

Personal fork of [Immich](https://github.com/immich-app/immich). This branch (`feat/web-face-preview-on-hover`,
based on v4.0.1) adds tools for cleaning up faces in large libraries and a few settings shortcuts. It is **not** an
upstream pull request. All changes are in the web app (`web/`) and translations (`i18n/en.json`); the server is
unchanged, so the build can be served as a custom web build next to a stock v4.0.1 server.

Screenshots use generated illustrations and demo data only.

## 1. Face preview on hover

<img src="fork-screenshots/01-people-hover-preview.png" width="720" alt="Hover preview on the People page">

- New "Face preview" toggle on the People page and in the merge picker (remembered in the browser).
- Hovering an **unnamed** person's card shows a popup with one of their photos and the face outlined, so you can
  recognise who it is before naming or merging. Named people get no popup.
- No popup while you are typing a name; a text field that merely keeps focus does not block it. The popup always
  fits inside the window.
- Built for slow disks: hover intent (~200 ms), aborts on mouse-out, a cap on parallel requests, back-off on errors,
  the small thumbnail first, and a lookup cache in `localStorage` (keyed by person + `updatedAt`, 24 h TTL, max 500
  entries, nothing stored for people without a face box).
- The cache is robust: cleared on logout and whenever a different user signs in (also covers OAuth logout), merged
  instead of overwritten when several tabs are open, a corrupt saved setting falls back to the default instead of
  breaking the page, a photo without a face box is looked up again after 60 s, and a photo that fails to load is not
  reused on the next hover.

## 2. People page (`/people`)

<img src="fork-screenshots/03-filters-dialog.png" width="720" alt="Filters dialog with Hide unnamed and Hide named">

- New filters in the Filters dialog: **Hide unnamed people** and **Hide named people**. View only, nothing is saved
  to the server; remembered in the browser and shared with the eye menu on the Show & hide page (section 4). Newly
  detected faces are hidden by "Hide unnamed" automatically.
- With "Hide unnamed" on, paging stops as soon as the server sort order proves no more named people can follow,
  instead of loading every page (usually one request). When everything is filtered out, a "Show all" button is shown.
- Overlapping pages no longer show the same person twice.
- Hiding a person or clearing a name no longer stops the paging early, and a failed load shows a Retry button
  instead of an empty page.

<img src="fork-screenshots/04-people-select-mode.png" width="720" alt="Select mode with the action bar">

- **Select mode**: a Select button next to the eye button. Click cards to tick them (Shift+click selects a range,
  Escape cancels; Escape inside a dialog only closes the dialog); the face preview still works. A bar with
  "N selected" offers:
  - **Merge**: pick the target person (the ticked people are listed first, others can be searched by name), confirm,
    and the rest are merged into it. Only people you own can be the target (the server would otherwise merge into a
    different person); shared people are left out. If some cannot be merged, an error says how many and those stay
    selected; a refused target counts as a failed merge. Choosing the only ticked person says there is nothing to
    merge.
  - **Delete**: first counts the affected photos (cancellable), then asks for confirmation, then moves the photos to
    the trash (restorable) in batches of 500 with progress, then deletes the people. Photos that also show a named
    person who was not selected are kept, and so are photos owned by someone else. A failure says how far it got
    and offers Retry (people already deleted by an interrupted attempt are skipped). People shared with you cannot
    be deleted. The list reloads afterwards so no one is skipped.
  - Note: faces left on kept photos become unassigned and may be grouped into a new person by the next face
    recognition run. Emptying the trash deletes external-library files from disk; on a read-only library they come
    back with the next rescan (the confirmation mentions this when it applies).

<img src="fork-screenshots/05-bulk-delete-confirm.png" width="720" alt="Bulk delete confirmation with photo counts">

## 3. Merge picker

<img src="fork-screenshots/02-merge-picker-preview.png" width="720" alt="Merge picker with Hide named people and hover preview">

- **Hide named people** checkbox (remembered in the browser).
- Cancel (X or Escape) returns to the People page.
- Thumbnails load lazily (far fewer requests on large libraries).

## 4. Show & hide people (`/people/manage`)

<img src="fork-screenshots/06-manage-view-filter-menu.png" width="720" alt="Eye menu with view filter options">

- The eye button is a dropdown view filter: **Show all**, **Hide all**, **Hide unnamed**, **Hide named**.
  - It only changes what is shown, instantly, on this page and on the People page. Nothing is saved to the server
    and nothing has to load first; the choice is remembered in the browser.
  - "Hide unnamed" and "Hide named" are independent toggles; both on = Hide all, both off = Show all. Clicking a
    checked item turns it off.
  - Requests stay small: one request per filter state, two for "Hide unnamed" on this page (the first visible and
    first hidden page); switching back to a state already seen needs none.
  - Older saved choices from earlier versions of this fork are converted once.
- Clicking person cards still toggles hidden/visible on the server, and **Done** saves only the people that were
  clicked (also ones the filter now hides). Large saves go in batches of 500 with a "saved / total" counter, each
  batch times out after 60 s, and a failed batch keeps the page open with only the unsaved people pending. A save
  that finishes after you left the page does not pull you back.
- While a filter is waiting for matching people to load, a spinner is shown instead of an empty grid, and the cards
  already loaded stay on screen while a filter switch fetches its first page. Retry after a failed load fetches only
  the page that failed.
- Clicking through large libraries (~10k people) no longer freezes the page.

## 5. Search in settings

<img src="fork-screenshots/07-settings-search.png" width="720" alt="Settings search results for embe">

- On the user settings page the top search box becomes **Search settings** (other pages keep the photo search).
- Typing e.g. "embe" lists matching settings; picking one opens its section (and any nested sections), scrolls to the
  setting and highlights it for 2 seconds. Keyboard navigation works; the highlight respects reduced motion.
- About 90 settings and sections are searchable, matched in the current language. Settings of features that are
  turned off (e.g. OAuth, passkeys) are not listed; "No results" is shown when nothing matches; Enter while composing
  text with an input method does not pick a result.
- Known limitation: like the navigation bar search box it replaces, it is not shown on screens narrower than 640 px.
- On Administration > Settings the page's own search box now finds individual settings (about 190 settings and
  sections), not just section titles; picking one opens its section (and any nested sections) and highlights it. All
  sections stay listed while you type, and the top bar keeps the photo search. The OAuth fields that the page labels
  with raw names (such as `client_id` and `scope`) are not searchable.

<img src="fork-screenshots/08-settings-collapse-all.png" width="720" alt="Collapse all button in the Settings header">

- A **Collapse all** button in the Settings page header (next to "Show keyboard shortcuts"; in the overflow menu on
  small screens) closes every open section, including nested ones, in one click.
- The same **Collapse all** button is on Administration > Settings, in the page header next to "Copy to clipboard". It
  is shown only while a section is open, and sits in the overflow menu on small screens.

## 6. Trash retention quick setting

<img src="fork-screenshots/09-trash-retention.png" width="720" alt="Trash retention dialog">

- Admins get a settings button next to **Empty trash** to choose how long trashed items are kept: 1 day, 7 days,
  2 weeks or 1 month. The current value is checked (a custom value is shown as "N days").
- Saving changes only the trash setting in the server config; the "deleted after N days" text updates right away.
- Disabled with an explanation when the server config is set by a config file. Non-admins don't see the button.

## 7. Robustness

- A corrupt or unreadable value in the browser's saved settings (`localStorage`) no longer breaks a page; the setting
  falls back to its default (shared `PersistedLocalStorage` helper).

## Testing

- Unit/component tests (vitest browser mode) cover each item above; last full run: 108 files, 1349 tests, all passing.
- Browser end-to-end checks ran against a real library with every write request intercepted, so no data changed,
  and again against a fully mocked API (no server data involved) with a synthetic 20,000-person library: menu
  clicks update the grid in about 15-150 ms with no server writes.
