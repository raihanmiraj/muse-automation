const ALARM_NAME = "muse-auto-approve";
const MUSE_HOST_RE = /(^|\.)muse\.ai$/i;

const DEFAULTS = {
  enabled: true,
  preferAlwaysAllow: true,
  sendChatApprove: true,
  setupCompleted: false,
  doLike: true,
  doComment: true,
  extraNotes: "",

  intervalMode: "fixed",
  intervalMinutes: 10,
  intervalMinMinutes: 8,
  intervalMaxMinutes: 12,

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
  return chrome.storage.sync.get(DEFAULTS);
}

function nextIntervalMinutes(settings) {
  if (settings.intervalMode === "random") {
    const min = clampNumber(settings.intervalMinMinutes, 0.1, 8);
    const max = clampNumber(settings.intervalMaxMinutes, min, 12);
    return randomBetween(min, max);
  }
  return clampNumber(settings.intervalMinutes, 0.1, 10);
}

function isMuseUrl(url) {
  if (!url) return false;
  try {
    const host = new URL(url).hostname;
    return MUSE_HOST_RE.test(host);
  } catch {
    return /muse\.ai/i.test(url);
  }
}

async function scheduleNextAlarm(runSoon = false) {
  const settings = await getSettings();
  await chrome.alarms.clear(ALARM_NAME);

  if (!settings.enabled) {
    await chrome.storage.local.set({ nextRunAt: null, nextDelayMinutes: null });
    return;
  }

  const delayMinutes = runSoon ? 0.05 : nextIntervalMinutes(settings);
  chrome.alarms.create(ALARM_NAME, { delayInMinutes: delayMinutes });

  await chrome.storage.local.set({
    nextRunAt: Date.now() + delayMinutes * 60 * 1000,
    nextDelayMinutes: Number(delayMinutes.toFixed(2)),
  });
}

async function ensureAlarm() {
  await scheduleNextAlarm(true);
}

