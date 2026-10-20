import { commandExists, formatCommand, runCaptured, runInteractive } from "./commands.js";
import { getLanguageOptions, translate } from "./i18n.js";
import { getLicenseOptions, writeLicenseFile } from "./licenses.js";
import {
  buildAuthStatusCommand,
  buildCreateRepositoryCommand,
  buildSshLoginCommand,
  getProviderOptions,
  getVisibilityOptions,
  validateRepositoryForm,
} from "./repository.js";
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from "./settings.js";
import { getTheme, getThemeOptions } from "./themes.js";

const TAB_IDS = Object.freeze(["repository", "license", "ssh", "settings"]);

const MIN_APP_WIDTH = 760;
const MIN_APP_HEIGHT = 640;
const CONTENT_MAX_WIDTH = 1_120;
const BACKDROP_EXTENT = 32_768;
const SCROLLBAR_SIZE = 16;
const SCROLL_LINE_STEP = 48;
const RESIZE_SETTLE_DELAY_MS = 150;
const BUTTON_RADIUS = 9;

export class ForegitApp {
  constructor(client, { settingsStore = { load: loadSettings, save: saveSettings } } = {}) {
    this.client = client;
    this.settingsStore = settingsStore;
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
      provider: "github",
      name: "",
      namespace: "",
      description: "",
      visibility: "private",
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
      await this.updateRepositoryPreview();
    }
  }

  getFocusItems() {
    const localize = (key, values) => this.t(key, values);

    if (this.activeTab === "repository") {
      return [
        selectItem("repository.provider", this.t("repository.provider"), this.repository, "provider", getProviderOptions()),
        textItem("repository.name", this.t("repository.name"), this.repository, "name", this.t("repository.namePlaceholder")),
        textItem(
          "repository.namespace",
          this.t("repository.namespace"),
          this.repository,
          "namespace",
          this.t("repository.optionalPlaceholder"),
        ),
        selectItem(
          "repository.visibility",
          this.t("repository.visibility"),
          this.repository,
          "visibility",
          getVisibilityOptions(localize),
        ),
        textItem(
          "repository.description",
          this.t("repository.description"),
          this.repository,
          "description",
          this.t("repository.optionalPlaceholder"),
        ),
        actionItem("repository.create", this.t("repository.create"), () => this.createRepository()),
      ];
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

    if (this.activeTab === "ssh") {
      return [
        actionItem("ssh.github.login", this.t("ssh.githubLogin"), () => this.startSshLogin("github")),
        actionItem("ssh.github.status", this.t("ssh.githubStatus"), () => this.checkAuthStatus("github")),
        actionItem("ssh.gitlab.login", this.t("ssh.gitlabLogin"), () => this.startSshLogin("gitlab")),
        actionItem("ssh.gitlab.status", this.t("ssh.gitlabStatus"), () => this.checkAuthStatus("gitlab")),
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
      await this.text(layout.contentX, layout.titleY, "foregit", {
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
    const appHeight = Math.max(MIN_APP_HEIGHT, contentViewportHeight);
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
    } else if (this.activeTab === "license") {
      await this.drawLicense(x, y, width);
    } else if (this.activeTab === "ssh") {
      await this.drawSsh(x, y, width);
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
  }

  async drawRepository(x, y, width) {
    await this.text(x, y, this.t("repository.intro"), {
      size: 16,
      color: this.colors.muted,
    });

    const fields = this.getFocusItems().filter((item) => item.kind !== "action");
    for (const [index, field] of fields.entries()) {
      await this.drawField(field, x, y + 36 + index * 57, width);
    }

    const action = this.getFocusItems().find((item) => item.id === "repository.create");
    const actionY = y + 36 + fields.length * 57 + 2;
    const actionWidth = clamp(Math.round(width * 0.34), 240, 320);
    const previewX = x + actionWidth + 24;
    const previewMaximumLength = Math.max(24, Math.floor((width - actionWidth - 24) / 8));
    await this.drawButton(action, x, actionY, actionWidth, 42);
    this.previewNode = await this.text(
      previewX,
      actionY + 13,
      truncate(
        safeCommandPreview(
          () => buildCreateRepositoryCommand(this.repository, (key, values) => this.t(key, values)),
          (key, values) => this.t(key, values),
        ),
        previewMaximumLength,
      ),
      { size: 13, color: this.colors.muted },
    );
    this.previewMaximumLength = previewMaximumLength;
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

  async drawSsh(x, y, width) {
    await this.text(x, y, this.t("ssh.intro"), {
      size: 15,
      color: this.colors.muted,
    });
    await this.text(x, y + 28, this.t("ssh.privacy"), {
      size: 15,
      color: this.colors.warning,
    });

    const items = this.getFocusItems();
    const gap = 16;
    const primaryWidth = Math.round((width - gap) * 0.58);
    const secondaryWidth = width - gap - primaryWidth;
    const secondaryX = x + primaryWidth + gap;
    await this.drawButton(items[0], x, y + 82, primaryWidth, 46);
    await this.drawButton(items[1], secondaryX, y + 82, secondaryWidth, 46);
    await this.drawButton(items[2], x, y + 150, primaryWidth, 46);
    await this.drawButton(items[3], secondaryX, y + 150, secondaryWidth, 46);
    await this.text(x, y + 236, "GitHub: gh auth login --web --git-protocol ssh", {
      size: 14,
      color: this.colors.muted,
    });
    await this.text(x, y + 262, "GitLab: glab auth login --web --git-protocol ssh", {
      size: 14,
      color: this.colors.muted,
    });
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
    const displayValue = item.kind === "select" ? item.getLabel() : item.get();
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

    const displayValue = view.item.kind === "select" ? view.item.getLabel() : view.item.get();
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
    if (this.activeTab !== "repository" || this.previewNode === null) {
      return;
    }

    await this.updateNode(this.previewNode, {
      text: truncate(
        safeCommandPreview(
          () => buildCreateRepositoryCommand(this.repository, (key, values) => this.t(key, values)),
          (key, values) => this.t(key, values),
        ),
        this.previewMaximumLength,
      ),
      textStyle: { size: 13, color: this.colors.muted },
    });
  }

  async createRepository() {
    const localize = (key, values) => this.t(key, values);
    const errors = validateRepositoryForm(this.repository, localize);
    if (errors.length > 0) {
      this.setStatus(errors.join(" "), "error");
      await this.refreshStatus();
      return;
    }

    await this.runCapturedOperation(
      buildCreateRepositoryCommand(this.repository, localize),
      this.t("status.repositoryCreated"),
    );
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
    if (!(await commandExists(operation.command))) {
      this.setStatus(this.t("status.commandUnavailable", { command: operation.command }), "error");
      await this.refreshStatus();
      return;
    }

    this.sceneSuspended = true;
    await this.clearScene();
    console.log(`foregit: complete authentication with ${formatCommand(operation.command, operation.args)}`);

    let result;
    try {
      result = await runInteractive(operation.command, operation.args);
    } finally {
      this.sceneSuspended = false;
    }

    if (result.code === 0) {
      this.setStatus(this.t("status.sshCompleted", { provider }), "success");
    } else {
      this.setStatus(commandFailureMessage(result, (key, values) => this.t(key, values)), "error");
    }
    await this.queueRender();
  }

  async checkAuthStatus(provider) {
    await this.runCapturedOperation(
      buildAuthStatusCommand(provider),
      this.t("status.authenticated", { provider }),
      this.t("status.notAuthenticated", { provider }),
    );
  }

  async runCapturedOperation(operation, successMessage, failureMessage = null) {
    if (!(await commandExists(operation.command))) {
      this.setStatus(this.t("status.commandUnavailable", { command: operation.command }), "error");
      await this.refreshStatus();
      return;
    }

    this.setStatus(this.t("status.running", { command: formatCommand(operation.command, operation.args) }), "warning");
    await this.refreshStatus();
    const result = await runCaptured(operation.command, operation.args);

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

function textItem(id, label, target, key, placeholder) {
  return {
    id,
    label,
    kind: "text",
    placeholder,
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

function statusTextStyle(tone, colors) {
  return {
    size: 14,
    color: colors[tone] ?? colors.muted,
  };
}

function safeCommandPreview(createOperation, translate = (key) => key) {
  try {
    const operation = createOperation();
    return formatCommand(operation.command, operation.args);
  } catch {
    return translate("preview.incomplete");
  }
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
