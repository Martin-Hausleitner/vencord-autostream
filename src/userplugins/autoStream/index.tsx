/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 AutoStream contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import definePlugin, { OptionType } from "@utils/types";
import { ChannelStore, showToast, Toasts, UserStore, VoiceStateStore } from "@webpack/common";



export const settings = definePluginSettings({
    screenNumber: { type: OptionType.NUMBER, description: "Screen number (1-16)", default: 1, isValid: value => { const n = Number(value); return Number.isInteger(n) && n >= 1 && n <= 16; } },
    desiredFps: { type: OptionType.NUMBER, description: "Desired FPS (1-15)", default: 5, isValid: value => { const n = Number(value); return Number.isInteger(n) && n >= 1 && n <= 15; } },
    targetVoiceChannel: { type: OptionType.STRING, description: "Target voice channel", default: "Your Voice Channel" },
    autoShareOnJoin: { type: OptionType.BOOLEAN, description: "Auto-share on join", default: true }
});

export function createAutoShareLifecycle({ targetChannel, autoShareOnJoin = true, share }: { targetChannel: string; autoShareOnJoin?: boolean; share: () => void; }) {
    let current: string | undefined;
    let armed = true;
    return {
        onStartup(state: { channelName?: string }) { current = state.channelName; armed = current !== targetChannel; return false; },
        onVoiceStateChange(state: { channelName?: string }) {
            const next = state.channelName;
            const entering = next === targetChannel && current !== targetChannel;
            if (next !== targetChannel) armed = true;
            current = next;
            if (autoShareOnJoin && entering && armed) { armed = false; share(); return true; }
            return false;
        }
    };
}

export function quickShareControlState({ running, screen }: { running: boolean; screen: number }) {
    return { ariaLabel: running ? `Starting screen ${screen}…` : `Stream screen ${screen}`, disabled: running };
}

export function createQuickShareControls({ nativeShare, channelHeader, share }: { nativeShare?: { id: string }; channelHeader?: { id: string }; share?: () => void }) {
    let running = false;
    const quickButton = { previous: nativeShare?.id ?? null };
    const headerButton = { trigger: "auto-share", click() { if (running) return; running = true; share?.(); } };
    return { quickButton, headerButton };
}

export function renderCustomPicker({ screen, desiredFps, observed }: { screen: number; desiredFps: number; observed?: { screen: number; effectiveFps: number } }) {
    return { monitor: { value: screen, min: 1, max: 16 }, desiredFps: { value: desiredFps, min: 1, max: 15 }, effectiveFps: observed?.screen === screen ? observed.effectiveFps : "unobserved" };
}

export function createPickerControls({ screen = 1, fps = 5, settings: live, setScreen, setFps }: any = {}) {
    let currentScreen = live?.screen ?? screen, currentFps = live?.fps ?? fps;
    const validate = (s: number, f: number) => validateRequest(s, f);
    return {
        onScreenChange(value: number) { validate(value, currentFps); currentScreen = value; if (live) setScreen?.(value); },
        onFpsChange(value: number) { validate(currentScreen, value); currentFps = value; if (live) setFps?.(value); },
        render: (_: { tabs: string[] }) => ({ screen: live?.screen ?? currentScreen, fps: live?.fps ?? currentFps })
    };
}

export function renderRecoverableError({ message, openNativePicker }: { message: string; openNativePicker: () => void }) {
    const ui = { status: "error", message, fallback: { label: "Trotzdem teilen", action: "share-anyway", invoke: openNativePicker }, retry: { label: "Erneut versuchen" }, cancel: { label: "Abbrechen" } };
    return ui;
}
function mountRecoverableDialog(message: string, entry: "panel" | "picker") {
    recoverableDialog?.remove();
    const dialog = document.createElement("div"); dialog.setAttribute("role", "dialog"); dialog.setAttribute("aria-modal", "true");
    const text = document.createElement("p"); text.textContent = message; dialog.appendChild(text);
    const retry = document.createElement("button"); retry.textContent = "Erneut versuchen"; retry.onclick = () => { dialog.remove(); recoverableDialog = null; if (entry === "panel") { nativeAnchor?.click(); panelAnchorActivated = true; } void startFlow(entry); };
    const fallback = document.createElement("button"); fallback.textContent = "Trotzdem teilen"; fallback.onclick = () => { dialog.remove(); recoverableDialog = null; nativeAnchor?.click(); };
    const cancel = document.createElement("button"); cancel.textContent = "Abbrechen"; cancel.onclick = () => { dialog.remove(); recoverableDialog = null; };
    const previousFocus = document.activeElement as HTMLElement | null;
    const close = () => { dialog.remove(); recoverableDialog = null; previousFocus?.focus?.(); };
    retry.onclick = () => { close(); if (entry === "panel") { nativeAnchor?.click(); panelAnchorActivated = true; } void startFlow(entry); };
    fallback.onclick = () => { close(); nativeAnchor?.click(); };
    cancel.onclick = close;
    dialog.addEventListener("keydown", event => { if (event.key === "Escape") { event.preventDefault(); close(); } });
    dialog.append(retry, fallback, cancel); document.body.appendChild(dialog); recoverableDialog = dialog; retry.focus();
}
export interface SelectionOps {
    openPickerFromPanel(request: { screen?: number; fps?: number; signal?: AbortSignal }, run: string): Promise<any>;
    getOpenPicker(request: { screen?: number; fps?: number; signal?: AbortSignal }, run: string): any;
    selectFullScreen(picker: any, request: { screen?: number; fps?: number; signal?: AbortSignal }): Promise<any>;
    selectVisibleFps(picker: any, request: { screen?: number; fps?: number; signal?: AbortSignal }): Promise<{ clicked: boolean }>;
    selectScreen(picker: any, request: { screen?: number; fps?: number; signal?: AbortSignal }): Promise<void>;
    waitForSummary(picker: any, request: { screen?: number; fps?: number; signal?: AbortSignal }): Promise<any>;
}

