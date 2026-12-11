"use strict";

(function () {
  // Tabs. Each tab is { id, label, mount(container) }.
  // To add a tab: write its mount function, add an entry here, and add its
  // /api/<id>/ routes in src/router.c.
  const tabs = [
    { id: "files", label: "Files", mount: mountFiles },
  ];

  const nav = document.getElementById("tabs");
  const view = document.getElementById("view");

  // Build an element. Children are appended as text unless they are Nodes,
  // so server-supplied names are never interpreted as HTML.
  function el(tag, attrs, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs || {})) {
      if (key === "class") node.className = value;
      else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
      else node.setAttribute(key, value);
    }
    for (const child of children) {
      if (child == null) continue;
      node.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return node;
  }

  function showTab(id) {
    const tab = tabs.find((t) => t.id === id) || tabs[0];
    for (const button of nav.querySelectorAll("button")) {
      button.classList.toggle("active", button.dataset.id === tab.id);
    }
    if (location.hash !== "#" + tab.id) {
      history.replaceState(null, "", "#" + tab.id);
    }
    view.replaceChildren();
    tab.mount(view);
  }

  for (const tab of tabs) {
    nav.append(el("button", { "data-id": tab.id, onclick: () => showTab(tab.id) }, tab.label));
  }
  window.addEventListener("hashchange", () => showTab(location.hash.slice(1)));
  showTab(location.hash.slice(1));

  // ---- Files tab -----------------------------------------------------------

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

  function joinPath(dir, name) {
    return dir ? dir + "/" + name : name;
  }

  function parentOf(path) {
    const i = path.lastIndexOf("/");
    return i < 0 ? "" : path.slice(0, i);
  }

  function isImage(name) {
    return /\.(png|jpe?g|gif|webp)$/i.test(name);
  }

  function downloadUrl(path, inline) {
    return "/api/files/download?path=" + encodeURIComponent(path) + (inline ? "&inline=1" : "");
  }

  async function errorMessage(res) {
    try {
      const body = await res.json();
      return body.error || res.statusText;
    } catch (_) {
      return res.status + " " + res.statusText;
    }
  }

  function mountFiles(root) {
    let cwd = "";

    const status = el("div", { class: "status", role: "status" });
    const crumbs = el("nav", { class: "crumbs", "aria-label": "Current folder" });
    const table = el("table", { class: "files" });

    const upButton = el("button", { onclick: () => load(parentOf(cwd)) }, "Up");
    const newButton = el("button", { onclick: makeFolder }, "New folder");
    const fileInput = el("input", { type: "file", multiple: "", hidden: "" });
    const uploadButton = el("button", { class: "primary", onclick: () => fileInput.click() }, "Upload");
    fileInput.addEventListener("change", uploadSelected);
    const toolbar = el("div", { class: "toolbar" }, upButton, newButton, uploadButton, fileInput);

    root.append(el("section", {}, crumbs, toolbar, status, table));

    function setStatus(message, isError) {
      status.textContent = message || "";
      status.className = "status" + (isError ? " error" : "");
    }

    async function load(path) {
      setStatus("Loading…");
      try {
        const res = await fetch("/api/files/list?path=" + encodeURIComponent(path));
        if (!res.ok) {
          setStatus(await errorMessage(res), true);
          return;
        }
        const data = await res.json();
        cwd = data.path;
        render(data.entries);
        setStatus(data.truncated ? "Folder has too many entries; showing the first ones." : "");
      } catch (err) {
        setStatus("Could not load folder: " + err.message, true);
      }
    }

    function renderCrumbs() {
      const parts = cwd.split("/").filter(Boolean);
      const items = [el("button", { onclick: () => load("") }, "Share")];
      let acc = "";
      for (const part of parts) {
        acc = joinPath(acc, part);
        const target = acc;
        items.push(el("span", { class: "sep" }, "/"), el("button", { onclick: () => load(target) }, part));
      }
      crumbs.replaceChildren(...items);
      upButton.disabled = cwd === "";
    }

    function render(entries) {
      renderCrumbs();

      const rows = entries.map((entry) => {
        const path = joinPath(cwd, entry.name);
        const nameCell = entry.type === "dir"
          ? el("button", { class: "link", onclick: () => load(path) }, entry.name + "/")
          : el("span", {}, entry.name);

        const actions = el("td", { class: "actions" });
        if (entry.type === "file") {
          actions.append(el("a", { href: downloadUrl(path, false) }, "Download"));
          if (isImage(entry.name)) {
            actions.append(el("a", { href: downloadUrl(path, true), target: "_blank", rel: "noopener" }, "Preview"));
          }
        }

        return el("tr", {},
          el("td", {}, nameCell),
          el("td", {}, entry.type === "file" ? formatSize(entry.size) : ""),
          el("td", {}, new Date(entry.mtime * 1000).toLocaleString()),
          actions);
      });

      if (rows.length === 0) {
        rows.push(el("tr", {}, el("td", { class: "empty", colspan: "4" }, "This folder is empty")));
      }

      table.replaceChildren(
        el("thead", {}, el("tr", {},
          el("th", {}, "Name"), el("th", {}, "Size"), el("th", {}, "Modified"), el("th", {}, "Actions"))),
        el("tbody", {}, ...rows));
    }

    function uploadOne(file) {
      return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open("POST", "/api/files/upload?path=" + encodeURIComponent(cwd) +
                         "&name=" + encodeURIComponent(file.name));
        xhr.upload.onprogress = (e) => {
          if (e.lengthComputable) {
            setStatus("Uploading " + file.name + ": " + Math.round((100 * e.loaded) / e.total) + "%");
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

    async function uploadSelected() {
      const files = Array.from(fileInput.files);
      fileInput.value = "";
      let failure = null;
      for (const file of files) {
        try {
          await uploadOne(file);
        } catch (err) {
          failure = "Upload of " + file.name + " failed: " + err.message;
          break;
        }
      }
      await load(cwd);
      if (failure) setStatus(failure, true);
      else if (files.length) setStatus("Uploaded " + files.length + " file(s).");
    }

    async function makeFolder() {
      const name = prompt("New folder name:");
      if (!name || !name.trim()) return;
      try {
        const res = await fetch("/api/files/mkdir?path=" + encodeURIComponent(cwd) +
                                "&name=" + encodeURIComponent(name.trim()), { method: "POST" });
        if (!res.ok) {
          setStatus(await errorMessage(res), true);
          return;
        }
        await load(cwd);
      } catch (err) {
        setStatus(err.message, true);
      }
    }

    load("");
  }
})();
