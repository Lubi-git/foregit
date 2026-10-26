import assert from "node:assert/strict";
import test from "node:test";

import { ForegitApp } from "../src/foregit-app.js";

function createSceneClient({
  presentation = false,
  sceneBatch = false,
  externalDrop = false,
  brandTitleMetrics = undefined,
} = {}) {
  const created = [];
  const batches = [];
  const updated = [];
  const presented = [];
  const removed = [];
  const uploaded = [];
  const removedImages = [];
  let nextNode = 0;
  let nextImage = 0;

  let nextBatchFailure = null;
  const capabilities = new Set();
  if (presentation) {
    capabilities.add("presentation");
  }
  if (sceneBatch) {
    capabilities.add("scene_batch");
  }
  if (externalDrop) {
    capabilities.add("external_drop");
  }

  return {
    created,
    batches,
    updated,
    presented,
    removed,
    uploaded,
    removedImages,
    createNode: async (definition, options) => {
      const node = `node-${nextNode}`;
      nextNode += 1;
      created.push({ definition, options, node });
      if (definition.kind === "text" && definition.text === "Foregit" && brandTitleMetrics !== undefined) {
        return { node, textMetrics: brandTitleMetrics };
      }
      return { node };
    },
    setNode: async (node, changes) => {
      updated.push({ node, changes });
    },
    hasCapability: (capability) => capabilities.has(capability),
    failNextSceneBatch: (error = new Error("scene batch rejected")) => {
      nextBatchFailure = error;
    },
    applySceneBatch: async (batch) => {
      const operations = batch.operations;
      batches.push(operations);
      if (nextBatchFailure !== null) {
        const error = nextBatchFailure;
        nextBatchFailure = null;
        throw error;
      }

      const nodes = {};
      for (const operation of operations) {
        if (operation.op !== "create_node") {
          continue;
        }
        const node = `node-${nextNode}`;
        nextNode += 1;
        const createdNode = { node };
        if (
          operation.node.kind === "text" &&
          operation.node.text === "Foregit" &&
          brandTitleMetrics !== undefined
        ) {
          createdNode.textMetrics = brandTitleMetrics;
        }
        nodes[operation.alias] = createdNode;
      }
      return { nodes, operations: [] };
    },
    presentScene: (updates) => {
      presented.push([...updates]);
      return `presentation-${presented.length}`;
    },
    removeNode: async (node) => {
      removed.push(node);
    },
    uploadImage: async (image) => {
      const handle = `image-${nextImage}`;
      nextImage += 1;
      uploaded.push({ image, handle });
      return handle;
    },
    removeImage: async (image) => {
      removedImages.push(image);
    },
  };
}

function contentScreenPosition(app, position) {
  return {
    x: app.paneMetrics.content.x + position.x - app.scroll.x,
    y: app.paneMetrics.content.y + position.y - app.scroll.contentY,
  };
}

function sidebarScreenPosition(app, position) {
  return {
    x: app.paneMetrics.sidebar.x + position.x - app.scroll.x,
    y: app.paneMetrics.sidebar.y + position.y - app.scroll.sidebarY,
  };
}

function sceneNodeHandle(node) {
  return node !== null && typeof node === "object" && "node" in node
    ? node.node
    : node;
}

test("activa un control con el primer clic de escena", async () => {
  const app = new ForegitApp({});
  let activations = 0;
  app.hitBoxes = [
    {
      x: 20,
      y: 30,
      width: 100,
      height: 40,
      activate: async () => {
        activations += 1;
      },
    },
  ];

  await app.handleEvent({
    kind: "scene",
    event: {
      kind: "pointer_press",
      button: { kind: "primary" },
      position: { x: 70, y: 50 },
    },
  });

  assert.equal(activations, 1);
});

test("ignora la entrada de puntero cruda para no duplicar un clic", async () => {
  const app = new ForegitApp({});
  let activations = 0;
  app.hitBoxes = [
    {
      x: 20,
      y: 30,
      width: 100,
      height: 40,
      activate: async () => {
        activations += 1;
      },
    },
  ];

  await app.handleEvent({
    kind: "pointer_press",
    button: { kind: "primary" },
    position: { x: 70, y: 50 },
  });

  assert.equal(activations, 0);
});

