const form = document.getElementById("settings-form");
const apiKeyInput = document.getElementById("api-key");
const modelInput = document.getElementById("model");
const targetLanguageInput = document.getElementById("target-language");
const autoScreenshotInput = document.getElementById("auto-screenshot");
const saveStatus = document.getElementById("save-status");
const clearKeyButton = document.getElementById("clear-key");

document.addEventListener("DOMContentLoaded", loadSettings);
form.addEventListener("submit", saveSettings);
clearKeyButton.addEventListener("click", clearKey);

async function loadSettings() {
  const response = await sendMessage({ type: "GET_SETTINGS" });
  const settings = response.settings;

  apiKeyInput.value = settings.apiKey || "";
  modelInput.value = settings.model || "gpt-5.4-mini";
  targetLanguageInput.value = normalizeLanguageOption(settings.targetLanguage);
  autoScreenshotInput.checked = Boolean(settings.autoScreenshot);
}

async function saveSettings(event) {
  event.preventDefault();

  const settings = {
    apiKey: apiKeyInput.value.trim(),
    model: modelInput.value,
    targetLanguage: normalizeLanguageOption(targetLanguageInput.value),
    autoScreenshot: autoScreenshotInput.checked
  };

  await sendMessage({
    type: "SAVE_SETTINGS",
    settings
  });

  setStatus("Settings saved locally in Chrome.");
}

async function clearKey() {
  apiKeyInput.value = "";
  const settings = {
    apiKey: "",
    model: modelInput.value,
    targetLanguage: normalizeLanguageOption(targetLanguageInput.value),
    autoScreenshot: autoScreenshotInput.checked
  };

  await sendMessage({
    type: "SAVE_SETTINGS",
    settings
  });

  setStatus("API key cleared.");
}

function setStatus(text) {
  saveStatus.textContent = text;
}

async function sendMessage(message) {
  const response = await chrome.runtime.sendMessage(message);
  if (!response?.ok) {
    throw new Error(response?.error || "Settings request failed");
  }

  return response;
}

function normalizeLanguageOption(value) {
  return value === "Persian" ? "Persian" : "English";
}
