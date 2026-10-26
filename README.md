<p align="center">
  <img src="branding/foregit-bosque.svg" alt="Foregit logo" width="144">
</p>

# Foregit

Foregit is a branded desktop workspace for [Chymeral](https://github.com/Chymeral/chymeral). It complements Git clients such as Gittyup: it creates a remote repository, turns a local project into a Git repository when needed, connects the remote, and pushes it without building shell command strings.

It uses [`@chymeral/node-sdk`](https://www.npmjs.com/package/@chymeral/node-sdk) directly. It is not a browser application, Electron application, or a wrapper around shell commands. Its dedicated launchers make Foregit the sole shell process of its Chymeral window, so it opens with its own title and icon and closes that window when the application exits.

## Workflows

### Create

The **Create** tab offers two distinct outcomes:

- **Remote repository only** creates an empty repository on the selected provider.
- **New local project and remote** creates or uses the selected directory, writes optional starter files, initializes Git, creates the remote, adds `origin`, and pushes the selected branch.

Starter files are optional and never overwrite an existing `README.md`, `.gitignore`, or `LICENSE`. Built-in `.gitignore` templates cover General, Node.js, Python, and Unity projects.

### Publish

The **Publish** tab is for an existing local project. It can initialize a non-Git directory, make an initial commit when necessary, create the selected remote, attach it, and push the branch. Existing uncommitted changes are only committed when **Commit uncommitted changes** is explicitly set to **Yes**.

Replacing a same-named remote is disabled by default and requires the explicit **Replace an existing remote** choice.

## Providers

foregit supports the five hosted ecosystems selected for this project:

| Provider | Remote creation | Account setup |
| --- | --- | --- |
| GitHub | `gh repo create` | Official `gh` SSH login and Git credential helper |
| Bitbucket | Bitbucket Cloud REST API | Workspace, email/API token or bearer token |
| Beanstalk | Beanstalk REST API | Account name/URL, username, access token |
| GitLab.com | `glab repo create` | Official `glab` SSH login and Git credential helper |
| Gitea | Gitea REST API | Server URL and access token |

The **Accounts** tab holds API credentials only in process memory. They are not written to settings, logs, repository configuration, or the GUI. Closing foregit discards them.

GitHub and GitLab use their official command-line clients for browser/SSH authentication. Their credentials are stored by those clients in the operating system credential store, and foregit configures their Git credential helpers so other local Git clients can reuse the setup. For Bitbucket, Beanstalk, and Gitea, foregit creates the remote through the provider API and can push through an SSH URL if a suitable SSH key is already configured on the machine; their API tokens remain session-only.

The **Accounts** tab shows the current in-application account state. It can check and sign out of the system-wide GitHub or GitLab login. Signing out removes the local CLI credential; GitHub tokens are not revoked at the provider. API-backed accounts instead expose **Clear session token**, which removes only Foregit's in-memory token while preserving non-secret fields such as the workspace or server URL.

## Requirements

- Node.js 22 or newer.
- Chymeral 1.7.0 or newer for the complete CLP v2.4 experience.
- Git only for **Create local project** and **Publish** workflows.
- `gh` only for GitHub operations.
- `glab` only for GitLab.com operations.

Git, `gh`, and `glab` are optional until a related workflow is used. API-backed providers do not require an additional CLI. **Settings** provides on-demand checks for each local tool; Foregit reports a missing executable instead of installing one.

## Run

Install dependencies once:

```text
npm install
```

Start the dedicated Foregit window:

```sh
./scripts/launch-foregit.sh
```

On Windows, run:

```text
scripts\launch-foregit.cmd
```

The launchers find `chymeral` / `chymeral.exe` on `PATH`. Set `CHYMERAL_BIN` to an executable path when using a portable Chymeral installation:

```sh
CHYMERAL_BIN=/path/to/chymeral ./scripts/launch-foregit.sh
```

```text
set CHYMERAL_BIN=C:\path\to\chymeral.exe
scripts\launch-foregit.cmd
```

Both launchers set `CHYMERAL_SHELL` to a Foregit session launcher. `Esc`, `Ctrl+Q`, the window close button, or a normal application exit therefore end Foregit's shell process; Chymeral then closes only that application window. `npm start` remains useful for development inside an already-open Chymeral terminal, where closing Foregit intentionally leaves the surrounding terminal alive.

The Linux launcher selects X11/Xwayland by default so the native window can
apply Foregit's icon as well as its title. Set `CHYMERAL_FORCE_X11=0` only when
testing native Wayland; Chymeral preserves the title there but current winit
backends do not expose dynamic application icons.

Use the mouse or `Tab` to focus controls. Focused text fields show an insertion caret; `Enter` opens a selector or activates a button; arrow keys change a focused selector; `Esc` or `Ctrl+Q` closes the graphical session.

Foregit uses a compact application layout rather than a terminal form: a persistent sidebar switches workflows, each workflow has a focused page header, and configuration, account state, and planned operation are separated into cards. When a workflow needs more vertical room, the canvas becomes scrollable; use the mouse wheel or drag the themed scroll thumb. The layout has a minimum width of `760` logical pixels and remains navigable in smaller windows.

## Chymeral integration

Foregit requests the following optional Chymeral capabilities when its host provides them:

- `scene_batch` presents the initial scene and content-page replacements as one atomic retained-scene transition. The persistent frame and sidebar stay intact when changing workflows. A compatible host without this capability uses Foregit's explicit sequential fallback instead.
- `presentation` coalesces scrolling updates without rebuilding the scene.
- `window_metadata` gives the application its own title and bundled icon.
- `external_drop` accepts a dropped local directory in **Create local project**, **Publish**, and **License** directory fields. Foregit validates every dropped `file:` URI as an existing local directory before using it.

Directory fields also include a `…` button that opens the system folder selector: Windows uses PowerShell's native folder dialog, while Linux uses `zenity` or `kdialog` when available. These helpers are optional and run only when the button is used. External directory drops are available on Windows and Linux under X11 or Xwayland. Type or paste a path normally when neither mechanism is available, including current native Wayland backends.

Open **Settings** to choose English or Spanish and a neutral **Light** or **Dark** appearance. The same page can check Git, GitHub CLI, and GitLab CLI independently without making any of them a global dependency. Existing Git Orange, Ocean Blue, and Forest Green preferences migrate to Dark automatically. These two preferences are stored in the platform configuration directory:

- Linux: `$XDG_CONFIG_HOME/foregit/settings.json` or `~/.config/foregit/settings.json`
- Windows: `%APPDATA%\foregit\settings.json`

## Safety and portability

- Child processes use `spawn()` with argument arrays and `shell: false`; user input is never interpolated into a shell command.
- Local file and Git paths are built with Node's `path` module, so the application does not depend on Linux-only home directories or path separators.
- System folder selectors receive fixed argument arrays, and Foregit rechecks their result as an accessible local directory.
- External drops are limited to existing local directories; non-file URIs, files, and inaccessible paths are rejected before a workflow uses them.
- All local Git changes are explicit: starter files are non-destructive, uncommitted changes need confirmation, and an existing remote needs replacement confirmation.
- A remote may already exist if provider creation succeeds but a later local push fails. Foregit leaves the failure visible so the repository can be repaired and pushed again safely.

## Development

```text
npm test
npm run check
```

The test suite covers command safety, provider adapters with mocked HTTP/CLI calls, portable local Git workflows, starter-file behavior, GUI interaction, and workflow orchestration without contacting a real account.
