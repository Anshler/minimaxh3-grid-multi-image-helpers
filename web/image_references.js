// Image References: a 4x4 grid of picture cards inside one node.
// The widget value is a JSON list of filenames in ComfyUI's input folder, in <Picture N> order.
// The list has no gaps, so card N is always <Picture N>.
import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";

const NODE_TYPE = "ImageReferencesGrid";
const WIDGET_TYPE = "IMAGE_REF_GRID";
const MAX = 16;
const MIN_HEIGHT = 560;
const MIN_WIDTH = 560;
const DRAG_MIME = "application/x-image-references-index";
const STYLE_ID = "local-helpers-image-references-style";

const CSS = `
.lhir-root{box-sizing:border-box;width:100%;height:100%;display:flex;flex-direction:column;gap:6px;padding:6px;
  background:#121820;border-radius:6px;color:#d7dde4;font:12px/1.3 system-ui,sans-serif;overflow:hidden}
.lhir-root.lhir-dragover{outline:2px dashed #3fa58f;outline-offset:-3px}
.lhir-bar{display:flex;align-items:center;gap:6px;flex:0 0 auto}
.lhir-btn{border:1px solid #3a4652;background:#1d2630;color:#c9d1d9;border-radius:5px;padding:4px 10px;cursor:pointer;font:inherit}
.lhir-btn:hover:not(:disabled){background:#26313d}
.lhir-btn.lhir-primary{background:#1f6f5f;border-color:#2a8a76;color:#fff;font-weight:600}
.lhir-btn.lhir-primary:hover:not(:disabled){background:#258370}
.lhir-btn:disabled{opacity:.45;cursor:default}
.lhir-count{margin-left:auto;font-weight:600;color:#9fb3c8}
.lhir-grid{flex:1 1 auto;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));grid-template-rows:repeat(4,minmax(0,1fr));gap:8px;min-height:0}
.lhir-card{position:relative;display:flex;flex-direction:column;border:1px dashed #33404c;border-radius:6px;background:#171f28;overflow:hidden;min-height:0}
.lhir-card.lhir-filled{border-style:solid;border-color:#3a4a58}
.lhir-card.lhir-target{border-color:#3fa58f;box-shadow:inset 0 0 0 2px #3fa58f66}
.lhir-card.lhir-dragging{opacity:.4}
.lhir-head{display:flex;align-items:center;gap:2px;padding:3px 6px;background:#1b242e;font-weight:600;color:#cfe3f0;flex:0 0 auto}
.lhir-title{flex:1 1 auto;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.lhir-icon{border:none;background:transparent;color:#9fb3c8;cursor:pointer;padding:0 4px;font:inherit;line-height:1.2}
.lhir-icon:hover:not(:disabled){color:#fff}
.lhir-icon:disabled{opacity:.25;cursor:default}
.lhir-body{position:relative;flex:1 1 auto;display:flex;align-items:center;justify-content:center;min-height:0;cursor:pointer;background:#0f151c}
.lhir-body img{max-width:100%;max-height:100%;object-fit:contain;display:block;pointer-events:none}
.lhir-plus{color:#6c7c8a;font-size:18px;pointer-events:none}
.lhir-missing{color:#e07a7a;font-size:11px;padding:4px;text-align:center;pointer-events:none}
.lhir-name{position:absolute;left:0;right:0;bottom:0;padding:2px 6px;font-size:10px;color:#aab7c4;background:#0b1016cc;
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis;pointer-events:none}
.lhir-foot{flex:0 0 auto;color:#8a9aa8;font-size:11px}
`;

function injectStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = CSS;
  document.head.appendChild(style);
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function parseNames(value) {
  try {
    const list = typeof value === "string" ? JSON.parse(value || "[]") : value;
    return Array.isArray(list) ? list.filter((n) => typeof n === "string" && n).slice(0, MAX) : [];
  } catch {
    return [];
  }
}

function viewUrl(name) {
  const cut = name.lastIndexOf("/");
  const subfolder = cut >= 0 ? name.slice(0, cut) : "";
  const filename = cut >= 0 ? name.slice(cut + 1) : name;
  return api.apiURL(`/view?filename=${encodeURIComponent(filename)}&type=input&subfolder=${encodeURIComponent(subfolder)}`);
}

async function uploadImage(file) {
  const body = new FormData();
  body.append("image", file);
  body.append("type", "input");
  const resp = await api.fetchApi("/upload/image", { method: "POST", body });
  if (resp.status !== 200) throw new Error(`upload of ${file.name} failed: ${resp.status} ${resp.statusText}`);
  const data = await resp.json();
  return data.subfolder ? `${data.subfolder}/${data.name}` : data.name;
}

