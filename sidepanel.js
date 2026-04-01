const state = {
  settings: null,
  siteInfo: null,
  history: [],
  busy: false
};

const elements = {
  siteTitle: document.getElementById("site-title"),
  siteUrl: document.getElementById("site-url"),
  siteModeBadge: document.getElementById("site-mode-badge"),
  modelBadge: document.getElementById("model-badge"),
  setupBanner: document.getElementById("setup-banner"),
  userRequest: document.getElementById("user-request"),
  targetLanguage: document.getElementById("target-language"),
  includeScreenshot: document.getElementById("include-screenshot"),
  guideButton: document.getElementById("guide-button"),
  chatButton: document.getElementById("chat-button"),
  translateButton: document.getElementById("translate-button"),
  refreshSite: document.getElementById("refresh-site"),
  openSettings: document.getElementById("open-settings"),
  setupSettings: document.getElementById("setup-settings"),
  messages: document.getElementById("messages"),
  activityText: document.getElementById("activity-text"),
  messageTemplate: document.getElementById("message-template")
};

document.addEventListener("DOMContentLoaded", init);
window.addEventListener("focus", handleWindowFocus);

elements.guideButton.addEventListener("click", () => runAssistant("guide"));
elements.chatButton.addEventListener("click", () => runAssistant("chat"));
elements.translateButton.addEventListener("click", () => runAssistant("translate"));
elements.refreshSite.addEventListener("click", refreshSiteInfo);
elements.openSettings.addEventListener("click", openSettingsPage);
elements.setupSettings.addEventListener("click", openSettingsPage);

async function init() {
  await loadSettings();
  await refreshSiteInfo();

  if (!state.settings.apiKey) {
    addSystemMessage(
      "Add your OpenAI key in Settings. After that, AssisMe can analyze the current page, translate visible content, and answer follow-up questions."
    );
  } else {
    addSystemMessage(
      'Ready. Try "Guide Me" for step-by-step help, or ask a question about the current page.'
    );
  }
}

async function handleWindowFocus() {
  try {
    await loadSettings();
    await refreshSiteInfo();
  } catch (error) {
    addErrorMessage(error.message);
  }
}

async function loadSettings() {
  const response = await sendMessage({ type: "GET_SETTINGS" });
  state.settings = response.settings;
  elements.targetLanguage.value = normalizeLanguageOption(state.settings.targetLanguage);
  elements.includeScreenshot.checked = Boolean(state.settings.autoScreenshot);
  elements.modelBadge.textContent = state.settings.model || "No model";
  elements.setupBanner.classList.toggle("hidden", Boolean(state.settings.apiKey));
}

async function refreshSiteInfo() {
  try {
    setActivity("Reading current site...");
    const response = await sendMessage({ type: "GET_ACTIVE_SITE_INFO" });
    state.siteInfo = response.siteInfo;
    renderSiteInfo();
    setActivity("Ready.");
  } catch (error) {
    setActivity("Could not inspect the current tab.");
    addErrorMessage(error.message);
  }
}

function renderSiteInfo() {
  if (!state.siteInfo) {
    return;
  }

  elements.siteTitle.textContent = state.siteInfo.playbookName || state.siteInfo.title || state.siteInfo.hostname;
  elements.siteUrl.textContent = state.siteInfo.url;
  elements.siteModeBadge.textContent =
    state.siteInfo.siteMode === "known_site" ? "Known Site" : "Unknown Site";
  elements.siteModeBadge.classList.toggle("known", state.siteInfo.siteMode === "known_site");
}

async function runAssistant(mode) {
  if (state.busy) {
    return;
  }

  if (!state.settings?.apiKey) {
    addErrorMessage("Open Settings and add your OpenAI API key first.");
    return;
  }

  const userRequest = elements.userRequest.value.trim();
  const targetLanguage = normalizeLanguageOption(elements.targetLanguage.value || state.settings.targetLanguage);
  const includeScreenshot = elements.includeScreenshot.checked;

  const fallbackText =
    mode === "translate"
      ? `Translate the page into ${targetLanguage}.`
      : userRequest || "Help me understand this page.";

  addUserMessage(fallbackText, mode);
  setBusy(true);
  setActivity(mode === "translate" ? "Translating page..." : "Analyzing page...");

  try {
    const response = await sendMessage({
      type: "RUN_ASSISTANT",
      mode,
      userRequest,
      targetLanguage,
      includeScreenshot,
      history: state.history
    });

    addAssistantMessage(response.result);
    state.history.push({ role: "user", content: fallbackText });
    state.history.push({
      role: "assistant",
      content: summarizeAssistantResult(response.result)
    });
    state.history = state.history.slice(-12);
    setActivity("Ready.");
  } catch (error) {
    addErrorMessage(error.message);
    setActivity("Request failed.");
  } finally {
    setBusy(false);
  }
}

function summarizeAssistantResult(result) {
  const data = result.assistantData || {};
  if (result.mode === "translate") {
    return [data.translatedSummary, ...(data.keyActions || [])].filter(Boolean).join(" ");
  }

  return [data.summary, data.answer, ...((data.nextSteps || []).slice(0, 2))].filter(Boolean).join(" ");
}

function addUserMessage(text, mode) {
  renderMessage({
    role: "You",
    mode: modeLabel(mode),
    body: `<p>${escapeHtml(text)}</p>`
  });
}

