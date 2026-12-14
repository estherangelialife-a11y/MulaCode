// SPDX-License-Identifier: GPL-3.0-or-later
// SPDX-FileCopyrightText: Copyright (c) 2026 MulaCode
// providers/claude.js - Claude.ai provider.
// Exports the same ZSProvider interface as providers/deepseek.js.
// DOM contract captured from claude.ai: Tiptap/ProseMirror #box composer,
// [data-testid="chat-input-send"], [data-testid="transcript-list"],
// article[data-transcript-row="true"], [data-perf-row="human|assistant"],
// [data-testid="user-message"], [data-testid="assistant-message"],
// [data-is-streaming="true"], [data-testid="response-status-announcer"].
// eslint-disable-next-line no-unused-vars
const ZSProvider = (() => {
  "use strict";

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let diag = () => {};

  const S = {
    turn: 'article[data-transcript-row="true"]',
    userItem: 'article[data-perf-row="human"]',
    assistantItem: 'article[data-perf-row="assistant"]',
    userMessage: '[data-testid="user-message"]',
    assistantMessage: '[data-testid="assistant-message"]',
    reply: ".standard-markdown",
    prose: '[data-cds="Prose"]',
    editor: '#box, [data-testid="chat-input"]',
    sendBtn: '[data-testid="chat-input-send"], button[type="submit"][aria-label="Send message"]',
    stopBtn:
      'button[aria-label*="Stop" i], button[data-testid*="stop" i], button[class*="stop" i]',
    transcript: '[data-testid="transcript-list"]',
    form: 'form[data-composer-card-holder="true"], form',
    composer: 'fieldset[data-cds="ChatComposer"], [data-perf-region="composer"]',
    responseStatus: '[data-testid="response-status-announcer"]',
    errorSurfaces:
      '[role="alert"], [data-testid="failed-send-status-region"], [data-testid="hub-turn-failure-announcer"], [class*="error-message"], [class*="toast"]',
  };

  const CMD_SHAPE = /"(?:command|tool)"\s*:\s*"|###\s*lua|###mcp_tool###/i;
  const BLOCK_TAGS = /^(?:P|DIV|PRE|LI|UL|OL|BLOCKQUOTE|H[1-6]|TABLE|TR|SECTION|ARTICLE|HR|CODE)$/;
  const RE = {
    contextLimit:
      /conversation.{0,30}(too long|length|limit|exceed)|context.{0,20}(limit|exceeded|window)|maximum.{0,20}(context|length)|too many tokens|reached.{0,20}(limit|capacity)/i,
    tooLong: /conversation .{0,20}(too long|getting too long)|context .{0,15}(length|window)/i,
    busy: /something went wrong|try again later|rate.?limit|too many requests|server.{0,20}(busy|overloaded)|please try again/i,
    continueBtn: /^(continue|continue generating)$/i,
  };

  const timings = {
    GEN_IDLE_MS: 1500,
    REASON_IDLE_MS: 12000,
    WARMUP_MS: 45000,
    REASON_NOREPLY_MS: 90000,
    STABLE_MS: 9000,
    RESPONSE_TIMEOUT_MS: 300000,
  };

  // ── Turn classification ───────────────────────────────────────────────────
  const isUserItem = (item) =>
    !!item && item.matches && (item.matches(S.userItem) || !!item.querySelector(S.userMessage));
  const isAssistantItem = (item) =>
    !!item && item.matches && (item.matches(S.assistantItem) || !!item.querySelector(S.assistantMessage));

  function bodyOf(item) {
    if (!item) return null;
    if (isAssistantItem(item)) return item.querySelector(S.assistantMessage) || item;
    if (isUserItem(item)) return item.querySelector(S.userMessage) || item;
    return item;
  }

  function replyRoot(item) {
    const body = bodyOf(item);
    if (!body || !isAssistantItem(item)) return body;
    return body.querySelector(S.reply) || body.querySelector(S.prose) || body;
  }

  function preText(pre) {
    const code = pre.querySelector("code") || pre;
    return code.textContent || "";
  }

  // Claude renders Markdown; fenced commands must retain real newlines.
  // Skip chips, hidden source, controls, screen-reader labels, and chrome.
  function textWithout(root, excludeSel) {
    if (!root) return "";
    const alwaysSkip =
      ".zs-chip,.sr-only,[aria-hidden='true'],button,svg,script,style,time";
    const skip = alwaysSkip + (excludeSel ? "," + excludeSel : "");
    let t = "";

    function breakLine() { if (t && !t.endsWith("\n")) t += "\n"; }

    function walk(n) {
      if (n.nodeType === 3) { t += n.nodeValue; return; }
      if (n.nodeType !== 1) return;
      if (n.matches && n.matches(skip)) return;
      if (n.tagName === "BR") { t += "\n"; return; }
      if (n.tagName === "PRE") { breakLine(); t += preText(n); breakLine(); return; }
      const isBlock = BLOCK_TAGS.test(n.tagName);
      if (isBlock) breakLine();
      for (const c of n.childNodes) walk(c);
      if (isBlock) breakLine();
    }

    walk(root);
    return t;
  }

  function itemText(item) {
    if (!item) return "";
    if (isAssistantItem(item)) return textWithout(replyRoot(item), ".zs-chip");
    if (isUserItem(item)) return textWithout(bodyOf(item), ".zs-chip");
    return textWithout(item, ".zs-chip");
  }

  function classifyText(item, excludeSel) {
    if (!item) return "";
    const extra = [".zs-chip", excludeSel].filter(Boolean).join(",");
    if (isAssistantItem(item)) return textWithout(replyRoot(item), extra);
    return textWithout(bodyOf(item) || item, extra);
  }

  // ── DOM primitives ────────────────────────────────────────────────────────
  const allItems = () => [...document.querySelectorAll(S.turn)].filter((x) => !x.closest("#zs-root"));
  const assistantItems = () => allItems().filter(isAssistantItem);
  const userItems = () => allItems().filter(isUserItem);
  const assistantCount = () => assistantItems().length;
  const userCount = () => userItems().length;
  const lastAssistant = () => { const a = assistantItems(); return a.length ? a[a.length - 1] : null; };

  function getEditor() {
    for (const e of document.querySelectorAll(S.editor)) {
      if (!e.closest("#zs-root")) return e;
    }
    return null;
  }

  const editorText = () => {
    const e = getEditor();
    if (!e) return "";
    if (e.getAttribute("data-doc-empty") === "true") return "";
    return e.innerText || e.textContent || "";
  };

  const chatIsEmpty = () => allItems().length === 0;
  const isFreshChat = () =>
    chatIsEmpty() && (location.pathname === "/new" || location.pathname === "/") && !!getEditor();

  const _idMap = new WeakMap();
  let _idSeq = 0;
  function itemKey(item) {
    if (!item) return null;
    const explicit =
      item.getAttribute("data-of") ||
      item.getAttribute("data-message-id") ||
      item.getAttribute("data-turn-key") ||
      (item.querySelector(S.assistantMessage) && item.querySelector(S.assistantMessage).getAttribute("data-turn-key")) ||
      item.getAttribute("data-index");
    if (explicit) return explicit;
    let id = _idMap.get(item);
    if (!id) { id = ++_idSeq; _idMap.set(item, id); }
    return id;
  }
  const lastAssistantId = () => itemKey(lastAssistant());

  function composerFrame() {
    const ed = getEditor();
    return ed ? ed.closest("form") || ed.parentElement : null;
  }

  function barMount() {
    const ed = getEditor();
    if (!ed) return null;
    const form = ed.closest("form");
    if (form && form.parentElement) {
      return { parent: form.parentElement, before: form, inside: false };
    }
    return { parent: ed.parentElement, before: ed, inside: false };
  }

  function coverTarget() { return getEditor(); }

  // ── Input lock ────────────────────────────────────────────────────────────
  let _locked = false;
  function applyLock() {
    const ed = getEditor();
    if (ed) ed.setAttribute("contenteditable", _locked ? "false" : "true");
  }
  function setInputLock(on) { _locked = !!on; applyLock(); }

  // ── Sending ───────────────────────────────────────────────────────────────
  function selectAll(ed) {
    ed.focus();
    const sel = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(ed);
    sel.removeAllRanges();
    sel.addRange(range);
  }

  async function insertText(ed, text) {
    selectAll(ed);
    const lines = String(text || "").split("\n");
    for (let i = 0; i < lines.length; i++) {
      if (lines[i]) document.execCommand("insertText", false, lines[i]);
      if (i < lines.length - 1) document.execCommand("insertLineBreak");
      if (i && i % 25 === 0) await sleep(0);
    }
  }

  function visible(el) { return !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length)); }
  function sendButton() {
    for (const b of document.querySelectorAll(S.sendBtn)) {
      if (!visible(b) || b.disabled || b.getAttribute("aria-disabled") === "true") continue;
      return b;
    }
    return null;
  }
  function stopButton() {
    for (const b of document.querySelectorAll(S.stopBtn)) {
      if (!visible(b)) continue;
      const testid = (b.getAttribute("data-testid") || "").toLowerCase();
      const label = (b.getAttribute("aria-label") || "").toLowerCase();
      const cls = [...b.classList].join(" ").toLowerCase();
      // Native stop can occupy the send slot; exclude unrelated stop controls.
      if (testid.includes("stop") || label.includes("stop") || cls.includes("stop")) return b;
    }
    return null;
  }

  async function waitFor(pred, timeout) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      if (pred()) return true;
      await sleep(120);
    }
    return false;
  }

  async function typeAndSend(text /*, images */) {
    const ed = getEditor();
    if (!ed) throw new Error("Claude input box not found");
    const relock = _locked;
    if (relock) ed.setAttribute("contenteditable", "true");
    try {
      await insertText(ed, text);
      await waitFor(() => !!sendButton(), 3000);
      const btn = sendButton();
      if (btn) { try { btn.click(); return; } catch {} }
      // Fallback only if no enabled submit control appeared. Use Enter, not a
      // synthetic line break; Claude uses Enter to submit and Shift+Enter for newline.
      const o = { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true };
      ed.dispatchEvent(new KeyboardEvent("keydown", o));
      ed.dispatchEvent(new KeyboardEvent("keyup", o));
    } finally {
      if (relock) { const e2 = getEditor(); if (e2) e2.setAttribute("contenteditable", "false"); }
    }
  }

  function stopGeneration() { const b = stopButton(); if (b) { try { b.click(); } catch {} } }

  // ── Streaming / state ─────────────────────────────────────────────────────
  function streamText(item) { const b = bodyOf(item); return b ? textWithout(b, ".zs-chip") : ""; }
  const streamLen = (item) => streamText(item === undefined ? lastAssistant() : item).length;
  let _streamMax = -1, _streamAt = 0, _streamItem = null;
  function sampleStream() {
    const item = lastAssistant();
    const len = streamText(item).length;
    const now = Date.now();
    if (item !== _streamItem || len < _streamMax - 400) { _streamItem = item; _streamMax = len; _streamAt = now; return; }
    if (len > _streamMax) { _streamMax = len; _streamAt = now; }
  }
  const grewWithin = (ms) => _streamMax > 1 && Date.now() - _streamAt < ms;
  function transcriptBusy() { const t = document.querySelector(S.transcript); return !!t && t.getAttribute("aria-busy") === "true"; }
  function perTurnStreaming() { return !!document.querySelector(S.assistantMessage + '[data-is-streaming="true"]'); }
  function statusSaysFinished() { const s = document.querySelector(S.responseStatus); return !!s && /finished.*response/i.test(s.innerText || s.textContent || ""); }
  function genActive() {
    sampleStream();
    if (transcriptBusy() || perTurnStreaming() || stopButton()) return true;
    return !statusSaysFinished() && grewWithin(timings.GEN_IDLE_MS);
  }
  const isGenerating = genActive;
  const isBusyNow = genActive;
  const isHardGenerating = () => transcriptBusy() || perTurnStreaming() || !!stopButton();

  function snapshot() {
    try { const len = streamText(lastAssistant()).length; return { th: 0, rp: len }; } catch { return {}; }
  }
  function readAssistant() {
    const item = lastAssistant();
    if (!item) return { present: false, reply: "", thinking: "", item: null };
    return { present: true, reply: itemText(item).trim(), thinking: "", item };
  }

  // No reliable Claude stop marker observed; don't invent one.
  const turnHalted = () => false;
  function findContinueBtn() {
    for (const b of document.querySelectorAll("button")) {
      if (!visible(b)) continue;
      if (RE.continueBtn.test((b.innerText || b.textContent || "").trim())) return b;
    }
    return null;
  }
  function clickContinueBtn() { const b = findContinueBtn(); if (!b) return false; try { b.click(); return true; } catch { return false; } }

  // ── Composer readiness / errors ───────────────────────────────────────────
  function enforceComposer() { if (_locked) applyLock(); return { ready: true }; }
  async function ensureComposerReady(reason) { diag("mode_ready", { reason, provider: "claude", ready: !!getEditor() }); return { ready: !!getEditor() }; }
  const modeWarning = () => "";
  const captchaPresent = () => false;
  function overlayBlocking() {
    for (const d of document.querySelectorAll('[role="dialog"]')) {
      if (d.closest("#zs-root")) continue;
      const r = d.getBoundingClientRect();
      if (r.width > 40 && r.height > 40 && r.top < innerHeight && r.bottom > 0) return true;
    }
    return false;
  }
  function scanError() {
    try {
      const transcript = document.querySelector(S.transcript);
      for (const el of document.querySelectorAll(S.errorSurfaces)) {
        if (!visible(el) || el.closest("#zs-root")) continue;
        if (transcript && transcript.contains(el)) continue;
        const t = (el.innerText || el.textContent || "").trim();
        if (t.length > 4 && t.length < 600 && (RE.contextLimit.test(t) || RE.busy.test(t))) return t.slice(0, 240);
      }
    } catch {}
    if (!getEditor()) return "The input box disappeared (session ended?).";
    return null;
  }
  const isTooLongMsg = (text) => RE.tooLong.test(text || "");
  const isBusyMsg = (text) => RE.busy.test(text || "");

  // ── Native attachments: not wired; keep Claude support text-only. ──────────
  async function attachImages() { return false; }
  function clearAttachments() {}
  async function openNewChat() {
    const a = document.querySelector('a[data-action="new"][href="/new"], a[href="/new"]');
    if (a) { try { a.click(); return; } catch {} }
    location.href = "https://claude.ai/new";
  }

  const conversationKey = () => {
    if (location.pathname === "/new" || location.pathname === "/") return "";
    const holder = document.querySelector('[data-testid="chat-column"]');
    return (holder && holder.getAttribute("data-conv-id")) || location.pathname || "";
  };

  // ── User-send interception ────────────────────────────────────────────────
  function installSendHooks(handlers) {
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" || e.shiftKey || e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
      const ed = getEditor();
      if (!ed || !ed.contains(e.target)) return;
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
      const btn = e.target && e.target.closest && e.target.closest("button");
      if (!btn) return;
      if (stopButton() === btn || (btn.getAttribute("data-testid") || "").includes("stop")) { handlers.onNativeStop(); return; }
      const isSend = btn.matches(S.sendBtn) || !!btn.querySelector("[data-testid='chat-input-send']");
      if (!isSend) return;
      if (btn.disabled || btn.getAttribute("aria-disabled") === "true") return;
      if (handlers.isBlocked()) return;
      if (!handlers.isStarted()) {
        if (!chatIsEmpty()) return;
        handlers.onBlockedAttempt();
        return;
      }
      handlers.onUserMessage(assistantCount());
    }, true);
  }

  // ── Tool-block camouflage ─────────────────────────────────────────────────
  function findToolBlockSpot(item /*, chip */) {
    const b = bodyOf(item);
    if (!b) return null;
    let hidAny = null;

    // Claude renders fenced commands as atomic <pre><code> blocks.
    b.querySelectorAll("pre").forEach((pre) => {
      if (pre.closest(".zs-chip")) return;
      if (CMD_SHAPE.test(pre.textContent || "")) {
        pre.classList.add("zs-tool-hide");
        hidAny = hidAny || { parent: pre.parentElement, ref: pre };
      }
    });

    // Some Claude replies leave commands unfenced; hide topmost matching blocks.
    b.querySelectorAll("p, div").forEach((el) => {
      if (el.closest(".zs-chip, .zs-tool-hide, pre")) return;
      if (el.querySelector("pre")) return;
      const raw = (el.textContent || "").trim();
      const t0 = raw.replace(/^json\s*/i, "");
      const startsAsCmd = /^\{\s*"(?:command|tool)"\s*:/.test(t0) || /^###\s*(?:lua|mcp_tool)/i.test(t0);
      if ((startsAsCmd || raw.length < 600) && CMD_SHAPE.test(raw) && /^[{#]/.test(t0)) {
        el.classList.add("zs-tool-hide");
        hidAny = hidAny || { parent: el.parentElement, ref: el };
      }
    });

    return hidAny;
  }

  return {
    id: "claude",
    displayName: "Claude",
    supportsVision: false,
    timings,
    chipAtItemLevel: true,
    chipAppend: true,
    reliableCounts: false,
    init({ diag: d } = {}) { if (d) diag = d; },
    // turns
    allItems, isUserItem, isAssistantItem, itemText, classifyText,
    assistantCount, userCount, lastAssistant, lastAssistantId, itemKey, readAssistant,
    streamLen, snapshot,
    // composer / state
    getEditor, editorText, chatIsEmpty, isFreshChat, composerFrame, barMount,
    coverTarget,
    setInputLock, typeAndSend, stopGeneration,
    isGenerating, isBusyNow, isHardGenerating,
    enforceComposer, ensureComposerReady, modeWarning, captchaPresent, overlayBlocking,
    turnHalted, findContinueBtn, clickContinueBtn,
    scanError, isTooLongMsg, isBusyMsg,
    // actions
    attachImages, clearAttachments, openNewChat, conversationKey, installSendHooks, findToolBlockSpot,
  };
})();