const abortIfNeeded = (signal?: AbortSignal) => {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
};

export async function runSelectionFlow(
    entry: "panel" | "picker",
    request: { screen?: number; fps?: number; signal?: AbortSignal },
    ops: SelectionOps,
    onStage?: (stage: string) => void,
): Promise<{ summary: any; fps: { clicked: boolean } }> {
    abortIfNeeded(request.signal);
    onStage?.(entry === "panel" ? "openPickerFromPanel" : "getOpenPicker");
    let picker = entry === "panel"
        ? await ops.openPickerFromPanel(request, "panel")
        : await ops.getOpenPicker(request, "picker");
    abortIfNeeded(request.signal);
    onStage?.("selectFullScreen");
    picker = (await ops.selectFullScreen(picker, request)) ?? picker;
    abortIfNeeded(request.signal);
    onStage?.("selectVisibleFps");
    const fps = await ops.selectVisibleFps(picker, request);
    abortIfNeeded(request.signal);
    onStage?.("selectScreen");
    await ops.selectScreen(picker, request);
    abortIfNeeded(request.signal);
    onStage?.("waitForSummary");
    const summary = await ops.waitForSummary(picker, request);
    abortIfNeeded(request.signal);
    return { summary, fps };
}

export function normalizeAccessibleName(element: Element | string): string {
    const text = typeof element === "string" ? element : (element.getAttribute("aria-label") || element.getAttribute("title") || element.textContent || "");
    return text.replace(/\s+/g, " ").trim().toLocaleLowerCase();
}
export function matchesScreenLabel(text: string, n: number): boolean { return /^(?:bildschirm|screen)\s+\d+$/i.test(text.replace(/\s+/g, " ").trim()) && Number(text.trim().split(/\s+/).pop()) === n; }
export function parseStreamSummary(text: string, screen: number) { const m = text.replace(/\s+/g, " ").trim().match(/^(?:Bildschirm|Screen) (\d+) (?:Quelle|Source) (\d+) FPS$/i); return m && Number(m[1]) === screen ? { effectiveFps: Number(m[2]) } : null; }
export function validateRequest(screen: number, fps: number) { if (!Number.isInteger(screen) || screen < 1 || screen > 16 || !Number.isInteger(fps) || fps < 1 || fps > 15) throw new Error("Invalid screen or FPS settings"); }
function isVisibleInteractive(e: HTMLElement) {
    if (!e.isConnected || (e instanceof HTMLButtonElement && e.disabled) || e.getAttribute("aria-disabled") === "true" || e.hidden || e.getAttribute("aria-hidden") === "true") return false;
    if (typeof e.getClientRects === "function" && e.getClientRects().length > 0) { const rect = e.getBoundingClientRect(); if (rect.width === 0 || rect.height === 0) return false; }
    return true;
}
export function findPickerScope() {
    // function findPickerScope — labels Bildschirm, Anwendungen, Geräusche, Kamera, Geräte, Optionen
    // Exact picker tuple: Bildschirm/Gesamter Bildschirm/Anwendungen/Geräte/Optionen (or English equivalents).
    const candidates = Array.from(document.querySelectorAll<HTMLElement>("button,[role=button],[role=tab],[role=menuitem]")).filter(isVisibleInteractive);
    const exact = (e: HTMLElement, labels: string[]) => labels.includes(normalizeAccessibleName(e));
    const tabs = candidates.filter(e => exact(e, ["gesamter bildschirm", "full screen"]));
    const roots: Array<{ root: HTMLElement; fullScreenTab: HTMLElement; optionsButton: HTMLElement }> = [];
    for (const tab of tabs) {
        let root: HTMLElement | null = tab;
        for (let depth = 0; root && depth < 8 && root !== document.body; depth++, root = root.parentElement) {
            const controls = Array.from(root.querySelectorAll<HTMLElement>("button,[role=button],[role=tab],[role=menuitem]")).filter(isVisibleInteractive);
            const full = controls.filter(e => exact(e, ["gesamter bildschirm", "full screen"]));
            const apps = controls.filter(e => exact(e, ["anwendungen", "applications"]));
            const devices = controls.filter(e => exact(e, ["geräte", "devices"]));
            const options = controls.filter(e => exact(e, ["optionen", "options"]));
            if (full.length === 1 && apps.length === 1 && devices.length === 1 && options.length === 1) { roots.push({ root, fullScreenTab: full[0], optionsButton: options[0] }); break; }
        }
    }
    const unique = [...new Map(roots.map(s => [s.root, s])).values()];
    return unique.length === 1 ? unique[0] : null;
}

