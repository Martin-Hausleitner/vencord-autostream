# AutoStream userplugin

A Vencord userplugin that adds a click-only screen-share shortcut with configurable monitor and desired FPS controls.

- Defaults to Screen 1 and Desired 5 FPS. Effective FPS is shown only after observing Discord's native negotiation.
- Optional exact-channel auto-share can be enabled for a configurable voice channel (default: `Your Voice Channel`).
- Starting and stopping a native stream re-enables the custom button.

## Integration

Build Vencord from its official source workflow, then place `src/userplugins/autoStream/index.tsx` and enable the plugin through Vencord's userplugin mechanism. No binary installer is provided.

Discord/Vencord APIs and UI can change; use this at your own risk and follow applicable Discord and Vencord terms.

## Tests

From this directory, run:

```sh
npm install
npm test
```

Static checks and unit tests are covered locally. Live Discord screenshots and end-to-end validation are still pending; no such evidence is included in this repository.
