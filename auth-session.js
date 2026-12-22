const crypto = require("crypto");

const sessions = new Map();
const COOKIE_NAME = "billingpro_session";
const RESET_COOKIE_NAME = "billingpro_reset";

function createToken() {
    return crypto.randomBytes(32).toString("hex");
}

function getCookie(req, name) {
    const header = req.headers.cookie;
    if (!header) return null;

    const match = header
        .split(";")
        .map(value => value.trim())
        .find(value => value.startsWith(`${name}=`));

    return match ? decodeURIComponent(match.slice(name.length + 1)) : null;
}

function setCookie(res, name, value, maxAgeSeconds) {
    res.append(
        "Set-Cookie",
        `${name}=${encodeURIComponent(value)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAgeSeconds}`
    );
}

function clearCookie(res, name) {
    res.append(
        "Set-Cookie",
        `${name}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`
    );
}

function sessionMiddleware(req, res, next) {
    const token = getCookie(req, COOKIE_NAME);
    req.session = token ? sessions.get(token) || null : null;
    next();
}

function createSession(res, user) {
    const token = createToken();
    sessions.set(token, {
        userId: user.id,
        username: user.username,
        role: user.role
    });
    setCookie(res, COOKIE_NAME, token, 8 * 60 * 60);
}

function destroySession(req, res) {
    const token = getCookie(req, COOKIE_NAME);
    if (token) sessions.delete(token);
    clearCookie(res, COOKIE_NAME);
}

function createResetSession(res, userId) {
    const token = createToken();
    sessions.set(token, {
        resetUserId: userId,
        resetExpiresAt: Date.now() + (10 * 60 * 1000)
    });
    setCookie(res, RESET_COOKIE_NAME, token, 10 * 60);
}

function consumeResetSession(req, res) {
    const token = getCookie(req, RESET_COOKIE_NAME);
    if (!token) return null;

    const state = sessions.get(token);
    sessions.delete(token);
    clearCookie(res, RESET_COOKIE_NAME);

    if (!state || !state.resetUserId || !state.resetExpiresAt) {
        return null;
    }
    if (state.resetExpiresAt < Date.now()) {
        return null;
    }

    return state.resetUserId;
}

function requireAuth(req, res, next) {
    if (!req.session) {
        return res.status(401).json({ message: "Authentication Required" });
    }
    next();
}

function requireAdmin(req, res, next) {
    if (!req.session) {
        return res.status(401).json({ message: "Authentication Required" });
    }
    if (req.session.role !== "admin") {
        return res.status(403).json({ message: "Administrator Access Required" });
    }
    next();
}

module.exports = {
    COOKIE_NAME,
    sessionMiddleware,
    createSession,
    destroySession,
    createResetSession,
    consumeResetSession,
    requireAuth,
    requireAdmin
};
