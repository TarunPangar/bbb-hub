"use strict";

(function () {
  // Tabs. Each tab is { id, label, mount(container) }. mount runs once, when the
  // tab is first opened. After that the tab is only hidden and shown, so an
  // upload keeps going while another tab is open. mount returns an optional
  // function(params) that is called every time the URL changes while the tab is
  // open, and with null when the user leaves the tab.
  // To add a tab: write its mount function, add an entry here, and add its
  // /api/<id>/ routes in src/router.c.
  const tabs = [
    { id: "files", label: "Files", mount: mountFiles },
    { id: "system", label: "System", mount: mountSystem },
  ];

  const nav = document.getElementById("tabs");
  const view = document.getElementById("view");
  let currentTab = null;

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
      if (currentTab) {
        currentTab.panel.hidden = true;
        if (currentTab.onRoute) currentTab.onRoute(null);
      }
      currentTab = tab;
      for (const b of nav.querySelectorAll("button")) {
        const active = b.dataset.id === tab.id;
        b.classList.toggle("active", active);
        if (active) b.setAttribute("aria-current", "page");
        else b.removeAttribute("aria-current");
      }
      if (!tab.panel) {
        tab.panel = el("div", {});
        view.append(tab.panel);
        tab.onRoute = tab.mount(tab.panel);
      }
      tab.panel.hidden = false;
    }
    if (tab.onRoute) tab.onRoute(new URLSearchParams(query || ""));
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
    const progress = el("progress", { max: "100", value: "0", "aria-label": "Upload progress" });
    const uploadBar = el("div", { class: "upload-bar", hidden: true }, progress,
      el("button", { type: "button", class: "btn", onclick: () => stopUpload && stopUpload() }, "Stop"));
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

    root.append(el("section", {}, crumbs, toolbar, uploadBar, status, listing), dropHint, folderDialog);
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
      document.querySelector("header").inert = true;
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
      document.querySelector("header").inert = false;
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

    const STALL_MS = 25 * 1000;       // the server drops a silent connection after 20 s
    const TRIES = 3;                  // per file, while the server is answering

    let uploading = false;
    let stopUpload = null;            // stops the running upload

    // One attempt. Errors with .final set would fail the same way again.
    function uploadOne(dir, file, signal, onPercent) {
      return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        let stall = null;
        const alive = () => {
          clearTimeout(stall);
          stall = setTimeout(() => { xhr.abort(); done(new Error("the connection stalled")); }, STALL_MS);
        };
        const stop = () => { xhr.abort(); done(new Error("stopped")); };
        function done(err) {
          clearTimeout(stall);
          signal.removeEventListener("abort", stop);
          if (err) reject(err);
          else resolve();
        }
        signal.addEventListener("abort", stop);
        xhr.open("POST", "/api/files/upload?path=" + encodeURIComponent(dir) +
                         "&name=" + encodeURIComponent(file.name));
        xhr.upload.onprogress = (e) => {
          alive();
          if (e.lengthComputable && e.total) onPercent((100 * e.loaded) / e.total);
        };
        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300) {
            done();
            return;
          }
          let message = String(xhr.status);
          try { message = JSON.parse(xhr.responseText).error || message; } catch (_) { /* keep status */ }
          const err = new Error(message);
          // 400 can also mean that the connection broke halfway.
          err.final = xhr.status > 400 && xhr.status < 500;
          done(err);
        };
        xhr.onerror = () => done(new Error("network error"));
        alive();
        xhr.send(file);
      });
    }

    function pause(ms, signal) {
      return new Promise((resolve) => {
        const end = () => { clearTimeout(timer); signal.removeEventListener("abort", end); resolve(); };
        const timer = setTimeout(end, ms);
        signal.addEventListener("abort", end);
      });
    }

    async function serverAnswers() {
      const abort = new AbortController();
      const limit = setTimeout(() => abort.abort(), 5000);
      try {
        await fetch("/api/system/stats", { cache: "no-store", signal: abort.signal });
        return true;
      } catch (_) {
        return false;
      } finally {
        clearTimeout(limit);
      }
    }

    // Upload one file, and keep going through a lost connection: a phone drops
    // off WiFi when it sleeps. Waiting for the server does not use up a try.
    async function uploadWithRetry(dir, file, signal, label, onPercent) {
      try {
        await file.slice(0, 1).arrayBuffer();
      } catch (_) {
        throw new Error("the browser could not read this file");
      }
      for (let attempt = 1; ; attempt++) {
        try {
          await uploadOne(dir, file, signal, onPercent);
          return;
        } catch (err) {
          if (signal.aborted || err.final) throw err;
          while (!(await serverAnswers())) {
            if (signal.aborted) throw err;
            setStatus(label + " connection lost. The upload continues when it is back.", true);
            await pause(3000, signal);
          }
          if (signal.aborted || attempt >= TRIES) throw err;
          await pause(1000, signal);
        }
      }
    }

    async function upload(files) {
      if (!files.length || cwd === null) return;
      if (uploading) {
        setStatus("Wait for the current upload to finish.", true);
        return;
      }
      uploading = true;
      const dir = cwd;              // the user may browse away while this runs
      // Files already here with the same name and size are skipped, so picking
      // the same photos again only sends the missing ones.
      const have = new Map(entries.filter((e) => e.type === "file").map((e) => [e.name, e.size]));
      const abort = new AbortController();
      stopUpload = () => abort.abort();
      progress.value = 0;
      uploadBar.hidden = false;
      let sent = 0;
      let skipped = 0;
      const failed = [];
      for (let i = 0; i < files.length && !abort.signal.aborted; i++) {
        const file = files[i];
        if (have.get(file.name) === file.size) {
          skipped++;
          continue;
        }
        const label = "Uploading " + (i + 1) + "/" + files.length + ":";
        const onPercent = (percent) => {
          progress.value = (100 * i + percent) / files.length;
          setStatus(label + " " + file.name + " (" + Math.round(percent) + "%)");
        };
        onPercent(0);
        try {
          await uploadWithRetry(dir, file, abort.signal, label, onPercent);
          have.set(file.name, file.size);
          sent++;
        } catch (err) {
          // One bad file must not stop the rest.
          if (!abort.signal.aborted) failed.push(file.name + " (" + err.message + ")");
        }
      }
      uploading = false;
      stopUpload = null;
      uploadBar.hidden = true;
      if (cwd === dir) await load(dir);
      const parts = [(abort.signal.aborted ? "Stopped. " : "") + "Uploaded " + sent + " of " + files.length + " file(s)"];
      if (skipped) parts.push(skipped + " already here");
      if (failed.length) {
        parts.push(failed.length + " failed: " + failed.slice(0, 3).join(", ") + (failed.length > 3 ? " and more" : ""));
      }
      setStatus(parts.join(" · "), failed.length > 0);
    }

    window.addEventListener("beforeunload", (e) => { if (uploading) e.preventDefault(); });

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
      if (!hasFiles(e) || !viewer.hidden || root.hidden) return;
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
      if (viewer.hidden && !root.hidden) upload(Array.from(e.dataTransfer.files));
    });

    // ---- URL -> page ----

    return async function onFilesRoute(params) {
      if (!params) {            // another tab was opened
        hideViewer();
        return;
      }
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

  // ---- System tab ----------------------------------------------------------

  const POLL_MS = 2000;
  const WINDOW_MS = 5 * 60 * 1000;      // history shown in the charts
  const GAP_MS = 10 * 1000;             // a longer pause breaks the line

  function svg(tag, attrs, ...children) {
    const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [key, value] of Object.entries(attrs || {})) node.setAttribute(key, value);
    node.append(...children);
    return node;
  }

  function formatUptime(ms) {
    const minutes = Math.floor(ms / 60000);
    const days = Math.floor(minutes / 1440);
    const hours = Math.floor(minutes / 60) % 24;
    if (days) return days + " d " + hours + " h";
    return hours ? hours + " h " + (minutes % 60) + " min" : minutes + " min";
  }

  const formatPercent = (value) => Math.round(value) + "%";
  const formatRate = (value) => formatSize(Math.round(value)) + "/s";

  // Line chart of the last five minutes. series is [{ key, name }], and each
  // sample is { t, [key]: number }. topFor(max) picks the top of the scale.
  function createChart(title, series, format, topFor) {
    const HEIGHT = 170;
    const PAD = { left: 70, right: 12, top: 10, bottom: 24 };
    let samples = [];
    let picked = null;                  // time of the sample under the pointer

    const plot = svg("svg", { height: HEIGHT, tabindex: "0", role: "img" });
    const tip = el("div", { class: "chart-tip", hidden: true });
    const legend = series.length > 1
      ? el("div", { class: "legend" }, ...series.map((s, i) =>
          el("span", {}, el("i", { class: "key key-" + (i + 1) }), s.name)))
      : null;
    const node = el("section", { class: "panel" },
      el("div", { class: "panel-head" }, el("h2", {}, title), legend),
      el("div", { class: "plot" }, plot, tip));

    function draw() {
      const width = plot.clientWidth;
      if (!width) return;               // hidden tab
      const w = width - PAD.left - PAD.right;
      const h = HEIGHT - PAD.top - PAD.bottom;
      const now = samples.length ? samples[samples.length - 1].t : 0;
      const top = topFor(Math.max(0, ...samples.flatMap((s) => series.map((c) => s[c.key]))));
      const px = (t) => PAD.left + w * (1 - (now - t) / WINDOW_MS);
      const py = (v) => PAD.top + h * (1 - Math.min(v, top) / top);

      const parts = [];
      const label = (x, y, anchor, text) => svg("text", { x, y, "text-anchor": anchor }, text);
      for (const part of [0, 0.5, 1]) {
        const y = py(top * part);
        parts.push(svg("line", { class: part ? "gridline" : "baseline", x1: PAD.left, x2: width - PAD.right, y1: y, y2: y }));
        parts.push(label(PAD.left - 8, y + 4, "end", format(top * part)));
      }
      parts.push(label(PAD.left, HEIGHT - 6, "start", "5 min ago"));
      parts.push(label(width - PAD.right, HEIGHT - 6, "end", "now"));

      const sample = picked === null ? null : samples.find((s) => s.t === picked);
      if (sample) {
        const x = px(sample.t);
        parts.push(svg("line", { class: "crosshair", x1: x, x2: x, y1: PAD.top, y2: PAD.top + h }));
      }
      series.forEach((s, i) => {
        let d = "";
        samples.forEach((point, n) => {
          const joined = n && point.t - samples[n - 1].t <= GAP_MS;
          d += (joined ? "L" : "M") + px(point.t).toFixed(1) + " " + py(point[s.key]).toFixed(1);
        });
        parts.push(svg("path", { class: "line line-" + (i + 1), d }));
        const dot = sample || samples[samples.length - 1];
        if (dot) parts.push(svg("circle", { class: "dot dot-" + (i + 1), cx: px(dot.t), cy: py(dot[s.key]), r: 4 }));
      });
      plot.replaceChildren(...parts);

      const last = samples[samples.length - 1];
      plot.setAttribute("aria-label", title + (last
        ? ", now " + series.map((s) => s.name + " " + format(last[s.key])).join(", ") : ""));

      tip.hidden = !sample;
      if (sample) {
        const ago = Math.round((now - sample.t) / 1000);
        tip.replaceChildren(
          el("small", {}, ago ? ago + " s ago" : "now"),
          ...series.map((s, i) => el("div", {},
            el("i", { class: "key key-" + (i + 1) }), el("strong", {}, format(sample[s.key])), " " + s.name)));
        // Sit beside the crosshair, on the side that has room.
        const x = px(sample.t);
        tip.style.left = x < width / 2 ? x + 12 + "px" : "auto";
        tip.style.right = x < width / 2 ? "auto" : width - x + 12 + "px";
      }
    }

    function pick(sample) {
      picked = sample ? sample.t : null;
      draw();
    }
    function pickAt(e) {
      if (!samples.length) return;
      const box = plot.getBoundingClientRect();
      const share = (e.clientX - box.left - PAD.left) / (box.width - PAD.left - PAD.right);
      const t = samples[samples.length - 1].t - (1 - share) * WINDOW_MS;
      pick(samples.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a)));
    }
    plot.addEventListener("pointermove", pickAt);
    plot.addEventListener("pointerdown", pickAt);
    plot.addEventListener("pointerleave", () => pick(null));
    plot.addEventListener("blur", () => pick(null));
    plot.addEventListener("keydown", (e) => {
      if (!samples.length || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
      e.preventDefault();
      const at = samples.findIndex((s) => s.t === picked);
      const from = at < 0 ? samples.length : at;
      const to = from + (e.key === "ArrowLeft" ? -1 : 1);
      pick(samples[Math.min(samples.length - 1, Math.max(0, to))]);
    });
    window.addEventListener("resize", draw);

    return { node, update(next) { samples = next; draw(); } };
  }

  function mountSystem(root) {
    let active = false;         // this tab is the one on screen
    let timer = null;
    let polling = false;
    let previous = null;        // last raw reply, to turn counters into rates
    let history = [];           // { t, cpu, rx, tx }

    const title = el("strong", {}, "Connecting…");
    const detail = el("span", {});
    const status = el("div", { class: "status", role: "status" });
    const tiles = el("div", { class: "tiles" });
    const cpuChart = createChart("CPU use", [{ key: "cpu", name: "CPU" }], formatPercent, () => 100);
    const netChart = createChart("Network traffic",
      [{ key: "rx", name: "Received" }, { key: "tx", name: "Sent" }], formatRate,
      (max) => { let top = 1024; while (top < max) top *= 2; return top; });
    const netRows = el("tbody", {});
    const netTable = el("section", { class: "panel" },
      el("div", { class: "panel-head" }, el("h2", {}, "Network interfaces")),
      el("div", { class: "scroll-x" }, el("table", { class: "stats" },
        el("thead", {}, el("tr", {}, ...["Name", "Address", "Receiving", "Sending", "Received since boot", "Sent since boot"]
          .map((t) => el("th", { scope: "col" }, t)))),
        netRows)));
    root.append(el("div", { class: "board" }, title, detail), status, tiles,
      el("div", { class: "charts" }, cpuChart.node, netChart.node), netTable);

    // share (0 to 1) adds a bar, which turns red with a text label when nearly full.
    function tile(label, value, note, share) {
      const full = share >= 0.9;
      const bar = share === undefined ? null
        : el("div", { class: "meter" + (full ? " full" : ""), "aria-hidden": "true" }, el("i", {}));
      if (bar) bar.firstChild.style.width = Math.min(100, share * 100) + "%";
      return el("div", { class: "tile" }, el("span", { class: "tile-label" }, label),
        el("strong", {}, value), bar, el("small", {}, (full ? "⚠ Almost full · " : "") + note));
    }

    function usageTile(label, item, extra) {
      const share = item.total ? item.used / item.total : 0;
      return tile(label, formatPercent(share * 100),
        formatSize(item.used) + " of " + formatSize(item.total) + (extra || ""), share);
    }

    function show(now) {
      const t = now.uptime_ms;
      const restarted = previous && t < previous.uptime_ms;
      if (restarted) history = [];
      const dt = previous ? t - previous.uptime_ms : 0;
      const usable = dt > 0 && dt <= GAP_MS;

      let cpu = null;
      const rates = new Map();
      if (usable) {
        const ticks = now.cpu.total - previous.cpu.total;
        cpu = ticks > 0 ? Math.min(100, Math.max(0, 100 * (now.cpu.busy - previous.cpu.busy) / ticks)) : 0;
        const point = { t, cpu, rx: 0, tx: 0 };
        for (const n of now.net) {
          const old = previous.net.find((p) => p.name === n.name);
          if (!old) continue;
          // A counter goes back to zero when an interface is re-created.
          const rate = (key) => Math.max(0, n[key] - old[key]) * 1000 / dt;
          rates.set(n.name, { rx: rate("rx"), tx: rate("tx") });
          // Tailscale traffic also passes through the real interface, so the
          // chart leaves tunnels out to avoid counting it twice.
          if (/^(tailscale|tun|wg|docker|br-|veth)/.test(n.name)) continue;
          point.rx += rates.get(n.name).rx;
          point.tx += rates.get(n.name).tx;
        }
        history.push(point);
      }
      history = history.filter((p) => t - p.t <= WINDOW_MS);
      previous = now;

      title.textContent = now.host;
      detail.textContent = [now.model, "Linux " + now.kernel, now.arch].filter(Boolean).join(" · ");
      tiles.replaceChildren(...[
        tile("CPU", cpu === null ? "…" : formatPercent(cpu),
          now.cpu.cores + (now.cpu.cores === 1 ? " core" : " cores") + (now.cpu.mhz ? " · " + now.cpu.mhz + " MHz" : "")),
        tile("Load", now.load[0].toFixed(2), now.load[1].toFixed(2) + " over 5 min · " + now.load[2].toFixed(2) + " over 15 min"),
        usageTile("Memory", now.mem, now.mem.swap_used ? " · " + formatSize(now.mem.swap_used) + " swap" : ""),
        ...now.disks.map((d) => usageTile(d.name, d)),
        now.temp && tile("Temperature", (now.temp.milli_c / 1000).toFixed(0) + " °C", "hottest sensor: " + now.temp.sensor),
        tile("Uptime", formatUptime(t), "since the last boot"),
      ].filter(Boolean));
      netRows.replaceChildren(...now.net.map((n) => {
        const rate = rates.get(n.name);
        return el("tr", {}, el("th", { scope: "row" }, n.name), el("td", {}, n.ip || "–"),
          el("td", {}, rate ? formatRate(rate.rx) : "…"), el("td", {}, rate ? formatRate(rate.tx) : "…"),
          el("td", {}, formatSize(n.rx)), el("td", {}, formatSize(n.tx)));
      }));
      cpuChart.update(history);
      netChart.update(history);
    }

    async function poll() {
      if (polling) return;
      polling = true;
      clearTimeout(timer);
      const started = Date.now();
      try {
        const abort = new AbortController();
        const limit = setTimeout(() => abort.abort(), 8000);
        let now;
        try {
          const res = await fetch("/api/system/stats", { cache: "no-store", signal: abort.signal });
          if (!res.ok) throw new Error(await errorMessage(res));
          now = await res.json();
        } finally {
          clearTimeout(limit);
        }
        show(now);
        status.textContent = "";
        status.className = "status";
        root.classList.remove("stale");
      } catch (err) {
        status.textContent = "No answer from the board" +
          (previous ? ", so these numbers are old" : "") + ". Trying again. (" + err.message + ")";
        status.className = "status error";
        root.classList.add("stale");
      }
      polling = false;
      if (active && !document.hidden) timer = setTimeout(poll, Math.max(0, POLL_MS - (Date.now() - started)));
    }

    // Poll only while someone is looking, to spare the board.
    function sync() {
      clearTimeout(timer);
      if (active && !document.hidden) poll();
    }
    document.addEventListener("visibilitychange", sync);

    return function onSystemRoute(params) {
      active = params !== null;
      sync();
    };
  }

  route();
})();
