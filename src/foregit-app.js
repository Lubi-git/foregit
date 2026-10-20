import { commandExists, formatCommand, runCaptured, runInteractive } from "./commands.js";
import {
  connectAndPushRepository,
  describeLocalRepository,
  inspectLocalRepository,
  isGitAvailable,
  prepareLocalProject,
} from "./git.js";
import { getLanguageOptions, translate } from "./i18n.js";
import { getLicenseOptions, writeLicenseFile } from "./licenses.js";
import {
  buildAuthStatusCommand,
  buildGitCredentialSetupCommand,
  buildLogoutCommand,
  buildSshLoginCommand,
  getProvider,
  getProviderOptions,
  getVisibilityOptions,
  validateRepositoryForm,
} from "./repository.js";
import {
  checkProviderConnection,
  createRemoteRepository,
  getRemoteUrl,
} from "./provider-service.js";
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from "./settings.js";
import { getGitignoreOptions } from "./starter-files.js";
import { getTheme, getThemeOptions } from "./themes.js";

const TAB_IDS = Object.freeze(["repository", "publish", "accounts", "license", "settings"]);

const MIN_APP_WIDTH = 760;
const MIN_APP_HEIGHT = 640;
const CONTENT_MAX_WIDTH = 1_120;
const BACKDROP_EXTENT = 32_768;
const SCROLLBAR_SIZE = 16;
const SCROLL_LINE_STEP = 48;
const RESIZE_SETTLE_DELAY_MS = 150;
const BUTTON_RADIUS = 9;

export class ForegitApp {
  constructor(client, {
    settingsStore = { load: loadSettings, save: saveSettings },
    operations = {},
  } = {}) {
    this.client = client;
    this.settingsStore = settingsStore;
    this.operations = {
      commandExists,
      runCaptured,
      runInteractive,
      isGitAvailable,
      inspectLocalRepository,
      describeLocalRepository,
      prepareLocalProject,
      connectAndPushRepository,
      createRemoteRepository,
      checkProviderConnection,
      ...operations,
    };
    this.preferences = { ...DEFAULT_SETTINGS };
    this.colors = getTheme(this.preferences.theme);
    this.backdropRoot = null;
    this.root = null;
    this.tabsRoot = null;
    this.contentRoot = null;
    this.statusRoot = null;
    this.menuRoot = null;
    this.chromeRoot = null;
    this.drawRoot = null;
    this.hitBoxes = [];
    this.contentHitBoxes = [];
    this.menuHitBoxes = [];
    this.viewportHitBoxes = [];
    this.selectLayouts = [];
    this.fieldViews = new Map();
    this.buttonViews = new Map();
    this.buttonHitBoxes = [];
    this.tabViews = new Map();
    this.statusView = null;
    this.accountStateView = null;
    this.previewNode = null;
    this.previewMaximumLength = 92;
    this.scrollViews = {
      verticalThumb: null,
      horizontalThumb: null,
      verticalThumbHitBox: null,
      horizontalThumbHitBox: null,
    };
    this.chromeMetrics = null;
    this.scrollDrag = null;
    this.pressedButtonId = null;
    this.roundedImageCache = new Map();
    this.layout = null;
    this.viewport = { width: 0, height: 0 };
    this.scroll = { x: 0, y: 0 };
    this.scrollTarget = { x: 0, y: 0 };
    this.resizeTimer = null;
    this.hasRendered = false;
    this.sceneSuspended = false;
    this.renderTail = Promise.resolve();
    this.activeTab = "repository";
    this.focusId = "repository.provider";
    this.openSelectId = null;
    this.status = {
      message: this.t("status.initial"),
      tone: "muted",
    };
    this.repository = {
      mode: "remote",
      provider: "github",
      name: "",
      namespace: "",
      description: "",
      visibility: "private",
      directory: "",
      defaultBranch: "main",
      transport: "ssh",
      readme: "yes",
      gitignoreTemplate: "general",
      licenseId: "none",
      licenseHolder: "",
      licenseYear: String(new Date().getFullYear()),
    };
    this.publish = {
      provider: "github",
      name: "",
      namespace: "",
      description: "",
      visibility: "private",
      directory: "",
      branch: "",
      transport: "ssh",
      remoteName: "origin",
      replaceRemote: "no",
      commitChanges: "no",
      readme: "no",
      gitignoreTemplate: "none",
      licenseId: "none",
      licenseHolder: "",
      licenseYear: String(new Date().getFullYear()),
    };
    this.accounts = {
      provider: "github",
      github: {},
      gitlab: {},
      bitbucket: {
        workspace: "",
        username: "",
        token: "",
        authMode: "basic",
      },
      beanstalk: {
        account: "",
        username: "",
        token: "",
      },
      gitea: {
        serverUrl: "",
        token: "",
      },
    };
    this.accountStates = {
      github: { kind: "unknown", detail: "" },
      bitbucket: { kind: "unknown", detail: "" },
      beanstalk: { kind: "unknown", detail: "" },
      gitlab: { kind: "unknown", detail: "" },
      gitea: { kind: "unknown", detail: "" },
    };
    this.license = {
      licenseId: "mit",
      holder: "",
      year: String(new Date().getFullYear()),
      directory: process.cwd(),
      filename: "LICENSE",
    };
  }

  t(key, values) {
    return translate(this.preferences.language, key, values);
  }

  getTabItems() {
    return TAB_IDS.map((id) => ({ id, label: this.t(`tab.${id}`) }));
  }

  async loadPreferences() {
    try {
      this.preferences = await this.settingsStore.load();
    } catch (error) {
      console.error(this.t("status.settingsSaveFailed", { error: errorMessage(error) }));
    }
    this.colors = getTheme(this.preferences.theme);
    this.setStatus(this.t("status.initial"), "muted");
  }

  async savePreferences() {
    this.colors = getTheme(this.preferences.theme);
    this.openSelectId = null;
    try {
      this.preferences = (await this.settingsStore.save(this.preferences)) ?? this.preferences;
      this.colors = getTheme(this.preferences.theme);
      this.setStatus(this.t("status.settingsSaved"), "success");
    } catch (error) {
      this.setStatus(this.t("status.settingsSaveFailed", { error: errorMessage(error) }), "error");
    }

    await this.queueRender();
    return true;
  }

  async run() {
    await this.loadPreferences();
    await this.renderInitialFallback();
    await this.client.subscribe(["raw_input"]);

    try {
      for await (const notification of this.client.notifications()) {
        if (notification.kind === "resize") {
          await this.handleResize(notification.resize);
        } else if (notification.kind === "event") {
          await this.handleEvent(notification.event);
        }
      }
    } finally {
      if (this.resizeTimer !== null) {
        clearTimeout(this.resizeTimer);
      }
    }
  }

  async handleResize(resize) {
    if (resize.logicalWidth <= 0 || resize.logicalHeight <= 0) {
      return;
    }

    const nextViewport = {
      width: Math.floor(resize.logicalWidth),
      height: Math.floor(resize.logicalHeight),
    };

    if (nextViewport.width === this.viewport.width && nextViewport.height === this.viewport.height) {
      return;
    }

    await this.endScrollDrag();
    this.viewport = nextViewport;
    this.clampScroll();

    if (this.sceneSuspended) {
      return;
    }

    if (!this.hasRendered) {
      await this.queueRender();
      return;
    }

    this.scheduleResizeRender();
  }

  scheduleResizeRender() {
    if (this.resizeTimer !== null) {
      clearTimeout(this.resizeTimer);
    }

    this.resizeTimer = setTimeout(() => {
      this.resizeTimer = null;
      void this.queueViewportRefresh().catch((error) => {
        console.error(this.t("error.viewport", { error: errorMessage(error) }));
      });
    }, RESIZE_SETTLE_DELAY_MS);
  }

  async renderInitialFallback() {
    if (this.hasRendered || this.viewport.width > 0 || this.viewport.height > 0) {
      return;
    }
    this.viewport = { width: MIN_APP_WIDTH, height: MIN_APP_HEIGHT };
    await this.queueRender();
  }

  enqueueSceneChange(change) {
    const queuedChange = this.renderTail.then(change);
    this.renderTail = queuedChange.catch(() => undefined);
    return queuedChange;
  }

  queueRender() {
    return this.enqueueSceneChange(async () => {
      await this.render();
      this.hasRendered = true;
    });
  }

  queueViewportRefresh() {
    return this.enqueueSceneChange(async () => {
      if (this.sceneSuspended) {
        return;
      }

      if (this.root === null) {
        await this.render();
        this.hasRendered = true;
        return;
      }

      await this.refreshViewport();
    });
  }

  async handleEvent(event) {
    if (event.kind === "pointer_move" && this.scrollDrag !== null) {
      await this.dragScrollbarTo(event.position);
      return;
    }

    if (event.kind === "pointer_press" && event.button.kind === "primary") {
      await this.pressButtonAt(event.position);
      return;
    }

    if (
      event.kind === "pointer_release" &&
      event.button.kind === "primary"
    ) {
      if (this.scrollDrag !== null) {
        await this.endScrollDrag();
      }
      await this.releasePressedButton();
      return;
    }

    if (event.kind === "focus" && event.state === "lost") {
      await this.endScrollDrag();
      await this.releasePressedButton();
      return;
    }

    if (
      event.kind === "scene" &&
      event.event.kind === "pointer_press" &&
      event.event.button.kind === "primary"
    ) {
      await this.activateAt(event.event.position);
      return;
    }

    if (event.kind === "scroll") {
      await this.handleScroll(event);
      return;
    }

    if (event.kind === "key" && event.state === "pressed") {
      await this.handleKey(event);
    }
  }

  async activateAt(position) {
    const viewportHitBox = [...this.viewportHitBoxes]
      .reverse()
      .find((candidate) => isInside(position, candidate));

    if (viewportHitBox !== undefined) {
      await viewportHitBox.activate(position);
      return;
    }

    const contentPosition = {
      x: position.x + this.scroll.x,
      y: position.y + this.scroll.y,
    };
    const hitBox = [...this.hitBoxes]
      .reverse()
      .find((candidate) => isInside(contentPosition, candidate));

    if (hitBox !== undefined) {
      await hitBox.activate(contentPosition);
    }
  }