test("los botones redondeados se oscurecen mientras el puntero está presionado", async () => {
  const client = createSceneClient();
  const app = new ForegitApp(client);
  app.viewport = { width: 960, height: 640 };

  await app.render();
  const hitBox = app.buttonHitBoxes[0];
  const view = app.buttonViews.get(hitBox.buttonId);
  const image = client.uploaded.find(
    ({ image: source }) => source.width === Math.round(hitBox.width) && source.height === hitBox.height,
  )?.image;

  assert.ok(image !== undefined);
  assert.equal(image.pixels[3], 0);
  assert.equal(image.pixels[(Math.floor(image.height / 2) * image.width + Math.floor(image.width / 2)) * 4 + 3], 255);

  await app.setScrollPosition(
    { ...app.scroll, contentY: app.paneMetrics.content.maxY },
    app.getScrollMetrics(),
    app.paneMetrics,
    new Set(["content"]),
  );
  client.updated.length = 0;
  const buttonPosition = contentScreenPosition(app, {
    x: hitBox.x + 8,
    y: hitBox.y + 8,
  });
  await app.handleEvent({
    kind: "pointer_press",
    button: { kind: "primary" },
    position: buttonPosition,
    modifiers: {},
  });

  assert.equal(app.pressedButtonId, hitBox.buttonId);
  assert.deepEqual(client.updated, [
    {
      node: view.background,
      changes: { visual: view.visuals.pressed },
    },
  ]);

  await app.handleEvent({
    kind: "pointer_release",
    button: { kind: "primary" },
    position: buttonPosition,
    modifiers: {},
  });

  assert.equal(app.pressedButtonId, null);
  assert.deepEqual(client.updated.at(-1), {
    node: view.background,
    changes: { visual: view.visuals.normal },
  });
});

test("solo dibuja de inmediato al recibir el primer tamaño válido", async () => {
  const app = new ForegitApp({});
  let renderCount = 0;
  let deferredResizeCount = 0;
  app.render = async () => {
    renderCount += 1;
  };
  app.scheduleResizeRender = () => {
    deferredResizeCount += 1;
  };

  await app.handleResize({ logicalWidth: 0, logicalHeight: 720 });
  assert.equal(renderCount, 0);

  await app.handleResize({ logicalWidth: 1366.8, logicalHeight: 768.2 });

  assert.equal(renderCount, 1);
  assert.deepEqual(app.viewport, { width: 1366, height: 768 });

  await app.handleResize({ logicalWidth: 1100, logicalHeight: 700 });
  assert.equal(renderCount, 1);
  assert.equal(deferredResizeCount, 1);
});

test("renders a navigable fallback before the host reports its first resize", async () => {
  const app = new ForegitApp({});
  let renders = 0;
  app.queueRender = async () => {
    renders += 1;
    app.hasRendered = true;
  };

  await app.renderInitialFallback();

  assert.deepEqual(app.viewport, { width: 1120, height: 1020 });
  assert.equal(renders, 1);
});

test("mantiene horizontal global y verticales locales cuando el contenido supera la ventana", () => {
  const app = new ForegitApp({});
  app.viewport = { width: 900, height: 600 };

  const metrics = app.getScrollMetrics();
  const paneMetrics = app.getPaneScrollMetrics(app.getLayout(metrics));

  assert.equal(metrics.showVertical, false);
  assert.equal(metrics.showHorizontal, true);
  assert.equal(metrics.contentViewportWidth, 900);
  assert.equal(metrics.contentViewportHeight, 584);
  assert.equal(metrics.appWidth, 1120);
  assert.equal(metrics.appHeight, 584);
  assert.equal(metrics.maxX, 220);
  assert.equal(metrics.maxY, 0);
  assert.equal(paneMetrics.sidebar.showVertical, false);
  assert.equal(paneMetrics.content.showVertical, true);
});

test("mantiene un tamaño mínimo navegable en una ventana pequeña", async () => {
  const nodes = [];
  const app = new ForegitApp({
    createNode: async (definition, options) => {
      const node = `node-${nodes.length}`;
      nodes.push({ definition, options, node });
      return { node };
    },
    removeNode: async () => undefined,
  });
  app.viewport = { width: 700, height: 500 };

  await app.render();

  assert.ok(
    nodes.some(
      ({ definition }) =>
        definition.kind === "empty" &&
        definition.properties.width === 1120 &&
        definition.properties.height === 484,
    ),
  );
  assert.ok(
    nodes.some(
      ({ definition }) =>
        definition.kind === "rectangle" &&
        definition.properties.width === 1120 &&
        definition.properties.height === 484,
    ),
  );
  assert.notEqual(app.chromeRoot, null);
});

test("scene_batch presenta la primera escena como una transición atómica", async () => {
  const client = createSceneClient({ sceneBatch: true });
  const app = new ForegitApp(client);
  app.viewport = { width: 960, height: 640 };

  await app.render();

  assert.equal(client.created.length, 0);
  assert.equal(client.batches.length, 1);
  const operations = client.batches[0];
  assert.ok(operations.length > 1);
  assert.ok(operations.length <= 512);
  assert.ok(operations.some((operation) => (
    operation.op === "create_node" &&
    operation.node.kind === "text" &&
    operation.node.text === "Foregit"
  )));
  assert.match(sceneNodeHandle(app.root), /^node-/);
  assert.match(sceneNodeHandle(app.contentRoot), /^node-/);
  assert.equal(app.sceneWriter, null);
});

