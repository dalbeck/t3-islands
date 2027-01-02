# Sidebar and automation

[Back to T3 Islands](../README.md)

Run commands from the repository root unless a step specifies another directory.

Use the [board](#use-the-islands-board-in-stock-t3) for a read-only snapshot. The [macOS helper](#automatic-grouping-and-captain-markers-on-macos) can change native groups. The [sidebar modes](#sidebar-stability-modes) control how the helper organizes active work.

## Native project folders

On Nightly 7019, open **Settings → General** and turn on **Boring sidebar (group by project)**. Enable **Two-line folder rows** to show the details you chose in **Appearance** below each title. T3 controls folder order, counts, status dots and the new-thread button.

Project folders replace the active group view while enabled. The helper continues managing memberships in the background. Turn off **Boring sidebar** to see In Flight or the Review groups again. Switching views requires no theme rebuild.

## Use the Islands board in stock T3

The board needs Codex. The [T3 Islands skill](../skills/t3-islands/SKILL.md) uses the local Codex agent and T3’s project and thread tools. The themes and the macOS helper do not need it. [Setup](../README.md#install-on-a-mac) works from any agent or a terminal. To install the skill from this checkout on macOS, run the following once.

```sh
mkdir -p "$HOME/.codex/skills"
target="$HOME/.codex/skills/t3-islands"
if [ -e "$target" ] || [ -L "$target" ]; then
	printf 'Check the existing installation at %s\n' "$target"
else
	ln -s "$PWD/skills/t3-islands" "$target"
fi
```

- Ask **$t3-islands refresh my board** for a read-only snapshot. Choose any combination of owners, narrow to one project, search titles or select **Captains**. Owner counts cover all available projects. Card counts reflect the current filters. Each linked title uses T3’s supplied thread URL. The desktop app must handle the URL for navigation to work.
- **Doing** includes running and waiting threads. **Review** includes input requests and completed runs awaiting triage. **Done** contains settled threads updated in the last seven days. The history limit is 1,200 settled entries. Other states appear above the columns. A cancelled run can be settled, so the board also shows the outcome.
- Expand a captain to see its workers and their settlement status. A native captain with no listed workers still appears when the helper has seen its role. The board labels inferred families “Quarterback”. The board recognizes subagents and delegated children in this environment. Ordinary forks, monitors and background commands do not imply supervision.
- Ask **$t3-islands sync logos and ownership groups** to apply native metadata. This full sync is on demand. The Mac helper below handles new thread assignments independently. It skips existing logo overrides and puts loose threads without a project or confirmed owner into **Other**. If a project later gains a recognized owner, the next group sync can move it from the managed Other group into its owner group. Manual groups stay intact. The sync leaves thread titles alone.
- The board uses the official [GitHub Invertocat](https://brand.github.com/foundations/logo) in [GitHub green](https://brand.github.com/foundations/color) and the full-color [GitLab Tanuki](https://about.gitlab.com/press/press-kit/). The paths in [providers.json](../src/providers.json) come from the GitHub logo kit and the GitLab press SVG. The marks identify the hosting providers. They remain the property of their respective owners.
- Islands styles the native GitHub and GitLab group symbols and bolds the adjacent owner name. It uses GitHub’s vector path and a CSS rendering of GitLab’s colored facets. Other groups keep their existing appearance. The installed private themes also show owner images in group headers. Organization images appear on projects and board cards. GitLab projects use the nearest accessible group avatar. GitHub personal accounts keep their existing project icon.

Avatar sync uses gh, glab, curl and macOS sips. Sign in with the relevant provider CLIs on the local T3 host. The private cache, HTML file, metadata and sync journals live under `~/.local/share/t3-islands/`. Keep the cache in place while projects refer to it. Treat the generated board and T3 render as private. They contain real thread titles, links and images. No chat bodies or credentials are required in the snapshot.

An explicit consolidation can migrate selected topic groups to owner groups. Run `node plan.mjs group --from=<source-group-uuid>` in the skill scripts directory, repeating the flag for each approved source. Inspect the plan before applying. A private `owner-overrides.json` keyed by `environmentId/projectId` can supply a confirmed provider, host and owner for a parent directory with no repository identity. T3’s repository identity takes precedence.

For rollback, ask the skill to inspect the corresponding local journal and undo the sync. It checks open thread titles and group IDs before restoring them. Use Project Settings to clear added favicon paths. The tested API rejects an empty path. The skill leaves the app bundle, update channel and theme preferences unchanged.

## Automatic grouping and captain markers on macOS

The [local helper](../skills/t3-islands/scripts/watch.mjs) subscribes to T3’s sidebar events. It runs in your Mac login session, uses no AI turns, and leaves the T3 app and updater untouched. It targets the installed T3 orchestration protocol v2. It checks the environment ID and version before connecting and stops processing unknown event formats. A protocol change in a future Nightly could require a helper update.

New top-level threads stay eligible for Working through their first run. Islands then files eligible threads by GitHub owner or top-level GitLab group, using the same owner overrides and Other group as manual sync. Manual groups, pins, snoozes, settled rows and subagents are excluded. The installation date limits initial filing only. Newly created owner groups automatically get Review sorting on the selected Islands palette.

For linked Macs, enable **Settings → Labs → Thread groups** on each environment. To share an accordion across machines, reuse the exact group ID, name and icon. A matching name alone can produce two headings. Group membership lives on the machine that owns the thread. The login helper processes only its local environment.

For automatic repository headings on the Mac displaying the sidebar, set `linkedEnvironmentId` in its private `auto-config.json` to the other Mac’s ID from `t3 environment list --json`, then reinstall the helper. Use an existing T3 Connect link with shared group IDs. The helper opens a read-only MCP session on the local T3 server and checks open thread and project metadata at startup and every 30 seconds. It keeps the session credential in memory and requests revocation on shutdown. No AI runs or remote edits are involved.

On Nightly 7157, a ship’s wheel identifies a native captain. T3 handles moves, requests and undo. The helper reads the captain role from the local shell and counts direct open workers, including claims from linked snapshots. It leaves assigned workers in T3’s control, even if they still have a saved In Flight membership. Once the assignment ends, normal grouping resumes. Native captains stay out of Quiet. Older versions still use launch records for the striped shield.

In In Flight mode, a Captain on this Mac can lead threads it launched on the linked Mac. The helper reads the open local threads that could have launched each one, and accepts only a completed T3 launch call that names the linked thread. It discards the content and saves the pair of thread IDs in `captains.json`. The Captain stays in In Flight until its linked children leave, unless the linked Mac stops answering for five minutes. Outside In Flight, the Captain and child get the inline shield and arrow. A thread launched by an agent on the linked Mac stays separate, because this Mac has no record of its Captain.

The private `linked-repositories.json` stores environment, thread and group IDs, repository metadata and agent launch times. For open linked claims it keeps the two scoped thread IDs and a status. The board uses short machine and worker IDs so remote titles, messages and claim tokens stay out of the cache. A failed check preserves the last successful snapshot. Check `linked` in `auto-status.json` for the last successful time, row count and retry state. Remove `linkedEnvironmentId` and reinstall to stop polling. The snapshot still supplies headings until removed. Linked rows do not contribute to local activity counts.

When you move a thread between linked Macs, T3 hides the copy left behind once it lists the thread it continues as. The helper then gives the hidden copy no slot or heading.

A linked Mac can run grouping alone, with no Islands palettes installed. This mode handles owner filing, Working, Review and Quiet. It skips theme publishing, recovery, logo downloads and project icon updates. The linked Mac must have T3 running in a logged-in macOS session. It can organize while the other Mac is offline.

For a fresh grouping-only installation, use a private directory at `~/.local/share/t3-islands/` with mode 0700 and create two files with mode 0600.

- In `groups.json`, key the selected owner definitions by `<linked-environment-id>/<host>/<owner>` and Other by `<linked-environment-id>/other`. Reuse each group object exactly. Only share definitions for groups that belong on both Macs. Independently created groups do not automatically share IDs.
- In `auto-config.json`, set `env` to the linked Mac’s local T3 environment ID, `since` to the installation time in Unix milliseconds, `groupsOnly` to `true` and `quietGroup` to the shared Quiet group object from the original helper’s `auto-history.json` under `quiet.group`. Leave snapshots, journals, tokens and private themes on their respective devices.

From the checkout on the linked Mac, run `node skills/t3-islands/scripts/watch.mjs --managed --check`, then use the install and check commands below. Confirm `groupsOnly` is true in the connected status. Existing threads stay in their groups for at least a week before becoming eligible for Quiet. A later visit or run restarts that thread’s seven days. Preserve the installation timestamp on upgrades. If the login entry uses a version-specific Node path, reinstall the helper before removing that Node version.

T3 excludes grouped rows from its native Working shelf. The [Working helper](../skills/t3-islands/scripts/working.mjs) temporarily removes a running thread from an exact, unchanged Islands-managed group, including Other. It records the original membership in private `auto-history.json` before the change. When the thread stops running, including when it waits for input, the helper restores the membership only if the thread remains ungrouped. A manual regroup takes precedence. Both writes check the current group. Only the running row moves. The helper recovers outstanding memberships on reconnect and attempts to return them before uninstalling. Keep Working enabled in the client to see the shelf. Hiding a client-side shelf does not turn off the helper.

T3 also creates groups named after the launching Captain. The helper recognizes these only when the group has no icon, its name matches the Captain’s title, and every other member has a verified direct link to that Captain. When every member belongs to the same known managed owner, the helper files the family under that owner. Running members stay in Working and return there individually when they stop. Renamed groups and groups with unrelated members stay put. Collapsing a group hides the current thread’s extra sidebar row until you expand it again. It leaves the conversation open.

The [repository layout](../skills/t3-islands/scripts/repositories.mjs) uses the GitHub or GitLab repository name from T3’s repository identity. Each repository heading in an expanded managed group uses a small `</>` mark and JetBrains Mono Medium. Internal padding separates repository headings while the group background remains continuous. Agent badges have extra space below and at the trailing edge. The number beside the heading counts the threads in that section, including children. Requests come first, followed by unread results and other threads. Within each section, repositories with Captain families come first, then the others, alphabetically. If a repository has both unread and read threads, its heading appears on both sides of the divider. The headings have no separate collapse button. T3’s owner controls, thread titles and saved order remain unchanged.

Working rows with a known repository show its name beside the machine icon. Hover over that label to see the machine name. A family spanning multiple repositories stays together under **Multiple repositories**, with the same inline labels on rows with known repositories. Projects without a remote identity keep their native details. An owner without repository data gets a temporary **No repository** heading only when needed to sort requests. Private labels are rebuilt from local shell events and stay out of portable themes. The helper compacts generated private rules and skips duplicate Review sorting when repository headings already handle it. To stay within T3’s 100,000-character limit it can fall back to provider icons, then drop repository headings and restore generic Review sorting. It never cuts a CSS block in half.

The [Captain shield](../skills/t3-islands/scripts/captains.mjs) identifies the parent of an open linked thread. The ↳ count includes direct open children even while one side is in Working. It excludes settled, archived, pinned and snoozed children. A background subagent, previous delegation or a completed run alone cannot create a shield. In Working, a small shield precedes the Captain’s title and a bent arrow identifies a child. A grouped child keeps the arrow while its Captain is away. When both return, the shared branch replaces the inline markers. T3's native subagent indicator remains independent.

The [completion tracker](../skills/t3-islands/scripts/completion.mjs) counts verified direct children that T3 has marked settled. With no settlements the arrow shows the open count. After the first settlement it can show **2/5 complete**, then **All complete**. Reopening a child updates the total. A finished run that still needs review remains open. Missing children are checked with metadata-only requests on reconnect. Unresolved records cannot trigger an all-complete message.

On wide rows, **WT** and six characters distinguish worktrees without showing paths or branches. Scratch folders are excluded. A plain age such as **<1h** or **3h+** tells how long a completion has been unread, in intervals under an hour, then 1, 3, 6 and 12 hours, then whole days. It clears when T3 records a visit. The native actions keep priority when space is limited.

For open agent-launched top-level MCP threads, including older threads, the [family resolver](../skills/t3-islands/scripts/families.mjs) uses the launching thread that T3 records. For older threads without that record, it checks the sender of the first run’s user message. T3’s shell omits both fields, so the helper reads the thread snapshot from the same authenticated loopback server and discards its contents after the check. It caches the result locally and retries incomplete launches. Ordinary replies, similar titles, forks and shared repositories do not establish a link.

When the Captain and child share an expanded active group, Islands indents child rows directly below their Captain. One line starts below the Captain shield, branches toward each visible child and turns into the last child without extending below it. Independent rows retain their alignment without a tree line. When only one family member is unread, it moves to Review and the branch reconnects after it returns. Working, pinned, moved, settled and ungrouped rows keep their own sections. The visual branch is one level deep. It leaves T3’s underlying order, keyboard navigation, drag behavior, group membership and click targets unchanged. T3 still controls collapse at the owner level.

The private `captains.json` ledger contains environment, group and thread IDs, their relationships, repository labels and section membership. The helper updates the selected Islands theme through `t3 theme set` when the marker list changes, usually within a few seconds. It checks for palette switches about once a minute and skips unrelated themes. Keep local themes and the ledger out of Git. The distributed themes have no thread IDs. Markers depend on Nightly’s row and tree markup. The native subagent count and Review status retain their own meanings.

T3 rejects a theme above 100,000 characters. To stay below it, the [compact step](../skills/t3-islands/scripts/compact.mjs) removes spacing and comments from the private styles, and matches a row by the last 12 characters of its ID. Rows with the same ending keep their full ID. The helper compares the IDs of all local rows and the saved linked rows, including rows without a marker. All Captains in the managed groups share one set of shield and rail rules. If the styles still don’t fit, Islands drops owner images first, followed by row details, activity counts and repository headings. The newest Captain families are the last to lose their markers.

### Owner images

The helper resolves repository namespaces with the local gh and glab CLIs when the set of projects changes. It checks daily for updates and caches successful downloads for seven days. New projects with no explicit icon use the nearest available organization or subgroup image. The helper records existing icons and its own assignments so manual changes and clears stick. Personal GitHub images are limited to group headers. If the host has no image, the provider symbol remains. The **Other** folder keeps its native icon, drawn in gray like the owner groups. The stored icon color stays unchanged so linked Macs still recognize the group.

The helper prepares 32-pixel PNGs for the private header styles. An optional private `brand-overrides.json` maps a lowercase host/owner to an absolute PNG path under `~/.local/share/t3-islands/marks/`. This is useful for an organization whose top-level GitLab group has no image. User assets, group IDs and generated theme copies stay outside the repository. Keep the generated files private when sharing themes. Use the portable builds in `themes/` for distribution.

### Update checks

On startup, reconnection and installed app changes, the helper reads the desktop version and checks for the sidebar, Review, panel and orchestration features it uses. It also checks all eight private theme files, the protocol and initial shell synchronization. The report goes to `~/.local/share/t3-islands/compatibility.json`. The helper requests a macOS notification on a new failure, pauses the affected automation and rechecks automatically. Delivery depends on macOS notification settings. Inspection reads the installed bundle without executing or modifying its contents. These checks detect missing hooks and incompatible protocols. A changed layout can still need a visual check.

The helper validates all eight palettes and keeps private snapshots in `~/.local/share/t3-islands/last-known-good`. With an Islands theme selected, a compatible connected helper can republish missing or recognizably truncated files through the T3 CLI and restore the previous selection. It leaves readable custom replacements alone. Check the report’s `features` and `recovery` fields for paused features, backup status and validation errors. To retry recovery manually, run `node skills/t3-islands/scripts/recovery.mjs restore` from the repository root. The dry run `node skills/t3-islands/scripts/launch-agent.mjs check` leaves the snapshots and live themes alone.

### New releases

Once a day the helper asks GitHub for the latest Islands release. The request has no account, thread or project details. If a newer release exists, the helper adds a notice to T3’s sidebar footer and sends one macOS notification for that release. The notice is text because a theme cannot add a button. It leaves once the release is installed. `update` in `auto-status.json` holds the newer version, or `null`. Drafts and prereleases are ignored. A failed check is retried after an hour.

`~/.local/share/t3-islands/update` downloads the tagged release from GitHub, confirms that its version matches the tag and runs its setup. It does not need Git or a checkout, and does not change one you have. Add `--check` to compare versions without installing. The helper itself never downloads or installs a release.

### Installation

Use the one-command [setup in the README](../README.md#install-on-a-mac), both for a first installation and for updates. For a grouping-only installation, create the two files described above first. Setup then leaves themes alone on that Mac.

```sh
node skills/t3-islands/scripts/setup.mjs
```

Setup starts a background process at login. It can move eligible threads between groups. A first installation starts with threads created from then on. `--include-existing` clears that start date, so older ungrouped threads are filed too. It also considers threads you removed from a group before installing the helper.

To see each part, run a check or read the status file.

```sh
node skills/t3-islands/scripts/launch-agent.mjs check
cat ~/.local/share/t3-islands/auto-status.json
```

| Problem | What to do |
| --- | --- |
| Threads are not grouped | Turn on **Settings → Labs → Thread groups** and run setup again |
| `state` stays at `waiting for T3` | Open T3 Code. The helper retries every 30 seconds |
| `compatibility` lists `themes` | A published Islands theme is missing or lacks the group rules. Run setup again |
| `compatibility` lists anything else | T3 changed something the helper depends on. Look for a newer version of Islands |
| `t3` moved or Node.js was upgraded | Run setup again to update the paths in the login entry |

The check makes a separate read-only connection. The status file reports the Islands version, background connection, assignment count, captain and family counts and last theme check. An exact release shows a plain version such as `0.1.0`. A copy installed from any other commit adds the commit, as in `0.1.0+738e512`, and `.dirty` if the checkout had uncommitted changes. Compare `version` on each linked Mac to see which one needs an update. The helper uses a private copy of its scripts under `~/.local/share/t3-islands/agent/`. Run `~/.local/share/t3-islands/update` to update it to the latest release, or setup to use your checkout. To stop it and remove its login entry while keeping existing groups, run `node skills/t3-islands/scripts/launch-agent.mjs remove`.

The T3 connection uses only the local loopback server. The release check contacts GitHub once a day. Avatar resolution separately contacts GitHub, GitHub’s avatar host and configured GitLab hosts with the repository owner or namespace. The helper requests short-lived T3 CLI sessions scoped to `orchestration:read` and `orchestration:operate` and revokes them on clean disconnect. These scopes permit more operations than the helper uses. The sidebar feed can include message previews. The helper discards them and saves only local theme and grouping information, IDs and timestamps. It does not save bearer tokens. The login entry restarts the client when the server returns. It catches up on eligible threads created since installation, including while it was offline.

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

**Needs Attention** appears above Working when the local helper sees a pending approval, question, background action or guest request. A request moves its managed owner accordion with it. Inside the accordion, the affected repository section comes first and a Captain stays with its children. An ungrouped request moves up on its own. The heading disappears when the last request clears. An owner with both requests and unread results appears once under Needs Attention and keeps its review dots. User-created groups, pins, snoozes and settled threads are excluded from this promotion. A snoozed thread counts again once T3 wakes it, either on its timer or because it needs you.

When Working is enabled and has entries, Islands places the section above the regular thread list. Snoozed and Settled keep the remaining space below the list. The theme changes visual order only. Keyboard traversal and drag behavior still follow T3’s own list model. The visibility preference is unchanged.

**Review** appears below Working for unread completions. The automatic helper temporarily moves each eligible unread thread into a separate native group with the same owner name and icon. The Review and Active accordions have different IDs, so each collapses independently. A green dot marks unread results. Reading a result returns it to its original owner. The last result leaving an accordion removes that accordion. Manual moves take priority for that completion. The helper saves the original membership before dispatch and restores outstanding moves on uninstall.

**Active** holds the remaining open project groups. A read sibling stays here even when its Captain is in Review. The section headings themselves are decorative. Loose unread threads still appear individually in Review. Without the updated helper, a group with an unread completion moves as a unit. Install the updated helper on each linked Mac that owns threads. Shared owner IDs produce matching Review IDs across machines. The dashboard's Review column uses separate criteria.

**Quiet** is a native collapsible group above Snoozed and Settled. The helper moves open threads there after seven full days without a visit, message, run, reopening or snooze timer ending. Editing group metadata alone does not reset that clock. Opening a thread or resuming work brings it back to its saved owner or loose position. Working still takes priority during a run. Related open Captains and children move together only when the whole family qualifies. Busy work, unread results, pending requests, pins, snoozes, settled threads and custom groups are protected. Moving a thread out manually keeps it out until a fresh activity cycle.

Collapsed managed owners and expanded repository headings show **◌** for running threads and **●** for unread results. The number after the repository name counts rows in that section. The activity numbers can include a thread temporarily on Working. Its saved owner receives the count and only the first matching heading shows it. A first run can count toward its existing destination before it joins the group. Custom groups and Quiet do not get owner totals.

The wide **Environment** field also shows short, monochrome details in the installed themes. A narrow row can truncate these details to keep the native controls accessible.

- **↳ 3  ◌ 1  ● 1** means three open direct children, one running and one awaiting review. Zero values are omitted. Visiting an unread child clears its review count.
- **30m+** and **1h+** flag long runs. The clock resets on a new run. Blocked and paused work has no duration label. **Run failed** signals an explicit run failure, separate from a PR check failure. Stopped or interrupted runs do not get this label.
- **8d** in Quiet means eight full days since the last activity T3 recorded. The count uses the same clock as Quiet membership.
- **CI failed**, **Changes requested**, **Conflict** and **PR ready** summarize T3’s latest PR snapshots, in that order of priority. A ready label requires all open PRs to be approved, passing, mergeable and out of draft. Incomplete data suppresses readiness. These labels can lag the host. Check the PR panel before merging. The helper adds no network calls to GitHub or GitLab for this feature.

The helper checks eligibility on sidebar events and its regular connection heartbeat. Run `node skills/t3-islands/scripts/launch-agent.mjs check` to preview counts without applying changes. The original memberships and Quiet group ID stay in private `auto-history.json`. Removing the helper restores its visible temporary memberships. The native group remains available across themes. Its bottom placement and repository headings come from the installed Islands variants.

The portable themes handle loose threads and collapsed groups. For expanded groups, the installed copies use local group IDs to match each header and its members. The login helper refreshes newly synced groups automatically. To rebuild them, run setup again. This also compacts the portable part of each theme, which the helper leaves as it finds it. Avoid replacing them with the portable copies if you want expanded groups to move together. Only the local builds contain those IDs.

After a Nightly update, verify the shelf row attributes, the unread check mask, flex container and provider SVG classes. Test the shelf both expanded and collapsed. If a selector changes, the app may fall back to its original layout and symbols.

### Sidebar stability modes

Set optional `sidebarMode` in private `~/.local/share/t3-islands/auto-config.json` to control how the sidebar organizes concurrent threads. Omitting the field keeps `bands`. After editing `sidebarMode`, restart the helper (for example with `node skills/t3-islands/scripts/launch-agent.mjs install`) so it drains temporary memberships from the previous mode cleanly and rebuilds the selected theme. On linked Macs, set the same `sidebarMode` and update the helper on each owning Mac for consistent grouping. Note that `groupsOnly` skips private theme CSS, so `In Flight` uses T3's native group position without custom slot ordering or approval highlights.

- **`bands`** (default): keeps the Needs Attention, Working, Review and Active shelves, with direct Working-to-Review handoffs (skipping the Active flash) and echo-guarded transitions.
- **`inflight`**: merges Working, Needs Attention and Review into one shared cross-Mac native **In Flight** accordion pinned above your collapsed Active owners. Active threads (running, waiting for approval, unread completions, and recent unread failures within 7 days) enter `In Flight` once in append-only CSS slot order and stay in the same row through approvals, completions, read dwell and follow-up turns. Native status icons, a subtle amber background for approvals, and rolled-up `! ◌ ●` counts on the `In Flight` header distinguish states without shifting rows. Read threads remain in place (dimmed) for 3 minutes while focused (or 45 seconds after you switch to another thread, keeping visit timestamps strictly in memory) before returning to their saved owner group. Settling a thread returns it to its saved group immediately, so In Flight appears only at the top of the sidebar. Captain trees stay connected inside `In Flight` and keep the Captain in place until its children finish their dwell. Active owner groups keep purely alphabetical repository headings below `In Flight`.

  **Pinned** is a separate group above In Flight. It appears while something is pinned. T3 alone moves a pinned thread's whole group and leaves the thread inside it. Here each pinned thread moves to Pinned, along with the open direct children of a pinned Captain, joined by the same shield and branch. Pins keep T3's order and children their launch order. A child stays until it is settled, snoozed, archived or moved by hand. The header shows the same `! ◌ ●` counts, so a collapsed group still reports its work. Unpinning returns each thread to the group it came from, and active threads then enter In Flight. A thread you move out stays out until its pin ends. A child in a group you made stays there. Each Mac moves only its own threads, so update every linked Mac to give its pins the same group.

  A run that ends on a denied tool call counts as **Needs you** until you open it. In Flight and Pinned count it under `!` once. A Captain’s `!` counts direct children needing attention, including approvals and input requests. The `◌` and `●` counts exclude those children.

  A pinned Captain also shows its active children on a linked Mac. T3 keeps those rows in In Flight, and the styles draw them on the shelf below the Captain. Both header counts match what each group shows. This needs both groups open: if you collapse one, the Captain goes back to an inline shield and a child that is still visible to its arrow. A linked child that is no longer active returns to its owner group. If a pinned thread on a linked Mac is still in In Flight, T3 treats the whole group as pinned. In Flight keeps its place and look, up to 30 seconds after the pin.

  A finished run that still waits on its own work, such as a subagent or an awaited PR watch, stays in `In Flight` and counts as running. T3 shows these threads as waiting. A plain background command or monitor does not hold a thread there.

  The group has a light tint in the palette's accent color. Titles wrap to two lines, and running rows keep full strength instead of T3's fade. Hover actions cover the end of the first line, so a row keeps its height. A child in the same project as its Captain leaves out the repository name. A child from another project keeps it, and the name takes priority over the other details. Hover over its details to see the machine name. These styles go first when the theme nears its size limit.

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
