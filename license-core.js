const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const PRODUCT_NAME = "Billing Pro";
const LICENSE_TYPE = "Lifetime";
const TRIAL_LICENSE_TYPE = "Trial";
const TRIAL_DURATION_MS = 7 * 24 * 60 * 60 * 1000;
const TRIAL_CLOCK_ROLLBACK_TOLERANCE_MS = 5 * 60 * 1000;
const TRIAL_STATE_PERSIST_INTERVAL_MS = 60 * 1000;
const TRIAL_STATE_MAX_ENTRIES = 250;

function normalizeIdentifier(value) {
    if (typeof value !== "string") {
        return null;
    }

    const normalized = value.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (!normalized || /^(0+|F+|UNKNOWN.*|DEFAULT.*|NONE|NOTSPECIFIED.*|TOBEFILLED.*|SYSTEMSERIALNUMBER|OEMSTRING)$/.test(normalized)) {
        return null;
    }

    return normalized;
}

function createMachineIdentity(identifiers) {
    const candidates = [
        ["firmware-uuid", identifiers && identifiers.systemUuid],
        ["baseboard-serial", identifiers && identifiers.baseboardSerial],
        ["windows-install-id", identifiers && identifiers.machineGuid]
    ];
    const selected = candidates.find(([, value]) => normalizeIdentifier(value));

    if (!selected) {
        return {
            available: false,
            error: "No usable Windows system identifier was found."
        };
    }

    const [source, value] = selected;
    const normalized = normalizeIdentifier(value);
    const fingerprint = crypto
        .createHash("sha256")
        .update(`billingpro|windows|${source}|${normalized}`, "utf8")
        .digest("hex");

    return {
        available: true,
        fingerprint,
        source
    };
}

function createLicensePayload({
    licenseId,
    machineFingerprint,
    productName = PRODUCT_NAME,
    licenseType = LICENSE_TYPE,
    issuedAt = new Date().toISOString(),
    customerReference
}) {
    const payload = {
        licenseId,
        machineFingerprint,
        productName,
        licenseType,
        issuedAt
    };

    if (customerReference) {
        payload.customerReference = customerReference;
    }

    return payload;
}

function validatePayload(payload) {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
        return false;
    }

    const allowedKeys = new Set([
        "licenseId",
        "machineFingerprint",
        "productName",
        "licenseType",
        "issuedAt",
        "customerReference"
    ]);

    if (Object.keys(payload).some(key => !allowedKeys.has(key))) {
        return false;
    }

    return typeof payload.licenseId === "string" &&
        payload.licenseId.length >= 8 &&
        payload.licenseId.length <= 80 &&
        /^[a-f0-9]{64}$/.test(payload.machineFingerprint || "") &&
        payload.productName === PRODUCT_NAME &&
        (payload.licenseType === LICENSE_TYPE || payload.licenseType === TRIAL_LICENSE_TYPE) &&
        typeof payload.issuedAt === "string" &&
        Number.isFinite(Date.parse(payload.issuedAt)) &&
        (payload.customerReference === undefined ||
            (typeof payload.customerReference === "string" && payload.customerReference.length <= 120));
}

function signingPayload(payload) {
    const ordered = {
        licenseId: payload.licenseId,
        machineFingerprint: payload.machineFingerprint,
        productName: payload.productName,
        licenseType: payload.licenseType,
        issuedAt: payload.issuedAt
    };
    if (payload.customerReference !== undefined) {
        ordered.customerReference = payload.customerReference;
    }
    return JSON.stringify(ordered);
}

function issueLicense(payload, privateKey) {
    if (!validatePayload(payload)) {
        throw new Error("Cannot sign invalid license data.");
    }

    const signature = crypto.sign(
        null,
        Buffer.from(signingPayload(payload), "utf8"),
        privateKey
    );
    const envelope = {
        payload: JSON.parse(signingPayload(payload)),
        signature: signature.toString("base64")
    };

    return Buffer.from(JSON.stringify(envelope), "utf8").toString("base64url");
}

function decodeLicenseKey(licenseKey) {
    if (typeof licenseKey !== "string" ||
        licenseKey.length > 16384 ||
        !/^[A-Za-z0-9_-]+$/.test(licenseKey)) {
        return null;
    }

    try {
        const decoded = Buffer.from(licenseKey, "base64url");
        if (decoded.toString("base64url") !== licenseKey) {
            return null;
        }
        return JSON.parse(decoded.toString("utf8"));
    }
    catch {
        return null;
    }
}

