const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const licenseCore = require("../license-core");

const keyPair = crypto.generateKeyPairSync("ed25519");
const fingerprint = "a".repeat(64);

function createKey(overrides = {}) {
    const payload = licenseCore.createLicensePayload({
        licenseId: crypto.randomUUID(),
        machineFingerprint: fingerprint,
        issuedAt: new Date().toISOString(),
        ...overrides
    });
    return licenseCore.issueLicense(payload, keyPair.privateKey);
}

function createTestSafeStorage() {
    return {
        isEncryptionAvailable: () => true,
        encryptString: value => Buffer.from(`encrypted:${value}`, "utf8"),
        decryptString: value => {
            const text = value.toString("utf8");
            if (!text.startsWith("encrypted:")) {
                throw new Error("bad ciphertext");
            }
            return text.slice("encrypted:".length);
        }
    };
}

test("fingerprint prefers firmware UUID and never returns the raw identifier", () => {
    const identity = licenseCore.createMachineIdentity({
        systemUuid: " 12345678-ABCD-EF01-2345-6789ABCDEF01 ",
        baseboardSerial: "BOARD-123",
        machineGuid: "windows-install"
    });

    assert.equal(identity.available, true);
    assert.equal(identity.source, "firmware-uuid");
    assert.match(identity.fingerprint, /^[a-f0-9]{64}$/);
    assert.equal(identity.fingerprint.includes("12345678"), false);
});

test("fingerprint uses documented fallbacks and reports when none are usable", () => {
    const fallback = licenseCore.createMachineIdentity({
        systemUuid: "00000000-0000-0000-0000-000000000000",
        baseboardSerial: "BOARD-123"
    });
    assert.equal(fallback.source, "baseboard-serial");

    const installFallback = licenseCore.createMachineIdentity({
        machineGuid: "install-guid"
    });
    assert.equal(installFallback.source, "windows-install-id");

    assert.deepEqual(
        licenseCore.createMachineIdentity({ systemUuid: "To be filled by O.E.M." }),
        { available: false, error: "No usable Windows system identifier was found." }
    );
});

test("Ed25519 license verifies for its machine and rejects a different machine", () => {
    const key = createKey({ customerReference: "Shop 123" });

    assert.equal(licenseCore.verifyLicense(key, fingerprint, keyPair.publicKey).valid, true);
    assert.deepEqual(
        licenseCore.verifyLicense(key, "b".repeat(64), keyPair.publicKey),
        { valid: false, reason: "machine-mismatch" }
    );
});

test("Trial starts once, expires at 7 days, and cannot be restarted by reimport", t => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "billingpro-trial-"));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const licensePath = path.join(directory, "license.dat");
    const trialStatePath = path.join(directory, "trial-state.dat");
    const safeStorage = createTestSafeStorage();
    const activatedAt = Date.UTC(2026, 0, 1, 12, 0, 0);
    const trialKey = createKey({ licenseType: "Trial" });
    const payload = licenseCore.verifyLicense(trialKey, fingerprint, keyPair.publicKey).payload;

    const firstActivation = licenseCore.startTrial(
        trialStatePath,
        safeStorage,
        payload,
        fingerprint,
        activatedAt
    );
    licenseCore.writeStoredLicense(licensePath, trialKey, safeStorage);
    const repeatedActivation = licenseCore.startTrial(
        trialStatePath,
        safeStorage,
        payload,
        fingerprint,
        activatedAt + 12 * 60 * 60 * 1000
    );
    const justBeforeExpiry = licenseCore.inspectStoredLicense(
        licensePath,
        safeStorage,
        fingerprint,
        keyPair.publicKey,
        trialStatePath,
        activatedAt + licenseCore.TRIAL_DURATION_MS - 1
    );
    const atExpiry = licenseCore.inspectStoredLicense(
        licensePath,
        safeStorage,
        fingerprint,
        keyPair.publicKey,
        trialStatePath,
        activatedAt + licenseCore.TRIAL_DURATION_MS
    );
    const afterExpiryReimport = licenseCore.startTrial(
        trialStatePath,
        safeStorage,
        payload,
        fingerprint,
        activatedAt + licenseCore.TRIAL_DURATION_MS
    );
    const anotherTrialPayload = licenseCore.verifyLicense(
        createKey({ licenseType: "Trial" }),
        fingerprint,
        keyPair.publicKey
    ).payload;
    const replacementTrial = licenseCore.startTrial(
        trialStatePath,
        safeStorage,
        anotherTrialPayload,
        fingerprint,
        activatedAt + licenseCore.TRIAL_DURATION_MS
    );

    assert.equal(firstActivation.state, "valid");
    assert.equal(firstActivation.created, true);
    assert.equal(firstActivation.expiresAt, activatedAt + 7 * 24 * 60 * 60 * 1000);
    assert.equal(repeatedActivation.state, "valid");
    assert.equal(repeatedActivation.created, false);
    assert.equal(repeatedActivation.expiresAt, firstActivation.expiresAt);
    assert.equal(justBeforeExpiry.state, "valid");
    assert.equal(justBeforeExpiry.remainingMs, 1);
    assert.equal(atExpiry.state, "trial-expired");
    assert.equal(afterExpiryReimport.state, "trial-expired");
    assert.equal(replacementTrial.state, "trial-already-used");
});

