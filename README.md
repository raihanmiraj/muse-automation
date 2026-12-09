# Muse Auto Approve

Unofficial Chrome extension that auto-clicks **Allow / Always allow** on [muse.ai](https://muse.ai) approval cards.

- Main check timer: **fixed** or **random range** (minutes)
- Page poll: **fixed** or **random range** (seconds, default 30s)
- Click cooldown: **fixed** or **random range** (seconds)
- Also reacts immediately when an approval card appears (`MutationObserver`)
- Optional: types `approve` in chat when Muse is waiting for chat approval
- Popup: all timing modes + Always allow / chat approve toggles

Not affiliated with Meta / Muse.

## Install (Developer mode)

1. Open Chrome → `chrome://extensions`
2. Turn on **Developer mode** (top right)
3. Click **Load unpacked**
4. Select this folder (`muse-automation`)
5. Keep a **muse.ai** tab open (required)

Pin the extension from the puzzle icon, then open the popup to confirm it is enabled.

## How it works

| Piece | Role |
| --- | --- |
| `background.js` | Creates a repeating alarm; pings open muse.ai tabs |
| `content.js` | Finds approval cards and clicks Allow / Always allow |
| `popup.html` | On/off + settings |

Target marker used by Muse:

```text
[data-testid="hatch-inline-approval-card"]
```

If that marker is missing, it falls back to Allow + Deny button pairs.

## Notes

- Muse tab / side panel must stay open or nothing can be clicked.
- Auto-approve skips the human check — use only if you accept that risk.
- UI changes on muse.ai can break selectors; open an issue / adjust `content.js`.