function verifyLicense(licenseKey, machineFingerprint, publicKey) {
    const envelope = decodeLicenseKey(licenseKey);
    if (!envelope ||
        Object.keys(envelope).length !== 2 ||
        !Object.prototype.hasOwnProperty.call(envelope, "payload") ||
        !Object.prototype.hasOwnProperty.call(envelope, "signature") ||
        !validatePayload(envelope.payload) ||
        typeof envelope.signature !== "string") {
        return { valid: false, reason: "invalid-license" };
    }

    let signature;
    try {
        signature = Buffer.from(envelope.signature, "base64");
    }
    catch {
        return { valid: false, reason: "invalid-signature" };
    }

    let verificationKey = publicKey;
    if (typeof publicKey === "string" && !publicKey.includes("-----BEGIN")) {
        try {
            verificationKey = fs.readFileSync(publicKey);
        }
        catch {
            return { valid: false, reason: "public-key-unavailable" };
        }
    }

    let signatureValid;
    try {
        signatureValid = crypto.verify(
            null,
            Buffer.from(signingPayload(envelope.payload), "utf8"),
            verificationKey,
            signature
        );
    }
    catch {
        return { valid: false, reason: "public-key-unavailable" };
    }
    if (!signatureValid) {
        return { valid: false, reason: "invalid-signature" };
    }

    if (envelope.payload.machineFingerprint !== machineFingerprint) {
        return { valid: false, reason: "machine-mismatch" };
    }

    return {
        valid: true,
        payload: envelope.payload
    };
}

function readStoredLicense(filePath, safeStorage) {
    if (!fs.existsSync(filePath)) {
        return { state: "missing" };
    }

    try {
        if (!safeStorage.isEncryptionAvailable()) {
            return {
                state: "unavailable",
                message: "Windows secure storage is not available on this computer."
            };
        }

        const stored = JSON.parse(fs.readFileSync(filePath, "utf8"));
        if (stored.version !== 1 || typeof stored.encrypted !== "string") {
            return { state: "corrupt" };
        }

        const encrypted = Buffer.from(stored.encrypted, "base64");
        if (!encrypted.length || encrypted.toString("base64") !== stored.encrypted) {
            return { state: "corrupt" };
        }

        return {
            state: "loaded",
            licenseKey: safeStorage.decryptString(encrypted)
        };
    }
    catch {
        return { state: "corrupt" };
    }
}

function writeStoredLicense(filePath, licenseKey, safeStorage) {
    if (!safeStorage.isEncryptionAvailable()) {
        throw new Error("Windows secure storage is not available; the license was not saved.");
    }

    const encrypted = safeStorage.encryptString(licenseKey);
    const directory = path.dirname(filePath);
    fs.mkdirSync(directory, { recursive: true });

    const temporaryPath = `${filePath}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
    try {
        fs.writeFileSync(temporaryPath, JSON.stringify({
            version: 1,
            encrypted: encrypted.toString("base64")
        }), { encoding: "utf8", mode: 0o600 });
        fs.renameSync(temporaryPath, filePath);
    }
    catch (error) {
        try {
            fs.rmSync(temporaryPath, { force: true });
        }
        catch {
            // Preserve the original storage error.
        }
        throw error;
    }
}

function isTrialRecord(record) {
    return record &&
        typeof record === "object" &&
        Object.keys(record).length === 5 &&
        typeof record.licenseId === "string" &&
        record.licenseId.length >= 8 &&
        record.licenseId.length <= 80 &&
        /^[a-f0-9]{64}$/.test(record.machineFingerprint || "") &&
        Number.isSafeInteger(record.activatedAt) &&
        Number.isSafeInteger(record.expiresAt) &&
        Number.isSafeInteger(record.lastSeenAt) &&
        record.expiresAt === record.activatedAt + TRIAL_DURATION_MS &&
        record.lastSeenAt >= record.activatedAt;
}

function isTrialStateMap(trials) {
    if (!trials || typeof trials !== "object" || Array.isArray(trials)) {
        return false;
    }

    const entries = Object.entries(trials);
    return entries.length <= TRIAL_STATE_MAX_ENTRIES &&
        entries.every(([fingerprint, record]) =>
            /^[a-f0-9]{64}$/.test(fingerprint) &&
            isTrialRecord(record) &&
            record.machineFingerprint === fingerprint
        );
}

function readTrialState(filePath, safeStorage) {
    if (!filePath || !fs.existsSync(filePath)) {
        return { state: "missing" };
    }
    if (!safeStorage || !safeStorage.isEncryptionAvailable()) {
        return {
            state: "unavailable",
            message: "Windows secure storage is not available for Trial protection."
        };
    }

    try {
        const stats = fs.statSync(filePath);
        if (!stats.isFile() || stats.size > 65536) {
            return { state: "corrupt" };
        }
        const stored = JSON.parse(fs.readFileSync(filePath, "utf8"));
        if (!stored || Object.keys(stored).length !== 2 ||
            stored.version !== 1 || typeof stored.encrypted !== "string") {
            return { state: "corrupt" };
        }
        const encrypted = Buffer.from(stored.encrypted, "base64");
        if (!encrypted.length || encrypted.toString("base64") !== stored.encrypted) {
            return { state: "corrupt" };
        }
        const decoded = JSON.parse(safeStorage.decryptString(encrypted));
        if (!decoded || Object.keys(decoded).length !== 2 ||
            decoded.version !== 1 || !isTrialStateMap(decoded.trials)) {
            return { state: "corrupt" };
        }
        return { state: "loaded", trials: decoded.trials };
    }
    catch {
        return { state: "corrupt" };
    }
}

function writeTrialState(filePath, safeStorage, trials) {
    if (!safeStorage || !safeStorage.isEncryptionAvailable()) {
        throw new Error("Windows secure storage is not available; Trial protection was not saved.");
    }
    if (!isTrialStateMap(trials)) {
        throw new Error("Trial protection data is invalid and was not saved.");
    }

    const encrypted = safeStorage.encryptString(JSON.stringify({ version: 1, trials }));
    const directory = path.dirname(filePath);
    fs.mkdirSync(directory, { recursive: true });

    const temporaryPath = `${filePath}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
    try {
        fs.writeFileSync(temporaryPath, JSON.stringify({
            version: 1,
            encrypted: encrypted.toString("base64")
        }), { encoding: "utf8", mode: 0o600, flag: "wx" });
        fs.renameSync(temporaryPath, filePath);
    }
    catch (error) {
        try {
            fs.rmSync(temporaryPath, { force: true });
        }
        catch {
            // Preserve the original storage error.
        }
        throw error;
    }
}

