const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const licenseCore = require("../license-core");
const { openDatabase } = require("../license-backend/database");
const { createBackend } = require("../license-backend/server");
const { verifyPaymentSignature } = require("../license-backend/service");

async function listen(app) {
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve, reject) => {
        server.once("listening", resolve);
        server.once("error", reject);
    });
    return server;
}

test("verified payment issues one lifetime license and supports deactivate/restore", async t => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "billingpro-license-api-"));
    const db = openDatabase(path.join(directory, "license.db"));
    const keyPair = crypto.generateKeyPairSync("ed25519");
    const privateKeyPath = path.join(directory, "private.pem");
    fs.writeFileSync(privateKeyPath, keyPair.privateKey.export({ type: "pkcs8", format: "pem" }));
    const fetchImpl = async url => {
        if (url.endsWith("/orders")) {
            return {
                ok: true,
                json: async () => ({ id: "order_1", amount: 249900, currency: "INR" })
            };
        }
        if (url.endsWith("/api/health")) {
            return {
                ok: true,
                json: async () => ({ status: "ok", configured: true })
            };
        }
        if (url.endsWith("/payments/pay_1")) {
            return {
                ok: true,
                json: async () => ({
                    id: "pay_1",
                    order_id: "order_1",
                    status: "captured",
                    amount: 249900,
                    currency: "INR"
                })
            };
        }
        throw new Error(`Unexpected request: ${url}`);
    };
    const app = createBackend({
        db,
        privateKeyPath,
        razorpayKeyId: "test-key",
        razorpayKeySecret: "test-secret",
        webhookSecret: "test-webhook",
        adminToken: "test-admin",
        priceInr: 249900,
        maxDevices: 1,
        fetchImpl
    });

    await test("Standard Checkout creates orders and verifies signatures", async t => {
        const directory = fs.mkdtempSync(path.join(os.tmpdir(), "billingpro-standard-checkout-"));
        const db = openDatabase(path.join(directory, "license.db"));
        const keyPair = crypto.generateKeyPairSync("ed25519");
        const privateKeyPath = path.join(directory, "private.pem");
        fs.writeFileSync(
            privateKeyPath,
            keyPair.privateKey.export({ type: "pkcs8", format: "pem" })
        );
        const razorpaySdk = {
            orders: {
                create: async options => ({
                    id: "order_standard",
                    amount: options.amount,
                    currency: options.currency
                })
            },
            payments: {
                fetch: async paymentId => ({
                    id: paymentId,
                    order_id: "order_standard",
                    status: "captured",
                    amount: 99900,
                    currency: "INR"
                })
            }
        };
        const app = createBackend({
            db,
            razorpaySdk,
            razorpayKeyId: "test-key",
            razorpayKeySecret: "test-secret",
            corsOrigins: "https://billing-pro.example",
            privateKeyPath,
            priceInr: 99900
        });

        test("Standard Checkout rejects uncaptured payments and duplicate webhooks", async t => {
            const directory = fs.mkdtempSync(path.join(os.tmpdir(), "billingpro-webhook-"));
            const db = openDatabase(path.join(directory, "license.db"));
            const razorpaySdk = {
                orders: {
                    create: async options => ({
                        id: "order_webhook",
                        amount: options.amount,
                        currency: options.currency
                    })
                },
                payments: {
                    fetch: async () => ({
                        id: "pay_uncaptured",
                        order_id: "order_webhook",
                        status: "authorized",
                        amount: 99900,
                        currency: "INR"
                    })
                }
            };
            const app = createBackend({
                db,
                razorpaySdk,
                razorpayKeyId: "test-key",
                razorpayKeySecret: "test-secret",
                webhookSecret: "test-webhook",
                corsOrigins: "https://billing-pro.example",
                priceInr: 99900
            });
            const server = await listen(app);
            t.after(async () => {
                await new Promise(resolve => server.close(resolve));
                db.close();
                fs.rmSync(directory, { recursive: true, force: true });
            });
            const baseUrl = `http://127.0.0.1:${server.address().port}`;
            const signature = crypto.createHmac("sha256", "test-secret")
                .update("order_webhook|pay_uncaptured")
                .digest("hex");

            const uncaptured = await fetch(`${baseUrl}/api/verify-payment`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    razorpay_order_id: "order_webhook",
                    razorpay_payment_id: "pay_uncaptured",
                    razorpay_signature: signature,
                    customerEmail: "shop@example.com"
                })
            });
            assert.equal(uncaptured.status, 409);
            assert.equal((await uncaptured.json()).success, false);

            const event = {
                id: "evt_duplicate",
                event: "payment.captured",
                payload: {
                    payment: {
                        entity: {
                            id: "pay_webhook",
                            order_id: "order_webhook",
                            status: "captured"
                        }
                    }
                }
            };
            const rawBody = JSON.stringify(event);
            const webhookSignature = crypto.createHmac("sha256", "test-webhook")
                .update(rawBody)
                .digest("hex");
            const webhookRequest = () => fetch(`${baseUrl}/api/razorpay/webhook`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "x-razorpay-signature": webhookSignature
                },
                body: rawBody
            });

            const first = await webhookRequest();
            const duplicate = await webhookRequest();
            assert.equal(first.status, 200);
            assert.equal(duplicate.status, 200);
            assert.equal((await duplicate.json()).duplicate, true);
            assert.equal(
                db.prepare("SELECT COUNT(*) AS count FROM payment_webhook_events WHERE event_id=?")
                    .get("evt_duplicate").count,
                1
            );

            const invalidWebhook = await fetch(`${baseUrl}/api/razorpay/webhook`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "x-razorpay-signature": "invalid"
                },
                body: rawBody
            });
            assert.equal(invalidWebhook.status, 400);
        });
        const server = await listen(app);
        t.after(async () => {
            await new Promise(resolve => server.close(resolve));
            db.close();
            fs.rmSync(directory, { recursive: true, force: true });
        });
        const baseUrl = `http://127.0.0.1:${server.address().port}`;

        const invalidAmount = await fetch(`${baseUrl}/api/create-order`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ amount: 99, currency: "INR" })
        });
        assert.equal(invalidAmount.status, 400);

        const createResponse = await fetch(`${baseUrl}/api/create-order`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Origin": "https://billing-pro.example"
            },
            body: JSON.stringify({
                amount: 99900,
                currency: "INR",
                receipt: "billingpro-test"
            })
        });
        const created = await createResponse.json();
        assert.equal(createResponse.status, 200);
        assert.equal(createResponse.headers.get("access-control-Allow-origin"), "https://billing-pro.example");
        assert.deepEqual(created, {
            order_id: "order_standard",
            amount: 99900,
            currency: "INR",
            key_id: "test-key"
        });

        const validSignature = crypto.createHmac("sha256", "test-secret")
            .update("order_standard|pay_standard")
            .digest("hex");
        const verifyResponse = await fetch(`${baseUrl}/api/verify-payment`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                razorpay_order_id: "order_standard",
                razorpay_payment_id: "pay_standard",
                razorpay_signature: validSignature,
                customerEmail: "shop@example.com"
            })
        });
        assert.equal(verifyResponse.status, 200);
        assert.deepEqual(await verifyResponse.json(), {
            success: true,
            payment_id: "pay_standard",
            order_id: "order_standard"
        });

        const mismatchResponse = await fetch(`${baseUrl}/api/verify-payment`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                razorpay_order_id: "order_standard",
                razorpay_payment_id: "pay_standard",
                razorpay_signature: "invalid",
                customerEmail: "shop@example.com"
            })
        });
        assert.equal(mismatchResponse.status, 400);
        assert.equal((await mismatchResponse.json()).success, false);

        const missingResponse = await fetch(`${baseUrl}/api/verify-payment`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ razorpay_order_id: "order_standard" })
        });
        assert.equal(missingResponse.status, 400);

        assert.equal(
            db.prepare("SELECT status FROM payments WHERE payment_id=?")
                .get("pay_standard").status,
            "captured"
        );

        const restoreResponse = await fetch(`${baseUrl}/api/licensing/restore`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                customerEmail: "shop@example.com",
                paymentId: "pay_standard",
                deviceFingerprint: "a".repeat(64)
            })
        });
        const restored = await restoreResponse.json();
        assert.equal(restoreResponse.status, 200);
        assert.equal(
            licenseCore.verifyLicense(
                restored.licenseKey,
                "a".repeat(64),
                keyPair.publicKey
            ).valid,
            true
        );
    });
    const server = await listen(app);
    t.after(async () => {
        await new Promise(resolve => server.close(resolve));
        db.close();
        fs.rmSync(directory, { recursive: true, force: true });
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const fingerprint = "a".repeat(64);
    const signature = crypto.createHmac("sha256", "test-secret")
        .update("order_1|pay_1")
        .digest("hex");

    const healthResponse = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthResponse.status, 200);
    assert.deepEqual(await healthResponse.json(), { status: "ok", configured: true });

    const orderResponse = await fetch(`${baseUrl}/api/orders`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            customerEmail: "shop@example.com",
            deviceFingerprint: fingerprint
        })
    });
    const order = await orderResponse.json();
    assert.equal(orderResponse.status, 200);
    assert.equal(order.orderId, "order_1");
    assert.equal(order.keyId, "test-key");

    const verifyResponse = await fetch(`${baseUrl}/api/payments/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            customerEmail: "shop@example.com",
            deviceFingerprint: fingerprint,
            orderId: "order_1",
            paymentId: "pay_1",
            signature
        })
    });
    const verified = await verifyResponse.json();
    assert.equal(verifyResponse.status, 200);
    assert.equal(licenseCore.verifyLicense(verified.licenseKey, fingerprint, keyPair.publicKey).valid, true);

    const duplicateResponse = await fetch(`${baseUrl}/api/payments/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            customerEmail: "shop@example.com",
            deviceFingerprint: fingerprint,
            orderId: "order_1",
            paymentId: "pay_1",
            signature
        })
    });
    const duplicate = await duplicateResponse.json();
    assert.equal(duplicate.licenseKey, verified.licenseKey);

    const deactivateResponse = await fetch(`${baseUrl}/api/licensing/deactivate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            customerEmail: "shop@example.com",
            paymentId: "pay_1",
            licenseId: verified.licenseId,
            deviceFingerprint: fingerprint
        })
    });
    assert.equal(deactivateResponse.status, 200);

    const restoreResponse = await fetch(`${baseUrl}/api/licensing/restore`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            customerEmail: "shop@example.com",
            paymentId: "pay_1",
            deviceFingerprint: "b".repeat(64)
        })
    });
    const restored = await restoreResponse.json();
    assert.equal(restoreResponse.status, 200);
    assert.equal(restored.licenseKey, verified.licenseKey);
    assert.equal(verifyPaymentSignature("order_1", "pay_1", signature, "test-secret"), true);
});