  async pressButtonAt(position) {
    const contentPosition = {
      x: position.x + this.scroll.x,
      y: position.y + this.scroll.y,
    };
    const hitBox = [...this.buttonHitBoxes]
      .reverse()
      .find((candidate) => isInside(contentPosition, candidate));

    if (hitBox !== undefined) {
      await this.setPressedButton(hitBox.buttonId);
    }
  }

  async setPressedButton(buttonId) {
    if (this.pressedButtonId === buttonId) {
      return;
    }

    const previousButtonId = this.pressedButtonId;
    this.pressedButtonId = buttonId;
    await this.updateButtonVisual(previousButtonId);
    await this.updateButtonVisual(buttonId);
  }

  async releasePressedButton() {
    const previousButtonId = this.pressedButtonId;
    this.pressedButtonId = null;
    await this.updateButtonVisual(previousButtonId);
  }

  async handleScroll(event) {
    const metrics = this.getScrollMetrics();
    const multiplier = event.unit === "line" ? SCROLL_LINE_STEP : 1;
    const next = { ...this.scroll };

    if (event.modifiers.shift && metrics.maxX > 0) {
      const delta = event.delta.x === 0 ? event.delta.y : event.delta.x;
      next.x = clamp(this.scroll.x - delta * multiplier, 0, metrics.maxX);
    } else {
      next.x = clamp(this.scroll.x - event.delta.x * multiplier, 0, metrics.maxX);
      next.y = clamp(this.scroll.y - event.delta.y * multiplier, 0, metrics.maxY);

      if (metrics.maxY === 0 && metrics.maxX > 0 && event.delta.x === 0) {
        next.x = clamp(this.scroll.x - event.delta.y * multiplier, 0, metrics.maxX);
      }
    }

    if (next.x === this.scroll.x && next.y === this.scroll.y) {
      return;
    }

    await this.setScrollPosition(next, metrics);
  }

  async handleKey(event) {
    const key = event.key;
    const namedKey = key.kind === "named" ? key.value.toLowerCase() : null;

    if (event.modifiers.control && key.kind === "character" && key.value.toLowerCase() === "q") {
      await this.client.close();
      return;
    }

    if (namedKey === "escape") {
      if (this.openSelectId !== null) {
        await this.closeSelectMenu();
      } else {
        await this.client.close();
      }
      return;
    }

    if (namedKey === "tab") {
      await this.focusNext(event.modifiers.shift ? -1 : 1);
      return;
    }

    const item = this.getFocusedItem();
    if (item === undefined) {
      return;
    }

    if (namedKey === "enter") {
      if (item.kind === "action") {
        await this.setFocus(item.id);
        await item.activate();
      } else if (item.kind === "select") {
        await this.setFocus(item.id);
        await this.toggleSelectMenu(item.id);
      } else {
        await this.focusNext(1);
      }
      return;
    }

    if (item.kind === "select" && (namedKey === "arrowdown" || namedKey === "arrowup")) {
      item.cycle(namedKey === "arrowdown" ? 1 : -1);
      if (await item.onChange?.()) {
        return;
      }
      await this.updateFieldVisual(item.id);
      await this.updateRepositoryPreview();

      if (this.openSelectId === item.id) {
        await this.rebuildOpenSelectMenu();
      }
      return;
    }

    if (item.kind !== "text") {
      return;
    }

    if (namedKey === "backspace") {
      item.set(item.get().slice(0, -1));
      await this.updateFieldVisual(item.id);
      await this.refreshAccountState();
      await this.updateRepositoryPreview();
      return;
    }

    if (event.modifiers.control || event.modifiers.alt || event.modifiers.superKey) {
      return;
    }

    const text = event.text ?? (key.kind === "character" ? key.value : "");
    if (text.length > 0) {
      item.set(item.get() + text);
      await this.updateFieldVisual(item.id);
      await this.refreshAccountState();
      await this.updateRepositoryPreview();
    }
  }

  getFocusItems() {
    const localize = (key, values) => this.t(key, values);

    if (this.activeTab === "repository") {
      return this.getCreateItems();
    }

    if (this.activeTab === "publish") {
      return this.getPublishItems();
    }

    if (this.activeTab === "accounts") {
      return this.getAccountItems();
    }

    if (this.activeTab === "license") {
      return [
        selectItem("license.type", this.t("license.type"), this.license, "licenseId", getLicenseOptions()),
        textItem("license.holder", this.t("license.holder"), this.license, "holder", this.t("license.holderPlaceholder")),
        textItem("license.year", this.t("license.year"), this.license, "year", "2026"),
        textItem("license.directory", this.t("license.directory"), this.license, "directory", process.cwd()),
        textItem("license.filename", this.t("license.filename"), this.license, "filename", "LICENSE"),
        actionItem("license.generate", this.t("license.generate"), () => this.generateLicense()),
      ];
    }

    return [
      selectItem(
        "settings.language",
        this.t("settings.language"),
        this.preferences,
        "language",
        getLanguageOptions(localize),
        () => this.savePreferences(),
      ),
      selectItem(
        "settings.theme",
        this.t("settings.theme"),
        this.preferences,
        "theme",
        getThemeOptions(localize),
        () => this.savePreferences(),
      ),
    ];
  }

  getCreateItems() {
    const form = this.repository;
    const items = [
      selectItem(
        "repository.provider",
        this.t("repository.provider"),
        form,
        "provider",
        getProviderOptions(),
        () => this.handleWorkflowStructureChange(form),
      ),
      selectItem(
        "repository.mode",
        this.t("repository.creationMode"),
        form,
        "mode",
        [
          { id: "remote", label: this.t("repository.remoteOnly") },
          { id: "local", label: this.t("repository.localProject") },
        ],
        () => this.handleWorkflowStructureChange(form),
      ),
    ];

    if (form.mode === "local") {
      items.push(textItem(
        "repository.directory",
        this.t("repository.directory"),
        form,
        "directory",
        this.t("repository.directoryPlaceholder"),
      ));
    }

    items.push(...this.getRemoteFormItems(form, "repository", { includeBranch: form.mode === "local" }));

    if (form.mode === "local") {
      items.push(...this.getStarterItems(form, "repository"));
    }

    items.push(actionItem(
      "repository.create",
      this.t(form.mode === "remote" ? "repository.createRemote" : "repository.createAndPublish"),
      () => this.createRepository(),
    ));
    return items;
  }

  getPublishItems() {
    const form = this.publish;
    const items = [
      selectItem(
        "publish.provider",
        this.t("repository.provider"),
        form,
        "provider",
        getProviderOptions(),
        () => this.handleWorkflowStructureChange(form),
      ),
      textItem(
        "publish.directory",
        this.t("publish.directory"),
        form,
        "directory",
        this.t("repository.directoryPlaceholder"),
      ),
      ...this.getRemoteFormItems(form, "publish", { includeBranch: false }),
      textItem(
        "publish.branch",
        this.t("publish.branch"),
        form,
        "branch",
        this.t("repository.currentBranchPlaceholder"),
      ),
      selectItem("publish.transport", this.t("repository.transport"), form, "transport", this.getTransportOptions()),
      textItem("publish.remoteName", this.t("publish.remoteName"), form, "remoteName", "origin"),
      selectItem("publish.replaceRemote", this.t("publish.replaceRemote"), form, "replaceRemote", this.getYesNoOptions()),
      selectItem("publish.commitChanges", this.t("publish.commitChanges"), form, "commitChanges", this.getYesNoOptions()),
      ...this.getStarterItems(form, "publish"),
      actionItem("publish.inspect", this.t("publish.inspect"), () => this.inspectPublishProject()),
      actionItem("publish.action", this.t("publish.action"), () => this.publishProject()),
    ];
    return items;
  }

  getRemoteFormItems(form, prefix, { includeBranch }) {
    const localize = (key, values) => this.t(key, values);
    const items = [
      textItem(`${prefix}.name`, this.t("repository.name"), form, "name", this.t("repository.namePlaceholder")),
    ];

    if (form.provider !== "beanstalk") {
      items.push(textItem(
        `${prefix}.namespace`,
        this.t("repository.namespace"),
        form,
        "namespace",
        this.t("repository.optionalPlaceholder"),
      ));
    }

    items.push(
      selectItem(
        `${prefix}.visibility`,
        this.t("repository.visibility"),
        form,
        "visibility",
        getVisibilityOptions(form.provider, localize),
      ),
      textItem(
        `${prefix}.description`,
        this.t("repository.description"),
        form,
        "description",
        this.t("repository.optionalPlaceholder"),
      ),
    );

    if (includeBranch) {
      items.push(textItem(
        `${prefix}.defaultBranch`,
        this.t("repository.defaultBranch"),
        form,
        "defaultBranch",
        "main",
      ));
      items.push(selectItem(
        `${prefix}.transport`,
        this.t("repository.transport"),
        form,
        "transport",
        this.getTransportOptions(),
      ));
    }
    return items;
  }

  getStarterItems(form, prefix) {
    const options = [{ id: "none", label: this.t("license.none") }, ...getLicenseOptions()];
    const items = [
      selectItem(`${prefix}.readme`, this.t("repository.readme"), form, "readme", this.getYesNoOptions()),
      selectItem(
        `${prefix}.gitignoreTemplate`,
        this.t("repository.gitignore"),
        form,
        "gitignoreTemplate",
        getGitignoreOptions((key) => this.t(key)),
      ),
      selectItem(
        `${prefix}.licenseId`,
        this.t("repository.starterLicense"),
        form,
        "licenseId",
        options,
        () => this.handleWorkflowStructureChange(form),
      ),
    ];
    if (form.licenseId !== "none") {
      items.push(
        textItem(
          `${prefix}.licenseHolder`,
          this.t("repository.licenseHolder"),
          form,
          "licenseHolder",
          this.t("license.holderPlaceholder"),
        ),
        textItem(`${prefix}.licenseYear`, this.t("repository.licenseYear"), form, "licenseYear", "2026"),
      );
    }
    return items;
  }

