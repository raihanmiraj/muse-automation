function formatTime(ts) {
  if (!ts) return "never";
  return new Date(ts).toLocaleTimeString();
}

function num(id, fallback) {
  const n = Number(document.getElementById(id).value);
  return Number.isFinite(n) ? n : fallback;
}

function setModeVisibility(modeId, prefix) {
  const mode = document.getElementById(modeId).value;
  document.querySelectorAll(`.${prefix}-fields.fixed-only`).forEach((el) => {
    el.classList.toggle("hidden", mode !== "fixed");
  });
  document.querySelectorAll(`.${prefix}-fields.random-only`).forEach((el) => {
    el.classList.toggle("hidden", mode !== "random");
  });
}

function syncModeUi() {
  setModeVisibility("intervalMode", "interval");
  setModeVisibility("pollMode", "poll");
  setModeVisibility("cooldownMode", "cooldown");
}

async function loadStatus() {
  const statusEl = document.getElementById("status");
  try {
    const res = await chrome.runtime.sendMessage({ type: "GET_STATUS" });
    const s = res.settings || {};
    const local = res.local || {};

    document.getElementById("enabled").checked = !!s.enabled;
    document.getElementById("doLike").checked = s.doLike !== false;
    document.getElementById("doComment").checked = s.doComment !== false;
    document.getElementById("extraNotes").value = s.extraNotes || "";

    document.getElementById("intervalMode").value = s.intervalMode || "fixed";
    document.getElementById("intervalMinutes").value = s.intervalMinutes ?? 10;
    document.getElementById("intervalMinMinutes").value = s.intervalMinMinutes ?? 8;
    document.getElementById("intervalMaxMinutes").value = s.intervalMaxMinutes ?? 12;

    document.getElementById("pollMode").value = s.pollMode || "fixed";
    document.getElementById("pollSeconds").value = s.pollSeconds ?? 30;
    document.getElementById("pollMinSeconds").value = s.pollMinSeconds ?? 20;
    document.getElementById("pollMaxSeconds").value = s.pollMaxSeconds ?? 45;

    document.getElementById("cooldownMode").value = s.cooldownMode || "fixed";
    document.getElementById("cooldownSeconds").value = s.cooldownSeconds ?? 5;
    document.getElementById("cooldownMinSeconds").value = s.cooldownMinSeconds ?? 3;
    document.getElementById("cooldownMaxSeconds").value = s.cooldownMaxSeconds ?? 8;

    document.getElementById("preferAlwaysAllow").checked = s.preferAlwaysAllow !== false;
    document.getElementById("sendChatApprove").checked = s.sendChatApprove !== false;

    syncModeUi();

    const nextDelay = local.nextDelayMinutes != null ? `${local.nextDelayMinutes} min` : "—";
    const chat = local.lastChatApprove ? `approve sent` : local.lastChatReason || "no approve";
    statusEl.textContent = `Last: ${formatTime(local.lastRunAt)} · Next ~${nextDelay} · tabs ${local.lastRunTabs ?? 0} · ${chat}`;
  } catch (err) {
    statusEl.textContent = `Status error: ${err?.message || err}`;
  }
}

async function saveFromUi() {
  let intervalMin = num("intervalMinMinutes", 8);
  let intervalMax = num("intervalMaxMinutes", 12);
  if (intervalMax < intervalMin) [intervalMin, intervalMax] = [intervalMax, intervalMin];

  let pollMin = num("pollMinSeconds", 20);
  let pollMax = num("pollMaxSeconds", 45);
  if (pollMax < pollMin) [pollMin, pollMax] = [pollMax, pollMin];

  let cooldownMin = num("cooldownMinSeconds", 3);
  let cooldownMax = num("cooldownMaxSeconds", 8);
  if (cooldownMax < cooldownMin) [cooldownMin, cooldownMax] = [cooldownMax, cooldownMin];

  await chrome.storage.sync.set({
    enabled: document.getElementById("enabled").checked,
    doLike: document.getElementById("doLike").checked,
    doComment: document.getElementById("doComment").checked,
    extraNotes: document.getElementById("extraNotes").value.trim(),
    intervalMode: document.getElementById("intervalMode").value,
    intervalMinutes: Math.max(0.1, num("intervalMinutes", 10)),
    intervalMinMinutes: Math.max(0.1, intervalMin),
    intervalMaxMinutes: Math.max(0.1, intervalMax),
    pollMode: document.getElementById("pollMode").value,
    pollSeconds: Math.max(1, num("pollSeconds", 30)),
    pollMinSeconds: Math.max(1, pollMin),
    pollMaxSeconds: Math.max(1, pollMax),
    cooldownMode: document.getElementById("cooldownMode").value,
    cooldownSeconds: Math.max(1, num("cooldownSeconds", 5)),
    cooldownMinSeconds: Math.max(1, cooldownMin),
    cooldownMaxSeconds: Math.max(1, cooldownMax),
    preferAlwaysAllow: document.getElementById("preferAlwaysAllow").checked,
    sendChatApprove: document.getElementById("sendChatApprove").checked,
  });
  await loadStatus();
}

[
  "enabled",
  "doLike",
  "doComment",
  "intervalMode",
  "pollMode",
  "cooldownMode",
  "preferAlwaysAllow",
  "sendChatApprove",
].forEach((id) => {
  document.getElementById(id).addEventListener("change", async () => {
    syncModeUi();
    await saveFromUi();
  });
});

document.getElementById("extraNotes").addEventListener("change", saveFromUi);

[
  "intervalMinutes",
  "intervalMinMinutes",
  "intervalMaxMinutes",
  "pollSeconds",
  "pollMinSeconds",
  "pollMaxSeconds",
  "cooldownSeconds",
  "cooldownMinSeconds",
  "cooldownMaxSeconds",
].forEach((id) => {
  document.getElementById(id).addEventListener("change", saveFromUi);
});

document.getElementById("runNow").addEventListener("click", async () => {
  const statusEl = document.getElementById("status");
  statusEl.textContent = "Running…";
  await saveFromUi();
  const res = await chrome.runtime.sendMessage({ type: "RUN_NOW" });
  statusEl.textContent = res?.ok
    ? `Ran: ${res.notified}/${res.targets || 0} frames · approve=${res.chatApprove || 0}. Keep Muse chat open.`
    : `Skipped: ${res?.reason || "unknown"}`;
  setTimeout(loadStatus, 500);
});

document.getElementById("sendToMuse").addEventListener("click", async () => {
  const statusEl = document.getElementById("status");
  if (!document.getElementById("doLike").checked && !document.getElementById("doComment").checked) {
    statusEl.textContent = "Pick Like and/or Comment first.";
    return;
  }
  statusEl.textContent = "Sending instructions to Muse…";
  await saveFromUi();
  const res = await chrome.runtime.sendMessage({ type: "BUILD_AND_SEND_ENGAGEMENT" });
  statusEl.textContent = res?.ok
    ? "Sent to Muse. Leave the Muse tab open — approvals will run automatically."
    : `Could not send: ${res?.reason || "unknown"}. Open Muse chat and try again.`;
});

document.getElementById("openSetup").addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "OPEN_SETUP" });
});

loadStatus().then(async () => {
  try {
    const { setupCompleted } = await chrome.storage.sync.get({ setupCompleted: false });
    if (!setupCompleted) {
      document.getElementById("status").textContent =
        "First-time setup recommended — open the setup guide below.";
    }
  } catch {
    // ignore
  }
});
