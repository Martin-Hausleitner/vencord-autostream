/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 AutoStream contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { build } from "esbuild";

const sourcePath = new URL("./index.tsx", import.meta.url).pathname;

async function loadModule() {
    const dir = await mkdtemp(path.join(os.tmpdir(), "autostream-test-"));
    const outfile = path.join(dir, "bundle.mjs");
    const virtual = {
        "@api/Settings": "export function definePluginSettings(x){ return {store:Object.fromEntries(Object.entries(x).map(([k,v])=>[k,v.default])), ...x}; }",
        "@utils/Logger": "export class Logger { error(){} }",
        "@utils/types": "export const OptionType={NUMBER:'number',BOOLEAN:'boolean'}; export default function definePlugin(x){return x}",
        "@webpack/common": "export const ChannelStore={getChannel:()=>null}; export const UserStore={getCurrentUser:()=>null}; export const VoiceStateStore={getVoiceStateForUser:()=>null}; export const Toasts={Type:{MESSAGE:'message',FAILURE:'failure'}}; export function showToast(){}"
    };
    await build({ entryPoints: [sourcePath], outfile, bundle: true, format: "esm", platform: "node", plugins: [{ name: "stubs", setup(p) { p.onResolve({ filter: /^@/ }, a => ({ path: a.path, namespace: "v" })); p.onLoad({ filter: /.*/, namespace: "v" }, a => ({ contents: virtual[a.path], loader: "js" })); } }] });
    const mod = await import(`file://${outfile}?t=${Date.now()}`);
    await rm(dir, { recursive: true, force: true });
    return mod;
}

const mod = await loadModule();

test("settings expose bounded defaults", () => {
    assert.equal(mod.settings.screenNumber.default, 1);
    assert.equal(mod.settings.desiredFps.default, 5);
    for (const [setting, max] of [[mod.settings.screenNumber, 16], [mod.settings.desiredFps, 15]]) {
        assert.equal(setting.isValid(1), true);
        assert.equal(setting.isValid(max), true);
        assert.equal(setting.isValid(0), false);
        assert.equal(setting.isValid(max + 1), false);
        assert.equal(setting.isValid(1.5), false);
    }
});

test("resolveUnique returns only a single matching element", () => {
    const a = {}, b = {};
    assert.equal(mod.resolveUnique([a, b], () => false), null);
    assert.equal(mod.resolveUnique([a, b], x => x === a), a);
    assert.equal(mod.resolveUnique([a, b], () => true), null);
});

test("waitForUnique resolves and disconnects observer", async () => {
    let queryResult = null; let disconnected = 0; let callback;
    globalThis.document = { body: {} };
    globalThis.MutationObserver = class { constructor(cb) { callback = cb; } observe() {} disconnect() { disconnected++; } };
    const promise = mod.waitForUnique(() => queryResult, 200);
    queryResult = { id: "one" }; callback([]);
    assert.deepEqual(await promise, { id: "one" });
    assert.equal(disconnected, 1);
});

test("waitForUnique rejects on abort and cleans observer", async () => {
    let disconnected = 0; globalThis.document = { body: {} };
    globalThis.MutationObserver = class { constructor() {} observe() {} disconnect() { disconnected++; } };
    const controller = new AbortController();
    const promise = mod.waitForUnique(() => null, 1000, controller.signal);
    controller.abort();
    await assert.rejects(promise, err => err?.name === "AbortError");
    assert.equal(disconnected, 1);
});

test("waitForUnique times out", async () => {
    globalThis.document = { body: {} };
    globalThis.MutationObserver = class { constructor() {} observe() {} disconnect() {} };
    await assert.rejects(mod.waitForUnique(() => null, 0), /Timed out/);
});

test("inactive picker labels distinguish German action and active streaming", () => {
    assert.equal(mod.isInactivePickerLabel(" Bildschirm übertragen "), true);
    assert.equal(mod.isInactivePickerLabel("Streaming beenden"), false);
    assert.equal(mod.isInactivePickerLabel("screen share"), true);
});

