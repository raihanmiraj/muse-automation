function buildMusePrompt({ doLike, doComment, extraNotes }) {
  const actions = [];
  if (doLike) actions.push("like");
  if (doComment) actions.push("leave a short natural comment");

  if (!actions.length) {
    return "Please open Facebook News Feed and wait for further instructions.";
  }

  const actionText =
    actions.length === 1 ? actions[0] : `${actions[0]} and ${actions[1]}`;

  const lines = [
    "Please open Facebook News Feed.",
    "Scroll slowly and look at posts one by one.",
    `For each suitable post, ${actionText}.`,
    "Work carefully and ask for approval before each action.",
    "Keep going until I say stop.",
  ];

  const notes = (extraNotes || "").trim();
  if (notes) lines.push(`Extra notes: ${notes}`);

  return lines.join("\n");
}

function $(id) {
  return document.getElementById(id);
}

let step = 0;
let fbReady = false;

function setStep(n) {
  step = n;
  document.querySelectorAll(".panel").forEach((panel) => {
    panel.classList.toggle("active", Number(panel.dataset.step) === n);
  });
  document.querySelectorAll(".step-dot").forEach((dot) => {
    const i = Number(dot.dataset.goto);
    dot.classList.toggle("active", i === n);
    dot.classList.toggle("done", i < n);
  });
  if (n === 3) refreshPreview();
}

function refreshPreview() {
  $("promptPreview").textContent = buildMusePrompt(readChoices());
}

function readChoices() {
  return {
    doLike: $("doLike").checked,
    doComment: $("doComment").checked,
    extraNotes: $("extraNotes").value,
  };
}

function setFbStatus(kind, text) {
  const el = $("fbStatus");
  el.className = `status-card ${kind}`;
  el.textContent = text;
  $("next1").disabled = kind !== "ok";
  fbReady = kind === "ok";
}

async function checkFacebook() {
  setFbStatus("pending", "Checking Facebook…");
  try {
    const res = await chrome.runtime.sendMessage({ type: "CHECK_FACEBOOK" });
    if (res?.loggedIn) {
      setFbStatus("ok", "Facebook looks connected in this browser. You’re good to continue.");
    } else {
      setFbStatus(
        "bad",
        "Not logged into Facebook here. Open Facebook, sign in, then tap Recheck."
      );
    }
  } catch (err) {
    setFbStatus("warn", `Could not check Facebook: ${err?.message || err}`);
  }
}

async function saveEngagementPrefs() {
  const { doLike, doComment, extraNotes } = readChoices();
  await chrome.storage.sync.set({
    doLike: !!doLike,
    doComment: !!doComment,
    extraNotes: (extraNotes || "").trim(),
    setupCompleted: true,
    enabled: true,
    preferAlwaysAllow: true,
    sendChatApprove: true,
  });
}

async function finishSetup() {
  const status = $("sendStatus");
  status.classList.remove("hidden");
  status.className = "status-card pending";
  status.textContent = "Saving settings and sending message to Muse…";

  if (!$("doLike").checked && !$("doComment").checked) {
    status.className = "status-card bad";
    status.textContent = "Pick at least Like or Comment before starting.";
    return;
  }

  await saveEngagementPrefs();
  const prompt = buildMusePrompt(readChoices());

  const res = await chrome.runtime.sendMessage({
    type: "SEND_MUSE_PROMPT",
    prompt,
    openIfMissing: true,
  });

  if (res?.ok) {
    status.className = "status-card ok";
    status.textContent =
      "Sent to Muse and auto-approve is on. Keep the Muse tab open — approvals will be handled for you.";
    $("finish").disabled = true;
  } else {
    status.className = "status-card warn";
    status.textContent = `Could not send automatically (${res?.reason || "unknown"}). Muse tab may still be opening — paste the preview message manually, then keep Enabled on.`;
  }
}

$("next0").addEventListener("click", () => setStep(1));
$("next1").addEventListener("click", () => {
  if (fbReady) setStep(2);
});
$("next2").addEventListener("click", async () => {
  if (!$("doLike").checked && !$("doComment").checked) {
    alert("Select at least one: Like or Comment.");
    return;
  }
  await saveEngagementPrefs();
  setStep(3);
});
$("back2").addEventListener("click", () => setStep(1));
$("back3").addEventListener("click", () => setStep(2));

$("doLike").addEventListener("change", refreshPreview);
$("doComment").addEventListener("change", refreshPreview);
$("extraNotes").addEventListener("input", refreshPreview);

$("openFacebook").addEventListener("click", () => {
  chrome.tabs.create({ url: "https://www.facebook.com/", active: true });
});
$("recheckFb").addEventListener("click", checkFacebook);
$("openMuse").addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "OPEN_MUSE" });
});
$("finish").addEventListener("click", finishSetup);

$("skipSetup").addEventListener("click", async () => {
  await chrome.storage.sync.set({ setupCompleted: true });
  window.close();
});

document.querySelectorAll(".step-dot").forEach((dot) => {
  dot.addEventListener("click", () => {
    const target = Number(dot.dataset.goto);
    // Allow revisiting earlier steps; block jumping ahead past Facebook check.
    if (target > step) return;
    setStep(target);
  });
});

checkFacebook();
refreshPreview();