test("los selectores creados después de scene_batch usan handles CLP resueltos", async () => {
  const client = createSceneClient({ sceneBatch: true });
  const createNode = client.createNode;
  client.createNode = async (definition, options = {}) => {
    if (options.parent !== undefined) {
      assert.match(options.parent, /^node-/);
    }
    return createNode(definition, options);
  };
  const app = new ForegitApp(client);
  app.viewport = { width: 960, height: 640 };

  await app.render();
  await app.toggleSelectMenu("repository.provider");

  assert.notEqual(app.menuRoot, null);
  assert.ok(client.created.length > 0);
});

test("scene_batch reemplaza solo el contenido y las pestañas afectadas", async () => {
  const client = createSceneClient({ sceneBatch: true });
  const app = new ForegitApp(client);
  app.viewport = { width: 960, height: 640 };

  await app.render();
  const initialRoot = app.root;
  const initialBackdrop = app.backdropRoot;
  const initialContentRoot = app.contentRoot;
  const initialRepositoryTab = app.tabViews.get("repository").background;
  client.batches.length = 0;

  await app.switchTab("publish");

  assert.equal(client.created.length, 0);
  assert.equal(client.batches.length, 1);
  assert.equal(app.root, initialRoot);
  assert.equal(app.backdropRoot, initialBackdrop);
  assert.notEqual(app.contentRoot, initialContentRoot);
  assert.equal(app.activeTab, "publish");

  const operations = client.batches[0];
  assert.ok(operations.some((operation) => (
    operation.op === "remove_node" && operation.node === sceneNodeHandle(initialContentRoot)
  )));
  assert.ok(operations.some((operation) => (
    operation.op === "set_node" && operation.node === sceneNodeHandle(initialRepositoryTab)
  )));
  assert.ok(!operations.some((operation) => (
    operation.op === "remove_node" &&
    (
      operation.node === sceneNodeHandle(initialRoot) ||
      operation.node === sceneNodeHandle(initialBackdrop)
    )
  )));
});

test("scene_batch conserva la escena visible si el host rechaza un reemplazo", async () => {
  const client = createSceneClient({ sceneBatch: true });
  const app = new ForegitApp(client);
  app.viewport = { width: 960, height: 640 };

  await app.render();
  const initialRoot = app.root;
  const initialContentRoot = app.contentRoot;
  const initialFocus = app.focusId;
  client.failNextSceneBatch();

  await assert.rejects(app.switchTab("publish"), /scene batch rejected/);

  assert.equal(app.activeTab, "repository");
  assert.equal(app.focusId, initialFocus);
  assert.equal(app.root, initialRoot);
  assert.equal(app.contentRoot, initialContentRoot);
});

test("el arrastre externo de una carpeta actualiza solo campos de directorio habilitados", async () => {
  const client = createSceneClient({ externalDrop: true });
  const app = new ForegitApp(client, {
    operations: {
      resolveDroppedDirectory: async () => "/tmp/foregit-project",
    },
  });
  app.repository.mode = "local";
  app.viewport = { width: 960, height: 640 };

  await app.render();
  const directoryField = app.fieldViews.get("repository.directory");
  const background = client.created.find(({ node }) => node === directoryField.background);
  assert.equal(background?.definition.properties.externalDropEnabled, true);

  await app.handleEvent({
    kind: "scene",
    event: { kind: "external_drop_enter", target: directoryField.background },
  });
  assert.equal(app.externalDropHoverId, "repository.directory");

  await app.handleEvent({
    kind: "scene",
    event: {
      kind: "external_drop",
      target: directoryField.background,
      files: [{ uri: "file:///tmp/foregit-project" }],
    },
  });

  assert.equal(app.repository.directory, "/tmp/foregit-project");
  assert.equal(app.status.tone, "success");
  assert.match(app.status.message, /Selected local directory/);
  assert.equal(app.externalDropHoverId, null);
});

test("el arrastre externo rechaza URI no locales antes de modificar un formulario", async () => {
  const client = createSceneClient({ externalDrop: true });
  const app = new ForegitApp(client);
  app.repository.mode = "local";
  app.viewport = { width: 960, height: 640 };

  await app.render();
  const directoryField = app.fieldViews.get("repository.directory");

  await app.handleEvent({
    kind: "scene",
    event: {
      kind: "external_drop",
      target: directoryField.background,
      files: [{ uri: "https://example.invalid/foregit-project" }],
    },
  });

  assert.equal(app.repository.directory, "");
  assert.equal(app.status.tone, "error");
  assert.match(app.status.message, /Drop a local directory/);
});

test("sin external_drop los campos de directorio conservan el comportamiento convencional", async () => {
  const client = createSceneClient();
  const app = new ForegitApp(client);
  app.repository.mode = "local";
  app.viewport = { width: 960, height: 640 };

  await app.render();
  const directoryField = app.fieldViews.get("repository.directory");
  const background = client.created.find(({ node }) => node === directoryField.background);

  assert.equal(background?.definition.properties.externalDropEnabled, undefined);
  assert.equal(app.externalDropTargets.length, 0);
});

