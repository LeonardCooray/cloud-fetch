import http from "node:http";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test, expect } from "../fixtures.mjs";
import { makeTorrent } from "../lib/torrent.mjs";

test.use({ serverOptions: { auth: "leo:pw" }, httpCredentials: { username: "leo", password: "pw" } });

// The app is on 127.0.0.1, so a page on localhost is another site to the browser.
async function otherSite(body = "") {
  const server = http.createServer((_, res) => {
    res.setHeader("Content-Type", "text/html");
    res.end("<!doctype html><title>Other site</title>" + body);
  });
  await new Promise((r) => server.listen(0, "localhost", r));
  return { url: `http://localhost:${server.address().port}/`, close: () => new Promise((r) => server.close(r)) };
}

test("another site can't add a torrent with the browser's login", async ({ page, app }) => {
  const site = await otherSite();
  const other = await page.context().newPage();
  try {
    await other.goto(site.url);
    const torrent = [...makeTorrent("Planted", [{ path: "a.bin", size: 16384 }]).torrent];
    const answer = other.waitForResponse((r) => r.url().endsWith("/api/torrentfile"));
    await other.evaluate(
      ([url, bytes]) => fetch(url, { method: "POST", mode: "no-cors", credentials: "include", body: new Uint8Array(bytes) }),
      [app.url + "api/torrentfile", torrent],
    );
    expect((await answer).status()).toBe(403);
  } finally {
    await other.close();
    await site.close();
  }
});

test("another site can't show the UI inside its own page", async ({ page, app }) => {
  const site = await otherSite(`<iframe src="${app.url}"></iframe>`);
  const other = await page.context().newPage();
  try {
    const blocked = other.waitForEvent("console", { predicate: (m) => m.text().includes("frame-ancestors"), timeout: 15_000 });
    await other.goto(site.url);
    await blocked;
    await expect(other.frameLocator("iframe").locator("#app")).toHaveCount(0);
  } finally {
    await other.close();
    await site.close();
  }
});

test("a downloaded page opens but can't run scripts", async ({ page, app }) => {
  await writeFile(
    join(app.downloads, "page.html"),
    `<!doctype html><title>Still</title><h1>Readme</h1><script>document.title = "Ran"</script>`,
  );
  await expect(page.getByRole("link", { name: "page.html" })).toBeVisible();
  const opened = await page.context().newPage();
  await opened.goto(app.url + "download/page.html");
  await expect(opened.getByRole("heading", { name: "Readme" })).toBeVisible();
  expect(await opened.title()).toBe("Still");
  await opened.close();
});
