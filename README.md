# MulaCode - Free AI Agent for Roblox Studio

![GitHub stars](https://img.shields.io/github/stars/estherangelialife-a11y/MulaCode?style=social)
![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS-lightgrey)
![License](https://img.shields.io/badge/license-GPL--3.0--or--later-blue)

**MulaCode** is a free browser extension that turns ChatGPT, Claude, DeepSeek, Gemini, Kimi, GLM, Qwen, Arena, Meta AI, Duck.ai, GitHub Copilot or Google AI Studio into a Roblox Studio AI agent.
Control Roblox Studio with AI directly from your browser - read/edit scripts, run Luau, generate assets, all from a normal AI chat. No API key, no terminal, no coding needed.

MulaCode is a fork of [ZeroScript-Free](https://github.com/sebattfg/ZeroScript-Free) by sebattfg.

Twelve AI providers are supported: **DeepSeek** (chat.deepseek.com), **ChatGPT** (chatgpt.com, NOT RECOMMENDED SINCE ITS CONTEXT WINDOWS KEEP GETTING FULL), **Claude** (claude.ai, Works well, even better if you have a claude plan), **Google Gemini** (gemini.google.com), **Kimi** (kimi.ai, Moonshot AI), **GLM** (chat.z.ai, Z.ai), **Qwen** (chat.qwen.ai), **Arena** (arena.ai, a multi-model playground) **Meta AI** (meta.ai) **Duck.ai** (duck.ai) and **GitHub Copilot** (github.com/copilot) and **Google AI Studio** (aistudio.google.com/apps, Very good). On Google AI Studio the model picker is yours to choose; MulaCode never changes it and never uses the site's app-building tools for your project. On GitHub Copilot several models and agent modes are offered; you choose them, MulaCode never switches them. On Duck.ai several models are offered and you choose which one to use; MulaCode never switches it. On ChatGPT, screenshots and image input are turned off on purpose: the free tier limits files and images on a separate quota from messages, so vision would only work part of the day. Gemini and Kimi can be unstable: Gemini tends to stop using the Roblox tools in long sessions, and Kimi sometimes uses its own native tools instead of the Roblox commands. On Arena, use **Direct** mode (MulaCode only supports Direct; it blocks Start in Battle / Side-by-Side / Agent modes). DeepSeek is the recommended provider.

## ⚠️ MulaCode is Free Beware of Paid Copycats

MulaCode is 100% free and open-source. It always has been, and it always will be. There is no official paid version, no subscription, and no sign-in required to use the extension.

If you come across a site or extension using the MulaCode name that asks for payment or account creation, it is **not** this project. Use this repository's Releases page to download MulaCode.

## How it works

```
AI chat (ChatGPT / Claude / DeepSeek / Gemini / Kimi / GLM / Qwen / Arena / Meta AI / Duck.ai / GitHub Copilot / Google AI Studio, in your browser) -> MulaCode Extension -> Bridge (your PC) -> Roblox Studio
```

The extension runs inside the chat page (ChatGPT, Claude, DeepSeek, Gemini, Kimi, GLM, Qwen, Arena or Meta AI). When you type a request, it sends commands to the Bridge running on your PC, which drives Roblox Studio through the built-in MCP server.

## Setup

### 1. Download the zip and install the extension

Download the latest zip from the [MulaCode Releases page](https://github.com/estherangelialife-a11y/MulaCode/releases) and extract it. The zip contains both the **Bridge** and the **extension folder**.

To load the extension:

- Go to `edge://extensions` (Edge) or `chrome://extensions` (Chrome)
- Enable **Developer mode** (top right toggle)
- Click **Load unpacked**
- Select the `mulacode-extension` folder from the extracted zip

### 2. Start Roblox Studio and enable MCP

Open Studio and load a Place, then enable MCP (first time only):

- Click **Assistant AI** in the top bar
- Click **...** (top right of the Assistant panel)
- Click **Manage MCP Servers**
- Click **Enable Studio as MCP Server**

### 3. Run the Bridge

- **Windows:** double-click `start.bat` inside the extracted folder.
- **macOS:** double-click `MacOS_Start.command` inside the extracted folder. The first time, macOS will show a security warning ("could not verify... free of malware") - this is normal for any script downloaded outside the App Store, click **Done**, then go to **System Settings > Privacy & Security**, scroll to the bottom, and click **Open Anyway**. You only need to do this once.

A small window opens, that means the Bridge is running.

### 4. Start a session

Go to https://chat.deepseek.com (recommended), https://chatgpt.com, https://claude.ai, https://gemini.google.com, https://www.kimi.ai, https://chat.z.ai, https://chat.qwen.ai, https://arena.ai, https://www.meta.ai, https://duck.ai or https://github.com/copilot or https://aistudio.google.com/apps and open a new chat. The MulaCode bar appears above the input box. Click **Start session**. Type what you want to build.

> Only works on chat.deepseek.com, chatgpt.com, claude.ai, gemini.google.com, kimi.ai, chat.z.ai, chat.qwen.ai, arena.ai, meta.ai, duck.ai, github.com/copilot and aistudio.google.com - it will not work on any other site.
> On Arena, keep the mode dropdown on **Direct** - MulaCode blocks Start in Battle / Side-by-Side / Agent modes (it only drives a single Direct reply).
> Gemini and Kimi can be unstable (model behavior, not the extension): Gemini may stop using the Roblox tools after a while, and Kimi may use its own native tools instead. If the AI starts answering in plain text instead of acting, remind it to use the commands or start a new session.

## What the AI can do

- Read and edit scripts
- Run Luau code directly in Studio
- Inspect the game tree and instances
- Generate meshes, materials, and models
- Browse and insert from the Creator Store
- Control play-testing
- **Remember your project across sessions** persistent project memory saved inside your place

## Panel status

| Dot | Meaning |
|-----|---------|
| Green | Bridge + Studio ready (a place is open) |
| Yellow | Bridge OK, but Studio isn't usable yet - open Roblox Studio, load a place, or enable its MCP server (hover the dot for the exact reason) |
| Grey | Bridge offline - run start.bat (Windows) or MacOS_Start.command (macOS) |

## Requirements

- Windows or macOS
- Roblox Studio (MCP support built-in)
- Microsoft Edge or Chrome
- Python 3.9+ (installed automatically on Windows, or install it yourself on macOS - see [python.org/downloads](https://www.python.org/downloads/))

## Support

For help or bug reports, open an issue in the [MulaCode repository](https://github.com/estherangelialife-a11y/MulaCode/issues).

---

Credit: the idea for connecting other MCP servers (Blender, Sketchfab, etc.) alongside Roblox Studio came from [javnpa](https://github.com/javnpa).

Credit: macOS/Linux support contributed by [archivealf](https://github.com/archivealf).

Copyright (c) 2026 MulaCode