test("adapta el marco a una ventana maximizada sin mostrar barras", () => {
  const app = new ForegitApp({});
  app.viewport = { width: 1600, height: 1100 };

  const metrics = app.getScrollMetrics();
  const layout = app.getLayout(metrics);

  assert.equal(metrics.showVertical, false);
  assert.equal(metrics.showHorizontal, false);
  assert.equal(layout.appWidth, 1600);
  assert.equal(layout.appHeight, 1100);
  assert.equal(layout.contentWidth, 980);
  assert.equal(layout.sidebarWidth, 273);
});

test("the accounts tab shows state and lays out a third CLI action on a second row", async () => {
  const client = createSceneClient();
  const app = new ForegitApp(client);
  app.viewport = { width: 960, height: 640 };
  app.activeTab = "accounts";

  await app.render();

  assert.ok(client.created.some(({ definition }) => (
    definition.kind === "text" && String(definition.text).startsWith("Account status:")
  )));
  const actions = app.buttonHitBoxes.filter(({ buttonId }) => buttonId.startsWith("accounts.github."));
  assert.equal(actions.length, 3);
  assert.equal(actions[0].y, actions[1].y);
  assert.ok(actions[2].y > actions[0].y);
});

test("traduce los clics al documento del panel derecho tras desplazarse", async () => {
  const app = new ForegitApp({});
  let activations = 0;
  app.viewport = { width: 960, height: 640 };
  const metrics = app.getScrollMetrics();
  app.layout = app.getLayout(metrics);
  app.paneMetrics = app.getPaneScrollMetrics(app.layout);
  app.scroll = { x: 100, sidebarY: 0, contentY: 80 };
  app.hitBoxes = [
    {
      x: 120,
      y: 100,
      width: 60,
      height: 40,
      scope: "content",
      activate: async () => {
        activations += 1;
      },
    },
  ];

  await app.activateAt(contentScreenPosition(app, { x: 140, y: 120 }));

  assert.equal(activations, 1);
});

test("la rueda mueve solo el panel derecho directamente sin reconstruirlo", async () => {
  const client = createSceneClient();
  const app = new ForegitApp(client);
  app.viewport = { width: 960, height: 640 };
  await app.render();
  client.updated.length = 0;

  await app.handleScroll({
    kind: "scroll",
    position: contentScreenPosition(app, { x: 40, y: 40 }),
    delta: { x: 0, y: -1 },
    unit: "line",
    modifiers: { shift: false },
  });

  assert.equal(app.scrollTarget.contentY, 48);
  assert.equal(app.scroll.contentY, 48);
  assert.equal(app.scroll.sidebarY, 0);
  assert.deepEqual(client.updated[0], {
    node: app.contentRoot,
    changes: {
      properties: { y: -app.scroll.contentY },
    },
  });
  assert.equal(client.updated[1].node, app.scrollViews.contentThumb);
  assert.ok(client.updated[1].changes.properties.y > 0);
});

test("la rueda envía el panel derecho y su pulgar en un paquete CLP v2.1", async () => {
  const client = createSceneClient({ presentation: true });
  const app = new ForegitApp(client);
  app.viewport = { width: 600, height: 400 };

  await app.render();
  client.updated.length = 0;
  client.presented.length = 0;

  await app.handleScroll({
    kind: "scroll",
    position: contentScreenPosition(app, { x: 40, y: 40 }),
    delta: { x: 0, y: -1 },
    unit: "line",
    modifiers: { shift: false },
  });

  assert.equal(client.updated.length, 0);
  assert.equal(client.presented.length, 1);
  assert.equal(client.presented[0][0].node, app.contentRoot);
  assert.ok(client.presented[0].some(({ node }) => node === app.scrollViews.contentThumb));
  assert.deepEqual(client.presented[0][0].properties, { y: -app.scroll.contentY });
});

test("alinea el divisor lateral con la métrica real del nombre de Foregit", async () => {
  const client = createSceneClient({
    brandTitleMetrics: { columns: 7, rows: 1, width: 168, height: 50 },
  });
  const app = new ForegitApp(client, { brandingImage: "foregit-icon" });
  app.viewport = { width: 960, height: 640 };

  await app.render();

  const icon = client.created.find(({ definition }) => (
    definition.kind === "image" &&
    definition.image === "foregit-icon"
  ))?.definition;
  const title = client.created.find(({ definition }) => (
    definition.kind === "text" &&
    definition.text === "Foregit"
  ))?.definition;

  assert.equal(icon?.properties.width, 64);
  assert.equal(icon?.properties.height, 64);
  assert.equal(title?.style.size, 40);
  assert.equal(title?.properties.x, icon?.properties.x + icon?.properties.width + 16);
  assert.equal(title?.properties.y, icon?.properties.y + 12);
  assert.equal(app.layout?.panelX, 14);
  assert.equal(
    app.layout?.sidebarX + app.layout?.sidebarWidth,
    title?.properties.x + 168 + app.layout?.panelX,
  );
});

