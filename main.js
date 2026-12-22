const path = require("path");
const fs = require("fs");
const { execFileSync } = require("child_process");
const { app, BrowserWindow, clipboard, dialog, ipcMain, safeStorage, shell } = require("electron");
const { pathToFileURL } = require("url");
const licenseCore = require("./license-core");
const { readLicenseFile } = require("./license-file");
const { createBackendClient } = require("./license-backend-client");

const iconPath = path.join(__dirname, "icon.ico");
const activationPagePath = path.join(__dirname, "public", "activation.html");
const activationPageUrl = pathToFileURL(activationPagePath).href;
const publicKeyPath = path.join(__dirname, "license-public-key.pem");
let licenseBackend;
try {
    licenseBackend = createBackendClient({
        baseUrl: process.env.LICENSE_BACKEND_URL
    });
}
catch (error) {
    licenseBackend = null;
    console.error("License backend configuration error:", {
        code: error.code,
        message: error.message
    });
}

function requireLicenseBackend() {
    if (!licenseBackend) {
        throw new Error(
            "License backend URL is not configured or invalid. Set LICENSE_BACKEND_URL to the deployed HTTPS backend URL."
        );
    }
    return licenseBackend;
}

function logBackendError(error, operation) {
    console.error(`License backend ${operation} failed:`, {
        code: error.code,
        status: error.status,
        causeCode: error.causeCode,
        causeName: error.cause && error.cause.name,
        causeMessage: error.cause && error.cause.message
    });
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if(!gotSingleInstanceLock){
    app.quit();
}
else{
    app.on("second-instance", ()=>{
        if(windowInstance && !windowInstance.isDestroyed()){
            if(windowInstance.isMinimized()){
                windowInstance.restore();
            }
            windowInstance.show();
            windowInstance.focus();
        }
    });
}

app.setAppUserModelId("com.billingpro.app");
app.disableHardwareAcceleration();

process.on("uncaughtException", err => {
    console.error("Unexpected app error:", err);
});

process.on("unhandledRejection", err => {
    console.error("Unhandled promise rejection:", err);
});

function readWindowsIdentifiers() {
    if (process.platform !== "win32") {
        return {
            available: false,
            error: "Billing Pro licensing is currently supported on Windows only."
        };
    }

    let identifiers = {};
    try {
        const output = execFileSync("powershell.exe", [
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "$ErrorActionPreference='Stop'; $p=Get-CimInstance Win32_ComputerSystemProduct; $b=Get-CimInstance Win32_BaseBoard; [pscustomobject]@{SystemUuid=$p.UUID;BaseboardSerial=$b.SerialNumber}|ConvertTo-Json -Compress"
        ], {
            encoding: "utf8",
            timeout: 10000,
            windowsHide: true
        });
        const parsed = JSON.parse(output.trim());
        if (parsed && typeof parsed === "object") {
            identifiers = parsed;
        }
    }
    catch (error) {
        console.warn("Firmware identifiers could not be read:", error.message);
    }

    if (!identifiers.machineGuid) {
        try {
            const registry = execFileSync("reg.exe", [
                "query",
                "HKLM\\SOFTWARE\\Microsoft\\Cryptography",
                "/v",
                "MachineGuid"
            ], {
                encoding: "utf8",
                timeout: 5000,
                windowsHide: true
            });
            const match = registry.match(/MachineGuid\s+REG_SZ\s+([^\r\n]+)/i);
            if (match) {
                identifiers.machineGuid = match[1].trim();
            }
        }
        catch (error) {
            console.warn("Windows installation identifier could not be read:", error.message);
        }
    }

    return licenseCore.createMachineIdentity({
        systemUuid: identifiers.SystemUuid,
        baseboardSerial: identifiers.BaseboardSerial,
        machineGuid: identifiers.machineGuid
    });
}

function getIdentityNotice(source) {
    if (source === "windows-install-id") {
        return "Firmware identifiers were unavailable. This fallback is tied to this Windows installation and may change after reinstalling Windows.";
    }
    if (source === "baseboard-serial") {
        return "This computer uses its motherboard serial as a fallback. Replacing the motherboard may change the Machine ID.";
    }
    return "This Machine ID is derived from a firmware identifier; raw hardware identifiers are not displayed.";
}

function createWindow(url) {
    const win = new BrowserWindow({
        width: 1280,
        height: 800,
        minWidth: 960,
        minHeight: 620,
        frame: true,
        resizable: true,
        maximizable: true,
        minimizable: true,
        closable: true,
        icon: iconPath,
        show: false,
        backgroundColor: "#ffffff",
        paintWhenInitiallyHidden: true,
        webPreferences: {
            preload: path.join(__dirname, "preload.js"),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            backgroundThrottling: false
        }
    });

    win.setTitle("Billing Pro");
    win.webContents.on("page-title-updated", event => event.preventDefault());
    win.loadURL(url);

    function refreshWindowFocus() {
        if (win.isDestroyed()) {
            return;
        }

        win.show();
        win.focus();
        win.webContents.focus();
        win.webContents.executeJavaScript(`
            requestAnimationFrame(() => {
                document.body.style.transform = "translateZ(0)";
                document.body.offsetHeight;
                document.body.style.transform = "";
            });
        `).catch(() => {});
    }

    win.once("ready-to-show", () => {
        win.maximize();
        win.show();
        refreshWindowFocus();
    });

    win.webContents.on("did-finish-load", () => {
        setTimeout(refreshWindowFocus, 100);
        setTimeout(refreshWindowFocus, 400);
    });

    return win;
}

const licenseFilePath = () => path.join(app.getPath("userData"), "license.dat");
const trialStateFilePath = () => path.join(app.getPath("userData"), "trial-state.dat");
let machineIdentity;
let windowInstance;
let serverInstance;
let trialMonitor;
let lastTrialObservedAt = null;

function logStartupEvent(event, details) {
    try {
        const logPath = path.join(app.getPath("userData"), "startup.log");
        fs.mkdirSync(path.dirname(logPath), { recursive: true });
        fs.appendFileSync(logPath, `${new Date().toISOString()} ${event} ${JSON.stringify(details || {})}\n`, {
            encoding: "utf8",
            mode: 0o600
        });
    }
    catch (error) {
        console.error("Billing Pro startup log could not be written:", error);
    }
}

function readLicenseStatus() {
    if (!machineIdentity || !machineIdentity.available) {
        return { state: "unavailable", message: machineIdentity && machineIdentity.error };
    }

    const now = Date.now();
    let status = licenseCore.inspectStoredLicense(
        licenseFilePath(),
        safeStorage,
        machineIdentity.fingerprint,
        publicKeyPath,
        trialStateFilePath(),
        now
    );

    if (status.state === "missing") {
        status = licenseCore.ensureAutomaticTrial(
            trialStateFilePath(),
            safeStorage,
            machineIdentity.fingerprint,
            now
        );
    }

    if (status.payload && status.payload.licenseType === licenseCore.TRIAL_LICENSE_TYPE) {
        if (lastTrialObservedAt !== null &&
            now < lastTrialObservedAt - licenseCore.TRIAL_CLOCK_ROLLBACK_TOLERANCE_MS) {
            return { ...status, state: "trial-clock-rollback" };
        }
        const effectiveNow = Math.max(now, lastTrialObservedAt || now);
        if (effectiveNow !== now) {
            status = licenseCore.inspectStoredLicense(
                licenseFilePath(),
                safeStorage,
                machineIdentity.fingerprint,
                publicKeyPath,
                trialStateFilePath(),
                effectiveNow
            );
        }
        lastTrialObservedAt = effectiveNow;
    }
    else if (status.state === "valid") {
        lastTrialObservedAt = null;
    }

    return status;
}

function ensureActivationSender(event) {
    if (!event.senderFrame || event.senderFrame.url !== activationPageUrl) {
        throw new Error("License activation is only available from the Billing Pro activation screen.");
    }
}

function getActivationMessage(status) {
    const messages = {
        missing: "Enter the license key you received after providing this Machine ID.",
        corrupt: "Saved license data cannot be read. Your business database has not been changed; paste your valid license to activate again.",
        invalid: "Saved license data did not pass signature verification. Paste a valid license key.",
        "machine-mismatch": "The saved license belongs to another computer. Billing Pro is not deleting or changing any business data.",
        "trial-expired": "Your 1-day Trial has expired. Enter a Permanent license to continue.",
        "trial-already-used": "A Trial has already been used on this computer. Importing another Trial cannot restart it. Enter a Permanent license to continue.",
        "trial-clock-rollback": "The computer clock moved backward. Trial access is blocked until the correct time is restored.",
        "trial-state-missing": "The saved Trial protection data is missing. A Trial cannot be restarted; enter a Permanent license to continue.",
        "trial-state-unavailable": status.message || "Trial protection data is unavailable. Billing Pro is blocked to protect the Trial.",
        "trial-state-full": "Trial protection storage is full. Contact the software provider.",
        "trial-clock-unavailable": "The computer time could not be verified. Trial access is blocked.",
        unavailable: status.message || "License activation cannot continue because secure storage or the Machine ID is unavailable."
    };
    return messages[status.state] || "License status could not be determined.";
}

function formatTrialRemaining(remainingMs) {
    const totalHours = Math.max(0, Math.ceil(remainingMs / 3600000));
    const days = Math.floor(totalHours / 24);
    const hours = totalHours % 24;
    return days > 0
        ? `${days}d ${hours}h`
        : `${hours}h`;
}

function updateWindowLicenseTitle(status) {
    if (!windowInstance || windowInstance.isDestroyed()) {
        return;
    }
    if (status.state === "valid" &&
        status.payload &&
        status.payload.licenseType === licenseCore.TRIAL_LICENSE_TYPE) {
        windowInstance.setTitle(`Billing Pro - Trial: ${formatTrialRemaining(status.remainingMs)} remaining`);
    }
    else {
        windowInstance.setTitle("Billing Pro");
    }
}

function stopBillingServer() {
    if (!serverInstance || !serverInstance.server) {
        serverInstance = null;
        return;
    }
    const runningServer = serverInstance.server;
    serverInstance = null;
    runningServer.close(error => {
        if (error) {
            console.error("Billing Pro server could not be closed after Trial access ended:", error);
        }
    });
    if (typeof runningServer.closeAllConnections === "function") {
        runningServer.closeAllConnections();
    }
}

function stopTrialMonitor() {
    if (trialMonitor) {
        clearInterval(trialMonitor);
        trialMonitor = null;
    }
}

function monitorTrialAccess() {
    stopTrialMonitor();
    trialMonitor = setInterval(() => {
        const status = readLicenseStatus();
        if (status.state === "valid") {
            updateWindowLicenseTitle(status);
            if (status.payload.licenseType === licenseCore.LICENSE_TYPE) {
                stopTrialMonitor();
            }
            return;
        }

        stopTrialMonitor();
        stopBillingServer();
        if (windowInstance && !windowInstance.isDestroyed()) {
            updateWindowLicenseTitle(status);
            windowInstance.loadURL(activationPageUrl).catch(error => {
                console.error("Billing Pro could not show the Trial status screen:", error);
            });
        }
    }, 1000);
    trialMonitor.unref();
}

async function openBillingApp() {
    const status = readLicenseStatus();
    logStartupEvent("license-status", { state: status.state, licenseType: status.payload && status.payload.licenseType });
    if (status.state !== "valid") {
        throw new Error(getActivationMessage(status));
    }

    try {
        if (!serverInstance) {
            logStartupEvent("express-starting", {});
            serverInstance = await require("./server")({ licenseValidated: true });
            logStartupEvent("express-started", { url: serverInstance.url });
        }
    }
    catch (error) {
        console.error("Billing Pro Express startup failed:", error);
        logStartupEvent("express-failed", { message: error.message, stack: error.stack });
        throw new Error(`Express server startup failed: ${error.message}`);
    }

    try {
        if (windowInstance && !windowInstance.isDestroyed()) {
            await windowInstance.loadURL(serverInstance.url);
            logStartupEvent("dashboard-loaded", { url: serverInstance.url });
        }
        else {
            windowInstance = createWindow(serverInstance.url);
            logStartupEvent("dashboard-window-created", { url: serverInstance.url });
        }
    }
    catch (error) {
        console.error("Billing Pro dashboard window load failed:", error);
        throw new Error(`Dashboard window load failed: ${error.message}`);
    }
    updateWindowLicenseTitle(status);
    if (status.payload.licenseType === licenseCore.TRIAL_LICENSE_TYPE) {
        registerTrialWithBackend(status).catch(error => {
            logStartupEvent("trial-registration-failed", { message: error.message });
        });
        monitorTrialAccess();
    }

    else {
        stopTrialMonitor();
    }
}

async function registerTrialWithBackend(status) {
    if (!status || status.payload?.licenseType !== licenseCore.TRIAL_LICENSE_TYPE) {
        return;
    }
    if (!licenseBackend) {
        return;
    }
    const response = await licenseBackend.request("/api/trials/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            deviceFingerprint: machineIdentity.fingerprint
        })
    });
    if (response.status < 200 || response.status >= 300) {
        throw new Error(`Trial registration failed (${response.status}).`);
    }
}