  getAccountItems() {
    const provider = this.accounts.provider;
    const account = this.getActiveAccount();
    const items = [
      selectItem(
        "accounts.provider",
        this.t("account.provider"),
        this.accounts,
        "provider",
        getProviderOptions(),
        () => this.handleAccountProviderChange(),
      ),
    ];

    if (provider === "github" || provider === "gitlab") {
      items.push(
        actionItem(`accounts.${provider}.login`, this.t(`ssh.${provider}Login`), () => this.startSshLogin(provider)),
        actionItem(`accounts.${provider}.status`, this.t(`ssh.${provider}Status`), () => this.checkAuthStatus(provider)),
        actionItem(`accounts.${provider}.logout`, this.t("account.signOut"), () => this.logoutSystemAccount(provider)),
      );
      return items;
    }

    if (provider === "bitbucket") {
      items.push(
        textItem("accounts.bitbucket.workspace", this.t("account.workspace"), account, "workspace", this.t("repository.optionalPlaceholder")),
        textItem("accounts.bitbucket.username", this.t("account.username"), account, "username", this.t("repository.optionalPlaceholder")),
        textItem("accounts.bitbucket.token", this.t("account.token"), account, "token", "", { sensitive: true }),
        selectItem(
          "accounts.bitbucket.authMode",
          this.t("account.authMode"),
          account,
          "authMode",
          [
            { id: "basic", label: this.t("account.basic") },
            { id: "bearer", label: this.t("account.bearer") },
          ],
          () => this.handleAccountStructureChange(),
        ),
      );
    } else if (provider === "beanstalk") {
      items.push(
        textItem("accounts.beanstalk.account", this.t("account.beanstalkAccount"), account, "account", "team"),
        textItem("accounts.beanstalk.username", this.t("account.username"), account, "username", this.t("repository.optionalPlaceholder")),
        textItem("accounts.beanstalk.token", this.t("account.token"), account, "token", "", { sensitive: true }),
      );
    } else if (provider === "gitea") {
      items.push(
        textItem("accounts.gitea.serverUrl", this.t("account.giteaServer"), account, "serverUrl", "https://git.example.com"),
        textItem("accounts.gitea.token", this.t("account.token"), account, "token", "", { sensitive: true }),
      );
    }

    items.push(
      actionItem("accounts.verify", this.t("account.verify"), () => this.verifyAccountConnection()),
      actionItem("accounts.clearToken", this.t("account.clearToken"), () => this.clearSessionToken()),
    );
    return items;
  }

  getYesNoOptions() {
    return [
      { id: "yes", label: this.t("choice.yes") },
      { id: "no", label: this.t("choice.no") },
    ];
  }

  getTransportOptions() {
    return [
      { id: "ssh", label: this.t("transport.ssh") },
      { id: "https", label: this.t("transport.https") },
    ];
  }

  getActiveAccount(provider = this.accounts.provider) {
    return this.accounts[provider] ?? {};
  }

  getAccountStatePresentation(provider = this.accounts.provider) {
    const state = this.accountStates[provider] ?? { kind: "unknown", detail: "" };
    const isCliAccount = getProvider(provider)?.connection === "cli";
    let message;
    let tone = "muted";

    if (state.kind === "connected") {
      const detail = compactText(state.detail);
      message = detail.length > 0
        ? this.t("account.stateConnected", { detail })
        : this.t("account.stateSignedIn");
      tone = "success";
    } else if (state.kind === "disconnected") {
      message = this.t("account.stateDisconnected");
      tone = "warning";
    } else if (state.kind === "error") {
      message = this.t("account.stateVerificationFailed");
      tone = "error";
    } else if (isCliAccount) {
      message = this.t("account.stateUnchecked");
    } else if (String(this.getActiveAccount(provider).token || "").trim().length > 0) {
      message = this.t("account.stateSessionReady");
      tone = "success";
    } else {
      message = this.t("account.stateSessionMissing");
    }

    return {
      message: this.t("account.stateLabel", { state: message }),
      tone,
    };
  }

  setAccountState(provider, kind, detail = "") {
    this.accountStates[provider] = { kind, detail };
  }

  async refreshAccountState() {
    if (this.accountStateView === null || this.activeTab !== "accounts") {
      return;
    }
    const presentation = this.getAccountStatePresentation();
    await this.updateNode(this.accountStateView.node, {
      text: truncate(presentation.message, this.accountStateView.maximumLength),
      textStyle: accountStateTextStyle(presentation.tone, this.colors),
    });
  }

  async handleWorkflowStructureChange(form) {
    this.normalizeWorkflowVisibility(form);
    await this.closeSelectMenu();
    if (this.layout !== null && this.root !== null) {
      await this.refreshContentLayout();
    }
    return true;
  }

  async handleAccountProviderChange() {
    await this.closeSelectMenu();
    if (this.layout !== null && this.root !== null) {
      await this.refreshContentLayout();
    }
    return true;
  }

  async handleAccountStructureChange() {
    await this.closeSelectMenu();
    if (this.layout !== null && this.root !== null) {
      await this.refreshContentLayout();
    }
    return true;
  }

  normalizeWorkflowVisibility(form) {
    const allowed = getVisibilityOptions(form.provider).map((option) => option.id);
    if (!allowed.includes(form.visibility)) {
      form.visibility = allowed[0] ?? "private";
    }
  }

  needsLayoutRefresh() {
    if (this.layout === null) {
      return false;
    }
    return this.getRequiredAppHeight() > this.layout.appHeight;
  }

  async refreshContentLayout() {
    if (this.needsLayoutRefresh()) {
      await this.queueRender();
      return;
    }
    await this.rebuildContent();
  }

  getFocusedItem() {
    return this.getFocusItems().find((item) => item.id === this.focusId);
  }

  async focusNext(direction) {
    const items = this.getFocusItems();
    const currentIndex = Math.max(0, items.findIndex((item) => item.id === this.focusId));
    const nextIndex = (currentIndex + direction + items.length) % items.length;
    await this.setFocus(items[nextIndex].id);
  }

  async setFocus(nextFocusId) {
    const previousFocusId = this.focusId;
    if (previousFocusId === nextFocusId) {
      return;
    }

    this.focusId = nextFocusId;
    if (this.openSelectId !== null && this.openSelectId !== nextFocusId) {
      await this.closeSelectMenu();
    }

    await this.updateControlVisual(previousFocusId);
    await this.updateControlVisual(nextFocusId);
  }

  async switchTab(tabId) {
    if (tabId === this.activeTab) {
      return;
    }

    const previousTabId = this.activeTab;
    this.activeTab = tabId;
    this.focusId = this.getFocusItems()[0].id;
    await this.closeSelectMenu();
    if (this.needsLayoutRefresh()) {
      await this.queueRender();
      return;
    }
    await this.updateTabVisual(previousTabId);
    await this.updateTabVisual(tabId);
    await this.rebuildContent();
  }

  async render() {
    if (this.viewport.width <= 0 || this.viewport.height <= 0) {
      return;
    }

    await this.clearScene();
    const metrics = this.getScrollMetrics();
    this.clampScroll(metrics);
    this.layout = this.getLayout(metrics);

    const backdrop = await this.client.createNode(
      {
        kind: "rectangle",
        properties: {
          x: -BACKDROP_EXTENT,
          y: -BACKDROP_EXTENT,
          width: BACKDROP_EXTENT * 2,
          height: BACKDROP_EXTENT * 2,
          inputPassthrough: false,
        },
        color: this.colors.background,
      },
      { layer: "overlay" },
    );
    this.backdropRoot = backdrop.node;

    const root = await this.client.createNode(
      {
        kind: "empty",
        properties: {
          x: scrollTranslation(this.scroll.x),
          y: scrollTranslation(this.scroll.y),
          width: this.layout.appWidth,
          height: this.layout.appHeight,
          clipChildren: false,
          inputPassthrough: true,
        },
      },
      { layer: "overlay" },
    );
    this.root = root.node;

    await this.drawStaticFrame();

    this.tabsRoot = await this.createChildRoot(10);
    await this.withDrawRoot(this.tabsRoot, async () => {
      await this.drawTabs(this.layout.contentX, this.layout.tabsY, this.layout.contentWidth);
    });

    this.contentRoot = await this.createChildRoot(0);
    await this.withDrawRoot(this.contentRoot, async () => {
      await this.drawActiveContent(
        this.layout.contentX,
        this.layout.contentY,
        this.layout.contentWidth,
      );
    });

    this.statusRoot = await this.createChildRoot(20);
    await this.withDrawRoot(this.statusRoot, async () => {
      await this.drawStatus(
        this.layout.contentX,
        this.layout.statusY,
        this.layout.contentWidth,
      );
    });

    await this.drawOpenSelectMenu();
    await this.rebuildScrollbars(metrics);
  }

  async refreshViewport() {
    await this.render();
  }

  async drawStaticFrame() {
    const layout = this.layout;
    await this.withDrawRoot(this.root, async () => {
      await this.rectangle(0, 0, layout.appWidth, layout.appHeight, this.colors.background, true);
      await this.rectangle(
        layout.panelX,
        layout.panelY,
        layout.panelWidth,
        layout.panelHeight,
        this.colors.panel,
        false,
      );
      await this.text(layout.contentX, layout.titleY, "Foregit", {
        size: 30,
        weight: "bold",
        color: this.colors.accent,
      });
      await this.text(layout.contentX, layout.subtitleY, this.t("header.subtitle"), {
        size: 15,
        color: this.colors.muted,
      });
    });

    this.registerHitBox(
      {
        x: 0,
        y: 0,
        width: layout.appWidth,
        height: layout.appHeight,
        activate: async () => {
          await this.closeSelectMenu();
        },
      },
      "base",
    );
  }

  async createChildRoot(zIndex) {
    const layout = this.layout ?? this.getLayout();
    const child = await this.client.createNode(
      {
        kind: "empty",
        properties: {
          x: 0,
          y: 0,
          width: layout.appWidth,
          height: layout.appHeight,
          clipChildren: false,
          inputPassthrough: true,
          zIndex,
        },
      },
      { parent: this.root },
    );
    return child.node;
  }

  async withDrawRoot(root, draw) {
    const previousRoot = this.drawRoot;
    this.drawRoot = root;
    try {
      await draw();
    } finally {
      this.drawRoot = previousRoot;
    }
  }