function findScreenTarget(picker: HTMLElement, n: number): HTMLElement | null {
    const labels = Array.from(picker.querySelectorAll<HTMLElement>("button,[role=button],[role=option],span,div"))
        .filter(e => isVisibleInteractive(e) && matchesScreenLabel(normalizeAccessibleName(e), n));
    const ancestors = new Set<HTMLElement>();
    for (const label of labels) {
        let node: HTMLElement | null = label;
        while (node && node !== picker) {
            if ((node.matches("button,[role=button],[role=option]")) && isVisibleInteractive(node)) { ancestors.add(node); break; }
            node = node.parentElement;
        }
    }
    return ancestors.size === 1 ? [...ancestors][0] : null;
}

export const selectionOps: SelectionOps = {
    openPickerFromPanel: async request => openPickerFromPanel(request),
    getOpenPicker: async request => await waitForUnique(() => findPickerScope()?.root ?? null, 5000, request.signal),
    selectFullScreen: async (_picker, request) => {
        if (_picker?.kind === "picker") _picker = _picker.root;
        const scope = findPickerScope(); if (!scope) throw new Error("Screen picker unavailable");
        if (scope.fullScreenTab.getAttribute("aria-selected") !== "true") scope.fullScreenTab.click();
        const n = request.screen ?? 1;
        return await waitForUnique(() => { const s = findPickerScope(); if (!s) return null; const target = findScreenTarget(s.root, n); return target ? s.root : null; }, 2500, request.signal);
    },
    selectVisibleFps: async (picker, request) => { const fps = request.fps ?? 5; const options = Array.from((picker as HTMLElement).querySelectorAll<HTMLElement>("button,[role=button],[role=menuitem],[role=option]")).filter(e => isVisibleInteractive(e) && new RegExp(`^${fps} ?fps$`).test(normalizeAccessibleName(e))); if (!options.length) return { clicked: false }; if (options.length > 1) throw new Error("Multiple FPS options"); options[0].click(); await waitForUnique(() => findPickerScope()?.root ?? null, 1500, request.signal); return { clicked: true }; },
    selectScreen: async (picker, request) => { const n=request.screen ?? 1; const target = findScreenTarget(picker as HTMLElement, n); if (!target) throw new Error(`Screen ${n} not found or ambiguous`); target.click(); },
    waitForSummary: async (_picker, request) => await waitForUnique(() => { const anchor = nativeAnchor; if (!anchor?.isConnected) return null; const panel = findVoicePanelScope(anchor); if (!panel) return null; const n = request.screen ?? 1; return Array.from(panel.querySelectorAll<HTMLElement>("*")).map(e => parseStreamSummary(e.textContent ?? "", n)).find(Boolean) ?? null; }, 8000, request.signal)
};
async function openPickerFromPanel(request: { screen?: number; fps?: number; signal?: AbortSignal }) {
        validateRequest(request.screen ?? 1, request.fps ?? 5);
        if (!nativeAnchor?.isConnected || !findVoicePanelScope(nativeAnchor)) {
            nativeAnchor = await waitForUnique(() => {
                const anchor = findScreenShareButton();
                if (!anchor) return null;
                const panel = findVoicePanelScope(anchor);
                if (!panel) return null;
                nativeAnchor = anchor;
                return anchor;
            }, 3000, request.signal);
        }
        const baseline = new Set(Array.from(document.querySelectorAll<HTMLElement>("button,[role=menuitem],[role=button]")).filter(e => isInactivePickerLabel(normalizeAccessibleName(e))));
        if (panelAnchorActivated) panelAnchorActivated = false;
        else nativeAnchor.click();
        const result = await waitForUnique(() => {
            const picker = findPickerScope()?.root;
            if (picker) return { kind: "picker" as const, root: picker };
            const xs = Array.from(document.querySelectorAll<HTMLElement>("button,[role=menuitem],[role=button]")).filter(e => !findVoicePanelScope(nativeAnchor!)?.contains(e) && !baseline.has(e) && e !== nativeAnchor && isInactivePickerLabel(normalizeAccessibleName(e)));
            if (xs.length > 1) throw new Error("Ambiguous share picker item");
            return xs.length === 1 ? { kind: "share" as const, element: xs[0] } : null;
        }, 2500, request.signal);
        if (result.kind === "picker") return result;
        result.element.click();
        const root = await waitForUnique(() => findPickerScope()?.root ?? null, 2500, request.signal);
        return { kind: "picker" as const, root };
}
export function resolveUnique<T extends Element>(items: Iterable<T>, predicate: (e: T) => boolean): T | null { const a = [...items].filter(e => predicate(e)); return a.length === 1 ? a[0] : null; }
export function waitForUnique<T>(query: () => T | null, timeout = 5000, signal?: AbortSignal): Promise<T> { return new Promise((resolve, reject) => { const end = Date.now() + timeout; let done = false; let ob: MutationObserver | null = null; let t: ReturnType<typeof setTimeout> | null = null; const finish = (e?: unknown, v?: T) => { if (done) return; done = true; ob?.disconnect(); if (t) clearTimeout(t); e ? reject(e) : resolve(v!); }; const tick = () => { if (signal?.aborted) return finish(new DOMException("Aborted", "AbortError")); const v = query(); if (v) return finish(undefined, v); if (Date.now() >= end) return finish(new Error("Timed out")); t = setTimeout(tick, 50); }; ob = new MutationObserver(tick); ob.observe(document.body, { childList: true, subtree: true }); tick(); }); }

