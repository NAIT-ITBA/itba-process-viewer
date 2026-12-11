# ITBA Process Viewer

A plugin for [Camunda Desktop Modeler](https://camunda.com/download/modeler/) that provides business analysis views and quick access to process information.

It shows the **Documentation** written on BPMN elements as notes right on the canvas, so anyone reading a process can see what each step means without clicking through the properties panel.

Plugin built by [ITBA](https://www.itba.ca) student innovators.

## Features

- **Documentation icons.** Every element with documentation gets a blue **i** icon. Hover it to open the note; click it to also select the element.
- **Notes.** Drag a note by its header (double-click to snap it back), resize it from the bottom edge (double-click to reset), close it with **×**. Notes stay the same size on screen at any zoom, with a leader line back to their element. Markdown is supported.
- **Step through the documentation.** Use **‹ ›** in the toolbar, or **←/→** when nothing is selected, to visit the documented elements one at a time in reading order (left to right, then subprocesses).
- **Highlight.** Bring one kind of element forward and fade the rest:
  activities, subprocesses, loops (loop markers and rework cycles), hand-offs (lane-crossing and message flows), events, collaboration (pools, lanes, message flows and the elements that send or receive them), and data objects (with their associations and connected activities).
- **Overview mode.** Zoom out below 60% and notes close and icons hide, so the whole process is clear. Zoom back in to bring the icons back.
- **Live.** Icons, notes and highlight counts update as you edit the diagram.

| Key | Action |
| --- | --- |
| `D` | Show or hide the documentation icons |
| `←` / `→` | Previous / next documentation (when nothing is selected) |
| `Esc` | Close all notes |

To write documentation, select an element and use the **Documentation** field in the Modeler's properties panel.

## Install

1. Download `itba-process-viewer-<version>.zip` from the [latest release](https://github.com/NAIT-ITBA/itba-process-viewer/releases/latest).
2. Unzip it into the Modeler's plugins folder, so you end up with `plugins/itba-process-viewer/index.js`:
   - **Windows:** `%APPDATA%\camunda-modeler\resources\plugins\`
   - **macOS:** `~/Library/Application Support/camunda-modeler/resources/plugins/`
   - **Linux:** `~/.config/camunda-modeler/resources/plugins/`
   - Or the `resources/plugins/` folder next to the Modeler executable (this one is replaced when you upgrade the Modeler).
3. Restart Camunda Modeler. Open a BPMN diagram: the toolbar appears at the top right of the canvas. If the plugin fails to load, the Modeler's log panel shows the error.

Built for Camunda Desktop Modeler 5.54 (bpmn-js 18).

## Develop

Requires Node.js 20 or later.

```sh
npm install
npm run dev            # test page with a bpmn-js modeler and a sample diagram: http://localhost:8087
npm run build          # builds dist/client.js
npm run install-local  # builds and copies the plugin into %APPDATA%\camunda-modeler (Windows, PowerShell 7)
```

In the dev page, drop any `.bpmn` file onto the window to try it. After `npm run install-local`, restart the Modeler to load the new build.

### Layout

```
index.js                        Modeler plugin manifest
client/index.js                 registers the bpmn-js module with the Modeler
client/DocOverlay/DocOverlay.js icons, notes, stepping, toolbar, overview mode
client/DocOverlay/highlights.js highlight categories
style/style.css                 all styles (classes prefixed itba-)
dev/                            browser test page and sample diagram
```

### Release

1. Update `version` in `package.json` and `CHANGELOG.md`.
2. Commit, then tag and push: `git tag v0.2.0 && git push origin main --tags`.
3. GitHub Actions builds the plugin and publishes a release with the zip attached.

## Contributing

Issues and pull requests are welcome. Please keep the plugin view-focused: authoring stays in the Modeler's own properties panel.

## License

[MIT](LICENSE). This is an independent project and is not affiliated with or endorsed by Camunda.
