const DEFAULT_SETTINGS = {
  apiKey: "",
  model: "gpt-5.4-mini",
  targetLanguage: "English",
  autoScreenshot: false
};

const STORAGE_KEY = "assisme_settings";
const MAX_HISTORY_MESSAGES = 6;
const PLAYBOOK_INDEX_PATH = "playbooks/index.json";
const OPENAI_API_URL = "https://api.openai.com/v1/responses";

let playbookIndexPromise = null;

chrome.runtime.onInstalled.addListener(async () => {
  await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message, sender)
    .then((result) => sendResponse({ ok: true, ...result }))
    .catch((error) => {
      console.error("AssisMe error:", error);
      sendResponse({
        ok: false,
        error: error && error.message ? error.message : "Unexpected error"
      });
    });

  return true;
});

async function handleMessage(message) {
  switch (message?.type) {
    case "GET_SETTINGS":
      return { settings: await getSettings() };
    case "SAVE_SETTINGS":
      return { settings: await saveSettings(message.settings || {}) };
    case "GET_ACTIVE_SITE_INFO":
      return { siteInfo: await getActiveSiteInfo() };
    case "RUN_ASSISTANT":
      return { result: await runAssistant(message) };
    case "OPEN_OPTIONS":
      await chrome.runtime.openOptionsPage();
      return {};
    default:
      throw new Error("Unsupported request");
  }
}

async function getSettings() {
  const stored = await chrome.storage.local.get(STORAGE_KEY);
  return {
    ...DEFAULT_SETTINGS,
    ...(stored[STORAGE_KEY] || {})
  };
}

async function saveSettings(nextSettings) {
  const merged = {
    ...(await getSettings()),
    ...nextSettings
  };

  await chrome.storage.local.set({ [STORAGE_KEY]: merged });
  return merged;
}

async function getActiveTab() {
  const tabs = await chrome.tabs.query({
    active: true,
    currentWindow: true
  });

  const tab = tabs[0];
  if (!tab || !tab.id || !tab.url) {
    throw new Error("No active tab was found.");
  }

  if (!/^https?:/i.test(tab.url)) {
    throw new Error("AssisMe can only inspect normal website tabs.");
  }

  return tab;
}

async function getActiveSiteInfo() {
  const tab = await getActiveTab();
  const hostname = new URL(tab.url).hostname;
  const playbook = await getPlaybookForHostname(hostname);

  return {
    url: tab.url,
    hostname,
    title: tab.title || hostname,
    siteMode: playbook ? "known_site" : "unknown_site",
    playbookName: playbook?.name || null
  };
}

async function runAssistant(message) {
  const settings = await getSettings();
  if (!settings.apiKey) {
    throw new Error("Add your OpenAI API key in Settings before using AssisMe.");
  }

  const tab = await getActiveTab();
  const hostname = new URL(tab.url).hostname;
  const playbook = await getPlaybookForHostname(hostname);
  const pageContext = await extractPageContext(tab.id);
  const targetLanguage = normalizeLanguage(message.targetLanguage || settings.targetLanguage);

  let screenshotDataUrl = null;
  if (message.includeScreenshot || (settings.autoScreenshot && message.mode !== "translate")) {
    screenshotDataUrl = await captureTabScreenshot(tab.windowId);
  }

  const history = Array.isArray(message.history) ? message.history.slice(-MAX_HISTORY_MESSAGES) : [];
  const mode = message.mode || "guide";

  const assistantData = await callOpenAI({
    apiKey: settings.apiKey,
    model: settings.model,
    mode,
    userRequest: message.userRequest || "",
    targetLanguage,
    pageContext,
    playbook,
    screenshotDataUrl,
    history
  });

  return {
    mode,
    targetLanguage,
    siteMode: playbook ? "known_site" : "unknown_site",
    playbookName: playbook?.name || null,
    pageContext: {
      url: pageContext.url,
      title: pageContext.title,
      language: pageContext.documentLanguage
    },
    screenshotUsed: Boolean(screenshotDataUrl),
    assistantData
  };
}

async function extractPageContext(tabId) {
  await ensureContentScript(tabId);

  try {
    return await chrome.tabs.sendMessage(tabId, { type: "ASSISME_EXTRACT_PAGE" });
  } catch (error) {
    throw new Error("Could not read the page. Reload the tab once and try again.");
  }
}

async function ensureContentScript(tabId) {
  try {
    await chrome.tabs.sendMessage(tabId, { type: "ASSISME_PING" });
    return;
  } catch (error) {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["content.js"]
    });
    await chrome.tabs.sendMessage(tabId, { type: "ASSISME_PING" });
  }
}