ipcMain.handle("billingpro-license:activation-info", event => {
    ensureActivationSender(event);
    const status = readLicenseStatus();
    return {
        productName: licenseCore.PRODUCT_NAME,
        machineId: machineIdentity && machineIdentity.available ? machineIdentity.fingerprint : "",
        machineIdSource: machineIdentity && machineIdentity.source,
        machineIdNotice: machineIdentity && machineIdentity.available
            ? getIdentityNotice(machineIdentity.source)
            : machineIdentity && machineIdentity.error,
        status: status.state,
        licenseType: status.payload && status.payload.licenseType,
        trialRemainingMs: status.remainingMs,
        message: getActivationMessage(status)
    };
});

ipcMain.handle("billingpro-license:copy-machine-id", event => {
    ensureActivationSender(event);
    if (!machineIdentity || !machineIdentity.available) {
        throw new Error("Machine ID is not available to copy.");
    }

    clipboard.writeText(machineIdentity.fingerprint);
    return true;
});

ipcMain.handle("billingpro-license:pricing", async event => {
    ensureActivationSender(event);
    try {
        const response = await requireLicenseBackend().request("/api/pricing");
        return response.json;
    }
    catch (error) {
        logBackendError(error, "pricing");
        throw error;
    }
});

ipcMain.handle("billingpro-license:purchase", async (event, email) => {
    ensureActivationSender(event);
    if (!machineIdentity || !machineIdentity.available) {
        throw new Error("A usable Machine ID is unavailable.");
    }
    if (typeof email !== "string" || !email.includes("@")) {
        throw new Error("Enter a valid customer email.");
    }
    let order;
    try {
        const response = await requireLicenseBackend().request("/api/orders", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                customerEmail: email.trim(),
                deviceFingerprint: machineIdentity.fingerprint
            })
        });
        order = response.json;
    }
    catch (error) {
        logBackendError(error, "purchase order creation");
        throw error;
    }
    const checkoutUrl = new URL(requireLicenseBackend().url("/checkout"));
    checkoutUrl.searchParams.set("orderId", order.orderId);
    checkoutUrl.searchParams.set("keyId", order.keyId);
    checkoutUrl.searchParams.set("customerEmail", email.trim());
    checkoutUrl.searchParams.set("deviceFingerprint", machineIdentity.fingerprint);
    await shell.openExternal(checkoutUrl.href);
    return { success: true, orderId: order.orderId, email: email.trim() };
});