  getScrollMetrics() {
    const viewportWidth = Math.max(1, this.viewport.width);
    const viewportHeight = Math.max(1, this.viewport.height);
    let showVertical = false;
    let showHorizontal = false;

    for (let index = 0; index < 3; index += 1) {
      const metrics = this.createScrollMetrics(
        viewportWidth,
        viewportHeight,
        showVertical,
        showHorizontal,
      );
      const nextVertical = metrics.appHeight > metrics.contentViewportHeight;
      const nextHorizontal = metrics.appWidth > metrics.contentViewportWidth;

      if (nextVertical === showVertical && nextHorizontal === showHorizontal) {
        return metrics;
      }
      showVertical = nextVertical;
      showHorizontal = nextHorizontal;
    }

    return this.createScrollMetrics(viewportWidth, viewportHeight, showVertical, showHorizontal);
  }

  createScrollMetrics(viewportWidth, viewportHeight, showVertical, showHorizontal) {
    const contentViewportWidth = Math.max(1, viewportWidth - (showVertical ? SCROLLBAR_SIZE : 0));
    const contentViewportHeight = Math.max(1, viewportHeight - (showHorizontal ? SCROLLBAR_SIZE : 0));
    const appWidth = Math.max(MIN_APP_WIDTH, contentViewportWidth);
    const appHeight = Math.max(this.getRequiredAppHeight(), contentViewportHeight);
    return {
      viewportWidth,
      viewportHeight,
      showVertical,
      showHorizontal,
      contentViewportWidth,
      contentViewportHeight,
      appWidth,
      appHeight,
      maxX: Math.max(0, appWidth - contentViewportWidth),
      maxY: Math.max(0, appHeight - contentViewportHeight),
    };
  }

  getRequiredAppHeight() {
    if (this.activeTab === "repository" || this.activeTab === "publish" || this.activeTab === "accounts") {
      const items = this.getFocusItems();
      const fieldCount = items.filter((item) => item.kind !== "action").length;
      const actionCount = items.length - fieldCount;
      const actionRows = Math.max(1, Math.ceil(actionCount / 2));
      if (this.activeTab === "accounts") {
        return Math.max(MIN_APP_HEIGHT, 410 + fieldCount * 57 + actionRows * 58);
      }
      return Math.max(MIN_APP_HEIGHT, 400 + fieldCount * 57 + actionRows * 56);
    }
    return MIN_APP_HEIGHT;
  }

  getLayout(metrics = this.getScrollMetrics()) {
    const panelInset = clamp(Math.round(Math.min(metrics.appWidth, metrics.appHeight) * 0.038), 24, 48);
    const panelX = panelInset;
    const panelY = panelInset;
    const panelWidth = metrics.appWidth - panelInset * 2;
    const panelHeight = metrics.appHeight - panelInset * 2;
    const contentPadding = clamp(Math.round(panelWidth * 0.026), 24, 40);
    const availableContentWidth = Math.max(1, panelWidth - contentPadding * 2);
    const contentWidth = Math.min(CONTENT_MAX_WIDTH, availableContentWidth);
    const contentX = panelX + (panelWidth - contentWidth) / 2;

    return {
      appWidth: metrics.appWidth,
      appHeight: metrics.appHeight,
      panelX,
      panelY,
      panelWidth,
      panelHeight,
      contentX,
      contentWidth,
      titleY: panelY + 20,
      subtitleY: panelY + 56,
      tabsY: panelY + 86,
      contentY: panelY + 138,
      statusY: panelY + panelHeight - 78,
    };
  }

  clampScroll(metrics = this.getScrollMetrics()) {
    this.scroll = {
      x: clamp(this.scroll.x, 0, metrics.maxX),
      y: clamp(this.scroll.y, 0, metrics.maxY),
    };
    this.scrollTarget = {
      x: clamp(this.scrollTarget.x, 0, metrics.maxX),
      y: clamp(this.scrollTarget.y, 0, metrics.maxY),
    };
  }

  async drawTabs(x, y, availableWidth) {
    const tabs = this.getTabItems();
    const gap = 10;
    const tabWidth = Math.max(120, (availableWidth - gap * (tabs.length - 1)) / tabs.length);

    for (const [index, tab] of tabs.entries()) {
      const tabX = x + index * (tabWidth + gap);
      const active = tab.id === this.activeTab;
      const visuals = await this.createRoundedVisuals(tabWidth, 38, {
        normal: this.colors.tab,
        active: this.colors.tabActive,
      });
      const background = await this.roundedRectangle(
        tabX,
        y,
        tabWidth,
        38,
        visuals[active ? "active" : "normal"],
        true,
      );
      const label = await this.text(
        centeredTextX(tabX, tabWidth, tab.label, 15),
        y + 11,
        tab.label,
        tabLabelStyle(active, this.colors),
      );
      this.tabViews.set(tab.id, { background, label, visuals });
      this.registerHitBox(
        {
          x: tabX,
          y,
          width: tabWidth,
          height: 38,
          activate: async () => {
            await this.switchTab(tab.id);
          },
        },
        "base",
      );
    }
  }

  async updateTabVisual(tabId) {
    const view = this.tabViews.get(tabId);
    if (view === undefined) {
      return;
    }

    const active = tabId === this.activeTab;
    await this.updateNode(view.background, {
      visual: view.visuals[active ? "active" : "normal"],
    });
    await this.updateNode(view.label, { textStyle: tabLabelStyle(active, this.colors) });
  }

  async drawActiveContent(x, y, width) {
    if (this.activeTab === "repository") {
      await this.drawRepository(x, y, width);
    } else if (this.activeTab === "publish") {
      await this.drawPublish(x, y, width);
    } else if (this.activeTab === "accounts") {
      await this.drawAccounts(x, y, width);
    } else if (this.activeTab === "license") {
      await this.drawLicense(x, y, width);
    } else {
      await this.drawSettings(x, y, width);
    }
  }

  async rebuildContent() {
    const selectedMenuId = this.openSelectId;
    await this.removeMenuRoot();
    await this.removeContentRoot();
    this.contentRoot = await this.createChildRoot(0);
    await this.withDrawRoot(this.contentRoot, async () => {
      await this.drawActiveContent(
        this.layout.contentX,
        this.layout.contentY,
        this.layout.contentWidth,
      );
    });

    if (selectedMenuId !== null && this.selectLayouts.some((layout) => layout.item.id === selectedMenuId)) {
      this.openSelectId = selectedMenuId;
      await this.drawOpenSelectMenu();
    } else {
      this.openSelectId = null;
    }
  }

  async removeContentRoot() {
    await this.removeNode(this.contentRoot);
    this.contentRoot = null;
    this.removeTrackedHitBoxes(this.contentHitBoxes);
    this.contentHitBoxes = [];
    this.selectLayouts = [];
    this.fieldViews.clear();
    this.buttonViews.clear();
    this.buttonHitBoxes = [];
    this.pressedButtonId = null;
    this.previewNode = null;
    this.accountStateView = null;
  }

  async drawRepository(x, y, width) {
    await this.drawWorkflowForm(x, y, width, {
      intro: this.t("repository.intro"),
      preview: this.workflowPreview("repository"),
    });
  }

  async drawPublish(x, y, width) {
    await this.drawWorkflowForm(x, y, width, {
      intro: this.t("publish.intro"),
      preview: this.workflowPreview("publish"),
    });
  }

  async drawWorkflowForm(x, y, width, { intro, preview }) {
    await this.text(x, y, intro, {
      size: 16,
      color: this.colors.muted,
    });

    const items = this.getFocusItems();
    const fields = items.filter((item) => item.kind !== "action");
    for (const [index, field] of fields.entries()) {
      await this.drawField(field, x, y + 36 + index * 57, width);
    }

    const actions = items.filter((item) => item.kind === "action");
    const actionY = y + 36 + fields.length * 57 + 2;
    const gap = 16;
    const actionWidth = actions.length > 1
      ? (width - gap) / 2
      : clamp(Math.round(width * 0.36), 250, 340);
    for (const [index, action] of actions.entries()) {
      const actionX = actions.length > 1 ? x + index * (actionWidth + gap) : x;
      await this.drawButton(action, actionX, actionY, actionWidth, 42);
    }

    const previewX = actions.length > 1 ? x : x + actionWidth + 24;
    const previewY = actions.length > 1 ? actionY + 56 : actionY + 13;
    const previewWidth = actions.length > 1 ? width : width - actionWidth - 24;
    this.previewMaximumLength = Math.max(24, Math.floor(previewWidth / 8));
    this.previewNode = await this.text(
      previewX,
      previewY,
      truncate(preview, this.previewMaximumLength),
      { size: 13, color: this.colors.muted },
    );
  }

  workflowPreview(tab) {
    if (tab === "repository") {
      if (this.repository.mode === "remote") {
        return this.t("preview.remoteCreate", { provider: providerLabel(this.repository.provider) });
      }
      return this.t("preview.localCreate", {
        transport: this.t(`transport.${this.repository.transport}`),
      });
    }
    return this.t("preview.publish", { transport: this.t(`transport.${this.publish.transport}`) });
  }

  async drawLicense(x, y, width) {
    await this.text(x, y, this.t("license.intro"), {
      size: 16,
      color: this.colors.muted,
    });

    const fields = this.getFocusItems().filter((item) => item.kind !== "action");
    for (const [index, field] of fields.entries()) {
      await this.drawField(field, x, y + 36 + index * 57, width);
    }

    const action = this.getFocusItems().find((item) => item.id === "license.generate");
    const actionY = y + 36 + fields.length * 57 + 2;
    const actionWidth = clamp(Math.round(width * 0.36), 250, 330);
    await this.drawButton(action, x, actionY, actionWidth, 42);
    await this.text(x + actionWidth + 20, actionY + 13, this.t("license.available"), {
      size: 13,
      color: this.colors.muted,
    });
  }

