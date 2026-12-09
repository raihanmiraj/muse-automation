# Muse Auto Approve — Facebook Likes & Comments with Muse.ai

**Chrome extension** that helps [muse.ai](https://muse.ai) engage your **Facebook News Feed** (likes and/or comments) while **auto-approving** Muse’s Allow / Always allow cards — so you don’t click every permission prompt by hand.

> Unofficial helper. Not affiliated with Meta, Facebook, or Muse.

## What it does (in plain English)

1. **Install** → a short **setup guide** opens automatically  
2. **Checks** whether you’re logged into Facebook in Chrome  
3. You choose **Like**, **Comment**, or both  
4. The extension **sends clear instructions into the Muse chat** for you  
5. Muse opens the News Feed and works **post by post**  
6. When Muse asks for approval, this extension **clicks Allow / Always allow** (and can type `approve` in chat) so the loop keeps going slowly on its own  

Ideal for people who already use Muse with Facebook connected and want less clicking.

## Quick start

### Install (Developer mode)

1. Open Chrome → `chrome://extensions`  
2. Turn on **Developer mode** (top right)  
3. Click **Load unpacked**  
4. Select this folder (`muse-automation`)  
5. The **setup guide** should open — follow the steps  

Pin the extension from the puzzle icon so the popup is one click away.

### First-run setup guide

| Step | What you do |
| --- | --- |
| 1 | Read what the extension will do |
| 2 | Confirm Facebook is logged in (Recheck if needed) |
| 3 | Select **Like** and/or **Comment** (+ optional notes) |
| 4 | **Send & start** → message goes to Muse, auto-approve turns on |

Keep a **muse.ai** chat tab (or Muse side panel) open while it runs.

### Everyday use (popup)

- Toggle **Enabled** to pause/resume auto-approve  
- Change **Like / Comment** and tap **Send instructions to Muse**  
- **Open setup guide** anytime to walk through setup again  
- Advanced timing (check interval, page poll, cooldown) lives under **Timing**

## How it works technically

| Piece | Role |
| --- | --- |
| `setup.html` | First-run / guided setup (Facebook check + action choices + send to Muse) |
| `background.js` | Alarms, Facebook cookie check, open Muse, send prompts, ping Muse frames |
| `content.js` | Finds Muse approval cards, clicks Allow / Always allow, types chat messages |
| `popup.html` | On/off, Like/Comment, send to Muse, timing |

Muse approval marker:

```text
[data-testid="hatch-inline-approval-card"]
```

If that marker is missing, it falls back to Allow + Deny style button pairs.

## Requirements & tips

- Facebook account signed in **in the same Chrome profile**  
- Facebook connected as a tool inside **Muse** (Muse settings → connections / tools)  
- Muse tab or side panel must stay open or nothing can be clicked/sent  
- Work slowly — Muse still needs time between posts and approvals  
- Auto-approve skips the human check — use only if you accept that risk  
- If muse.ai changes its UI, selectors in `content.js` may need a small update  

## Privacy

- Facebook login is detected via the browser `c_user` cookie (logged-in check only)  
- The extension does **not** post to Facebook itself — Muse performs the actions you approve  
- Settings (Like/Comment, intervals) are stored in Chrome sync/local storage  

## Keywords

Chrome extension, Muse.ai automation, Facebook News Feed likes, Facebook comments helper, auto approve Muse Allow cards, Always allow clicker, Muse side panel approvals.

## License / disclaimer

Use at your own risk. Respect Facebook’s and Muse’s terms of service. This project is for personal productivity with tools you already control.