test("el pulgar vertical del contenido sigue cada muestra del mouse de inmediato", async () => {
  const client = createSceneClient();
  const app = new ForegitApp(client);
  app.viewport = { width: 1600, height: 640 };

  await app.render();
  const thumb = app.viewportHitBoxes.find(
    (candidate) =>
      candidate.paneName === "content" &&
      candidate.width === 12,
  );
  assert.ok(thumb !== undefined);
  const initialThumbY = thumb.y;

  await app.activateAt({ x: thumb.x + 4, y: thumb.y + 8 });
  assert.deepEqual(app.scrollDrag, { axis: "content", grabOffset: 8 });
  client.created.length = 0;
  client.updated.length = 0;
  client.removed.length = 0;

  await app.handleEvent({
    kind: "pointer_move",
    position: { x: thumb.x + 4, y: thumb.y + 100 },
    modifiers: {},
  });
  const firstTarget = app.scrollTarget.contentY;
  assert.equal(app.scroll.contentY, firstTarget);
  assert.deepEqual(
    client.updated.map(({ node }) => node),
    [app.contentRoot, app.scrollViews.contentThumb],
  );
  client.updated.length = 0;

  await app.handleEvent({
    kind: "pointer_move",
    position: { x: thumb.x + 4, y: thumb.y + 150 },
    modifiers: {},
  });

  assert.ok(app.scrollTarget.contentY > firstTarget);
  assert.equal(app.scroll.contentY, app.scrollTarget.contentY);
  assert.equal(client.created.length, 0);
  assert.equal(client.removed.length, 0);
  assert.deepEqual(
    client.updated.map(({ node }) => node),
    [app.contentRoot, app.scrollViews.contentThumb],
  );
  assert.ok(app.scrollViews.contentThumbHitBox.y > initialThumbY);

  await app.handleEvent({
    kind: "pointer_release",
    button: { kind: "primary" },
    position: { x: thumb.x + 4, y: thumb.y + 150 },
    modifiers: {},
  });

  assert.equal(app.scrollDrag, null);
});

test("la rueda se enruta al panel más cercano y conserva independiente el otro panel", async () => {
  const client = createSceneClient();
  const app = new ForegitApp(client);
  app.viewport = { width: 1600, height: 360 };

  await app.render();
  assert.equal(app.paneMetrics.sidebar.showVertical, true);
  assert.equal(app.paneMetrics.content.showVertical, true);
  client.updated.length = 0;

  await app.handleScroll({
    kind: "scroll",
    position: sidebarScreenPosition(app, { x: 40, y: 40 }),
    delta: { x: 0, y: -1 },
    unit: "line",
    modifiers: { shift: false },
  });

  assert.equal(app.scroll.sidebarY, 48);
  assert.equal(app.scroll.contentY, 0);
  assert.deepEqual(client.updated.map(({ node }) => node), [
    app.tabsRoot,
    app.scrollViews.sidebarThumb,
  ]);

  client.updated.length = 0;
  await app.handleScroll({
    kind: "scroll",
    position: contentScreenPosition(app, { x: 40, y: 40 }),
    delta: { x: 0, y: -1 },
    unit: "line",
    modifiers: { shift: false },
  });

  assert.equal(app.scroll.sidebarY, 48);
  assert.equal(app.scroll.contentY, 48);
  assert.deepEqual(client.updated.map(({ node }) => node), [
    app.contentRoot,
    app.scrollViews.contentThumb,
  ]);
});

test("el pulgar horizontal sigue cada muestra del mouse de inmediato", async () => {
  const client = createSceneClient();
  const app = new ForegitApp(client);
  app.viewport = { width: 600, height: 400 };

  await app.render();
  const metrics = app.getScrollMetrics();
  const thumb = app.viewportHitBoxes.find(
    (candidate) =>
      candidate.y === metrics.contentViewportHeight + 2 &&
      candidate.height === 12,
  );
  assert.ok(thumb !== undefined);

  await app.activateAt({ x: thumb.x + 8, y: thumb.y + 4 });
  client.updated.length = 0;
  await app.handleEvent({
    kind: "pointer_move",
    position: { x: thumb.x + 150, y: thumb.y + 4 },
    modifiers: {},
  });

  assert.ok(app.scrollTarget.x > 0);
  assert.equal(app.scroll.x, app.scrollTarget.x);
  assert.deepEqual(
    client.updated.map(({ node }) => node),
    [app.root, app.scrollViews.horizontalThumb],
  );
  await app.handleEvent({
    kind: "pointer_release",
    button: { kind: "primary" },
    position: { x: thumb.x + 150, y: thumb.y + 4 },
    modifiers: {},
  });
  assert.equal(app.scrollDrag, null);
});

