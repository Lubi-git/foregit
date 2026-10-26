import { stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { commandExists, formatCommand, runCaptured, runInteractive } from "./commands.js";
import { chooseDirectory } from "./directory-picker.js";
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
import { SceneBatchWriter, resolveSceneNode } from "./scene-batch-writer.js";
import { getGitignoreOptions } from "./starter-files.js";
import { getTheme, getThemeOptions } from "./themes.js";

const TAB_IDS = Object.freeze(["repository", "publish", "accounts", "license", "settings"]);
const DIRECTORY_FIELD_IDS = new Set([
  "repository.directory",
  "publish.directory",
  "license.directory",
]);

const MIN_APP_WIDTH = 1120;
const MIN_APP_HEIGHT = 1020;
const CONTENT_MAX_WIDTH = 980;
const BACKDROP_EXTENT = 32_768;
const SCROLLBAR_SIZE = 16;
const SCROLL_LINE_STEP = 48;
const PANE_BOTTOM_GAP = 16;
const RESIZE_SETTLE_DELAY_MS = 150;
const BUTTON_RADIUS = 10;
const PANEL_INSET_RATIO = 0.014;
const PANEL_INSET_MIN = 14;
const PANEL_INSET_MAX = 18;
const BRAND_NAME = "Foregit";
const BRAND_INSET = 26;
const BRAND_ICON_SIZE = 64;
const BRAND_TITLE_GAP = 16;
const TEXT_SIZE_DELTA = 1;
const BRAND_TITLE_SIZE = 40;
const PAGE_TITLE_SIZE = 24 + TEXT_SIZE_DELTA;
const CONTROL_TEXT_SIZE = 15 + TEXT_SIZE_DELTA;
const BUTTON_TEXT_SIZE = 15 + TEXT_SIZE_DELTA;
const SECTION_TEXT_SIZE = 16 + TEXT_SIZE_DELTA;
const BODY_TEXT_SIZE = 13 + TEXT_SIZE_DELTA;
const LABEL_TEXT_SIZE = 14 + TEXT_SIZE_DELTA;
const CAPTION_TEXT_SIZE = 12 + TEXT_SIZE_DELTA;
const SELECT_ARROW_SIZE = 16 + TEXT_SIZE_DELTA;
const FIELD_ROW_HEIGHT = 65;
const FIELD_TOP_OFFSET = 22;
const FIELD_HEIGHT = 40;
const FIELD_CARET_WIDTH = 2;
const FIELD_PICKER_SIZE = 30;
const FIELD_PICKER_MARGIN = 5;
const ACTION_ROW_HEIGHT = 60;
const ACTION_BUTTON_HEIGHT = 47;
const PAGE_HEADER_HEIGHT = 86;
const STATUS_HEIGHT = 85;

export class ForegitApp {
  constructor(client, {
    settingsStore = { load: loadSettings, save: saveSettings },
    operations = {},
    brandingImage = null,
  } = {}) {
    this.client = client;
    this.brandingImage = brandingImage;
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
      chooseDirectory,
      resolveDroppedDirectory,
      ...operations,
    };
    this.preferences = { ...DEFAULT_SETTINGS };
    this.colors = getTheme(this.preferences.theme);
    this.backdropRoot = null;
    this.root = null;
    this.brandingRoot = null;
    this.sidebarViewportRoot = null;
    this.tabsRoot = null;
    this.contentViewportRoot = null;
    this.contentRoot = null;
    this.statusRoot = null;
    this.menuRoot = null;
    this.chromeRoot = null;
    this.drawRoot = null;
    this.sceneWriter = null;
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
    this.toolStateViews = new Map();
    this.previewView = null;
    this.previewMaximumLength = 92;
    this.scrollViews = {
      sidebarThumb: null,
      contentThumb: null,
      horizontalThumb: null,
      sidebarThumbHitBox: null,
      contentThumbHitBox: null,
      horizontalThumbHitBox: null,
    };
    this.externalDropTargets = [];
    this.externalDropHoverId = null;
    this.directoryPickerFieldId = null;
    this.chromeMetrics = null;
    this.paneMetrics = null;
    this.scrollDrag = null;
    this.pressedButtonId = null;
    this.roundedImageCache = new Map();
    this.layout = null;
    this.viewport = { width: 0, height: 0 };
    this.scroll = { x: 0, sidebarY: 0, contentY: 0 };
    this.scrollTarget = { x: 0, sidebarY: 0, contentY: 0 };
    this.lastPointerPosition = { x: 0, y: 0 };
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
    this.toolStates = {
      git: "unchecked",
      githubCli: "unchecked",
      gitlabCli: "unchecked",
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
    if (event.kind === "pointer_move") {
      this.lastPointerPosition = event.position;
      if (this.scrollDrag !== null) {
        await this.dragScrollbarTo(event.position);
      }
      return;
    }

    if (event.kind === "pointer_press" && event.button.kind === "primary") {
      this.lastPointerPosition = event.position;
      await this.pressButtonAt(event.position);
      return;
    }

    if (
      event.kind === "pointer_release" &&
      event.button.kind === "primary"
    ) {
      this.lastPointerPosition = event.position;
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
      (
        event.event.kind === "external_drop_enter" ||
        event.event.kind === "external_drop_over" ||
        event.event.kind === "external_drop_leave" ||
        event.event.kind === "external_drop"
      )
    ) {
      await this.handleExternalDropEvent(event.event);
      return;
    }

    if (
      event.kind === "scene" &&
      event.event.kind === "pointer_press" &&
      event.event.button.kind === "primary"
    ) {
      this.lastPointerPosition = event.event.position;
      await this.activateAt(event.event.position);
      return;
    }

    if (event.kind === "scroll") {
      this.lastPointerPosition = event.position;
      await this.handleScroll(event);
      return;
    }

    if (event.kind === "key" && event.state === "pressed") {
      await this.handleKey(event);
    }
  }

  async handleExternalDropEvent(event) {
    const target = this.findExternalDropTarget(event.target);

    if (event.kind === "external_drop_enter" || event.kind === "external_drop_over") {
      await this.setExternalDropHover(target?.item.id ?? null);
      return;
    }

    if (event.kind === "external_drop_leave") {
      if (target !== undefined && this.externalDropHoverId === target.item.id) {
        await this.setExternalDropHover(null);
      }
      return;
    }

    await this.setExternalDropHover(null);
    if (target === undefined) {
      return;
    }

    const directory = await this.operations.resolveDroppedDirectory(event.files);
    if (directory === null) {
      this.setStatus(this.t("error.dropDirectoryRequired"), "error");
      await this.refreshStatus();
      return;
    }

    await this.setFocus(target.item.id);
    target.item.set(directory);
    await this.updateFieldVisual(target.item.id);
    await this.refreshTextDependents(target.item.id);
    this.setStatus(this.t("status.directoryDropped", { directory }), "success");
    await this.refreshStatus();
  }

  findExternalDropTarget(node) {
    return this.externalDropTargets.find((target) => sameSceneNode(target.node, node));
  }

  async setExternalDropHover(fieldId) {
    if (this.externalDropHoverId === fieldId) {
      return;
    }

    const previousFieldId = this.externalDropHoverId;
    this.externalDropHoverId = fieldId;
    await this.updateFieldVisual(previousFieldId);
    await this.updateFieldVisual(fieldId);
  }

  async chooseDirectoryForField(fieldId) {
    const view = this.fieldViews.get(fieldId);
    if (view === undefined || !acceptsDirectoryDrop(view.item) || this.directoryPickerFieldId !== null) {
      return;
    }

    await this.setFocus(fieldId);
    this.directoryPickerFieldId = fieldId;
    this.setStatus(this.t("status.selectingDirectory"), "muted");
    await this.refreshStatus();

    try {
      const selection = await this.operations.chooseDirectory({
        runCaptured: this.operations.runCaptured,
        title: this.t("directoryPicker.title"),
        initialDirectory: view.item.get() || process.cwd(),
      });

      if (selection.kind === "selected") {
        view.item.set(selection.directory);
        await this.updateFieldVisual(fieldId);
        await this.refreshTextDependents(fieldId);
        this.setStatus(this.t("status.directorySelected", { directory: selection.directory }), "success");
      } else if (selection.kind === "cancelled") {
        this.setStatus(this.t("status.directorySelectionCancelled"), "muted");
      } else if (selection.kind === "unavailable") {
        this.setStatus(this.t("status.directoryPickerUnavailable"), "warning");
      } else if (selection.kind === "invalid") {
        this.setStatus(this.t("error.directoryPickerInvalid"), "error");
      } else {
        this.setStatus(this.t("error.directoryPicker", { error: selection.message }), "error");
      }
      await this.refreshStatus();
    } catch (error) {
      this.setStatus(this.t("error.directoryPicker", { error: errorMessage(error) }), "error");
      await this.refreshStatus();
    } finally {
      this.directoryPickerFieldId = null;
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

    const hitBox = [...this.hitBoxes]
      .reverse()
      .find((candidate) => (
        this.isInsideHitBoxScope(position, candidate) &&
        isInside(this.positionForHitBox(position, candidate), candidate)
      ));

    if (hitBox !== undefined) {
      await hitBox.activate(this.positionForHitBox(position, hitBox));
    }
  }

  async pressButtonAt(position) {
    const hitBox = [...this.buttonHitBoxes]
      .reverse()
      .find((candidate) => (
        this.isInsideHitBoxScope(position, candidate) &&
        isInside(this.positionForHitBox(position, candidate), candidate)
      ));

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
    const paneMetrics = this.getPaneScrollMetrics(this.layout ?? this.getLayout(metrics));
    const multiplier = event.unit === "line" ? SCROLL_LINE_STEP : 1;
    const next = { ...this.scroll };
    const changedAxes = new Set();
    const modifiers = event.modifiers ?? {};
    const horizontalOnly = modifiers.shift || modifiers.control;

    if (horizontalOnly && metrics.maxX > 0) {
      const delta = event.delta.x === 0 ? event.delta.y : event.delta.x;
      next.x = clamp(this.scroll.x - delta * multiplier, 0, metrics.maxX);
      if (next.x !== this.scroll.x) {
        changedAxes.add("horizontal");
      }
    } else {
      next.x = clamp(this.scroll.x - event.delta.x * multiplier, 0, metrics.maxX);
      if (next.x !== this.scroll.x) {
        changedAxes.add("horizontal");
      }

      if (event.delta.x === 0 && event.delta.y !== 0) {
        const pane = this.getScrollPaneAt(event.position ?? this.lastPointerPosition, paneMetrics);
        const scrollKey = pane === "sidebar" ? "sidebarY" : "contentY";
        const maximum = paneMetrics[pane].maxY;
        next[scrollKey] = clamp(this.scroll[scrollKey] - event.delta.y * multiplier, 0, maximum);
        if (next[scrollKey] !== this.scroll[scrollKey]) {
          changedAxes.add(pane);
        }
      }
    }

    if (changedAxes.size === 0) {
      return;
    }

    await this.setScrollPosition(next, metrics, paneMetrics, changedAxes);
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
      if (await item.onChange?.(item)) {
        return;
      }
      await this.updateFieldVisual(item.id);
      await this.refreshSelectDependents(item.id);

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
      await this.refreshTextDependents(item.id);
      return;
    }

    if (event.modifiers.control || event.modifiers.alt || event.modifiers.superKey) {
      return;
    }

    const text = event.text ?? (key.kind === "character" ? key.value : "");
    if (text.length > 0) {
      item.set(item.get() + text);
      await this.updateFieldVisual(item.id);
      await this.refreshTextDependents(item.id);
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

    const settingsItems = [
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

    for (const toolId of ["git", "githubCli", "gitlabCli"]) {
      const tool = this.getToolCheck(toolId);
      settingsItems.push(actionItem(
        `settings.check.${toolId}`,
        this.t("tool.check", { tool: tool.label }),
        () => this.checkTool(toolId),
        { variant: "secondary", toolId },
      ));
    }

    return settingsItems;
  }

  getToolCheck(toolId) {
    const checks = {
      git: {
        command: "git",
        label: this.t("tool.git"),
        description: this.t("tool.gitDescription"),
      },
      githubCli: {
        command: "gh",
        label: this.t("tool.githubCli"),
        description: this.t("tool.githubCliDescription"),
      },
      gitlabCli: {
        command: "glab",
        label: this.t("tool.gitlabCli"),
        description: this.t("tool.gitlabCliDescription"),
      },
    };
    return checks[toolId];
  }

  getToolStatePresentation(toolId) {
    const state = this.toolStates[toolId] ?? "unchecked";
    if (state === "available") {
      return { message: this.t("tool.stateAvailable"), tone: "success" };
    }
    if (state === "unavailable") {
      return { message: this.t("tool.stateUnavailable"), tone: "warning" };
    }
    return { message: this.t("tool.stateUnchecked"), tone: "muted" };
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
        (item) => this.handleWorkflowChange(form, "repository", item),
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
        (item) => this.handleWorkflowChange(form, "repository", item),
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
        (item) => this.handleWorkflowChange(form, "publish", item),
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
      actionItem("publish.inspect", this.t("publish.inspect"), () => this.inspectPublishProject(), { variant: "secondary" }),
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
        (item) => this.handleWorkflowChange(form, prefix, item),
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
        (item) => this.handleAccountChange(item),
      ),
    ];

    if (provider === "github" || provider === "gitlab") {
      items.push(
        actionItem(`accounts.${provider}.login`, this.t(`ssh.${provider}Login`), () => this.startSshLogin(provider)),
        actionItem(`accounts.${provider}.status`, this.t(`ssh.${provider}Status`), () => this.checkAuthStatus(provider), { variant: "secondary" }),
        actionItem(`accounts.${provider}.logout`, this.t("account.signOut"), () => this.logoutSystemAccount(provider), { variant: "secondary" }),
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
          (item) => this.handleAccountChange(item),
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
      actionItem("accounts.clearToken", this.t("account.clearToken"), () => this.clearSessionToken(), { variant: "secondary" }),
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
    const text = truncate(presentation.message, this.accountStateView.maximumLength);
    const changes = {};

    if (this.accountStateView.text !== text) {
      changes.text = text;
    }
    if (this.accountStateView.tone !== presentation.tone) {
      changes.textStyle = accountStateTextStyle(presentation.tone, this.colors);
    }
    if (Object.keys(changes).length === 0) {
      return;
    }

    await this.updateNode(this.accountStateView.node, changes);
    this.accountStateView.text = text;
    this.accountStateView.tone = presentation.tone;
  }

  async handleWorkflowChange(form, prefix, item) {
    this.normalizeWorkflowVisibility(form);
    const structureChanged = this.layout !== null && this.root !== null && this.hasContentStructureChanged();
    await this.closeSelectMenu({ refreshField: !structureChanged });

    if (structureChanged) {
      await this.refreshContentLayout();
      return true;
    }

    if (item.id === `${prefix}.provider`) {
      this.replaceSelectOptions(
        `${prefix}.visibility`,
        getVisibilityOptions(form.provider, (key, values) => this.t(key, values)),
      );
      await this.updateFieldVisual(`${prefix}.visibility`);
    }
    await this.updateFieldVisual(item.id);
    await this.refreshSelectDependents(item.id);
    return true;
  }

  async handleAccountChange(item) {
    const structureChanged = this.layout !== null && this.root !== null && this.hasContentStructureChanged();
    await this.closeSelectMenu({ refreshField: !structureChanged });
    if (structureChanged) {
      await this.refreshContentLayout();
      return true;
    }

    await this.updateFieldVisual(item.id);
    return true;
  }

  normalizeWorkflowVisibility(form) {
    const allowed = getVisibilityOptions(form.provider).map((option) => option.id);
    if (!allowed.includes(form.visibility)) {
      form.visibility = allowed[0] ?? "private";
    }
  }

  needsContentViewportRebuild() {
    if (this.layout === null || this.paneMetrics === null) {
      return false;
    }
    const next = this.getPaneScrollMetrics(this.layout).content;
    const current = this.paneMetrics.content;
    return next.showVertical !== current.showVertical || next.documentWidth !== current.documentWidth;
  }

  async refreshContentLayout() {
    await this.rebuildContent({
      replaceViewport: this.needsContentViewportRebuild(),
    });
  }

  hasContentStructureChanged() {
    if (this.contentRoot === null) {
      return false;
    }

    const expected = this.getFocusItems().map((item) => item.id).sort();
    const rendered = [...this.fieldViews.keys(), ...this.buttonViews.keys()].sort();
    return expected.length !== rendered.length || expected.some((id, index) => id !== rendered[index]);
  }

  replaceSelectOptions(fieldId, options) {
    const view = this.fieldViews.get(fieldId);
    if (view === undefined || view.item.kind !== "select") {
      return;
    }

    view.item.options.splice(0, view.item.options.length, ...options);
  }

  async refreshTextDependents(fieldId) {
    if (fieldId.endsWith(".token")) {
      await this.refreshAccountState();
    }
  }

  async refreshSelectDependents(fieldId) {
    if (
      fieldId === "repository.provider" ||
      fieldId === "repository.mode" ||
      fieldId === "repository.transport" ||
      fieldId === "publish.transport"
    ) {
      await this.updateRepositoryPreview();
    }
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
    const previousFocusId = this.focusId;
    this.activeTab = tabId;
    this.focusId = this.getFocusItems()[0].id;
    const replaceViewport = this.needsContentViewportRebuild();
    try {
      if (this.supportsSceneBatch()) {
        await this.rebuildContent({
          replaceViewport,
          tabVisuals: [previousTabId, tabId],
        });
      } else {
        await this.closeSelectMenu();
        await this.updateTabVisual(previousTabId);
        await this.updateTabVisual(tabId);
        await this.rebuildContent({ replaceViewport });
      }
    } catch (error) {
      this.activeTab = previousTabId;
      this.focusId = previousFocusId;
      throw error;
    }
  }

  async render() {
    if (this.viewport.width <= 0 || this.viewport.height <= 0) {
      return;
    }

    if (this.supportsSceneBatch()) {
      await this.renderAtomically();
      return;
    }

    await this.renderSequentially();
  }

  async renderSequentially() {
    await this.clearScene();
    await this.buildScene();
  }

  async renderAtomically() {
    const previousScene = this.captureSceneState();
    const previousWriter = this.sceneWriter;
    const writer = new SceneBatchWriter(this.client);

    this.resetSceneState();
    this.sceneWriter = writer;
    try {
      for (const node of this.getSceneRootNodes(previousScene)) {
        await writer.removeNode(node);
      }
      await this.buildScene();
      this.sceneWriter = previousWriter;
      await writer.commit();
    } catch (error) {
      this.sceneWriter = previousWriter;
      await this.removeSceneImages({ roundedImageCache: this.roundedImageCache });
      this.restoreSceneState(previousScene);
      throw error;
    }

    await this.removeSceneImages(previousScene);
  }

  async buildScene() {
    const metrics = this.getScrollMetrics();
    this.clampScroll(metrics);
    this.layout = this.getLayout(metrics);

    const backdrop = await this.createNode(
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

    const root = await this.createNode(
      {
        kind: "empty",
        properties: {
          x: scrollTranslation(this.scroll.x),
          y: 0,
          width: this.layout.appWidth,
          height: this.layout.appHeight,
          clipChildren: false,
          inputPassthrough: true,
        },
      },
      { layer: "overlay" },
    );
    this.root = root.node;

    this.brandingRoot = await this.createChildRoot(30);
    await this.drawStaticFrame(metrics);

    this.paneMetrics = this.getPaneScrollMetrics(this.layout);
    this.clampScroll(metrics, this.paneMetrics);

    this.sidebarViewportRoot = await this.createPaneViewport("sidebar", 10);
    this.tabsRoot = await this.createPaneContentRoot("sidebar");
    await this.withDrawRoot(this.tabsRoot, async () => {
      await this.drawTabs(0, 0, this.paneMetrics.sidebar.documentWidth);
    });
    await this.drawPaneScrollbar("sidebar", this.sidebarViewportRoot);

    this.contentViewportRoot = await this.createPaneViewport("content", 0);
    this.contentRoot = await this.createPaneContentRoot("content");
    await this.withDrawRoot(this.contentRoot, async () => {
      await this.drawActiveContent(
        0,
        0,
        this.paneMetrics.content.documentWidth,
      );
    });
    await this.drawPaneScrollbar("content", this.contentViewportRoot);

    this.statusRoot = await this.createChildRoot(20, this.root, {
      x: this.layout.contentX,
      y: this.layout.statusY,
      width: this.layout.contentWidth,
      height: STATUS_HEIGHT,
    });
    await this.withDrawRoot(this.statusRoot, async () => {
      await this.drawStatus(0, 0, this.layout.contentWidth);
    });

    await this.drawOpenSelectMenu();
    await this.rebuildScrollbars(metrics);
  }

  async refreshViewport() {
    await this.render();
  }

  async drawStaticFrame(metrics) {
    const initialLayout = this.layout;
    const brandX = initialLayout.sidebarX + BRAND_INSET;
    const title = await this.withDrawRoot(this.brandingRoot, async () => this.createTextNode(
      brandX + BRAND_ICON_SIZE + BRAND_TITLE_GAP,
      initialLayout.titleY,
      BRAND_NAME,
      {
        size: BRAND_TITLE_SIZE,
        weight: "bold",
        color: this.colors.text,
      },
    ));
    const titleWidth = validTextWidth(title.textMetrics?.width)
      ? title.textMetrics.width
      : estimatedTextWidth(BRAND_NAME, BRAND_TITLE_SIZE);
    this.layout = this.getLayout(metrics, titleWidth);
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
      await this.rectangle(
        layout.sidebarX,
        layout.panelY,
        layout.sidebarWidth,
        layout.panelHeight,
        this.colors.sidebar,
        false,
      );
      await this.rectangle(
        layout.sidebarX + layout.sidebarWidth - 1,
        layout.panelY,
        1,
        layout.panelHeight,
        this.colors.border,
        false,
      );
    });

    await this.withDrawRoot(this.brandingRoot, async () => {
      if (this.brandingImage !== null) {
        await this.image(brandX, layout.panelY + 26, BRAND_ICON_SIZE, BRAND_ICON_SIZE, this.brandingImage);
      }
      await this.text(brandX, layout.panelY + 112, this.t("header.subtitle"), {
        size: LABEL_TEXT_SIZE,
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

  async createChildRoot(zIndex, parent = this.root, properties = {}) {
    const layout = this.layout ?? this.getLayout();
    const child = await this.createNode(
      {
        kind: "empty",
        properties: {
          x: 0,
          y: 0,
          width: layout.appWidth,
          height: layout.appHeight,
          clipChildren: false,
          inputPassthrough: true,
          ...properties,
          zIndex,
        },
      },
      { parent },
    );
    return child.node;
  }

  async createPaneViewport(paneName, zIndex) {
    const pane = this.paneMetrics[paneName];
    return this.createChildRoot(zIndex, this.root, {
      x: pane.x,
      y: pane.y,
      width: pane.viewportWidth,
      height: pane.viewportHeight,
      clipChildren: true,
    });
  }

  async createPaneContentRoot(paneName) {
    const pane = this.paneMetrics[paneName];
    const scrollKey = paneName === "sidebar" ? "sidebarY" : "contentY";
    const viewportRoot = paneName === "sidebar"
      ? this.sidebarViewportRoot
      : this.contentViewportRoot;
    return this.createChildRoot(0, viewportRoot, {
      x: 0,
      y: scrollTranslation(this.scroll[scrollKey]),
      width: pane.documentWidth,
      height: pane.documentHeight,
    });
  }

  async withDrawRoot(root, draw) {
    const previousRoot = this.drawRoot;
    this.drawRoot = root;
    try {
      return await draw();
    } finally {
      this.drawRoot = previousRoot;
    }
  }

  getScrollMetrics() {
    const viewportWidth = Math.max(1, this.viewport.width);
    const viewportHeight = Math.max(1, this.viewport.height);
    const appWidth = Math.max(MIN_APP_WIDTH, viewportWidth);
    const showHorizontal = appWidth > viewportWidth;
    const contentViewportWidth = viewportWidth;
    const contentViewportHeight = Math.max(1, viewportHeight - (showHorizontal ? SCROLLBAR_SIZE : 0));
    const appHeight = contentViewportHeight;
    return {
      viewportWidth,
      viewportHeight,
      showVertical: false,
      showHorizontal,
      contentViewportWidth,
      contentViewportHeight,
      appWidth,
      appHeight,
      maxX: Math.max(0, appWidth - contentViewportWidth),
      maxY: 0,
    };
  }

  getPaneScrollMetrics(layout = this.layout ?? this.getLayout()) {
    const panelBottom = layout.panelY + layout.panelHeight;
    const sidebarViewportHeight = Math.max(1, panelBottom - layout.tabsY - PANE_BOTTOM_GAP);
    const contentViewportHeight = Math.max(1, layout.statusY - layout.contentY - PANE_BOTTOM_GAP);
    return {
      sidebar: this.createPaneScrollMetrics({
        x: layout.sidebarX,
        y: layout.tabsY,
        width: layout.sidebarWidth,
        viewportHeight: sidebarViewportHeight,
        documentHeight: this.getSidebarDocumentHeight(),
      }),
      content: this.createPaneScrollMetrics({
        x: layout.contentX,
        y: layout.contentY,
        width: layout.contentWidth,
        viewportHeight: contentViewportHeight,
        documentHeight: this.getContentDocumentHeight(),
      }),
    };
  }

  createPaneScrollMetrics({ x, y, width, viewportHeight, documentHeight }) {
    const showVertical = documentHeight > viewportHeight;
    const documentWidth = Math.max(1, width - (showVertical ? SCROLLBAR_SIZE : 0));
    return {
      x,
      y,
      width,
      viewportWidth: width,
      viewportHeight,
      documentWidth,
      documentHeight,
      showVertical,
      maxY: Math.max(0, documentHeight - viewportHeight),
    };
  }

  getSidebarDocumentHeight() {
    const tabHeight = 48;
    const gap = 8;
    return this.getTabItems().length * (tabHeight + gap) - gap + 24;
  }

  getContentDocumentHeight() {
    const items = this.getFocusItems();
    const fields = items.filter((item) => item.kind !== "action");
    const actions = items.filter((item) => item.kind === "action");
    const cardY = PAGE_HEADER_HEIGHT;

    if (this.activeTab === "repository" || this.activeTab === "publish") {
      const actionY = cardY + 56 + fields.length * FIELD_ROW_HEIGHT + 4;
      const actionRows = Math.max(1, Math.ceil(actions.length / 2));
      const cardHeight = actionY - cardY + actionRows * ACTION_ROW_HEIGHT + 22;
      return cardY + cardHeight + 18 + 70 + 24;
    }

    if (this.activeTab === "license") {
      const actionY = cardY + 56 + fields.length * FIELD_ROW_HEIGHT + 4;
      return actionY + ACTION_ROW_HEIGHT + 22 + 24;
    }

    if (this.activeTab === "accounts") {
      const stateY = cardY + 80;
      const accountCardY = stateY + 84;
      const actionY = accountCardY + 56 + fields.length * FIELD_ROW_HEIGHT + 4;
      const actionRows = Math.max(1, Math.ceil(actions.length / 2));
      const commandHeight = this.accounts.provider === "github" || this.accounts.provider === "gitlab" ? 30 : 0;
      return actionY + actionRows * ACTION_ROW_HEIGHT + 22 + commandHeight + 24;
    }

    const preferencesHeight = fields.length * FIELD_ROW_HEIGHT + 68;
    const toolingY = cardY + preferencesHeight + 18;
    return toolingY + 88 + actions.length * 78 + 24;
  }

  getLayout(metrics = this.getScrollMetrics(), brandTitleWidth = estimatedTextWidth(BRAND_NAME, BRAND_TITLE_SIZE)) {
    const panelInset = clamp(
      Math.round(Math.min(metrics.appWidth, metrics.appHeight) * PANEL_INSET_RATIO),
      PANEL_INSET_MIN,
      PANEL_INSET_MAX,
    );
    const panelX = panelInset;
    const panelY = panelInset;
    const panelWidth = metrics.appWidth - panelInset * 2;
    const panelHeight = Math.max(1, metrics.appHeight - panelInset * 2);
    const sidebarWidth = Math.ceil(
      BRAND_INSET + BRAND_ICON_SIZE + BRAND_TITLE_GAP + brandTitleWidth + panelInset,
    );
    const contentPadding = clamp(Math.round(panelWidth * 0.034), 30, 48);
    const availableContentWidth = Math.max(1, panelWidth - sidebarWidth - contentPadding * 2);
    const contentWidth = Math.min(CONTENT_MAX_WIDTH, availableContentWidth);
    const contentX = panelX + sidebarWidth + contentPadding;

    const contentY = panelY + 36;
    const statusY = Math.max(
      contentY + PANE_BOTTOM_GAP + 1,
      panelY + panelHeight - STATUS_HEIGHT - PANE_BOTTOM_GAP,
    );

    return {
      appWidth: metrics.appWidth,
      appHeight: metrics.appHeight,
      panelX,
      panelY,
      panelWidth,
      panelHeight,
      sidebarX: panelX,
      sidebarWidth,
      contentX,
      contentWidth,
      titleY: panelY + 38,
      tabsY: panelY + 154,
      contentY,
      statusY,
    };
  }

  clampScroll(metrics = this.getScrollMetrics(), paneMetrics = this.paneMetrics) {
    const panes = paneMetrics ?? this.getPaneScrollMetrics(this.layout ?? this.getLayout(metrics));
    this.scroll = {
      x: clamp(this.scroll.x, 0, metrics.maxX),
      sidebarY: clamp(this.scroll.sidebarY, 0, panes.sidebar.maxY),
      contentY: clamp(this.scroll.contentY, 0, panes.content.maxY),
    };
    this.scrollTarget = {
      x: clamp(this.scrollTarget.x, 0, metrics.maxX),
      sidebarY: clamp(this.scrollTarget.sidebarY, 0, panes.sidebar.maxY),
      contentY: clamp(this.scrollTarget.contentY, 0, panes.content.maxY),
    };
  }

  getScrollPaneAt(position, paneMetrics = this.paneMetrics ?? this.getPaneScrollMetrics()) {
    const sceneX = position.x + this.scroll.x;
    const sidebarDistance = distanceToInterval(
      sceneX,
      paneMetrics.sidebar.x,
      paneMetrics.sidebar.x + paneMetrics.sidebar.viewportWidth,
    );
    const contentDistance = distanceToInterval(
      sceneX,
      paneMetrics.content.x,
      paneMetrics.content.x + paneMetrics.content.viewportWidth,
    );
    return sidebarDistance < contentDistance ? "sidebar" : "content";
  }

  getPanePosition(position, paneName) {
    const paneMetrics = this.paneMetrics ?? this.getPaneScrollMetrics();
    const pane = paneMetrics[paneName];
    const scrollKey = paneName === "sidebar" ? "sidebarY" : "contentY";
    return {
      x: position.x + this.scroll.x - pane.x,
      y: position.y - pane.y + this.scroll[scrollKey],
    };
  }

  positionForHitBox(position, hitBox) {
    if (hitBox.scope === "sidebar") {
      return this.getPanePosition(position, "sidebar");
    }
    if (hitBox.scope === "content") {
      return this.getPanePosition(position, "content");
    }
    return {
      x: position.x + this.scroll.x,
      y: position.y,
    };
  }

  isInsideHitBoxScope(position, hitBox) {
    if (hitBox.scope === "sidebar") {
      return isInside(position, this.getPaneScreenBounds("sidebar"));
    }
    if (hitBox.scope === "content") {
      return isInside(position, this.getPaneScreenBounds("content"));
    }
    return true;
  }

  getPaneScreenBounds(paneName, paneMetrics = this.paneMetrics ?? this.getPaneScrollMetrics()) {
    const pane = paneMetrics[paneName];
    return {
      x: pane.x - this.scroll.x,
      y: pane.y,
      width: pane.viewportWidth,
      height: pane.viewportHeight,
    };
  }

  syncPaneScrollbarHitBox(hitBox, paneName, paneMetrics = this.paneMetrics ?? this.getPaneScrollMetrics()) {
    if (hitBox === null || hitBox === undefined) {
      return;
    }
    const bounds = this.getPaneScreenBounds(paneName, paneMetrics);
    hitBox.x = bounds.x + hitBox.localX;
    hitBox.y = bounds.y + hitBox.localY;
  }

  syncPaneScrollbarHitBoxes(paneMetrics = this.paneMetrics ?? this.getPaneScrollMetrics()) {
    for (const hitBox of this.viewportHitBoxes) {
      if (hitBox.paneName !== undefined) {
        this.syncPaneScrollbarHitBox(hitBox, hitBox.paneName, paneMetrics);
      }
    }
  }

  async drawTabs(x, y, availableWidth) {
    const tabs = this.getTabItems();
    const tabWidth = availableWidth - 48;
    const tabHeight = 48;
    const gap = 8;

    for (const [index, tab] of tabs.entries()) {
      const tabX = x + 24;
      const tabY = y + index * (tabHeight + gap);
      const active = tab.id === this.activeTab;
      const visuals = await this.createRoundedVisuals(tabWidth, tabHeight, {
        normal: this.colors.tab,
        active: this.colors.tabActive,
      });
      const background = await this.roundedRectangle(
        tabX,
        tabY,
        tabWidth,
        tabHeight,
        visuals[active ? "active" : "normal"],
        true,
      );
      const label = await this.text(
        tabX + 16,
        tabY + 13,
        tab.label,
        tabLabelStyle(active, this.colors),
      );
      this.tabViews.set(tab.id, { background, label, visuals, active });
      this.registerHitBox(
        {
          x: tabX,
          y: tabY,
          width: tabWidth,
          height: tabHeight,
          activate: async () => {
            await this.switchTab(tab.id);
          },
        },
        "sidebar",
      );
    }
  }

  async updateTabVisual(tabId) {
    const view = this.tabViews.get(tabId);
    if (view === undefined) {
      return;
    }

    const active = tabId === this.activeTab;
    if (view.active === active) {
      return;
    }
    await this.updateNode(view.background, {
      visual: view.visuals[active ? "active" : "normal"],
    });
    await this.updateNode(view.label, { textStyle: tabLabelStyle(active, this.colors) });
    view.active = active;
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

  async rebuildContent(options = {}) {
    if (this.supportsSceneBatch()) {
      await this.rebuildContentAtomically(options);
      return;
    }
    await this.rebuildContentSequentially(options);
  }

  async rebuildContentSequentially({ replaceViewport = false } = {}) {
    const selectedMenuId = this.openSelectId;
    await this.removeMenuRoot();
    const metrics = this.getScrollMetrics();
    const paneMetrics = this.getPaneScrollMetrics(this.layout);

    if (replaceViewport) {
      await this.removeContentViewport();
    } else {
      await this.removeContentRoot();
    }

    this.paneMetrics = paneMetrics;
    this.clampScroll(metrics, this.paneMetrics);

    if (replaceViewport) {
      this.contentViewportRoot = await this.createPaneViewport("content", 0);
    }

    this.contentRoot = await this.createPaneContentRoot("content");
    await this.withDrawRoot(this.contentRoot, async () => {
      await this.drawActiveContent(
        0,
        0,
        this.paneMetrics.content.documentWidth,
      );
    });

    if (replaceViewport) {
      await this.drawPaneScrollbar("content", this.contentViewportRoot);
    } else {
      await this.updateScrollPosition(metrics, this.paneMetrics, new Set(["content"]));
    }

    if (selectedMenuId !== null && this.selectLayouts.some((layout) => layout.item.id === selectedMenuId)) {
      this.openSelectId = selectedMenuId;
      await this.drawOpenSelectMenu();
    } else {
      this.openSelectId = null;
    }
  }

  async rebuildContentAtomically({ replaceViewport = false, tabVisuals = null } = {}) {
    const previousScene = this.captureSceneState();
    previousScene.roundedImageCache = new Map(this.roundedImageCache);
    previousScene.scrollViews = { ...this.scrollViews };
    previousScene.tabViews = new Map(
      [...this.tabViews.entries()].map(([tabId, view]) => [tabId, { ...view }]),
    );
    const previousWriter = this.sceneWriter;
    const writer = new SceneBatchWriter(this.client, { aliasPrefix: "foregit-content" });
    const selectedMenuId = tabVisuals === null ? this.openSelectId : null;

    this.sceneWriter = writer;
    try {
      const rootToRemove = replaceViewport
        ? previousScene.contentViewportRoot
        : previousScene.contentRoot ?? previousScene.menuRoot;
      if (rootToRemove !== null && rootToRemove !== undefined) {
        await writer.removeNode(rootToRemove);
      }

      this.resetContentSceneState({ replaceViewport });
      if (tabVisuals !== null) {
        this.openSelectId = null;
        this.tabViews = new Map(
          [...this.tabViews.entries()].map(([tabId, view]) => [tabId, { ...view }]),
        );
        for (const tabId of tabVisuals) {
          await this.updateTabVisual(tabId);
        }
      }

      await this.buildContentReplacement({ replaceViewport, selectedMenuId });
      this.sceneWriter = previousWriter;
      await writer.commit();
    } catch (error) {
      this.sceneWriter = previousWriter;
      await this.removeNewRoundedImages(previousScene.roundedImageCache);
      this.restoreSceneState(previousScene);
      throw error;
    }
  }

  resetContentSceneState({ replaceViewport }) {
    this.removeTrackedHitBoxes(this.menuHitBoxes);
    this.menuHitBoxes = [];
    this.menuRoot = null;
    this.contentRoot = null;
    this.clearContentState();
    this.externalDropTargets = this.externalDropTargets.filter((target) => target.scope !== "content");
    this.externalDropHoverId = null;

    if (!replaceViewport) {
      return;
    }

    this.contentViewportRoot = null;
    this.viewportHitBoxes = this.viewportHitBoxes.filter((hitBox) => hitBox.paneName !== "content");
    this.scrollViews.contentThumb = null;
    this.scrollViews.contentThumbHitBox = null;
    if (this.scrollDrag?.axis === "content") {
      this.scrollDrag = null;
    }
  }

  async buildContentReplacement({ replaceViewport, selectedMenuId }) {
    const metrics = this.getScrollMetrics();
    const paneMetrics = this.getPaneScrollMetrics(this.layout);

    this.paneMetrics = paneMetrics;
    this.clampScroll(metrics, this.paneMetrics);

    if (replaceViewport) {
      this.contentViewportRoot = await this.createPaneViewport("content", 0);
    }

    this.contentRoot = await this.createPaneContentRoot("content");
    await this.withDrawRoot(this.contentRoot, async () => {
      await this.drawActiveContent(
        0,
        0,
        this.paneMetrics.content.documentWidth,
      );
    });

    if (replaceViewport) {
      await this.drawPaneScrollbar("content", this.contentViewportRoot);
    } else {
      await this.updateScrollPosition(metrics, this.paneMetrics, new Set(["content"]));
    }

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
    this.clearContentState();
  }

  async removeContentViewport() {
    await this.removeNode(this.contentViewportRoot);
    this.contentViewportRoot = null;
    this.contentRoot = null;
    this.clearContentState();
    this.viewportHitBoxes = this.viewportHitBoxes.filter((hitBox) => hitBox.paneName !== "content");
    this.scrollViews.contentThumb = null;
    this.scrollViews.contentThumbHitBox = null;

    if (this.scrollDrag?.axis === "content") {
      this.scrollDrag = null;
    }
  }

  clearContentState() {
    this.removeTrackedHitBoxes(this.contentHitBoxes);
    this.contentHitBoxes = [];
    this.selectLayouts = [];
    this.fieldViews = new Map();
    this.buttonViews = new Map();
    this.buttonHitBoxes = [];
    this.pressedButtonId = null;
    this.previewView = null;
    this.accountStateView = null;
    this.toolStateViews = new Map();
  }

  async drawRepository(x, y, width) {
    await this.drawWorkflowForm(x, y, width, {
      title: this.t("tab.repository"),
      section: this.t("section.repositorySetup"),
      intro: this.t("repository.intro"),
      preview: this.workflowPreview("repository"),
    });
  }

  async drawPublish(x, y, width) {
    await this.drawWorkflowForm(x, y, width, {
      title: this.t("tab.publish"),
      section: this.t("section.publishSetup"),
      intro: this.t("publish.intro"),
      preview: this.workflowPreview("publish"),
    });
  }

  async drawWorkflowForm(x, y, width, { title, section, intro, preview }) {
    const cardY = await this.drawPageHeader(x, y, width, title, intro);
    const items = this.getFocusItems();
    const fields = items.filter((item) => item.kind !== "action");
    const actions = items.filter((item) => item.kind === "action");
    const innerX = x + 24;
    const innerWidth = width - 48;
    const fieldY = cardY + 56;
    const actionY = fieldY + fields.length * FIELD_ROW_HEIGHT + 4;
    const actionRows = Math.max(1, Math.ceil(actions.length / 2));
    const cardHeight = actionY - cardY + actionRows * ACTION_ROW_HEIGHT + 22;

    await this.drawCard(x, cardY, width, cardHeight);
    await this.text(innerX, cardY + 20, section, {
      size: SECTION_TEXT_SIZE,
      weight: "bold",
      color: this.colors.text,
    });
    for (const [index, field] of fields.entries()) {
      await this.drawField(field, innerX, fieldY + index * FIELD_ROW_HEIGHT, innerWidth);
    }

    const gap = 16;
    const actionWidth = actions.length > 1
      ? (innerWidth - gap) / 2
      : clamp(Math.round(innerWidth * 0.42), 260, 360);
    for (const [index, action] of actions.entries()) {
      const actionX = actions.length > 1 ? innerX + (index % 2) * (actionWidth + gap) : innerX;
      const row = Math.floor(index / 2);
      await this.drawButton(action, actionX, actionY + row * ACTION_ROW_HEIGHT, actionWidth, ACTION_BUTTON_HEIGHT);
    }

    const previewY = cardY + cardHeight + 18;
    await this.drawCard(x, previewY, width, 70, { muted: true });
    await this.text(innerX, previewY + 12, this.t("section.plan"), {
      size: LABEL_TEXT_SIZE,
      weight: "bold",
      color: this.colors.muted,
    });
    this.previewMaximumLength = charactersForWidth(innerWidth, BODY_TEXT_SIZE, 24);
    const previewText = truncate(preview, this.previewMaximumLength);
    const previewNode = await this.text(
      innerX,
      previewY + 36,
      previewText,
      { size: BODY_TEXT_SIZE, color: this.colors.muted },
    );
    this.previewView = { node: previewNode, text: previewText };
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
    const cardY = await this.drawPageHeader(x, y, width, this.t("tab.license"), this.t("license.intro"));
    const fields = this.getFocusItems().filter((item) => item.kind !== "action");
    const innerX = x + 24;
    const innerWidth = width - 48;
    const fieldY = cardY + 56;
    const actionY = fieldY + fields.length * FIELD_ROW_HEIGHT + 4;
    const cardHeight = actionY - cardY + ACTION_ROW_HEIGHT + 22;
    await this.drawCard(x, cardY, width, cardHeight);
    await this.text(innerX, cardY + 20, this.t("section.license"), {
      size: SECTION_TEXT_SIZE,
      weight: "bold",
      color: this.colors.text,
    });
    for (const [index, field] of fields.entries()) {
      await this.drawField(field, innerX, fieldY + index * FIELD_ROW_HEIGHT, innerWidth);
    }

    const action = this.getFocusItems().find((item) => item.id === "license.generate");
    const actionWidth = clamp(Math.round(innerWidth * 0.42), 260, 360);
    await this.drawButton(action, innerX, actionY, actionWidth, ACTION_BUTTON_HEIGHT);
    await this.text(innerX + actionWidth + 18, actionY + 13, this.t("license.available"), {
      size: BODY_TEXT_SIZE,
      color: this.colors.muted,
    });
  }

  async drawAccounts(x, y, width) {
    const headerY = await this.drawPageHeader(x, y, width, this.t("tab.accounts"), this.t("account.intro"));
    const innerX = x + 24;
    const innerWidth = width - 48;
    await this.drawCard(x, headerY, width, 66, { muted: true });
    await this.rectangle(x, headerY, 4, 66, this.colors.warning, false);
    await this.text(innerX, headerY + 18, truncate(this.t("account.privacy"), charactersForWidth(innerWidth, BODY_TEXT_SIZE, 24)), {
      size: BODY_TEXT_SIZE,
      color: this.colors.warning,
    });

    const presentation = this.getAccountStatePresentation();
    const stateY = headerY + 80;
    const maximumLength = charactersForWidth(innerWidth, BODY_TEXT_SIZE, 24);
    await this.drawCard(x, stateY, width, 70);
    await this.text(innerX, stateY + 12, this.t("section.connection"), {
      size: LABEL_TEXT_SIZE,
      weight: "bold",
      color: this.colors.muted,
    });
    const state = await this.text(innerX, stateY + 34, truncate(presentation.message, maximumLength), {
      ...accountStateTextStyle(presentation.tone, this.colors),
    });
    this.accountStateView = {
      node: state,
      maximumLength,
      text: truncate(presentation.message, maximumLength),
      tone: presentation.tone,
    };

    const items = this.getFocusItems();
    const fields = items.filter((item) => item.kind !== "action");
    const cardY = stateY + 84;
    const fieldY = cardY + 56;
    const actions = items.filter((item) => item.kind === "action");
    const actionRows = Math.max(1, Math.ceil(actions.length / 2));
    const actionY = fieldY + fields.length * FIELD_ROW_HEIGHT + 4;
    const commandHeight = this.accounts.provider === "github" || this.accounts.provider === "gitlab" ? 30 : 0;
    const cardHeight = actionY - cardY + actionRows * ACTION_ROW_HEIGHT + 22 + commandHeight;
    await this.drawCard(x, cardY, width, cardHeight);
    await this.text(innerX, cardY + 20, this.t("section.connection"), {
      size: SECTION_TEXT_SIZE,
      weight: "bold",
      color: this.colors.text,
    });
    for (const [index, field] of fields.entries()) {
      await this.drawField(field, innerX, fieldY + index * FIELD_ROW_HEIGHT, innerWidth);
    }

    const gap = 16;
    const actionColumns = actions.length > 1 ? 2 : 1;
    const actionWidth = actionColumns === 2 ? (innerWidth - gap) / 2 : clamp(Math.round(innerWidth * 0.42), 260, 360);
    for (const [index, action] of actions.entries()) {
      const actionX = actionColumns === 2 ? innerX + (index % actionColumns) * (actionWidth + gap) : innerX;
      const row = Math.floor(index / actionColumns);
      await this.drawButton(action, actionX, actionY + row * ACTION_ROW_HEIGHT, actionWidth, ACTION_BUTTON_HEIGHT);
    }

    if (this.accounts.provider === "github" || this.accounts.provider === "gitlab") {
      const login = buildSshLoginCommand(this.accounts.provider, (key, values) => this.t(key, values));
      const actionRows = Math.ceil(actions.length / actionColumns);
      const commandMaximumLength = charactersForWidth(innerWidth, LABEL_TEXT_SIZE, 24);
      await this.text(innerX, actionY + actionRows * ACTION_ROW_HEIGHT + 6, truncate(formatCommand(login.command, login.args), commandMaximumLength), {
        size: LABEL_TEXT_SIZE,
        color: this.colors.muted,
      });
    }
  }

  async drawSettings(x, y, width) {
    const cardY = await this.drawPageHeader(x, y, width, this.t("tab.settings"), this.t("settings.intro"));
    const items = this.getFocusItems();
    const fields = items.filter((item) => item.kind !== "action");
    const actions = items.filter((item) => item.kind === "action");
    const innerX = x + 24;
    const innerWidth = width - 48;
    const preferencesHeight = fields.length * FIELD_ROW_HEIGHT + 68;
    await this.drawCard(x, cardY, width, preferencesHeight);
    await this.text(innerX, cardY + 20, this.t("section.preferences"), {
      size: SECTION_TEXT_SIZE,
      weight: "bold",
      color: this.colors.text,
    });
    for (const [index, field] of fields.entries()) {
      await this.drawField(field, innerX, cardY + 56 + index * FIELD_ROW_HEIGHT, innerWidth);
    }

    const toolingY = cardY + preferencesHeight + 18;
    const rowHeight = 78;
    const toolingHeight = 88 + actions.length * rowHeight;
    const actionWidth = clamp(Math.round(innerWidth * 0.3), 180, 240);
    const actionX = innerX + innerWidth - actionWidth;
    const textWidth = actionX - innerX - 14;
    const descriptionMaximumLength = charactersForWidth(textWidth, LABEL_TEXT_SIZE, 16);
    const stateMaximumLength = charactersForWidth(textWidth, LABEL_TEXT_SIZE, 12);

    await this.drawCard(x, toolingY, width, toolingHeight, { muted: true });
    await this.text(innerX, toolingY + 16, this.t("section.localTools"), {
      size: SECTION_TEXT_SIZE,
      weight: "bold",
      color: this.colors.text,
    });
    await this.text(innerX, toolingY + 42, truncate(this.t("settings.toolsIntro"), charactersForWidth(innerWidth, LABEL_TEXT_SIZE, 24)), {
      size: LABEL_TEXT_SIZE,
      color: this.colors.muted,
    });

    for (const [index, action] of actions.entries()) {
      const tool = this.getToolCheck(action.toolId);
      const rowY = toolingY + 78 + index * rowHeight;
      const presentation = this.getToolStatePresentation(action.toolId);
      const stateText = truncate(presentation.message, stateMaximumLength);

      if (index > 0) {
        await this.rectangle(innerX, rowY - 8, innerWidth, 1, this.colors.border, false);
      }
      await this.text(innerX, rowY, tool.label, {
        size: BODY_TEXT_SIZE,
        weight: "bold",
        color: this.colors.text,
      });
      await this.text(innerX, rowY + 23, truncate(tool.description, descriptionMaximumLength), {
        size: LABEL_TEXT_SIZE,
        color: this.colors.muted,
      });
      const state = await this.text(innerX, rowY + 46, stateText, toolStateTextStyle(presentation.tone, this.colors));
      this.toolStateViews.set(action.toolId, {
        node: state,
        maximumLength: stateMaximumLength,
        text: stateText,
        tone: presentation.tone,
      });
      await this.drawButton(action, actionX, rowY + 15, actionWidth, ACTION_BUTTON_HEIGHT);
    }
  }

  async drawPageHeader(x, y, width, title, intro) {
    await this.text(x, y, title, {
      size: PAGE_TITLE_SIZE,
      weight: "bold",
      color: this.colors.text,
    });
    await this.text(x, y + 42, truncate(intro, charactersForWidth(width, BODY_TEXT_SIZE, 24)), {
      size: BODY_TEXT_SIZE,
      color: this.colors.muted,
    });
    return y + PAGE_HEADER_HEIGHT;
  }

  async drawCard(x, y, width, height, { muted = false, color = null } = {}) {
    const border = await this.roundedVisual(width, height, this.colors.border);
    await this.roundedRectangle(x, y, width, height, border, false);
    const fillColor = color ?? (muted ? this.colors.cardMuted : this.colors.card);
    const fill = await this.roundedVisual(width - 2, height - 2, fillColor);
    await this.roundedRectangle(x + 1, y + 1, width - 2, height - 2, fill, false);
  }

  async drawField(item, x, y, width) {
    const fieldY = y + FIELD_TOP_OFFSET;
    const fieldHeight = FIELD_HEIGHT;
    const maximumLength = charactersForWidth(width - 68, CONTROL_TEXT_SIZE, 12);
    const visualState = this.getFieldVisualState(item, item.id, maximumLength);
    const acceptsExternalDrop = this.supportsExternalDrop() && acceptsDirectoryDrop(item);
    const hasDirectoryPicker = acceptsDirectoryDrop(item);
    await this.text(x, y, item.label, { size: LABEL_TEXT_SIZE, weight: "bold", color: this.colors.muted });
    const frameVisuals = await this.createRoundedVisuals(width, fieldHeight, {
      normal: this.colors.fieldBorder,
      focused: this.colors.fieldFocusBorder,
      dropTarget: this.colors.fieldDropTargetBorder,
    });
    const fillVisuals = await this.createRoundedVisuals(width - 2, fieldHeight - 2, {
      normal: this.colors.field,
      focused: this.colors.fieldFocused,
      dropTarget: this.colors.fieldDropTarget,
    });
    const background = await this.roundedRectangle(
      x,
      fieldY,
      width,
      fieldHeight,
      frameVisuals[visualState.frame],
      true,
      acceptsExternalDrop,
    );
    const fill = await this.roundedRectangle(
      x + 1,
      fieldY + 1,
      width - 2,
      fieldHeight - 2,
      fillVisuals[visualState.fill],
      false,
    );
    const valueNode = await this.text(
      x + 14,
      y + 32,
      visualState.value,
      fieldValueStyle(visualState.placeholder, this.colors),
    );
    let caret = null;

    if (item.kind === "text") {
      const caretNode = await this.createNode(
        {
          kind: "rectangle",
          properties: {
            x: textCaretX(x, width, visualState),
            y: fieldY + 9,
            width: FIELD_CARET_WIDTH,
            height: fieldHeight - 18,
            visible: visualState.caretVisible,
            inputPassthrough: true,
          },
          color: this.colors.accent,
        },
        { parent: this.drawRoot ?? this.root },
      );
      caret = {
        node: caretNode.node,
        x: textCaretX(x, width, visualState),
        visible: visualState.caretVisible,
      };
    }

    let directoryPicker = null;
    if (hasDirectoryPicker) {
      const pickerX = x + width - FIELD_PICKER_MARGIN - FIELD_PICKER_SIZE;
      const pickerVisuals = await this.createRoundedVisuals(FIELD_PICKER_SIZE, FIELD_PICKER_SIZE, {
        normal: this.colors.buttonSecondary,
        focused: this.colors.buttonSecondaryFocused,
        dropTarget: this.colors.fieldDropTarget,
      });
      const visual = directoryPickerVisualName(visualState);
      const backgroundNode = await this.roundedRectangle(
        pickerX,
        fieldY + FIELD_PICKER_MARGIN,
        FIELD_PICKER_SIZE,
        FIELD_PICKER_SIZE,
        pickerVisuals[visual],
        true,
        acceptsExternalDrop,
      );
      const label = await this.text(
        centeredTextX(pickerX, FIELD_PICKER_SIZE, "…", CONTROL_TEXT_SIZE),
        fieldY + 7,
        "…",
        { size: CONTROL_TEXT_SIZE, weight: "bold", color: this.colors.text },
      );
      directoryPicker = {
        background: backgroundNode,
        label,
        x: pickerX,
        y: fieldY + FIELD_PICKER_MARGIN,
        width: FIELD_PICKER_SIZE,
        height: FIELD_PICKER_SIZE,
        visuals: pickerVisuals,
        visual,
      };
    }
    let arrow = null;

    if (item.kind === "select") {
      arrow = await this.text(x + width - 34, y + 32, visualState.arrow, {
        size: SELECT_ARROW_SIZE,
        color: this.colors.text,
      });
      this.selectLayouts.push({ item, x, y: fieldY, width, height: fieldHeight });
    }

    this.fieldViews.set(item.id, {
      item,
      background,
      fill,
      value: valueNode,
      caret,
      arrow,
      directoryPicker,
      x,
      width,
      maximumLength,
      visualState,
      frameVisuals,
      fillVisuals,
    });
    if (acceptsExternalDrop) {
      this.externalDropTargets.push({ node: background, item, scope: "content" });
      if (directoryPicker !== null) {
        this.externalDropTargets.push({ node: directoryPicker.background, item, scope: "content" });
      }
    }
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
    if (directoryPicker !== null) {
      this.registerHitBox(
        {
          x: directoryPicker.x,
          y: directoryPicker.y,
          width: directoryPicker.width,
          height: directoryPicker.height,
          activate: async () => {
            await this.chooseDirectoryForField(item.id);
          },
        },
        "content",
      );
    }
  }

  async updateFieldVisual(fieldId) {
    const view = this.fieldViews.get(fieldId);
    if (view === undefined) {
      return;
    }

    const next = this.getFieldVisualState(view.item, fieldId, view.maximumLength);
    if (view.visualState.frame !== next.frame) {
      await this.updateNode(view.background, {
        visual: view.frameVisuals[next.frame],
      });
    }
    if (view.visualState.fill !== next.fill) {
      await this.updateNode(view.fill, {
        visual: view.fillVisuals[next.fill],
      });
    }
    const valueChanges = {};
    if (view.visualState.value !== next.value) {
      valueChanges.text = next.value;
    }
    if (view.visualState.placeholder !== next.placeholder) {
      valueChanges.textStyle = fieldValueStyle(next.placeholder, this.colors);
    }
    if (Object.keys(valueChanges).length > 0) {
      await this.updateNode(view.value, valueChanges);
    }

    if (view.arrow !== null && view.visualState.arrow !== next.arrow) {
      await this.updateNode(view.arrow, { text: next.arrow });
    }

    if (view.caret !== null) {
      const x = textCaretX(view.x, view.width, next);
      if (view.caret.x !== x || view.caret.visible !== next.caretVisible) {
        await this.updateNode(view.caret.node, {
          properties: { x, visible: next.caretVisible },
        });
        view.caret.x = x;
        view.caret.visible = next.caretVisible;
      }
    }

    if (view.directoryPicker !== null) {
      const visual = directoryPickerVisualName(next);
      if (view.directoryPicker.visual !== visual) {
        await this.updateNode(view.directoryPicker.background, {
          visual: view.directoryPicker.visuals[visual],
        });
        view.directoryPicker.visual = visual;
      }
    }

    view.visualState = next;
  }

  getFieldVisualState(item, fieldId, maximumLength) {
    const rawDisplayValue = item.kind === "select" ? item.getLabel() : item.get();
    const displayValue = item.sensitive ? maskFieldValue(rawDisplayValue) : rawDisplayValue;
    const focused = this.focusId === fieldId;
    const placeholder = displayValue.length === 0 && !(item.kind === "text" && focused);
    const dropTarget = this.externalDropHoverId === fieldId;
    return {
      frame: dropTarget ? "dropTarget" : focused ? "focused" : "normal",
      fill: dropTarget ? "dropTarget" : focused ? "focused" : "normal",
      value: truncate(placeholder ? item.placeholder : displayValue, maximumLength),
      placeholder,
      focused,
      dropTarget,
      caretVisible: item.kind === "text" && focused,
      arrow: item.kind === "select" ? (this.openSelectId === fieldId ? "▴" : "▾") : null,
    };
  }

  async drawButton(item, x, y, width, height) {
    const secondary = item.variant === "secondary";
    const visuals = await this.createRoundedVisuals(width, height, {
      normal: secondary ? this.colors.buttonSecondary : this.colors.button,
      focused: secondary ? this.colors.buttonSecondaryFocused : this.colors.buttonFocused,
      pressed: secondary ? this.colors.buttonSecondaryPressed : this.colors.buttonPressed,
    });
    const visualState = this.getButtonVisualState(item.id);
    const background = await this.roundedRectangle(
      x,
      y,
      width,
      height,
      visuals[visualState],
      true,
    );
    await this.text(
      centeredTextX(x, width, item.label, BUTTON_TEXT_SIZE),
      y + Math.max(12, Math.round((height - BUTTON_TEXT_SIZE) / 2)),
      item.label,
      {
        size: BUTTON_TEXT_SIZE,
      weight: "bold",
      color: secondary ? this.colors.text : this.colors.buttonText,
      },
    );
    this.buttonViews.set(item.id, { background, visuals, visualState });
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

    const visualState = this.getButtonVisualState(buttonId);
    if (view.visualState === visualState) {
      return;
    }
    await this.updateNode(view.background, { visual: view.visuals[visualState] });
    view.visualState = visualState;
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

  async closeSelectMenu({ refreshField = true } = {}) {
    const previousSelectId = this.openSelectId;
    this.openSelectId = null;
    await this.removeMenuRoot();

    if (refreshField && previousSelectId !== null) {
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
    if (this.openSelectId === null || this.contentRoot === null || this.paneMetrics === null) {
      return;
    }

    const selection = this.selectLayouts.find((candidate) => candidate.item.id === this.openSelectId);
    if (selection === undefined) {
      this.openSelectId = null;
      return;
    }

    await this.removeMenuRoot();
    const pane = this.paneMetrics.content;
    this.menuRoot = await this.createChildRoot(100, this.contentRoot, {
      x: 0,
      y: 0,
      width: pane.documentWidth,
      height: pane.documentHeight,
    });

    const optionHeight = 44;
    const menuHeight = selection.item.options.length * optionHeight + 8;
    const belowY = selection.y + selection.height + 4;
    const visibleBottom = this.scroll.contentY + pane.viewportHeight;
    const menuY = belowY + menuHeight <= visibleBottom
      ? belowY
      : Math.max(this.scroll.contentY, selection.y - menuHeight - 4);

    await this.withDrawRoot(this.menuRoot, async () => {
      await this.drawCard(selection.x, menuY, selection.width, menuHeight, { color: this.colors.menu });
      for (const [index, option] of selection.item.options.entries()) {
        const optionY = menuY + 4 + index * optionHeight;
        await this.rectangle(
          selection.x + 4,
          optionY,
          selection.width - 8,
          optionHeight - 2,
          option.id === selection.item.get() ? this.colors.menuOptionSelected : this.colors.menuOption,
          true,
        );
        await this.text(selection.x + 16, optionY + 12, option.label, {
          size: CONTROL_TEXT_SIZE,
          color: this.colors.text,
        });
      }
    });

    this.registerMenuHitBox({
      x: selection.x,
      y: menuY,
      width: selection.width,
      height: menuHeight,
      activate: async () => undefined,
    });

    for (const [index, option] of selection.item.options.entries()) {
      const optionY = menuY + 4 + index * optionHeight;
      this.registerMenuHitBox({
        x: selection.x + 4,
        y: optionY,
        width: selection.width - 8,
        height: optionHeight - 2,
        activate: async () => {
          selection.item.set(option.id);
          if (await selection.item.onChange?.(selection.item)) {
            return;
          }
          await this.setFocus(selection.item.id);
          await this.closeSelectMenu();
          await this.refreshSelectDependents(selection.item.id);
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

  async drawPaneScrollbar(paneName, viewportRoot) {
    const pane = this.paneMetrics[paneName];
    if (!pane.showVertical) {
      return;
    }

    const scrollKey = paneName === "sidebar" ? "sidebarY" : "contentY";
    const thumbKey = paneName === "sidebar" ? "sidebarThumb" : "contentThumb";
    const thumbHitBoxKey = paneName === "sidebar" ? "sidebarThumbHitBox" : "contentThumbHitBox";
    const trackX = pane.documentWidth;
    const thumbHeight = scrollbarThumbLength(pane.viewportHeight, pane.documentHeight);
    const thumbY = scrollbarThumbOffset(this.scroll[scrollKey], pane.maxY, pane.viewportHeight, thumbHeight);

    await this.withDrawRoot(viewportRoot, async () => {
      await this.rectangle(trackX, 0, SCROLLBAR_SIZE, pane.viewportHeight, this.colors.scrollTrack, true);
      this.scrollViews[thumbKey] = await this.rectangle(
        trackX + 2,
        thumbY,
        SCROLLBAR_SIZE - 4,
        thumbHeight,
        this.colors.scrollThumb,
        true,
      );
    });

    const trackHitBox = {
      paneName,
      localX: trackX,
      localY: 0,
      x: 0,
      y: 0,
      width: SCROLLBAR_SIZE,
      height: pane.viewportHeight,
      activate: async (position) => {
        const currentMetrics = this.getScrollMetrics();
        const currentPaneMetrics = this.getPaneScrollMetrics(this.layout ?? this.getLayout(currentMetrics));
        const currentPane = currentPaneMetrics[paneName];
        const bounds = this.getPaneScreenBounds(paneName, currentPaneMetrics);
        await this.setScrollPosition(
          {
            ...this.scroll,
            [scrollKey]: scrollbarProgress(
              position.y - bounds.y,
              currentPane.viewportHeight,
              scrollbarThumbLength(currentPane.viewportHeight, currentPane.documentHeight),
            ) * currentPane.maxY,
          },
          currentMetrics,
          currentPaneMetrics,
          new Set([paneName]),
        );
      },
    };
    const thumbHitBox = {
      paneName,
      localX: trackX + 2,
      localY: thumbY,
      x: 0,
      y: 0,
      width: SCROLLBAR_SIZE - 4,
      height: thumbHeight,
      activate: async (position) => {
        const currentHitBox = this.scrollViews[thumbHitBoxKey];
        await this.startScrollbarDrag(
          paneName,
          position,
          currentHitBox?.y ?? thumbY,
          currentHitBox?.height ?? thumbHeight,
        );
      },
    };
    this.scrollViews[thumbHitBoxKey] = thumbHitBox;
    this.syncPaneScrollbarHitBox(trackHitBox, paneName);
    this.syncPaneScrollbarHitBox(thumbHitBox, paneName);
    this.viewportHitBoxes.push(trackHitBox, thumbHitBox);
  }

  async rebuildScrollbars(metrics) {
    await this.removeNode(this.chromeRoot);
    this.chromeRoot = null;
    this.viewportHitBoxes = this.viewportHitBoxes.filter((hitBox) => hitBox.paneName !== undefined);
    this.scrollViews.horizontalThumb = null;
    this.scrollViews.horizontalThumbHitBox = null;
    this.chromeMetrics = metrics;
    this.scrollDrag = null;

    if (!metrics.showHorizontal) {
      return;
    }

    const chrome = await this.createNode(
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
    await this.drawHorizontalScrollbar(metrics);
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
        const paneMetrics = this.getPaneScrollMetrics(this.layout ?? this.getLayout(metrics));
        await this.setScrollPosition(
          {
            ...this.scroll,
            x: scrollbarProgress(position.x, width, thumbWidth) * metrics.maxX,
          },
          metrics,
          paneMetrics,
          new Set(["horizontal"]),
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
    const pointerOffset = axis === "horizontal" ? position.x : position.y;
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
    const paneMetrics = this.getPaneScrollMetrics(this.layout ?? this.getLayout(metrics));
    if (drag.axis === "sidebar" || drag.axis === "content") {
      const pane = paneMetrics[drag.axis];
      if (!pane.showVertical) {
        await this.endScrollDrag();
        return;
      }

      const scrollKey = drag.axis === "sidebar" ? "sidebarY" : "contentY";
      const bounds = this.getPaneScreenBounds(drag.axis, paneMetrics);
      const thumbLength = scrollbarThumbLength(pane.viewportHeight, pane.documentHeight);
      const nextPosition = scrollbarDragProgress(
        position.y - bounds.y,
        drag.grabOffset,
        pane.viewportHeight,
        thumbLength,
      ) * pane.maxY;
      await this.setScrollPosition(
        { ...this.scroll, [scrollKey]: nextPosition },
        metrics,
        paneMetrics,
        new Set([drag.axis]),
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
        paneMetrics,
        new Set(["horizontal"]),
      );
    }
  }

  async setScrollPosition(next, metrics, paneMetrics, changedAxes = null) {
    const position = {
      x: clamp(next.x, 0, metrics.maxX),
      sidebarY: clamp(next.sidebarY, 0, paneMetrics.sidebar.maxY),
      contentY: clamp(next.contentY, 0, paneMetrics.content.maxY),
    };
    if (
      position.x === this.scroll.x &&
      position.sidebarY === this.scroll.sidebarY &&
      position.contentY === this.scroll.contentY
    ) {
      return;
    }

    this.scroll = position;
    this.scrollTarget = { ...position };
    await this.updateScrollPosition(metrics, paneMetrics, changedAxes);
  }

  async endScrollDrag() {
    if (this.scrollDrag === null) {
      return;
    }

    const { axis } = this.scrollDrag;
    if (
      this.scroll.x !== this.scrollTarget.x ||
      this.scroll.sidebarY !== this.scrollTarget.sidebarY ||
      this.scroll.contentY !== this.scrollTarget.contentY
    ) {
      this.scroll = { ...this.scrollTarget };
      const metrics = this.getScrollMetrics();
      await this.updateScrollPosition(
        metrics,
        this.getPaneScrollMetrics(this.layout ?? this.getLayout(metrics)),
        new Set([axis]),
      );
    }
    this.scrollDrag = null;
    await this.updateScrollThumbAppearance(axis, false);
  }

  async updateScrollThumbAppearance(axis, active) {
    const node = axis === "sidebar"
      ? this.scrollViews.sidebarThumb
      : axis === "content"
        ? this.scrollViews.contentThumb
        : this.scrollViews.horizontalThumb;
    await this.updateNode(node, {
      visual: {
        kind: "rectangle",
        color: active ? this.colors.scrollThumbActive : this.colors.scrollThumb,
      },
    });
  }

  async updateScrollPosition(metrics, paneMetrics, changedAxes = null) {
    const updates = this.collectScrollPositionUpdates(metrics, paneMetrics, changedAxes);
    if (updates.length === 0) {
      return;
    }

    if (this.sceneWriter === null && this.supportsPresentation()) {
      this.client.presentScene(updates.map((update) => ({
        ...update,
        node: resolveSceneNode(update.node),
      })));
      return;
    }

    for (const update of updates) {
      await this.updateNode(update.node, { properties: update.properties });
    }
  }

  collectScrollPositionUpdates(metrics, paneMetrics, changedAxes = null) {
    const updates = [];
    const hasChanged = (axis) => changedAxes === null || changedAxes.has(axis);

    if (this.root !== null && hasChanged("horizontal")) {
      updates.push({
        node: this.root,
        properties: {
          x: scrollTranslation(this.scroll.x),
        },
      });
    }

    if (this.tabsRoot !== null && hasChanged("sidebar")) {
      updates.push({
        node: this.tabsRoot,
        properties: { y: scrollTranslation(this.scroll.sidebarY) },
      });
    }

    if (this.contentRoot !== null && hasChanged("content")) {
      updates.push({
        node: this.contentRoot,
        properties: { y: scrollTranslation(this.scroll.contentY) },
      });
    }

    if (
      hasChanged("sidebar") &&
      paneMetrics.sidebar.showVertical &&
      this.scrollViews.sidebarThumb !== null
    ) {
      const thumbHeight = scrollbarThumbLength(
        paneMetrics.sidebar.viewportHeight,
        paneMetrics.sidebar.documentHeight,
      );
      const thumbY = scrollbarThumbOffset(
        this.scroll.sidebarY,
        paneMetrics.sidebar.maxY,
        paneMetrics.sidebar.viewportHeight,
        thumbHeight,
      );
      updates.push({
        node: this.scrollViews.sidebarThumb,
        properties: {
          y: thumbY,
        },
      });
      if (this.scrollViews.sidebarThumbHitBox !== null) {
        this.scrollViews.sidebarThumbHitBox.localY = thumbY;
        this.scrollViews.sidebarThumbHitBox.height = thumbHeight;
        this.syncPaneScrollbarHitBox(this.scrollViews.sidebarThumbHitBox, "sidebar", paneMetrics);
      }
    }

    if (
      hasChanged("content") &&
      paneMetrics.content.showVertical &&
      this.scrollViews.contentThumb !== null
    ) {
      const thumbHeight = scrollbarThumbLength(
        paneMetrics.content.viewportHeight,
        paneMetrics.content.documentHeight,
      );
      const thumbY = scrollbarThumbOffset(
        this.scroll.contentY,
        paneMetrics.content.maxY,
        paneMetrics.content.viewportHeight,
        thumbHeight,
      );
      updates.push({
        node: this.scrollViews.contentThumb,
        properties: {
          y: thumbY,
        },
      });
      if (this.scrollViews.contentThumbHitBox !== null) {
        this.scrollViews.contentThumbHitBox.localY = thumbY;
        this.scrollViews.contentThumbHitBox.height = thumbHeight;
        this.syncPaneScrollbarHitBox(this.scrollViews.contentThumbHitBox, "content", paneMetrics);
      }
    }

    if (hasChanged("horizontal")) {
      this.syncPaneScrollbarHitBoxes(paneMetrics);
    }

    if (
      hasChanged("horizontal") &&
      this.chromeMetrics !== null &&
      this.chromeMetrics.showHorizontal === metrics.showHorizontal &&
      this.chromeMetrics.contentViewportWidth === metrics.contentViewportWidth &&
      this.chromeMetrics.contentViewportHeight === metrics.contentViewportHeight &&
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
      updates.push({
        node: this.scrollViews.horizontalThumb,
        properties: {
          x: thumbX,
        },
      });
      if (this.scrollViews.horizontalThumbHitBox !== null) {
        this.scrollViews.horizontalThumbHitBox.x = thumbX;
        this.scrollViews.horizontalThumbHitBox.width = thumbWidth;
      }
    }

    return updates;
  }

  supportsPresentation() {
    return (
      typeof this.client.presentScene === "function" &&
      typeof this.client.hasCapability === "function" &&
      this.client.hasCapability("presentation")
    );
  }

  supportsSceneBatch() {
    return (
      typeof this.client.applySceneBatch === "function" &&
      typeof this.client.hasCapability === "function" &&
      this.client.hasCapability("scene_batch")
    );
  }

  supportsExternalDrop() {
    return (
      typeof this.client.hasCapability === "function" &&
      this.client.hasCapability("external_drop")
    );
  }

  async drawStatus(x, y, width) {
    const maximumLength = charactersForWidth(width - 28, LABEL_TEXT_SIZE, 24);
    await this.drawCard(x, y, width, STATUS_HEIGHT, { muted: true });
    const accent = await this.rectangle(x, y, 4, STATUS_HEIGHT, this.colors[this.status.tone] ?? this.colors.muted, false);
    await this.text(x + 14, y + 10, this.t("section.activity"), {
      size: CAPTION_TEXT_SIZE,
      weight: "bold",
      color: this.colors.muted,
    });
    const text = truncateLines(this.status.message, 2, maximumLength);
    const message = await this.text(
      x + 14,
      y + 32,
      text,
      statusTextStyle(this.status.tone, this.colors),
    );
    await this.text(x + 14, y + 61, this.t("keyboard.help"), {
      size: LABEL_TEXT_SIZE,
      color: this.colors.muted,
    });
    this.statusView = {
      accent,
      message,
      maximumLength,
      text,
      tone: this.status.tone,
    };
  }

  async refreshStatus() {
    if (this.statusView === null) {
      return;
    }

    const text = truncateLines(this.status.message, 2, this.statusView.maximumLength);
    const changes = {};

    if (this.statusView.text !== text) {
      changes.text = text;
    }
    if (this.statusView.tone !== this.status.tone) {
      changes.textStyle = statusTextStyle(this.status.tone, this.colors);
      await this.updateNode(this.statusView.accent, {
        visual: { kind: "rectangle", color: this.colors[this.status.tone] ?? this.colors.muted },
      });
    }
    if (Object.keys(changes).length === 0) {
      return;
    }

    await this.updateNode(this.statusView.message, changes);
    this.statusView.text = text;
    this.statusView.tone = this.status.tone;
  }

  async updateRepositoryPreview() {
    if ((this.activeTab !== "repository" && this.activeTab !== "publish") || this.previewView === null) {
      return;
    }

    const tab = this.activeTab;
    const text = truncate(this.workflowPreview(tab), this.previewMaximumLength);
    if (this.previewView.text === text) {
      return;
    }

    await this.updateNode(this.previewView.node, { text });
    this.previewView.text = text;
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

  async checkTool(toolId) {
    const tool = this.getToolCheck(toolId);
    if (tool === undefined) {
      return;
    }

    let available = false;
    try {
      available = await this.operations.commandExists(tool.command);
    } catch {
      available = false;
    }

    this.toolStates[toolId] = available ? "available" : "unavailable";
    this.setStatus(
      available
        ? this.t("status.toolAvailable", { tool: tool.label })
        : this.t("status.toolUnavailable", { tool: tool.label }),
      available ? "success" : "warning",
    );
    await this.refreshToolState(toolId);
    await this.refreshStatus();
  }

  async refreshToolState(toolId) {
    const view = this.toolStateViews.get(toolId);
    if (view === undefined || this.activeTab !== "settings") {
      return;
    }

    const presentation = this.getToolStatePresentation(toolId);
    const text = truncate(presentation.message, view.maximumLength);
    const changes = {};
    if (view.text !== text) {
      changes.text = text;
    }
    if (view.tone !== presentation.tone) {
      changes.textStyle = toolStateTextStyle(presentation.tone, this.colors);
    }
    if (Object.keys(changes).length === 0) {
      return;
    }

    await this.updateNode(view.node, changes);
    view.text = text;
    view.tone = presentation.tone;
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
    hitBox.scope = scope ?? "base";
    this.hitBoxes.push(hitBox);
    if (scope === "content") {
      this.contentHitBoxes.push(hitBox);
    }
  }

  registerMenuHitBox(hitBox) {
    hitBox.scope = "content";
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

  captureSceneState() {
    return {
      backdropRoot: this.backdropRoot,
      root: this.root,
      brandingRoot: this.brandingRoot,
      sidebarViewportRoot: this.sidebarViewportRoot,
      tabsRoot: this.tabsRoot,
      contentViewportRoot: this.contentViewportRoot,
      contentRoot: this.contentRoot,
      statusRoot: this.statusRoot,
      menuRoot: this.menuRoot,
      chromeRoot: this.chromeRoot,
      drawRoot: this.drawRoot,
      hitBoxes: this.hitBoxes,
      contentHitBoxes: this.contentHitBoxes,
      menuHitBoxes: this.menuHitBoxes,
      viewportHitBoxes: this.viewportHitBoxes,
      selectLayouts: this.selectLayouts,
      fieldViews: this.fieldViews,
      buttonViews: this.buttonViews,
      buttonHitBoxes: this.buttonHitBoxes,
      tabViews: this.tabViews,
      statusView: this.statusView,
      accountStateView: this.accountStateView,
      toolStateViews: this.toolStateViews,
      previewView: this.previewView,
      previewMaximumLength: this.previewMaximumLength,
      pressedButtonId: this.pressedButtonId,
      openSelectId: this.openSelectId,
      scrollDrag: this.scrollDrag,
      scrollViews: this.scrollViews,
      externalDropTargets: this.externalDropTargets,
      externalDropHoverId: this.externalDropHoverId,
      directoryPickerFieldId: this.directoryPickerFieldId,
      chromeMetrics: this.chromeMetrics,
      paneMetrics: this.paneMetrics,
      roundedImageCache: this.roundedImageCache,
      layout: this.layout,
      scroll: this.scroll,
      scrollTarget: this.scrollTarget,
    };
  }

  restoreSceneState(state) {
    this.backdropRoot = state.backdropRoot;
    this.root = state.root;
    this.brandingRoot = state.brandingRoot;
    this.sidebarViewportRoot = state.sidebarViewportRoot;
    this.tabsRoot = state.tabsRoot;
    this.contentViewportRoot = state.contentViewportRoot;
    this.contentRoot = state.contentRoot;
    this.statusRoot = state.statusRoot;
    this.menuRoot = state.menuRoot;
    this.chromeRoot = state.chromeRoot;
    this.drawRoot = state.drawRoot;
    this.hitBoxes = state.hitBoxes;
    this.contentHitBoxes = state.contentHitBoxes;
    this.menuHitBoxes = state.menuHitBoxes;
    this.viewportHitBoxes = state.viewportHitBoxes;
    this.selectLayouts = state.selectLayouts;
    this.fieldViews = state.fieldViews;
    this.buttonViews = state.buttonViews;
    this.buttonHitBoxes = state.buttonHitBoxes;
    this.tabViews = state.tabViews;
    this.statusView = state.statusView;
    this.accountStateView = state.accountStateView;
    this.toolStateViews = state.toolStateViews;
    this.previewView = state.previewView;
    this.previewMaximumLength = state.previewMaximumLength;
    this.pressedButtonId = state.pressedButtonId;
    this.openSelectId = state.openSelectId;
    this.scrollDrag = state.scrollDrag;
    this.scrollViews = state.scrollViews;
    this.externalDropTargets = state.externalDropTargets;
    this.externalDropHoverId = state.externalDropHoverId;
    this.directoryPickerFieldId = state.directoryPickerFieldId;
    this.chromeMetrics = state.chromeMetrics;
    this.paneMetrics = state.paneMetrics;
    this.roundedImageCache = state.roundedImageCache;
    this.layout = state.layout;
    this.scroll = state.scroll;
    this.scrollTarget = state.scrollTarget;
  }

  resetSceneState() {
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
    this.toolStateViews = new Map();
    this.previewView = null;
    this.previewMaximumLength = 92;
    this.pressedButtonId = null;
    this.scrollViews = {
      sidebarThumb: null,
      contentThumb: null,
      horizontalThumb: null,
      sidebarThumbHitBox: null,
      contentThumbHitBox: null,
    };
    this.externalDropTargets = [];
    this.externalDropHoverId = null;
    this.directoryPickerFieldId = null;
    this.chromeMetrics = null;
    this.paneMetrics = null;
    this.drawRoot = null;
    this.chromeRoot = null;
    this.menuRoot = null;
    this.statusRoot = null;
    this.contentRoot = null;
    this.contentViewportRoot = null;
    this.tabsRoot = null;
    this.sidebarViewportRoot = null;
    this.brandingRoot = null;
    this.root = null;
    this.backdropRoot = null;
    this.roundedImageCache = new Map();
  }

  getSceneRootNodes(state) {
    return [...new Set(
      [state.chromeRoot, state.root, state.backdropRoot]
        .filter((node) => node !== null && node !== undefined)
        .map((node) => resolveSceneNode(node)),
    )];
  }

  async removeSceneImages(state) {
    for (const image of new Set(state.roundedImageCache.values())) {
      await this.removeImage(image);
    }
  }

  async removeNewRoundedImages(previousImages) {
    for (const [key, image] of this.roundedImageCache) {
      if (!previousImages.has(key)) {
        await this.removeImage(image);
      }
    }
  }

  async clearScene() {
    const scene = this.captureSceneState();
    this.resetSceneState();
    for (const node of this.getSceneRootNodes(scene)) {
      await this.removeNode(node);
    }
    await this.removeSceneImages(scene);
  }

  async createNode(node, options = {}) {
    if (this.sceneWriter !== null) {
      return this.sceneWriter.createNode(node, options);
    }
    const resolvedOptions = options.parent === undefined
      ? options
      : { ...options, parent: resolveSceneNode(options.parent) };
    return this.client.createNode(node, resolvedOptions);
  }

  async updateNode(node, changes) {
    if (node === null || node === undefined) {
      return;
    }
    if (this.sceneWriter !== null) {
      await this.sceneWriter.setNode(node, changes);
      return;
    }
    if (typeof this.client.setNode !== "function") {
      return;
    }
    await this.client.setNode(resolveSceneNode(node), changes);
  }

  async removeNode(node) {
    if (node === null || node === undefined) {
      return;
    }
    if (this.sceneWriter !== null) {
      await this.sceneWriter.removeNode(node);
      return;
    }
    if (typeof this.client.removeNode !== "function") {
      return;
    }
    try {
      await this.client.removeNode(resolveSceneNode(node));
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
    const node = await this.createNode(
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

  async roundedRectangle(x, y, width, height, visual, interactive, externalDropEnabled = false) {
    const properties = {
      x,
      y,
      width,
      height,
      inputPassthrough: !interactive,
      ...(externalDropEnabled ? { externalDropEnabled: true } : {}),
    };
    const definition = visual.kind === "image"
      ? { kind: "image", properties, image: visual.image }
      : { kind: "rectangle", properties, color: visual.color };
    const node = await this.createNode(definition, { parent: this.drawRoot ?? this.root });
    return node.node;
  }

  async chromeRectangle(x, y, width, height, color, interactive) {
    const node = await this.createNode(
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

  async image(x, y, width, height, image) {
    const node = await this.createNode(
      {
        kind: "image",
        properties: {
          x,
          y,
          width,
          height,
          inputPassthrough: true,
        },
        image,
      },
      { parent: this.drawRoot ?? this.root },
    );
    return node.node;
  }

  async createTextNode(x, y, value, style) {
    return this.createNode(
      {
        kind: "text",
        properties: { x, y, inputPassthrough: true },
        text: value,
        style,
      },
      { parent: this.drawRoot ?? this.root },
    );
  }

  async text(x, y, value, style) {
    const node = await this.createTextNode(x, y, value, style);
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

function acceptsDirectoryDrop(item) {
  return item.kind === "text" && DIRECTORY_FIELD_IDS.has(item.id);
}

function textCaretX(x, width, visualState) {
  const valueWidth = visualState.placeholder
    ? 0
    : estimatedTextWidth(visualState.value, CONTROL_TEXT_SIZE);
  return Math.min(x + width - 20, x + 14 + valueWidth);
}

function directoryPickerVisualName(visualState) {
  if (visualState.dropTarget) {
    return "dropTarget";
  }
  return visualState.focused ? "focused" : "normal";
}

function sameSceneNode(left, right) {
  try {
    return resolveSceneNode(left) === resolveSceneNode(right);
  } catch {
    return false;
  }
}

async function resolveDroppedDirectory(files) {
  for (const file of files) {
    if (typeof file?.uri !== "string" || !file.uri.startsWith("file:")) {
      continue;
    }
    try {
      const directory = fileURLToPath(file.uri);
      if ((await stat(directory)).isDirectory()) {
        return directory;
      }
    } catch {
    }
  }
  return null;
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

function actionItem(id, label, activate, { variant = "primary", ...properties } = {}) {
  return { id, label, kind: "action", activate, variant, ...properties };
}

function tabLabelStyle(active, colors) {
  return {
    size: CONTROL_TEXT_SIZE,
    weight: active ? "bold" : "normal",
    color: active ? colors.text : colors.muted,
  };
}

function fieldValueStyle(placeholder, colors) {
  return {
    size: CONTROL_TEXT_SIZE,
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
    size: LABEL_TEXT_SIZE,
    color: colors[tone] ?? colors.muted,
  };
}

function accountStateTextStyle(tone, colors) {
  return {
    size: BODY_TEXT_SIZE,
    color: colors[tone] ?? colors.muted,
  };
}

function toolStateTextStyle(tone, colors) {
  return {
    size: LABEL_TEXT_SIZE,
    weight: "bold",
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

function charactersForWidth(width, fontSize, minimum) {
  return Math.max(minimum, Math.floor(Math.max(1, width) / (fontSize * 0.54)));
}

function estimatedTextWidth(value, size) {
  return Array.from(value).length * size * 0.54;
}

function validTextWidth(value) {
  return Number.isFinite(value) && value > 0;
}

function isInside(position, bounds) {
  return (
    position.x >= bounds.x &&
    position.x <= bounds.x + bounds.width &&
    position.y >= bounds.y &&
    position.y <= bounds.y + bounds.height
  );
}

function distanceToInterval(value, minimum, maximum) {
  if (value < minimum) {
    return minimum - value;
  }
  if (value > maximum) {
    return value - maximum;
  }
  return 0;
}

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value));
}

function centeredTextX(x, width, value, size) {
  const estimatedWidth = estimatedTextWidth(value, size);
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
