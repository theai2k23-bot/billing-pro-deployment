const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const licenseCore = require("../license-core");
const { readLicenseFile } = require("../license-file");

const keyPair = crypto.generateKeyPairSync("ed25519");
const machineFingerprint = "a".repeat(64);

function createLicense(fingerprint = machineFingerprint) {
    const payload = licenseCore.createLicensePayload({
        licenseId: crypto.randomUUID(),
        machineFingerprint: fingerprint
    });
    return licenseCore.issueLicense(payload, keyPair.privateKey);
}

function createTempFile(t, fileName, contents) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "billingpro-license-import-"));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const filePath = path.join(directory, fileName);
    fs.writeFileSync(filePath, contents);
    return filePath;
}

test("reads a .lic token with common text-file whitespace", t => {
    const key = createLicense();
    const filePath = createTempFile(t, "BillingPro-Shop.lic", `\uFEFF${key}\r\n`);

    assert.equal(readLicenseFile(filePath), key);
    assert.equal(
        licenseCore.verifyLicense(readLicenseFile(filePath), machineFingerprint, keyPair.publicKey).valid,
        true
    );
});

test("rejects files that are not .lic files or exceed the bounded size", t => {
    const wrongExtension = createTempFile(t, "license.txt", createLicense());
    const tooLarge = createTempFile(t, "large.lic", "x".repeat(32769));

    assert.throws(() => readLicenseFile(wrongExtension), /\.lic extension/);
    assert.throws(() => readLicenseFile(tooLarge), /empty, corrupted, or too large/);
});

test("corrupted and modified .lic data fails license verification", t => {
    const malformedPath = createTempFile(t, "corrupted.lic", "not-a-license");
    const validKey = createLicense();
    const envelope = JSON.parse(Buffer.from(validKey, "base64url").toString("utf8"));
    envelope.payload.customerReference = "tampered";
    const modifiedKey = Buffer.from(JSON.stringify(envelope)).toString("base64url");
    const modifiedPath = createTempFile(t, "modified.lic", modifiedKey);

    assert.equal(
        licenseCore.verifyLicense(readLicenseFile(malformedPath), machineFingerprint, keyPair.publicKey).reason,
        "invalid-license"
    );
    assert.equal(
        licenseCore.verifyLicense(readLicenseFile(modifiedPath), machineFingerprint, keyPair.publicKey).reason,
        "invalid-signature"
    );
});

test("imported license is rejected when verified against another computer fingerprint", t => {
    const key = createLicense();
    const filePath = createTempFile(t, "bound-to-another-pc.lic", key);

    assert.deepEqual(
        licenseCore.verifyLicense(readLicenseFile(filePath), "b".repeat(64), keyPair.publicKey),
        { valid: false, reason: "machine-mismatch" }
    );
});