function evaluateTrialRecord(filePath, safeStorage, trials, payload, machineFingerprint, now) {
    const record = trials[machineFingerprint];
    if (!record) {
        return { state: "trial-not-activated" };
    }
    if (record.licenseId !== payload.licenseId ||
        record.machineFingerprint !== machineFingerprint) {
        return { state: "trial-already-used" };
    }
    if (!Number.isSafeInteger(now)) {
        return { state: "trial-clock-unavailable" };
    }
    if (now < record.lastSeenAt - TRIAL_CLOCK_ROLLBACK_TOLERANCE_MS) {
        return { state: "trial-clock-rollback" };
    }

    const effectiveNow = Math.max(now, record.lastSeenAt);
    const updatedRecord = { ...record, lastSeenAt: effectiveNow };
    const expired = effectiveNow >= record.expiresAt;
    if (expired || effectiveNow - record.lastSeenAt >= TRIAL_STATE_PERSIST_INTERVAL_MS) {
        try {
            writeTrialState(filePath, safeStorage, {
                ...trials,
                [machineFingerprint]: updatedRecord
            });
        }
        catch {
            return {
                state: "trial-state-unavailable",
                message: "Trial protection data could not be saved. Billing Pro is blocked to protect the trial."
            };
        }
    }

    if (expired) {
        return {
            state: "trial-expired",
            expiresAt: record.expiresAt
        };
    }
    return {
        state: "valid",
        activatedAt: record.activatedAt,
        expiresAt: record.expiresAt,
        remainingMs: record.expiresAt - effectiveNow
    };
}

function startTrial(filePath, safeStorage, payload, machineFingerprint, now = Date.now()) {
    if (!payload || payload.licenseType !== TRIAL_LICENSE_TYPE ||
        payload.machineFingerprint !== machineFingerprint) {
        return { state: "invalid-license" };
    }

    if (!Number.isSafeInteger(now)) {
        return { state: "trial-clock-unavailable" };
    }

    const stored = readTrialState(filePath, safeStorage);
    if (stored.state !== "missing" && stored.state !== "loaded") {
        return { state: "trial-state-unavailable", message: stored.message };
    }
    const trials = stored.state === "loaded" ? stored.trials : {};
    const existing = trials[machineFingerprint];
    if (existing) {
        if (existing.licenseId !== payload.licenseId) {
            return { state: "trial-already-used" };
        }
        return {
            ...evaluateTrialRecord(
                filePath,
                safeStorage,
                trials,
                payload,
                machineFingerprint,
                now
            ),
            created: false
        };
    }

    if (Object.keys(trials).length >= TRIAL_STATE_MAX_ENTRIES) {
        return { state: "trial-state-full" };
    }

    const record = {
        licenseId: payload.licenseId,
        machineFingerprint,
        activatedAt: now,
        expiresAt: now + TRIAL_DURATION_MS,
        lastSeenAt: now
    };
    try {
        writeTrialState(filePath, safeStorage, {
            ...trials,
            [machineFingerprint]: record
        });
    }
    catch {
        return {
            state: "trial-state-unavailable",
            message: "Trial protection data could not be saved. No Trial was activated."
        };
    }
    return {
        state: "valid",
        activatedAt: record.activatedAt,
        expiresAt: record.expiresAt,
        remainingMs: TRIAL_DURATION_MS,
        created: true
    };
}

