import { SceneBatch } from "@chymeral/node-sdk";

const NODE_REFERENCE = Symbol("foregit.sceneBatchNodeReference");

export class SceneBatchWriter {
  constructor(client, { aliasPrefix = "foregit" } = {}) {
    this.client = client;
    this.aliasPrefix = aliasPrefix;
    this.batch = new SceneBatch();
    this.nextAlias = 0;
    this.references = [];
  }

  get operationCount() {
    return this.batch.operations.length;
  }

  async createNode(node, options = {}) {
    const reference = {
      [NODE_REFERENCE]: true,
      alias: `${this.aliasPrefix}-${++this.nextAlias}`,
      node: null,
      textMetrics: undefined,
    };
    this.references.push(reference);

    const createOptions = {};
    if (options.parent !== undefined) {
      createOptions.parent = toBatchNodeReference(options.parent);
    }
    if (options.layer !== undefined) {
      createOptions.layer = options.layer;
    }

    this.batch.createNode(reference.alias, node, createOptions);
    return { node: reference };
  }

  async setNode(node, changes) {
    this.batch.setNode(toBatchNodeReference(node), changes);
  }

  async removeNode(node) {
    this.batch.removeNode(toBatchNodeReference(node));
  }

  async commit() {
    const result = await this.client.applySceneBatch(this.batch);
    for (const reference of this.references) {
      const created = result.nodes[reference.alias];
      if (created === undefined) {
        throw new Error(`Chymeral did not return the ${reference.alias} scene-batch node`);
      }
      reference.node = created.node;
      reference.textMetrics = created.textMetrics;
    }
    return result;
  }
}

export function isSceneBatchNodeReference(node) {
  return node !== null && typeof node === "object" && node[NODE_REFERENCE] === true;
}

export function resolveSceneNode(node) {
  if (!isSceneBatchNodeReference(node)) {
    return node;
  }
  if (node.node === null) {
    throw new Error(`Scene node ${node.alias} is not committed`);
  }
  return node.node;
}

function toBatchNodeReference(node) {
  if (!isSceneBatchNodeReference(node)) {
    return node;
  }
  return node.node === null ? SceneBatch.alias(node.alias) : node.node;
}