function notify(severity, detail) {
  const toast = app.extensionManager?.toast;
  if (toast?.add) toast.add({ severity, summary: "Image References", detail, life: 6000 });
  else if (severity === "error") alert(`Image References: ${detail}`);
  else console.warn(`Image References: ${detail}`);
}

function hasFiles(event) {
  return Array.from(event?.dataTransfer?.types ?? []).includes("Files");
}

class ReferenceGrid {
  constructor(node) {
    this.node = node;
    this.names = [];
    this.busy = false;
    this.widget = null;
    this.replaceIndex = -1;

    this.root = el("div", "lhir-root");
    const bar = el("div", "lhir-bar");
    this.addBtn = el("button", "lhir-btn lhir-primary", "+ Add images");
    this.clearBtn = el("button", "lhir-btn", "Clear all");
    this.count = el("span", "lhir-count");
    bar.append(this.addBtn, this.clearBtn, this.count);
    this.grid = el("div", "lhir-grid");
    const foot = el("div", "lhir-foot",
      `Drop image files here. Drag cards or use arrows to reorder. Numbers match <Picture 1> through <Picture ${MAX}>.`);
    this.picker = el("input");
    this.picker.type = "file";
    this.picker.accept = "image/*";
    this.picker.style.display = "none";
    this.root.append(bar, this.grid, foot, this.picker);

    this.addBtn.addEventListener("click", () => this.openPicker(-1));
    this.clearBtn.addEventListener("click", () => {
      if (this.names.length && confirm("Remove all pictures from Image References? The files stay in the input folder.")) {
        this.names = [];
        this.commit();
      }
    });
    this.picker.addEventListener("change", () => {
      const files = Array.from(this.picker.files ?? []);
      const index = this.replaceIndex;
      this.picker.value = "";
      if (files.length) this.addFiles(files, index);
    });

    // Files dropped anywhere on the grid are added after the last picture.
    // Stop the drop here so ComfyUI does not treat a dropped PNG as a workflow to open.
    this.root.addEventListener("dragover", (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = "copy";
      this.root.classList.add("lhir-dragover");
    });
    this.root.addEventListener("dragleave", (e) => {
      if (!this.root.contains(e.relatedTarget)) this.root.classList.remove("lhir-dragover");
    });
    this.root.addEventListener("drop", (e) => {
      this.root.classList.remove("lhir-dragover");
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.stopPropagation();
      this.addFiles(Array.from(e.dataTransfer.files));
    });

    this.render();
  }

  setNames(names) {
    this.names = parseNames(names);
    this.render();
  }

  openPicker(replaceIndex) {
    if (this.busy) return;
    if (replaceIndex < 0 && this.names.length >= MAX) {
      notify("warn", `All ${MAX} cards are full. Remove a picture first.`);
      return;
    }
    this.replaceIndex = replaceIndex;
    this.picker.multiple = replaceIndex < 0;
    this.picker.click();
  }

  async addFiles(files, replaceIndex = -1) {
    if (this.busy) return;
    let images = Array.from(files).filter((f) => f.type.startsWith("image/"));
    if (images.length < files.length) notify("warn", "Only image files can be added; the others were skipped.");
    if (!images.length) return;
    if (replaceIndex >= 0) {
      images = images.slice(0, 1);
    } else {
      const free = MAX - this.names.length;
      if (images.length > free) {
        notify("warn", `Only ${MAX} pictures fit: ${images.length - free} file(s) were not added.`);
        images = images.slice(0, free);
      }
      if (!images.length) return;
    }
    this.busy = true;
    this.render();
    try {
      for (const file of images) {
        const name = await uploadImage(file);
        if (replaceIndex >= 0) this.names[replaceIndex] = name;
        else this.names.push(name);
        this.render();
      }
    } catch (err) {
      console.error(err);
      notify("error", String(err?.message ?? err));
    } finally {
      this.busy = false;
      this.commit();
    }
  }

  move(from, to) {
    if (from === to || from < 0 || from >= this.names.length) return;
    to = Math.max(0, Math.min(to, this.names.length - 1));
    const [name] = this.names.splice(from, 1);
    this.names.splice(to, 0, name);
    this.commit();
  }

  remove(index) {
    this.names.splice(index, 1);
    this.commit();
  }

  commit() {
    this.render();
    const value = JSON.stringify(this.names);
    try {
      this.widget?.callback?.(value);
    } catch (err) {
      console.error(err);
    }
    this.node.setDirtyCanvas?.(true, true);
    try {
      app.extensionManager?.workflow?.activeWorkflow?.changeTracker?.checkState?.();
    } catch {
      // only marks the workflow as modified; nothing to do if this frontend lacks it
    }
  }

