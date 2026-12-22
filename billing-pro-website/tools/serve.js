const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..", "dist");
const port = Number(process.env.PORT || 8080);

http.createServer((request, response) => {
    const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    let filePath = path.join(root, requestPath === "/" ? "index.html" : requestPath);
    if (!filePath.startsWith(root)) {
        response.writeHead(403).end("Forbidden");
        return;
    }
    if (!path.extname(filePath)) {
        filePath += ".html";
    }
    fs.readFile(filePath, (error, contents) => {
        if (error) {
            fs.readFile(path.join(root, "404.html"), (notFoundError, notFound) => {
                response.writeHead(notFoundError ? 404 : 404, {
                    "Content-Type": "text/html; charset=utf-8"
                });
                response.end(notFoundError ? "Not Found" : notFound);
            });
            return;
        }
        const type = path.extname(filePath) === ".html" ? "text/html" :
            path.extname(filePath) === ".css" ? "text/css" :
            path.extname(filePath) === ".js" ? "application/javascript" :
            path.extname(filePath) === ".svg" ? "image/svg+xml" : "application/octet-stream";
        response.writeHead(200, { "Content-Type": type });
        response.end(contents);
    });
}).listen(port, "127.0.0.1", () => {
    console.log(`Billing Pro website: http://127.0.0.1:${port}`);
});
