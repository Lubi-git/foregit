# foregit

`foregit` is a JavaScript graphical client for [Chymeral](https://github.com/Chymeral/chymeral). It helps create remote repositories, generate a local license file, and set up SSH-based authentication through the official GitHub and GitLab command-line clients.

It uses [`@chymeral/node-sdk`](https://www.npmjs.com/package/@chymeral/node-sdk) directly. It is not a browser app, Electron app, or wrapper that opens a shell for repository creation.

## Scope

- Create a remote GitHub repository through `gh repo create`.
- Create a remote GitLab project through `glab repo create`.
- Select public, private, or internal visibility, an optional namespace, and a description.
- Generate a new local `LICENSE` file from MIT, ISC, BSD 2-Clause, BSD 3-Clause, or Unlicense templates.
- Start the official `gh` or `glab` web authentication flow with SSH selected.
- Check whether either CLI is authenticated.
- Adapt the interface to the available window size, including a navigable minimum layout.
- Choose English or Spanish and one of the built-in Git Orange, Ocean Blue, or Forest Green themes.

The application never accepts or stores GitHub or GitLab tokens. Credential storage and SSH-key handling remain the responsibility of `gh` and `glab`.

## Requirements

- Node.js 22 or newer.
- Chymeral 1.0 or newer.
- `gh` for GitHub operations.
- `glab` for GitLab operations.

`gh` and `glab` are optional until their corresponding feature is used. If a command is unavailable, foregit reports it rather than attempting to install it.

## Run

Install dependencies once:

```text
npm install
```

Launch foregit **from a terminal running inside Chymeral**:

```text
npm start
```

To open a dedicated Chymeral window that starts foregit immediately, set
`CHYMERAL_SHELL` to `scripts/run-in-chymeral.sh` before launching Chymeral.
The script is intentionally a shell entry point so it inherits Chymeral's CLP
endpoint and token before it starts Node.js.

Use the mouse or `Tab` to focus controls. `Enter` activates buttons or advances fields; selection fields cycle with `Enter` or the arrow keys. Press `Esc` or `Ctrl+Q` to close the graphical session.

The interface fills a maximized Chymeral window while keeping its form column comfortably sized. It has a minimum navigable layout of `760×640`; below that, use the mouse wheel or the visible themed scroll bars to navigate it. Drag a scroll thumb for continuous movement or click its track to jump. After resizing settles, foregit rebuilds the layout for the new dimensions.
Its default Git-inspired palette uses orange as the primary accent. Action buttons and tabs have rounded corners; action buttons darken while their primary pointer button remains pressed.
The frame remains mounted while using the application: typing, focus changes, status feedback, and scrolling update only their affected nodes, while selectors open in an independent overlay and tabs replace only their content area.

Open the **Settings** tab to choose the interface language and color theme. English and Git Orange are the defaults; preferences are stored in the platform configuration directory and apply immediately.

When an SSH login begins, foregit hides its overlay and hands control back to the terminal so that the official client can complete browser, device, or SSH-key prompts. The overlay returns when that client exits.

## Safety model

Repository fields are validated before they become arguments. Commands run with `spawn()` and argument arrays, never through a shell, so descriptions and names are not shell-interpreted. Local license generation refuses to overwrite an existing file.

GitHub creation is remote-only. GitLab creation explicitly passes `--skipGitInit` so it does not initialize or clone a local repository.

## Development

```text
npm test
npm run check
```

The test suite covers command construction, input validation, and license rendering without contacting GitHub, GitLab, or a Chymeral runtime.