test("un campo de texto muestra un caret solo mientras conserva el foco", async () => {
  const client = createSceneClient();
  const app = new ForegitApp(client);
  app.viewport = { width: 960, height: 640 };

  await app.render();
  const nameField = app.fieldViews.get("repository.name");
  assert.notEqual(nameField.caret, null);
  assert.equal(nameField.caret.visible, false);
  client.updated.length = 0;

  await app.setFocus("repository.name");

  assert.equal(nameField.caret.visible, true);
  assert.ok(client.updated.some(({ node, changes }) => (
    node === nameField.caret.node && changes.properties?.visible === true
  )));

  client.updated.length = 0;
  await app.setFocus("repository.provider");

  assert.equal(nameField.caret.visible, false);
  assert.ok(client.updated.some(({ node, changes }) => (
    node === nameField.caret.node && changes.properties?.visible === false
  )));
});

test("el botón de carpeta abre el selector nativo y actualiza solo su campo", async () => {
  const client = createSceneClient();
  const calls = [];
  const app = new ForegitApp(client, {
    operations: {
      chooseDirectory: async (options) => {
        calls.push(options);
        return { kind: "selected", directory: "/tmp/foregit-project" };
      },
    },
  });
  app.repository.mode = "local";
  app.viewport = { width: 960, height: 640 };

  await app.render();
  const directoryField = app.fieldViews.get("repository.directory");
  assert.notEqual(directoryField.directoryPicker, null);
  const pickerHitBox = app.hitBoxes.find((hitBox) => (
    hitBox.x === directoryField.directoryPicker.x &&
    hitBox.y === directoryField.directoryPicker.y
  ));
  assert.ok(pickerHitBox !== undefined);

  await pickerHitBox.activate();

  assert.equal(calls.length, 1);
  assert.equal(calls[0].title, "Choose local directory");
  assert.equal(app.repository.directory, "/tmp/foregit-project");
  assert.equal(app.status.tone, "success");
  assert.match(app.status.message, /Selected local directory/);
});

test("editar un campo conserva la escena y modifica solo el nodo que cambia", async () => {
  const client = createSceneClient();
  const app = new ForegitApp(client);
  app.viewport = { width: 960, height: 640 };

  await app.render();
  await app.setFocus("repository.name");
  client.created.length = 0;
  client.updated.length = 0;
  client.removed.length = 0;

  await app.handleKey({
    kind: "key",
    state: "pressed",
    key: { kind: "character", value: "s" },
    text: "s",
    modifiers: { control: false, alt: false, superKey: false, shift: false },
  });

  assert.equal(app.repository.name, "s");
  assert.equal(client.created.length, 0);
  assert.equal(client.removed.length, 0);
  const nameField = app.fieldViews.get("repository.name");
  assert.deepEqual(client.updated.map(({ node }) => node), [nameField.value, nameField.caret.node]);
  assert.deepEqual(client.updated[0].changes, { text: "s" });
  assert.equal(client.updated[1].changes.properties.visible, true);
  const firstCaretX = client.updated[1].changes.properties.x;

  client.updated.length = 0;
  await app.handleKey({
    kind: "key",
    state: "pressed",
    key: { kind: "character", value: "t" },
    text: "t",
    modifiers: { control: false, alt: false, superKey: false, shift: false },
  });

  assert.deepEqual(client.updated.map(({ node }) => node), [nameField.value, nameField.caret.node]);
  assert.deepEqual(client.updated[0].changes, { text: "st" });
  assert.ok(client.updated[1].changes.properties.x > firstCaretX);
});

test("un cambio de proveedor sin variar controles actualiza solo sus nodos visibles", async () => {
  const client = createSceneClient();
  const app = new ForegitApp(client);
  app.viewport = { width: 960, height: 640 };

  await app.render();
  const root = app.root;
  const content = app.contentRoot;
  const provider = app.fieldViews.get("repository.provider").item;
  const providerValue = app.fieldViews.get("repository.provider").value;
  const preview = app.previewView.node;
  provider.set("gitlab");
  client.created.length = 0;
  client.updated.length = 0;
  client.removed.length = 0;

  await provider.onChange(provider);

  assert.equal(app.root, root);
  assert.equal(app.contentRoot, content);
  assert.equal(client.created.length, 0);
  assert.equal(client.removed.length, 0);
  assert.deepEqual(client.updated.map(({ node }) => node), [providerValue, preview]);
});