  async drawAccounts(x, y, width) {
    await this.text(x, y, this.t("account.intro"), {
      size: 15,
      color: this.colors.muted,
    });
    await this.text(x, y + 28, this.t("account.privacy"), {
      size: 15,
      color: this.colors.warning,
    });

    const presentation = this.getAccountStatePresentation();
    const maximumLength = Math.max(28, Math.floor(width / 8));
    const state = await this.text(x, y + 52, truncate(presentation.message, maximumLength), {
      ...accountStateTextStyle(presentation.tone, this.colors),
    });
    this.accountStateView = { node: state, maximumLength };

    const items = this.getFocusItems();
    const fields = items.filter((item) => item.kind !== "action");
    for (const [index, field] of fields.entries()) {
      await this.drawField(field, x, y + 82 + index * 57, width);
    }

    const actions = items.filter((item) => item.kind === "action");
    const actionY = y + 82 + fields.length * 57 + 4;
    const gap = 16;
    const actionColumns = actions.length > 1 ? 2 : 1;
    const actionWidth = actionColumns === 2 ? (width - gap) / 2 : clamp(Math.round(width * 0.36), 250, 340);
    for (const [index, action] of actions.entries()) {
      const actionX = actionColumns === 2 ? x + (index % actionColumns) * (actionWidth + gap) : x;
      const row = Math.floor(index / actionColumns);
      await this.drawButton(action, actionX, actionY + row * 58, actionWidth, 46);
    }

    if (this.accounts.provider === "github" || this.accounts.provider === "gitlab") {
      const login = buildSshLoginCommand(this.accounts.provider, (key, values) => this.t(key, values));
      const actionRows = Math.ceil(actions.length / actionColumns);
      const commandMaximumLength = Math.max(28, Math.floor(width / 8));
      await this.text(x, actionY + actionRows * 58 + 10, truncate(formatCommand(login.command, login.args), commandMaximumLength), {
        size: 14,
        color: this.colors.muted,
      });
    }
  }

  async drawSettings(x, y, width) {
    await this.text(x, y, this.t("settings.intro"), {
      size: 16,
      color: this.colors.muted,
    });

    const fields = this.getFocusItems();
    for (const [index, field] of fields.entries()) {
      await this.drawField(field, x, y + 40 + index * 57, width);
    }
  }

  async drawField(item, x, y, width) {
    const rawDisplayValue = item.kind === "select" ? item.getLabel() : item.get();
    const displayValue = item.sensitive ? maskFieldValue(rawDisplayValue) : rawDisplayValue;
    const value = displayValue.length === 0 ? item.placeholder : displayValue;
    const fieldY = y + 20;
    const fieldHeight = 34;
    const maximumLength = Math.max(16, Math.floor((width - 50) / 8));
    await this.text(x, y, item.label, { size: 14, color: this.colors.muted });
    const background = await this.rectangle(
      x,
      fieldY,
      width,
      fieldHeight,
      this.focusId === item.id ? this.colors.fieldFocused : this.colors.field,
      true,
    );
    const valueNode = await this.text(
      x + 12,
      y + 29,
      truncate(value, maximumLength),
      fieldValueStyle(displayValue.length === 0, this.colors),
    );
    let arrow = null;

    if (item.kind === "select") {
      arrow = await this.text(x + width - 30, y + 29, this.openSelectId === item.id ? "▴" : "▾", {
        size: 16,
        color: this.colors.text,
      });
      this.selectLayouts.push({ item, x, y: fieldY, width, height: fieldHeight });
    }

    this.fieldViews.set(item.id, { item, background, value: valueNode, arrow, maximumLength });
    this.registerHitBox(
      {
        x,
        y: fieldY,
        width,
        height: fieldHeight,
        activate: async () => {
          await this.setFocus(item.id);
          if (item.kind === "select") {
            await this.toggleSelectMenu(item.id);
          } else {
            await this.closeSelectMenu();
          }
        },
      },
      "content",
    );
  }

  async updateFieldVisual(fieldId) {
    const view = this.fieldViews.get(fieldId);
    if (view === undefined) {
      return;
    }

    const rawDisplayValue = view.item.kind === "select" ? view.item.getLabel() : view.item.get();
    const displayValue = view.item.sensitive ? maskFieldValue(rawDisplayValue) : rawDisplayValue;
    const value = displayValue.length === 0 ? view.item.placeholder : displayValue;
    await this.updateNode(view.background, {
      visual: {
        kind: "rectangle",
        color: this.focusId === fieldId ? this.colors.fieldFocused : this.colors.field,
      },
    });
    await this.updateNode(view.value, {
      text: truncate(value, view.maximumLength),
      textStyle: fieldValueStyle(displayValue.length === 0, this.colors),
    });

    if (view.arrow !== null) {
      await this.updateNode(view.arrow, {
        text: this.openSelectId === fieldId ? "▴" : "▾",
        textStyle: { size: 16, color: this.colors.text },
      });
    }
  }

  async drawButton(item, x, y, width, height) {
    const visuals = await this.createRoundedVisuals(width, height, {
      normal: this.colors.button,
      focused: this.colors.buttonFocused,
      pressed: this.colors.buttonPressed,
    });
    const background = await this.roundedRectangle(
      x,
      y,
      width,
      height,
      visuals[this.getButtonVisualState(item.id)],
      true,
    );
    await this.text(centeredTextX(x, width, item.label, 15), y + Math.max(11, Math.round((height - 16) / 2)), item.label, {
      size: 15,
      weight: "bold",
      color: this.colors.text,
    });
    this.buttonViews.set(item.id, { background, visuals });
    const hitBox = {
      x,
      y,
      width,
      height,
      buttonId: item.id,
      activate: async () => {
        await this.setFocus(item.id);
        await this.closeSelectMenu();
        await item.activate();
      },
    };
    this.registerHitBox(hitBox, "content");
    this.buttonHitBoxes.push(hitBox);
  }

  async updateButtonVisual(buttonId) {
    const view = this.buttonViews.get(buttonId);
    if (view === undefined) {
      return;
    }

    await this.updateNode(view.background, {
      visual: view.visuals[this.getButtonVisualState(buttonId)],
    });
  }

  getButtonVisualState(buttonId) {
    if (this.pressedButtonId === buttonId) {
      return "pressed";
    }
    return this.focusId === buttonId ? "focused" : "normal";
  }

  async updateControlVisual(controlId) {
    await this.updateFieldVisual(controlId);
    await this.updateButtonVisual(controlId);
  }

  async toggleSelectMenu(selectId) {
    if (this.openSelectId === selectId) {
      await this.closeSelectMenu();
      return;
    }

    await this.closeSelectMenu();
    this.openSelectId = selectId;
    await this.updateFieldVisual(selectId);
    await this.drawOpenSelectMenu();
  }

  async closeSelectMenu() {
    const previousSelectId = this.openSelectId;
    this.openSelectId = null;
    await this.removeMenuRoot();

    if (previousSelectId !== null) {
      await this.updateFieldVisual(previousSelectId);
    }
  }

  async rebuildOpenSelectMenu() {
    if (this.openSelectId === null) {
      return;
    }

    await this.removeMenuRoot();
    await this.drawOpenSelectMenu();
  }

  async drawOpenSelectMenu() {
    if (this.openSelectId === null || this.root === null) {
      return;
    }

    const layout = this.selectLayouts.find((candidate) => candidate.item.id === this.openSelectId);
    if (layout === undefined) {
      this.openSelectId = null;
      return;
    }

    await this.removeMenuRoot();
    this.menuRoot = await this.createChildRoot(100);

    const optionHeight = 34;
    const menuHeight = layout.item.options.length * optionHeight + 8;
    const belowY = layout.y + layout.height + 4;
    const appHeight = (this.layout ?? this.getLayout()).appHeight;
    const menuY = belowY + menuHeight <= appHeight - 12
      ? belowY
      : Math.max(12, layout.y - menuHeight - 4);

    await this.withDrawRoot(this.menuRoot, async () => {
      await this.rectangle(layout.x, menuY, layout.width, menuHeight, this.colors.menu, true);
      for (const [index, option] of layout.item.options.entries()) {
        const optionY = menuY + 4 + index * optionHeight;
        await this.rectangle(
          layout.x + 4,
          optionY,
          layout.width - 8,
          optionHeight - 2,
          option.id === layout.item.get() ? this.colors.menuOptionSelected : this.colors.menuOption,
          true,
        );
        await this.text(layout.x + 14, optionY + 8, option.label, {
          size: 15,
          color: this.colors.text,
        });
      }
    });

    this.registerMenuHitBox({
      x: layout.x,
      y: menuY,
      width: layout.width,
      height: menuHeight,
      activate: async () => undefined,
    });

    for (const [index, option] of layout.item.options.entries()) {
      const optionY = menuY + 4 + index * optionHeight;
      this.registerMenuHitBox({
        x: layout.x + 4,
        y: optionY,
        width: layout.width - 8,
        height: optionHeight - 2,
        activate: async () => {
          layout.item.set(option.id);
          if (await layout.item.onChange?.()) {
            return;
          }
          await this.setFocus(layout.item.id);
          await this.closeSelectMenu();
          await this.updateRepositoryPreview();
        },
      });
    }
  }

  async removeMenuRoot() {
    await this.removeNode(this.menuRoot);
    this.menuRoot = null;
    this.removeTrackedHitBoxes(this.menuHitBoxes);
    this.menuHitBoxes = [];
  }

  async rebuildScrollbars(metrics) {
    await this.removeNode(this.chromeRoot);
    this.chromeRoot = null;
    this.viewportHitBoxes = [];
    this.scrollViews = {
      verticalThumb: null,
      horizontalThumb: null,
      verticalThumbHitBox: null,
      horizontalThumbHitBox: null,
    };
    this.chromeMetrics = metrics;
    this.scrollDrag = null;

    if (!metrics.showVertical && !metrics.showHorizontal) {
      return;
    }

    const chrome = await this.client.createNode(
      {
        kind: "empty",
        properties: {
          x: 0,
          y: 0,
          width: metrics.viewportWidth,
          height: metrics.viewportHeight,
          clipChildren: false,
          inputPassthrough: true,
        },
      },
      { layer: "overlay" },
    );
    this.chromeRoot = chrome.node;

    if (metrics.showVertical) {
      await this.drawVerticalScrollbar(metrics);
    }
    if (metrics.showHorizontal) {
      await this.drawHorizontalScrollbar(metrics);
    }
  }