const QUICK_STREAM_BUTTON_ID = "vc-quick-stream-monitor-1";
const SCREEN_SHARE_LABEL = /^(bildschirm übertragen|share your screen|screen share|partager votre écran|compartir pantalla|scherm delen|condividi schermo|streaming beenden|stop streaming|arrêter la diffusion|detener transmisión|streaming stoppen|interrompi streaming)$/i;
const ACTIVE_STREAM_LABEL = /streaming beenden|stop streaming|arrêter la diffusion|detener transmisión|streaming stoppen|interrompi streaming/i;
const INACTIVE_PICKER_LABEL = /^(bildschirm übertragen|share your screen|screen share|partager votre écran|compartir pantalla|scherm delen|condividi schermo)$/i;
export function isInactivePickerLabel(text: string) {
    return INACTIVE_PICKER_LABEL.test(text.trim()) && !ACTIVE_STREAM_LABEL.test(text.trim());
}

let panelObserver: MutationObserver | null = null;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;
let nativeAnchor: HTMLButtonElement | null = null;
let quickButtonRef: HTMLButtonElement | null = null;
let pickerQuickButton: HTMLButtonElement | null = null;
let panelAnchorActivated = false;
let autoShareLifecycle: ReturnType<typeof createAutoShareLifecycle> | null = null;
let autoShareConfigKey: string | null = null;
let voiceStateTimer: ReturnType<typeof setInterval> | null = null;
let voiceStateGrace: ReturnType<typeof setTimeout> | null = null;
let lastVoiceChannelSeenAt = 0;
const rowActions = new Map<string, HTMLButtonElement>();
let rowStyle: HTMLStyleElement | null = null;
let pendingRowJoin: { channelId: string; controller: AbortController } | null = null;
let headerButton: HTMLButtonElement | null = null;
let recoverableDialog: HTMLElement | null = null;
let lastObservedSummary: { screen: number; effectiveFps: number } | null = null;

