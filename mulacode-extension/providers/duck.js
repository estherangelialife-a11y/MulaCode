// SPDX-License-Identifier: GPL-3.0-or-later
// SPDX-FileCopyrightText: Copyright (c) 2026 MulaCode
// providers/duck.js - the Duck.ai (duck.ai) provider.
// Exports the same ZSProvider interface as the other providers. To DISABLE
// Duck.ai, remove its content_scripts entry from manifest.json, its URLs from
// background.js PROVIDER_URLS and main.js AI_SITES, and its host from popup.js.
//
// Duck.ai DOM notes (captured live, 2026-12-13):
//  - React app at https://duck.ai/?chatID=<uuid>. A conversation id lives in the
//    chatID query param, not the path; a fresh chat has no chatID and no messages.
//  - User message: div[data-testid="user-message"][data-user-prompt]. Assistant
//    message: div[data-activeresponse] with id "<chatID>-assistant-message-<n>-1".
//    Both are siblings in DOM order. While streaming, the last assistant carries
//    data-activeresponse="false" and its heading says "Generating response"; the
//    stop control is button[aria-label="Stop generating"].
//  - Composer is a real textarea[name="user-prompt"] in form[data-chat-footer].
//    Send is button[type="submit"][aria-label="Ask"], disabled while empty.
//    Re-enable via the native value setter + input event (React controlled).
//  - Code is plain Shiki <pre><code> with one <span class="block …"> per line and
//    no newline text nodes, so preText() joins the line spans. The wrapper is
//    [data-streamdown="code-block"]; its header/actions are excluded from reads.
//  - Several AI models are offered via the model picker. We NEVER drive it: the
//    user chooses the model, exactly like ChatGPT/Claude reasoning modes.
// eslint-disable-next-line no-unused-vars
const ZSProvider = (() => {
  "use strict";
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let diag = () => {};

  const S = {
    user: '[data-testid="user-message"]',
    assistant: "[data-activeresponse]",
    editor: 'textarea[name="user-prompt"]',
    sendBtn: 'button[type="submit"][aria-label="Ask"]',
    stopBtn: 'button[aria-label="Stop generating"]',
    form: 'form[data-chat-footer="true"]',
    codeWrap: '[data-streamdown="code-block"], pre',
    file: 'input[type="file"][name="upload"]',
    exclude:
      '[data-response-heading], [id^="heading-"], [data-message-actions], ' +
      '[data-streamdown="code-block-header"], [data-streamdown="code-block-actions"]',
    errorSurfaces: '[role="alert"],[class*="error"],[class*="toast"]',
  };

  const RE = {
    contextLimit:
      /conversation.{0,20}(too long|getting too long)|context.{0,20}(limit|exceeded)|maximum.{0,20}context|token.{0,10}limit/i,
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
  const allItems = () => [...document.querySelectorAll(S.user + ", " + S.assistant)];
  const isUserItem = (item) => !!item && !!item.matches && item.matches(S.user);
  const isAssistantItem = (item) => !!item && !!item.matches && item.matches(S.assistant);
  const assistantItems = () => allItems().filter(isAssistantItem);
  const assistantCount = () => assistantItems().length;
  const userCount = () => allItems().filter(isUserItem).length;
  const lastAssistant = () => {
    const it = assistantItems();
    return it.length ? it[it.length - 1] : null;
  };
  const bodyOf = (item) => item; // the message element IS the turn body

  // Stable identity: the site provides a real id on assistant messages.
  const _ids = new WeakMap();
  let _seq = 0;
  const itemKey = (item) => {
    if (!item) return null;
    const id = item.getAttribute && item.getAttribute("id");
    if (id) return id;
    let k = _ids.get(item);
    if (!k) { k = "u" + ++_seq; _ids.set(item, k); }
    return k;
  };
  const lastAssistantId = () => itemKey(lastAssistant());
  const chatIsEmpty = () => allItems().length === 0;
  const isFreshChat = () => chatIsEmpty() && !new URLSearchParams(location.search).get("chatID") && !!getEditor();

  // ── Text extraction ─────────────────────────────────────────────────────────
  // A Shiki <pre> has no newline text nodes; one <span class="block"> per line.
  // Join them so multi-line JSON / ###LUA### commands reach the parser intact.
  function preText(pre) {
    const code = pre.querySelector("code") || pre;
    const lines = [...code.children].filter(
      (c) => c.nodeType === 1 && (c.classList.contains("block") || /line/i.test(c.className || ""))
    );
    if (lines.length) return lines.map((l) => l.textContent).join("\n");
    return code.textContent || "";
  }
  function textWithout(root, excludeSel) {
    if (!root) return "";
    const skip = ".zs-chip, " + S.exclude + (excludeSel ? ", " + excludeSel : "");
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
  // React owns the composer, so the bar is anchored (not inserted into its tree).
  const barAnchor = () => {
    const e = getEditor();
    if (!e) return null;
    return e.closest(S.form) || e.closest('[data-tour-target="message-input"]') || e.parentElement;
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
  const generatingHeading = () =>
    [...document.querySelectorAll(S.assistant + ' [id^="heading-"]')]
      .some((e) => /generating response/i.test(e.textContent || ""));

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
    if (stopButton() || generatingHeading()) return true;
    return grewWithin(timings.GEN_IDLE_MS);
  }
  const isGenerating = genActive;
  const isBusyNow = genActive;
  const isHardGenerating = () => !!stopButton() || generatingHeading();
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
    if (!ed) throw new Error("Duck.ai input box not found");
    if (_locked) ed.removeAttribute("readonly");
    ed.focus();
    setTextareaValue(ed, text);
    if (images && images.length) {
      try { await attachImages(images); } catch {}
    }
    const ready = () => {
      const b = sendButton();
      return !!b && !b.disabled && b.getAttribute("aria-disabled") !== "true";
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
    diag("duck.tas.sent", { sent, len: editorText().length });
  }
  function stopGeneration() {
    const b = stopButton();
    if (b) { try { b.click(); } catch {} }
  }

  function enforceComposer() { if (_locked) applyLock(); return { ready: true }; }
  async function ensureComposerReady(reason) {
    diag("mode_ready", { reason, provider: "duck", ready: !!getEditor() });
    return { ready: !!getEditor() };
  }

  // ── Images (best effort; vision off by default) ─────────────────────────────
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
      document.querySelectorAll('button[aria-label="Remove image"], button[aria-label*="emove"]')
        .forEach((b) => { try { b.click(); } catch {} });
    } catch {}
  }

  // ── Errors / new chat ───────────────────────────────────────────────────────
  function scanError() {
    try {
      for (const el of document.querySelectorAll(S.errorSurfaces)) {
        if (el.offsetParent === null) continue;
        if (el.closest(S.assistant) || el.closest(S.user)) continue;
        const t = (el.innerText || "").trim();
        if (t.length > 8 && t.length < 600 && RE.contextLimit.test(t)) return t.slice(0, 240);
      }
    } catch {}
    if (!getEditor()) return "The input box disappeared (session ended?).";
    return null;
  }
  const isTooLongMsg = (t) => RE.tooLong.test(t);
  const isBusyMsg = (t) => RE.busy.test(t);

  const findNewChatButton = () =>
    [...document.querySelectorAll("button")].find(
      (b) => b.offsetParent !== null &&
        (/^\s*New\s*$/i.test(b.textContent || "") || /new chat/i.test(b.getAttribute("aria-label") || ""))
    ) || null;
  async function openNewChat() {
    const b = findNewChatButton();
    if (!b) return false;
    try { b.click(); } catch {}
    return await waitFor(() => chatIsEmpty() && !!getEditor(), 6000);
  }
  // A real conversation is ?chatID=<uuid>; "" marks a transient fresh chat.
  const conversationKey = () => new URLSearchParams(location.search).get("chatID") || "";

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
    body.querySelectorAll(S.codeWrap).forEach((cw) => {
      if (cw.closest(".zs-chip, .zs-tool-hide")) return;
      if (CMD_SHAPE.test(preText(cw.tagName === "PRE" ? cw : (cw.querySelector("pre") || cw)))) {
        cw.classList.add("zs-tool-hide");
        body.classList.add("zs-cmd-mask");
        hid = hid || { parent: cw.parentElement, ref: cw };
      }
    });
    body.querySelectorAll("p, div").forEach((el) => {
      if (el.closest(".zs-chip, .zs-tool-hide, " + S.codeWrap)) return;
      if (el.querySelector(S.codeWrap)) return;
      const t = (el.textContent || "").trim();
      const t0 = t.replace(/^json\s*/i, "");
      if (/^\{\s*"(?:command|tool)"\s*:/.test(t0) || /^###\s*(?:lua|mcp_tool)/i.test(t0)) {
        el.classList.add("zs-tool-hide");
        hid = hid || { parent: el.parentElement, ref: el };
      }
    });
    return hid;
  }

  // Duck.ai offers several models; we never drive the picker. The user decides.
  const PROMPT_EXTRA =
    "- This site offers multiple AI models; the user chooses the model. Do not " +
    "change it and do not use this site's own tools. ZeroScript commands are plain " +
    "JSON typed into your normal reply text (or a ###LUA### block), not function calls.";

  return {
    id: "duck",
    displayName: "Duck.ai",
    timings,
    supportsVision: false,
    chipAtItemLevel: true,
    chipAppend: true,
    reliableCounts: true,
    init({ diag: d } = {}) {
      if (d) diag = d;
      try { document.documentElement.setAttribute("data-zs-duck-ver", "2026-12-13"); } catch {}
    },
    // turns
    allItems, isUserItem, isAssistantItem, itemText, classifyText,
    assistantCount, userCount, lastAssistant, lastAssistantId, itemKey, readAssistant,
    streamLen, snapshot,
    // composer / state
    getEditor, editorText, chatIsEmpty, isFreshChat, composerFrame, barAnchor, coverTarget,
    coverMaxH: 260,
    setInputLock, typeAndSend, stopGeneration,
    isGenerating, isBusyNow, isHardGenerating,
    enforceComposer, ensureComposerReady,
    turnHalted, findContinueBtn, clickContinueBtn,
    scanError, isTooLongMsg, isBusyMsg,
    // actions
    attachImages, clearAttachments, openNewChat, conversationKey,
    installSendHooks, findToolBlockSpot,
    promptExtra: PROMPT_EXTRA,
  };
})();