  async drawVerticalScrollbar(metrics) {
    const x = metrics.contentViewportWidth;
    const height = metrics.contentViewportHeight;
    const thumbHeight = scrollbarThumbLength(height, metrics.appHeight);
    const thumbY = scrollbarThumbOffset(this.scroll.y, metrics.maxY, height, thumbHeight);
    await this.chromeRectangle(x, 0, SCROLLBAR_SIZE, height, this.colors.scrollTrack, true);
    this.scrollViews.verticalThumb = await this.chromeRectangle(
      x + 2,
      thumbY,
      SCROLLBAR_SIZE - 4,
      thumbHeight,
      this.colors.scrollThumb,
      true,
    );
    this.viewportHitBoxes.push({
      x,
      y: 0,
      width: SCROLLBAR_SIZE,
      height,
      activate: async (position) => {
        await this.setScrollPosition(
          {
            ...this.scroll,
            y: scrollbarProgress(position.y, height, thumbHeight) * metrics.maxY,
          },
          metrics,
          "vertical",
        );
      },
    });
    const thumbHitBox = {
      x: x + 2,
      y: thumbY,
      width: SCROLLBAR_SIZE - 4,
      height: thumbHeight,
      activate: async (position) => {
        const currentHitBox = this.scrollViews.verticalThumbHitBox;
        await this.startScrollbarDrag(
          "vertical",
          position,
          currentHitBox?.y ?? thumbY,
          currentHitBox?.height ?? thumbHeight,
        );
      },
    };
    this.scrollViews.verticalThumbHitBox = thumbHitBox;
    this.viewportHitBoxes.push(thumbHitBox);
  }

  async drawHorizontalScrollbar(metrics) {
    const width = metrics.contentViewportWidth;
    const y = metrics.contentViewportHeight;
    const thumbWidth = scrollbarThumbLength(width, metrics.appWidth);
    const thumbX = scrollbarThumbOffset(this.scroll.x, metrics.maxX, width, thumbWidth);
    await this.chromeRectangle(0, y, width, SCROLLBAR_SIZE, this.colors.scrollTrack, true);
    this.scrollViews.horizontalThumb = await this.chromeRectangle(
      thumbX,
      y + 2,
      thumbWidth,
      SCROLLBAR_SIZE - 4,
      this.colors.scrollThumb,
      true,
    );
    this.viewportHitBoxes.push({
      x: 0,
      y,
      width,
      height: SCROLLBAR_SIZE,
      activate: async (position) => {
        await this.setScrollPosition(
          {
            ...this.scroll,
            x: scrollbarProgress(position.x, width, thumbWidth) * metrics.maxX,
          },
          metrics,
          "horizontal",
        );
      },
    });
    const thumbHitBox = {
      x: thumbX,
      y: y + 2,
      width: thumbWidth,
      height: SCROLLBAR_SIZE - 4,
      activate: async (position) => {
        const currentHitBox = this.scrollViews.horizontalThumbHitBox;
        await this.startScrollbarDrag(
          "horizontal",
          position,
          currentHitBox?.x ?? thumbX,
          currentHitBox?.width ?? thumbWidth,
        );
      },
    };
    this.scrollViews.horizontalThumbHitBox = thumbHitBox;
    this.viewportHitBoxes.push(thumbHitBox);
  }

  async startScrollbarDrag(axis, position, thumbStart, thumbLength) {
    await this.endScrollDrag();
    this.scrollTarget = { ...this.scroll };
    const pointerOffset = axis === "vertical" ? position.y : position.x;
    this.scrollDrag = {
      axis,
      grabOffset: clamp(pointerOffset - thumbStart, 0, thumbLength),
    };
    await this.updateScrollThumbAppearance(axis, true);
  }

  async dragScrollbarTo(position) {
    const drag = this.scrollDrag;
    if (drag === null) {
      return;
    }

    const metrics = this.getScrollMetrics();
    if (drag.axis === "vertical") {
      if (!metrics.showVertical) {
        await this.endScrollDrag();
        return;
      }

      const thumbLength = scrollbarThumbLength(metrics.contentViewportHeight, metrics.appHeight);
      const nextPosition = scrollbarDragProgress(
        position.y,
        drag.grabOffset,
        metrics.contentViewportHeight,
        thumbLength,
      ) * metrics.maxY;
      await this.setScrollPosition(
        { ...this.scroll, y: nextPosition },
        metrics,
        "vertical",
      );
    } else {
      if (!metrics.showHorizontal) {
        await this.endScrollDrag();
        return;
      }

      const thumbLength = scrollbarThumbLength(metrics.contentViewportWidth, metrics.appWidth);
      const nextPosition = scrollbarDragProgress(
        position.x,
        drag.grabOffset,
        metrics.contentViewportWidth,
        thumbLength,
      ) * metrics.maxX;
      await this.setScrollPosition(
        { ...this.scroll, x: nextPosition },
        metrics,
        "horizontal",
      );
    }
  }

  async setScrollPosition(next, metrics, changedAxis = null) {
    const position = {
      x: clamp(next.x, 0, metrics.maxX),
      y: clamp(next.y, 0, metrics.maxY),
    };
    if (position.x === this.scroll.x && position.y === this.scroll.y) {
      return;
    }

    this.scroll = position;
    this.scrollTarget = { ...position };
    await this.updateScrollPosition(metrics, changedAxis);
  }

  async endScrollDrag() {
    if (this.scrollDrag === null) {
      return;
    }

    const { axis } = this.scrollDrag;
    if (this.scroll.x !== this.scrollTarget.x || this.scroll.y !== this.scrollTarget.y) {
      this.scroll = { ...this.scrollTarget };
      await this.updateScrollPosition(this.getScrollMetrics(), axis);
    }
    this.scrollDrag = null;
    await this.updateScrollThumbAppearance(axis, false);
  }

  async updateScrollThumbAppearance(axis, active) {
    const node = axis === "vertical"
      ? this.scrollViews.verticalThumb
      : this.scrollViews.horizontalThumb;
    await this.updateNode(node, {
      visual: {
        kind: "rectangle",
        color: active ? this.colors.scrollThumbActive : this.colors.scrollThumb,
      },
    });
  }

  async updateScrollPosition(metrics, changedAxis = null) {
    await this.updateNode(this.root, {
      properties: {
        x: scrollTranslation(this.scroll.x),
        y: scrollTranslation(this.scroll.y),
      },
    });
    await this.updateScrollbarThumbs(metrics, changedAxis);
  }

  async updateScrollbarThumbs(metrics, changedAxis = null) {
    if (
      this.chromeMetrics === null ||
      this.chromeMetrics.showVertical !== metrics.showVertical ||
      this.chromeMetrics.showHorizontal !== metrics.showHorizontal ||
      this.chromeMetrics.contentViewportWidth !== metrics.contentViewportWidth ||
      this.chromeMetrics.contentViewportHeight !== metrics.contentViewportHeight
    ) {
      return;
    }

    if (
      (changedAxis === null || changedAxis === "vertical") &&
      metrics.showVertical &&
      this.scrollViews.verticalThumb !== null
    ) {
      const thumbHeight = scrollbarThumbLength(metrics.contentViewportHeight, metrics.appHeight);
      const thumbY = scrollbarThumbOffset(
        this.scroll.y,
        metrics.maxY,
        metrics.contentViewportHeight,
        thumbHeight,
      );
      await this.updateNode(this.scrollViews.verticalThumb, {
        properties: {
          y: thumbY,
        },
      });
      if (this.scrollViews.verticalThumbHitBox !== null) {
        this.scrollViews.verticalThumbHitBox.y = thumbY;
        this.scrollViews.verticalThumbHitBox.height = thumbHeight;
      }
    }

    if (
      (changedAxis === null || changedAxis === "horizontal") &&
      metrics.showHorizontal &&
      this.scrollViews.horizontalThumb !== null
    ) {
      const thumbWidth = scrollbarThumbLength(metrics.contentViewportWidth, metrics.appWidth);
      const thumbX = scrollbarThumbOffset(
        this.scroll.x,
        metrics.maxX,
        metrics.contentViewportWidth,
        thumbWidth,
      );
      await this.updateNode(this.scrollViews.horizontalThumb, {
        properties: {
          x: thumbX,
        },
      });
      if (this.scrollViews.horizontalThumbHitBox !== null) {
        this.scrollViews.horizontalThumbHitBox.x = thumbX;
        this.scrollViews.horizontalThumbHitBox.width = thumbWidth;
      }
    }
  }

  async drawStatus(x, y, width) {
    const maximumLength = Math.max(36, Math.floor((width - 28) / 8));
    await this.rectangle(x, y, width, 70, this.colors.field, false);
    const message = await this.text(
      x + 14,
      y + 12,
      truncateLines(this.status.message, 2, maximumLength),
      statusTextStyle(this.status.tone, this.colors),
    );
    await this.text(x + 14, y + 48, this.t("keyboard.help"), {
      size: 12,
      color: this.colors.muted,
    });
    this.statusView = { message, maximumLength };
  }

  async refreshStatus() {
    if (this.statusView === null) {
      return;
    }

    await this.updateNode(this.statusView.message, {
      text: truncateLines(this.status.message, 2, this.statusView.maximumLength),
      textStyle: statusTextStyle(this.status.tone, this.colors),
    });
  }

  async updateRepositoryPreview() {
    if ((this.activeTab !== "repository" && this.activeTab !== "publish") || this.previewNode === null) {
      return;
    }

    const tab = this.activeTab;
    await this.updateNode(this.previewNode, {
      text: truncate(this.workflowPreview(tab), this.previewMaximumLength),
      textStyle: { size: 13, color: this.colors.muted },
    });
  }

  async createRepository() {
    const form = this.repository;
    if (!(await this.validateWorkflowForm(form, form.mode === "local"))) {
      return;
    }

    try {
      if (form.mode === "remote") {
        await this.setWorkingStatus(this.t("status.creatingRemote", { provider: providerLabel(form.provider) }));
        const remote = await this.operations.createRemoteRepository(form, this.getActiveAccount(form.provider), {
          translate: (key, values) => this.t(key, values),
        });
        this.setStatus(this.t("status.repositoryCreated", { target: remoteTarget(remote) }), "success");
        await this.refreshStatus();
        return;
      }

      await this.setWorkingStatus(this.t("status.preparingProject"));
      const prepared = await this.operations.prepareLocalProject(
        this.localPreparationOptions(form, form.defaultBranch),
        { translate: (key, values) => this.t(key, values) },
      );
      await this.setWorkingStatus(this.t("status.creatingRemote", { provider: providerLabel(form.provider) }));
      const remote = await this.operations.createRemoteRepository(
        { ...form, defaultBranch: prepared.repository.branch || form.defaultBranch },
        this.getActiveAccount(form.provider),
        { translate: (key, values) => this.t(key, values) },
      );
      await this.setWorkingStatus(this.t("status.publishingProject"));
      const pushed = await this.operations.connectAndPushRepository(
        {
          directory: prepared.directory,
          remoteName: "origin",
          remoteUrl: getRemoteUrl(remote, form.transport),
          branch: prepared.repository.branch || form.defaultBranch,
          replaceRemote: false,
        },
        { translate: (key, values) => this.t(key, values) },
      );
      this.setStatus(this.t("status.repositoryPublished", {
        directory: pushed.directory,
        target: remoteTarget(remote),
        branch: pushed.branch,
      }), "success");
    } catch (error) {
      this.setStatus(errorMessage(error), "error");
    }
    await this.refreshStatus();
  }