ipcMain.handle("billingpro-license:check-purchase", async (event, request) => {
    ensureActivationSender(event);
    if (!machineIdentity || !machineIdentity.available || !request?.orderId || !request?.email) {
        return { pending: true };
    }
    const statusUrl = new URL(requireLicenseBackend().url("/api/licensing/status"));
    statusUrl.searchParams.set("orderId", request.orderId);
    statusUrl.searchParams.set("customerEmail", request.email);
    statusUrl.searchParams.set("deviceFingerprint", machineIdentity.fingerprint);
    let response;
    try {
        response = await requireLicenseBackend().request(
            `${statusUrl.pathname}${statusUrl.search}`,
            { allowStatuses: [202] }
        );
    }
    catch (error) {
        logBackendError(error, "payment status check");
        throw error;
    }
    if (response.status === 202) {
        return { pending: true };
    }
    const licence = response.json;
    return activateLicenseKey(licence.licenseKey);
});

ipcMain.handle("billingpro-license:restore", async (event, request) => {
    ensureActivationSender(event);
    if (!machineIdentity || !machineIdentity.available || !request?.email || !request?.paymentId) {
        throw new Error("Enter the purchase email and payment ID.");
    }
    let licence;
    try {
        const response = await requireLicenseBackend().request("/api/licensing/restore", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                customerEmail: request.email.trim(),
                paymentId: request.paymentId.trim(),
                deviceFingerprint: machineIdentity.fingerprint
            })
        });
        licence = response.json;
    }
    catch (error) {
        logBackendError(error, "licence restore");
        throw error;
    }
    return activateLicenseKey(licence.licenseKey);
});

