# Scroll Memory — Firefox Extension

A Firefox extension that remembers your scroll position for each chat in [Claude](https://claude.ai) and [ChatGPT](https://chatgpt.com).

## The Problem

Claude and ChatGPT are single-page applications (SPAs). When you switch between chats, the scroll position resets to the top. If you're mid-conversation and jump to another chat and back, you lose your place.

## What It Does

- Saves your scroll position per chat URL
- Restores it automatically when you return to that chat
- Works across fast chat switching
- Positions persist across browser restarts (stored locally)

## Installation

### Option 1 — Install via AMO (Permanent)

1. Download `scroll-memory.xpi` from the [Releases](../../releases) page
2. Open Firefox → `about:addons` → gear icon ⚙️ → **Install Add-on From File**
3. Select the `.xpi` file

### Option 2 — Load Temporarily (No restart survival)

1. Open Firefox → go to `about:debugging` → **This Firefox**
2. Click **Load Temporary Add-on**
3. Select `manifest.json` from this folder

## Supported Sites

- `claude.ai`
- `chatgpt.com`

## Privacy

All scroll positions are stored locally on your machine using the browser's built-in storage. Nothing is sent to any server.

## Development

Clone the repo and load it as a temporary add-on via `about:debugging` for development.

To build the `.xpi`:
```bash
zip -r scroll-memory.zip manifest.json content.js && mv scroll-memory.zip scroll-memory.xpi
```
