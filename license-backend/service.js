const crypto = require("crypto");
const fs = require("fs");
const licenseCore = require("../license-core");

function normalizeEmail(value) {
    return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function normalizeFingerprint(value) {
    return typeof value === "string" && /^[a-f0-9]{64}$/i.test(value)
        ? value.toLowerCase()
        : "";
}

function verifyPaymentSignature(orderId, paymentId, signature, secret) {
    const expected = crypto.createHmac("sha256", secret)
        .update(`${orderId}|${paymentId}`)
        .digest("hex");
    const actual = String(signature || "");
    return actual.length === expected.length &&
        crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(actual));
}

function verifyWebhookSignature(rawBody, signature, secret) {
    const expected = crypto.createHmac("sha256", secret)
        .update(rawBody)
        .digest("hex");
    const actual = String(signature || "");
    return actual.length === expected.length &&
        crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(actual));
}

function readPrivateKey(privateKeyPath) {
    if (!privateKeyPath || !fs.existsSync(privateKeyPath)) {
        throw new Error("License signing private key is not configured.");
    }
    return fs.readFileSync(privateKeyPath, "utf8");
}

function issueLifetimeLicense({ customerEmail, deviceFingerprint, privateKeyPath }) {
    const payload = licenseCore.createLicensePayload({
        licenseId: crypto.randomUUID(),
        machineFingerprint: deviceFingerprint,
        licenseType: licenseCore.LICENSE_TYPE,
        issuedAt: new Date().toISOString(),
        customerReference: customerEmail
    });
    return {
        payload,
        licenseKey: licenseCore.issueLicense(payload, readPrivateKey(privateKeyPath))
    };
}

module.exports = {
    normalizeEmail,
    normalizeFingerprint,
    verifyPaymentSignature,
    verifyWebhookSignature,
    issueLifetimeLicense
};
