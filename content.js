(() => {
  const MAX_TEXT_LENGTH = 7000;
  const MAX_ITEMS = 80;
  const MAX_HEADINGS = 20;

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type === "ASSISME_PING") {
      sendResponse({ ok: true });
      return;
    }

    if (message?.type === "ASSISME_EXTRACT_PAGE") {
      sendResponse(extractPageContext());
    }
  });

  function extractPageContext() {
    const bodyText = normalizeText(document.body?.innerText || "");
    const selectedText = normalizeText(window.getSelection?.().toString() || "");
    const headings = collectHeadings();
    const interactiveElements = collectInteractiveElements();
    const forms = collectFormHints();

    return {
      url: location.href,
      title: document.title || location.hostname,
      documentLanguage: document.documentElement.lang || "unknown",
      bodyText: truncate(bodyText, MAX_TEXT_LENGTH),
      selectedText: truncate(selectedText, 1200),
      headings,
      interactiveElements,
      forms,
      metadata: {
        buttons: interactiveElements.filter((item) => item.kind === "button").length,
        links: interactiveElements.filter((item) => item.kind === "link").length,
        inputs: interactiveElements.filter((item) => item.kind === "input").length
      }
    };
  }

  function collectHeadings() {
    return Array.from(document.querySelectorAll("h1, h2, h3"))
      .filter(isVisible)
      .slice(0, MAX_HEADINGS)
      .map((element) => normalizeText(element.innerText))
      .filter(Boolean);
  }

  function collectInteractiveElements() {
    const selectors = [
      "button",
      "a",
      "input",
      "select",
      "textarea",
      "[role='button']",
      "[aria-label]"
    ].join(",");

    const seen = new Set();

    return Array.from(document.querySelectorAll(selectors))
      .filter(isVisible)
      .map((element) => {
        const item = describeElement(element);
        if (!item) {
          return null;
        }

        const dedupeKey = `${item.kind}:${item.label}:${item.hint}`;
        if (seen.has(dedupeKey)) {
          return null;
        }
        seen.add(dedupeKey);
        return item;
      })
      .filter(Boolean)
      .slice(0, MAX_ITEMS);
  }

  function collectFormHints() {
    return Array.from(document.querySelectorAll("form"))
      .filter(isVisible)
      .slice(0, 8)
      .map((form, index) => {
        const labels = Array.from(form.querySelectorAll("label"))
          .map((label) => normalizeText(label.innerText))
          .filter(Boolean)
          .slice(0, 8);

        const placeholders = Array.from(form.querySelectorAll("input, textarea, select"))
          .map((field) =>
            normalizeText(
              field.getAttribute("placeholder") ||
                field.getAttribute("aria-label") ||
                field.getAttribute("name") ||
                field.id ||
                field.type ||
                ""
            )
          )
          .filter(Boolean)
          .slice(0, 8);

        return {
          index: index + 1,
          labels,
          fields: placeholders
        };
      });
  }

  function describeElement(element) {
    const tag = element.tagName.toLowerCase();
    const role = (element.getAttribute("role") || "").toLowerCase();
    const type = (element.getAttribute("type") || "").toLowerCase();
    const safeValue = tag === "input" || tag === "textarea" || tag === "select" ? "" : element.value;
    const label = normalizeText(
      element.getAttribute("aria-label") ||
        element.getAttribute("title") ||
        element.innerText ||
        safeValue ||
        element.getAttribute("placeholder") ||
        element.getAttribute("name") ||
        element.id ||
        ""
    );

    if (!label) {
      return null;
    }

    let kind = "other";
    if (tag === "a") {
      kind = "link";
    } else if (tag === "button" || role === "button" || type === "button" || type === "submit") {
      kind = "button";
    } else if (tag === "input" || tag === "select" || tag === "textarea") {
      kind = "input";
    }

    return {
      kind,
      label: truncate(label, 160),
      hint: truncate(
        normalizeText(
          element.getAttribute("placeholder") ||
            element.getAttribute("aria-description") ||
            element.getAttribute("name") ||
            type
        ),
        100
      )
    };
  }

  function isVisible(element) {
    if (!(element instanceof HTMLElement)) {
      return false;
    }

    const style = window.getComputedStyle(element);
    if (
      style.display === "none" ||
      style.visibility === "hidden" ||
      style.opacity === "0" ||
      element.hidden
    ) {
      return false;
    }

    const rect = element.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) {
      return false;
    }

    if (rect.bottom < 0 || rect.top > window.innerHeight * 2) {
      return false;
    }

    return true;
  }

  function normalizeText(value) {
    return String(value || "").replace(/\s+/g, " ").trim();
  }

  function truncate(value, maxLength) {
    if (value.length <= maxLength) {
      return value;
    }

    return `${value.slice(0, maxLength - 3)}...`;
  }
})();
