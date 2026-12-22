const puppeteer = require("puppeteer");

async function main() {
    const browser = await puppeteer.launch({
        headless: true,
        args: ["--no-sandbox"]
    });
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => {
        if (message.type() === "error") {
            errors.push(message.text());
        }
    });

    await page.goto("http://127.0.0.1:8080", {
        waitUntil: "networkidle0"
    });
    await page.click("[data-buy-premium]");
    await page.type("#purchaseEmail", "test@example.com");
    await page.click("#purchaseForm button[type='submit']");
    await page.waitForFunction(() => {
        return document.querySelector("#purchaseStatus")?.textContent.includes("Verifying") ||
            document.querySelector("#purchaseStatus")?.textContent.includes("Checkout error") ||
            document.querySelector("iframe[src*='razorpay']");
    }, { timeout: 30000 });

    const status = await page.$eval("#purchaseStatus", element => element.textContent);
    const checkoutFrame = await page.$("iframe[src*='razorpay']");
    console.log("checkout-status", status);
    console.log("checkout-modal", Boolean(checkoutFrame));
    console.log("console-errors", errors.length);

    await browser.close();
    if (!checkoutFrame || errors.length) {
        process.exitCode = 1;
    }
}

main().catch(error => {
    console.error(error);
    process.exit(1);
});