function activateLicenseKey(submittedKey) {
    if (typeof submittedKey !== "string" || !submittedKey.trim()) {
        return { success: false, message: "Paste the license key before activating." };
    }
    if (submittedKey.length > 32768) {
        return { success: false, message: "The license key or file is too large to verify." };
    }
    if (!machineIdentity || !machineIdentity.available) {
        return {
            success: false,
            message: machineIdentity && machineIdentity.error
                ? `${machineIdentity.error} Contact support; do not share raw hardware identifiers.`
                : "A usable Machine ID could not be generated."
        };
    }

    const licenseKey = submittedKey.replace(/\s/g, "");
    const verification = licenseCore.verifyLicense(
        licenseKey,
        machineIdentity.fingerprint,
        publicKeyPath
    );

    if (!verification.valid) {
        const messages = {
            "invalid-license": "The license key is incomplete or malformed.",
            "invalid-signature": "The license signature is invalid or the license data has been modified.",
            "machine-mismatch": "This license is registered to another computer. Activation failed.",
            "public-key-unavailable": "Billing Pro's public verification key is missing or damaged. Reinstall Billing Pro from the official installer."
        };
        return {
            success: false,
            message: messages[verification.reason] || "The license could not be verified."
        };
    }

    if (verification.payload.productName !== licenseCore.PRODUCT_NAME) {
        return { success: false, message: "This license was not issued for Billing Pro." };
    }
    const licenseType = verification.payload.licenseType;
    let trialActivation = null;
    if (licenseType === licenseCore.TRIAL_LICENSE_TYPE) {
        const currentStatus = readLicenseStatus();
        if (currentStatus.state === "valid" &&
            currentStatus.payload.licenseType === licenseCore.LICENSE_TYPE) {
            return {
                success: false,
                message: "A Permanent license is already active. A Trial cannot replace it."
            };
        }

        const savedLicense = licenseCore.readStoredLicense(licenseFilePath(), safeStorage);
        if (savedLicense.state === "loaded") {
            const savedVerification = licenseCore.verifyLicense(
                savedLicense.licenseKey,
                machineIdentity.fingerprint,
                publicKeyPath
            );
            if (savedVerification.valid &&
                savedVerification.payload.licenseType === licenseCore.TRIAL_LICENSE_TYPE &&
                licenseCore.readTrialState(trialStateFilePath(), safeStorage).state === "missing") {
                return {
                    success: false,
                    message: "Trial activation data is missing. This Trial cannot be restarted; enter a Permanent license to continue."
                };
            }
        }

        trialActivation = licenseCore.startTrial(
            trialStateFilePath(),
            safeStorage,
            verification.payload,
            machineIdentity.fingerprint
        );
        if (trialActivation.state !== "valid") {
            const trialMessages = {
                "trial-expired": "This Trial has expired. Import a Permanent license to continue.",
                "trial-already-used": "A Trial has already been used on this computer. Importing another Trial cannot restart it.",
                "trial-clock-rollback": "The computer clock moved backward. Restore the correct time; the Trial remains locked.",
                "trial-state-unavailable": trialActivation.message ||
                    "Windows secure storage is unavailable. The Trial was not activated.",
                "trial-state-full": "Trial protection storage is full. Contact the software provider.",
                "trial-clock-unavailable": "The computer time could not be verified. The Trial was not activated."
            };
            return {
                success: false,
                message: trialMessages[trialActivation.state] ||
                    "The Trial could not be activated on this computer."
            };
        }
    }

    if (licenseType !== licenseCore.LICENSE_TYPE &&
        licenseType !== licenseCore.TRIAL_LICENSE_TYPE) {
        return { success: false, message: "This license type is not supported by Billing Pro." };
    }

    try {
        licenseCore.writeStoredLicense(licenseFilePath(), licenseKey, safeStorage);
    }
    catch (error) {
        console.error("License storage failed:", error);
        if (trialActivation && trialActivation.created) {
            try {
                licenseCore.rollbackTrialStart(
                    trialStateFilePath(),
                    safeStorage,
                    machineIdentity.fingerprint,
                    verification.payload.licenseId,
                    trialActivation.activatedAt
                );
            }
            catch (rollbackError) {
                console.error("New Trial marker could not be rolled back after storage failure:", rollbackError);
            }
        }
        return {
            success: false,
            message: `The license is valid, but secure storage failed: ${error.message}`
        };
    }

    lastTrialObservedAt = licenseType === licenseCore.TRIAL_LICENSE_TYPE
        ? trialActivation.activatedAt
        : null;
    return {
        success: true,
        licenseType,
        expiresAt: trialActivation && trialActivation.expiresAt,
        remainingMs: trialActivation && trialActivation.remainingMs
    };
}