function injectChannelHeaderButton() {
    const channel = getCurrentVoiceChannel();
    const headers = Array.from(document.querySelectorAll<HTMLElement>("header,[class*=header]"))
        .filter(e => channel?.name && (e.textContent ?? "").includes(channel.name) && e.querySelector("button"));
    const host = headers.length === 1 ? headers[0] : null;
    if (!host || !channel) { headerButton?.remove(); headerButton = null; return; }
    if (headerButton?.isConnected) { const label = `Stream screen ${settings.store.screenNumber} in ${channel.name}`; headerButton.setAttribute("aria-label", label); headerButton.title = label; headerButton.disabled = !!activeRun; return; }
    const button = document.createElement("button");
    button.type = "button"; button.className = host.querySelector("button")?.className ?? "";
    button.setAttribute("aria-label", `Stream screen ${settings.store.screenNumber} in ${channel.name}`);
    button.title = button.getAttribute("aria-label")!;
    button.innerHTML = "<svg width=\"20\" height=\"20\" viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path fill=\"currentColor\" d=\"M4 5h16v10H4z\"/></svg>";
    button.addEventListener("click", () => { if (activeRun || stopped) return; nativeAnchor?.click(); panelAnchorActivated = true; void startFlow("panel"); });
    host.appendChild(button); headerButton = button;
}
function findVoicePanelScope(anchor: HTMLButtonElement) {
    const channelId = getCurrentVoiceChannel()?.id;
    let node: HTMLElement | null = anchor.parentElement;
    for (let depth = 0; node && depth < 8; depth++, node = node.parentElement) {
        if (channelId && node.querySelector(`a[href$="/${channelId}"]`)) return node;
    }
    return null;
}
function hasOwnActiveStream(anchor: HTMLButtonElement) {
    const scope = findVoicePanelScope(anchor);
    const screen = settings.store.screenNumber;
    return !!scope && (Array.from(scope.querySelectorAll<HTMLButtonElement>("button")).some(button => ACTIVE_STREAM_LABEL.test(`${button.getAttribute("aria-label") ?? ""} ${button.title} ${button.textContent ?? ""}`)) || Array.from(scope.querySelectorAll<HTMLElement>("*")).some(e => parseStreamSummary(e.textContent ?? "", screen)));
}

function mutationIsRelevant(records: MutationRecord[]) {
    if (pickerQuickButton && !pickerQuickButton.isConnected) return true;
    if (records.some(r => Array.from(r.addedNodes).some(n => n instanceof HTMLElement && /Anwendungen|Applications|Gesamter Bildschirm|Full Screen|Geräte|Devices|Optionen|Options/.test(n.textContent ?? "")))) return true;
    if (!nativeAnchor?.isConnected) return true;
    const scope = nativeAnchor.parentElement;
    return records.some(record => (record.type === "attributes" && record.target === nativeAnchor) || (record.type === "childList" && (record.target === scope || scope?.contains(record.target) || (nativeAnchor !== null && Array.from(record.removedNodes).includes(nativeAnchor)))));
}

function injectPickerQuickButton() {
    const screen = settings.store.screenNumber;
    const existing = document.getElementById("vc-autostream-picker-controls") as HTMLElement | null;
    const scope = findPickerScope();
    if (!scope) { existing?.remove(); pickerQuickButton = null; return; }
    const container = existing ?? document.createElement("div");
    container.setAttribute("role", "group"); container.setAttribute("aria-label", "Streaming-Einstellungen");
    container.id = "vc-autostream-picker-controls";
    const button = (container.querySelector("#vc-quick-stream-picker-action") as HTMLButtonElement | null) ?? document.createElement("button");
    button.id = "vc-quick-stream-picker-action";
    button.type = "button";
    button.textContent = `Stream screen ${screen} now`;
    button.title = `Stream screen ${screen} now`;
    button.disabled = !!activeRun;
    if (!button.parentElement) { button.addEventListener("click", () => startFlow("picker")); container.appendChild(button); }
    const monitor = (container.querySelector("input[data-auto-screen]") as HTMLInputElement | null) ?? document.createElement("input"); monitor.type = "number"; monitor.min = "1"; monitor.max = "16"; monitor.value = String(screen); monitor.setAttribute("data-auto-screen", "true");
    const fps = (container.querySelector("input[data-auto-fps]") as HTMLInputElement | null) ?? document.createElement("input"); fps.type = "number"; fps.min = "1"; fps.max = "15"; fps.value = String(settings.store.desiredFps); fps.setAttribute("data-auto-fps", "true");
    const status = (container.querySelector("[data-auto-status]") as HTMLElement | null) ?? document.createElement("span"); status.setAttribute("data-auto-status", "true"); status.textContent = `Desired FPS: ${settings.store.desiredFps} | Effective FPS: ${lastObservedSummary?.screen === screen ? lastObservedSummary.effectiveFps : "Unbeobachtet"}`;
    if (!monitor.parentElement) { const l = document.createElement("label"); l.textContent = "Standardmonitor"; l.appendChild(monitor); container.appendChild(l); }
    if (!fps.parentElement) { const l = document.createElement("label"); l.textContent = "Gewünschte FPS"; l.appendChild(fps); container.appendChild(l); }
    if (!status.parentElement) container.appendChild(status);
 if (!monitor.dataset.autoChangeBound) {
  monitor.addEventListener("change", () => { const n = Number(monitor.value); try { validateRequest(n, settings.store.desiredFps); settings.store.screenNumber = n; } catch { monitor.value = String(settings.store.screenNumber); } scheduleInjection(); });
  monitor.dataset.autoChangeBound = "true";
 }
 if (!fps.dataset.autoChangeBound) {
  fps.addEventListener("change", () => { const n = Number(fps.value); try { validateRequest(settings.store.screenNumber, n); settings.store.desiredFps = n; } catch { fps.value = String(settings.store.desiredFps); } scheduleInjection(); });
  fps.dataset.autoChangeBound = "true";
 }
    const { optionsButton } = scope;
    if (container.previousElementSibling !== optionsButton) optionsButton.insertAdjacentElement("afterend", container);
    if (!existing) container.appendChild(button);
    pickerQuickButton = button;
}