test("automatic Trial starts without a license file and survives a new process", t => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "billingpro-auto-trial-"));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const trialStatePath = path.join(directory, "trial-state.dat");
    const safeStorage = createTestSafeStorage();
    const activatedAt = Date.UTC(2026, 0, 1, 12, 0, 0);

    const first = licenseCore.ensureAutomaticTrial(
        trialStatePath,
        safeStorage,
        fingerprint,
        activatedAt
    );
    const reopened = licenseCore.ensureAutomaticTrial(
        trialStatePath,
        safeStorage,
        fingerprint,
        activatedAt + 60 * 60 * 1000
    );

    assert.equal(first.state, "valid");
    assert.equal(first.created, true);
    assert.equal(first.payload.licenseType, "Trial");
    assert.equal(reopened.state, "valid");
    assert.equal(reopened.created, false);
    assert.equal(reopened.payload.licenseId, first.payload.licenseId);
    assert.equal(reopened.expiresAt, activatedAt + 7 * 24 * 60 * 60 * 1000);
});

test("Trial is machine-bound and detects significant clock rollback", t => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "billingpro-trial-clock-"));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const licensePath = path.join(directory, "license.dat");
    const trialStatePath = path.join(directory, "trial-state.dat");
    const safeStorage = createTestSafeStorage();
    const activatedAt = Date.UTC(2026, 0, 1);
    const trialKey = createKey({ licenseType: "Trial" });
    const payload = licenseCore.verifyLicense(trialKey, fingerprint, keyPair.publicKey).payload;

    assert.equal(
        licenseCore.verifyLicense(trialKey, "b".repeat(64), keyPair.publicKey).reason,
        "machine-mismatch"
    );
    assert.equal(
        licenseCore.startTrial(trialStatePath, safeStorage, payload, fingerprint, activatedAt).state,
        "valid"
    );
    licenseCore.writeStoredLicense(licensePath, trialKey, safeStorage);
    assert.equal(
        licenseCore.inspectStoredLicense(
            licensePath,
            safeStorage,
            fingerprint,
            keyPair.publicKey,
            trialStatePath,
            activatedAt + 3 * 60 * 60 * 1000
        ).state,
        "valid"
    );
    assert.equal(
        licenseCore.inspectStoredLicense(
            licensePath,
            safeStorage,
            fingerprint,
            keyPair.publicKey,
            trialStatePath,
            activatedAt + 3 * 60 * 60 * 1000 - 6 * 60 * 1000
        ).state,
        "trial-clock-rollback"
    );
});

test("Permanent licenses remain valid without expiry and preserve the legacy payload", () => {
    const payload = licenseCore.createLicensePayload({
        licenseId: crypto.randomUUID(),
        machineFingerprint: fingerprint,
        issuedAt: "2000-01-01T00:00:00.000Z"
    });
    const key = licenseCore.issueLicense(payload, keyPair.privateKey);
    const verified = licenseCore.verifyLicense(key, fingerprint, keyPair.publicKey);

    assert.deepEqual(Object.keys(verified.payload), [
        "licenseId",
        "machineFingerprint",
        "productName",
        "licenseType",
        "issuedAt"
    ]);
    assert.equal(verified.payload.licenseType, "Lifetime");
    assert.equal(verified.valid, true);
});

test("tampered, malformed, and wrong-key licenses are rejected", () => {
    const key = createKey();
    const envelope = JSON.parse(Buffer.from(key, "base64url").toString("utf8"));
    envelope.payload.customerReference = "altered";
    const tampered = Buffer.from(JSON.stringify(envelope)).toString("base64url");
    const wrongKey = crypto.generateKeyPairSync("ed25519").publicKey;

    assert.equal(
        licenseCore.verifyLicense(tampered, fingerprint, keyPair.publicKey).reason,
        "invalid-signature"
    );
    assert.equal(
        licenseCore.verifyLicense(key, fingerprint, wrongKey).reason,
        "invalid-signature"
    );
    assert.equal(
        licenseCore.verifyLicense("not-a-license", fingerprint, keyPair.publicKey).reason,
        "invalid-license"
    );
});

test("stored license data is encrypted and corrupted storage is reported", () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "billingpro-license-"));
    const filePath = path.join(directory, "license.dat");
    const safeStorage = {
        isEncryptionAvailable: () => true,
        encryptString: value => Buffer.from(`encrypted:${value}`, "utf8"),
        decryptString: value => {
            const text = value.toString("utf8");
            if (!text.startsWith("encrypted:")) {
                throw new Error("bad ciphertext");
            }
            return text.slice("encrypted:".length);
        }
    };

    try {
        const key = createKey();
        licenseCore.writeStoredLicense(filePath, key, safeStorage);
        assert.deepEqual(
            licenseCore.inspectStoredLicense(filePath, safeStorage, fingerprint, keyPair.publicKey).state,
            "valid"
        );
        assert.equal(fs.readFileSync(filePath, "utf8").includes(key), false);

        fs.writeFileSync(filePath, "{broken");
        assert.equal(licenseCore.readStoredLicense(filePath, safeStorage).state, "corrupt");
    }
    finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
});

test("license is not written when operating-system secure storage is unavailable", () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "billingpro-license-unavailable-"));
    const filePath = path.join(directory, "license.dat");
    const safeStorage = {
        isEncryptionAvailable: () => false
    };

    try {
        assert.throws(
            () => licenseCore.writeStoredLicense(filePath, "license-key", safeStorage),
            /secure storage is not available/
        );
        assert.equal(fs.existsSync(filePath), false);
    }
    finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
});