async function captureTabScreenshot(windowId) {
  try {
    return await chrome.tabs.captureVisibleTab(windowId, {
      format: "png"
    });
  } catch (error) {
    console.warn("AssisMe could not capture a screenshot:", error);
    return null;
  }
}

async function getPlaybookForHostname(hostname) {
  const index = await loadPlaybookIndex();
  const entry = index.playbooks.find((candidate) => matchesHostname(hostname, candidate.hosts || []));
  if (!entry) {
    return null;
  }

  const response = await fetch(chrome.runtime.getURL(entry.file));
  if (!response.ok) {
    throw new Error(`Failed to load playbook ${entry.file}`);
  }

  return response.json();
}

async function loadPlaybookIndex() {
  if (!playbookIndexPromise) {
    playbookIndexPromise = fetch(chrome.runtime.getURL(PLAYBOOK_INDEX_PATH)).then((response) => {
      if (!response.ok) {
        throw new Error("Failed to load playbook index.");
      }
      return response.json();
    });
  }

  return playbookIndexPromise;
}

function matchesHostname(hostname, candidates) {
  return candidates.some((candidate) => {
    const normalized = candidate.replace(/^\*\./, "");
    return hostname === normalized || hostname.endsWith(`.${normalized}`);
  });
}

async function callOpenAI({
  apiKey,
  model,
  mode,
  userRequest,
  targetLanguage,
  pageContext,
  playbook,
  screenshotDataUrl,
  history
}) {
  const requestSchema = getResponseSchema(mode);
  const prompt = buildUserPrompt({
    mode,
    userRequest,
    targetLanguage,
    pageContext,
    playbook,
    history
  });

  const inputContent = [
    {
      type: "input_text",
      text: prompt
    }
  ];

  if (screenshotDataUrl) {
    inputContent.push({
      type: "input_image",
      image_url: screenshotDataUrl
    });
  }

  const payload = {
    model,
    store: false,
    reasoning: { effort: "low" },
    instructions: buildInstructions(mode, targetLanguage),
    input: [
      {
        role: "user",
        content: inputContent
      }
    ],
    text: {
      format: {
        type: "json_schema",
        name: mode === "translate" ? "assisme_translation" : "assisme_guidance",
        strict: true,
        schema: requestSchema
      }
    }
  };

  const response = await fetch(OPENAI_API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify(payload)
  });

  const responseJson = await response.json();
  if (!response.ok) {
    const apiMessage =
      responseJson?.error?.message ||
      `OpenAI request failed with status ${response.status}`;
    throw new Error(apiMessage);
  }

  const parsed = findStructuredOutput(responseJson) || parseJsonFromText(extractOutputText(responseJson));
  if (!parsed) {
    throw new Error("The model response could not be parsed.");
  }

  return parsed;
}

function buildInstructions(mode, targetLanguage) {
  const base = [
    "You are AssisMe, a browser side-panel assistant.",
    "Help the user understand and navigate unfamiliar or difficult websites.",
    "Ground every answer in the supplied page text, interactive element labels, and screenshot when available.",
    "Do not invent hidden menus, hidden buttons, or unseen state.",
    "If you are unsure, state the uncertainty clearly and give the safest next action.",
    `Write all user-facing text in ${targetLanguage}.`,
    "Use simple HTML formatting instead of Markdown.",
    "Allowed tags: <b>, <strong>, <i>, <em>, <u>, <br>, <p>, <ul>, <ol>, <li>, <code>.",
    "Do not include links, images, scripts, styles, or any other HTML tags or attributes."
  ];

  if (mode === "translate") {
    base.push("Translate visible website content naturally, preserving UI meaning over literal word-by-word phrasing.");
  } else {
    base.push("Prefer short, practical steps the user can follow on the current page.");
    base.push("When a playbook is provided, use it as domain guidance but still verify against the live page context.");
  }

  return base.join(" ");
}

