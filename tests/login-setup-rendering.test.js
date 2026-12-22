const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const loginHtml = fs.readFileSync(
    path.join(__dirname, "..", "public", "login.html"),
    "utf8"
);
const inlineSetupScript = Array.from(
    loginHtml.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi),
    match => match[1]
).find(script => script.includes("async function checkInitialSetup"));

assert.ok(inlineSetupScript, "login page should contain its initial-setup logic");

function getDivParents(source) {
    const stack = [];
    const parents = new Map();

    for (const match of source.matchAll(/<\/?div\b[^>]*>/gi)) {
        const tag = match[0];
        if (/^<\/div/i.test(tag)) {
            stack.pop();
            continue;
        }

        const idMatch = tag.match(/\bid=["']([^"']+)["']/i);
        const id = idMatch && idMatch[1];
        const parentId = stack.length ? stack[stack.length - 1].id : null;
        if (id) {
            parents.set(id, parentId);
        }
        stack.push({ id });
    }

    return parents;
}

function createLoginContext(setupRequired) {
    const elements = new Map([
        ["loginForm", { style: { display: "flex" } }],
        ["initialSetupForm", { style: { display: "none" } }],
        ["initialSetupMessage", { textContent: "" }],
        ["initialAdminUsername", { value: "FictionalAdmin" }],
        ["initialAdminPassword", { value: "fictional-test-password" }],
        ["username", { value: "" }]
    ]);

    const context = vm.createContext({
        document: {
            getElementById(id) {
                return elements.get(id);
            }
        },
        fetch: async url => {
            if (url === "/login/setup-status") {
                return {
                    ok: true,
                    json: async () => ({ setupRequired })
                };
            }
            if (url === "/login/initial-setup") {
                return {
                    ok: true,
                    json: async () => ({ success: true })
                };
            }
            throw new Error(`Unexpected test request: ${url}`);
        },
        alert() {}
    });

    const script = inlineSetupScript.replace(/\s*checkInitialSetup\(\);\s*$/, "");
    vm.runInContext(
        `${script}\nglobalThis.setupCheck = checkInitialSetup();`,
        context
    );

    return { context, elements };
}

test("login and initial-setup forms are sibling containers", () => {
    const parents = getDivParents(loginHtml);
    assert.ok(parents.has("loginForm"));
    assert.ok(parents.has("initialSetupForm"));
    assert.equal(parents.get("loginForm"), parents.get("initialSetupForm"));
});

test("setup status selects the correct visible form", async () => {
    const newInstall = createLoginContext(true);
    await newInstall.context.setupCheck;
    assert.equal(newInstall.elements.get("loginForm").style.display, "none");
    assert.equal(newInstall.elements.get("initialSetupForm").style.display, "flex");

    const existingInstall = createLoginContext(false);
    await existingInstall.context.setupCheck;
    assert.equal(existingInstall.elements.get("loginForm").style.display, "flex");
    assert.equal(existingInstall.elements.get("initialSetupForm").style.display, "none");
});

test("successful first-admin setup returns to the sign-in form", async () => {
    const { context, elements } = createLoginContext(true);
    await context.setupCheck;
    await vm.runInContext("createInitialAdmin()", context);

    assert.equal(elements.get("initialSetupForm").style.display, "none");
    assert.equal(elements.get("loginForm").style.display, "flex");
    assert.equal(elements.get("username").value, "FictionalAdmin");
});
