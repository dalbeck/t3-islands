# T3 Islands

Eight native T3 Code themes inspired by [JetBrains Islands](https://blog.jetbrains.com/platform/2025/12/meet-the-islands-theme-the-new-default-look-for-jetbrains-ides/). All support light and dark appearances and can follow the system. T3 applies custom themes to desktop and web. Mobile keeps its existing appearance.

| Theme | Appearance |
| --- | --- |
| [Islands](themes/islands.json) | Matching sidebar and conversation surfaces |
| [Islands Tinted](themes/islands-tinted.json) | A distinct background for the sidebar and details panel |

### Islands with T3 colors

Choose an **Islands ·** entry in Settings → Appearance to keep the Islands spacing and typography with one of T3’s palettes. Selecting a built-in theme directly restores its original layout.

| T3 palette | Islands version |
| --- | --- |
| T3 Code | [Islands · T3 Code](themes/islands-t3-code.json) |
| T3 Chat | [Islands · T3 Chat](themes/islands-t3-chat.json) |
| Grove | [Islands · Grove](themes/islands-grove.json) |
| Ocean | [Islands · Ocean](themes/islands-ocean.json) |
| Ember | [Islands · Ember](themes/islands-ember.json) |
| Iris | [Islands · Iris](themes/islands-iris.json) |

Each version starts with all 61 color roles for each appearance. Islands adjusts the active search match, terminal selection and terminal scrollbar colors for readability. The desktop header and gutters use the palette’s divider colors to keep the panels distinct. Artwork and styling specific to built-in theme IDs may differ.

[The palette snapshot](src/t3-palettes.json) comes from [T3 Code’s theme definitions](https://github.com/pingdotgg/t3code/blob/d8e07759c18c99e2f090bab89ad9ce7f7225023e/packages/shared/src/themePalettes.ts) under [T3’s MIT license](src/T3-LICENSE.txt). Both modes for all six palettes were checked against Nightly 0.1.17-nightly.20261218.6418. The upstream palette source was identical in [Nightly 0.1.18-nightly.20261221.6574](https://github.com/pingdotgg/t3code/blob/c6b578420ec0d035e2099dfa5102ec4858cff68f/packages/shared/src/themePalettes.ts). The files do not track future upstream palette edits automatically. To refresh them, copy the two T3 Code color maps and each built-in theme’s light and dark maps from the corresponding release, rebuild and republish under the same IDs.

## Install and switch

From this repository, use a T3 CLI that supports custom themes. Publishing selects the theme on this machine and the web app served by this environment. Run the preferred theme last. The commands preserve the appearance mode and sidebar row settings.

```sh
for theme in "$PWD"/themes/islands-*.json; do
  t3 theme set "$theme" || break
done
t3 theme set "$PWD/themes/islands.json"
t3 theme show
```

Switch in **Settings → Appearance**, or run `t3 theme set islands-tinted` or `t3 theme set islands` after publishing. To restore the stock appearance, choose **T3 Code** in the theme picker. The tested Nightly CLI rejects the stock ID. Its `theme clear` command only removes the environment preference and leaves client selections in place.

### Typography

All eight themes prefer Inter for interface and prompt text, with T3’s bundled Inter Variable as a fallback. Code uses JetBrains Mono. The themes leave font sizes and smoothing unchanged. Explicit choices in **Settings → Appearance → Typography** take precedence over the theme defaults.

T3 renders the terminal separately. Choose **JetBrains Mono** as the code font and, if separate font settings are enabled, as the terminal font too. These native choices apply across themes. On a new machine, install [JetBrains Mono](https://www.jetbrains.com/lp/mono/) and optionally [Inter](https://github.com/google/fonts/tree/main/ofl/inter) before starting T3.

## Build and verify

Requires Node.js (tested on 24) and no third-party packages. Edit [the palette generator](src/build.mjs) and [the shared CSS](src/islands.css), then regenerate the theme files.

```sh
node src/build.mjs
node --test src/*.test.mjs skills/t3-islands/scripts/*.test.mjs
```

For a smoke test without switching the live environment, import and switch in a temporary T3 directory.

```sh
test_dir="$(mktemp -d)"
t3 theme set --base-dir "$test_dir" "$PWD/themes/islands-tinted.json"
t3 theme set --base-dir "$test_dir" "$PWD/themes/islands.json"
t3 theme set --base-dir "$test_dir" islands-tinted
t3 theme show --base-dir "$test_dir"
```

## Sidebar and tool windows

On desktop, expanded thread rows keep a compact title and metadata line. Section labels match Quiet’s typography. A pulse marks Working, an eye marks Review and a circled check marks Settled. Snoozed uses an alarm clock and Needs Attention uses a bell. Only collapsible sections have a disclosure arrow. In local builds, hover over a grouped row or focus it with the keyboard to reveal the local machine name. The machine icon, remote labels, repository labels and native action controls remain available. Keep T3’s wide environment item enabled for these labels and Captain counts.

On desktop and web, open **Projects → All environments** beside Search to filter the sidebar on this device. For a repository shared with a linked Mac, hiding either environment keeps the heading and shows the remaining machine’s thread count. Local activity counts disappear from that heading when only the linked Mac is visible. Filtering leaves automatic grouping and the private board unchanged.

The inline right panel uses the current palette for tabs, tree surfaces and terminal tabs. The Diff toolbar has room above and below its controls, a divider, and a second line when the panel is too narrow. Pull request reviews have a separate inset above the repository and status, extra room before the title and more space around the tabs and reviewer details. Short windows use a smaller top inset. The theme leaves code, diff contents, terminal rendering and resize handles to T3.

Conversation styling follows the active palette. Code headers use the code font, assistant messages have a little extra space, and expanded tool calls have a fine outline. The composer uses T3’s own surface and focus variables so contrast settings and keyboard focus keep working.

Desktop settings, search, the command palette, menus, popovers, tooltips, terminal tabs and scrollbar thumbs use palette colors. These overrides apply at 768px and wider and defer to forced colors. Native focus cues and scroll behavior stay in place.

## Native review workflow

These preferences are separate from the theme files. Switching palettes leaves them alone. The Mac setup uses **Settings → Chat → Open threads at your last message** to put the prompt above its reply. The **Threads** title instructions apply to new and regenerated titles. They ask for a short action and subject in sentence case, preserving useful issue IDs and omitting role tags. Existing titles stay intact. **Source Control** review guide instructions prioritize user impact, risky changes, evidence, missing tests and verification steps.

| Mac shortcut | Action |
| --- | --- |
| ⌘⇧U | Toggle read or unread |
| ⌘⌥↑ / ⌘⌥↓ | Previous or next turn outside text fields |
| ⌘⇧S | Settle the current thread |
| ⌘Return | Send and go to the next thread when the composer is eligible |
| ⌃Tab / ⌃⇧Tab | Next or previous thread |

The first two rows are custom bindings in **Settings → Keybindings**. They leave the terminal and browser preview alone. The remaining rows use existing T3 bindings. T3 follows its native navigation order, which can differ from the visible Review order. Use the reset controls in Threads and Source Control to clear custom instructions.

## Needs Attention, Working, Review, Active and Quiet

**Needs Attention** appears above Working when the local helper sees a pending approval, question, background action or guest request. A request moves its managed owner accordion with it. Inside the accordion, the affected repository section comes first and a Captain stays with its children. An ungrouped request moves up on its own. The heading disappears when the last request clears. An owner with both requests and unread results appears once under Needs Attention and keeps its review dots. User-created groups, pins, snoozes and settled threads are excluded from this promotion.

When Working is enabled and has entries, Islands places the section above the regular thread list. Snoozed and Settled keep the remaining space below the list. The theme changes visual order only. Keyboard traversal and drag behavior still follow T3’s own list model. The visibility preference is unchanged.

**Review** appears below Working for unread completions. The automatic helper temporarily moves each eligible unread thread into a separate native group with the same owner name and icon. The Review and Active accordions have different IDs, so each collapses independently. A green dot marks unread results. Reading a result returns it to its original owner. The last result leaving an accordion removes that accordion. Manual moves take priority for that completion. The helper saves the original membership before dispatch and restores outstanding moves on uninstall.

**Active** holds the remaining open project groups. A read sibling stays here even when its Captain is in Review. The section headings themselves are decorative. Loose unread threads still appear individually in Review. Without the updated helper, a group with an unread completion moves as a unit. Install the updated helper on each linked Mac that owns threads. Shared owner IDs produce matching Review IDs across machines. The dashboard's Review column uses separate criteria.

**Quiet** is a native collapsible group above Snoozed and Settled. The helper moves open threads there after seven full days without a visit, message, run or reopening. Editing group metadata alone does not reset that clock. Opening a thread or resuming work brings it back to its saved owner or loose position. Working still takes priority during a run. Related open Captains and children move together only when the whole family qualifies. Busy work, unread results, pending requests, pins, snoozes, settled threads and custom groups are protected. Moving a thread out manually keeps it out until a fresh activity cycle.

Collapsed managed owners and expanded repository headings show **◌** for running threads and **●** for unread results. The number after the repository name counts rows in that section. The activity numbers can include a thread temporarily on Working. Its saved owner receives the count and only the first matching heading shows it. A first run can count toward its existing destination before it joins the group. Custom groups and Quiet do not get owner totals.

The wide **Environment** field also shows short, monochrome details in the installed themes. A narrow row can truncate these details to keep the native controls accessible.

- **↳ 3  ◌ 1  ● 1** means three open direct children, one running and one awaiting review. Zero values are omitted. Visiting an unread child clears its review count.
- **30m+** and **1h+** flag long runs. The clock resets on a new run. Blocked and paused work has no duration label. **Run failed** signals an explicit run failure, separate from a PR check failure. Stopped or interrupted runs do not get this label.
- **8d** in Quiet means eight full days since the last activity T3 recorded. The count uses the same clock as Quiet membership.
- **CI failed**, **Changes requested**, **Conflict** and **PR ready** summarize T3’s latest PR snapshots, in that order of priority. A ready label requires all open PRs to be approved, passing, mergeable and out of draft. Incomplete data suppresses readiness. These labels can lag the host. Check the PR panel before merging. The helper adds no network calls to GitHub or GitLab for this feature.

The helper checks eligibility on sidebar events and its regular connection heartbeat. Run `node skills/t3-islands/scripts/launch-agent.mjs check` to preview counts without applying changes. The original memberships and Quiet group ID stay in private `auto-history.json`. Removing the helper restores its visible temporary memberships. The native group remains available across themes. Its bottom placement and repository headings come from the installed Islands variants.

The portable themes handle loose threads and collapsed groups. For expanded groups, the installed copies use local group IDs to match each header and its members. The login helper refreshes newly synced groups automatically. For a manual rebuild, run `node src/build.mjs --local` in this checkout and republish the resulting themes from `~/.local/share/t3-islands/themes/` with their original IDs. Avoid replacing them with the portable copies if you want expanded groups to move together. Only the local builds contain those IDs.

After a Nightly update, verify the shelf row attributes, the unread check mask, flex container and provider SVG classes. Test the shelf both expanded and collapsed. If a selector changes, the app may fall back to its original layout and symbols.

### Sidebar stability modes

Set optional `sidebarMode` in private `~/.local/share/t3-islands/auto-config.json` to control how the sidebar organizes concurrent threads. Omitting the field keeps `bands`. After editing `sidebarMode`, restart the helper (for example with `node skills/t3-islands/scripts/launch-agent.mjs install`) so it drains temporary memberships from the previous mode cleanly and rebuilds the selected theme. On linked Macs, set the same `sidebarMode` and update the helper on each owning Mac for consistent grouping. Note that `groupsOnly` skips private theme CSS, so `In Flight` uses T3's native group position without custom slot ordering or approval highlights.

- **`bands`** (default): keeps the Needs Attention, Working, Review and Active shelves, with direct Working-to-Review handoffs (skipping the Active flash) and echo-guarded transitions.
- **`inflight`**: merges Working, Needs Attention and Review into one shared cross-Mac native **In Flight** accordion pinned above your collapsed Active owners. Active threads (running, waiting for approval, unread completions, and recent unread failures within 7 days) enter `In Flight` once in append-only CSS slot order and stay in the same row through approvals, completions, read dwell and follow-up turns. Native status icons, a subtle amber background for approvals, and rolled-up `! ◌ ●` counts on the `In Flight` header distinguish states without shifting rows. Read threads remain in place (dimmed) for 3 minutes while focused (or 45 seconds after you switch to another thread, keeping visit timestamps strictly in memory) before returning to their saved owner group. Captain trees stay connected inside `In Flight` and keep the Captain in place until its children finish their dwell. Active owner groups keep purely alphabetical repository headings below `In Flight`.

## Native saved views

In **Pull requests** or **Issues**, apply the filters below and choose **Views → Save current view**. Saved views belong to the client and are independent of the palette. Start each view with all projects, all providers, everyone and open items.

| List | View | Additional filter |
| --- | --- | --- |
| Pull requests | Needs My Review | Involvement → Reviewing |
| Pull requests | Failing CI | Checks → Failing |
| Pull requests | Changes Requested | Review → Changes requested |
| Pull requests | Drafts | Draft → Drafts only |
| Issues | Assigned to Me | Involvement → Assigned to me |
| Issues | Mentioning Me | Involvement → Mentioning me |
| Issues | Project-specific open issues | Projects → deselect Show all, then select the project |

T3 saves the excluded projects in the project picker. Check this view when linking new projects.

## Use the Islands board in stock T3

The [T3 Islands skill](skills/t3-islands/SKILL.md) uses the local Codex agent and T3’s project and thread tools. The theme and skill can be installed independently. To install the skill from this checkout on macOS, run the following once.

```sh
mkdir -p "$HOME/.codex/skills"
ln -s "$PWD/skills/t3-islands" "$HOME/.codex/skills/t3-islands"
```

- Ask **$t3-islands refresh my board** for a read-only snapshot. Choose any combination of owners, narrow to one project, search titles or show quarterbacks. Owner counts cover all available projects. Card counts reflect the current filters. Each linked title uses T3’s supplied thread URL. The desktop app must handle the URL for navigation to work.
- **Doing** includes running and waiting threads. **Review** includes input requests and completed runs awaiting triage. **Done** contains settled threads updated in the last seven days. The history limit is 1,200 settled entries. Other states appear above the columns. A cancelled run can be settled, so the board also shows the outcome.
- Expand a quarterback to see its children within the snapshot. The board recognizes subagents and delegated children in this environment. Ordinary forks, monitors and background commands do not imply supervision.
- Ask **$t3-islands sync logos and ownership groups** to apply native metadata. This full sync is on demand. The optional Mac helper below handles new thread assignments independently. It skips existing logo overrides and puts loose threads without a project or confirmed owner into **Other**. If a project later gains a recognized owner, the next group sync can move it from the managed Other group into its owner group. Manual groups stay intact. The sync leaves thread titles alone.
- The board uses the official [GitHub Invertocat](https://brand.github.com/foundations/logo) in [GitHub green](https://brand.github.com/foundations/color) and the full-color [GitLab Tanuki](https://about.gitlab.com/press/press-kit/). The paths in [providers.json](src/providers.json) come from the GitHub logo kit and the GitLab press SVG. The marks identify the hosting providers. They remain the property of their respective owners.
- Islands styles the native GitHub and GitLab group symbols and bolds the adjacent owner name. It uses GitHub’s vector path and a CSS rendering of GitLab’s colored facets. Other groups keep their existing appearance. The installed private themes also show owner images in group headers. Organization images appear on projects and board cards. GitLab projects use the nearest accessible group avatar. GitHub personal accounts keep their existing project icon.

Avatar sync uses gh, glab, curl and macOS sips. Sign in with the relevant provider CLIs on the local T3 host. The private cache, HTML file, metadata and sync journals live under `~/.local/share/t3-islands/`. Keep the cache in place while projects refer to it. Treat the generated board and T3 render as private. They contain real thread titles, links and images. No chat bodies or credentials are required in the snapshot.

An explicit consolidation can migrate selected topic groups to owner groups. Run `node plan.mjs group --from=<source-group-uuid>` in the skill scripts directory, repeating the flag for each approved source. Inspect the plan before applying. A private `owner-overrides.json` keyed by `environmentId/projectId` can supply a confirmed provider, host and owner for a parent directory with no repository identity. T3’s repository identity takes precedence.

For rollback, ask the skill to inspect the corresponding local journal and undo the sync. It checks open thread titles and group IDs before restoring them. Use Project Settings to clear added favicon paths. The tested API rejects an empty path. The skill leaves the app bundle, update channel and theme preferences unchanged.

## Automatic grouping and captain markers on macOS

The optional [local helper](skills/t3-islands/scripts/watch.mjs) subscribes to T3’s sidebar events. It runs in your Mac login session, uses no AI turns, and leaves the T3 app and updater untouched. It targets the installed T3 orchestration protocol v2. It checks the environment ID and version before connecting and stops processing unknown event formats. A protocol change in a future Nightly could require a helper update.

New top-level threads stay eligible for Working through their first run. Islands then files eligible threads by GitHub owner or top-level GitLab group, using the same owner overrides and Other group as manual sync. Manual groups, pins, snoozes, settled rows and subagents are excluded. The installation date limits initial filing only. Newly created owner groups automatically get Review sorting on the selected Islands palette.

For linked Macs, enable **Settings → Labs → Thread groups** on each environment. To share an accordion across machines, reuse the exact group ID, name and icon. A matching name alone can produce two headings. Group membership lives on the machine that owns the thread. The login helper processes only its local environment.

For automatic repository headings on the Mac displaying the sidebar, set `linkedEnvironmentId` in its private `auto-config.json` to the other Mac’s ID from `t3 environment list --json`, then reinstall the helper. Use an existing T3 Connect link with shared group IDs. The helper opens a read-only MCP session on the local T3 server and checks open thread and project metadata at startup and every 30 seconds. It keeps the session credential in memory and requests revocation on shutdown. No AI runs or remote edits are involved.

The private `linked-repositories.json` stores only environment, thread and group IDs and repository names. A failed check preserves the last successful snapshot. Check `linked` in `auto-status.json` for the last successful time, row count and retry state. Remove `linkedEnvironmentId` and reinstall to stop polling. The snapshot still supplies headings until removed. Linked rows do not contribute to local activity counts.

A linked Mac can run grouping alone, with no Islands palettes installed. This mode handles owner filing, Working, Review and Quiet. It skips theme publishing, recovery, logo downloads and project icon updates. The linked Mac must have T3 running in a logged-in macOS session. It can organize while the other Mac is offline.

For a fresh grouping-only installation, use a private directory at `~/.local/share/t3-islands/` with mode 0700 and create two files with mode 0600.

- In `groups.json`, key the selected owner definitions by `<linked-environment-id>/<host>/<owner>` and Other by `<linked-environment-id>/other`. Reuse each group object exactly. Only share definitions for groups that belong on both Macs. Independently created groups do not automatically share IDs.
- In `auto-config.json`, set `env` to the linked Mac’s local T3 environment ID, `since` to the installation time in Unix milliseconds, `groupsOnly` to `true` and `quietGroup` to the shared Quiet group object from the original helper’s `auto-history.json` under `quiet.group`. Leave snapshots, journals, tokens and private themes on their respective devices.

From the checkout on the linked Mac, run `node skills/t3-islands/scripts/watch.mjs --managed --check`, then use the install and check commands below. Confirm `groupsOnly` is true in the connected status. Existing threads stay in their groups for at least a week before becoming eligible for Quiet. A later visit or run restarts that thread’s seven days. Preserve the installation timestamp on upgrades. When using a version-specific Node path, reinstall the helper before removing that Node version.

T3 excludes grouped rows from its native Working shelf. The [Working helper](skills/t3-islands/scripts/working.mjs) temporarily removes a running thread from an exact, unchanged Islands-managed group, including Other. It records the original membership in private `auto-history.json` before the change. When the thread stops running, including when it waits for input, the helper restores the membership only if the thread remains ungrouped. A manual regroup takes precedence. Both writes check the current group. Only the running row moves. The helper recovers outstanding memberships on reconnect and attempts to return them before uninstalling. Keep Working enabled in the client to see the shelf. Hiding a client-side shelf does not turn off the helper.

T3 also creates groups named after the launching Captain. The helper recognizes these only when the group has no icon, its name matches the Captain’s title, and every other member has a verified direct link to that Captain. When every member belongs to the same known managed owner, the helper files the family under that owner. Running members stay in Working and return there individually when they stop. Renamed groups and groups with unrelated members stay put. Collapsing a group hides the current thread’s extra sidebar row until you expand it again. It leaves the conversation open.

The [repository layout](skills/t3-islands/scripts/repositories.mjs) uses the GitHub or GitLab repository name from T3’s repository identity. Each repository heading in an expanded managed group uses a small `</>` mark and JetBrains Mono Medium. Internal padding separates repository headings while the group background remains continuous. Agent badges have extra space below and at the trailing edge. The number beside the heading counts the threads in that section, including children. Requests come first, followed by unread results and other threads. Within each section, repositories with Captain families come first, then the others, alphabetically. If a repository has both unread and read threads, its heading appears on both sides of the divider. The headings have no separate collapse button. T3’s owner controls, thread titles and saved order remain unchanged.

Working rows with a known repository show its name beside the machine icon. Hover over that label to see the machine name. A family spanning multiple repositories stays together under **Multiple repositories**, with the same inline labels on rows with known repositories. Projects without a remote identity keep their native details. An owner without repository data gets a temporary **No repository** heading only when needed to sort requests. Private labels are rebuilt from local shell events and stay out of portable themes. The helper compacts generated private rules and skips duplicate Review sorting when repository headings already handle it. To stay within T3’s 100,000-character limit it can fall back to provider icons, then drop repository headings and restore generic Review sorting. It never cuts a CSS block in half.

The [Captain shield](skills/t3-islands/scripts/captains.mjs) identifies the parent of an open linked thread. The ↳ count includes direct open children even while one side is in Working. It excludes settled, archived, pinned and snoozed children. A background subagent, previous delegation or a completed run alone cannot create a shield. In Working, a small shield precedes the Captain’s title and a bent arrow identifies a child. A grouped child keeps the arrow while its Captain is away. When both return, the shared branch replaces the inline markers. T3's native subagent indicator remains independent.

The [completion tracker](skills/t3-islands/scripts/completion.mjs) counts verified direct children that T3 has marked settled. With no settlements the arrow shows the open count. After the first settlement it can show **2/5 complete**, then **All complete**. Reopening a child updates the total. A finished run that still needs review remains open. Missing children are checked with metadata-only requests on reconnect. Unresolved records cannot trigger an all-complete message.

On wide rows, **WT** and six characters distinguish worktrees without showing paths or branches. Scratch folders are excluded. **Review** shows the age of an unread completion in intervals under an hour, then 1, 3, 6 and 12 hours, then whole days. It clears when T3 records a visit. The native actions keep priority when space is limited.

For open agent-launched top-level MCP threads, including older threads, the [family resolver](skills/t3-islands/scripts/families.mjs) checks the sender of the first run’s user message. T3’s shell omits this field, so the helper reads the thread snapshot from the same authenticated loopback server and discards its contents after the check. It caches the result locally and retries incomplete launches. Ordinary replies, similar titles, forks and shared repositories do not establish a link.

When the Captain and child share an expanded active group, Islands indents child rows directly below their Captain. One line starts below the Captain shield, branches toward each visible child and turns into the last child without extending below it. Independent rows retain their alignment without a tree line. When only one family member is unread, it moves to Review and the branch reconnects after it returns. Working, pinned, moved, settled and ungrouped rows keep their own sections. The visual branch is one level deep. It leaves T3’s underlying order, keyboard navigation, drag behavior, group membership and click targets unchanged. T3 still controls collapse at the owner level.

The private `captains.json` ledger contains environment, group and thread IDs, their relationships, repository labels and section membership. The helper updates the selected Islands theme through `t3 theme set` when the marker list changes, usually within a few seconds. It checks for palette switches about once a minute and skips unrelated themes. Keep local themes and the ledger out of Git. The distributed themes have no thread IDs. The newest roles take priority if the stylesheet reaches T3’s limit. Markers depend on Nightly’s row and tree markup. The native subagent count and Review status retain their own meanings.

### Owner images

The helper resolves repository namespaces with the local gh and glab CLIs when the set of projects changes. It checks daily for updates and caches successful downloads for seven days. New projects with no explicit icon use the nearest available organization or subgroup image. The helper records existing icons and its own assignments so manual changes and clears stick. Personal GitHub images are limited to group headers. If the host has no image, the provider symbol remains. The **Other** folder keeps its native icon.

The helper prepares 32-pixel PNGs for the private header styles. An optional private `brand-overrides.json` maps a lowercase host/owner to an absolute PNG path under `~/.local/share/t3-islands/marks/`. This is useful for an organization whose top-level GitLab group has no image. User assets, group IDs and generated theme copies stay outside the repository. Keep the generated files private when sharing themes. Use the portable builds in `themes/` for distribution.

### Update checks

On startup, reconnection and installed app changes, the helper reads the desktop version and checks for the sidebar, Review, panel and orchestration features it uses. It also checks all eight private theme files, the protocol and initial shell synchronization. The report goes to `~/.local/share/t3-islands/compatibility.json`. The helper requests a macOS notification on a new failure, pauses the affected automation and rechecks automatically. Delivery depends on macOS notification settings. Inspection reads the installed bundle without executing or modifying its contents. These checks detect missing hooks and incompatible protocols. A changed layout can still need a visual check.

The helper validates all eight palettes and keeps private snapshots in `~/.local/share/t3-islands/last-known-good`. With an Islands theme selected, a compatible connected helper can republish missing or recognizably truncated files through the T3 CLI and restore the previous selection. It leaves readable custom replacements alone. Check the report’s `features` and `recovery` fields for paused features, backup status and validation errors. To retry recovery manually, run `node skills/t3-islands/scripts/recovery.mjs restore` from the repository root. The dry run `node skills/t3-islands/scripts/launch-agent.mjs check` leaves the snapshots and live themes alone.

### Installation

Install after the first group sync and private theme publication with Node 24 and the T3 desktop CLI available. Run these commands from the repository root.

```sh
node skills/t3-islands/scripts/launch-agent.mjs install
node skills/t3-islands/scripts/launch-agent.mjs check
cat ~/.local/share/t3-islands/auto-status.json
```

The check makes a separate read-only connection. The status file reports the background connection, assignment count, captain and family counts and last theme check. The helper uses a private copy of its scripts under `~/.local/share/t3-islands/agent/`. Rerun install to update the copy. To stop it and remove its login entry while keeping existing groups, run `node skills/t3-islands/scripts/launch-agent.mjs remove`.

The T3 connection uses only the local loopback server. Avatar resolution separately contacts GitHub, GitHub’s avatar host and configured GitLab hosts with the repository owner or namespace. It requests short-lived T3 CLI sessions scoped to `orchestration:read` and `orchestration:operate` and revokes them on clean disconnect. These scopes permit more operations than the helper uses. The sidebar feed can include message previews. The helper discards them and saves only local theme and grouping information, IDs and timestamps. It does not save bearer tokens. The login entry restarts the client when the server returns. It catches up on eligible threads created since installation, including while it was offline.

## Design studies

The mockups include proposed application features. The native themes only style existing controls. The ownership filter, automatic labels, logo sync and Kanban navigation remain separate from the theme files.

Open [the interactive comps](design/islands.html) locally in a browser. They run offline. Switch between **Thread** and **Board** and compare **Default** with **Tinted tools** in both light and dark. In Thread, toggle **Terminal**. At 900 px and wider, **Details** also toggles the thread details panel. The conversation and project activity are illustrative.

Open [the sidebar stability study](design/sidebar-stability.html) locally in a browser to compare bands, a single In Flight group, and Owner Twins under live completion bursts and mid-run approvals.

## Design reference

The [T3 desktop layout](https://t3.codes/) and the installed T3 theme guide inform the controls and thread rows. The surface colors come from the Islands Dark and Light palettes in PhpStorm. The original mockups use a 6 px gap. The installed theme uses a 6 px inset on each side of the 1 px desktop divider, giving a 13 px gap and 10 px inner corners. Below 768 px and in forced colors, the desktop insets are disabled. The optional tint mirrors JetBrains’ “Different tool window background” setting.

| Surface | Dark | Light |
| --- | --- | --- |
| Window frame | `#26282C` | `#E9EAEE` |
| Conversation and default tools | `#191A1C` | `#FFFFFF` |
| Frame with tinted tools | `#33353B` | `#E8E8EB` |
| Tinted tools | `#212326` | `#F7F6F8` |
| Selected thread | `#2A4371` | `#D0DFFE` |
| Primary action | `#3871E1` | `#3871E1` |

The comps embed [Inter](https://www.jetbrains.com/help/webstorm/new-ui.html) for UI and [JetBrains Mono](https://www.jetbrains.com/lp/mono/) for code and terminal examples.

## Optional quarterback and Kanban views

**Thread** and **Board** are controls in the study. T3’s theme guide has no custom tab API or stable selector identifying a parent thread. The original [QB] prefix in the study has been superseded by the automatic striped shield above. The theme will leave titles, grouping, pins, shortcuts and sidebar layout alone.

The proposed companion board is a separate, read-only view. The study uses synthetic data. Select **QB only** to isolate the three child threads and expand a card for context. No script connects to T3 or changes its state.

The design study predates the on-demand skill above. The original proposed behavior follows. Resolve parent links using subagent relationships and delegated work, exclude ordinary forks, and keep environment IDs distinct. Use T3-provided links to return to threads. Show the timestamp and refresh explicitly. A live, persistent view would need a supported data connection beyond theme CSS.

| Lane | Proposed criteria |
| --- | --- |
| Doing | Active work, including a parent waiting on children |
| Review | Input requested or a confirmed review request |
| Done | Explicitly settled work |

Show errors, interruptions, unclassified and idle threads separately. A completed run alone does not establish that the task is done. An open PR alone does not establish review readiness.


## Repository ownership

The sample GH and GL labels show the repository owner or group path for each thread. Expand a card to see the full repository path. The names are illustrative.

For the board, match each thread to its project in the same environment. Use T3’s repository identity to identify the provider and namespace, preserving GitLab subgroups. A personal account can own a project too. Omit the label if ownership is ambiguous or missing. Never display raw Git remote URLs or infer ownership from a signed-in account.

Thread header and sidebar labels are design proposals. T3’s current theme and row controls cannot insert dynamic repository metadata there. Keep existing controls and project names intact.

### Sidebar ownership filter

In **Thread**, open **Ownership** below Search. Check owners to show their projects together, choose **Only** for one account, or use **Show all** to reset. **No owner** includes local projects and unknown ownership. The project total counts distinct projects. The Settled count follows the same selection.

The filter affects only the sample sidebar. It leaves the open conversation and board unchanged. Selections carry across appearances until the page reloads. T3’s theme API cannot add a working filter to the native sidebar.

## Compatibility checks

Based on the theme guide in T3 Code Nightly 0.1.17-nightly.20261218.6418.

- Keep the theme source in Git. Publish through T3’s theme API with a consistent ID per theme and both appearance variants. T3 stores themes in user data outside the application bundle.
- Use color roles for the palette. Prefer documented stable selectors. The desktop gutters also use Nightly data attributes for the sidebar container, chat column and canvas, and docked right panel. These may change between releases. Avoid generated class names and changes to application files.
- After a Nightly update, compare the docked [panel shell](https://github.com/pingdotgg/t3code/blob/d8e07759c18c99e2f090bab89ad9ce7f7225023e/apps/web/src/components/preview/PreviewPanelShell.tsx#L185-L219) and [panel content](https://github.com/pingdotgg/t3code/blob/d8e07759c18c99e2f090bab89ad9ce7f7225023e/apps/web/src/components/RightPanelTabs.tsx#L1980) attributes with the CSS. Check that the conversation, composer and right panel align, both resize rails work and the terminal has a single frame.
- Preserve the user's thread layout. Avoid fixed panel dimensions or rules that interfere with scrolling, resizing or keyboard focus.
- Check the current theme guide before publishing changes. After app upgrades, compare both modes with these comps, including selected rows, narrow views, terminal resizing and open menus. Check that the base colors still work with the optional CSS disabled.
- Record the previous theme selection before changing environments. Restore the stock theme with the Appearance picker.

The exact gaps and placement depend on T3’s layout. Syntax highlighting and terminal output in the mockups are illustrative. CSS cannot reach the terminal text, file tree or diff internals. T3’s theme API covers desktop and web. Mobile does not apply these themes.

Icons in the comps use [Lucide](https://lucide.dev/) under the [included licenses](design/LUCIDE-LICENSE.txt).

The embedded Latin fonts are from Fontsource packages @fontsource-variable/inter 5.3.2 and @fontsource/jetbrains-mono 5.3.1. See the [Inter license](design/INTER-LICENSE.txt) and [JetBrains Mono license](design/JETBRAINS-MONO-LICENSE.txt).

## Native integration and updates

In the comp, **Kanban** beside Settings opens the read-only board. **Thread** returns to the same conversation with the ownership filter intact. The board and sidebar still use sample data.

### Features available in the standard app

- Publish the theme IDs through T3 and store their source in this repo. An update can change how controls look, so verify the theme guide and smoke-test each release before adjusting the CSS.
- T3’s [project settings](https://github.com/pingdotgg/t3code/blob/d8e07759c18c99e2f090bab89ad9ce7f7225023e/apps/web/src/components/settings/ProjectSettingsPanel.tsx#L299-L308) support a custom favicon. The [server resolves local images](https://github.com/pingdotgg/t3code/blob/d8e07759c18c99e2f090bab89ad9ce7f7225023e/apps/server/src/project/ProjectFaviconResolver.ts#L595-L600). This uses the existing project icon slot. Skip explicit user icons, record previous settings for rollback and keep cached images on the host running the project.
- The optional avatar sync resolves the actual repository namespace first. Read the organization or group avatar from [GitHub](https://docs.github.com/en/rest/orgs/orgs#get-an-organization) or [GitLab](https://docs.gitlab.com/api/groups/#retrieve-a-group). Cache one image per host and account or group ID. Use the group's own avatar for nested groups. Retain the existing project icon if there is no accessible avatar or the project has no owner. Keep credentials, personal images and private organization assets out of Git.

The offline demo uses fictional accounts and project monograms.

### Features requiring T3 application changes

The installed theme guide exposes styling and thread row ordering. It has no hook for registering a footer command, query filter, custom view or new role indicator. A companion board can display these features separately. For the standard release to include them, T3 would need to ship the features or provide a supported extension mechanism. The [contribution policy](https://github.com/pingdotgg/t3code/blob/d8e07759c18c99e2f090bab89ad9ce7f7225023e/CONTRIBUTING.md) limits outside feature submissions.

A separate build would involve the following work.

1. Add an opt-in Kanban route alongside T3’s existing utility views. Register its action after Settings in the [sidebar footer](https://github.com/pingdotgg/t3code/blob/d8e07759c18c99e2f090bab89ad9ce7f7225023e/apps/web/src/components/sidebar/SidebarChrome.tsx#L275-L349). Preserve existing actions, update and undo notices, keyboard navigation, drafts and the back destination.
2. Add owner selection to the existing [project scope menu](https://github.com/pingdotgg/t3code/blob/d8e07759c18c99e2f090bab89ad9ce7f7225023e/apps/web/src/components/sidebar/SidebarProjectScopeMenu.tsx) and intersect its matches with existing filters. Derive owner badges and quarterback status from the same project and thread records as the board.
3. Keep features disabled by default. Test filter combinations, missing metadata, ordinary forks, parent-child links, view switching, keyboard access, resizing, light and dark themes, and unchanged behavior with all features off.
4. Use a separate application identity, user data directory and release channel. Bring upstream releases into a test branch, resolve conflicts, run checks and package a signed build for distribution. Keep the official app and updater intact. Test upgrades on disposable data and retain the last known working build. A separate build needs its own updates and migration checks.
