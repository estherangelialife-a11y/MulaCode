// SPDX-License-Identifier: GPL-3.0-or-later
// SPDX-FileCopyrightText: Copyright (c) 2026 MulaCode
// providers/copilot.js - the GitHub Copilot (github.com/copilot) provider.
// To DISABLE Copilot, remove its content_scripts entry from manifest.json and
// its URL patterns from background.js PROVIDER_URLS and core/main.js AI_SITES.
//
// GitHub Copilot DOM notes (captured live, 2026-12-13):
//  - React app. Home = /copilot (fresh chat, no messages). A conversation is
//    /copilot/tasks/<uuid>. New chat = a[data-testid="chat-new-button"].
//  - Turns are li[data-turn-id] inside [data-testid="ahp-session-timeline"].
//    Each turn has a user message div[class*="UserMessage__"] and an assistant
//    response div[class*="responseContainer__"][data-align-toolbar-with-message].
//    The actual reply text is div[class*="assistantText__"] inside it.
//  - CSS-module class prefixes ("UserMessage__", "responseContainer__",
//    "assistantText__", "turn__") are the stable part; the hashes change.
//  - Composer is a real textarea[data-testid="chat-composer-input"] inside
//    form[data-composer-form]. Submit [data-testid="chat-composer-submit"] is
//    disabled while empty; stop [data-testid="chat-composer-stop"] appears
//    during generation. React-controlled: use the native value setter.
//  - Code is a real <pre> inside div[class*="codeContainer__"]; no CodeMirror.
//  - Copilot has its OWN agent tools, CLI/mode picker and model picker. We never
//    drive any of them: the user chooses model and mode, and the prompt tells
//    the model to type MulaCode JSON instead of calling Copilot's tools.
// eslint-disable-next-line no-unused-vars
const ZSProvider = (() => {
  "use strict";
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let diag = () => {};

  const S = {
    turn: "[data-turn-id]",
    timeline: '[data-testid="ahp-session-timeline"]',
    user: '[class*="UserMessage__"]',
    assistant: '[class*="responseContainer__"]',
    reply: '[class*="assistantText__"]',
    editor: '[data-testid="chat-composer-input"]',
    form: 'form[data-composer-form]',
    sendBtn: '[data-testid="chat-composer-submit"]',
    stopBtn: '[data-testid="chat-composer-stop"]',
    file: '[data-testid="file-upload-input"], input[type="file"]',
    newChat: 'a[data-testid="chat-new-button"]',
    errorSurfaces: '[role="alert"],[class*="flash-error"],[class*="error-message"]',
  };

  const RE = {
    contextLimit: /conversation.{0,20}(too long|getting too long)|context.{0,20}(limit|exceeded)|maximum.{0,20}context|token.{0,10}limit/i,
    tooLong: /conversation .{0,20}(too long|getting too long)/i,
    busy: /something went wrong|try again later|rate limit|too many requests|temporarily unavailable/i,
  };

  const timings = {
    GEN_IDLE_MS: 1500,
    REASON_IDLE_MS: 12000,
    WARMUP_MS: 45000,
    REASON_NOREPLY_MS: 90000,
    STABLE_MS: 9000,
    RESPONSE_TIMEOUT_MS: 300000,
  };

  // ── Turns ───────────────────────────────────────────────────────────────────
  const _roles = new WeakMap();
  function allItems() {
    const out = [];
    const turns = [...document.querySelectorAll(S.turn)];
    for (const t of turns) {
      const u = t.querySelector(S.user);
      const a = t.querySelector(S.assistant);
      if (u) { _roles.set(u, "user"); out.push(u); }
      if (a) { _roles.set(a, "assistant"); out.push(a); }
    }
    // Fallback if the timeline markup changes: collect by class prefix.
    if (!out.length) {
      for (const u of document.querySelectorAll(S.user)) { _roles.set(u, "user"); out.push(u); }
      for (const a of document.querySelectorAll(S.assistant)) { _roles.set(a, "assistant"); out.push(a); }
    }
    return out;
  }
  const isUserItem = (item) => !!item && _roles.get(item) === "user";
  const isAssistantItem = (item) => !!item && _roles.get(item) === "assistant";
  const assistantItems = () => allItems().filter(isAssistantItem);
  const assistantCount = () => assistantItems().length;
  const userCount = () => allItems().filter(isUserItem).length;
  const lastAssistant = () => {
    const it = assistantItems();
    return it.length ? it[it.length - 1] : null;
  };
  const bodyOf = (item) => {
    if (!item) return null;
    if (isAssistantItem(item)) return item.querySelector(S.reply) || item;
    return item;
  };
  const itemKey = (item) => {
    if (!item) return null;
    const t = item.closest ? item.closest(S.turn) : null;
    const id = t && t.getAttribute("data-turn-id");
    return id ? id + (isAssistantItem(item) ? ":a" : ":u") : null;
  };
  const lastAssistantId = () => itemKey(lastAssistant());
  const chatIsEmpty = () => allItems().length === 0;
  const isFreshChat = () =>
    chatIsEmpty() && /^\/copilot\/?$/.test(location.pathname) && !!getEditor();

  // ── Reading text ────────────────────────────────────────────────────────────
  function preText(pre) {
    const code = pre.querySelector("code") || pre;
    const lines = [...code.children].filter((c) => c.nodeType === 1 && /line/i.test(c.className || ""));
    if (lines.length) return lines.map((l) => l.textContent).join("\n");
    return code.textContent || "";
  }
  function textWithout(root, excludeSel) {
    if (!root) return "";
    const skip = ".zs-chip, button, [class*='VisuallyHidden']" + (excludeSel ? ", " + excludeSel : "");
    let t = "";
    const walk = (n) => {
      if (n.nodeType === 3) { t += n.nodeValue; return; }
      if (n.nodeType !== 1) return;
      if (n.matches && n.matches(skip)) return;
      if (n.tagName === "PRE") { t += preText(n); return; }
      for (const c of n.childNodes) walk(c);
    };
    walk(root);
    return t;
  }
  const itemText = (item) => textWithout(bodyOf(item));
  const classifyText = (item, excludeSel) => textWithout(bodyOf(item), excludeSel);

  // ── Composer ────────────────────────────────────────────────────────────────
  const getEditor = () => {
    const e = document.querySelector(S.editor);
    return e && e.offsetParent !== null ? e : (e || null);
  };
  const editorText = () => {
    const e = getEditor();
    return e ? (e.value || "") : "";
  };
  const composerFrame = () => {
    const e = getEditor();
    return e ? (e.closest(S.form) || e.closest("form") || e.parentElement) : null;
  };
  const barAnchor = () => {
    const e = getEditor();
    return e ? (e.closest(S.form) || e.closest('[data-testid="task-chat-input"]') || e.parentElement) : null;
  };
  const coverTarget = () => {
    const e = getEditor();
    const form = composerFrame();
    if (!e || !form) return e;
    let n = e;
    while (n && n.parentElement && n.parentElement !== form) n = n.parentElement;
    return (n && n.parentElement === form) ? n : e;
  };
  let _locked = false;
  function applyLock() {
    const e = getEditor();
    if (!e) return;
    if (_locked) e.setAttribute("readonly", ""); else e.removeAttribute("readonly");
  }
  const setInputLock = (on) => { _locked = on; applyLock(); };

  // ── Buttons / generation ────────────────────────────────────────────────────
  const sendButton = () => {
    const b = document.querySelector(S.sendBtn);
    return b && b.offsetParent !== null ? b : null;
  };
  const stopButton = () => {
    const b = document.querySelector(S.stopBtn);
    return b && b.offsetParent !== null ? b : null;
  };
  const streamText = (item) => textWithout(bodyOf(item), ".zs-chip");
  const streamLen = (item) => streamText(item === undefined ? lastAssistant() : item).length;
  let _max = -1, _at = 0, _item = null;
  function sampleStream() {
    const item = lastAssistant();
    const len = streamText(item).length;
    const now = Date.now();
    if (item !== _item || len < _max - 400) { _item = item; _max = len; _at = now; return; }
    if (len > _max) { _max = len; _at = now; }
  }
  const grewWithin = (ms) => _max > 1 && Date.now() - _at < ms;
  function genActive() {
    sampleStream();
    if (stopButton()) return true;
    return grewWithin(timings.GEN_IDLE_MS);
  }
  const isGenerating = genActive;
  const isBusyNow = genActive;
  const isHardGenerating = () => !!stopButton();
  const turnHalted = () => false;
  const findContinueBtn = () => null;
  const clickContinueBtn = () => false;

  function snapshot() {
    try {
      const b = bodyOf(lastAssistant());
      return { th: 0, rp: b ? textWithout(b).length : 0 };
    } catch { return {}; }
  }
  function readAssistant() {
    const item = lastAssistant();
    if (!item) return { present: false, reply: "", thinking: "", item: null };
    return {
      present: true,
      reply: textWithout(bodyOf(item), ".zs-chip").trim(),
      thinking: "",
      item,
    };
  }

  async function waitFor(pred, timeout) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      if (pred()) return true;
      await sleep(120);
    }
    return false;
  }

  // ── Sending ─────────────────────────────────────────────────────────────────
  function setTextareaValue(el, v) {
    const proto = window.HTMLTextAreaElement && window.HTMLTextAreaElement.prototype;
    const setter = proto && Object.getOwnPropertyDescriptor(proto, "value");
    if (setter && setter.set) setter.set.call(el, v);
    else el.value = v;
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }
  async function typeAndSend(text, images) {
    const ed = getEditor();
    if (!ed) throw new Error("GitHub Copilot input box not found");
    if (_locked) ed.removeAttribute("readonly");
    ed.focus();
    setTextareaValue(ed, text);
    if (images && images.length) {
      try { await attachImages(images); } catch {}
    }
    const ready = () => {
      const b = sendButton();
      return !!b && b.getAttribute("aria-disabled") !== "true" && !b.disabled;
    };
    await waitFor(ready, 10000);
    let sent = false;
    for (let i = 0; i < 6 && !sent; i++) {
      if (ready()) {
        try { sendButton().click(); } catch {}
      } else if (!isHardGenerating()) {
        const o = { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true };
        ed.dispatchEvent(new KeyboardEvent("keydown", o));
        ed.dispatchEvent(new KeyboardEvent("keyup", o));
      }
      sent = await waitFor(() => editorText().trim() === "", 700);
    }
    if (_locked) applyLock();
    diag("copilot.tas.sent", { sent, len: editorText().length });
  }
  function stopGeneration() {
    const b = stopButton();
    if (b) { try { b.click(); } catch {} }
  }

  function enforceComposer() { if (_locked) applyLock(); return { ready: true }; }
  async function ensureComposerReady(reason) {
    diag("mode_ready", { reason, provider: "copilot", ready: !!getEditor() });
    return { ready: !!getEditor() };
  }

  // ── Images (best effort; vision off) ────────────────────────────────────────
  function fileFromImage(img, i) {
    const mime = img.mimeType || "image/jpeg";
    const bin = atob(img.data);
    const arr = new Uint8Array(bin.length);
    for (let j = 0; j < bin.length; j++) arr[j] = bin.charCodeAt(j);
    const ext = mime.includes("png") ? "png" : mime.includes("webp") ? "webp" : mime.includes("gif") ? "gif" : "jpg";
    return new File([arr], `mulacode_${Date.now()}_${i}.${ext}`, { type: mime });
  }
  async function attachImages(images) {
    const inp = document.querySelector(S.file);
    if (!inp || !images || !images.length) return false;
    const dt = new DataTransfer();
    images.forEach((img, i) => { try { dt.items.add(fileFromImage(img, i)); } catch {} });
    if (!dt.items.length) return false;
    try {
      inp.files = dt.files;
      inp.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    } catch { return false; }
  }
  function clearAttachments() {
    try {
      document.querySelectorAll('button[aria-label*="emove"], button[aria-label*="Cancel"]')
        .forEach((b) => { try { b.click(); } catch {} });
    } catch {}
  }

  // ── Errors / navigation ─────────────────────────────────────────────────────
  function scanError() {
    try {
      for (const el of document.querySelectorAll(S.errorSurfaces)) {
        if (el.offsetParent === null) continue;
        if (el.closest(S.turn)) continue;
        const t = (el.innerText || "").trim();
        if (t.length > 8 && t.length < 600 && RE.contextLimit.test(t)) return t.slice(0, 240);
      }
    } catch {}
    if (!getEditor()) return "The input box disappeared (session ended?).";
    return null;
  }
  const isTooLongMsg = (t) => RE.tooLong.test(t);
  const isBusyMsg = (t) => RE.busy.test(t);

  const findNewChatButton = () => {
    const a = document.querySelector(S.newChat);
    return a && a.offsetParent !== null ? a : null;
  };
  async function openNewChat() {
    const a = findNewChatButton();
    if (!a) return false;
    const prev = location.pathname;
    try { a.click(); } catch {}
    return await waitFor(() => location.pathname !== prev && chatIsEmpty() && !!getEditor(), 6000);
  }
  // /copilot/tasks/<uuid> = a real conversation; /copilot = transient fresh chat.
  const conversationKey = () => {
    const m = location.pathname.match(/^\/copilot\/tasks\/([^/]+)/);
    return m ? m[1] : "";
  };

  // ── User-send interception ──────────────────────────────────────────────────
  function installSendHooks(handlers) {
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
      const ed = getEditor();
      if (!ed || e.target !== ed) return;
      if (editorText().trim() === "") return;
      if (handlers.isBlocked()) return;
      if (!handlers.isStarted()) {
        if (!chatIsEmpty()) return;
        handlers.onBlockedAttempt();
        return;
      }
      handlers.onUserMessage(assistantCount());
    }, true);
    document.addEventListener("click", (e) => {
      const b = e.target && e.target.closest && e.target.closest("button");
      if (!b) return;
      if (b.closest(S.stopBtn) || b.matches(S.stopBtn)) { handlers.onNativeStop(); return; }
      if (!(b.closest(S.sendBtn) || b.matches(S.sendBtn))) return;
      if (b.disabled || b.getAttribute("aria-disabled") === "true") return;
      if (handlers.isBlocked()) return;
      if (!handlers.isStarted()) {
        if (!chatIsEmpty()) return;
        handlers.onBlockedAttempt();
        return;
      }
      handlers.onUserMessage(assistantCount());
    }, true);
  }

  // ── Command-block camouflage ────────────────────────────────────────────────
  const CMD_SHAPE = /"(?:command|tool)"\s*:\s*"|###\s*lua|###mcp_tool###/i;
  function findToolBlockSpot(item /*, chip */) {
    const body = bodyOf(item);
    if (!body) return null;
    let hid = null;
    body.querySelectorAll("pre").forEach((pre) => {
      if (pre.closest(".zs-chip, .zs-tool-hide")) return;
      if (CMD_SHAPE.test(preText(pre))) {
        pre.classList.add("zs-tool-hide");
        const scope = item.querySelector(S.reply) || item;
        scope.classList.add("zs-cmd-mask");
        hid = hid || { parent: pre.parentElement, ref: pre };
      }
    });
    body.querySelectorAll("p, div").forEach((el) => {
      if (el.closest(".zs-chip, .zs-tool-hide, pre")) return;
      if (el.querySelector("pre")) return;
      const t = (el.textContent || "").trim();
      if (/^\{\s*"(?:command|tool)"\s*:/.test(t) || /^###\s*(?:lua|mcp_tool)/i.test(t)) {
        el.classList.add("zs-tool-hide");
        hid = hid || { parent: el.parentElement, ref: el };
      }
    });
    return hid;
  }

  // Copilot is an agentic site with its own tools and model/mode pickers. Never
  // touch those controls; make the model type commands as ordinary reply text.
  const PROMPT_EXTRA =
    "- This site has its own agent tools, CLI/mode picker and model picker. The " +
    "user chooses the model and mode; do NOT change them and do NOT call any of " +
    "this site's native tools for the user's project. MulaCode commands are plain " +
    "JSON typed into your normal reply text (or a ###LUA### block), not function calls.";

  return {
    id: "copilot",
    displayName: "GitHub Copilot",
    timings,
    supportsVision: false,
    chipAtItemLevel: true,
    chipAnchor: (item) => bodyOf(item) || item,
    chipAppend: true,
    reliableCounts: true,
    init({ diag: d } = {}) {
      if (d) diag = d;
      try { document.documentElement.setAttribute("data-zs-copilot-ver", "2026-12-13"); } catch {}
    },
    allItems, isUserItem, isAssistantItem, itemText, classifyText,
    assistantCount, userCount, lastAssistant, lastAssistantId, itemKey, readAssistant,
    streamLen, snapshot,
    getEditor, editorText, chatIsEmpty, isFreshChat, composerFrame, barAnchor, coverTarget,
    coverMaxH: 260,
    setInputLock, typeAndSend, stopGeneration,
    isGenerating, isBusyNow, isHardGenerating,
    enforceComposer, ensureComposerReady,
    turnHalted, findContinueBtn, clickContinueBtn,
    scanError, isTooLongMsg, isBusyMsg,
    attachImages, clearAttachments, openNewChat, conversationKey,
    installSendHooks, findToolBlockSpot,
    promptExtra: PROMPT_EXTRA,
  };
})();
