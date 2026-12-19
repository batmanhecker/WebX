(() => {
  "use strict";

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const defaults = {
    searchEngine: "Bing",
    startupPage: "home",
    theme: "dark",
    devtoolsOnStartup: false,
    keepHistory: true
  };
  const storageKeys = {
    settings: "webx.settings.v1",
    bookmarks: "webx.bookmarks.v1",
    history: "webx.history.v1",
    session: "webx.session.v1"
  };
  const searchUrls = {
    Bing: "https://www.bing.com/search?q=",
    Yandex: "https://yandex.com/search/?text=",
    Yahoo: "https://search.yahoo.com/search?p="
  };
  const quickSites = [
    { title: "Wikipedia", url: "https://www.wikipedia.org/", letter: "W" },
    { title: "MDN Web Docs", url: "https://developer.mozilla.org/", letter: "M" },
    { title: "GitHub", url: "https://github.com/", letter: "⌘" },
    { title: "Internet Archive", url: "https://archive.org/", letter: "A" }
  ];
  const defaultSources = {
    "index.html": `<!doctype html>
<html>
<head><meta charset="utf-8"><title>WebX sandbox</title></head>
<body>
  <main class="card">
    <div class="eyebrow">WEBX · SOURCE PREVIEW</div>
    <h1>Your workspace, your code.</h1>
    <p>Edit the HTML, CSS, or JavaScript in Sources, then apply to see your changes.</p>
    <button id="hello">Try an interaction</button>
    <p id="message" aria-live="polite"></p>
  </main>
</body>
</html>`,
    "style.css": `* { box-sizing: border-box; }
body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #101a2a; color: #e8edf7; font-family: system-ui, sans-serif; }
.card { width: min(520px, calc(100% - 32px)); padding: 36px; border: 1px solid #31415a; border-radius: 16px; background: #17243a; box-shadow: 0 20px 60px #060b14; }
.eyebrow { color: #83aaff; font: 11px monospace; letter-spacing: .14em; }
h1 { margin: 14px 0 10px; font-size: clamp(26px, 5vw, 40px); letter-spacing: -.04em; }
p { color: #aebbd0; line-height: 1.6; }
button { border: 0; border-radius: 7px; padding: 10px 14px; color: white; background: #5689ff; cursor: pointer; }`,
    "script.js": `document.querySelector("#hello").addEventListener("click", () => {
  document.querySelector("#message").textContent = "The isolated preview is interactive.";
  console.log("Button clicked in the WebX preview");
});`
  };
  const readJSON = (key, fallback) => {
    try {
      const value = JSON.parse(localStorage.getItem(key));
      return value ?? fallback;
    } catch (error) {
      console.warn(`WebX could not read saved data (${key}).`, error);
      return fallback;
    }
  };

  let settings = { ...defaults, ...readJSON(storageKeys.settings, {}) };
  let bookmarks = readJSON(storageKeys.bookmarks, []);
  let history = readJSON(storageKeys.history, []);
  let tabs = [];
  let activeTabId = "";
  let activePanel = "elements";
  let sourceName = "index.html";
  let sources = { ...defaultSources };
  let consoleHistory = [];
  let consoleHistoryIndex = 0;
  let selectedNodePath = [];
  let externalLoadTimer;
  let networkObserver;
  const app = {
    tabStrip: $("#tabStrip"),
    address: $("#addressInput"),
    suggestions: $("#suggestions"),
    internal: $("#internalPage"),
    external: $("#siteFrame"),
    workspace: $("#workspaceWrap"),
    workspaceFrame: $("#workspaceFrame"),
    notice: $("#pageNotice"),
    devtools: $("#devtools"),
    devContent: $("#devtoolsContent"),
    overlay: $("#overlayRoot"),
    status: $("#statusText"),
    statusRight: $("#statusRight"),
    loadLine: $("#loadLine")
  };

  function persist(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
      console.error(`WebX could not save data (${key}).`, error);
      setStatus("Could not save WebX data — check available browser storage.");
    }
  }
  function setStatus(message) { app.status.textContent = message; }
  function currentTab() { return tabs.find(tab => tab.id === activeTabId); }
  function isInternal(tab = currentTab()) { return !tab || tab.url === "webx://home" || tab.url === "webx://workspace"; }
  function titleFor(url) {
    if (url === "webx://home") return "New tab";
    if (url === "webx://workspace") return "WebX workspace";
    try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url || "New tab"; }
  }
  function faviconFor(url) {
    if (url === "webx://home") return "W";
    if (url === "webx://workspace") return "⌘";
    try { return new URL(url).hostname.replace(/^www\./, "")[0]?.toUpperCase() || "•"; } catch { return "•"; }
  }
  function persistSession() {
    try {
      sessionStorage.setItem(storageKeys.session, JSON.stringify({ tabs, activeTabId }));
    } catch (error) { console.warn("WebX could not save this browser session.", error); }
  }
  function newTab(url = "webx://home", activate = true) {
    const tab = { id: crypto.randomUUID(), url, back: [], forward: [], title: titleFor(url), busy: false };
    tabs.push(tab);
    if (activate) activeTabId = tab.id;
    persistSession();
    renderTabs();
    if (activate) renderPage();
    return tab;
  }
  function closeTab(id) {
    const index = tabs.findIndex(tab => tab.id === id);
    if (index < 0) return;
    tabs.splice(index, 1);
    if (tabs.length === 0) {
      newTab();
      return;
    }
    if (activeTabId === id) {
      activeTabId = tabs[Math.min(index, tabs.length - 1)].id;
      renderPage();
    }
    persistSession();
    renderTabs();
  }
  function switchTab(id) {
    if (!tabs.some(tab => tab.id === id) || activeTabId === id) return;
    activeTabId = id;
    persistSession();
    renderTabs();
    renderPage();
  }
  function renderTabs() {
    app.tabStrip.replaceChildren();
    for (const tab of tabs) {
      const button = document.createElement("button");
      button.className = `tab${tab.id === activeTabId ? " active" : ""}`;
      button.type = "button";
      button.role = "tab";
      button.setAttribute("aria-selected", String(tab.id === activeTabId));
      button.title = tab.title;
      const favicon = document.createElement("span");
      favicon.className = "tab-favicon";
      favicon.textContent = faviconFor(tab.url);
      const title = document.createElement("span");
      title.className = "tab-title";
      title.textContent = tab.title;
      const close = document.createElement("span");
      close.className = "tab-close";
      close.setAttribute("role", "button");
      close.setAttribute("aria-label", `Close ${tab.title}`);
      close.tabIndex = 0;
      close.textContent = "×";
      close.addEventListener("click", event => { event.stopPropagation(); closeTab(tab.id); });
      close.addEventListener("keydown", event => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          event.stopPropagation();
          closeTab(tab.id);
        }
      });
      button.append(favicon, title, close);
      button.addEventListener("click", () => switchTab(tab.id));
      app.tabStrip.append(button);
    }
    $("#backButton").disabled = !(currentTab()?.back.length);
    $("#forwardButton").disabled = !(currentTab()?.forward.length);
    updateBookmarkButton();
  }
  function recordHistory(url) {
    if (!settings.keepHistory || url.startsWith("webx://")) return;
    const record = { url, title: titleFor(url), visitedAt: Date.now() };
    history = [record, ...history.filter(item => item.url !== url)].slice(0, 200);
    persist(storageKeys.history, history);
  }
  function navigate(url, { record = true, replace = false } = {}) {
    const tab = currentTab();
    if (!tab) return;
    if (replace) tab.url = url;
    else if (tab.url !== url) {
      tab.back.push(tab.url);
      tab.forward = [];
      tab.url = url;
    } else {
      tab.url = url;
    }
    tab.title = titleFor(url);
    tab.busy = !url.startsWith("webx://");
    if (record) recordHistory(url);
    persistSession();
    renderTabs();
    renderPage();
  }
  function normalizeInput(value) {
    const input = value.trim();
    if (!input) return "webx://home";
    if (/^webx:\/\/(home|workspace)$/i.test(input)) return input.toLowerCase();
    if (/^(https?:\/\/|ftp:\/\/)/i.test(input)) {
      try { return new URL(input).href; } catch { return null; }
    }
    if (/^localhost(?::\d+)?(?:\/.*)?$/i.test(input) || /^[\w-]+(?:\.[\w-]+)+(?:\:\d+)?(?:\/.*)?$/i.test(input)) {
      try { return new URL(`https://${input}`).href; } catch { return null; }
    }
    return `${searchUrls[settings.searchEngine] || searchUrls.Bing}${encodeURIComponent(input)}`;
  }
  function submitAddress(value = app.address.value) {
    const normalized = normalizeInput(value);
    hideSuggestions();
    if (!normalized) {
      setStatus("That address is not valid. Check it and try again.");
      return;
    }
    navigate(normalized);
    app.address.blur();
  }
  function goBack() {
    const tab = currentTab();
    if (!tab?.back.length) return;
    tab.forward.push(tab.url);
    tab.url = tab.back.pop();
    tab.title = titleFor(tab.url);
    tab.busy = !tab.url.startsWith("webx://");
    persistSession(); renderTabs(); renderPage();
  }
  function goForward() {
    const tab = currentTab();
    if (!tab?.forward.length) return;
    tab.back.push(tab.url);
    tab.url = tab.forward.pop();
    tab.title = titleFor(tab.url);
    tab.busy = !tab.url.startsWith("webx://");
    persistSession(); renderTabs(); renderPage();
  }
  function updateBookmarkButton() {
    const url = currentTab()?.url || "";
    const saved = bookmarks.some(item => item.url === url);
    $("#bookmarkButton").classList.toggle("saved", saved);
    $("#bookmarkButton").textContent = saved ? "★" : "☆";
    $("#bookmarkButton").title = saved ? "Remove bookmark" : "Bookmark this page";
  }
  function toggleBookmark(url = currentTab()?.url) {
    if (!url || url.startsWith("webx://")) {
      setStatus("Open a website before adding a bookmark.");
      return;
    }
    const existing = bookmarks.find(item => item.url === url);
    if (existing) bookmarks = bookmarks.filter(item => item.url !== url);
    else bookmarks.unshift({ url, title: titleFor(url) });
    bookmarks = bookmarks.slice(0, 100);
    persist(storageKeys.bookmarks, bookmarks);
    renderBookmarks();
    updateBookmarkButton();
  }
  function renderBookmarks() {
    const target = $("#bookmarkItems");
    target.replaceChildren();
    bookmarks.slice(0, 7).forEach(item => {
      const button = document.createElement("button");
      button.className = "bookmark-item";
      button.type = "button";
      button.textContent = `${faviconFor(item.url)}  ${item.title || titleFor(item.url)}`;
      button.title = item.url;
      button.addEventListener("click", () => navigate(item.url));
      target.append(button);
    });
  }

  function showSuggestions(value) {
    const query = value.trim().toLowerCase();
    app.suggestions.replaceChildren();
    if (!query) { hideSuggestions(); return; }
    const options = [];
    for (const item of [...bookmarks, ...history]) {
      if ((item.url || "").toLowerCase().includes(query) || (item.title || "").toLowerCase().includes(query)) {
        if (!options.some(option => option.url === item.url)) options.push({ ...item, type: bookmarks.includes(item) ? "Bookmark" : "History" });
      }
      if (options.length >= 5) break;
    }
    options.push({ url: `${searchUrls[settings.searchEngine]}${encodeURIComponent(value.trim())}`, title: `Search ${settings.searchEngine} for “${value.trim()}”`, type: "Search" });
    options.slice(0, 6).forEach(item => {
      const button = document.createElement("button");
      button.className = "suggestion";
      button.type = "button";
      button.role = "option";
      const icon = document.createElement("span");
      icon.className = "suggestion-icon";
      icon.textContent = item.type === "Search" ? "⌕" : faviconFor(item.url);
      const text = document.createElement("span");
      text.textContent = item.title || titleFor(item.url);
      const type = document.createElement("span");
      type.className = "suggestion-type";
      type.textContent = item.type;
      button.append(icon, text, type);
      button.addEventListener("mousedown", event => event.preventDefault());
      button.addEventListener("click", () => { app.address.value = item.type === "Search" ? value : item.url; submitAddress(); });
      app.suggestions.append(button);
    });
    app.suggestions.hidden = false;
  }
  function hideSuggestions() { app.suggestions.hidden = true; }
  function showLoading(show) { app.loadLine.classList.toggle("active", show); }

  function renderPage() {
    const tab = currentTab();
    if (!tab) return;
    clearTimeout(externalLoadTimer);
    showLoading(false);
    app.notice.hidden = true;
    app.external.hidden = true;
    app.workspace.hidden = true;
    app.internal.hidden = true;
    app.address.value = tab.url.startsWith("webx://") ? "" : tab.url;
    app.statusRight.textContent = tab.url.startsWith("webx://") ? "Private, isolated workspace" : "External site · iframe restrictions apply";
    if (tab.url === "webx://workspace") {
      app.workspace.hidden = false;
      renderWorkspace();
      setStatus("WebX-owned preview ready");
      renderDevtools();
    } else if (tab.url === "webx://home") {
      app.internal.hidden = false;
      renderHome();
      setStatus("WebX is ready");
      renderDevtools();
    } else {
      app.external.hidden = false;
      showLoading(true);
      app.external.src = tab.url;
      app.notice.innerHTML = `<strong>External page.</strong> Websites may block iframe display or require first-party cookies. WebX cannot inspect cross-origin content. If the area stays blank or incomplete, <a href="${escapeHTML(tab.url)}" target="_blank" rel="noopener noreferrer">open externally ↗</a> or <button class="panel-action" id="openSiteTab">open in a WebX tab</button>.`;
      app.notice.hidden = false;
      $("#openSiteTab", app.notice).addEventListener("click", () => newTab(tab.url, true));
      externalLoadTimer = setTimeout(() => {
        if (currentTab()?.url === tab.url) {
          showLoading(false);
          setStatus("The embed attempt finished; the site may still block display.");
        }
      }, 7000);
      app.external.onload = () => {
        if (currentTab()?.url === tab.url) {
          showLoading(false);
          setStatus("Embed response received; display is controlled by the website.");
        }
      };
      renderDevtools();
    }
    renderTabs();
  }
  function renderHome() {
    app.internal.innerHTML = `
      <div class="home-page">
        <div class="brand-lockup"><div class="brand-mark">W</div><div class="brand-name">Web<span>X</span></div></div>
        <div class="home-kicker">A focused workspace for exploring the web.</div>
        <form class="home-search" id="homeSearchForm"><input id="homeSearchInput" aria-label="Search the web" placeholder="Search the web or enter an address"><button type="submit">Search <span>↗</span></button></form>
        <div class="engine-line">Search with <select id="homeEngine" aria-label="Search engine"><option>Bing</option><option>Yandex</option><option>Yahoo</option></select></div>
        <section class="home-section"><div class="section-heading"><h2>Quick access</h2><span>Curated starting points</span></div><div class="shortcut-grid" id="shortcutGrid"></div></section>
        <section class="home-section"><div class="section-heading"><h2>Recently visited</h2><button class="bar-action" id="homeHistoryButton">View history ↗</button></div><div class="recent-list" id="recentList"></div></section>
        <div class="home-footer"><span>WebX · browser workspace</span><button id="homeToolsButton">Open tools</button><button id="homeWorkspaceButton">Source preview</button></div>
      </div>`;
    const engine = $("#homeEngine", app.internal);
    engine.value = settings.searchEngine;
    engine.addEventListener("change", () => {
      settings.searchEngine = engine.value;
      persist(storageKeys.settings, settings);
    });
    $("#homeSearchForm", app.internal).addEventListener("submit", event => {
      event.preventDefault();
      submitAddress($("#homeSearchInput", app.internal).value);
    });
    $("#shortcutGrid", app.internal).replaceChildren(...quickSites.map(site => {
      const button = document.createElement("button");
      button.className = "shortcut";
      button.innerHTML = `<span class="shortcut-logo">${site.letter}</span><span><span class="shortcut-title">${escapeHTML(site.title)}</span><span class="shortcut-url">${escapeHTML(new URL(site.url).hostname)}</span></span>`;
      button.addEventListener("click", () => navigate(site.url));
      return button;
    }));
    const recent = $("#recentList", app.internal);
    if (!history.length) recent.innerHTML = `<div class="empty-state" style="grid-column:1/-1">Your visited sites will appear here.</div>`;
    else recent.replaceChildren(...history.slice(0, 4).map(item => {
      const button = document.createElement("button");
      button.className = "recent-item";
      button.innerHTML = `<span><strong>${escapeHTML(item.title || titleFor(item.url))}</strong><small>${escapeHTML(item.url)}</small></span><i>↗</i>`;
      button.addEventListener("click", () => navigate(item.url));
      return button;
    }));
    $("#homeHistoryButton", app.internal).addEventListener("click", () => openListDialog("History", history, "history"));
    $("#homeToolsButton", app.internal).addEventListener("click", () => openTools());
    $("#homeWorkspaceButton", app.internal).addEventListener("click", () => navigate("webx://workspace"));
  }
  function escapeHTML(value) {
    return String(value).replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
  }
  function renderWorkspace() {
    app.workspace.hidden = false;
    app.internal.hidden = true;
    app.external.hidden = true;
    buildWorkspaceDocument();
  }
  function buildWorkspaceDocument() {
    const html = sources["index.html"] || defaultSources["index.html"];
    const css = sources["style.css"] || "";
    const js = sources["script.js"] || "";
    const bootstrap = `
<script>
(() => {
  const send = (type, payload = {}) => parent.postMessage({ __webx: true, type, ...payload }, "*");
  const describe = value => {
    if (typeof value === "string") return value;
    try { return JSON.stringify(value); } catch { return String(value); }
  };
  ["log", "info", "warn", "error"].forEach(level => {
    const original = console[level].bind(console);
    console[level] = (...args) => { original(...args); send("console", { level, text: args.map(describe).join(" ") }); };
  });
  window.addEventListener("error", event => send("console", { level: "error", text: event.message || "Script error" }));
  window.addEventListener("message", event => {
    const message = event.data;
    if (!message || !message.__webxCommand) return;
    if (message.type === "eval") {
      try {
        let result;
        try { result = (new Function("return (" + message.code + ")"))(); }
        catch { result = (new Function(message.code))(); }
        send("eval-result", { id: message.id, text: result === undefined ? "undefined" : describe(result) });
      } catch (error) { send("eval-result", { id: message.id, error: true, text: error.name + ": " + error.message }); }
    } else if (message.type === "outline") {
      const nodes = [];
      const walk = (node, path, depth) => {
        if (nodes.length > 240) return;
        if (node.nodeType !== 1) return;
        nodes.push({ path, depth, tag: node.tagName.toLowerCase(), id: node.id, className: typeof node.className === "string" ? node.className : "", text: [...node.childNodes].filter(child => child.nodeType === 3).map(child => child.textContent.trim()).filter(Boolean).join(" ").slice(0, 90) });
        [...node.children].forEach((child, index) => walk(child, [...path, index], depth + 1));
      };
      walk(document.documentElement, [], 0);
      send("outline", { nodes });
    } else if (message.type === "inspect") {
      let node = document.documentElement;
      for (const index of message.path || []) node = node?.children[index];
      if (!node) return send("inspect-result", { error: "Element is no longer available." });
      node.scrollIntoView({ block: "nearest" });
      node.style.outline = "2px solid #5689ff";
      setTimeout(() => { if (node?.style) node.style.outline = ""; }, 900);
      const styles = getComputedStyle(node);
      send("inspect-result", { tag: node.tagName.toLowerCase(), attributes: [...node.attributes].map(attribute => [attribute.name, attribute.value]), styles: ["display", "position", "color", "backgroundColor", "fontSize", "margin", "padding", "width", "height"].map(key => [key, styles[key]]) });
    } else if (message.type === "replace-html") {
      document.open(); document.write(message.html); document.close();
    }
  });
  send("ready");
})();
</script>`;
    const styleTag = `<style>${css.replace(/<\/style/gi, "<\\/style")}</style>`;
    let documentSource = html;
    if (/<head[^>]*>/i.test(documentSource)) documentSource = documentSource.replace(/<head[^>]*>/i, match => `${match}<meta charset="utf-8">${styleTag}`);
    else documentSource = `${styleTag}${documentSource}`;
    if (/<\/body>/i.test(documentSource)) documentSource = documentSource.replace(/<\/body>/i, `${bootstrap}</body>`);
    else documentSource += bootstrap;
    const frame = app.workspaceFrame;
    frame.onload = () => {
      frame.contentWindow.postMessage({ __webxCommand: true, type: "outline" }, "*");
    };
    frame.srcdoc = documentSource;
  }
  window.addEventListener("message", event => {
    if (event.source !== app.workspaceFrame.contentWindow || !event.data?.__webx) return;
    const message = event.data;
    if (message.type === "console") addConsoleMessage(message.text, message.level);
    if (message.type === "eval-result") {
      if (message.error) addConsoleMessage(message.text, "error");
      else addConsoleMessage(message.text, "result");
    }
    if (message.type === "outline") renderElements(message.nodes || []);
    if (message.type === "inspect-result") renderElementDetails(message);
    if (message.type === "ready") app.workspaceFrame.contentWindow.postMessage({ __webxCommand: true, type: "outline" }, "*");
  });
  function requestOutline() {
    app.workspaceFrame.contentWindow.postMessage({ __webxCommand: true, type: "outline" }, "*");
  }
  function renderElements(nodes) {
    const tree = $(".element-tree", app.devContent);
    if (!tree) return;
    tree.replaceChildren();
    if (!nodes.length) {
      tree.textContent = "Open the WebX workspace preview to inspect its DOM.";
      return;
    }
    nodes.forEach(node => {
      const button = document.createElement("button");
      button.className = `element-node${JSON.stringify(node.path) === JSON.stringify(selectedNodePath) ? " selected" : ""}`;
      button.style.paddingLeft = `${7 + node.depth * 13}px`;
      const summary = `${node.id ? `#${node.id}` : ""}${node.className ? `.${node.className.trim().replace(/\s+/g, ".")}` : ""}`;
      button.innerHTML = `<span class="tag">&lt;${escapeHTML(node.tag)}&gt;</span> <span class="node-meta">${escapeHTML(summary || node.text || "")}</span>`;
      button.addEventListener("click", () => {
        selectedNodePath = node.path;
        $$(".element-node", tree).forEach(item => item.classList.remove("selected"));
        button.classList.add("selected");
        app.workspaceFrame.contentWindow.postMessage({ __webxCommand: true, type: "inspect", path: node.path }, "*");
      });
      tree.append(button);
    });
  }
  function renderElementDetails(info) {
    const detail = $(".element-details", app.devContent);
    if (!detail) return;
    if (info.error) { detail.innerHTML = `<h3>Element</h3><pre>${escapeHTML(info.error)}</pre>`; return; }
    const attrs = (info.attributes || []).map(([name, value]) => `${name}="${value}"`).join("\n") || "(none)";
    const styles = (info.styles || []).map(([name, value]) => `${name}: ${value};`).join("\n");
    detail.innerHTML = `<h3>&lt;${escapeHTML(info.tag)}&gt; attributes</h3><pre>${escapeHTML(attrs)}\n\nComputed styles\n${escapeHTML(styles)}</pre>`;
  }
  function addConsoleMessage(text, level = "log") {
    const log = $(".console-log", app.devContent);
    if (!log) return;
    const line = document.createElement("div");
    line.className = `console-message ${level === "error" || level === "warn" ? level : ""}`;
    line.textContent = text;
    log.append(line);
    log.scrollTop = log.scrollHeight;
  }

  function renderDevtools() {
    if (app.devtools.hidden) return;
    const tab = currentTab();
    $("#devtoolsScope").textContent = tab?.url === "webx://workspace" ? "Isolated WebX preview" : tab?.url === "webx://home" ? "WebX page" : "Cross-origin: unavailable";
    $$(".devtab").forEach(button => button.classList.toggle("active", button.dataset.panel === activePanel));
    if (activePanel === "elements") {
      app.devContent.innerHTML = `<div class="elements-layout"><div class="element-tree"></div><div class="element-details"><h3>Element details</h3><div class="dev-empty">Select a node in the tree to view its attributes and computed styles.</div></div></div>`;
      if (tab?.url === "webx://workspace") requestOutline();
      else $(".element-tree", app.devContent).textContent = "Inspection is limited to the isolated WebX workspace preview.";
    } else if (activePanel === "console") {
      app.devContent.innerHTML = `<div class="console-panel"><div class="console-log"></div><form class="console-input-row" id="consoleForm"><span class="console-prompt">›</span><input id="consoleInput" autocomplete="off" placeholder="Run JavaScript in the WebX preview"><button type="submit">Run</button></form></div>`;
      $("#consoleForm", app.devContent).addEventListener("submit", runConsoleCommand);
      if (currentTab()?.url !== "webx://workspace") app.devContent.insertAdjacentHTML("afterbegin", `<div class="dev-empty">Console execution is available only in the isolated WebX source preview. It cannot access external websites or browser storage.</div>`);
    } else if (activePanel === "network") renderNetwork();
    else if (activePanel === "sources") renderSources();
    else if (activePanel === "storage") renderStorage();
  }
  function runConsoleCommand(event) {
    event.preventDefault();
    const input = $("#consoleInput", app.devContent);
    const code = input.value.trim();
    if (!code) return;
    consoleHistory.push(code);
    consoleHistoryIndex = consoleHistory.length;
    addConsoleMessage(`› ${code}`, "command");
    if (currentTab()?.url !== "webx://workspace") addConsoleMessage("Open Source preview to run commands. External page JavaScript is not accessible.", "warn");
    else app.workspaceFrame.contentWindow.postMessage({ __webxCommand: true, type: "eval", code, id: crypto.randomUUID() }, "*");
    input.value = "";
  }
  function renderNetwork() {
    const entries = performance.getEntriesByType("resource").filter(entry => new URL(entry.name, location.href).origin === location.origin);
    const rows = entries.slice(-60).reverse().map(entry => `<tr><td>GET</td><td title="${escapeHTML(entry.name)}">${escapeHTML(entry.name.replace(location.origin, "") || "/")}</td><td>${entry.responseStatus || "—"}</td><td>${Math.round(entry.duration)} ms</td></tr>`).join("");
    app.devContent.innerHTML = `<div class="network-wrap"><p class="network-note">Only WebX-origin resources visible to the Performance API are listed. Browser iframe navigations and cross-origin request details are unavailable here.</p><table class="network-table"><thead><tr><th>Method</th><th>Request</th><th>Status</th><th>Duration</th></tr></thead><tbody>${rows || `<tr><td colspan="4">No observable WebX resource requests.</td></tr>`}</tbody></table></div>`;
  }
  async function renderSources() {
    for (const name of Object.keys(defaultSources)) {
      if (sources[name] !== defaultSources[name] || sources[`loaded:${name}`]) continue;
      try {
        const response = await fetch(name, { cache: "no-store" });
        if (response.ok) sources[name] = await response.text();
        sources[`loaded:${name}`] = true;
      } catch {
        sources[`loaded:${name}`] = true;
      }
    }
    if (activePanel !== "sources" || app.devtools.hidden) return;
    app.devContent.innerHTML = `<div class="sources-layout"><div class="source-list">${Object.keys(defaultSources).map(name => `<button class="source-file${name === sourceName ? " active" : ""}" data-source="${name}">${name}</button>`).join("")}</div><div class="source-editor"><textarea id="sourceEditor" spellcheck="false" aria-label="Source editor"></textarea><div class="source-actions"><button class="panel-action" id="applySource">Apply to preview</button><button class="panel-action" id="resetSource">Reset file</button><small>Edits are kept in this tab until it is closed.</small></div></div></div>`;
    $("#sourceEditor", app.devContent).value = sources[sourceName] || "";
    $$(".source-file", app.devContent).forEach(button => button.addEventListener("click", () => {
      sources[sourceName] = $("#sourceEditor", app.devContent).value;
      sourceName = button.dataset.source;
      renderSources();
    }));
    $("#applySource", app.devContent).addEventListener("click", () => {
      sources[sourceName] = $("#sourceEditor", app.devContent).value;
      if (currentTab()?.url !== "webx://workspace") navigate("webx://workspace");
      else buildWorkspaceDocument();
      setStatus("Source preview updated in an isolated sandbox.");
    });
    $("#resetSource", app.devContent).addEventListener("click", () => {
      sources[sourceName] = defaultSources[sourceName];
      renderSources();
    });
  }
  function renderStorage() {
    const localItems = Object.keys(localStorage).filter(key => key.startsWith("webx.")).map(key => [key, localStorage.getItem(key)]);
    const sessionItems = Object.keys(sessionStorage).filter(key => key.startsWith("webx.")).map(key => [key, sessionStorage.getItem(key)]);
    const column = (title, items, type) => `<div class="storage-column"><div class="storage-title"><strong>${title}</strong><button class="panel-action" data-clear-storage="${type}">Clear WebX ${type} storage</button></div>${items.length ? items.map(([key, value]) => `<div class="storage-row"><span>${escapeHTML(key)}</span><strong>${escapeHTML((value || "").slice(0, 90))}${(value || "").length > 90 ? "…" : ""}</strong></div>`).join("") : `<div class="dev-empty">No WebX-owned data.</div>`}</div>`;
    app.devContent.innerHTML = `<div class="storage-wrap">${column("localStorage", localItems, "local")}${column("sessionStorage", sessionItems, "session")}</div>`;
    $$("[data-clear-storage]", app.devContent).forEach(button => button.addEventListener("click", () => {
      const type = button.dataset.clearStorage;
      const store = type === "local" ? localStorage : sessionStorage;
      for (const key of Object.keys(store)) if (key.startsWith("webx.")) store.removeItem(key);
      if (type === "local") {
        settings = { ...defaults };
        bookmarks = [];
        history = [];
        persist(storageKeys.settings, settings);
        persist(storageKeys.bookmarks, bookmarks);
        persist(storageKeys.history, history);
        renderBookmarks();
      }
      renderStorage();
      setStatus(`WebX ${type} storage cleared.`);
    }));
  }

  function openDialog(title, subtitle, body, className = "") {
    app.overlay.innerHTML = `<section class="dialog ${className}" role="dialog" aria-modal="true" aria-label="${escapeHTML(title)}"><header class="dialog-head"><div><h2>${escapeHTML(title)}</h2><p>${escapeHTML(subtitle)}</p></div><button class="dialog-close" aria-label="Close dialog">×</button></header><div class="dialog-body">${body}</div></section>`;
    $(".dialog-close", app.overlay).addEventListener("click", closeDialog);
    app.overlay.addEventListener("click", event => { if (event.target === app.overlay) closeDialog(); }, { once: true });
    document.addEventListener("keydown", handleDialogKey);
  }
  function closeDialog() {
    app.overlay.replaceChildren();
    document.removeEventListener("keydown", handleDialogKey);
  }
  function handleDialogKey(event) { if (event.key === "Escape") closeDialog(); }
  function openListDialog(title, items, type) {
    const sorted = [...items].sort((a, b) => type === "history" ? b.visitedAt - a.visitedAt : 0);
    const rows = sorted.map((item, index) => {
      const date = type === "history" && item.visitedAt ? new Date(item.visitedAt).toLocaleString() : "";
      return `<div class="dialog-list-row" data-item-index="${index}" tabindex="0"><span class="tab-favicon">${escapeHTML(faviconFor(item.url))}</span><div><strong>${escapeHTML(item.title || titleFor(item.url))}</strong><small>${escapeHTML(item.url)}</small></div>${date ? `<time>${escapeHTML(date)}</time>` : `<button class="panel-action remove-item" data-index="${index}">Remove</button>`}</div>`;
    }).join("");
    const clearButton = type === "history" ? `<button class="panel-action danger-button" id="clearHistory">Clear browsing history</button>` : "";
    openDialog(title, type === "history" ? `${sorted.length} visited sites · stored only in WebX` : `${sorted.length} saved links`, `<div class="dialog-list">${rows || `<div class="empty-state">Nothing here yet.</div>`}</div><div class="setting-actions">${clearButton}<button class="panel-action" id="closeList">Done</button></div>`);
    $$(".dialog-list-row", app.overlay).forEach(row => row.addEventListener("click", event => {
      if (event.target.closest(".remove-item")) return;
      const item = sorted[Number(row.dataset.itemIndex)];
      if (item) { closeDialog(); navigate(item.url); }
    }));
    $$(".remove-item", app.overlay).forEach(button => button.addEventListener("click", event => {
      event.stopPropagation();
      bookmarks.splice(Number(button.dataset.index), 1);
      persist(storageKeys.bookmarks, bookmarks);
      renderBookmarks();
      openListDialog("Bookmarks", bookmarks, "bookmarks");
    }));
    $("#clearHistory", app.overlay)?.addEventListener("click", () => {
      history = [];
      persist(storageKeys.history, history);
      openListDialog("History", history, "history");
    });
    $("#closeList", app.overlay).addEventListener("click", closeDialog);
  }
  function openSettings() {
    openDialog("Settings", "Tune your WebX browser workspace.", `
      <div class="settings-grid">
        <label class="setting-field">Theme<select id="settingTheme"><option value="dark">Dark</option><option value="light">Light</option><option value="system">Match system</option></select></label>
        <label class="setting-field">Default search engine<select id="settingEngine"><option>Bing</option><option>Yandex</option><option>Yahoo</option></select></label>
        <label class="setting-field">Startup page<select id="settingStartup"><option value="home">WebX new tab</option><option value="workspace">WebX source preview</option></select></label>
        <div class="setting-field"><span>Developer tools</span><label class="setting-check"><input id="settingDevtools" type="checkbox"> Open developer tools on startup</label></div>
        <div class="setting-field"><span>Browsing history</span><label class="setting-check"><input id="settingHistory" type="checkbox"> Keep history on this device</label></div>
      </div>
      <div class="setting-actions"><button class="panel-action danger-button" id="clearHistorySetting">Clear browsing history</button><button class="panel-action danger-button" id="clearStorageSetting">Clear WebX local storage</button><button class="panel-action" id="saveSettings">Save settings</button></div>`);
    $("#settingTheme", app.overlay).value = settings.theme;
    $("#settingEngine", app.overlay).value = settings.searchEngine;
    $("#settingStartup", app.overlay).value = settings.startupPage;
    $("#settingDevtools", app.overlay).checked = settings.devtoolsOnStartup;
    $("#settingHistory", app.overlay).checked = settings.keepHistory;
    $("#saveSettings", app.overlay).addEventListener("click", () => {
      settings = {
        ...settings,
        theme: $("#settingTheme", app.overlay).value,
        searchEngine: $("#settingEngine", app.overlay).value,
        startupPage: $("#settingStartup", app.overlay).value,
        devtoolsOnStartup: $("#settingDevtools", app.overlay).checked,
        keepHistory: $("#settingHistory", app.overlay).checked
      };
      persist(storageKeys.settings, settings);
      applyTheme();
      closeDialog();
      setStatus("Settings saved on this device.");
    });
    $("#clearHistorySetting", app.overlay).addEventListener("click", () => {
      history = [];
      persist(storageKeys.history, history);
      closeDialog();
      setStatus("WebX browsing history cleared.");
    });
    $("#clearStorageSetting", app.overlay).addEventListener("click", () => {
      const keep = { [storageKeys.settings]: JSON.stringify(defaults) };
      Object.keys(localStorage).filter(key => key.startsWith("webx.")).forEach(key => localStorage.removeItem(key));
      settings = { ...defaults };
      bookmarks = [];
      history = [];
      Object.entries(keep).forEach(([key, value]) => localStorage.setItem(key, value));
      renderBookmarks();
      closeDialog();
      applyTheme();
      setStatus("WebX local storage cleared.");
    });
  }
  function applyTheme() {
    const theme = settings.theme === "system" ? (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark") : settings.theme;
    document.body.classList.toggle("theme-light", theme === "light");
  }

  const toolNames = ["JSON formatter", "HTML formatter", "CSS formatter", "JavaScript formatter", "Color picker", "Responsive preview", "Page information", "Word counter", "URL encoder / decoder"];
  let activeTool = toolNames[0];
  function openTools(tool = activeTool) {
    activeTool = tool;
    renderToolsDialog();
  }
  function renderToolsDialog() {
    const chips = toolNames.map(name => `<button class="tool-chip${name === activeTool ? " active" : ""}" data-tool="${escapeHTML(name)}">${escapeHTML(name)}</button>`).join("");
    openDialog("WebX tools", "Useful utilities that run locally in your browser.", `<div class="tool-picker">${chips}</div><div class="tool-content" id="toolContent"></div>`, "tools-dialog");
    $$(".tool-chip", app.overlay).forEach(button => button.addEventListener("click", () => { activeTool = button.dataset.tool; renderToolsDialog(); }));
    renderToolContent();
  }
  function renderToolContent() {
    const content = $("#toolContent", app.overlay);
    if (!content) return;
    if (activeTool.includes("formatter")) {
      content.innerHTML = `<label class="tool-field-label" for="formatterInput">Input</label><textarea class="tool-textarea" id="formatterInput" placeholder="Paste or type code here"></textarea><div class="tool-row"><button class="tool-button" id="formatButton">Format</button><button class="tool-button" id="minifyButton">Minify</button><span id="formatterStatus" class="network-note"></span></div><label class="tool-field-label" for="formatterOutput" style="margin-top:13px">Output</label><textarea class="tool-textarea" id="formatterOutput" placeholder="Formatted result appears here"></textarea>`;
      $("#formatButton", content).addEventListener("click", () => formatCode(false));
      $("#minifyButton", content).addEventListener("click", () => formatCode(true));
    } else if (activeTool === "Color picker") {
      content.innerHTML = `<label class="tool-field-label" for="colorInput">Choose a color</label><div class="tool-row"><input id="colorInput" type="color" value="#5689ff" style="width:60px;height:40px;border:0;background:transparent"><input id="colorHex" class="tool-input" value="#5689ff" aria-label="Hex color"><button class="tool-button" id="copyColor">Copy</button></div><div class="color-preview" id="colorPreview"></div><div class="tool-output" id="colorValues"></div>`;
      const update = () => {
        const color = $("#colorInput", content).value;
        $("#colorHex", content).value = color;
        $("#colorPreview", content).style.background = color;
        const [r, g, b] = color.match(/[a-f\d]{2}/gi).map(value => parseInt(value, 16));
        $("#colorValues", content).textContent = `HEX  ${color}\nRGB  rgb(${r}, ${g}, ${b})\nHSL  ${rgbToHsl(r, g, b)}`;
      };
      $("#colorInput", content).addEventListener("input", update);
      $("#colorHex", content).addEventListener("change", () => {
        if (/^#[0-9a-f]{6}$/i.test($("#colorHex", content).value)) $("#colorInput", content).value = $("#colorHex", content).value;
        update();
      });
      $("#copyColor", content).addEventListener("click", () => copyText($("#colorHex", content).value));
      update();
    } else if (activeTool === "Responsive preview") {
      content.innerHTML = `<label class="tool-field-label">Viewport size</label><div class="tool-row"><select class="tool-select" id="viewportPreset"><option value="375x812">Mobile · 375 × 812</option><option value="768x900">Tablet · 768 × 900</option><option value="1280x800">Laptop · 1280 × 800</option><option value="custom">Custom</option></select><input class="tool-input" id="viewportWidth" type="number" min="240" max="1920" value="375" aria-label="Viewport width"><input class="tool-input" id="viewportHeight" type="number" min="240" max="1200" value="812" aria-label="Viewport height"></div><div class="viewport-demo" id="viewportDemo"><h3>Responsive content</h3><p>This sample changes size with the selected viewport dimensions. It does not resize an external website.</p></div>`;
      const update = () => {
        const width = Math.max(240, Math.min(1920, Number($("#viewportWidth", content).value) || 375));
        const height = Math.max(240, Math.min(1200, Number($("#viewportHeight", content).value) || 812));
        const scale = Math.min(1, 650 / width, 310 / height);
        const demo = $("#viewportDemo", content);
        demo.style.width = `${width * scale}px`;
        demo.style.height = `${height * scale}px`;
      };
      $("#viewportPreset", content).addEventListener("change", event => {
        if (event.target.value === "custom") return;
        const [width, height] = event.target.value.split("x");
        $("#viewportWidth", content).value = width;
        $("#viewportHeight", content).value = height;
        update();
      });
      $("#viewportWidth", content).addEventListener("input", update);
      $("#viewportHeight", content).addEventListener("input", update);
      update();
    } else if (activeTool === "Page information") {
      const tab = currentTab();
      const values = [["Page title", tab?.title || "WebX"], ["Address", tab?.url || "webx://home"], ["Mode", isInternal(tab) ? "WebX-owned page" : "External iframe"], ["Embedding", isInternal(tab) ? "WebX content" : "May be refused by the site"], ["Inspection", tab?.url === "webx://workspace" ? "Isolated preview only" : "Cross-origin inspection unavailable"], ["Browser language", navigator.language], ["Viewport", `${innerWidth} × ${innerHeight}`]];
      content.innerHTML = `<div class="info-grid">${values.map(([key, value]) => `<span>${escapeHTML(key)}</span><span>${escapeHTML(value)}</span>`).join("")}</div>`;
    } else if (activeTool === "Word counter") {
      content.innerHTML = `<label class="tool-field-label" for="wordInput">Text</label><textarea id="wordInput" class="tool-textarea" placeholder="Paste or type text to count"></textarea><div class="tool-output" id="wordOutput">0 words · 0 characters · 0 characters without spaces</div>`;
      $("#wordInput", content).addEventListener("input", event => {
        const text = event.target.value;
        const words = text.trim() ? text.trim().split(/\s+/u).length : 0;
        $("#wordOutput", content).textContent = `${words} ${words === 1 ? "word" : "words"} · ${text.length} characters · ${text.replace(/\s/g, "").length} characters without spaces`;
      });
    } else if (activeTool === "URL encoder / decoder") {
      content.innerHTML = `<label class="tool-field-label" for="urlToolInput">Text or URL</label><textarea class="tool-textarea" id="urlToolInput" placeholder="Paste text to encode or decode"></textarea><div class="tool-row"><button class="tool-button" id="encodeUrl">Encode</button><button class="tool-button" id="decodeUrl">Decode</button></div><div class="tool-output" id="urlOutput"></div>`;
      $("#encodeUrl", content).addEventListener("click", () => { $("#urlOutput", content).textContent = encodeURIComponent($("#urlToolInput", content).value); });
      $("#decodeUrl", content).addEventListener("click", () => {
        try { $("#urlOutput", content).textContent = decodeURIComponent($("#urlToolInput", content).value); }
        catch { $("#urlOutput", content).textContent = "Could not decode: the input contains an invalid escape sequence."; }
      });
    }
  }
  function formatCode(minify) {
    const input = $("#formatterInput", app.overlay).value;
    const output = $("#formatterOutput", app.overlay);
    let result;
    try {
      if (activeTool === "JSON formatter") result = minify ? JSON.stringify(JSON.parse(input)) : JSON.stringify(JSON.parse(input), null, 2);
      else if (activeTool === "HTML formatter") result = formatMarkup(input, minify);
      else if (activeTool === "CSS formatter") result = formatCSS(input, minify);
      else result = formatJavaScript(input, minify);
      output.value = result;
      $("#formatterStatus", app.overlay).textContent = "Formatted successfully.";
    } catch (error) {
      $("#formatterStatus", app.overlay).textContent = `Could not format: ${error.message}`;
    }
  }
  function formatMarkup(input, minify) {
    if (minify) return input.replace(/>\s+</g, "><").trim();
    let depth = 0;
    return input.replace(/>\s*</g, ">\n<").split("\n").map(line => {
      const value = line.trim();
      if (!value) return "";
      if (/^<\//.test(value)) depth = Math.max(0, depth - 1);
      const out = `${"  ".repeat(depth)}${value}`;
      if (/^<[^!/][^>]*[^/]>$/.test(value) && !/^<(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)\b/i.test(value)) depth++;
      return out;
    }).filter(Boolean).join("\n");
  }
  function formatCSS(input, minify) {
    return minify ? input.replace(/\s+/g, " ").replace(/\s*([{}:;,])\s*/g, "$1").trim() :
      input.replace(/\s*{\s*/g, " {\n  ").replace(/\s*;\s*/g, ";\n  ").replace(/\s*}\s*/g, "\n}\n").replace(/,\s*/g, ",\n").replace(/:\s*/g, ": ").split("\n").map(line => line.trimEnd()).join("\n").replace(/ {2}\n/g, "\n").trim();
  }
  function formatJavaScript(input, minify) {
    // Native parsing catches malformed scripts; this formatter only adjusts whitespace.
    new Function(input);
    if (minify) return input.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|\s+/g, " ").replace(/\s*([{}();,:])\s*/g, "$1").trim();
    return input.replace(/\s*{\s*/g, " {\n  ").replace(/\s*;\s*/g, ";\n  ").replace(/\s*}\s*/g, "\n}\n").split("\n").map(line => line.trimEnd()).join("\n").trim();
  }
  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    let h = 0, s, l = (max + min) / 2;
    if (max !== min) {
      const delta = max - min;
      s = l > .5 ? delta / (2 - max - min) : delta / (max + min);
      switch (max) { case r: h = (g - b) / delta + (g < b ? 6 : 0); break; case g: h = (b - r) / delta + 2; break; default: h = (r - g) / delta + 4; }
      h /= 6;
    } else s = 0;
    return `${Math.round(h * 360)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%`;
  }
  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      setStatus("Copied to clipboard.");
    } catch {
      setStatus("Clipboard access is unavailable in this context.");
    }
  }

  $("#newTab").addEventListener("click", () => newTab());
  $("#addressForm").addEventListener("submit", event => { event.preventDefault(); submitAddress(); });
  app.address.addEventListener("input", () => showSuggestions(app.address.value));
  app.address.addEventListener("focus", () => { if (app.address.value) showSuggestions(app.address.value); });
  app.address.addEventListener("keydown", event => {
    if (event.key === "Escape") hideSuggestions();
    if (event.key === "ArrowDown" && !app.suggestions.hidden) { event.preventDefault(); $(".suggestion", app.suggestions)?.focus(); }
  });
  document.addEventListener("click", event => { if (!event.target.closest(".address-form")) hideSuggestions(); });
  $("#backButton").addEventListener("click", goBack);
  $("#forwardButton").addEventListener("click", goForward);
  $("#reloadButton").addEventListener("click", () => {
    if (currentTab()?.url.startsWith("webx://")) renderPage();
    else { showLoading(true); app.external.src = app.external.src; }
  });
  $("#homeButton").addEventListener("click", () => navigate("webx://home"));
  $("#bookmarkButton").addEventListener("click", () => toggleBookmark());
  $("#allBookmarksButton").addEventListener("click", () => openListDialog("Bookmarks", bookmarks, "bookmarks"));
  $("#settingsButton").addEventListener("click", openSettings);
  $("#toolsButton").addEventListener("click", () => openTools());
  $("#fullscreenButton").addEventListener("click", async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch { setStatus("Full-screen mode was denied by the browser."); }
  });
  $("#devtoolsButton").addEventListener("click", () => {
    app.devtools.hidden = !app.devtools.hidden;
    renderDevtools();
  });
  $("#closeDevtools").addEventListener("click", () => { app.devtools.hidden = true; });
  $("#clearDevtools").addEventListener("click", () => {
    if (activePanel === "console") renderDevtools();
    else if (activePanel === "sources") { sources = { ...defaultSources }; renderDevtools(); }
    else renderDevtools();
  });
  $$(".devtab").forEach(button => button.addEventListener("click", () => {
    activePanel = button.dataset.panel;
    renderDevtools();
  }));
  document.addEventListener("keydown", event => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "l") {
      event.preventDefault();
      app.address.focus();
      app.address.select();
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "t") { event.preventDefault(); newTab(); }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "w" && tabs.length > 1) { event.preventDefault(); closeTab(activeTabId); }
    if (event.key === "F12") { event.preventDefault(); app.devtools.hidden = !app.devtools.hidden; renderDevtools(); }
    if (event.key === "Enter" && event.target.classList.contains("console-input")) runConsoleCommand(event);
    if (event.target.id === "consoleInput" && event.key === "ArrowUp") {
      event.preventDefault();
      consoleHistoryIndex = Math.max(0, consoleHistoryIndex - 1);
      event.target.value = consoleHistory[consoleHistoryIndex] || "";
    }
    if (event.target.id === "consoleInput" && event.key === "ArrowDown") {
      consoleHistoryIndex = Math.min(consoleHistory.length, consoleHistoryIndex + 1);
      event.target.value = consoleHistory[consoleHistoryIndex] || "";
    }
  });
  window.addEventListener("online", () => setStatus("Network connection restored."));
  window.addEventListener("offline", () => setStatus("You are offline. External websites may not load."));
  matchMedia("(prefers-color-scheme: light)").addEventListener("change", () => {
    if (settings.theme === "system") applyTheme();
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden && activePanel === "network") renderDevtools(); });
  try {
    const session = JSON.parse(sessionStorage.getItem(storageKeys.session) || "null");
    if (Array.isArray(session?.tabs) && session.tabs.length && session.tabs.every(tab => tab.id && tab.url)) {
      tabs = session.tabs;
      activeTabId = tabs.some(tab => tab.id === session.activeTabId) ? session.activeTabId : tabs[0].id;
    }
  } catch (error) { console.warn("WebX could not restore its previous tabs.", error); }
  if (!tabs.length) newTab(settings.startupPage === "workspace" ? "webx://workspace" : "webx://home", false);
  if (!activeTabId) activeTabId = tabs[0].id;
  applyTheme();
  renderBookmarks();
  renderTabs();
  if (settings.devtoolsOnStartup) app.devtools.hidden = false;
  renderPage();
})();
