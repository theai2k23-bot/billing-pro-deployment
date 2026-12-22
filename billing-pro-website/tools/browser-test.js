const puppeteer = require("puppeteer");

async function main() {
    const browser = await puppeteer.launch({
        headless: true,
        args: ["--no-sandbox"]
    });
    const page = await browser.newPage();
    const errors = [];
    page.on("console", message => {
        if (message.type() === "error") {
            errors.push(message.text());
        }
    });
    page.on("pageerror", error => errors.push(error.message));

    for (const route of ["/", "/privacy", "/terms", "/refund"]) {
        await page.goto(`https://billing-pro-website-20261222.web.app${route}`, {
            waitUntil: "networkidle0"
        });
        const fitsViewport = await page.$eval(
            "body",
            body => body.scrollWidth <= body.clientWidth
        );
        console.log(route, await page.title(), fitsViewport);
    }

    await page.setViewport({ width: 390, height: 844 });
    await page.goto("https://billing-pro-website-20261222.web.app", {
        waitUntil: "networkidle0"
    });
    const mobileFits = await page.$eval(
        "body",
        body => body.scrollWidth <= body.clientWidth
    );
    console.log("mobile", mobileFits);
    console.log("console-errors", errors.length);
    if (errors.length) {
        console.log(errors.join("\n"));
    }

    await browser.close();
    if (errors.length || !mobileFits) {
        process.exitCode = 1;
    }
}

main().catch(error => {
    console.error(error);
    process.exit(1);
});
