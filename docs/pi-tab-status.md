# Pi tab status

The `pi-tab-status` package shows the current Pi state in supported terminal tabs. It uses Pi events. It does not add desktop notifications or dependencies.

## Terminal display

In Konsole and Ghostty, the package adds a colored dot to the tab title. The title shows the Pi session name, when one exists, and the current directory. On exit, the package removes the dot from the title.

In Konsole, the tab title profile format must contain `%w`. The current active profile uses `%w`.

The package does not change a custom Konsole tab icon. It has no effect in other terminals or in Pi print, JSON, or RPC mode. Pi can still send OSC 7501 in iTerm2 without this extension. The package does not add iTerm2 support.

## Status map

| Pi state | Title dot |
| --- | --- |
| Working | 🟠 |
| Done | 🟢 |
| Waiting for a Pi UI dialog | 🔵 |
| Error | 🔴 |
| Idle or cancelled | ⚪ |

A blocking Pi UI dialog sets the waiting state. A natural-language question in assistant text does not. For a text question, use a question tool that opens a Pi UI dialog.

When work is cancelled, the package shows the neutral idle state, not done. The package preserves the session name in the terminal title.

## Install

From this repository root, install the package:

```bash
pi install "$PWD/extensions/pi-tab-status"
```

Reload each open Pi session:

```text
/reload
```