test("un cambio que agrega o quita controles reconstruye solo el contenido", async () => {
  const client = createSceneClient();
  const app = new ForegitApp(client);
  app.viewport = { width: 960, height: 640 };

  await app.render();
  const root = app.root;
  const content = app.contentRoot;
  const provider = app.fieldViews.get("repository.provider").item;
  provider.set("beanstalk");
  client.created.length = 0;
  client.updated.length = 0;
  client.removed.length = 0;

  await provider.onChange(provider);

  assert.equal(app.root, root);
  assert.notEqual(app.contentRoot, content);
  assert.equal(client.removed.includes(content), true);
  assert.deepEqual(client.updated.map(({ node }) => node), [
    app.contentRoot,
    app.scrollViews.contentThumb,
  ]);
});

test("cambiar el modo de autenticación conserva los nodos de la cuenta", async () => {
  const client = createSceneClient();
  const app = new ForegitApp(client);
  app.viewport = { width: 960, height: 640 };
  app.activeTab = "accounts";
  app.accounts.provider = "bitbucket";
  app.focusId = "accounts.bitbucket.authMode";

  await app.render();
  const root = app.root;
  const content = app.contentRoot;
  const authMode = app.fieldViews.get("accounts.bitbucket.authMode").item;
  const authModeValue = app.fieldViews.get("accounts.bitbucket.authMode").value;
  authMode.set("bearer");
  client.created.length = 0;
  client.updated.length = 0;
  client.removed.length = 0;

  await authMode.onChange(authMode);

  assert.equal(app.root, root);
  assert.equal(app.contentRoot, content);
  assert.equal(client.created.length, 0);
  assert.equal(client.removed.length, 0);
  assert.deepEqual(client.updated.map(({ node }) => node), [authModeValue]);
});

test("un token solo vuelve a escribir el estado de cuenta cuando este cambia", async () => {
  const client = createSceneClient();
  const app = new ForegitApp(client);
  app.viewport = { width: 960, height: 640 };
  app.activeTab = "accounts";
  app.accounts.provider = "bitbucket";
  app.focusId = "accounts.bitbucket.token";

  await app.render();
  const token = app.fieldViews.get("accounts.bitbucket.token").value;
  const tokenCaret = app.fieldViews.get("accounts.bitbucket.token").caret.node;
  const state = app.accountStateView.node;
  client.updated.length = 0;

  await app.handleKey({
    kind: "key",
    state: "pressed",
    key: { kind: "character", value: "a" },
    text: "a",
    modifiers: { control: false, alt: false, superKey: false, shift: false },
  });

  assert.deepEqual(client.updated.map(({ node }) => node), [token, tokenCaret, state]);
  client.updated.length = 0;

  await app.handleKey({
    kind: "key",
    state: "pressed",
    key: { kind: "character", value: "b" },
    text: "b",
    modifiers: { control: false, alt: false, superKey: false, shift: false },
  });

  assert.deepEqual(client.updated.map(({ node }) => node), [token, tokenCaret]);
});

test("el selector se abre como capa independiente sin retirar el lienzo", async () => {
  const client = createSceneClient();
  const app = new ForegitApp(client);
  app.viewport = { width: 960, height: 640 };

  await app.render();
  const canvasNode = app.root;
  client.created.length = 0;
  client.updated.length = 0;
  client.removed.length = 0;

  const provider = app.selectLayouts.find((layout) => layout.item.id === "repository.provider");
  assert.ok(provider !== undefined);
  await app.activateAt(contentScreenPosition(app, { x: provider.x + 8, y: provider.y + 8 }));

  assert.equal(app.openSelectId, "repository.provider");
  assert.ok(app.menuRoot !== null);
  assert.equal(client.removed.includes(canvasNode), false);
  assert.ok(client.created.length > 0);
});

test("cambiar de pestaña conserva el marco y reemplaza solo el contenido", async () => {
  const client = createSceneClient();
  const app = new ForegitApp(client);
  app.viewport = { width: 960, height: 640 };

  await app.render();
  const canvasNode = app.root;
  const previousContent = app.contentRoot;
  client.created.length = 0;
  client.updated.length = 0;
  client.removed.length = 0;

  await app.switchTab("license");

  assert.equal(app.activeTab, "license");
  assert.notEqual(app.contentRoot, previousContent);
  assert.equal(client.removed.includes(previousContent), true);
  assert.equal(client.removed.includes(canvasNode), false);
});

test("cambiar de pestaña reemplaza solo el viewport derecho al variar su barra vertical", async () => {
  const client = createSceneClient();
  const app = new ForegitApp(client);
  app.viewport = { width: 1600, height: 800 };

  await app.render();
  assert.equal(app.paneMetrics.content.showVertical, true);

  const root = app.root;
  const branding = app.brandingRoot;
  const sidebarViewport = app.sidebarViewportRoot;
  const tabs = app.tabsRoot;
  const status = app.statusRoot;
  const previousViewport = app.contentViewportRoot;
  const previousContent = app.contentRoot;
  client.created.length = 0;
  client.updated.length = 0;
  client.removed.length = 0;

  await app.switchTab("accounts");

  assert.equal(app.paneMetrics.content.showVertical, false);
  assert.notEqual(app.contentViewportRoot, previousViewport);
  assert.notEqual(app.contentRoot, previousContent);
  assert.equal(client.removed.includes(previousViewport), true);
  assert.equal(client.removed.includes(previousContent), false);
  assert.equal(client.removed.includes(root), false);
  assert.equal(client.removed.includes(branding), false);
  assert.equal(client.removed.includes(sidebarViewport), false);
  assert.equal(client.removed.includes(tabs), false);
  assert.equal(client.removed.includes(status), false);
});

