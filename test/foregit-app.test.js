import assert from "node:assert/strict";
import test from "node:test";

import { ForegitApp } from "../src/foregit-app.js";

function createSceneClient() {
  const created = [];
  const updated = [];
  const removed = [];
  const uploaded = [];
  const removedImages = [];
  let nextNode = 0;
  let nextImage = 0;

  return {
    created,
    updated,
    removed,
    uploaded,
    removedImages,
    createNode: async (definition, options) => {
      const node = `node-${nextNode}`;
      nextNode += 1;
      created.push({ definition, options, node });
      return { node };
    },
    setNode: async (node, changes) => {
      updated.push({ node, changes });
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

  client.updated.length = 0;
  await app.handleEvent({
    kind: "pointer_press",
    button: { kind: "primary" },
    position: { x: hitBox.x + 8, y: hitBox.y + 8 },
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
    position: { x: hitBox.x + 8, y: hitBox.y + 8 },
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

  assert.deepEqual(app.viewport, { width: 760, height: 640 });
  assert.equal(renders, 1);
});

test("usa todo el ancho disponible y solo agrega barras en el eje necesario", () => {
  const app = new ForegitApp({});
  app.viewport = { width: 900, height: 600 };

  const metrics = app.getScrollMetrics();

  assert.equal(metrics.showVertical, true);
  assert.equal(metrics.showHorizontal, false);
  assert.equal(metrics.contentViewportWidth, 884);
  assert.equal(metrics.contentViewportHeight, 600);
  assert.equal(metrics.appWidth, 884);
  assert.equal(metrics.appHeight, 798);
  assert.equal(metrics.maxX, 0);
  assert.equal(metrics.maxY, 198);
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
        definition.properties.width === 760 &&
        definition.properties.height === 798,
    ),
  );
  assert.ok(
    nodes.some(
      ({ definition }) =>
        definition.kind === "rectangle" &&
        definition.properties.width === 760 &&
        definition.properties.height === 798,
    ),
  );
  assert.notEqual(app.chromeRoot, null);
});

test("adapta el marco a una ventana maximizada sin mostrar barras", () => {
  const app = new ForegitApp({});
  app.viewport = { width: 1600, height: 900 };

  const metrics = app.getScrollMetrics();
  const layout = app.getLayout(metrics);

  assert.equal(metrics.showVertical, false);
  assert.equal(metrics.showHorizontal, false);
  assert.equal(layout.appWidth, 1600);
  assert.equal(layout.appHeight, 900);
  assert.equal(layout.contentWidth, 1120);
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

test("traduce los clics al lienzo fijo tras desplazarse", async () => {
  const app = new ForegitApp({});
  let activations = 0;
  app.scroll = { x: 100, y: 80 };
  app.hitBoxes = [
    {
      x: 120,
      y: 100,
      width: 60,
      height: 40,
      activate: async () => {
        activations += 1;
      },
    },
  ];

  await app.activateAt({ x: 40, y: 30 });

  assert.equal(activations, 1);
});

test("la rueda mueve el lienzo fijo directamente sin reconstruirlo", async () => {
  const client = createSceneClient();
  const app = new ForegitApp(client);
  app.viewport = { width: 600, height: 400 };
  app.root = "canvas";
  app.chromeMetrics = app.getScrollMetrics();

  await app.handleScroll({
    kind: "scroll",
    delta: { x: 0, y: -1 },
    unit: "line",
    modifiers: { shift: false },
  });

  assert.equal(app.scrollTarget.y, 48);
  assert.equal(app.scroll.y, 48);
  assert.deepEqual(client.updated, [
    {
      node: "canvas",
      changes: {
        properties: { x: 0, y: -app.scroll.y },
      },
    },
  ]);
  assert.equal(client.created.length, 0);
  assert.equal(client.removed.length, 0);
});

test("el pulgar vertical sigue cada muestra del mouse de inmediato", async () => {
  const client = createSceneClient();
  const app = new ForegitApp(client);
  app.viewport = { width: 600, height: 400 };

  await app.render();
  const metrics = app.getScrollMetrics();
  const thumb = app.viewportHitBoxes.find(
    (candidate) =>
      candidate.x === metrics.contentViewportWidth + 2 &&
      candidate.width === 12,
  );
  assert.ok(thumb !== undefined);
  const initialThumbY = thumb.y;

  await app.activateAt({ x: thumb.x + 4, y: thumb.y + 8 });
  assert.deepEqual(app.scrollDrag, { axis: "vertical", grabOffset: 8 });
  client.created.length = 0;
  client.updated.length = 0;
  client.removed.length = 0;

  await app.handleEvent({
    kind: "pointer_move",
    position: { x: thumb.x + 4, y: thumb.y + 100 },
    modifiers: {},
  });
  const firstTarget = app.scrollTarget.y;
  assert.equal(app.scroll.y, firstTarget);
  assert.deepEqual(
    client.updated.map(({ node }) => node),
    [app.root, app.scrollViews.verticalThumb],
  );
  client.updated.length = 0;

  await app.handleEvent({
    kind: "pointer_move",
    position: { x: thumb.x + 4, y: thumb.y + 150 },
    modifiers: {},
  });

  assert.ok(app.scrollTarget.y > firstTarget);
  assert.equal(app.scroll.y, app.scrollTarget.y);
  assert.equal(client.created.length, 0);
  assert.equal(client.removed.length, 0);
  assert.deepEqual(
    client.updated.map(({ node }) => node),
    [app.root, app.scrollViews.verticalThumb],
  );
  assert.ok(app.scrollViews.verticalThumbHitBox.y > initialThumbY);

  await app.handleEvent({
    kind: "pointer_release",
    button: { kind: "primary" },
    position: { x: thumb.x + 4, y: thumb.y + 150 },
    modifiers: {},
  });

  assert.equal(app.scrollDrag, null);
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

test("editar un campo conserva la escena y modifica solo sus nodos", async () => {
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
  assert.equal(client.updated.length, 3);
  assert.equal(client.updated.filter(({ changes }) => changes.text !== undefined).length, 2);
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

  await app.activateAt({ x: 80, y: 230 });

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
      load: async () => ({ language: "en", theme: "forest-green" }),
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
  assert.deepEqual(saved[0], { language: "es", theme: "forest-green" });
  assert.ok(client.created.some(({ definition }) => definition.text === "Opciones"));

  const theme = app.getFocusItems()[1];
  theme.set("ocean-blue");
  await theme.onChange();

  assert.equal(app.preferences.theme, "ocean-blue");
  assert.deepEqual(saved[1], { language: "es", theme: "ocean-blue" });
  assert.deepEqual(app.colors.button, [46, 124, 205, 255]);
});