function buildUserPrompt({
  mode,
  userRequest,
  targetLanguage,
  pageContext,
  playbook,
  history
}) {
  const trimmedHistory = history
    .slice(-MAX_HISTORY_MESSAGES)
    .map((entry) => `${entry.role.toUpperCase()}: ${entry.content}`)
    .join("\n");

  const intentText = userRequest.trim() || defaultIntentForMode(mode, targetLanguage);
  const sections = [
    `MODE:\n${mode}`,
    `USER REQUEST:\n${intentText}`,
    `TARGET LANGUAGE:\n${targetLanguage}`,
    `LIVE PAGE CONTEXT:\n${JSON.stringify(pageContext, null, 2)}`
  ];

  if (trimmedHistory) {
    sections.push(`RECENT CHAT HISTORY:\n${trimmedHistory}`);
  }

  if (playbook) {
    sections.push(`SITE PLAYBOOK:\n${JSON.stringify(playbook, null, 2)}`);
  } else {
    sections.push("SITE PLAYBOOK:\nNone. Treat this as an unknown site and infer safely from the live page.");
  }

  if (mode === "translate") {
    sections.push(
      "TRANSLATION TASK:\nTranslate the visible page content and UI meaningfully. Highlight the most important actions the user may want to take next."
    );
  } else {
    sections.push(
      "GUIDANCE TASK:\nExplain what this page likely is, what the most relevant actions are, and what the user should do next based on the request."
    );
  }

  return sections.join("\n\n");
}

function defaultIntentForMode(mode, targetLanguage) {
  if (mode === "translate") {
    return `Translate the visible page into ${targetLanguage} and explain the key actions.`;
  }

  if (mode === "chat") {
    return "Explain this page and help me understand what to do next.";
  }

  return "Guide me through this page step by step.";
}

function getResponseSchema(mode) {
  if (mode === "translate") {
    return {
      type: "object",
      additionalProperties: false,
      required: [
        "siteMode",
        "language",
        "translatedTitle",
        "translatedSummary",
        "translatedSections",
        "keyActions",
        "warnings",
        "confidence"
      ],
      properties: {
        siteMode: {
          type: "string",
          enum: ["known_site", "unknown_site"]
        },
        language: {
          type: "string"
        },
        translatedTitle: {
          type: "string"
        },
        translatedSummary: {
          type: "string"
        },
        translatedSections: {
          type: "array",
          items: { type: "string" }
        },
        keyActions: {
          type: "array",
          items: { type: "string" }
        },
        warnings: {
          type: "array",
          items: { type: "string" }
        },
        confidence: {
          type: "string",
          enum: ["high", "medium", "low"]
        }
      }
    };
  }

  return {
    type: "object",
    additionalProperties: false,
    required: [
      "siteMode",
      "answer",
      "summary",
      "pageType",
      "nextSteps",
      "matchedElements",
      "warnings",
      "suggestedQuestions",
      "confidence"
    ],
    properties: {
      siteMode: {
        type: "string",
        enum: ["known_site", "unknown_site"]
      },
      answer: {
        type: "string"
      },
      summary: {
        type: "string"
      },
      pageType: {
        type: "string"
      },
      nextSteps: {
        type: "array",
        items: { type: "string" }
      },
      matchedElements: {
        type: "array",
        items: { type: "string" }
      },
      warnings: {
        type: "array",
        items: { type: "string" }
      },
      suggestedQuestions: {
        type: "array",
        items: { type: "string" }
      },
      confidence: {
        type: "string",
        enum: ["high", "medium", "low"]
      }
    }
  };
}

function findStructuredOutput(responseJson) {
  if (responseJson.output_parsed) {
    return responseJson.output_parsed;
  }

  const stack = [responseJson];
  while (stack.length > 0) {
    const current = stack.pop();
    if (!current || typeof current !== "object") {
      continue;
    }

    if (current.parsed && typeof current.parsed === "object") {
      return current.parsed;
    }

    for (const value of Object.values(current)) {
      if (value && typeof value === "object") {
        stack.push(value);
      }
    }
  }

  return null;
}

function extractOutputText(responseJson) {
  if (typeof responseJson.output_text === "string" && responseJson.output_text.trim()) {
    return responseJson.output_text;
  }

  const texts = [];
  const outputItems = Array.isArray(responseJson.output) ? responseJson.output : [];
  for (const item of outputItems) {
    const contentItems = Array.isArray(item?.content) ? item.content : [];
    for (const content of contentItems) {
      if (typeof content?.text === "string") {
        texts.push(content.text);
      }
    }
  }

  return texts.join("\n").trim();
}

function parseJsonFromText(rawText) {
  if (!rawText) {
    return null;
  }

  try {
    return JSON.parse(rawText);
  } catch (error) {
    const firstBrace = rawText.indexOf("{");
    const lastBrace = rawText.lastIndexOf("}");
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      try {
        return JSON.parse(rawText.slice(firstBrace, lastBrace + 1));
      } catch (nestedError) {
        return null;
      }
    }
  }

  return null;
}

function normalizeLanguage(language) {
  const trimmed = String(language || "").trim();
  return trimmed || DEFAULT_SETTINGS.targetLanguage;
}