function ensureAutomaticTrial(filePath, safeStorage, machineFingerprint, now = Date.now()) {
    if (!/^[a-f0-9]{64}$/.test(machineFingerprint || "")) {
        return { state: "invalid-license" };
    }

    const stored = readTrialState(filePath, safeStorage);
    if (stored.state !== "missing" && stored.state !== "loaded") {
        return {
            state: stored.state === "corrupt" ? "trial-state-unavailable" : stored.state,
            message: stored.message
        };
    }

    const existing = stored.state === "loaded" ? stored.trials[machineFingerprint] : null;
    const payload = createLicensePayload({
        licenseId: existing ? existing.licenseId : crypto.randomUUID(),
        machineFingerprint,
        licenseType: TRIAL_LICENSE_TYPE,
        issuedAt: new Date(existing ? existing.activatedAt : now).toISOString()
    });
    const result = startTrial(filePath, safeStorage, payload, machineFingerprint, now);
    return {
        ...result,
        payload
    };
}

function rollbackTrialStart(filePath, safeStorage, machineFingerprint, licenseId, activatedAt) {
    const stored = readTrialState(filePath, safeStorage);
    if (stored.state !== "loaded") {
        if (stored.state === "missing") {
            return;
        }
        throw new Error("Trial protection data could not be rolled back.");
    }
    const record = stored.trials[machineFingerprint];
    if (!record || record.licenseId !== licenseId || record.activatedAt !== activatedAt) {
        return;
    }

    const trials = { ...stored.trials };
    delete trials[machineFingerprint];
    if (Object.keys(trials).length === 0) {
        fs.rmSync(filePath);
    }
    else {
        writeTrialState(filePath, safeStorage, trials);
    }
}

function inspectStoredLicense(filePath, safeStorage, machineFingerprint, publicKey, trialStatePath, now = Date.now()) {
    const stored = readStoredLicense(filePath, safeStorage);
    if (stored.state !== "loaded") {
        return stored;
    }

    const verification = verifyLicense(stored.licenseKey, machineFingerprint, publicKey);
    if (!verification.valid) {
        if (verification.reason === "public-key-unavailable") {
            return {
                state: "unavailable",
                message: "Billing Pro's public verification key is missing or damaged."
            };
        }
        return {
            state: verification.reason === "machine-mismatch" ? "machine-mismatch" : "invalid",
            reason: verification.reason
        };
    }

    if (verification.payload.licenseType === TRIAL_LICENSE_TYPE) {
        if (!trialStatePath) {
            return {
                state: "trial-state-unavailable",
                message: "Trial protection data is unavailable."
            };
        }
        const trial = readTrialState(trialStatePath, safeStorage);
        if (trial.state !== "loaded") {
            return {
                state: trial.state === "missing" ? "trial-state-missing" : "trial-state-unavailable",
                message: trial.message,
                payload: verification.payload
            };
        }
        const trialStatus = evaluateTrialRecord(
            trialStatePath,
            safeStorage,
            trial.trials,
            verification.payload,
            machineFingerprint,
            now
        );
        return {
            ...trialStatus,
            payload: verification.payload
        };
    }

    return {
        state: "valid",
        payload: verification.payload
    };
}

module.exports = {
    PRODUCT_NAME,
    LICENSE_TYPE,
    TRIAL_LICENSE_TYPE,
    TRIAL_DURATION_MS,
    TRIAL_CLOCK_ROLLBACK_TOLERANCE_MS,
    createMachineIdentity,
    createLicensePayload,
    issueLicense,
    verifyLicense,
    readStoredLicense,
    writeStoredLicense,
    readTrialState,
    writeTrialState,
    startTrial,
    ensureAutomaticTrial,
    rollbackTrialStart,
    inspectStoredLicense
};
