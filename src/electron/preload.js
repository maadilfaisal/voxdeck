"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const electron_1 = require("electron");
electron_1.contextBridge.exposeInMainWorld("opendive", {
    info: () => electron_1.ipcRenderer.invoke("opendive:info"),
    start: (payload) => electron_1.ipcRenderer.invoke("opendive:start", payload),
    stop: () => electron_1.ipcRenderer.invoke("opendive:stop"),
    voiceToggle: () => electron_1.ipcRenderer.invoke("opendive:voice-toggle"),
    quit: () => electron_1.ipcRenderer.invoke("opendive:quit"),
    audioChunk: (chunk) => electron_1.ipcRenderer.send("opendive:audio-chunk", chunk),
    audioError: (message) => electron_1.ipcRenderer.send("opendive:audio-error", message),
    resize: (width, height) => electron_1.ipcRenderer.send("opendive:resize", { width, height }),
    barInteractive: (on) => electron_1.ipcRenderer.send("opendive:bar-interactive", on),
    history: () => electron_1.ipcRenderer.invoke("opendive:history"),
    openSettings: () => electron_1.ipcRenderer.invoke("opendive:settings-open"),
    onboarding: () => electron_1.ipcRenderer.invoke("opendive:onboarding"),
    onboardingChecks: () => electron_1.ipcRenderer.invoke("opendive:onboarding-checks"),
    openOnboarding: (section) => electron_1.ipcRenderer.invoke("opendive:onboarding-open", section),
    keyReveal: (field) => electron_1.ipcRenderer.invoke("opendive:key-reveal", field),
    keyClear: (field) => electron_1.ipcRenderer.invoke("opendive:key-clear", field),
    closeOnboarding: () => electron_1.ipcRenderer.send("opendive:onboarding-close"),
    settings: () => electron_1.ipcRenderer.invoke("opendive:settings"),
    saveSettings: (patch) => electron_1.ipcRenderer.invoke("opendive:save-settings", patch),
    enableChromeAccessibility: () => electron_1.ipcRenderer.invoke("opendive:chrome-enable-accessibility"),
    installDependency: (id) => electron_1.ipcRenderer.invoke("opendive:install-dependency", id),
    copyText: (text) => electron_1.ipcRenderer.invoke("opendive:clipboard-write", text),
    clearHistory: () => electron_1.ipcRenderer.invoke("opendive:clear-history"),
    updateState: () => electron_1.ipcRenderer.invoke("opendive:update-state"),
    checkForUpdates: () => electron_1.ipcRenderer.invoke("opendive:update-check"),
    downloadUpdate: () => electron_1.ipcRenderer.invoke("opendive:update-download"),
    installUpdate: () => electron_1.ipcRenderer.invoke("opendive:update-install"),
    closeSettings: () => electron_1.ipcRenderer.send("opendive:settings-close"),
    confirmRespond: (id, approved) => electron_1.ipcRenderer.send("opendive:confirm-response", id, approved),
    onEvent: (cb) => {
        const listener = (_evt, event) => cb(event);
        electron_1.ipcRenderer.on("opendive:event", listener);
        return () => electron_1.ipcRenderer.removeListener("opendive:event", listener);
    },
});
electron_1.contextBridge.exposeInMainWorld("opendiveOverlay", {
    onOverlay: (cb) => {
        const listener = (_evt, event) => cb(event);
        electron_1.ipcRenderer.on("opendive:overlay", listener);
        return () => electron_1.ipcRenderer.removeListener("opendive:overlay", listener);
    },
});