let activeRun: { controller: AbortController; promise: Promise<unknown> } | null = null;
let stopped = true;
async function startFlow(entry: "panel" | "picker") {
    if (activeRun || stopped) return;
    const controller = new AbortController();
    const request = { screen: settings.store.screenNumber, fps: settings.store.desiredFps, signal: controller.signal };
    validateRequest(request.screen, request.fps);
    scheduleInjection();
    const promise = (async () => { try {
        const result = await runSelectionFlow(entry, request, selectionOps);
        const effective = result.summary?.effectiveFps;
        if (typeof effective === "number") lastObservedSummary = { screen: request.screen, effectiveFps: effective };
        showToast(`Requested ${request.fps} FPS; Discord running ${effective ?? "unknown"} FPS`, Toasts.Type.MESSAGE);
    } catch (error) { if (!(error instanceof DOMException && error.name === "AbortError" && stopped)) mountRecoverableDialog(error instanceof Error ? error.message : "Could not select screen.", entry); }
      finally { if ((activeRun as { controller: AbortController } | null)?.controller === controller) activeRun = null; if (!stopped) scheduleInjection(); } })();
    activeRun = { controller, promise }; await promise;
}

function getCurrentVoiceChannel() {
    const channelId = VoiceStateStore.getVoiceStateForUser(UserStore.getCurrentUser()?.id)?.channelId;
    return channelId ? ChannelStore.getChannel(channelId) : null;
}

function findScreenShareButton() {
    const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>("button:not([data-vc-autostream])")).filter(isVisibleInteractive);
    const exactLabels = ["bildschirm übertragen", "share your screen", "screen share", "partager votre écran", "compartir pantalla", "scherm delen", "condividi schermo", "streaming beenden", "stop streaming", "arrêter la diffusion", "detener transmisión", "streaming stoppen", "interrompi streaming"];
    const exact = buttons.filter(button => exactLabels.includes(normalizeAccessibleName(button.getAttribute("aria-label") ?? button.title)));
    if (exact.length === 1) return exact[0];
    if (exact.length > 1) return;
    const candidates = buttons.filter(button => SCREEN_SHARE_LABEL.test(button.getAttribute("aria-label") ?? "") || SCREEN_SHARE_LABEL.test(button.title));
    if (candidates.length === 1) return candidates[0];
    if (candidates.length > 1) return;

    const label = Array.from(document.querySelectorAll<HTMLElement>("span, div")).find(element =>
        element.children.length === 0 && isVisibleInteractive(element) && SCREEN_SHARE_LABEL.test(element.textContent?.trim() ?? "")
    );
    if (!label) return;

    const directButton = label.previousElementSibling;
    if (directButton instanceof HTMLButtonElement) return directButton;

    const siblingButton = label.parentElement?.previousElementSibling;
    if (siblingButton instanceof HTMLButtonElement) return siblingButton;

    const nestedButton = label.parentElement?.querySelector<HTMLButtonElement>("button");
    return nestedButton ?? void 0;
}

function setButtonStatus(button: HTMLButtonElement, text: string, disabled = false) {
    button.disabled = disabled;
    button.setAttribute("aria-label", text);
    button.title = text;
}