ipcMain.handle("billingpro-license:activate", (event, submittedKey) => {
    ensureActivationSender(event);
    return activateLicenseKey(submittedKey);
});

ipcMain.handle("billingpro-license:import-file", async event => {
    ensureActivationSender(event);

    try {
        const selection = await dialog.showOpenDialog(windowInstance, {
            title: "Import Billing Pro license",
            properties: ["openFile"],
            filters: [{ name: "Billing Pro license", extensions: ["lic"] }]
        });
        if (selection.canceled || selection.filePaths.length === 0) {
            return { success: false, canceled: true };
        }

        return activateLicenseKey(readLicenseFile(selection.filePaths[0]));
    }
    catch (error) {
        return {
            success: false,
            message: error.message || "The selected license file could not be imported."
        };
    }
});

ipcMain.handle("billingpro-license:open-app", async event => {
    ensureActivationSender(event);
    if (readLicenseStatus().state !== "valid") {
        return {
            success: false,
            message: "Billing Pro cannot open until this computer has a valid saved license."
        };
    }

    try {
        await openBillingApp();
        return { success: true };
    }
    catch (error) {
        console.error("Billing Pro could not start after activation:", error);
        return {
            success: false,
            message: `Your license was verified and saved, but Billing Pro could not start: ${error.message}`
        };
    }
});

app.whenReady().then(async () => {
    if(!gotSingleInstanceLock){
        app.quit();
        return;
    }
    logStartupEvent("electron-ready", { packaged: app.isPackaged });
    machineIdentity = readWindowsIdentifiers();
    const status = readLicenseStatus();
    if (status.state === "valid") {
        try {
            await openBillingApp();
        }
        catch (error) {
            console.error("Billing Pro startup failed:", error);
            windowInstance = createWindow(activationPageUrl);
        }
        return;
    }

    windowInstance = createWindow(activationPageUrl);
});

app.on("window-all-closed", () => {
    stopTrialMonitor();
    app.quit();
});