  render() {
    const n = this.names.length;
    this.count.textContent = this.busy ? "Uploading..." : `${n} / ${MAX} images`;
    this.addBtn.disabled = this.busy || n >= MAX;
    this.clearBtn.disabled = this.busy || n === 0;
    this.grid.replaceChildren(...Array.from({ length: MAX }, (_, i) => (i < n ? this.filledCard(i) : this.emptyCard(i))));
  }

  emptyCard(i) {
    const card = el("div", "lhir-card");
    const head = el("div", "lhir-head");
    head.append(el("span", "lhir-title", `Picture ${i + 1}`));
    const body = el("div", "lhir-body");
    body.append(el("span", "lhir-plus", "+"));
    body.title = "Add pictures";
    body.addEventListener("click", () => this.openPicker(-1));
    card.append(head, body);
    this.acceptCardDrops(card, () => this.names.length - 1);
    return card;
  }

  filledCard(i) {
    const name = this.names[i];
    const card = el("div", "lhir-card lhir-filled");
    card.draggable = true;

    const head = el("div", "lhir-head");
    const left = el("button", "lhir-icon", "◀");
    const right = el("button", "lhir-icon", "▶");
    const del = el("button", "lhir-icon", "✕");
    left.title = "Move left";
    right.title = "Move right";
    del.title = "Remove";
    left.disabled = i === 0;
    right.disabled = i === this.names.length - 1;
    left.addEventListener("click", () => this.move(i, i - 1));
    right.addEventListener("click", () => this.move(i, i + 1));
    del.addEventListener("click", () => this.remove(i));
    head.append(el("span", "lhir-title", `Picture ${i + 1}`), left, right, del);

    const body = el("div", "lhir-body");
    body.title = `${name}\nClick to replace`;
    const img = el("img");
    img.alt = name;
    img.draggable = false;
    img.addEventListener("error", () => body.replaceChildren(el("span", "lhir-missing", `missing: ${name}`)));
    img.src = viewUrl(name);
    body.append(img, el("span", "lhir-name", name.split("/").pop()));
    body.addEventListener("click", () => this.openPicker(i));
    card.append(head, body);

    card.addEventListener("dragstart", (e) => {
      e.stopPropagation();
      e.dataTransfer.setData(DRAG_MIME, String(i));
      e.dataTransfer.effectAllowed = "move";
      card.classList.add("lhir-dragging");
    });
    card.addEventListener("dragend", () => card.classList.remove("lhir-dragging"));
    this.acceptCardDrops(card, () => i);
    return card;
  }

  // Dragging one card onto another moves it to that position.
  acceptCardDrops(card, targetIndex) {
    card.addEventListener("dragover", (e) => {
      if (!Array.from(e.dataTransfer.types).includes(DRAG_MIME)) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = "move";
      card.classList.add("lhir-target");
    });
    card.addEventListener("dragleave", () => card.classList.remove("lhir-target"));
    card.addEventListener("drop", (e) => {
      card.classList.remove("lhir-target");
      const from = e.dataTransfer.getData(DRAG_MIME);
      if (from === "") return;
      e.preventDefault();
      e.stopPropagation();
      this.move(Number(from), targetIndex());
    });
  }
}

app.registerExtension({
  name: "MiniMaxH3GridMultiImageHelpers.ImageReferences",

  getCustomWidgets() {
    return {
      [WIDGET_TYPE](node, inputName) {
        injectStyle();
        const grid = new ReferenceGrid(node);
        const widget = node.addDOMWidget(inputName, WIDGET_TYPE, grid.root, {
          getValue: () => JSON.stringify(grid.names),
          setValue: (value) => grid.setNames(value),
          getMinHeight: () => MIN_HEIGHT,
          hideOnZoom: false,
        });
        grid.widget = widget;
        node.__imageReferencesGrid = grid;
        return { widget, minWidth: MIN_WIDTH, minHeight: MIN_HEIGHT };
      },
    };
  },

  beforeRegisterNodeDef(nodeType, nodeData) {
    if (nodeData.name !== NODE_TYPE) return;

    const onNodeCreated = nodeType.prototype.onNodeCreated;
    nodeType.prototype.onNodeCreated = function () {
      const result = onNodeCreated?.apply(this, arguments);
      // a fresh node opens big enough for the 4x4 grid; a saved workflow keeps its own size
      this.setSize([Math.max(this.size[0], 720), Math.max(this.size[1], MIN_HEIGHT + 80)]);
      return result;
    };

    // files dropped on the node's title bar (outside the grid) are added too
    nodeType.prototype.onDragOver = function (e) {
      return hasFiles(e);
    };
    nodeType.prototype.onDragDrop = function (e) {
      const grid = this.__imageReferencesGrid;
      if (!grid || !hasFiles(e)) return false;
      grid.addFiles(Array.from(e.dataTransfer.files));
      return true;
    };
  },
});