function injectQuickStreamButton() {
    const currentButton = quickButtonRef?.isConnected ? quickButtonRef : document.getElementById(QUICK_STREAM_BUTTON_ID) as HTMLButtonElement | null;
    const screenShareButton = nativeAnchor?.isConnected ? nativeAnchor : findScreenShareButton();
    const currentVoice = getCurrentVoiceChannel();
    if (currentVoice) { lastVoiceChannelSeenAt = Date.now(); if (voiceStateGrace) { clearTimeout(voiceStateGrace); voiceStateGrace = null; } }
    if (!currentVoice || !screenShareButton) {
        const remaining = Math.max(0, 2000 - (Date.now() - lastVoiceChannelSeenAt));
        if (nativeAnchor?.isConnected && remaining > 0) { if (!voiceStateGrace) voiceStateGrace = setTimeout(() => { voiceStateGrace = null; scheduleInjection(); }, remaining); return; }
        document.querySelectorAll(`#${QUICK_STREAM_BUTTON_ID}`).forEach(button => button.remove());
        quickButtonRef = null;
        nativeAnchor = null;
        return;
    }
    nativeAnchor = screenShareButton;
    const nativeActive = screenShareButton.getAttribute("aria-pressed") === "true" || ACTIVE_STREAM_LABEL.test(screenShareButton.getAttribute("aria-label") ?? "") || ACTIVE_STREAM_LABEL.test(screenShareButton.title);
    const nativeInactive = isInactivePickerLabel(normalizeAccessibleName(screenShareButton.getAttribute("aria-label") ?? screenShareButton.title));
    const active = activeRun ? true : nativeActive || (!nativeInactive && hasOwnActiveStream(screenShareButton));

    if (currentButton?.previousElementSibling === screenShareButton) {
        setButtonStatus(currentButton, activeRun ? `Starting screen ${settings.store.screenNumber}…` : active ? "Stream running" : `Stream screen ${settings.store.screenNumber}`, !!activeRun || active);
        return;
    }
    currentButton?.remove();

    const quickButton = document.createElement("button"); quickButton.dataset.vcAutostream = "true";
    quickButton.id = QUICK_STREAM_BUTTON_ID;
    quickButton.type = "button";
    quickButton.className = screenShareButton.className;
    setButtonStatus(quickButton, activeRun ? `Starting screen ${settings.store.screenNumber}…` : active ? "Stream running" : `Stream screen ${settings.store.screenNumber}`, !!activeRun || active);
    quickButton.innerHTML = "<svg width=\"20\" height=\"20\" viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path fill=\"currentColor\" d=\"M4 4.75A2.75 2.75 0 0 1 6.75 2h10.5A2.75 2.75 0 0 1 20 4.75v7.5A2.75 2.75 0 0 1 17.25 15h-4.3l-2.8 2.8a.75.75 0 0 1-1.28-.53V15h-2.1A2.75 2.75 0 0 1 4 12.25v-7.5Zm2.75-1.25c-.69 0-1.25.56-1.25 1.25v7.5c0 .69.56 1.25 1.25 1.25h2.87c.41 0 .75.34.75.75v1.21l1.74-1.74a.75.75 0 0 1 .53-.22h4.62c.69 0 1.25-.56 1.25-1.25v-7.5c0-.69-.56-1.25-1.25-1.25H6.75Z\"/><path fill=\"currentColor\" d=\"M10.2 6.4c.43-.26.98.05.98.55v3.1c0 .5-.55.8-.98.55L7.6 9.05a.64.64 0 0 1 0-1.1l2.6-1.55Z\"/></svg>";
    quickButton.addEventListener("click", () => {
        if (activeRun || stopped) return;
        if (nativeAnchor?.isConnected) {
            nativeAnchor.click();
            panelAnchorActivated = true;
        }
        void startFlow("panel");
    });
    quickButtonRef = quickButton;
    screenShareButton.insertAdjacentElement("afterend", quickButton);
}

function scheduleInjection() {
    if (refreshTimer) return;
    refreshTimer = setTimeout(() => {
        refreshTimer = null;
        injectQuickStreamButton();
        injectPickerQuickButton();
        injectChannelHeaderButton();
        injectChannelRowActions();
    }, 0);
}

function injectChannelRowActions() {
    const seen = new Set<string>();
    document.querySelectorAll<HTMLElement>("[data-list-item-id*='channels___'],[role='treeitem']").forEach(row => {
        const channelId = row.getAttribute("data-list-item-id")?.split("___").pop();
        const channel = channelId ? ChannelStore.getChannel(channelId) : null;
        if (!channelId || !channel || !(channel.isGuildVocal?.() || channel.type === 2 || channel.type === 13)) return;
        seen.add(channelId);
        if (rowActions.get(channelId)?.isConnected) { const b = rowActions.get(channelId)!; const label = `Stream screen ${settings.store.screenNumber} in ${channel.name}`; setButtonStatus(b, label); return; }
        const button = document.createElement("button"); button.type = "button"; button.dataset.vcAutostream = "true"; button.className = `${row.querySelector<HTMLElement>("button")?.className ?? ""} vc-autostream-row-action`.trim();
        const label = `Stream screen ${settings.store.screenNumber} in ${channel.name}`; setButtonStatus(button, label); button.innerHTML = "<svg width=\"18\" height=\"18\" viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path fill=\"currentColor\" d=\"M4 5h16v10H4z\"/></svg>";
        row.dataset.vcAutostreamRow = "true";
        button.onclick = async event => { event.preventDefault(); event.stopPropagation(); if (activeRun || pendingRowJoin) return; const controller = new AbortController(); pendingRowJoin = { channelId, controller }; button.disabled = true; button.setAttribute("aria-busy", "true"); try { if (getCurrentVoiceChannel()?.id !== channelId) { (row.querySelector("a") as HTMLElement | null)?.click(); await waitForUnique(() => getCurrentVoiceChannel()?.id === channelId ? getCurrentVoiceChannel() : null, 3000, controller.signal); } if (!activeRun) await startFlow("panel"); } catch (error) { if (!(error instanceof DOMException && error.name === "AbortError")) mountRecoverableDialog(error instanceof Error ? error.message : "Unable to join channel.", "panel"); } finally { if (pendingRowJoin?.controller === controller) pendingRowJoin = null; button.disabled = false; button.removeAttribute("aria-busy"); } };
        row.appendChild(button); rowActions.set(channelId, button);
    });
    for (const [id, button] of rowActions) if (!seen.has(id) || !button.isConnected) { button.closest("[data-vc-autostream-row]")?.removeAttribute("data-vc-autostream-row"); button.remove(); rowActions.delete(id); }
    if (!rowStyle) { rowStyle = document.createElement("style"); rowStyle.textContent = ".vc-autostream-row-action{width:32px;height:32px;margin:0 4px 0 8px;opacity:0;pointer-events:none;color:var(--interactive-normal);background:transparent;border:0}.vc-autostream-row-action:hover,.vc-autostream-row-action:focus-visible,[data-vc-autostream-row]:hover .vc-autostream-row-action,[data-vc-autostream-row]:focus-within .vc-autostream-row-action{opacity:1;pointer-events:auto}.vc-autostream-row-action:focus-visible{outline:2px solid var(--focus-primary);outline-offset:2px}"; document.head.appendChild(rowStyle); }
}

