# T3 Islands

Eight light and dark themes for T3 Code, inspired by [JetBrains Islands](https://blog.jetbrains.com/platform/2025/12/meet-the-islands-theme-the-new-default-look-for-jetbrains-ides/). They style the desktop app and its web interface. Mobile keeps its existing appearance.

![T3 Code in the Islands theme. A dark window with a grouped sidebar, a conversation and a code review sits in front of the same window in light mode.](docs/images/hero.png)

## What’s new in 0.7.1

The Mac updater now runs setup when macOS gives it a temporary directory through a symbolic link. If the updater previously printed a release link and exited, [run it again](#install-on-a-mac). Wait for the message confirming the helper is connected.

## What’s new in 0.7.0

A ship’s wheel marks a native T3 captain, even before it has workers. The striped shield still marks a thread that launched other work. T3 supplies the captain’s status, running count and requests for you.

On Nightly 7157, drag a group heading onto a captain to hand over eligible threads. When you promote a thread inside an owner group, choose **Only this thread** to keep unrelated projects out of the handoff. Islands pauses automatic grouping for assigned workers until T3 gives them back.

Select **Captains** on the [thread board](docs/sidebar.md#use-the-islands-board-in-stock-t3) to see open and settled work. With [linked refresh](docs/sidebar.md#automatic-grouping-and-captain-markers-on-macos) enabled, you can open workers on the other Mac from the board. Their status comes from the last successful refresh.

[Update the Mac helper](#install-on-a-mac) for these changes. The eight standalone themes are unchanged. Tested with T3 Code 0.1.19-nightly.20270102.7157.

## What’s new in 0.6.2

On T3 Code Nightly 7124, the macOS helper stays connected. That Nightly can combine several messages into one, which made older helpers quit and restart every 30 seconds. The sidebar groups then updated only in short bursts. If you have the helper, [update it](#install-on-a-mac). The themes look the same as in 0.6.1.

## What’s new in 0.6.1

A snoozed thread rejoins its Islands sections as soon as T3 wakes it. That happens when the timer ends, or earlier if the thread needs your approval, asks a new question or fails. Before, the helper skipped it until T3 cleared the snooze, such as when you sent a message. A thread that wakes on its timer gets a full week before it can move to Quiet.

In project content search, the selected match has the same rounded shape and accent outline as command palette rows. Tested with Nightly 7071.

## What’s new in 0.6.0

Open **Usage → Limits** to see each pool’s total and next refill above the account bars. When space allows, reset times sit below account names and percentages. Narrow pools keep T3’s numbered legend. Select a bar for account details.

Code blocks use T3’s native sticky header background as you scroll. Tested with Nightly 7058.

## What’s new in 0.5.4

On T3 Code Nightly 7019, all eight themes restore group backgrounds and rounded corners. In Flight uses your theme’s accent, Other keeps a neutral tint, and the selected thread shows its background again.

Prefer to browse by project? Turn on **Settings → General → Boring sidebar (group by project)**. Enable **Two-line folder rows** to show details such as the branch below each title. Turn off project folders to return to your [grouped sidebar](docs/sidebar.md#native-project-folders). The helper continues managing groups in the background.

## What’s new in 0.5.3

On T3 Code Nightly 7005, refresh the board to see **Action required** in Review when a background task needs you to do something outside the thread, such as sign in. Ordinary waits stay in Doing.

## What’s new in 0.5.2

When you split the terminal, a thin outline follows the active pane in your theme’s accent color. A single terminal stays unframed.

On T3 Code Nightly 6965, In Flight keeps T3’s compact status icons. **Goal** and **Setting up** share the working icon. **Limited** uses the warning color. The helper reports these indicators and the active terminal hook under `nativeCues` in `~/.local/share/t3-islands/compatibility.json`. Missing optional cues leave grouping and theme updates running.

## What’s new in 0.5.1

If you move a thread between linked Macs, the sidebar no longer keeps a place for the hidden copy once the linked Mac lists the open thread in one of your groups.

On T3 Code Nightly 6939, selected diff lines match the palette in Islands, Islands Tinted, T3 Code, Ocean and Iris. Grove, Ember and T3 Chat keep T3’s blue, because their accents are too close to the colors of added or deleted lines. Blue & orange diffs keep T3’s teal.

## What’s new in 0.5.0

On T3 Code Nightly 6885, a run that ends because the provider blocked a tool call shows **Needs you** until you open the thread. In Flight and Pinned count it under `!` instead of the unread dot. A Captain’s `!` counts direct children that need your attention, including approval and input requests.

Select text in an assistant reply to see the updated toolbar. It uses the same corners, border and shadow as other Islands menus in all eight themes.

For shorter conversations, turn on **Settings → Labs → Fold background updates** on each device where you want it. T3 folds short subagent and pull request updates after a newer reply replaces them. Expand the work duration to read them again. Islands leaves this setting alone.

## Install on a Mac

The full setup has two parts, and you need both. The themes set the look. The macOS helper groups threads by owner, connects parent threads to their children, and keeps the sidebar sections in order. Without the helper, those sidebar features are missing.

![A close view of the sidebar. In Flight holds three running threads and a finished one, with a Captain connected to its two children. Threads grouped by owner and repository sit below under Active.](docs/images/sidebar.png)

The pictures show the optional [In Flight mode](docs/sidebar.md#sidebar-stability-modes). By default, running and finished threads get separate Working and Review sections.

1. Open T3 Code from `/Applications`. The helper needs Node.js 24 and the `t3` command.
2. Turn on **Settings → Labs → Thread groups**.
3. Clone this repository and run setup from its root.

```sh
node skills/t3-islands/scripts/setup.mjs
```

Setup stops before changing anything if a requirement is missing, and says how to fix it. Otherwise it publishes all eight themes, installs the helper as a login item, and waits for it to connect. It ends with **The helper is connected and Islands is selected**.

The helper files new threads into owner groups. To file the ungrouped threads you already have, add `--include-existing`. Pinned, snoozed, settled, and manually grouped threads stay where they are.

**To update,** run this. It downloads the latest [release](https://github.com/dalbeck/t3-islands/releases) and runs its setup.

```sh
~/.local/share/t3-islands/update
```

When a release comes out, the helper shows this command at the bottom of T3's sidebar and sends one macOS notification. You can also ask an agent in T3 to run it. Nothing installs on its own. If you have 0.2.0 or earlier, pull this repository and run setup again to get the command.

An update keeps your groups, settings, and selected Islands theme. It replaces the eight published Islands themes and saves the previous copies under `~/.local/share/t3-islands/history/`.

To turn off the update check, add `"updateCheck": false` to `~/.local/share/t3-islands/auto-config.json` and run setup again.

**To remove the helper,** run `node skills/t3-islands/scripts/launch-agent.mjs remove`. Your groups stay.

### Installing with an AI agent

Any coding agent can run the command above. It does not need the Codex skill. Give it this instruction:

> Install T3 Islands on this Mac by following "Install on a Mac" in the README. Install the themes and the macOS helper. Finish only when setup reports that the helper is connected.

**Agents:** on macOS, a request to install Islands means this full setup, unless the user asks for the theme only. If Thread groups is off, ask the user to turn it on. Do not edit T3's settings files.

## Install only a theme

Use this on Linux or Windows, or if you only want the look. You need a T3 CLI that supports `t3 theme set`. The [theme files](themes/) are ready to use.

**Already running the helper?** Do not publish these files over your themes. They lack your group rules. Run setup again instead.

Run these commands from the repository root to publish **Islands** and select it on this machine. This also changes the web interface served by this environment.

```sh
t3 theme set "$PWD/themes/islands.json"
t3 theme show
```

Look for `Environment theme: "islands"`. To try another theme, substitute its file from the tables below.

## Choose a theme

![All eight themes, each split between its dark and light versions: Islands, Islands Tinted, T3 Code, T3 Chat, Grove, Ocean, Ember and Iris.](docs/images/palettes.png)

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

[The palette snapshot](src/t3-palettes.json) comes from [T3 Code’s theme definitions](https://github.com/pingdotgg/t3code/blob/d8e07759c18c99e2f090bab89ad9ce7f7225023e/packages/shared/src/themePalettes.ts) under [T3’s MIT license](src/T3-LICENSE.txt). Both modes for all six palettes were checked against Nightly 0.1.17-nightly.20261218.6418. The resolved colors are the same in [Nightly 0.1.19-nightly.20261229.6965](https://github.com/pingdotgg/t3code/blob/v0.1.19-nightly.20261229.6965/packages/shared/src/themePalettes.ts). The files do not track future upstream palette edits automatically. To refresh them, run `node src/palettes.mjs`, rebuild and republish under the same IDs. The script reads the installed Nightly’s palettes, or those of a release tag you pass. Don’t copy the color maps by hand. T3 fills in some roles from others, so the maps in its source are incomplete.

### Publish all eight without the helper

Setup already does this on a Mac. This loop stops on the first error. If all files publish successfully, it leaves **Islands** selected.

```sh
for theme in "$PWD"/themes/islands-*.json "$PWD/themes/islands.json"; do
	t3 theme set "$theme" || break
done
t3 theme show
```

Switch between published themes in **Settings → Appearance** or run `t3 theme set islands-tinted`. To restore the default layout, choose **T3 Code** in the picker. On the tested Nightly build, `t3 theme clear` leaves client selections in place.

### Typography

All eight themes prefer Inter for interface and prompt text, with T3’s bundled Inter Variable as a fallback. Code uses JetBrains Mono. The themes leave font sizes and smoothing unchanged. Explicit choices in **Settings → Appearance → Typography** take precedence over the theme defaults.

T3 renders the terminal separately. Choose **JetBrains Mono** as the code font and, if separate font settings are enabled, as the terminal font too. These native choices apply across themes. On a new machine, install [JetBrains Mono](https://www.jetbrains.com/lp/mono/) and optionally [Inter](https://github.com/google/fonts/tree/main/ofl/inter) before starting T3.

## Guides

| Goal | Guide |
| --- | --- |
| Adjust thread rows, keyboard shortcuts, or saved views | [Sidebar and tool windows](docs/sidebar.md#sidebar-and-tool-windows) |
| See open and recently settled threads in a local board | [Install the Codex skill](docs/sidebar.md#use-the-islands-board-in-stock-t3) |
| Learn what the macOS helper changes, or link two Macs | [Automatic grouping](docs/sidebar.md#automatic-grouping-and-captain-markers-on-macos) |
| Explore proposed features with fictional data | [Offline design studies](docs/design.md#design-studies) |

The board and private themes can contain real thread titles, project names, links, and identifiers. Keep `~/.local/share/t3-islands/` outside Git. Check screenshots for private details before sharing them.

## Contribute

Create a branch from the latest `main` and open a pull request targeting `main`. GitHub requires a pull request for everyone, including admins. Reviewer approval is optional. Direct pushes, force-pushes, and deletion of `main` are blocked.

### Build and test

Use Node.js 24. No package installation is required. Edit the [shared CSS](src/islands.css) or [generator](src/build.mjs), then rebuild and run the tests.

```sh
node src/build.mjs
node --test src/*.test.mjs skills/t3-islands/scripts/*.test.mjs
```

The [layout tests](src/layout.test.mjs) load the theme in Chrome. They find an installed copy or the one T3 downloads, and skip if there is none. Set `CHROME_PATH` to use another. Pull request checks fail without it.

Include regenerated files under `themes/` with the source changes. Review `git diff -- themes/` for unexpected changes. The `--local` build writes private files outside this checkout.

Every pull request runs [the same tests](.github/workflows/test.yml) and fails if the files under `themes/` are out of date.

### Test a theme in isolation

Use a temporary T3 data directory to try file imports and switch by ID. The final command should report `islands-tinted`.

```sh
test_dir="$(mktemp -d)"
t3 theme set --base-dir "$test_dir" "$PWD/themes/islands-tinted.json"
t3 theme set --base-dir "$test_dir" "$PWD/themes/islands.json"
t3 theme set --base-dir "$test_dir" islands-tinted
t3 theme show --base-dir "$test_dir"
```

For visual changes, check both appearances and describe what you tested in the PR. See the [compatibility checklist](docs/design.md#compatibility-checks) for Nightly updates.

### Release

Release when there is something worth installing. Versions stay at `0.x`: raise the middle number for new behavior and the last one for fixes.

1. Set `release` in [version.mjs](skills/t3-islands/scripts/version.mjs) in the pull request that prepares the release.
2. After it merges, tag that commit on `main` and publish a GitHub release with the eight files from `themes/`.
3. In the notes, name the T3 Nightly you tested. Publishing the release tells every Mac with the helper that it is available, so check the draft first. Tell Mac users to run the update command and everyone else to republish the theme files.

```sh
git switch main && git pull
gh release create v0.7.1 themes/*.json --target "$(git rev-parse HEAD)" --title v0.7.1 --generate-notes --draft
```

## License

[MIT](LICENSE). The T3 palettes stay under [T3's MIT license](src/T3-LICENSE.txt). GitHub and GitLab marks belong to their owners.