async function collectMuseTargets() {
  const tabs = await chrome.tabs.query({});
  const targets = [];

  for (const tab of tabs) {
    if (!tab.id) continue;

    // Direct muse.ai tab.
    if (isMuseUrl(tab.url)) {
      targets.push({ tabId: tab.id, frameId: 0, url: tab.url });
    }

    // Muse chat often lives in a side-panel iframe inside another tab.
    try {
      const frames = await chrome.webNavigation.getAllFrames({ tabId: tab.id });
      for (const frame of frames || []) {
        if (!isMuseUrl(frame.url)) continue;
        targets.push({ tabId: tab.id, frameId: frame.frameId, url: frame.url });
      }
    } catch {
      // Restricted pages (chrome://, Web Store, etc.)
    }
  }

  // De-dupe tabId+frameId
  const seen = new Set();
  return targets.filter((t) => {
    const key = `${t.tabId}:${t.frameId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function pingTarget(target, payload) {
  try {
    return await chrome.tabs.sendMessage(target.tabId, payload, { frameId: target.frameId });
  } catch {
    // Inject into that frame and retry.
    try {
      await chrome.scripting.executeScript({
        target: { tabId: target.tabId, frameIds: [target.frameId] },
        files: ["content.js"],
      });
      return await chrome.tabs.sendMessage(target.tabId, payload, { frameId: target.frameId });
    } catch {
      return null;
    }
  }
}

async function runOnMuseTabs() {
  const { enabled } = await getSettings();
  if (!enabled) return { ok: false, reason: "disabled", notified: 0, chatApprove: 0 };

  const targets = await collectMuseTargets();
  let notified = 0;
  let chatApprove = 0;
  let clicked = 0;
  const details = [];

  for (const target of targets) {
    const res = await pingTarget(target, {
      type: "RUN_AUTO_APPROVE",
      source: "main-check",
      forceChatApprove: true,
    });
    if (!res) continue;
    notified += 1;
    chatApprove += res.chatApprove || 0;
    clicked += (res.clicked || 0) + (res.reviewed || 0);
    details.push({
      url: target.url,
      frameId: target.frameId,
      ...res,
    });
  }

  await chrome.storage.local.set({
    lastRunAt: Date.now(),
    lastRunTabs: notified,
    lastClickCount: clicked + chatApprove,
    lastChatApprove: chatApprove,
    lastRunDetails: details.slice(0, 8),
  });

  return { ok: true, notified, chatApprove, clicked, targets: targets.length };
}

function openSetupGuide() {
  const url = chrome.runtime.getURL("setup.html");
  chrome.tabs.create({ url, active: true });
}

async function openMuseTab() {
  const tabs = await chrome.tabs.query({});
  const existing = tabs.find((t) => isMuseUrl(t.url));
  if (existing?.id) {
    await chrome.tabs.update(existing.id, { active: true });
    if (existing.windowId) {
      await chrome.windows.update(existing.windowId, { focused: true });
    }
    return existing;
  }
  return chrome.tabs.create({ url: "https://muse.ai/", active: true });
}

async function checkFacebookLogin() {
  try {
    const cookie =
      (await chrome.cookies.get({ url: "https://www.facebook.com", name: "c_user" })) ||
      (await chrome.cookies.get({ url: "https://facebook.com", name: "c_user" }));
    return { loggedIn: !!cookie?.value };
  } catch (err) {
    return { loggedIn: false, error: String(err?.message || err) };
  }
}

async function sendMusePrompt(prompt, { openIfMissing = true } = {}) {
  const text = String(prompt || "").trim();
  if (!text) return { ok: false, reason: "empty-prompt" };

  let targets = await collectMuseTargets();
  if (!targets.length && openIfMissing) {
    await openMuseTab();
  }

  // Muse chat / side panel can take a few seconds to mount.
  for (let attempt = 0; attempt < 6; attempt += 1) {
    targets = await collectMuseTargets();
    if (!targets.length) {
      await new Promise((r) => setTimeout(r, 1000));
      continue;
    }

    targets.sort((a, b) => a.frameId - b.frameId);

    for (const target of targets) {
      const res = await pingTarget(target, {
        type: "SEND_CHAT_MESSAGE",
        text,
      });
      if (res?.sent) {
        await chrome.storage.local.set({
          lastPromptAt: Date.now(),
          lastPromptPreview: text.slice(0, 240),
        });
        return { ok: true, url: target.url, frameId: target.frameId };
      }
    }

    await new Promise((r) => setTimeout(r, 1000));
  }

  return {
    ok: false,
    reason: targets.length ? "send-failed" : "no-muse-tab",
    targets: targets.length,
  };
}

chrome.runtime.onInstalled.addListener(async (details) => {
  await ensureAlarm();
  if (details.reason === "install") {
    openSetupGuide();
  }
});

chrome.runtime.onStartup.addListener(async () => {
  await ensureAlarm();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "sync") return;
  const timingKeys = [
    "enabled",
    "intervalMode",
    "intervalMinutes",
    "intervalMinMinutes",
    "intervalMaxMinutes",
  ];
  if (timingKeys.some((k) => k in changes)) {
    ensureAlarm();
  }
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== ALARM_NAME) return;
  await runOnMuseTabs();
  await scheduleNextAlarm(false);
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "RUN_NOW") {
    runOnMuseTabs()
      .then(async (res) => {
        await scheduleNextAlarm(false);
        return res;
      })
      .then(sendResponse);
    return true;
  }
  if (message?.type === "GET_STATUS") {
    Promise.all([
      getSettings(),
      chrome.storage.local.get([
        "lastRunAt",
        "lastRunTabs",
        "lastClickCount",
        "lastChatApprove",
        "lastChatReason",
        "lastRunDetails",
        "nextRunAt",
        "nextDelayMinutes",
        "lastPromptAt",
        "lastPromptPreview",
      ]),
    ]).then(([settings, local]) => {
      sendResponse({ settings, local });
    });
    return true;
  }
  if (message?.type === "CHECK_FACEBOOK") {
    checkFacebookLogin().then(sendResponse);
    return true;
  }
  if (message?.type === "OPEN_MUSE") {
    openMuseTab().then((tab) => sendResponse({ ok: true, tabId: tab?.id }));
    return true;
  }
  if (message?.type === "OPEN_SETUP") {
    openSetupGuide();
    sendResponse({ ok: true });
    return false;
  }
  if (message?.type === "SEND_MUSE_PROMPT") {
    sendMusePrompt(message.prompt, { openIfMissing: message.openIfMissing !== false }).then(
      sendResponse
    );
    return true;
  }
  if (message?.type === "BUILD_AND_SEND_ENGAGEMENT") {
    getSettings()
      .then(async (settings) => {
        const doLike = settings.doLike !== false;
        const doComment = settings.doComment !== false;
        const actions = [];
        if (doLike) actions.push("like");
        if (doComment) actions.push("leave a short natural comment");
        if (!actions.length) return { ok: false, reason: "no-actions" };

        const actionText =
          actions.length === 1 ? actions[0] : `${actions[0]} and ${actions[1]}`;
        const lines = [
          "Please open Facebook News Feed.",
          "Scroll slowly and look at posts one by one.",
          `For each suitable post, ${actionText}.`,
          "Work carefully and ask for approval before each action.",
          "Keep going until I say stop.",
        ];
        const notes = String(settings.extraNotes || "").trim();
        if (notes) lines.push(`Extra notes: ${notes}`);

        await chrome.storage.sync.set({ enabled: true });
        return sendMusePrompt(lines.join("\n"), { openIfMissing: true });
      })
      .then(sendResponse);
    return true;
  }
  return false;
});
