const path = require("path");
const fs = require("fs");
require("dotenv").config({ path: path.join(__dirname, ".env") });
const express = require("express");
const cors = require("cors");
const Razorpay = require("razorpay");
const { openDatabase } = require("./database");
const {
    normalizeEmail,
    normalizeFingerprint,
    verifyPaymentSignature,
    verifyWebhookSignature,
    issueLifetimeLicense
} = require("./service");

function createBackend(options = {}) {
    const config = {
        databasePath: options.databasePath || process.env.LICENSE_BACKEND_DB_PATH || path.join(__dirname, "license-backend.db"),
        razorpayKeyId: options.razorpayKeyId || process.env.RAZORPAY_KEY_ID,
        razorpayKeySecret: options.razorpayKeySecret || process.env.RAZORPAY_KEY_SECRET,
        webhookSecret: options.webhookSecret || process.env.RAZORPAY_WEBHOOK_SECRET,
        privateKeyPath: options.privateKeyPath || process.env.LICENSE_PRIVATE_KEY_PATH,
        adminToken: options.adminToken || process.env.ADMIN_TOKEN,
        priceInr: Number(options.priceInr || process.env.LICENSE_PRICE_INR || 249900),
        maxDevices: Number(options.maxDevices || process.env.LICENSE_MAX_DEVICES || 1),
        razorpayBaseUrl: options.razorpayBaseUrl || "https://api.razorpay.com/v1",
        fetchImpl: options.fetchImpl || global.fetch,
        razorpaySdk: options.razorpaySdk,
        corsOrigins: options.corsOrigins || process.env.LICENSE_BACKEND_CORS_ORIGINS,
        db: options.db
    };
    const razorpaySdk = config.razorpaySdk || (
        config.razorpayKeyId && config.razorpayKeySecret
            ? new Razorpay({
                key_id: config.razorpayKeyId,
                key_secret: config.razorpayKeySecret
            })
            : null
    );
    const db = config.db || openDatabase(config.databasePath);
    const app = express();

    const allowedOrigins = String(config.corsOrigins || "")
        .split(",")
        .map(origin => origin.trim())
        .filter(Boolean);
    app.use(cors({
        origin(origin, callback) {
            if (!origin || allowedOrigins.includes(origin)) {
                callback(null, true);
                return;
            }
            callback(null, false);
        }
    }));

    function requireConfig(req, res, next) {
        if (!config.razorpayKeyId || !config.razorpayKeySecret || !config.privateKeyPath) {
            return res.status(503).json({ message: "License backend is not configured." });
        }
        next();
    }

    function requireAdmin(req, res, next) {
        if (!config.adminToken || req.headers.authorization !== `Bearer ${config.adminToken}`) {
            return res.status(401).json({ message: "Administrator authentication required." });
        }
        next();
    }

    async function razorpayRequest(endpoint, method = "GET", body) {
        const response = await config.fetchImpl(`${config.razorpayBaseUrl}${endpoint}`, {
            method,
            headers: {
                Authorization: `Basic ${Buffer.from(`${config.razorpayKeyId}:${config.razorpayKeySecret}`).toString("base64")}`,
                "Content-Type": "application/x-www-form-urlencoded"
            },
            body: body ? new URLSearchParams(body).toString() : undefined
        });
        const json = await response.json();
        if (!response.ok) {
            throw new Error(json.error?.description || `Razorpay request failed (${response.status}).`);
        }
        return json;
    }

    function getCustomer(email) {
        db.prepare("INSERT OR IGNORE INTO customers(email) VALUES (?)").run(email);
        return db.prepare("SELECT * FROM customers WHERE email=?").get(email);
    }

    function activateDevice(licenseId, deviceFingerprint) {
        const activeCount = db.prepare(
            "SELECT COUNT(*) AS count FROM devices WHERE license_id=? AND status='active'"
        ).get(licenseId).count;
        const existing = db.prepare(
            "SELECT * FROM devices WHERE license_id=? AND device_fingerprint=?"
        ).get(licenseId, deviceFingerprint);
        if (existing && existing.status === "active") {
            return;
        }
        if (!existing && activeCount >= config.maxDevices) {
            throw new Error("This licence has reached its activated-device limit.");
        }
        if (existing) {
            db.prepare(
                "UPDATE devices SET status='active', activated_at=CURRENT_TIMESTAMP, deactivated_at=NULL WHERE id=?"
            ).run(existing.id);
        }
        else {
            db.prepare(
                "INSERT INTO devices(license_id,device_fingerprint,status,activated_at) VALUES (?,?,'active',CURRENT_TIMESTAMP)"
            ).run(licenseId, deviceFingerprint);
        }
        db.prepare(
            "INSERT INTO licence_activations(license_id,device_fingerprint,action) VALUES (?,?,'activate')"
        ).run(licenseId, deviceFingerprint);
    }

    function handleRazorpayWebhook(req, res) {
        if (!config.webhookSecret || !verifyWebhookSignature(req.body, req.headers["x-razorpay-signature"], config.webhookSecret)) {
            return res.status(400).json({ message: "Invalid webhook signature." });
        }
        let event;
        try {
            event = JSON.parse(req.body.toString("utf8"));
        }
        catch {
            return res.status(400).json({ message: "Invalid webhook payload." });
        }
        const payment = event.payload?.payment?.entity;
        const order = event.payload?.order?.entity;
        const eventId = event.id || payment?.id || order?.id;
        if (!eventId) {
            return res.status(400).json({ message: "Webhook event ID is missing." });
        }
        const inserted = db.prepare(
            "INSERT OR IGNORE INTO payment_webhook_events(event_id,event_type,payload) VALUES (?,?,?)"
        ).run(eventId, event.event, JSON.stringify(event));
        if (inserted.changes === 0) {
            return res.json({ received: true, duplicate: true });
        }
        if (payment?.id) {
            const status = event.event === "payment.captured" ? "captured" :
                event.event === "payment.failed" ? "failed" : null;
            if (status) {
                db.prepare(
                    "UPDATE payments SET status=?, updated_at=CURRENT_TIMESTAMP WHERE payment_id=?"
                ).run(status, payment.id);
            }
        }
        if (event.event === "order.paid" && order?.id) {
            db.prepare(
                "UPDATE payments SET status='captured', updated_at=CURRENT_TIMESTAMP WHERE order_id=?"
            ).run(order.id);
        }
        res.json({ received: true });
    }

    app.post(
        "/api/razorpay/webhook",
        express.raw({ type: "application/json", limit: "128kb" }),
        handleRazorpayWebhook
    );
    app.post(
        "/api/webhooks/razorpay",
        express.raw({ type: "application/json", limit: "128kb" }),
        handleRazorpayWebhook
    );

    app.use(express.json({ limit: "32kb" }));

    app.get("/api/health", (req, res) => {
        let privateKeyAvailable = false;
        try {
            privateKeyAvailable = Boolean(config.privateKeyPath &&
                fs.existsSync(config.privateKeyPath));
        }
        catch {
            privateKeyAvailable = false;
        }
        res.json({
            status: "ok",
            configured: Boolean(config.razorpayKeyId && config.razorpayKeySecret &&
                privateKeyAvailable && config.webhookSecret)
        });
    });

    app.get("/api/pricing", (req, res) => {
        res.json({ licenseType: "Lifetime", amount: config.priceInr, currency: "INR" });
    });

    app.post("/api/create-order", async (req, res) => {
        const amount = Number(req.body?.amount);
        const currency = String(req.body?.currency || "INR").toUpperCase();
        const receipt = String(req.body?.receipt || `billingpro-${Date.now()}`);

        if (!Number.isInteger(amount) || amount < 100) {
            return res.status(400).json({ message: "Amount must be an integer of at least 100 paise." });
        }
        if (!config.razorpayKeyId || !config.razorpayKeySecret || !razorpaySdk) {
            return res.status(503).json({ message: "Razorpay is not configured." });
        }

        try {
            const order = await razorpaySdk.orders.create({
                amount,
                currency,
                receipt
            });
            res.json({
                order_id: order.id,
                amount: order.amount,
                currency: order.currency,
                key_id: config.razorpayKeyId
            });
        }
        catch (error) {
            const status = error.statusCode === 401 ? 401 : 500;
            console.error("Razorpay order creation failed:", {
                statusCode: error.statusCode,
                code: error.error?.code,
                description: error.error?.description
            });
            res.status(status).json({
                message: status === 401
                    ? "Razorpay authentication failed."
                    : "Razorpay order creation failed."
            });
        }
    });

    app.post("/api/verify-payment", async (req, res, next) => {
        const orderId = String(req.body?.razorpay_order_id || "");
        const paymentId = String(req.body?.razorpay_payment_id || "");
        const signature = String(req.body?.razorpay_signature || "");
        const email = normalizeEmail(req.body?.customerEmail);

        if (!orderId || !paymentId || !signature || !email) {
            return res.status(400).json({
                success: false,
                message: "Payment ID, order ID, signature and customer email are required."
            });
        }
        if (!config.razorpayKeySecret) {
            return res.status(503).json({
                success: false,
                message: "Razorpay verification is not configured."
            });
        }
        if (!verifyPaymentSignature(orderId, paymentId, signature, config.razorpayKeySecret)) {
            return res.status(400).json({
                success: false,
                message: "Payment signature mismatch."
            });
        }
        try {
            const payment = await razorpaySdk.payments.fetch(paymentId);
            if (payment.status !== "captured" ||
                payment.order_id !== orderId ||
                payment.amount !== config.priceInr ||
                payment.currency !== "INR") {
                return res.status(409).json({
                    success: false,
                    message: "Payment is not captured for this order."
                });
            }

            const transaction = db.transaction(() => {
                const customer = getCustomer(email);
                let paymentRow = db.prepare(
                    "SELECT * FROM payments WHERE payment_id=?"
                ).get(paymentId);
                if (paymentRow &&
                    (paymentRow.order_id !== orderId ||
                        paymentRow.customer_id !== customer.id ||
                        paymentRow.amount !== config.priceInr ||
                        paymentRow.currency !== "INR")) {
                    throw new Error("Payment data conflicts with an existing record.");
                }
                if (!paymentRow) {
                    db.prepare(`
                        INSERT INTO payments(
                            payment_id,order_id,customer_id,device_fingerprint,
                            amount,currency,status
                        ) VALUES (?,?,?,?,?,?,'captured')
                    `).run(
                        paymentId,
                        orderId,
                        customer.id,
                        "",
                        config.priceInr,
                        "INR"
                    );
                }
                else {
                    db.prepare(`
                        UPDATE payments
                        SET status='captured', updated_at=CURRENT_TIMESTAMP
                        WHERE payment_id=?
                    `).run(paymentId);
                }
            });
            transaction();
            res.json({
                success: true,
                payment_id: paymentId,
                order_id: orderId
            });
        }
        catch (error) {
            next(error);
        }
    });

    app.post("/api/trials/register", (req, res) => {
        const email = normalizeEmail(req.body?.customerEmail) || "anonymous";
        const fingerprint = normalizeFingerprint(req.body?.deviceFingerprint);
        if (!fingerprint) {
            return res.status(400).json({ message: "A valid device fingerprint is required." });
        }
        const startedAt = new Date();
        const expiresAt = new Date(startedAt.getTime() + 7 * 24 * 60 * 60 * 1000);
        db.prepare(
            "INSERT OR IGNORE INTO trial_registrations(customer_email,device_fingerprint,started_at,expires_at) VALUES (?,?,?,?)"
        ).run(email, fingerprint, startedAt.toISOString(), expiresAt.toISOString());
        const registration = db.prepare(
            "SELECT started_at,expires_at FROM trial_registrations WHERE device_fingerprint=?"
        ).get(fingerprint);
        res.json({ registered: true, startedAt: registration.started_at, expiresAt: registration.expires_at });
    });

    app.post("/api/orders", requireConfig, async (req, res, next) => {
        try {
            const email = normalizeEmail(req.body?.customerEmail);
            const fingerprint = normalizeFingerprint(req.body?.deviceFingerprint);
            if (!email || !fingerprint) {
                return res.status(400).json({ message: "A valid customer email and device fingerprint are required." });
            }
            getCustomer(email);
            const order = await razorpayRequest("/orders", "POST", {
                amount: String(config.priceInr),
                currency: "INR",
                receipt: `billingpro-${Date.now()}`,
                "notes[customerEmail]": email,
                "notes[deviceFingerprint]": fingerprint
            });
            res.json({ orderId: order.id, amount: order.amount, currency: order.currency, keyId: config.razorpayKeyId });
        }
        catch (error) {
            next(error);
        }
    });

    app.post("/api/payments/verify", requireConfig, async (req, res, next) => {
        try {
            const email = normalizeEmail(req.body?.customerEmail);
            const fingerprint = normalizeFingerprint(req.body?.deviceFingerprint);
            const orderId = String(req.body?.orderId || "");
            const paymentId = String(req.body?.paymentId || "");
            const signature = String(req.body?.signature || "");
            if (!email || !fingerprint || !orderId || !paymentId ||
                !verifyPaymentSignature(orderId, paymentId, signature, config.razorpayKeySecret)) {
                return res.status(400).json({ message: "Invalid payment verification data." });
            }
            const payment = await razorpayRequest(`/payments/${paymentId}`);
            if (payment.status !== "captured" || payment.order_id !== orderId ||
                payment.amount !== config.priceInr || payment.currency !== "INR") {
                return res.status(409).json({ message: "Payment is not captured for this order." });
            }
            const transaction = db.transaction(() => {
                const customer = getCustomer(email);
                let paymentRow = db.prepare("SELECT * FROM payments WHERE payment_id=?").get(paymentId);
                if (paymentRow && paymentRow.customer_id !== customer.id) {
                    throw new Error("Payment does not belong to this customer.");
                }
                if (paymentRow && paymentRow.device_fingerprint !== fingerprint) {
                    throw new Error("Payment was created for a different device.");
                }
                if (!paymentRow) {
                    db.prepare(
                        "INSERT INTO payments(payment_id,order_id,customer_id,device_fingerprint,amount,currency,status) VALUES (?,?,?,?,?,?,'captured')"
                    ).run(paymentId, orderId, customer.id, fingerprint, config.priceInr, "INR");
                    paymentRow = db.prepare("SELECT * FROM payments WHERE payment_id=?").get(paymentId);
                }
                if (paymentRow.license_id) {
                    const licence = db.prepare("SELECT * FROM licences WHERE license_id=?").get(paymentRow.license_id);
                    activateDevice(licence.license_id, fingerprint);
                    return licence;
                }
                const issued = issueLifetimeLicense({
                    customerEmail: email,
                    deviceFingerprint: fingerprint,
                    privateKeyPath: config.privateKeyPath
                });
                db.prepare(
                    "INSERT INTO licences(license_id,customer_id,status,license_token,issued_at) VALUES (?,?,'active',?,?)"
                ).run(issued.payload.licenseId, customer.id, issued.licenseKey, issued.payload.issuedAt);
                activateDevice(issued.payload.licenseId, fingerprint);
                db.prepare("UPDATE payments SET license_id=?,status='captured',updated_at=CURRENT_TIMESTAMP WHERE payment_id=?")
                    .run(issued.payload.licenseId, paymentId);
                return db.prepare("SELECT * FROM licences WHERE license_id=?").get(issued.payload.licenseId);
            });
            const licence = transaction();
            res.json({ licenseId: licence.license_id, licenseKey: licence.license_token, licenseType: "Lifetime" });
        }
        catch (error) {
            next(error);
        }
    });

    app.post("/api/licensing/restore", requireConfig, (req, res) => {
        const email = normalizeEmail(req.body?.customerEmail);
        const fingerprint = normalizeFingerprint(req.body?.deviceFingerprint);
        const paymentId = String(req.body?.paymentId || "");
        if (!email || !fingerprint || !paymentId) {
            return res.status(400).json({ message: "Payment ID, email, and device fingerprint are required." });
        }
        const payment = db.prepare(`
            SELECT p.*, c.email FROM payments p
            JOIN customers c ON c.id=p.customer_id
            WHERE p.payment_id=? AND c.email=? AND p.status='captured'
        `).get(paymentId, email);
        if (!payment) {
            return res.status(404).json({ message: "No verified purchase was found." });
        }
        const transaction = db.transaction(() => {
            let licence = payment.license_id
                ? db.prepare("SELECT * FROM licences WHERE license_id=? AND status='active'")
                    .get(payment.license_id)
                : null;
            if (!licence) {
                const issued = issueLifetimeLicense({
                    customerEmail: email,
                    deviceFingerprint: fingerprint,
                    privateKeyPath: config.privateKeyPath
                });
                db.prepare(`
                    INSERT INTO licences(
                        license_id,customer_id,status,license_token,issued_at
                    ) VALUES (?,?,'active',?,?)
                `).run(
                    issued.payload.licenseId,
                    payment.customer_id,
                    issued.licenseKey,
                    issued.payload.issuedAt
                );
                db.prepare(`
                    UPDATE payments
                    SET license_id=?, device_fingerprint=?, updated_at=CURRENT_TIMESTAMP
                    WHERE payment_id=?
                `).run(issued.payload.licenseId, fingerprint, paymentId);
                licence = db.prepare(
                    "SELECT * FROM licences WHERE license_id=?"
                ).get(issued.payload.licenseId);
            }
            activateDevice(licence.license_id, fingerprint);
            return licence;
        });
        const licence = transaction();
        res.json({
            licenseId: licence.license_id,
            licenseKey: licence.license_token,
            licenseType: "Lifetime"
        });
    });

    app.get("/api/licensing/status", (req, res) => {
        const email = normalizeEmail(req.query?.customerEmail);
        const fingerprint = normalizeFingerprint(req.query?.deviceFingerprint);
        const orderId = String(req.query?.orderId || "");
        if (!email || !fingerprint || !orderId) {
            return res.status(400).json({ message: "Order ID, email, and device fingerprint are required." });
        }
        const payment = db.prepare(`
            SELECT p.* FROM payments p JOIN customers c ON c.id=p.customer_id
            WHERE p.order_id=? AND c.email=? AND p.device_fingerprint=? AND p.status='captured'
        `).get(orderId, email, fingerprint);
        if (!payment?.license_id) {
            return res.status(202).json({ pending: true });
        }
        const licence = db.prepare("SELECT * FROM licences WHERE license_id=? AND status='active'").get(payment.license_id);
        if (!licence) {
            return res.status(409).json({ message: "The licence is not active." });
        }
        activateDevice(licence.license_id, fingerprint);
        res.json({ licenseId: licence.license_id, licenseKey: licence.license_token, licenseType: "Lifetime" });
    });

    app.post("/api/licensing/deactivate", (req, res) => {
        const email = normalizeEmail(req.body?.customerEmail);
        const fingerprint = normalizeFingerprint(req.body?.deviceFingerprint);
        const paymentId = String(req.body?.paymentId || "");
        const licenseId = String(req.body?.licenseId || "");
        const payment = db.prepare(`
            SELECT p.* FROM payments p JOIN customers c ON c.id=p.customer_id
            WHERE p.payment_id=? AND c.email=? AND p.license_id=? AND p.status='captured'
        `).get(paymentId, email, licenseId);
        if (!payment || !fingerprint) {
            return res.status(404).json({ message: "No matching active purchase was found." });
        }
        const changed = db.prepare(
            "UPDATE devices SET status='inactive',deactivated_at=CURRENT_TIMESTAMP WHERE license_id=? AND device_fingerprint=? AND status='active'"
        ).run(licenseId, fingerprint);
        if (changed.changes) {
            db.prepare(
                "INSERT INTO licence_activations(license_id,device_fingerprint,action) VALUES (?,?,'deactivate')"
            ).run(licenseId, fingerprint);
        }
        res.json({ deactivated: changed.changes > 0 });
    });

    app.get("/api/admin/summary", requireAdmin, (req, res) => {
        res.json({
            customers: db.prepare("SELECT COUNT(*) AS count FROM customers").get().count,
            trials: db.prepare("SELECT COUNT(*) AS count FROM trial_registrations").get().count,
            licences: db.prepare("SELECT COUNT(*) AS count FROM licences").get().count,
            activeLicences: db.prepare("SELECT COUNT(*) AS count FROM licences WHERE status='active'").get().count,
            capturedPayments: db.prepare("SELECT COUNT(*) AS count FROM payments WHERE status='captured'").get().count,
            activeDevices: db.prepare("SELECT COUNT(*) AS count FROM devices WHERE status='active'").get().count
        });
    });

    app.get("/api/admin/search", requireAdmin, (req, res) => {
        const query = String(req.query.q || "").trim();
        if (!query) {
            return res.json([]);
        }
        res.json(db.prepare(`
            SELECT p.payment_id,p.order_id,p.status,p.amount,p.currency,p.license_id,c.email
            FROM payments p JOIN customers c ON c.id=p.customer_id
            WHERE c.email LIKE ? OR p.payment_id LIKE ? OR p.license_id LIKE ?
            ORDER BY p.created_at DESC LIMIT 100
        `).all(`%${query}%`, `%${query}%`, `%${query}%`));
    });

    app.get("/admin", (req, res) => res.sendFile(path.join(__dirname, "admin.html")));
    app.get("/checkout", (req, res) => res.sendFile(path.join(__dirname, "checkout.html")));

    app.use((error, req, res, next) => {
        console.error("License backend error:", error);
        if (res.headersSent) {
            return next(error);
        }
        res.status(500).json({ message: error.message || "License backend error." });
    });

    return app;
}

function startBackend(options = {}) {
    const app = createBackend(options);
    const port = Number(options.port || process.env.PORT || 3200);
    const host = options.host || process.env.LICENSE_BACKEND_HOST || "127.0.0.1";
    return new Promise((resolve, reject) => {
        const server = app.listen(port, host, () => resolve({ app, server, port: server.address().port, host }));
        server.on("error", reject);
    });
}

if (require.main === module) {
    startBackend()
        .then(({ port, host }) => console.log(`Billing Pro license backend listening on ${host}:${port}`))
        .catch(error => {
            console.error("License backend could not start:", error);
            process.exitCode = 1;
        });
}

module.exports = { createBackend, startBackend };