test("redimensionar vuelve a construir el layout para las nuevas dimensiones", async () => {
  const client = createSceneClient();
  const app = new ForegitApp(client);
  app.viewport = { width: 700, height: 500 };

  await app.render();
  const canvasNode = app.root;
  const previousChrome = app.chromeRoot;
  client.created.length = 0;
  client.updated.length = 0;
  client.removed.length = 0;
  app.viewport = { width: 680, height: 480 };

  await app.refreshViewport();

  assert.equal(client.removed.includes(previousChrome), true);
  assert.equal(client.removed.includes(canvasNode), true);
  assert.notEqual(app.root, canvasNode);
  assert.ok(client.created.length > 0);
});

test("abrir un selector no cambia su valor hasta elegir una opción visible", async () => {
  const app = new ForegitApp({
    createNode: async () => ({ node: "node" }),
  });
  app.root = "root";
  app.render = async () => undefined;
  const provider = app.getFocusItems()[0];

  await app.drawField(provider, 20, 30, 320);
  await app.hitBoxes.at(-1).activate();

  assert.equal(app.openSelectId, "repository.provider");
  assert.equal(app.repository.provider, "github");
});

test("una opción visible actualiza el selector y cierra el menú", async () => {
  const app = new ForegitApp({
    createNode: async () => ({ node: "node" }),
  });
  app.root = "root";
  app.viewport = { width: 960, height: 640 };
  app.layout = app.getLayout(app.getScrollMetrics());
  app.paneMetrics = app.getPaneScrollMetrics(app.layout);
  app.contentRoot = "content";
  app.render = async () => undefined;
  const provider = app.getFocusItems()[0];
  app.openSelectId = provider.id;
  app.selectLayouts = [{ item: provider, x: 20, y: 50, width: 320, height: 34 }];

  await app.drawOpenSelectMenu();
  await app.hitBoxes.at(-1).activate();

  assert.equal(app.repository.provider, "gitea");
  assert.equal(app.openSelectId, null);
});

test("settings apply language and theme immediately and persist them", async () => {
  const client = createSceneClient();
  const saved = [];
  const app = new ForegitApp(client, {
    settingsStore: {
      load: async () => ({ language: "en", theme: "dark" }),
      save: async (preferences) => {
        saved.push({ ...preferences });
        return { ...preferences };
      },
    },
  });
  app.viewport = { width: 960, height: 640 };

  await app.render();
  await app.switchTab("settings");
  const language = app.getFocusItems()[0];
  language.set("es");
  await language.onChange();

  assert.equal(app.preferences.language, "es");
  assert.deepEqual(saved[0], { language: "es", theme: "dark" });
  assert.ok(client.created.some(({ definition }) => definition.text === "Opciones"));

  const theme = app.getFocusItems()[1];
  theme.set("light");
  await theme.onChange();

  assert.equal(app.preferences.theme, "light");
  assert.deepEqual(saved[1], { language: "es", theme: "light" });
  assert.deepEqual(app.colors.button, [31, 136, 61, 255]);
});

test("settings check optional tools independently without blocking other workflows", async () => {
  const client = createSceneClient();
  const checked = [];
  const app = new ForegitApp(client, {
    operations: {
      commandExists: async (command) => {
        checked.push(command);
        return command !== "glab";
      },
    },
  });
  app.viewport = { width: 960, height: 640 };

  await app.render();
  await app.switchTab("settings");

  const actions = app.getFocusItems().filter((item) => item.kind === "action");
  assert.deepEqual(actions.map((item) => item.id), [
    "settings.check.git",
    "settings.check.githubCli",
    "settings.check.gitlabCli",
  ]);

  await actions[0].activate();
  assert.deepEqual(checked, ["git"]);
  assert.equal(app.toolStates.git, "available");
  assert.equal(app.status.tone, "success");
  assert.equal(app.status.message, "Git is available.");

  await actions[2].activate();
  assert.deepEqual(checked, ["git", "glab"]);
  assert.equal(app.toolStates.gitlabCli, "unavailable");
  assert.equal(app.status.tone, "warning");
  assert.equal(app.status.message, "GitLab CLI (glab) is not installed or is unavailable in PATH.");
  assert.equal(app.toolStates.githubCli, "unchecked");
});