  async publishProject() {
    const form = this.publish;
    if (!(await this.validateWorkflowForm(form, true))) {
      return;
    }

    try {
      await this.setWorkingStatus(this.t("status.preparingProject"));
      const prepared = await this.operations.prepareLocalProject(
        this.localPreparationOptions(form, form.branch),
        { translate: (key, values) => this.t(key, values) },
      );
      const branch = prepared.repository.branch || form.branch || "main";
      await this.setWorkingStatus(this.t("status.creatingRemote", { provider: providerLabel(form.provider) }));
      const remote = await this.operations.createRemoteRepository(
        { ...form, defaultBranch: branch },
        this.getActiveAccount(form.provider),
        { translate: (key, values) => this.t(key, values) },
      );
      await this.setWorkingStatus(this.t("status.publishingProject"));
      const pushed = await this.operations.connectAndPushRepository(
        {
          directory: prepared.directory,
          remoteName: form.remoteName,
          remoteUrl: getRemoteUrl(remote, form.transport),
          branch,
          replaceRemote: form.replaceRemote === "yes",
        },
        { translate: (key, values) => this.t(key, values) },
      );
      this.setStatus(this.t("status.repositoryPublished", {
        directory: pushed.directory,
        target: remoteTarget(remote),
        branch: pushed.branch,
      }), "success");
    } catch (error) {
      this.setStatus(errorMessage(error), "error");
    }
    await this.refreshStatus();
  }

  async inspectPublishProject() {
    const directory = String(this.publish.directory || "").trim();
    if (directory.length === 0) {
      this.setStatus(this.t("error.directoryRequired"), "error");
      await this.refreshStatus();
      return;
    }
    if (!(await this.requireGit())) {
      return;
    }
    try {
      const repository = await this.operations.inspectLocalRepository(directory);
      const summary = this.operations.describeLocalRepository(
        repository,
        (key, values) => this.t(key, values),
      );
      this.setStatus(this.t("status.projectInspected", { summary }), "muted");
    } catch (error) {
      this.setStatus(errorMessage(error), "error");
    }
    await this.refreshStatus();
  }

  async verifyAccountConnection() {
    const provider = this.accounts.provider;
    try {
      await this.setWorkingStatus(this.t("status.running", { command: providerLabel(provider) }));
      const result = await this.operations.checkProviderConnection(
        provider,
        this.getActiveAccount(provider),
        { translate: (key, values) => this.t(key, values) },
      );
      this.setAccountState(provider, "connected", result.message);
      this.setStatus(this.t("status.connectionVerifiedAs", {
        provider: providerLabel(provider),
        account: result.message,
      }), "success");
    } catch (error) {
      this.setAccountState(provider, "error");
      this.setStatus(errorMessage(error), "error");
    }
    await this.refreshAccountState();
    await this.refreshStatus();
  }

  async clearSessionToken() {
    const provider = this.accounts.provider;
    const account = this.getActiveAccount(provider);
    if (!("token" in account)) {
      return;
    }

    account.token = "";
    this.setAccountState(provider, "unknown");
    this.setStatus(this.t("status.sessionTokenCleared", { provider: providerLabel(provider) }), "muted");
    await this.updateFieldVisual(`accounts.${provider}.token`);
    await this.refreshAccountState();
    await this.refreshStatus();
  }

  async validateWorkflowForm(form, needsLocalProject) {
    const errors = validateRepositoryForm(form, (key, values) => this.t(key, values));
    if (needsLocalProject && String(form.directory || "").trim().length === 0) {
      errors.push(this.t("error.directoryRequired"));
    }
    if (errors.length > 0) {
      this.setStatus(errors.join(" "), "error");
      await this.refreshStatus();
      return false;
    }
    if (needsLocalProject && !(await this.requireGit())) {
      return false;
    }
    return true;
  }

  async requireGit() {
    if (await this.operations.isGitAvailable()) {
      return true;
    }
    this.setStatus(this.t("status.gitUnavailable"), "error");
    await this.refreshStatus();
    return false;
  }

  localPreparationOptions(form, branch) {
    return {
      directory: form.directory,
      projectName: form.name,
      initializeIfNeeded: true,
      readme: form.readme === "yes",
      gitignoreTemplate: form.gitignoreTemplate,
      licenseId: form.licenseId,
      licenseYear: form.licenseYear,
      licenseHolder: form.licenseHolder,
      commitChanges: form.commitChanges === "yes",
      branch,
    };
  }

  async setWorkingStatus(message) {
    this.setStatus(message, "warning");
    await this.refreshStatus();
  }

  async generateLicense() {
    try {
      const target = await writeLicenseFile(this.license, (key, values) => this.t(key, values));
      this.setStatus(this.t("status.licenseCreated", { target }), "success");
    } catch (error) {
      this.setStatus(errorMessage(error), "error");
    }
    await this.refreshStatus();
  }

  async startSshLogin(provider) {
    const operation = buildSshLoginCommand(provider, (key, values) => this.t(key, values));
    const setupOperation = buildGitCredentialSetupCommand(provider, (key, values) => this.t(key, values));
    if (!(await this.operations.commandExists(operation.command))) {
      this.setStatus(this.t("status.commandUnavailable", { command: operation.command }), "error");
      await this.refreshStatus();
      return;
    }

    this.sceneSuspended = true;
    await this.clearScene();
    console.log(`foregit: complete authentication with ${formatCommand(operation.command, operation.args)}`);

    let result;
    let interactionError = null;
    try {
      result = await this.operations.runInteractive(operation.command, operation.args);
    } catch (error) {
      interactionError = error;
    } finally {
      this.sceneSuspended = false;
    }

    if (interactionError !== null) {
      this.setAccountState(provider, "error");
      this.setStatus(errorMessage(interactionError), "error");
      await this.queueRender();
      return;
    }

    if (result.code === 0) {
      this.setAccountState(provider, "connected");
      if (setupOperation !== null) {
        const setup = await this.operations.runCaptured(setupOperation.command, setupOperation.args);
        if (setup.code !== 0) {
          this.setStatus(
            this.t("status.systemLoginHelperFailed", {
              provider: providerLabel(provider),
              error: commandFailureMessage(setup, (key, values) => this.t(key, values)),
            }),
            "warning",
          );
          await this.queueRender();
          return;
        }
      }
      this.setStatus(this.t("status.systemLoginCompleted", { provider: providerLabel(provider) }), "success");
    } else {
      this.setAccountState(provider, "error");
      this.setStatus(commandFailureMessage(result, (key, values) => this.t(key, values)), "error");
    }
    await this.queueRender();
  }

  async logoutSystemAccount(provider) {
    const operation = buildLogoutCommand(provider, (key, values) => this.t(key, values));
    if (!(await this.operations.commandExists(operation.command))) {
      this.setStatus(this.t("status.commandUnavailable", { command: operation.command }), "error");
      await this.refreshStatus();
      return;
    }

    this.sceneSuspended = true;
    await this.clearScene();
    console.log(`foregit: complete sign-out with ${formatCommand(operation.command, operation.args)}`);

    let result;
    let interactionError = null;
    try {
      result = await this.operations.runInteractive(operation.command, operation.args);
    } catch (error) {
      interactionError = error;
    } finally {
      this.sceneSuspended = false;
    }

    if (interactionError !== null) {
      this.setAccountState(provider, "error");
      this.setStatus(errorMessage(interactionError), "error");
      await this.queueRender();
      return;
    }

    if (result.code === 0) {
      this.setAccountState(provider, "disconnected");
      this.setStatus(this.t("status.systemLogoutCompleted", { provider: providerLabel(provider) }), "success");
    } else {
      this.setAccountState(provider, "error");
      this.setStatus(commandFailureMessage(result, (key, values) => this.t(key, values)), "error");
    }
    await this.queueRender();
  }

  async checkAuthStatus(provider) {
    const operation = buildAuthStatusCommand(provider, (key, values) => this.t(key, values));
    if (!(await this.operations.commandExists(operation.command))) {
      this.setStatus(this.t("status.commandUnavailable", { command: operation.command }), "error");
      await this.refreshStatus();
      return;
    }

    await this.setWorkingStatus(this.t("status.running", { command: formatCommand(operation.command, operation.args) }));
    const result = await this.operations.runCaptured(operation.command, operation.args);
    if (result.code === 0) {
      const output = commandOutput(result);
      this.setAccountState(provider, "connected", output);
      this.setStatus(
        output.length === 0
          ? this.t("status.authenticated", { provider: providerLabel(provider) })
          : `${this.t("status.authenticated", { provider: providerLabel(provider) })}\n${output}`,
        "success",
      );
    } else {
      this.setAccountState(provider, "disconnected");
      this.setStatus(
        `${this.t("status.notAuthenticated", { provider: providerLabel(provider) })}\n${commandFailureMessage(result, (key, values) => this.t(key, values))}`,
        "error",
      );
    }
    await this.refreshAccountState();
    await this.refreshStatus();
  }

  async runCapturedOperation(operation, successMessage, failureMessage = null) {
    if (!(await this.operations.commandExists(operation.command))) {
      this.setStatus(this.t("status.commandUnavailable", { command: operation.command }), "error");
      await this.refreshStatus();
      return;
    }

    this.setStatus(this.t("status.running", { command: formatCommand(operation.command, operation.args) }), "warning");
    await this.refreshStatus();
    const result = await this.operations.runCaptured(operation.command, operation.args);

    if (result.code === 0) {
      const output = commandOutput(result);
      this.setStatus(output.length === 0 ? successMessage : `${successMessage}\\n${output}`, "success");
    } else {
      this.setStatus(failureMessage ?? commandFailureMessage(result, (key, values) => this.t(key, values)), "error");
    }
    await this.refreshStatus();
  }

