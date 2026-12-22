const isLocalWebsite = window.location.hostname === "127.0.0.1" ||
    window.location.hostname === "localhost";

window.BILLING_PRO_CONFIG = Object.freeze({
    licensingApiBaseUrl: isLocalWebsite ? "http://127.0.0.1:3200" : "",
    razorpayKeyId: ""
});
