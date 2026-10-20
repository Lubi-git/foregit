# foregit

`foregit` is a JavaScript desktop GUI for [Chymeral](https://github.com/Chymeral/chymeral). It complements Git clients such as Gittyup: it creates a remote repository, turns a local project into a Git repository when needed, connects the remote, and pushes it without building shell command strings.

It uses [`@chymeral/node-sdk`](https://www.npmjs.com/package/@chymeral/node-sdk) directly. It is not a browser application, Electron application, or a wrapper around a shell script.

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
- Chymeral 1.0 or newer.
- Git for **Create local project** and **Publish** workflows.
- `gh` for GitHub operations.
- `glab` for GitLab.com operations.

`gh` and `glab` are only required for their respective providers. API-backed providers do not require an additional CLI. Foregit reports a missing executable instead of installing one.

## Run

Install dependencies once:

```text
npm install
```

Start foregit from a terminal running inside Chymeral:

```text
npm start
```

The included `scripts/run-in-chymeral.sh` is a POSIX convenience launcher for the portable Linux package. On Windows, start `npm start` from a Chymeral terminal so Node inherits the Chymeral connection variables.

Use the mouse or `Tab` to focus controls. `Enter` opens a selector or activates a button; arrow keys change a focused selector; `Esc` or `Ctrl+Q` closes the graphical session.

The interface fills a maximized Chymeral window while keeping a readable form column. When a workflow needs more vertical room, the canvas becomes scrollable; use the mouse wheel or drag the themed scroll thumb. The layout has a minimum width of `760` logical pixels and remains navigable in smaller windows.

Open **Settings** to choose English or Spanish and one of the Git Orange, Ocean Blue, or Forest Green themes. These two preferences are stored in the platform configuration directory:

- Linux: `$XDG_CONFIG_HOME/foregit/settings.json` or `~/.config/foregit/settings.json`
- Windows: `%APPDATA%\foregit\settings.json`
- macOS: `~/Library/Application Support/foregit/settings.json`

## Safety and portability

- Child processes use `spawn()` with argument arrays and `shell: false`; user input is never interpolated into a shell command.
- Local file and Git paths are built with Node's `path` module, so the application does not depend on Linux-only home directories or path separators.
- All local Git changes are explicit: starter files are non-destructive, uncommitted changes need confirmation, and an existing remote needs replacement confirmation.
- A remote may already exist if provider creation succeeds but a later local push fails. Foregit leaves the failure visible so the repository can be repaired and pushed again safely.

## Development

```text
npm test
npm run check
```

The test suite covers command safety, provider adapters with mocked HTTP/CLI calls, portable local Git workflows, starter-file behavior, GUI interaction, and workflow orchestration without contacting a real account.