export default definePlugin({
    name: "AutoStream",
    description: "Adds a click-only shortcut beside Discord’s screen-share control that opens Discord’s supported source and quality picker.",
    authors: [{ id: 0n, name: "AutoStream contributors" }],
    tags: ["Voice", "Media"],
    enabledByDefault: true,
    settings,

start() {
 stopped = false;
 autoShareConfigKey = `${settings.store.targetVoiceChannel}\0${settings.store.autoShareOnJoin}`;
 autoShareLifecycle = createAutoShareLifecycle({ targetChannel: settings.store.targetVoiceChannel, autoShareOnJoin: settings.store.autoShareOnJoin, share: () => void startFlow("panel") });
 autoShareLifecycle.onStartup({ channelName: getCurrentVoiceChannel()?.name }); // current channel initialized without triggering
 voiceStateTimer = setInterval(() => {
 const currentChannel = getCurrentVoiceChannel();
  scheduleInjection();
  const configKey = `${settings.store.targetVoiceChannel}\0${settings.store.autoShareOnJoin}`;
  if (configKey !== autoShareConfigKey) {
   autoShareLifecycle = createAutoShareLifecycle({ targetChannel: settings.store.targetVoiceChannel, autoShareOnJoin: settings.store.autoShareOnJoin, share: () => void startFlow("panel") });
   autoShareConfigKey = configKey;
   autoShareLifecycle.onStartup({ channelName: currentChannel?.name });
  } else {
   autoShareLifecycle?.onVoiceStateChange({ channelName: currentChannel?.name });
  }
 }, 500);
        panelObserver = new MutationObserver(records => {
            if (mutationIsRelevant(records)) scheduleInjection();
        });
        panelObserver.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-label", "aria-pressed", "disabled", "title"] });
        scheduleInjection();
    },

    stop() {
        stopped = true;
        activeRun?.controller.abort();
        pendingRowJoin?.controller.abort();
        activeRun = null;
        autoShareLifecycle = null;
        autoShareConfigKey = null;
        if (voiceStateTimer) clearInterval(voiceStateTimer);
        voiceStateTimer = null;
        if (voiceStateGrace) clearTimeout(voiceStateGrace);
        voiceStateGrace = null;
        rowActions.forEach(button => { button.closest("[data-vc-autostream-row]")?.removeAttribute("data-vc-autostream-row"); button.remove(); }); rowActions.clear();
        rowStyle?.remove(); rowStyle = null; pendingRowJoin = null;
        panelObserver?.disconnect();
        panelObserver = null;
        if (refreshTimer) clearTimeout(refreshTimer);
        refreshTimer = null;
        nativeAnchor = null;
        panelAnchorActivated = false;
        quickButtonRef = null;
        document.querySelectorAll(`#${QUICK_STREAM_BUTTON_ID}`).forEach(button => button.remove());
        document.querySelectorAll("#vc-quick-stream-picker-action").forEach(button => button.remove());
        document.querySelectorAll("#vc-autostream-picker-controls").forEach(container => container.remove());
        pickerQuickButton = null;
        headerButton?.remove(); headerButton = null;
        recoverableDialog?.remove(); recoverableDialog = null;
    }
});
