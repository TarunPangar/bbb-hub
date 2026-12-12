"use strict";

(function () {
  // Tabs. Each tab is { id, label, mount(container) }. mount returns an
  // optional function(params) that is called every time the URL changes.
  // To add a tab: write its mount function, add an entry here, and add its
  // /api/<id>/ routes in src/router.c.
  const tabs = [
    { id: "files", label: "Files", mount: mountFiles },
  ];

  const nav = document.getElementById("tabs");
  const view = document.getElementById("view");
  let currentTab = null;
  let onRoute = null;

  // Build an element. Children are appended as text unless they are Nodes,
  // so server-supplied names are never interpreted as HTML.
  function el(tag, attrs, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs || {})) {
      if (value == null || value === false) continue;
      if (key === "class") node.className = value;
      else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
      else node.setAttribute(key, value === true ? "" : value);
    }
    for (const child of children) {
      if (child == null) continue;
      node.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return node;
  }

  // Line icons (24x24). These are constants, never built from server data.
  const ICONS = {
    back: "M19 12H5M11 18l-6-6 6-6",
    up: "M12 19V5M6 11l6-6 6 6",
    prev: "M15 18l-6-6 6-6",
    next: "M9 18l6-6-6-6",
    upload: "M12 16V4M7 9l5-5 5 5M5 20h14",
    download: "M12 4v12M7 11l5 5 5-5M5 20h14",
    newFolder: "M3 7V5h6l2 2h10v12H3zM12 11v5M9.5 13.5h5",
    open: "M14 4h6v6M20 4l-9 9M19 14v6H4V5h6",
    minus: "M5 12h14",
    plus: "M12 5v14M5 12h14",
    fit: "M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5",
    list: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01",
    grid: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
    eye: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
    dir: "M3 6h6l2 2h10v11H3z",
    file: "M6 3h8l4 4v14H6zM14 3v4h4",
    image: "M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9h.01",
    video: "M3 6h13v12H3zM16 10l5-3v10l-5-3",
    audio: "M9 18V5l11-2v13M9 18a3 3 0 1 1-3-3 3 3 0 0 1 3 3zM20 16a3 3 0 1 1-3-3 3 3 0 0 1 3 3z",
    pdf: "M6 3h8l4 4v14H6zM14 3v4h4M9 13h6M9 17h6",
    text: "M6 3h8l4 4v14H6zM14 3v4h4M9 11h6M9 14h6M9 17h3",
  };

  function icon(name) {
    const span = el("span", { class: "icon icon-" + name, "aria-hidden": "true" });
    span.innerHTML = '<svg viewBox="0 0 24 24"><path d="' + ICONS[name] + '"/></svg>';
    return span;
  }

  // A button (or a link, when attrs.href is set) with an icon and a label.
  function button(iconName, label, attrs) {
    const a = Object.assign({ title: label, "aria-label": label }, attrs);
    a.class = "btn" + (a.class ? " " + a.class : "");
    const tag = a.href ? "a" : "button";
    if (tag === "button") a.type = a.type || "button";
    return el(tag, a, icon(iconName), el("span", { class: "label" }, label));
  }

  // ---- Routing: #<tab>?key=value ------------------------------------------

  function route() {
    const [id, query] = location.hash.slice(1).split("?");
    const tab = tabs.find((t) => t.id === id) || tabs[0];
    if (tab !== currentTab) {
      currentTab = tab;
      for (const b of nav.querySelectorAll("button")) {
        b.classList.toggle("active", b.dataset.id === tab.id);
      }
      view.replaceChildren();
      onRoute = tab.mount(view);
    }
    if (onRoute) onRoute(new URLSearchParams(query || ""));
  }

  for (const tab of tabs) {
    nav.append(el("button", {
      type: "button",
      "data-id": tab.id,
      onclick: () => { history.pushState(null, "", "#" + tab.id); route(); },
    }, tab.label));
  }
  // popstate covers Back, Forward and hand edits of the address bar.
  window.addEventListener("popstate", route);

  // ---- Files tab -----------------------------------------------------------

  const KINDS = {
    image: "png jpg jpeg gif webp bmp avif svg ico",
    video: "mp4 m4v webm ogv mov mkv",
    audio: "mp3 wav ogg oga opus m4a aac flac",
    pdf: "pdf",
    text: "txt md log c h cc cpp hpp py sh bash js mjs ts css html htm json xml yaml yml " +
          "toml ini conf cfg csv dts dtsi dtso s asm ld mk rs go java patch diff service rules",
  };
  const TEXT_NAMES = /^(makefile|kconfig|dockerfile|readme|license|copying)$/i;
  const TEXT_LIMIT = 512 * 1024;        // most text shown in the viewer
  const THUMB_LIMIT = 3 * 1024 * 1024;  // bigger images get an icon, to spare the board

  function extOf(name) {
    const i = name.lastIndexOf(".");
    return i < 0 ? "" : name.slice(i + 1).toLowerCase();
  }

  function kindOf(entry) {
    if (entry.type === "dir") return "dir";
    const ext = extOf(entry.name);
    for (const [kind, list] of Object.entries(KINDS)) {
      if (list.split(" ").includes(ext)) return kind;
    }
    return TEXT_NAMES.test(entry.name) ? "text" : "file";
  }

  function formatSize(bytes) {
    if (bytes < 1024) return bytes + " B";
    const units = ["KB", "MB", "GB", "TB"];
    let value = bytes / 1024;
    let i = 0;
    while (value >= 1024 && i < units.length - 1) {
      value /= 1024;
      i++;
    }
    return value.toFixed(value < 10 ? 1 : 0) + " " + units[i];
  }

  const formatTime = (seconds) => new Date(seconds * 1000).toLocaleString();
  const joinPath = (dir, name) => (dir ? dir + "/" + name : name);

  function parentOf(path) {
    const i = path.lastIndexOf("/");
    return i < 0 ? "" : path.slice(0, i);
  }

  function downloadUrl(path, inline) {
    return "/api/files/download?path=" + encodeURIComponent(path) + (inline ? "&inline=1" : "");
  }

  function hashFor(path, viewName) {
    const params = new URLSearchParams();
    if (path) params.set("path", path);
    if (viewName) params.set("view", viewName);
    const query = params.toString();
    return "#files" + (query ? "?" + query : "");
  }

  async function errorMessage(res) {
    try {
      const body = await res.json();
      return body.error || res.statusText;
    } catch (_) {
      return res.status + " " + res.statusText;
    }
  }

  function readSetting(key, fallback) {
    try { return localStorage.getItem(key) || fallback; } catch (_) { return fallback; }
  }

  function saveSetting(key, value) {
    try { localStorage.setItem(key, value); } catch (_) { /* storage is off */ }
  }

  // Zoom and pan for one image inside the stage. scale is relative to the
  // image's own pixels; x, y move its centre away from the centre of the stage.
  function createZoom(stage, img, onChange) {
    let scale = 1;
    let x = 0;
    let y = 0;
    let fitted = true;                 // follow window size until the user zooms
    const width = () => img.naturalWidth || 300;   // some SVGs have no size
    const height = () => img.naturalHeight || 150;
    const fitScale = () => Math.min(1, (stage.clientWidth - 24) / width(), (stage.clientHeight - 24) / height());

    function draw() {
      const w = width() * scale;
      const h = height() * scale;
      // Never drag the picture further than its own edges.
      const maxX = Math.max(0, (w - stage.clientWidth) / 2);
      const maxY = Math.max(0, (h - stage.clientHeight) / 2);
      x = Math.min(maxX, Math.max(-maxX, x));
      y = Math.min(maxY, Math.max(-maxY, y));
      img.style.width = w + "px";
      img.style.height = h + "px";
      img.style.left = (stage.clientWidth - w) / 2 + x + "px";
      img.style.top = (stage.clientHeight - h) / 2 + y + "px";
      const movable = maxX > 0 || maxY > 0;
      img.classList.toggle("movable", movable);
      onChange(scale, movable);
    }

    // Change scale while the point (px, py), measured from the stage centre,
    // stays over the same spot of the picture.
    function zoomTo(next, px = 0, py = 0) {
      const fit = fitScale();
      next = Math.min(Math.max(8, fit), Math.max(fit, next));
      x = px - (px - x) * (next / scale);
      y = py - (py - y) * (next / scale);
      scale = next;
      fitted = next === fit;
      draw();
    }

    function fit() {
      scale = fitScale();
      x = y = 0;
      fitted = true;
      draw();
    }

    fit();
    return {
      fit,
      zoomTo,
      by: (factor, px, py) => zoomTo(scale * factor, px, py),
      pan(dx, dy) { x += dx; y += dy; draw(); },
      toggle(px, py) { if (fitted) zoomTo(Math.max(1, fitScale() * 2.5), px, py); else fit(); },
      resize() { if (fitted) fit(); else draw(); },
      isFitted: () => fitted,
    };
  }

  function mountFiles(root) {
    let cwd = null;          // folder currently listed
    let entries = [];
    let shown = [];          // entries after search and sort
    let sortKey = "name";
    let sortDir = 1;
    let layout = readSetting("layout", "list");
    let loadSeq = 0;
    let viewing = null;      // name of the file open in the viewer
    let lastFocus = null;

    // Push a new URL (or replace the current one) and redraw from it.
    function go(path, viewName, replace) {
      const state = viewName ? { viewer: replace ? !!(history.state && history.state.viewer) : true } : null;
      history[replace ? "replaceState" : "pushState"](state, "", hashFor(path, viewName));
      route();
    }

    // ---- page ----

    const status = el("div", { class: "status", role: "status" });
    const progress = el("progress", { max: "100", value: "0", hidden: true });
    const crumbs = el("nav", { class: "crumbs", "aria-label": "Current folder" });
    const listing = el("div", {});

    const upButton = button("up", "Up", { disabled: true, onclick: () => go(parentOf(cwd)) });
    const fileInput = el("input", { type: "file", multiple: true, hidden: true });
    fileInput.addEventListener("change", () => {
      const files = Array.from(fileInput.files);
      fileInput.value = "";
      upload(files);
    });
    const search = el("input", { type: "search", class: "search", placeholder: "Search this folder", "aria-label": "Search this folder" });
    search.addEventListener("input", render);
    const layoutButton = button("grid", "Grid view", {
      onclick: () => {
        layout = layout === "grid" ? "list" : "grid";
        saveSetting("layout", layout);
        render();
      },
    });

    const toolbar = el("div", { class: "toolbar" },
      upButton,
      button("upload", "Upload", { class: "primary", onclick: () => fileInput.click() }),
      button("newFolder", "New folder", { onclick: () => { folderName.value = ""; folderDialog.showModal(); } }),
      search, layoutButton, fileInput);

    // ---- new folder dialog ----

    const folderName = el("input", { type: "text", required: true, maxlength: "200", "aria-label": "Folder name", placeholder: "Folder name" });
    const folderForm = el("form", { method: "dialog" },
      el("h2", {}, "New folder"),
      folderName,
      el("div", { class: "dialog-actions" },
        el("button", { type: "button", class: "btn", onclick: () => folderDialog.close() }, "Cancel"),
        el("button", { type: "submit", class: "btn primary" }, "Create")));
    const folderDialog = el("dialog", {}, folderForm);
    folderForm.addEventListener("submit", () => makeFolder(folderName.value.trim()));

    const dropHint = el("div", { class: "drop-hint", hidden: true }, icon("upload"), "Drop files to upload");

    // ---- viewer ----

    const viewerName = el("strong", {});
    const viewerMeta = el("small", {});
    const stage = el("div", { class: "stage" });
    const backButton = button("back", "Back", { onclick: closeViewer });
    const prevButton = button("prev", "Previous", { class: "icon-only", onclick: () => step(-1) });
    const nextButton = button("next", "Next", { class: "icon-only", onclick: () => step(1) });
    const viewerDownload = button("download", "Download", { href: "#", class: "primary" });
    const viewerOpen = button("open", "New tab", { href: "#", target: "_blank", rel: "noopener" });
    const viewer = el("div", { class: "viewer", role: "dialog", "aria-modal": "true", "aria-label": "File preview", hidden: true },
      el("div", { class: "viewer-bar" },
        backButton,
        el("div", { class: "viewer-title" }, viewerName, viewerMeta),
        prevButton, nextButton, viewerOpen, viewerDownload),
      stage);

    let zoom = null;          // set while an image is shown
    const zoomLevel = el("button", { type: "button", class: "btn zoom-level", title: "Actual size", onclick: () => zoom.zoomTo(1) });
    const zoomBar = el("div", { class: "zoom-bar", hidden: true },
      button("minus", "Zoom out", { class: "icon-only", onclick: () => zoom.by(1 / 1.4) }),
      zoomLevel,
      button("plus", "Zoom in", { class: "icon-only", onclick: () => zoom.by(1.4) }),
      button("fit", "Fit to screen", { class: "icon-only", onclick: () => zoom.fit() }));
    viewer.append(zoomBar);

    root.append(el("section", {}, crumbs, toolbar, progress, status, listing), dropHint, folderDialog);
    document.body.append(viewer);

    function setStatus(message, isError) {
      status.textContent = message || "";
      status.className = "status" + (isError ? " error" : "");
    }

    // Returns true if the folder was listed.
    async function load(path) {
      const seq = ++loadSeq;
      setStatus("Loading…");
      try {
        const res = await fetch("/api/files/list?path=" + encodeURIComponent(path));
        if (!res.ok) {
          const message = await errorMessage(res);
          if (seq === loadSeq) setStatus(message, true);
          return false;
        }
        const data = await res.json();
        if (seq !== loadSeq) return false;    // a newer request is running
        cwd = data.path;
        entries = data.entries;
        search.value = "";
        render();
        setStatus(data.truncated ? "Folder has too many entries; showing the first ones." : "");
        return true;
      } catch (err) {
        if (seq === loadSeq) setStatus("Could not load folder: " + err.message, true);
        return false;
      }
    }

    function renderCrumbs() {
      const items = [el("button", { type: "button", onclick: () => go("") }, "Share")];
      let acc = "";
      for (const part of cwd.split("/").filter(Boolean)) {
        acc = joinPath(acc, part);
        const target = acc;
        items.push(el("span", { class: "sep" }, "/"), el("button", { type: "button", onclick: () => go(target) }, part));
      }
      crumbs.replaceChildren(...items);
      upButton.disabled = cwd === "";
    }

    function openEntry(entry) {
      if (entry.type === "dir") {
        go(joinPath(cwd, entry.name));
      } else {
        lastFocus = document.activeElement;
        go(cwd, entry.name);
      }
    }

    function fileActions(entry) {
      if (entry.type !== "file") return [];
      return [
        button("eye", "Preview", { class: "icon-only small", onclick: () => openEntry(entry) }),
        button("download", "Download", { class: "icon-only small", href: downloadUrl(joinPath(cwd, entry.name)) }),
      ];
    }

    function nameControl(entry, ...children) {
      const usable = entry.type === "dir" || entry.type === "file";
      if (!usable) return el("span", { class: "name" }, ...children);
      return el("button", { type: "button", class: "name", title: entry.name, onclick: () => openEntry(entry) }, ...children);
    }

    function sortHeader(key, label) {
      const arrow = sortKey === key ? (sortDir > 0 ? " ▲" : " ▼") : "";
      return el("th", { "aria-sort": sortKey === key ? (sortDir > 0 ? "ascending" : "descending") : null },
        el("button", {
          type: "button",
          onclick: () => {
            sortDir = sortKey === key ? -sortDir : 1;
            sortKey = key;
            render();
          },
        }, label + arrow));
    }

    function renderList() {
      const rows = shown.map((entry) => {
        const kind = kindOf(entry);
        return el("tr", {},
          el("td", {}, nameControl(entry, icon(kind), el("span", {}, entry.name))),
          el("td", {}, entry.type === "file" ? formatSize(entry.size) : "—"),
          el("td", {}, formatTime(entry.mtime)),
          el("td", { class: "actions" }, ...fileActions(entry)));
      });
      return el("table", { class: "files" },
        el("thead", {}, el("tr", {},
          sortHeader("name", "Name"), sortHeader("size", "Size"), sortHeader("mtime", "Modified"),
          el("th", {}, "Actions"))),
        el("tbody", {}, ...rows));
    }

    function renderGrid() {
      return el("ul", { class: "grid" }, ...shown.map((entry) => {
        const kind = kindOf(entry);
        const thumb = kind === "image" && entry.size <= THUMB_LIMIT
          ? el("img", { src: downloadUrl(joinPath(cwd, entry.name), true), loading: "lazy", alt: "" })
          : icon(kind);
        if (thumb.tagName === "IMG") thumb.addEventListener("error", () => thumb.replaceWith(icon(kind)));
        return el("li", { class: "card" },
          nameControl(entry, el("span", { class: "thumb" }, thumb), el("span", { class: "card-name" }, entry.name)),
          el("div", { class: "card-foot" },
            el("small", {}, entry.type === "file" ? formatSize(entry.size) : "Folder"),
            el("span", {}, ...fileActions(entry))));
      }));
    }

    function render() {
      if (cwd === null) return;          // nothing listed yet
      renderCrumbs();
      const needle = search.value.trim().toLowerCase();
      shown = entries.filter((e) => e.name.toLowerCase().includes(needle));
      shown.sort((a, b) => {
        const dirs = (b.type === "dir") - (a.type === "dir");
        if (dirs) return dirs;
        const byName = a.name.localeCompare(b.name, undefined, { numeric: true });
        return sortDir * (sortKey === "name" ? byName : a[sortKey] - b[sortKey] || byName);
      });

      const other = layout === "grid" ? "list" : "grid";
      const label = other === "grid" ? "Grid view" : "List view";
      layoutButton.replaceChildren(icon(other), el("span", { class: "label" }, label));
      layoutButton.title = label;
      layoutButton.setAttribute("aria-label", label);

      if (shown.length === 0) {
        listing.replaceChildren(el("div", { class: "empty" }, icon("dir"),
          el("p", {}, needle ? "Nothing matches your search" : "This folder is empty. Drop files here to upload.")));
      } else {
        listing.replaceChildren(layout === "grid" ? renderGrid() : renderList());
      }
    }

    // ---- preview ----

    // Stop video/audio downloads too, so the server thread is freed.
    function clearStage() {
      for (const media of stage.querySelectorAll("video, audio")) {
        media.pause();
        media.removeAttribute("src");
        media.load();
      }
      stage.replaceChildren();
      stage.classList.remove("image-stage");
      zoom = null;
      zoomBar.hidden = true;
    }

    function notice(entry, message, offerText) {
      const path = joinPath(cwd, entry.name);
      return el("div", { class: "notice" },
        icon(kindOf(entry)),
        el("p", {}, message),
        el("div", { class: "dialog-actions" },
          offerText ? button("text", "Open as text", { onclick: () => showText(entry) }) : null,
          button("download", "Download", { class: "primary", href: downloadUrl(path) })));
    }

    async function showText(entry) {
      clearStage();
      if (entry.size === 0) {
        stage.append(el("div", { class: "notice" }, el("p", {}, "This file is empty")));
        return;
      }
      const holder = el("div", { class: "text-view" }, el("div", { class: "spinner" }));
      stage.append(holder);
      try {
        const res = await fetch(downloadUrl(joinPath(cwd, entry.name)), {
          headers: { Range: "bytes=0-" + (TEXT_LIMIT - 1) },
        });
        if (!res.ok) throw new Error(await errorMessage(res));
        const text = await res.text();
        if (!holder.isConnected) return;       // user moved on
        if (text.includes("\0")) {
          holder.replaceWith(notice(entry, "This is a binary file, so it cannot be shown as text."));
          return;
        }
        holder.replaceChildren(
          entry.size > TEXT_LIMIT
            ? el("p", { class: "cut" }, "Showing the first " + formatSize(TEXT_LIMIT) + ". Download for the whole file.")
            : "",
          el("pre", { tabindex: "0" }, text));
      } catch (err) {
        if (holder.isConnected) holder.replaceWith(notice(entry, "Could not load the file: " + err.message));
      }
    }

    // Image, video or audio element with a spinner and an error message.
    function showMedia(entry, node, readyEvent, failMessage) {
      const spinner = el("div", { class: "spinner" });
      node.addEventListener(readyEvent, () => spinner.remove());
      node.addEventListener("error", () => {
        if (!node.isConnected) return;
        clearStage();
        stage.append(notice(entry, failMessage));
      });
      stage.append(spinner, node);
      node.src = downloadUrl(joinPath(cwd, entry.name), true);
    }

    const WEB_COPY = ".web.mp4";   // written by tools/make-web-video.sh

    // Plays the browser-friendly copy of a video when there is one, because
    // browsers cannot decode some formats (HEVC from phones and drones).
    function showVideo(entry, useOriginal) {
      clearStage();
      const copy = entries.find((e) => e.type === "file" && e.name === entry.name + WEB_COPY);
      const source = copy && !useOriginal ? copy : entry;
      const help = "To make a copy that plays, run on your PC:  tools/make-web-video.sh \"" + entry.name + "\"";
      const video = el("video", { controls: true, autoplay: true, playsinline: true, preload: "metadata" });
      // Some browsers play only the sound and report no error: no picture size.
      video.addEventListener("loadedmetadata", () => {
        if (video.videoWidth || !video.isConnected) return;
        clearStage();
        stage.append(notice(entry, "Your browser cannot decode the picture in this video (often HEVC). " + help));
      });
      showMedia(source, video, "loadedmetadata", "Your browser cannot play this video. " + help);
      if (copy) {
        stage.append(el("div", { class: "media-note" },
          useOriginal ? "Playing the original." : "Playing the browser-friendly copy.",
          el("button", { type: "button", class: "btn", onclick: () => showVideo(entry, !useOriginal) },
            useOriginal ? "Play the copy" : "Play the original")));
      } else if (!entry.name.endsWith(WEB_COPY)) {
        stage.append(el("details", { class: "media-note" },
          el("summary", {}, "No picture?"), el("span", {}, help)));
      }
    }

    function showPreview(entry) {
      clearStage();
      const kind = kindOf(entry);
      const url = downloadUrl(joinPath(cwd, entry.name), true);

      if (kind === "image") {
        const img = el("img", { alt: entry.name, draggable: "false" });
        stage.classList.add("image-stage");
        img.addEventListener("load", () => {
          if (!img.isConnected) return;
          zoomBar.hidden = false;
          zoom = createZoom(stage, img, (scale) => { zoomLevel.textContent = Math.round(scale * 100) + "%"; });
        });
        showMedia(entry, img, "load", "This image could not be shown. It may be damaged or in an unsupported format.");
      } else if (kind === "video") {
        showVideo(entry, false);
      } else if (kind === "audio") {
        const audio = el("audio", { controls: true, autoplay: true, preload: "metadata" });
        showMedia(entry, audio, "loadedmetadata", "Your browser cannot play this audio format.");
      } else if (kind === "pdf") {
        if (navigator.pdfViewerEnabled === false) {
          stage.append(notice(entry, "This browser cannot show PDFs inside the page. Use New tab or Download."));
        } else {
          stage.append(el("iframe", { src: url, title: entry.name }));
        }
      } else if (kind === "text") {
        showText(entry);
      } else {
        stage.append(notice(entry, "No preview for this file type.", true));
      }
    }

    const viewable = () => shown.filter((e) => e.type === "file");

    function openViewer(entry) {
      const files = viewable();
      const index = files.findIndex((e) => e.name === entry.name);
      viewing = entry.name;
      viewerName.textContent = entry.name;
      viewerMeta.textContent = formatSize(entry.size) + " · " + formatTime(entry.mtime) +
        (index >= 0 ? " · " + (index + 1) + " of " + files.length : "");
      prevButton.disabled = index <= 0;
      nextButton.disabled = index < 0 || index >= files.length - 1;
      viewerDownload.href = downloadUrl(joinPath(cwd, entry.name));
      viewerOpen.href = downloadUrl(joinPath(cwd, entry.name), true);
      // Only these types render on their own; others would just download.
      viewerOpen.hidden = !["image", "video", "audio", "pdf"].includes(kindOf(entry));
      const wasHidden = viewer.hidden;
      viewer.hidden = false;
      root.parentElement.querySelector("header").inert = true;
      root.inert = true;
      document.body.classList.add("viewing");
      showPreview(entry);
      if (wasHidden) backButton.focus();
    }

    function hideViewer() {
      if (viewer.hidden) return;
      viewing = null;
      clearStage();
      viewer.hidden = true;
      root.parentElement.querySelector("header").inert = false;
      root.inert = false;
      document.body.classList.remove("viewing");
      if (lastFocus && lastFocus.isConnected) lastFocus.focus();
    }

    function closeViewer() {
      // If we opened the viewer from the list, Back returns there. If the page
      // was loaded straight on a file, there is nothing to go back to.
      if (history.state && history.state.viewer) history.back();
      else go(cwd, null, true);
    }

    function step(delta) {
      const files = viewable();
      const next = files[files.findIndex((e) => e.name === viewing) + delta];
      if (next) go(cwd, next.name, true);
    }

    document.addEventListener("keydown", (e) => {
      if (viewer.hidden) return;
      if (e.key === "Escape") closeViewer();
      else if (["VIDEO", "AUDIO", "PRE"].includes(e.target.tagName)) return;  // arrows seek or scroll
      else if (zoom && (e.key === "+" || e.key === "=")) zoom.by(1.4);
      else if (zoom && e.key === "-") zoom.by(1 / 1.4);
      else if (zoom && e.key === "0") zoom.fit();
      else if (zoom && !zoom.isFitted() && e.key.startsWith("Arrow")) {   // zoomed: arrows pan
        e.preventDefault();
        zoom.pan(e.key === "ArrowLeft" ? 80 : e.key === "ArrowRight" ? -80 : 0,
                 e.key === "ArrowUp" ? 80 : e.key === "ArrowDown" ? -80 : 0);
      }
      else if (e.key === "ArrowLeft") step(-1);
      else if (e.key === "ArrowRight") step(1);
    });

    // Mouse wheel, drag, double-click or double-tap, pinch and swipe on images.
    const fromCentre = (cx, cy) => {
      const box = stage.getBoundingClientRect();
      return [cx - box.left - box.width / 2, cy - box.top - box.height / 2];
    };
    const pointers = new Map();
    let gesture = null;       // one-finger drag: start point and time
    let lastTap = null;

    stage.addEventListener("wheel", (e) => {
      if (!zoom) return;
      e.preventDefault();
      const delta = e.deltaY * (e.deltaMode === 1 ? 30 : 1);   // lines -> pixels
      zoom.by(Math.exp(-delta * (e.ctrlKey ? 0.01 : 0.0015)), ...fromCentre(e.clientX, e.clientY));
    }, { passive: false });

    stage.addEventListener("pointerdown", (e) => {
      if (!zoom || e.button !== 0) return;
      stage.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      gesture = pointers.size === 1 ? { x: e.clientX, y: e.clientY, time: e.timeStamp } : null;
    });

    stage.addEventListener("pointermove", (e) => {
      const last = pointers.get(e.pointerId);
      if (!zoom || !last) return;
      const now = { x: e.clientX, y: e.clientY };
      if (pointers.size === 2) {
        const [other] = [...pointers].filter(([key]) => key !== e.pointerId).map(([, p]) => p);
        const before = Math.hypot(last.x - other.x, last.y - other.y);
        const after = Math.hypot(now.x - other.x, now.y - other.y);
        zoom.pan((now.x - last.x) / 2, (now.y - last.y) / 2);
        if (before > 0) zoom.by(after / before, ...fromCentre((now.x + other.x) / 2, (now.y + other.y) / 2));
      } else {
        zoom.pan(now.x - last.x, now.y - last.y);
      }
      pointers.set(e.pointerId, now);
    });

    function pointerEnd(e) {
      if (!pointers.delete(e.pointerId) || !zoom || !gesture || e.type === "pointercancel") return;
      const dx = e.clientX - gesture.x;
      const moved = Math.hypot(dx, e.clientY - gesture.y);
      const quick = e.timeStamp - gesture.time < 300;
      gesture = null;
      if (moved < 8 && quick) {
        if (lastTap && e.timeStamp - lastTap.time < 350 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30) {
          lastTap = null;
          zoom.toggle(...fromCentre(e.clientX, e.clientY));
        } else {
          lastTap = { x: e.clientX, y: e.clientY, time: e.timeStamp };
        }
      } else if (e.pointerType === "touch" && zoom.isFitted() && Math.abs(dx) > 60) {
        step(dx < 0 ? 1 : -1);
      }
    }
    stage.addEventListener("pointerup", pointerEnd);
    stage.addEventListener("pointercancel", pointerEnd);
    new ResizeObserver(() => { if (zoom) zoom.resize(); }).observe(stage);

    // ---- upload and new folder ----

    function uploadOne(dir, file, label) {
      return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open("POST", "/api/files/upload?path=" + encodeURIComponent(dir) +
                         "&name=" + encodeURIComponent(file.name));
        xhr.upload.onprogress = (e) => {
          if (e.lengthComputable) {
            const percent = Math.round((100 * e.loaded) / e.total);
            progress.value = percent;
            setStatus(label + " " + file.name + " (" + percent + "%)");
          }
        };
        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300) {
            resolve();
          } else {
            let message = String(xhr.status);
            try { message = JSON.parse(xhr.responseText).error || message; } catch (_) { /* keep status */ }
            reject(new Error(message));
          }
        };
        xhr.onerror = () => reject(new Error("network error"));
        xhr.send(file);
      });
    }

    let uploading = false;

    async function upload(files) {
      if (!files.length || cwd === null) return;
      if (uploading) {
        setStatus("Wait for the current upload to finish.", true);
        return;
      }
      uploading = true;
      const dir = cwd;              // the user may browse away while this runs
      progress.value = 0;
      progress.hidden = false;
      let failure = null;
      for (let i = 0; i < files.length; i++) {
        try {
          await uploadOne(dir, files[i], "Uploading " + (i + 1) + "/" + files.length + ":");
        } catch (err) {
          failure = "Upload of " + files[i].name + " failed: " + err.message;
          break;
        }
      }
      uploading = false;
      progress.hidden = true;
      if (cwd === dir) await load(dir);
      if (failure) setStatus(failure, true);
      else setStatus("Uploaded " + files.length + " file(s).");
    }

    async function makeFolder(name) {
      if (!name || cwd === null) return;
      try {
        const res = await fetch("/api/files/mkdir?path=" + encodeURIComponent(cwd) +
                                "&name=" + encodeURIComponent(name), { method: "POST" });
        if (!res.ok) {
          setStatus(await errorMessage(res), true);
          return;
        }
        await load(cwd);
      } catch (err) {
        setStatus(err.message, true);
      }
    }

    // Drag and drop from the desktop.
    const hasFiles = (e) => e.dataTransfer && e.dataTransfer.types.includes("Files");
    let dragDepth = 0;
    window.addEventListener("dragenter", (e) => {
      if (!hasFiles(e) || !viewer.hidden) return;
      e.preventDefault();
      dragDepth++;
      dropHint.hidden = false;
    });
    window.addEventListener("dragover", (e) => { if (hasFiles(e)) e.preventDefault(); });
    window.addEventListener("dragleave", (e) => {
      if (hasFiles(e) && dragDepth > 0 && --dragDepth === 0) dropHint.hidden = true;
    });
    window.addEventListener("drop", (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();         // otherwise the browser opens the file
      dragDepth = 0;
      dropHint.hidden = true;
      if (viewer.hidden) upload(Array.from(e.dataTransfer.files));
    });

    // ---- URL -> page ----

    return async function onFilesRoute(params) {
      const path = params.get("path") || "";
      const name = params.get("view");
      if (path !== cwd) {
        hideViewer();
        const requested = location.hash;
        if (!(await load(path))) return;
        // The URL may have changed while the folder was loading.
        if (location.hash !== requested) return;
      }
      const entry = name && entries.find((e) => e.name === name && e.type === "file");
      if (entry) {
        if (viewing !== name) openViewer(entry);
      } else {
        hideViewer();
        if (name) setStatus("File not found: " + name, true);
      }
    };
  }

  route();
})();
