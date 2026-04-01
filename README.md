# AssisMe

AssisMe is a pure Chrome extension MVP. It uses only:

- JavaScript
- HTML
- CSS
- Chrome Extension APIs
- The user's own OpenAI API key

No Node.js, no Next.js, no database, and no build step are required.

## What it does

- Opens in Chrome's right-side panel
- Reads the current page through a content script
- Optionally captures a screenshot of the current tab
- Uses OpenAI's Responses API directly from the extension background worker
- Gives step-by-step guidance for the current page
- Answers follow-up questions in chat
- Translates visible page content into the user's preferred language
- Renders assistant responses with safe basic HTML formatting
- Uses local site playbooks for a few known websites

## Load in Chrome

1. Open `chrome://extensions`
2. Enable `Developer mode`
3. Click `Load unpacked`
4. Select this folder
5. Open the extension options and add your OpenAI API key
6. Click the extension action to open the side panel

## Notes

- The API key is stored locally in `chrome.storage.local`
- The key is only used from the extension background worker
- This MVP translates and explains content in the side panel; it does not rewrite the webpage DOM
- If a page was open before the extension was loaded, reload the tab once if inspection fails
