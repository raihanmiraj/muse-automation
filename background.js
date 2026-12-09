const ALARM_NAME = "muse-auto-approve";
const MUSE_HOST_RE = /(^|\.)muse\.ai$/i;

const DEFAULTS = {
  enabled: true,
  preferAlwaysAllow: true,
  sendChatApprove: true,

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

chrome.runtime.onInstalled.addListener(async () => {
  await ensureAlarm();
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
      ]),
    ]).then(([settings, local]) => {
      sendResponse({ settings, local });
    });
    return true;
  }
  return false;
});
