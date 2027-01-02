import { test, expect } from "../fixtures.mjs";
import { makeTorrent, writeData } from "../lib/torrent.mjs";

test("the upload button adds a local torrent from the phone layout", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const t = makeTorrent("local.bin", [{ path: "local.bin", size: 16384 }]);
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Upload .torrent files" }).click();
  await (await chooser).setFiles({ name: "local.torrent", mimeType: "application/x-bittorrent", buffer: t.torrent });
  await expect(page.getByRole("article", { name: "local.bin" })).toBeVisible();
});

test.describe("with seeding on", () => {
  test.use({ serverOptions: { seeding: true } });

  test("a complete torrent seeds, pauses to Done and resumes", async ({ page, app }) => {
    const t = makeTorrent("Fixture Show", [{ path: "E01.mkv", size: 32768 }, { path: "E02.mkv", size: 32768 }]);
    await writeData(app.downloads, t);
    await app.addTorrent(t.torrent);
    const card = page.getByRole("article", { name: "Fixture Show" });
    await expect(card.locator(".badge")).toHaveText("Seeding", { timeout: 30_000 });
    await expect(card.locator(".status")).toHaveText("65.5 KB · complete");
    await card.getByRole("button", { name: "Pause" }).click();
    await expect(card.locator(".badge")).toHaveText("Done");
    await expect(card.getByRole("button", { name: "Remove" })).toBeVisible();
    await card.getByRole("button", { name: "Resume" }).click();
    await expect(card.locator(".badge")).toHaveText("Seeding");
    await expect(card.getByRole("button", { name: "Remove" })).toHaveCount(0);
  });
});

test("a complete torrent reads Done while running when seeding is off", async ({ page, app }) => {
  const t = makeTorrent("Quiet Show", [{ path: "E01.mkv", size: 16384 }]);
  await writeData(app.downloads, t);
  await app.addTorrent(t.torrent);
  const card = page.getByRole("article", { name: "Quiet Show" });
  await expect(card.locator(".badge")).toHaveText("Done", { timeout: 30_000 });
  await expect(card.getByRole("button", { name: "Pause" })).toBeVisible();
  await expect(card.locator(".status")).toHaveText("16.4 KB · complete");
});

test("an incomplete torrent downloads, waits for peers and pauses", async ({ page, app }) => {
  const active = page.locator(".overview .activity dd");
  await expect(active).toHaveText("0");
  const t = makeTorrent("lonely.bin", [{ path: "lonely.bin", size: 65536 }]);
  await app.addTorrent(t.torrent);
  const card = page.getByRole("article", { name: "lonely.bin" });
  await expect(card.locator(".badge")).toHaveText("Downloading");
  await expect(active).toHaveText("1");
  await expect(page.locator(".overview .download dd")).toHaveText("0 B/s");
  await expect(card.locator(".status")).toHaveText("0 B of 65.5 KB · 0% · 0 B/s · waiting for peers");
  await expect(card.getByRole("button", { name: "Start" })).toHaveCount(0);
  await card.getByRole("button", { name: "Pause" }).click();
  await expect(card.locator(".badge")).toHaveText("Paused");
  await expect(active).toHaveText("0");
  await expect(card.locator(".status")).toHaveText("0 B of 65.5 KB · 0%");
  await expect(card.getByRole("button", { name: "Remove" })).toBeVisible();
});

test("the infohash lives in the Files panel, not the card header", async ({ page, app }) => {
  const t = makeTorrent("hash.bin", [{ path: "hash.bin", size: 16384 }]);
  await app.addTorrent(t.torrent);
  const card = page.getByRole("article", { name: "hash.bin" });
  await expect(card.locator(".badge")).toBeVisible();
  await expect(card.getByText(/^#[0-9a-f]{40}$/)).toHaveCount(0);
  await card.getByRole("button", { name: "Files" }).click();
  await expect(card.locator(".files-panel .hash")).toHaveText(/^#[0-9a-f]{40}$/);
});

test("card buttons get their own full-width row on a phone", async ({ page, app }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const t = makeTorrent("phone.bin", [{ path: "phone.bin", size: 16384 }]);
  await app.addTorrent(t.torrent);
  const card = page.getByRole("article", { name: "phone.bin" });
  await expect(card.locator(".badge")).toBeVisible();
  const name = await card.locator(".name").boundingBox();
  const buttons = card.locator(".buttons button");
  for (const b of await buttons.all()) {
    const box = await b.boundingBox();
    expect(box.y).toBeGreaterThanOrEqual(name.y + name.height - 1);
    expect(box.height).toBeGreaterThanOrEqual(36);
    expect(box.width).toBeGreaterThanOrEqual(80);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("Clear finished takes finished torrents off the list and keeps their files", async ({ page, app }) => {
  const done = makeTorrent("Done Show", [{ path: "E01.mkv", size: 16384 }]);
  await writeData(app.downloads, done);
  await app.addTorrent(done.torrent);
  const busy = makeTorrent("busy.bin", [{ path: "busy.bin", size: 65536 }]);
  await app.addTorrent(busy.torrent);
  const clear = page.getByRole("button", { name: "Clear finished" });
  await expect(page.getByRole("article", { name: "busy.bin" }).locator(".badge")).toHaveText("Downloading");
  await expect(page.getByRole("article", { name: "Done Show" }).locator(".badge")).toHaveText("Done", { timeout: 30_000 });
  await clear.click();
  await expect(page.getByRole("article", { name: "Done Show" })).toHaveCount(0);
  await expect(page.getByRole("article", { name: "busy.bin" })).toBeVisible();
  await expect(clear).toHaveCount(0);
  await expect(page.locator(".downloads .node > .row", { hasText: "Done Show" })).toBeVisible();
});

test("Clear finished only shows once something has finished", async ({ page, app }) => {
  const busy = makeTorrent("busy.bin", [{ path: "busy.bin", size: 65536 }]);
  await app.addTorrent(busy.torrent);
  await expect(page.getByRole("article", { name: "busy.bin" }).locator(".badge")).toHaveText("Downloading");
  await expect(page.getByRole("button", { name: "Clear finished" })).toHaveCount(0);
});
