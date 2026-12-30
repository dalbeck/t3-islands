# Design studies and compatibility

[Back to T3 Islands](../README.md)

Run commands from the repository root unless a step specifies another directory.

## Design studies

The mockups include proposed application features. The native themes only style existing controls. The ownership filter, automatic labels, logo sync and Kanban navigation remain separate from the theme files.

Open [the interactive comps](../design/islands.html) locally in a browser. They run offline. Switch between **Thread** and **Board** and compare **Default** with **Tinted tools** in both light and dark. In Thread, toggle **Terminal**. At 900 px and wider, **Details** also toggles the thread details panel. The conversation and project activity are illustrative.

Open [the sidebar stability study](../design/sidebar-stability.html) locally in a browser to compare bands, a single In Flight group, and Owner Twins under live completion bursts and mid-run approvals.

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

The comps embed [Inter](https://github.com/google/fonts/tree/main/ofl/inter) for UI and [JetBrains Mono](https://www.jetbrains.com/lp/mono/) for code and terminal examples.

## Optional quarterback and Kanban views

**Thread** and **Board** are controls in the study. T3’s theme guide has no custom tab API or stable selector identifying a parent thread. The original [QB] prefix in the study has been superseded by the automatic striped shield above. The theme will leave titles, grouping, pins, shortcuts and sidebar layout alone.

The prototype shows a separate, read-only board. The study uses synthetic data. Select **QB only** to isolate the three child threads and expand a card for context. No script connects to T3 or changes its state.

The design study predates the [on-demand skill](sidebar.md). The original proposed behavior follows. Resolve parent links using subagent relationships and delegated work, exclude ordinary forks, and keep environment IDs distinct. Use T3-provided links to return to threads. Show the timestamp and refresh explicitly. A live, persistent view would need a supported data connection beyond theme CSS.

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

Based on the theme guide in T3 Code Nightly 0.1.19-nightly.20261229.6965. The T3 files our CSS depends on were last reviewed against Nightly 0.1.19-nightly.20261230.7005.

- Switch between split terminals in both directions. Only the active pane should have an accent outline. Closing the split should remove it without changing the terminal grid.
- Check Goal and Setting up with the native working icon and Limited with the warning icon. In Flight outline rows show icons alone. Check that hover controls and jump hints leave the title width unchanged.
- Keep the theme source in Git. Publish through T3’s theme API with a consistent ID per theme and both appearance variants. T3 stores themes in user data outside the application bundle.
- Use color roles for the palette. Prefer documented stable selectors. The desktop gutters also use Nightly data attributes for the sidebar container, chat column and canvas, and docked right panel. These may change between releases. Avoid generated class names and changes to application files.
- After a Nightly update, run `node src/nightly.mjs`. It lists the T3 files our CSS depends on that changed since the last review. Compare each one with our selectors, copy any changed row structure into `src/layout.test.mjs`, then record the review with `--save`. If `themePalettes.ts` is listed, run `node src/palettes.mjs` to see whether any colors changed. The helper’s own check finds missing names, not elements that moved.
- Draw sidebar lines as borders. A 1px box can be thicker than a border at fractional zoom. Fade the whole rail instead of each line, so overlapping lines don’t get darker.
- Compare the docked [panel shell](https://github.com/pingdotgg/t3code/blob/28f2c2db5c8643969a3e4d81e9426f96ad079212/apps/web/src/components/preview/PreviewPanelShell.tsx#L185-L219) and [panel content](https://github.com/pingdotgg/t3code/blob/28f2c2db5c8643969a3e4d81e9426f96ad079212/apps/web/src/components/RightPanelTabs.tsx#L1989) attributes with the CSS. Check that the conversation, composer and right panel align, both resize rails work and the terminal has a single frame.
- T3 keeps up to three Office documents mounted behind the selected right panel tab, in `[data-right-panel-kept-surface]` wrappers. Every file tab uses the same wrapper. Avoid `:only-child` directly under the panel content, and check corners on a file tab and on another tab with a `.docx` open behind it.
- Theme color roles are not CSS variables. For example, the `accentSurface` role reaches CSS as `--accent`. An unknown variable makes the whole declaration transparent, so confirm each new one in the installed stylesheet before adding it to the list in `src/surfaces.test.mjs`.
- T3 marks selected diff lines with `--diff-selection`. Set it only on palettes whose accent is clearly apart from green additions and red deletions, and leave Blue & orange to T3.
- T3 pins the header of a wrapping code block while its code scrolls underneath. Keep its background opaque.
- T3 draws an empty Settled header as a plain `div` without `data-sidebar-row`. Match its list item by `data-testid="sidebar-settled-header"`. Check that Settled stays at the bottom when it is empty, with and without Quiet and Working.
- Select, combobox and autocomplete popups paint a wrapper around their named slot. Check the highlighted row, border and corners in a project menu with the environment filter open.
- Standalone sections in the thread details card are direct `section` children of `[data-thread-details-block]`. Workspace and Git rows are grouped inside a shared section and stay flat. Check the blocks on Islands Tinted, where the card and the inset color match.
- Each open thread and Captain family adds private CSS. Put declarations that several rows share in one rule, and list each thread once by nesting under its rule with `&`. The size budgets in `compact.test.mjs` cover 37 threads and each extra Captain with five children.
- A rule such as `ul:has(…) > li` makes Chromium restyle the whole sidebar list whenever a row changes. Prefer `li:has(…)`, unless the rule depends on another row.
- Preserve the user's thread layout. Avoid fixed panel dimensions or rules that interfere with scrolling, resizing or keyboard focus.
- Check the current theme guide before publishing changes. After app upgrades, compare both modes with these comps, including selected rows, narrow views, terminal resizing and open menus. Check that the base colors still work with the optional CSS disabled.
- Record the previous theme selection before changing environments. Restore the stock theme with the Appearance picker.

The exact gaps and placement depend on T3’s layout. Syntax highlighting and terminal output in the mockups are illustrative. CSS cannot reach the terminal text, file tree or diff internals. T3’s theme API covers desktop and web. Mobile does not apply these themes.

The README images are illustrations with made-up sample data, not screenshots. Their colors come from the files in `themes/`. After a color change, run `node design/promo.mjs` to redraw them. It needs Chrome.

Icons in the comps use [Lucide](https://lucide.dev/) under the [included licenses](../design/LUCIDE-LICENSE.txt).

The embedded Latin fonts are from Fontsource packages @fontsource-variable/inter 5.3.2 and @fontsource/jetbrains-mono 5.3.1. See the [Inter license](../design/INTER-LICENSE.txt) and [JetBrains Mono license](../design/JETBRAINS-MONO-LICENSE.txt).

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
