const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");

const root = join(__dirname, "..");
const code = readFileSync(join(root, "plugin/main.js"), "utf8");
const demo = JSON.parse(readFileSync(join(root, "demo/dashboard.json"), "utf8"));
const dataPath = "Race Weekend/data/dashboard.json";
const notePath = "Race Weekend/赛车周末看板.md";

class Element {
  constructor(tag) {
    this.tag = tag;
    this.children = [];
    this.attributes = {};
    this.events = {};
    this.textContent = "";
    this.classList = { add() {} };
    this.style = { setProperty() {} };
  }

  createEl(tag) {
    const child = new Element(tag);
    this.appendChild(child);
    return child;
  }

  appendChild(child) { this.children.push(child); }
  empty() { this.children = []; }
  setAttribute(key, value) { this.attributes[key] = value; }
  addEventListener(name, callback) { this.events[name] = callback; }
  querySelector() { return null; }

  * descendants() {
    yield this;
    for (const child of this.children) yield* child.descendants();
  }

  find(text) { return [...this.descendants()].find(node => node.textContent === text); }
}

class File {
  constructor(path) { this.path = path; }
}

async function open(settings = {}, initialData) {
  const files = new Map([[notePath, "我的观赛批注"]]);
  if (initialData) files.set(dataPath, JSON.stringify(initialData));
  const folders = new Set();
  const requests = [];
  const notices = [];
  let respond = () => { throw new Error("offline"); };
  let renderBlock;
  const vault = {
    adapter: {
      exists: async path => files.has(path) || folders.has(path),
      read: async path => files.get(path),
    },
    on() {},
    createFolder: async path => folders.add(path),
    getAbstractFileByPath: path => files.has(path) ? new File(path) : null,
    create: async (path, text) => files.set(path, text),
    process: async (file, change) => files.set(file.path, change(files.get(file.path))),
  };
  const api = {
    Plugin: class {
      constructor() { this.app = { vault }; }
      loadData() { return settings; }
      async saveData() {}
      registerView() {}
      addRibbonIcon() {}
      addCommand() {}
      addSettingTab() {}
      registerMarkdownCodeBlockProcessor(_name, callback) { renderBlock = callback; }
      registerEvent() {}
      registerInterval() {}
    },
    ItemView: class {},
    Notice: class { constructor(message) { notices.push(message); } },
    PluginSettingTab: class {},
    Setting: class {},
    MarkdownRenderChild: class { constructor(container) { this.containerEl = container; } },
    TFile: File,
    requestUrl: async options => {
      requests.push(options);
      return respond();
    },
  };
  const context = {
    Date, URL, module: { exports: {} }, require: name => {
      assert.equal(name, "obsidian");
      return api;
    },
    document: { createElementNS: (_space, tag) => new Element(tag) },
    window: { setInterval() {}, clearTimeout() {}, setTimeout() {} },
  };
  runInNewContext(code, context);
  const Plugin = context.module.exports;
  const plugin = new Plugin();
  await plugin.onload();
  const container = new Element("div");
  renderBlock("", container, { addChild: child => context.view = child });
  return {
    plugin, container, files, requests, notices,
    show: () => context.view.onload(),
    reply: response => { respond = response; },
  };
}

test("a clean vault renders the empty state and saves a valid public snapshot", async () => {
  const env = await open({ autoRefresh: false });
  const fresh = { ...demo, demo: false, last_successful_update: "2026-12-07T02:13:00Z" };
  env.reply(() => ({ status: 200, text: JSON.stringify(fresh) }));
  await env.show();
  assert.ok(env.container.find("选择「更新数据」下载第一份赛历与成绩。"));
  assert.ok(env.container.find("更新数据"));
  await env.plugin.update({ notify: true });
  assert.equal(env.requests.length, 1);
  assert.match(env.requests[0].url, /raw\.githubusercontent\.com.*\/data\/dashboard\.json$/);
  assert.equal(JSON.parse(env.files.get(dataPath)).demo, false);
  assert.equal(env.files.get(notePath), "我的观赛批注");
  assert.ok(env.notices.includes("赛事数据已更新。"));
  for (const tab of ["总览", "正赛成绩", "排位", "冲刺", "赛历", "积分榜"]) {
    const button = env.container.find(tab);
    assert.ok(button);
    button.events.click();
  }
});

test("an invalid response or network failure preserves the last readable file", async () => {
  const env = await open({ autoRefresh: false }, demo);
  await env.show();
  const original = env.files.get(dataPath);
  assert.ok(env.container.find("示例数据 · 按示例日期展示"));
  await env.plugin.update();
  assert.match(env.plugin.updateError, /无法连接数据来源/);
  env.reply(() => ({ status: 200, text: '{"schema_version":999}' }));
  await env.plugin.update();
  assert.match(env.plugin.updateError, /数据格式不兼容/);
  assert.equal(env.files.get(dataPath), original);
  assert.equal(env.plugin.data.demo, true);
});

test("a local update makes no network request and automatic checks deduplicate", async () => {
  const local = await open({ updateMode: "local" }, demo);
  await local.plugin.update();
  assert.equal(local.requests.length, 0);
  assert.equal(local.plugin.data.demo, true);

  const remote = await open({}, demo);
  remote.reply(() => ({ status: 200, text: JSON.stringify(demo) }));
  await Promise.all([remote.plugin.maybeRefresh(), remote.plugin.maybeRefresh()]);
  await remote.plugin.maybeRefresh();
  assert.equal(remote.requests.length, 1);
});