function addAssistantMessage(result) {
  const data = result.assistantData || {};
  let body = "";

  if (result.mode === "translate") {
    body += createSection("Translated title", data.translatedTitle);
    body += createSection("Summary", data.translatedSummary);
    body += createListSection("Translated sections", data.translatedSections);
    body += createListSection("Key actions", data.keyActions);
    body += createListSection("Warnings", data.warnings);
  } else {
    body += createSection("Answer", data.answer);
    body += createSection("Page summary", data.summary);
    body += createSection("Page type", data.pageType);
    body += createListSection("Next steps", data.nextSteps);
    body += createListSection("Matched page elements", data.matchedElements);
    body += createListSection("Warnings", data.warnings);
    body += createListSection("Suggested follow-up questions", data.suggestedQuestions);
  }

  body += createFooterMeta(result);

  renderMessage({
    role: "AssisMe",
    mode: `${modeLabel(result.mode)} | ${confidenceLabel(data.confidence)}`,
    body,
    rtl: isRtlLanguage(result.targetLanguage)
  });
}

function addSystemMessage(text) {
  renderMessage({
    role: "System",
    mode: "Info",
    body: `<p>${escapeHtml(text)}</p>`
  });
}

function addErrorMessage(text) {
  renderMessage({
    role: "AssisMe",
    mode: "Error",
    body: `<p class="error-text">${escapeHtml(text)}</p>`
  });
}

function renderMessage({ role, mode, body, rtl = false }) {
  const fragment = elements.messageTemplate.content.cloneNode(true);
  const card = fragment.querySelector(".message-card");
  const meta = fragment.querySelector(".message-meta");
  const bodyContainer = fragment.querySelector(".message-body");

  fragment.querySelector(".message-role").textContent = role;
  fragment.querySelector(".message-mode").textContent = mode;
  bodyContainer.innerHTML = body;

  if (rtl) {
    card.classList.add("rtl");
    meta.dir = "rtl";
    bodyContainer.dir = "rtl";
  }

  elements.messages.prepend(fragment);
}

function createSection(title, text) {
  if (!text) {
    return "";
  }

  return `
    <section class="message-section">
      <h3>${escapeHtml(title)}</h3>
      <div class="rich-text">${sanitizeAssistantHtml(text)}</div>
    </section>
  `;
}

function createListSection(title, items) {
  if (!Array.isArray(items) || items.length === 0) {
    return "";
  }

  const listItems = items
    .filter(Boolean)
    .map((item) => `<li>${sanitizeAssistantInlineHtml(item)}</li>`)
    .join("");

  if (!listItems) {
    return "";
  }

  return `
    <section class="message-section">
      <h3>${escapeHtml(title)}</h3>
      <ul>${listItems}</ul>
    </section>
  `;
}

function createFooterMeta(result) {
  const parts = [];
  parts.push(result.siteMode === "known_site" ? "Known-site guidance" : "Unknown-site guidance");
  if (result.playbookName) {
    parts.push(`Playbook: ${result.playbookName}`);
  }
  if (result.screenshotUsed) {
    parts.push("Screenshot used");
  }

  return `<p class="footer-meta">${escapeHtml(parts.join(" | "))}</p>`;
}

function modeLabel(mode) {
  switch (mode) {
    case "guide":
      return "Guidance";
    case "translate":
      return "Translation";
    default:
      return "Question";
  }
}

function confidenceLabel(confidence) {
  switch (confidence) {
    case "high":
      return "High confidence";
    case "medium":
      return "Medium confidence";
    default:
      return "Low confidence";
  }
}

function setActivity(text) {
  elements.activityText.textContent = text;
}

function setBusy(nextBusy) {
  state.busy = nextBusy;
  elements.guideButton.disabled = nextBusy;
  elements.chatButton.disabled = nextBusy;
  elements.translateButton.disabled = nextBusy;
  elements.refreshSite.disabled = nextBusy;
}

function openSettingsPage() {
  sendMessage({ type: "OPEN_OPTIONS" }).catch((error) => addErrorMessage(error.message));
}

function escapeHtml(value) {
  return String(value || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function sanitizeAssistantHtml(html) {
  return sanitizeWithAllowedTags(html, [
    "B",
    "STRONG",
    "I",
    "EM",
    "U",
    "BR",
    "P",
    "UL",
    "OL",
    "LI",
    "CODE"
  ]);
}

function sanitizeAssistantInlineHtml(html) {
  return sanitizeWithAllowedTags(html, [
    "B",
    "STRONG",
    "I",
    "EM",
    "U",
    "BR",
    "CODE"
  ]);
}

function sanitizeWithAllowedTags(html, allowedTagNames) {
  const template = document.createElement("template");
  template.innerHTML = String(html || "");
  const allowedTags = new Set(allowedTagNames);

  sanitizeNode(template.content, allowedTags);
  return template.innerHTML;
}

function sanitizeNode(root, allowedTags) {
  const childNodes = Array.from(root.childNodes);
  for (const child of childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      continue;
    }

    if (child.nodeType !== Node.ELEMENT_NODE) {
      child.remove();
      continue;
    }

    if (!allowedTags.has(child.tagName)) {
      const textNode = document.createTextNode(child.textContent || "");
      child.replaceWith(textNode);
      continue;
    }

    const attributes = Array.from(child.attributes);
    for (const attribute of attributes) {
      child.removeAttribute(attribute.name);
    }

    sanitizeNode(child, allowedTags);
  }
}

function normalizeLanguageOption(value) {
  return value === "Persian" ? "Persian" : "English";
}

function isRtlLanguage(value) {
  return value === "Persian";
}

async function sendMessage(message) {
  const response = await chrome.runtime.sendMessage(message);
  if (!response?.ok) {
    throw new Error(response?.error || "Request failed");
  }
  return response;
}
