// SPDX-License-Identifier: GPL-3.0-or-later
// SPDX-FileCopyrightText: Copyright (c) 2026 MulaCode
// providers/aistudio.js - the Google AI Studio (aistudio.google.com/apps) provider.
// To DISABLE AI Studio, remove its content_scripts entry from manifest.json and
// its URL patterns from background.js PROVIDER_URLS and core/main.js AI_SITES.
//
// Google AI Studio DOM notes (captured live, 2026-12-13):
//  - Angular app. /apps is the build landing page with a contenteditable
//    div.prompt-textarea[role=textbox] and button.build-button[aria-label=Send].
//    A conversation is /apps/<uuid>?... and has an assistant chat pane.
//  - Chat turns live in div.chat-output-pane > ms-autoscroll-container > div >
//    div.turn-container. A user turn is div.turn.input[data-turn-id] (inside a
//    div.turn-group); an assistant turn is a sibling div.turn with a
//    div.turn-header and <ms-console-assistant-response> holding the reply.
//  - Chat composer is a real textarea.cdk-textarea-autosize (not the inner
//    Monaco textarea.inputarea). Send is button.send-button[aria-label=Send],
//    disabled while empty. No dedicated stop control was captured; generation
//    is detected from div.waiting-for-message ("Waiting for content") plus
//    stream growth.
//  - Replies contain plain <pre><code> blocks. No CodeMirror tap needed.
//  - AI Studio is an app builder with its own tools and model picker. We never
//    drive those; the user chooses the model, and the prompt forbids using the
//    site's tools for the user's project.
// eslint-disable-next-line no-unused-vars
const ZSProvider = (() => {
  "use strict";
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let diag = () => {};

  const S = {
    editor: "textarea.cdk-textarea-autosize",
    homeEditor: ".prompt-textarea[contenteditable]",
    sendChat: 'button.send-button[aria-label="Send"]',
    sendHome: 'button.build-button[aria-label="Send"]',
    pane: ".chat-output-pane",
    turns: ".turn-container",
    userTurn: ".turn.input[data-turn-id]",
    assistantTurn: ".turn:not(.input)",
    reply: "ms-console-assistant-response",
    waiting: ".waiting-for-message",
    newChat: 'button[aria-label="New chat"]',
    file: 'input.add-menu-file-input, input.add-menu-code-file-input',
    errorSurfaces: '[role="alert"],[class*="error-message"],[class*="flash-error"]',
  };

  const RE = {
    contextLimit: /conversation.{0,20}(too long|getting too long)|context.{0,20}(limit|exceeded)|maximum.{0,20}context|token.{0,10}limit|quota.{0,20}(exceeded|reached)/i,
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
  const _keys = new WeakMap();
  let _seq = 0;
  function allItems() {
    const out = [];
    const root = document.querySelector(S.turns);
    if (!root) return out;
    const nodes = [...root.children];
    for (const n of nodes) {
      if (n.classList.contains("turn-group")) {
        const u = n.querySelector(S.userTurn);
        if (u) { _roles.set(u, "user"); out.push(u); }
      } else if (n.classList.contains("turn") && !n.classList.contains("input")) {
        _roles.set(n, "assistant");
        out.push(n);
      }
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
    if (_keys.has(item)) return _keys.get(item);
    let k;
    if (isUserItem(item) && item.getAttribute) k = item.getAttribute("data-turn-id") + ":u";
    else if (isAssistantItem(item)) {
      const all = allItems();
      const i = all.indexOf(item);
      const prev = i > 0 ? all[i - 1] : null;
      const pid = prev && prev.getAttribute ? prev.getAttribute("data-turn-id") : null;
      k = pid ? pid + ":a" : null;
    }
    if (!k) { k = "a" + ++_seq; }
    _keys.set(item, k);
    return k;
  };
  const lastAssistantId = () => itemKey(lastAssistant());
  const chatIsEmpty = () => allItems().length === 0;
  const isFreshChat = () => chatIsEmpty() && /^\/apps\/?$/.test(location.pathname) && !!getEditor();

  // ── Reading text ────────────────────────────────────────────────────────────
  function textWithout(root, excludeSel) {
    if (!root) return "";
    const skip = '.zs-chip, button, [class*="turn-header"]' + (excludeSel ? ", " + excludeSel : "");
    let t = "";
    const walk = (n) => {
      if (n.nodeType === 3) { t += n.nodeValue; return; }
      if (n.nodeType !== 1) return;
      if (n.matches && n.matches(skip)) return;
      for (const c of n.childNodes) walk(c);
    };
    walk(root);
    return t;
  }
  const itemText = (item) => textWithout(bodyOf(item));
  const classifyText = (item, excludeSel) => textWithout(bodyOf(item), excludeSel);

  // ── Composer ────────────────────────────────────────────────────────────────
  const getEditor = () => {
    const ta = document.querySelector(S.editor);
    if (ta && ta.offsetParent !== null) return ta;
    const home = document.querySelector(S.homeEditor);
    if (home && home.offsetParent !== null) return home;
    return ta || home || null;
  };
  const editorText = () => {
    const e = getEditor();
    if (!e) return "";
    return e.tagName === "TEXTAREA" ? (e.value || "") : (e.textContent || "");
  };
  const composerFrame = () => {
    const e = getEditor();
    if (!e) return null;
    return e.closest(".composer-loader-shell") || e.closest(".input-container") || e.parentElement;
  };
  const barAnchor = () => {
    const e = getEditor();
    if (!e) return null;
    return e.closest(".composer-loader-shell") || e.closest(".input-container") || e.parentElement;
  };
  const coverTarget = () => {
    const e = getEditor();
    if (!e) return null;
    return e.closest(".input-container") || e;
  };
  let _locked = false;
  function applyLock() {
    const e = getEditor();
    if (!e) return;
    if (e.tagName === "TEXTAREA") {
      if (_locked) e.setAttribute("readonly", ""); else e.removeAttribute("readonly");
    } else {
      e.setAttribute("contenteditable", _locked ? "false" : "plaintext-only");
    }
  }
  const setInputLock = (on) => { _locked = on; applyLock(); };

  // ── Buttons / generation ────────────────────────────────────────────────────
  const sendButton = () => {
    const b = document.querySelector(S.sendChat) || document.querySelector(S.sendHome);
    return b && b.offsetParent !== null && b.getAttribute("aria-disabled") !== "true" ? b : null;
  };
  const generating = () => {
    const w = document.querySelector(S.waiting);
    return !!w && w.offsetParent !== null && /waiting/i.test(w.textContent || "");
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
    if (generating()) return true;
    return grewWithin(timings.GEN_IDLE_MS);
  }
  const isGenerating = genActive;
  const isBusyNow = genActive;
  const isHardGenerating = () => generating();
  const stopGeneration = () => {}; // no stop control captured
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
  function selectAll(ed) {
    ed.focus();
    const sel = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(ed);
    sel.removeAllRanges();
    sel.addRange(range);
  }
  async function typeAndSend(text, images) {
    const ed = getEditor();
    if (!ed) throw new Error("Google AI Studio input box not found");
    if (_locked) applyLock(); // re-enable for our own injection
    ed.focus();
    if (ed.tagName === "TEXTAREA") {
      setTextareaValue(ed, text);
    } else {
      selectAll(ed);
      document.execCommand("insertText", false, text);
    }
    if (images && images.length) {
      try { await attachImages(images); } catch {}
    }
    await waitFor(() => !!sendButton(), 10000);
    let sent = false;
    for (let i = 0; i < 6 && !sent; i++) {
      if (sendButton()) {
        try { sendButton().click(); } catch {}
      } else if (!isHardGenerating()) {
        const o = { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true };
        ed.dispatchEvent(new KeyboardEvent("keydown", o));
        ed.dispatchEvent(new KeyboardEvent("keyup", o));
      }
      sent = await waitFor(() => editorText().trim() === "", 700);
    }
    if (_locked) applyLock();
    diag("aistudio.tas.sent", { sent, len: editorText().length });
  }

  function enforceComposer() { if (_locked) applyLock(); return { ready: true }; }
  async function ensureComposerReady(reason) {
    diag("mode_ready", { reason, provider: "aistudio", ready: !!getEditor() });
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
  function clearAttachments() {}

  // ── Errors / navigation ─────────────────────────────────────────────────────
  function scanError() {
    try {
      for (const el of document.querySelectorAll(S.errorSurfaces)) {
        if (el.offsetParent === null) continue;
        if (el.closest(S.pane)) continue;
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
    const b = document.querySelector(S.newChat);
    return b && b.offsetParent !== null ? b : null;
  };
  async function openNewChat() {
    const b = findNewChatButton();
    if (!b) return false;
    const prev = location.pathname;
    try { b.click(); } catch {}
    return await waitFor(() => location.pathname !== prev && chatIsEmpty() && !!getEditor(), 6000);
  }
  const conversationKey = () => {
    const m = location.pathname.match(/^\/apps\/([^/]+)/);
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
      if (!(b.closest(S.sendChat) || b.closest(S.sendHome) || b.matches(S.sendChat) || b.matches(S.sendHome))) return;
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
      if (CMD_SHAPE.test(pre.textContent || "")) {
        pre.classList.add("zs-tool-hide");
        body.classList.add("zs-cmd-mask");
        hid = hid || { parent: pre.parentElement, ref: pre };
      }
    });
    return hid;
  }

  // AI Studio is an app builder with its own tools. Never drive them.
  const PROMPT_EXTRA =
    "- This site is an app builder with its own tools and model picker. The user " +
    "chooses the model; do NOT change it and do NOT use this site's tools for the " +
    "user's project. MulaCode commands are plain JSON typed into your normal reply " +
    "text (or a ###LUA### block), not function calls.";

  return {
    id: "aistudio",
    displayName: "Google AI Studio",
    timings,
    supportsVision: false,
    chipAtItemLevel: true,
    chipAppend: true,
    reliableCounts: true,
    init({ diag: d } = {}) {
      if (d) diag = d;
      try { document.documentElement.setAttribute("data-zs-ai-studio-ver", "2026-12-13"); } catch {}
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
