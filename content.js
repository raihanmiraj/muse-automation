(() => {
  if (window.__museAutoApproveLoaded) return;
  window.__museAutoApproveLoaded = true;

  const recentClicks = new Map();
  let pollTimer = null;
  let debounceTimer = null;
  let cachedSettings = null;
  let lastChatApproveKey = "";
  let lastChatApproveAt = 0;

  const SETTINGS_DEFAULTS = {
    enabled: true,
    preferAlwaysAllow: true,
    sendChatApprove: true,
    pollMode: "fixed",
    pollSeconds: 30,
    pollMinSeconds: 20,
    pollMaxSeconds: 45,
    cooldownMode: "fixed",
    cooldownSeconds: 5,
    cooldownMinSeconds: 3,
    cooldownMaxSeconds: 8,
  };

  function clampNumber(value, min, fallback) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, n);
  }

  function randomBetween(min, max) {
    const a = Math.min(min, max);
    const b = Math.max(min, max);
    return a + Math.random() * (b - a);
  }

  async function getSettings() {
    cachedSettings = await chrome.storage.sync.get(SETTINGS_DEFAULTS);
    return cachedSettings;
  }

  function nextPollMs(settings) {
    if (settings.pollMode === "random") {
      const min = clampNumber(settings.pollMinSeconds, 1, 20);
      const max = clampNumber(settings.pollMaxSeconds, min, 45);
      return randomBetween(min, max) * 1000;
    }
    return clampNumber(settings.pollSeconds, 1, 30) * 1000;
  }

  function nextCooldownMs(settings) {
    if (settings.cooldownMode === "random") {
      const min = clampNumber(settings.cooldownMinSeconds, 1, 3);
      const max = clampNumber(settings.cooldownMaxSeconds, min, 8);
      return randomBetween(min, max) * 1000;
    }
    return clampNumber(settings.cooldownSeconds, 1, 5) * 1000;
  }

  function schedulePoll(settings) {
    if (pollTimer) clearTimeout(pollTimer);
    if (!settings?.enabled) return;
    const wait = nextPollMs(settings);
    pollTimer = setTimeout(async () => {
      await runAutoApprove({ source: "page-poll" });
      const latest = cachedSettings || (await getSettings());
      schedulePoll(latest);
    }, wait);
  }

  const ALLOW_LABELS = [
    /^always allow$/i,
    /^always allow for this (conversation|task|site)$/i,
    /^allow for this (conversation|task|site)$/i,
    /^allow once$/i,
    /^allow$/i,
    /^send$/i,
    /^approve$/i,
  ];

  const DENY_LABELS = [/deny/i, /don.?t send/i, /don.?t allow/i, /cancel/i];

  function normalize(text) {
    return (text || "").replace(/\s+/g, " ").trim();
  }

  function isVisible(el) {
    if (!(el instanceof HTMLElement)) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function buttonLabel(btn) {
    return normalize(btn.innerText || btn.textContent || btn.getAttribute("aria-label") || "");
  }

  function scoreAllowButton(label) {
    const exact = ALLOW_LABELS.findIndex((re) => re.test(label));
    if (exact === -1) return -1;
    return 100 - exact;
  }

  function looksLikeApprovalCard(root) {
    if (root.matches?.('[data-testid="hatch-inline-approval-card"]')) return true;
    if (root.querySelector?.('[data-testid="hatch-inline-approval-card"]')) return true;

    const text = normalize(root.innerText || "").toLowerCase();
    if (!text) return false;

    const hasAllowCue =
      text.includes("allow") ||
      text.includes("approve") ||
      text.includes("permission") ||
      text.includes("needs approval") ||
      text.includes("send this");
    const hasDenyCue = text.includes("deny") || text.includes("don't send") || text.includes("don’t send");
    return hasAllowCue && (hasDenyCue || text.includes("always allow"));
  }

  function findAllowButton(card, preferAlwaysAllow) {
    const buttons = Array.from(card.querySelectorAll("button, [role='button']")).filter(isVisible);
    let best = null;
    let bestScore = -1;

    for (const btn of buttons) {
      const label = buttonLabel(btn);
      if (!label) continue;
      if (DENY_LABELS.some((re) => re.test(label))) continue;

      let score = scoreAllowButton(label);
      if (score < 0) continue;

      if (!preferAlwaysAllow && /^always allow/i.test(label)) {
        score -= 50;
      }

      if (score > bestScore) {
        bestScore = score;
        best = btn;
      }
    }

    return best;
  }

  function clickElement(el, ignoreCooldown = false) {
    const key = `${el.tagName}:${buttonLabel(el)}:${el.outerHTML.slice(0, 120)}`;
    const now = Date.now();
    const last = recentClicks.get(key) || 0;
    const cooldownMs = nextCooldownMs(cachedSettings || SETTINGS_DEFAULTS);
    if (!ignoreCooldown && now - last < cooldownMs) return false;
    recentClicks.set(key, now);

    el.focus?.();
    el.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true }));
    el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    el.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, cancelable: true }));
    el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true }));
    el.click();
    return true;
  }

  function findApprovalCards() {
    const marked = Array.from(document.querySelectorAll('[data-testid="hatch-inline-approval-card"]'));
    if (marked.length) return marked.filter(isVisible);

    const candidates = Array.from(document.querySelectorAll("div, section, article")).filter(isVisible);
    return candidates.filter((el) => {
      if (!looksLikeApprovalCard(el)) return false;
      const buttons = Array.from(el.querySelectorAll("button, [role='button']")).filter(isVisible);
      const labels = buttons.map(buttonLabel);
      const hasAllow = labels.some((l) => scoreAllowButton(l) >= 0);
      const hasDeny = labels.some((l) => DENY_LABELS.some((re) => re.test(l)));
      return hasAllow && hasDeny && el.querySelectorAll('[data-testid="hatch-inline-approval-card"]').length === 0
        ? el.children.length < 40
        : hasAllow;
    });
  }

  function findReviewBanners() {
    const buttons = Array.from(document.querySelectorAll("button, [role='button']")).filter(isVisible);
    return buttons.filter((btn) => /^review$/i.test(buttonLabel(btn)));
  }

  function findMessageInput() {
    const selectors = [
      'textarea[aria-label="Message"]',
      'textarea[name="Message"]',
      'textarea[placeholder*="Message" i]',
      'div[contenteditable="true"][aria-label*="Message" i]',
      '[role="textbox"][aria-label*="Message" i]',
      "textarea",
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el && isVisible(el)) return el;
    }
    return null;
  }

  function setInputText(input, text) {
    input.focus();

    if (input instanceof HTMLTextAreaElement || input instanceof HTMLInputElement) {
      const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
      descriptor?.set?.call(input, text);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
      return;
    }

    // contenteditable / role=textbox
    input.textContent = text;
    input.dispatchEvent(new InputEvent("input", { bubbles: true, data: text, inputType: "insertText" }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function getInputText(input) {
    if (input instanceof HTMLTextAreaElement || input instanceof HTMLInputElement) {
      return normalize(input.value);
    }
    return normalize(input.textContent || input.innerText);
  }

  function findSendButton() {
    const byAria = document.querySelector('button[aria-label*="Send" i]');
    if (byAria && isVisible(byAria)) return byAria;

    const buttons = Array.from(document.querySelectorAll("button, [role='button']")).filter(isVisible);
    return (
      buttons.find((b) => /^send$/i.test(buttonLabel(b))) ||
      buttons.find((b) => /send message/i.test(buttonLabel(b))) ||
      null
    );
  }

  function extractWaitingApproveSnippet(bodyText) {
    const recent = bodyText.slice(-3000);
    const patterns = [
      /approve\s*koro/i,
      /approve\s*korle/i,
      /approve\s*kore/i,
      /ei batch approve/i,
      /needs your approval/i,
      /waiting for (your )?approval/i,
      /approve (to continue|these|this|before|the drafts|and)/i,
      /please approve/i,
      /approve,?\s*(diye|then|and)/i,
    ];

    for (const re of patterns) {
      if (re.test(recent)) {
        const idx = recent.toLowerCase().lastIndexOf("approve");
        return recent.slice(Math.max(0, idx - 80), idx + 120);
      }
    }

    // Draft batch cue without exact "approve koro"
    if (/like\s*\+\s*comment/i.test(recent) && /approve/i.test(recent)) {
      return recent.slice(-200);
    }

    return null;
  }

  function alreadyApprovedRecently(snippet, force) {
    const key = normalize(snippet).slice(0, 160);
    const now = Date.now();
    if (!force && key && key === lastChatApproveKey && now - lastChatApproveAt < 2 * 60 * 1000) {
      return true;
    }
    return false;
  }

  async function maybeSendChatApprove({ force = false } = {}) {
    const bodyText = normalize(document.body?.innerText || "");
    const snippet = extractWaitingApproveSnippet(bodyText);
    if (!snippet) {
      return { sent: 0, reason: "not-waiting" };
    }

    if (alreadyApprovedRecently(snippet, force)) {
      return { sent: 0, reason: "already-sent-recently" };
    }

    // If the latest user bubble is already approve/approved, skip unless forced main-check
    // and Muse still asks again with a new snippet.
    const recent = bodyText.slice(-1200).toLowerCase();
    const userAlreadyApproved =
      /you:\s*approv/i.test(recent) || /\bapproved\b/.test(recent.slice(-200));
    if (userAlreadyApproved && !force) {
      return { sent: 0, reason: "user-already-approved" };
    }

    const input = findMessageInput();
    if (!input) {
      return { sent: 0, reason: "no-input" };
    }

    const existing = getInputText(input);
    // Don't overwrite a longer typed message.
    if (existing && !/^approv/i.test(existing) && existing.length > 12) {
      return { sent: 0, reason: "input-busy" };
    }

    setInputText(input, "approve");
    await new Promise((r) => setTimeout(r, 250));

    const sendBtn = findSendButton();
    let sent = false;
    if (sendBtn) {
      // Ignore cooldown for chat approve send on main-check.
      sent = clickElement(sendBtn, force);
      if (!sent) {
        sendBtn.click();
        sent = true;
      }
    } else {
      input.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          code: "Enter",
          keyCode: 13,
          which: 13,
          bubbles: true,
        })
      );
      input.dispatchEvent(
        new KeyboardEvent("keyup", {
          key: "Enter",
          code: "Enter",
          keyCode: 13,
          which: 13,
          bubbles: true,
        })
      );
      sent = true;
    }

    if (sent) {
      lastChatApproveKey = normalize(snippet).slice(0, 160);
      lastChatApproveAt = Date.now();
      return { sent: 1, reason: "sent" };
    }

    return { sent: 0, reason: "send-failed" };
  }

  async function runAutoApprove(options = {}) {
    const settings = await getSettings();
    const forceChatApprove = !!options.forceChatApprove;

    if (!settings.enabled) {
      return { clicked: 0, reviewed: 0, chatApprove: 0, reason: "disabled" };
    }

    let clicked = 0;
    let reviewed = 0;

    for (const reviewBtn of findReviewBanners()) {
      if (clickElement(reviewBtn)) reviewed += 1;
    }

    if (reviewed) {
      await new Promise((r) => setTimeout(r, 800));
    }

    const cards = findApprovalCards();
    for (const card of cards) {
      const btn = findAllowButton(card, settings.preferAlwaysAllow);
      if (btn && clickElement(btn)) clicked += 1;
    }

    if (!cards.length) {
      const buttons = Array.from(document.querySelectorAll("button, [role='button']")).filter(isVisible);
      for (const btn of buttons) {
        const label = buttonLabel(btn);
        if (scoreAllowButton(label) < 0) continue;
        const parent = btn.closest("div");
        if (!parent || !looksLikeApprovalCard(parent)) continue;
        if (clickElement(btn)) clicked += 1;
      }
    }

    let chatApprove = 0;
    let chatReason = "skipped";
    if (settings.sendChatApprove) {
      const chatRes = await maybeSendChatApprove({ force: forceChatApprove });
      chatApprove = chatRes.sent;
      chatReason = chatRes.reason;
    }

    const total = clicked + reviewed + chatApprove;
    if (total > 0) {
      chrome.storage.local.set({
        lastClickCount: total,
        lastClickAt: Date.now(),
        lastChatApprove: chatApprove,
        lastChatReason: chatReason,
      });
    } else {
      chrome.storage.local.set({ lastChatReason: chatReason });
    }

    return { clicked, reviewed, chatApprove, chatReason, source: options.source || "unknown" };
  }

  async function sendChatMessage(text) {
    const message = String(text || "").trim();
    if (!message) return { sent: 0, reason: "empty" };

    const input = findMessageInput();
    if (!input) return { sent: 0, reason: "no-input" };

    const existing = getInputText(input);
    if (existing && existing.length > 0 && existing !== message) {
      // Prefer not to wipe a draft the user is typing.
      if (existing.length > 2 && !message.startsWith(existing)) {
        return { sent: 0, reason: "input-busy" };
      }
    }

    setInputText(input, message);
    await new Promise((r) => setTimeout(r, 350));

    const sendBtn = findSendButton();
    if (sendBtn) {
      clickElement(sendBtn, true);
      return { sent: 1, reason: "sent-button" };
    }

    input.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        code: "Enter",
        keyCode: 13,
        which: 13,
        bubbles: true,
      })
    );
    input.dispatchEvent(
      new KeyboardEvent("keyup", {
        key: "Enter",
        code: "Enter",
        keyCode: 13,
        which: 13,
        bubbles: true,
      })
    );
    return { sent: 1, reason: "sent-enter" };
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "RUN_AUTO_APPROVE") {
      runAutoApprove({
        source: message.source || "message",
        forceChatApprove: !!message.forceChatApprove,
      }).then(sendResponse);
      return true;
    }
    if (message?.type === "SEND_CHAT_MESSAGE") {
      sendChatMessage(message.text).then(sendResponse);
      return true;
    }
    return false;
  });

  const observer = new MutationObserver(() => {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      runAutoApprove({ source: "mutation" });
    }, 400);
  });

  const startObserver = async () => {
    if (!document.body) return;
    const settings = await getSettings();
    observer.observe(document.body, { childList: true, subtree: true });
    await runAutoApprove({ source: "startup" });
    schedulePoll(settings);
  };

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "sync") return;
    getSettings().then((settings) => {
      schedulePoll(settings);
    });
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", startObserver);
  } else {
    startObserver();
  }
})();