  setStatus(message, tone) {
    this.status = { message, tone };
  }

  registerHitBox(hitBox, scope) {
    this.hitBoxes.push(hitBox);
    if (scope === "content") {
      this.contentHitBoxes.push(hitBox);
    }
  }

  registerMenuHitBox(hitBox) {
    this.hitBoxes.push(hitBox);
    this.menuHitBoxes.push(hitBox);
  }

  removeTrackedHitBoxes(hitBoxes) {
    if (hitBoxes.length === 0) {
      return;
    }
    const removed = new Set(hitBoxes);
    this.hitBoxes = this.hitBoxes.filter((hitBox) => !removed.has(hitBox));
  }

  async clearScene() {
    this.hitBoxes = [];
    this.contentHitBoxes = [];
    this.menuHitBoxes = [];
    this.viewportHitBoxes = [];
    this.selectLayouts = [];
    this.fieldViews.clear();
    this.buttonViews.clear();
    this.buttonHitBoxes = [];
    this.tabViews.clear();
    this.statusView = null;
    this.accountStateView = null;
    this.previewNode = null;
    this.previewMaximumLength = 92;
    this.pressedButtonId = null;
    this.scrollViews = {
      verticalThumb: null,
      horizontalThumb: null,
      verticalThumbHitBox: null,
      horizontalThumbHitBox: null,
    };
    this.chromeMetrics = null;
    this.drawRoot = null;

    const nodes = [this.chromeRoot, this.root, this.backdropRoot].filter((node) => node !== null);
    this.chromeRoot = null;
    this.menuRoot = null;
    this.statusRoot = null;
    this.contentRoot = null;
    this.tabsRoot = null;
    this.root = null;
    this.backdropRoot = null;

    for (const node of nodes) {
      await this.removeNode(node);
    }

    const images = [...this.roundedImageCache.values()];
    this.roundedImageCache.clear();
    for (const image of images) {
      await this.removeImage(image);
    }
  }

  async updateNode(node, changes) {
    if (node === null || node === undefined || typeof this.client.setNode !== "function") {
      return;
    }
    await this.client.setNode(node, changes);
  }

  async removeNode(node) {
    if (node === null || node === undefined || typeof this.client.removeNode !== "function") {
      return;
    }
    try {
      await this.client.removeNode(node);
    } catch {
    }
  }

  async removeImage(image) {
    if (image === null || image === undefined || typeof this.client.removeImage !== "function") {
      return;
    }
    try {
      await this.client.removeImage(image);
    } catch {
    }
  }

  async rectangle(x, y, width, height, color, interactive) {
    const node = await this.client.createNode(
      {
        kind: "rectangle",
        properties: {
          x,
          y,
          width,
          height,
          inputPassthrough: !interactive,
        },
        color,
      },
      { parent: this.drawRoot ?? this.root },
    );
    return node.node;
  }

  async createRoundedVisuals(width, height, colors) {
    const visuals = {};
    for (const [name, color] of Object.entries(colors)) {
      visuals[name] = await this.roundedVisual(width, height, color);
    }
    return visuals;
  }

  async roundedVisual(width, height, color) {
    if (typeof this.client.uploadImage !== "function") {
      return { kind: "rectangle", color };
    }

    const imageWidth = Math.max(1, Math.round(width));
    const imageHeight = Math.max(1, Math.round(height));
    const radius = Math.min(BUTTON_RADIUS, Math.floor(Math.min(imageWidth, imageHeight) / 2));
    const key = `${imageWidth}x${imageHeight}:${radius}:${color.join(",")}`;
    let image = this.roundedImageCache.get(key);

    if (image === undefined) {
      image = await this.client.uploadImage({
        kind: "rgba8",
        width: imageWidth,
        height: imageHeight,
        pixels: roundedRectanglePixels(imageWidth, imageHeight, radius, color),
      });
      this.roundedImageCache.set(key, image);
    }

    return { kind: "image", image };
  }

  async roundedRectangle(x, y, width, height, visual, interactive) {
    const properties = {
      x,
      y,
      width,
      height,
      inputPassthrough: !interactive,
    };
    const definition = visual.kind === "image"
      ? { kind: "image", properties, image: visual.image }
      : { kind: "rectangle", properties, color: visual.color };
    const node = await this.client.createNode(definition, { parent: this.drawRoot ?? this.root });
    return node.node;
  }

  async chromeRectangle(x, y, width, height, color, interactive) {
    const node = await this.client.createNode(
      {
        kind: "rectangle",
        properties: {
          x,
          y,
          width,
          height,
          inputPassthrough: !interactive,
        },
        color,
      },
      { parent: this.chromeRoot },
    );
    return node.node;
  }

  async text(x, y, value, style) {
    const node = await this.client.createNode(
      {
        kind: "text",
        properties: { x, y, inputPassthrough: true },
        text: value,
        style,
      },
      { parent: this.drawRoot ?? this.root },
    );
    return node.node;
  }
}

function textItem(id, label, target, key, placeholder, { sensitive = false } = {}) {
  return {
    id,
    label,
    kind: "text",
    placeholder,
    sensitive,
    get: () => target[key],
    set: (value) => {
      target[key] = value;
    },
  };
}

function selectItem(id, label, target, key, options, onChange = null) {
  return {
    id,
    label,
    kind: "select",
    options,
    get: () => target[key],
    set: (value) => {
      target[key] = value;
    },
    getLabel: () => options.find((option) => option.id === target[key])?.label ?? target[key],
    cycle: (direction) => {
      const currentIndex = Math.max(0, options.findIndex((option) => option.id === target[key]));
      const nextIndex = (currentIndex + direction + options.length) % options.length;
      target[key] = options[nextIndex].id;
    },
    onChange,
  };
}

function actionItem(id, label, activate) {
  return { id, label, kind: "action", activate };
}

function tabLabelStyle(active, colors) {
  return {
    size: 15,
    weight: active ? "bold" : "normal",
    color: colors.text,
  };
}

function fieldValueStyle(placeholder, colors) {
  return {
    size: 15,
    color: placeholder ? colors.muted : colors.text,
  };
}

function maskFieldValue(value) {
  return "•".repeat(Math.min(String(value).length, 18));
}

function providerLabel(provider) {
  return getProvider(provider)?.label ?? String(provider);
}

function remoteTarget(remote) {
  return remote.webUrl || remote.sshUrl || remote.httpsUrl || `${remote.owner}/${remote.name}`;
}

function statusTextStyle(tone, colors) {
  return {
    size: 14,
    color: colors[tone] ?? colors.muted,
  };
}

function accountStateTextStyle(tone, colors) {
  return {
    size: 13,
    color: colors[tone] ?? colors.muted,
  };
}

function commandOutput(result) {
  return [result.stdout, result.stderr].filter(Boolean).join("\\n").trim();
}

function commandFailureMessage(result, translate = (key) => key) {
  const output = commandOutput(result);
  if (result.error !== null) {
    return translate("error.commandStart", { command: result.command, error: result.error.message });
  }
  return output.length > 0
    ? `${translate("error.commandExit", { command: result.command, code: result.code })}\\n${output}`
    : translate("error.commandExit", { command: result.command, code: result.code });
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

function compactText(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function isInside(position, bounds) {
  return (
    position.x >= bounds.x &&
    position.x <= bounds.x + bounds.width &&
    position.y >= bounds.y &&
    position.y <= bounds.y + bounds.height
  );
}

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value));
}

function centeredTextX(x, width, value, size) {
  const estimatedWidth = Array.from(value).length * size * 0.54;
  return Math.max(x + 12, x + (width - estimatedWidth) / 2);
}

function roundedRectanglePixels(width, height, radius, color) {
  const pixels = new Uint8Array(width * height * 4);
  const sampleOffsets = [0.25, 0.75];

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let coveredSamples = 0;
      for (const sampleY of sampleOffsets) {
        for (const sampleX of sampleOffsets) {
          if (isInsideRoundedRectangle(x + sampleX, y + sampleY, width, height, radius)) {
            coveredSamples += 1;
          }
        }
      }

      const offset = (y * width + x) * 4;
      pixels[offset] = color[0];
      pixels[offset + 1] = color[1];
      pixels[offset + 2] = color[2];
      pixels[offset + 3] = Math.round((color[3] * coveredSamples) / 4);
    }
  }

  return pixels;
}

function isInsideRoundedRectangle(x, y, width, height, radius) {
  const nearestX = clamp(x, radius, width - radius);
  const nearestY = clamp(y, radius, height - radius);
  const distanceX = x - nearestX;
  const distanceY = y - nearestY;
  return distanceX * distanceX + distanceY * distanceY <= radius * radius;
}

function scrollTranslation(position) {
  return position === 0 ? 0 : -position;
}

function scrollbarThumbLength(trackLength, contentLength) {
  return Math.min(trackLength, Math.max(28, Math.round((trackLength * trackLength) / contentLength)));
}

function scrollbarThumbOffset(position, maximumPosition, trackLength, thumbLength) {
  const travel = Math.max(0, trackLength - thumbLength);
  if (maximumPosition === 0 || travel === 0) {
    return 0;
  }
  return (position / maximumPosition) * travel;
}

function scrollbarProgress(pointerOffset, trackLength, thumbLength) {
  const travel = Math.max(0, trackLength - thumbLength);
  if (travel === 0) {
    return 0;
  }
  return clamp((pointerOffset - thumbLength / 2) / travel, 0, 1);
}

function scrollbarDragProgress(pointerOffset, grabOffset, trackLength, thumbLength) {
  const travel = Math.max(0, trackLength - thumbLength);
  if (travel === 0) {
    return 0;
  }
  return clamp((pointerOffset - grabOffset) / travel, 0, 1);
}

function truncate(value, maximumLength) {
  const characters = Array.from(value);
  return characters.length <= maximumLength
    ? value
    : `${characters.slice(0, Math.max(0, maximumLength - 1)).join("")}…`;
}

function truncateLines(value, maximumLines, maximumLength) {
  return truncate(value.split("\\n").slice(0, maximumLines).join("\\n"), maximumLength);
}