test("panel click guards active runs before native activation", async () => {
    const text = await (await import("node:fs/promises")).readFile(sourcePath, "utf8");
    assert.match(text, /quickButton\.addEventListener\([\s\S]*?activeRun \|\| stopped\) return;[\s\S]*?nativeAnchor\?\.isConnected/);
});

test("panel auto-share waits for a delayed native anchor without clicking twice", async () => {
    const text = await (await import("node:fs/promises")).readFile(sourcePath, "utf8");
    const flow = text.slice(text.indexOf("async function openPickerFromPanel"), text.indexOf("export function resolveUnique"));
    assert.match(flow, /nativeAnchor\s*=\s*await waitForUnique\([\s\S]*findScreenShareButton[\s\S]*findVoicePanelScope[\s\S]*3000/);
    assert.match(flow, /if \(panelAnchorActivated\) panelAnchorActivated = false;\n {8}else nativeAnchor\.click\(\);/);
});

test("source preserves picker safety and adjacency contracts", async () => {
    const text = await (await import("node:fs/promises")).readFile(sourcePath, "utf8");
    assert.doesNotMatch(text, /presentNativeScreenSharePicker|startApplicationStream|VOICE_STATE_UPDATES/);
    assert.doesNotMatch(text, /querySelector\([^)]*VOICE_STATE_UPDATES/);
    assert.match(text, /screenShareButton\.insertAdjacentElement\("afterend", quickButton\)/);
    assert.match(text, /textContent\?\.trim\(\)/);
});

function flowOps(log, deferred = false) {
    const gate = deferred ? new Promise(resolve => { flowOps.resolve = resolve; }) : Promise.resolve();
    return {
        openPickerFromPanel: async () => { log.push("openPickerFromPanel"); },
        getOpenPicker: async () => { log.push("getOpenPicker"); return {}; },
        selectFullScreen: async () => { log.push("selectFullScreen"); await gate; },
        selectVisibleFps: async () => { log.push("selectVisibleFps"); return { clicked: true }; },
        selectScreen: async () => { log.push("selectScreen"); },
        waitForSummary: async () => { log.push("waitForSummary"); return { ok: true }; }
    };
}

test("runSelectionFlow panel entry awaits each picker step", async () => {
    const log = [];
    const result = await mod.runSelectionFlow("panel", { screen: 1, fps: 5 }, flowOps(log), async () => {});
    assert.deepEqual(log, ["openPickerFromPanel", "selectFullScreen", "selectVisibleFps", "selectScreen", "waitForSummary"]);
    assert.deepEqual(result, { summary: { ok: true }, fps: { clicked: true } });
});

test("runSelectionFlow picker entry gets existing picker without opening panel", async () => {
    const log = [];
    await mod.runSelectionFlow("picker", { screen: 2, fps: 10 }, flowOps(log), async () => {});
    assert.equal(log[0], "getOpenPicker");
    assert.equal(log.includes("openPickerFromPanel"), false);
});

test("runSelectionFlow does not select screen before full-screen selection resolves", async () => {
    const log = [];
    const promise = mod.runSelectionFlow("panel", {}, flowOps(log, true), async () => {});
    await Promise.resolve();
    assert.deepEqual(log, ["openPickerFromPanel", "selectFullScreen"]);
    flowOps.resolve();
    await promise;
    assert.equal(log.includes("selectScreen"), true);
});

test("runSelectionFlow propagates FPS clicked result", async () => {
    const log = [];
    const ops = flowOps(log);
    ops.selectVisibleFps = async () => ({ clicked: false });
    const result = await mod.runSelectionFlow("picker", {}, ops, async () => {});
    assert.deepEqual(result.fps, { clicked: false });
});

test("runSelectionFlow rejects thrown and aborted operations", async () => {
    const thrown = flowOps([]); thrown.selectFullScreen = async () => { throw new Error("boom"); };
    await assert.rejects(mod.runSelectionFlow("panel", {}, thrown, async () => {}), /boom/);
    const controller = new AbortController(); controller.abort();
    await assert.rejects(mod.runSelectionFlow("panel", { signal: controller.signal }, flowOps([]), async () => {}), /Abort|abort/);
});

test("shared coordinator and observer safety contracts are explicit", async () => {
    const text = await (await import("node:fs/promises")).readFile(sourcePath, "utf8");
    assert.match(text, /startFlow\(["']panel["']\)/);
    assert.match(text, /startFlow\(["']picker["']\)/);
    assert.match(text, /container\.previousElementSibling !== optionsButton\) optionsButton\.insertAdjacentElement\("afterend", container\)/);
    assert.doesNotMatch(text, /panelObserver = new MutationObserver\(records =>[\s\S]{0,500}\\.click\(/);
});

test("normalizeAccessibleName canonicalizes accessible labels", () => {
    assert.equal(mod.normalizeAccessibleName("  Bildschirm   1  "), "bildschirm 1");
});

test("matchesScreenLabel rejects screen ten when screen one is requested", () => {
    assert.equal(mod.matchesScreenLabel("Bildschirm 1", 1), true);
    assert.equal(mod.matchesScreenLabel("Bildschirm 10", 1), false);
    assert.equal(mod.matchesScreenLabel("Screen 1", 1), true);
});

test("parseStreamSummary extracts German effective FPS for requested screen", () => {
    assert.deepEqual(mod.parseStreamSummary("Bildschirm 1 Quelle 15 FPS", 1), { effectiveFps: 15 });
    assert.equal(mod.parseStreamSummary("Bildschirm 2 Quelle 15 FPS", 1), null);
});

test("validateRequest rejects invalid screen and FPS values", () => {
    assert.doesNotThrow(() => mod.validateRequest(1, 5));
    assert.throws(() => mod.validateRequest(0, 5));
    assert.throws(() => mod.validateRequest(1, 16));
    assert.throws(() => mod.validateRequest(1.5, 5));
});

test("source selection resolves nested exact labels to one interactive ancestor", async () => {
    const text = await (await import("node:fs/promises")).readFile(sourcePath, "utf8");
    assert.match(text, /selectFullScreen[\s\S]*findScreenTarget/);
    assert.match(text, /findScreenTarget[\s\S]*matchesScreenLabel[\s\S]*ancestors/);
});

test("FPS selection includes semantic option controls", async () => {
    const text = await (await import("node:fs/promises")).readFile(sourcePath, "utf8");
    const start = text.indexOf("selectVisibleFps:");
    const end = text.indexOf("selectScreen:", start);
    assert.match(text.slice(start, end), /\[role=option\]/);
});

test("production selection adapter and lifecycle contracts are implemented", async () => {
    const text = await (await import("node:fs/promises")).readFile(sourcePath, "utf8");
    const adapter = text.slice(text.indexOf("export const selectionOps:"), text.indexOf("async function openPickerFromPanel"));
    assert.match(adapter, /openPickerFromPanel/);
    assert.match(adapter, /getOpenPicker[\s\S]*findPickerScope/);
    assert.match(adapter, /selectFullScreen[\s\S]*waitForUnique/);
    assert.match(adapter, /selectScreen[\s\S]*findScreenTarget[\s\S]*\.click/);
    assert.match(adapter, /waitForSummary/);
    assert.match(text, /getOpenPicker|findPickerScope/);
    assert.match(text, /selectFullScreen[\s\S]*waitForUnique/);
    const targetFn = text.slice(text.indexOf("function findScreenTarget"), text.indexOf("export const selectionOps:"));
    assert.match(targetFn, /matchesScreenLabel[\s\S]*ancestors[\s\S]*\.click|ancestors/);
    assert.match(text, /waitForSummary[\s\S]{0,300}parseStreamSummary/);
    assert.match(text, /startFlow/);
    assert.match(text, /AbortController/);
    assert.match(text, /finally/);
    assert.match(text, /stop\(\)[\s\S]{0,500}(abort|Abort)/);
    assert.match(text, /container\.previousElementSibling !== optionsButton\) optionsButton\.insertAdjacentElement\("afterend", container\)/);
    assert.doesNotMatch(text, /panelObserver = new MutationObserver\(records =>[\s\S]{0,500}\\.click\(/);
});

test("openPickerFromPanel snapshots baseline and awaits picker transition", async () => {
    const text = await (await import("node:fs/promises")).readFile(sourcePath, "utf8");
    const flow = text.slice(text.indexOf("async function openPickerFromPanel"), text.indexOf("export function resolveUnique"));
    assert.match(flow, /baseline[\s\S]*nativeAnchor[\s\S]*waitForUnique/);
});

test("findPickerScope requires the complete German picker label tuple", async () => {
    const text = await (await import("node:fs/promises")).readFile(sourcePath, "utf8");
    const scope = text.slice(text.indexOf("export function findPickerScope"), text.indexOf("export const selectionOps:"));
    for (const label of ["Anwendungen", "Gesamter Bildschirm", "Geräte", "Optionen"]) assert.match(scope, new RegExp(label));
    assert.match(scope, /parentElement/);
    assert.match(scope, /Map/);
});

test("selection flow removes stale and obsolete state-machine paths", async () => {
    const text = await (await import("node:fs/promises")).readFile(sourcePath, "utf8");
    assert.doesNotMatch(text, /armPickerFollowup|runPickerStateMachine|pickerLockTimer|reconcileTimer|machineInFlight/);
    assert.doesNotMatch(text, /return anchor\\.parentElement/);
});

test("default target voice channel is configurable", () => {
    assert.equal(mod.settings.targetVoiceChannel.default, "Your Voice Channel");
    assert.equal(mod.settings.autoShareOnJoin.default, true);
    assert.equal(mod.settings.autoShareOnJoin.type, "boolean");
});

test("auto-share ignores non-target, substring, and case-ambiguous channels when disabled or unmatched", () => {
    const lifecycle = mod.createAutoShareLifecycle({ targetChannel: "Your Voice Channel", autoShareOnJoin: false, share: () => {} });
    for (const channelName of ["Your Voice", "Your Voice Channel lounge", "your voice channel"]) {
        assert.equal(lifecycle.onVoiceStateChange({ channelName }), false);
    }
    assert.equal(lifecycle.onVoiceStateChange({ channelName: "Your Voice Channel" }), false);
});

test("auto-share lifecycle triggers once on first exact target transition", () => {
    let calls = 0;
    const lifecycle = mod.createAutoShareLifecycle({ targetChannel: "Your Voice Channel", share: () => { calls++; } });
    assert.equal(lifecycle.onStartup({ channelName: "Lobby" }), false);
    assert.equal(lifecycle.onVoiceStateChange({ channelName: "Your Voice Channel" }), true);
    assert.equal(calls, 1);
    assert.equal(lifecycle.onVoiceStateChange({ channelName: "Your Voice Channel" }), false);
    assert.equal(calls, 1);
});

test("plugin observes live target and auto-share setting changes without restart", async () => {
    const text = await (await import("node:fs/promises")).readFile(sourcePath, "utf8");
    const startBody = text.slice(text.indexOf("start()"), text.indexOf("stop()"));
    assert.match(startBody, /settings\.store\.(targetVoiceChannel|autoShareOnJoin)/);
    assert.match(startBody, /configKey[\s\S]*!== autoShareConfigKey[\s\S]*createAutoShareLifecycle/);
    assert.match(startBody, /current channel|getCurrentVoiceChannel/);
    assert.match(startBody, /share:\s*\(\)\s*=>\s*void startFlow\(["']panel["']\)/);
});

test("auto-share does not run on startup, runs once on entering target channel, and re-arms after leaving", () => {
    let calls = 0;
    const lifecycle = mod.createAutoShareLifecycle({ targetChannel: "Your Voice Channel", share: () => { calls++; } });
    assert.equal(lifecycle.onStartup({ channelName: "Your Voice Channel" }), false);
    assert.equal(lifecycle.onVoiceStateChange({ channelName: "Lobby" }), false);
    assert.equal(lifecycle.onVoiceStateChange({ channelName: "Your Voice Channel" }), true);
    assert.equal(calls, 1);
    assert.equal(lifecycle.onVoiceStateChange({ channelName: "Your Voice Channel" }), false);
    assert.equal(lifecycle.onVoiceStateChange({ channelName: "Lobby" }), false);
    assert.equal(lifecycle.onVoiceStateChange({ channelName: "Your Voice Channel" }), true);
    assert.equal(calls, 2);
});

test("quick control remains adjacent to native share and exposes a distinct channel-header trigger", () => {
    const controls = mod.createQuickShareControls({ nativeShare: { id: "native" }, channelHeader: { id: "header" } });
    assert.equal(controls.quickButton.previous, "native");
    assert.equal(controls.headerButton.trigger, "auto-share");
    assert.notEqual(controls.quickButton, controls.headerButton);
});

test("picker controls reconcile across applications, full-screen, and devices rerenders", () => {
    const controls = mod.createPickerControls({ screen: 2, fps: 12 });
    const first = controls.render({ tabs: ["Anwendungen", "Gesamter Bildschirm", "Geräte"] });
    const second = controls.render({ tabs: ["Gesamter Bildschirm", "Anwendungen", "Geräte"] });
    assert.equal(first.screen, 2);
    assert.equal(first.fps, 12);
    assert.deepEqual(second, first);
    assert.equal(controls.render({ tabs: ["Geräte", "Anwendungen", "Gesamter Bildschirm"] }).screen, 2);
});

test("custom picker exposes editable monitor and desired FPS while effective FPS starts unobserved", () => {
    const picker = mod.renderCustomPicker({ screen: 16, desiredFps: 15 });
    assert.equal(picker.monitor.value, 16);
    assert.equal(picker.desiredFps.value, 15);
    assert.equal(picker.effectiveFps, "unobserved");
    assert.equal(picker.monitor.min, 1);
    assert.equal(picker.monitor.max, 16);
    assert.equal(picker.desiredFps.min, 1);
    assert.equal(picker.desiredFps.max, 15);
});

test("picker renders desired and observed effective FPS separately without inferring effective value", () => {
    const before = mod.renderCustomPicker({ screen: 4, desiredFps: 12 });
    const after = mod.renderCustomPicker({ screen: 4, desiredFps: 12, observed: { screen: 4, effectiveFps: 7 } });
    assert.equal(before.desiredFps.value, 12);
    assert.equal(before.effectiveFps, "unobserved");
    assert.equal(after.desiredFps.value, 12);
    assert.equal(after.effectiveFps, 7);
    assert.notEqual(after.desiredFps.value, after.effectiveFps);
});

test("picker edits persist live settings across tab rerenders and reject out-of-range values", () => {
    const settings = { screen: 1, fps: 5 };
    const controls = mod.createPickerControls({ settings, setScreen: value => { settings.screen = value; }, setFps: value => { settings.fps = value; } });
    controls.onScreenChange(2);
    controls.onFpsChange(7);
    assert.deepEqual(settings, { screen: 2, fps: 7 });
    assert.throws(() => controls.onScreenChange(0));
    assert.throws(() => controls.onScreenChange(17));
    assert.throws(() => controls.onFpsChange(0));
    assert.throws(() => controls.onFpsChange(16));
    for (const tabs of [["Anwendungen"], ["Gesamter Bildschirm"], ["Geräte"]]) {
        const view = controls.render({ tabs });
        assert.equal(view.screen, 2);
        assert.equal(view.fps, 7);
    }
});

test("recoverable picker errors expose an explicit fallback without claiming success", () => {
    let opened = 0;
    const ui = mod.renderRecoverableError({ message: "Screen picker unavailable", openNativePicker: () => { opened++; } });
    assert.equal(ui.fallback.label, "Trotzdem teilen");
    assert.equal(ui.fallback.action, "share-anyway");
    assert.equal(ui.status, "error");
    assert.notEqual(ui.status, "success");
    ui.fallback.invoke();
    assert.equal(opened, 1);
    assert.equal(ui.status, "error");
});

test("quick-share controls have accessible labels and disable while running", () => {
    const idle = mod.quickShareControlState({ running: false, screen: 3 });
    const running = mod.quickShareControlState({ running: true, screen: 3 });
    assert.equal(idle.ariaLabel, "Stream screen 3");
    assert.equal(idle.disabled, false);
    assert.equal(running.ariaLabel, "Starting screen 3…");
    assert.equal(running.disabled, true);
});

test("channel-header trigger invokes injected share once and guards while running", () => {
    let calls = 0;
    const controls = mod.createQuickShareControls({ share: () => { calls++; } });
    controls.headerButton.click();
    controls.headerButton.click();
    assert.equal(calls, 1);
});

test("plugin lifecycle wires exact voice transitions and cleans the coordinator", async () => {
    const text = await (await import("node:fs/promises")).readFile(sourcePath, "utf8");
    assert.match(text, /start\(\)[\s\S]*createAutoShareLifecycle|autoShareLifecycle/);
    assert.match(text, /VOICE_STATE_UPDATES|voice state|setInterval|FluxDispatcher/);
    assert.match(text, /current channel|currentChannel|getCurrentVoiceChannel/);
    assert.match(text, /stop\(\)[\s\S]*autoShareLifecycle[\s\S]*(disconnect|dispose|clearInterval)/);
});

test("production injection mounts and removes a distinct channel-header control", async () => {
    const text = await (await import("node:fs/promises")).readFile(sourcePath, "utf8");
    assert.match(text, /channel.?header|header.?button/i);
    assert.match(text, /insertAdjacentElement|appendChild/);
    assert.match(text, /stop\(\)[\s\S]*header[\s\S]*remove/);
});

test("picker injection renders editable desired/effective status and reconciles rerenders", async () => {
    const text = await (await import("node:fs/promises")).readFile(sourcePath, "utf8");
    const body = text.slice(text.indexOf("function injectPickerQuickButton"), text.indexOf("let activeRun"));
    assert.match(body, /createElement\(["']input["']\)/g);
    assert.match(body, /createElement\(["']input["']\)/g);
    assert.match(body, /min\s*=\s*["']1|setAttribute\(["']min["']/);
    assert.match(body, /max\s*=\s*["']16|max\s*=\s*["']15/);
    assert.match(body, /addEventListener\(["'](?:input|change)["']/);
    assert.match(body, /settings\.store\.(?:screenNumber|desiredFps)/);
    assert.match(body, /desired|effective|unobserved/i);
});

test("startFlow mounts recoverable error dialog with native-picker fallback and cleanup", async () => {
    const text = await (await import("node:fs/promises")).readFile(sourcePath, "utf8");
    const catchBody = text.slice(text.indexOf("async function startFlow"), text.indexOf("function getCurrentVoiceChannel"));
    assert.match(catchBody, /renderRecoverableError|mountRecoverableDialog/);
    const dialogBody = text.slice(text.indexOf("function mountRecoverableDialog"), text.indexOf("function getCurrentVoiceChannel"));
    assert.match(dialogBody, /role["']\s*[,=]\s*["']dialog|setAttribute\(["']role["'],\s*["']dialog/);
    assert.match(dialogBody, /Retry/i);
    assert.match(dialogBody, /Trotzdem teilen/);
    assert.match(dialogBody, /Cancel|Abbrechen/i);
    assert.match(dialogBody, /recoverableDialog/);
});

test("effective FPS UI is updated only from an observed stream summary", async () => {
    const text = await (await import("node:fs/promises")).readFile(sourcePath, "utf8");
    assert.match(text, /parseStreamSummary[\s\S]*(effectiveFps|observed)/);
    assert.doesNotMatch(text, /effectiveFps\s*=\s*(?:request\.)?fps/);
});
