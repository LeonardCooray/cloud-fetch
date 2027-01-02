import { test } from "node:test";
import assert from "node:assert/strict";
import { STATUS_LABELS, torrentStatus, eta, statusLine, transferStats, isFinished, ordinal } from "./status.js";

const GB = 1e9;
const MB = 1e6;
const t = (over) => ({ Loaded: true, Started: true, Percent: 0, Size: 0, Downloaded: 0, DownloadRate: 0, ...over });

test("torrentStatus follows the spec's rule table", () => {
  assert.equal(torrentStatus(t({ Loaded: false })), "loading");
  assert.equal(torrentStatus(t({ Started: true, Percent: 100 })), "seeding");
  assert.equal(torrentStatus(t({ Started: true, Percent: 42.5 })), "downloading");
  assert.equal(torrentStatus(t({ Started: false, Percent: 100 })), "done");
  assert.equal(torrentStatus(t({ Started: false, Percent: 63 })), "paused");
});

test("torrentStatus tolerates missing fields", () => {
  assert.equal(torrentStatus(null), "loading");
  assert.equal(torrentStatus({}), "loading");
  assert.equal(torrentStatus({ Loaded: true }), "paused");
  assert.equal(torrentStatus({ Loaded: true, Started: true }), "downloading");
});

test("every status has a sentence-case label", () => {
  assert.deepEqual(STATUS_LABELS, {
    loading: "Loading", downloading: "Downloading", seeding: "Seeding", done: "Done", paused: "Paused", held: "On hold", queued: "Queued",
  });
});

test("eta formats the remaining time in friendly units", () => {
  const at = (secondsLeft) => eta(t({ Size: 1000 + secondsLeft * MB, Downloaded: 1000, DownloadRate: MB }));
  assert.equal(at(30), "less than a minute left");
  assert.equal(at(59), "less than a minute left");
  assert.equal(at(60), "about 1 min left");
  assert.equal(at(14 * 60), "about 14 min left");
  assert.equal(at(3590), "about 1 h left"); // rounds to 60 min
  assert.equal(at(2 * 3600 + 20 * 60), "about 2 h 20 min left");
  assert.equal(at(3 * 3600), "about 3 h left");
  assert.equal(at(10 * 3600 + 20 * 60), "about 10 h left"); // minutes dropped from 10 h
  assert.equal(at(23 * 3600 + 59 * 60 + 40), "more than a day left"); // rounds to 1440 min
  assert.equal(at(3 * 86400), "more than a day left");
});

test("eta is null when it can't be estimated", () => {
  assert.equal(eta(t({ Size: 10 * MB, Downloaded: 0, DownloadRate: 0 })), null);
  assert.equal(eta(t({ Size: 0, Downloaded: 0, DownloadRate: MB })), null);
  assert.equal(eta(t({ Size: 10, Downloaded: 20, DownloadRate: MB })), null);
  assert.equal(eta(t({ Started: false, Size: 10 * MB, DownloadRate: MB })), null);
  assert.equal(eta(t({ Percent: 100, Size: 10 * MB, DownloadRate: MB })), null);
  assert.equal(eta({ Loaded: true, Started: true, DownloadRate: MB }), null);
});

test("statusLine while downloading shows progress, rate and ETA", () => {
  assert.deepEqual(
    statusLine(t({ Size: 7.4 * GB, Downloaded: 3.1 * GB, Percent: 41.89, DownloadRate: 5.2 * MB })),
    { main: "3.1 GB of 7.4 GB · 41%", rate: "5.2 MB/s", note: "about 14 min left" },
  );
});

test("statusLine at 0 B/s says it is waiting for peers", () => {
  assert.deepEqual(
    statusLine(t({ Size: 64000, Downloaded: 0, Percent: 0 })),
    { main: "0 B of 64 KB · 0%", rate: "0 B/s", note: "waiting for peers" },
  );
});

test("statusLine for complete, paused and loading torrents", () => {
  assert.deepEqual(statusLine(t({ Started: true, Percent: 100, Size: 12 * MB, Downloaded: 12 * MB })),
    { main: "12 MB · complete", rate: null, note: null });
  assert.deepEqual(statusLine(t({ Started: false, Percent: 100, Size: 12 * MB })),
    { main: "12 MB · complete", rate: null, note: null });
  assert.deepEqual(statusLine(t({ Started: false, Percent: 63.2, Size: 2.1 * GB, Downloaded: 1.3 * GB })),
    { main: "1.3 GB of 2.1 GB · 63%", rate: null, note: null });
  assert.deepEqual(statusLine(t({ Loaded: false })), { main: "", rate: null, note: null });
});

test("statusLine never shows 100% for an unfinished torrent", () => {
  assert.equal(statusLine(t({ Percent: 99.99, Size: 100, Downloaded: 99 })).main, "99 B of 100 B · 99%");
});

const files = (...fs) => fs.map(([Started, Percent, Size]) => ({ Started, Percent, Size }));

test("a torrent is complete when every selected file is, even with files left unticked", () => {
  const Files = files([true, 100, 12 * MB], [false, 0, 100 * MB]);
  assert.equal(torrentStatus(t({ Started: true, Percent: 10.7, Files })), "seeding");
  assert.equal(torrentStatus(t({ Started: false, Percent: 10.7, Files })), "done");
  assert.deepEqual(statusLine(t({ Started: false, Percent: 10.7, Size: 112 * MB, Files })),
    { main: "12 MB · complete", rate: null, note: null });
});

test("with nothing selected, completeness falls back to the torrent's percent", () => {
  const Files = files([false, 0, 12 * MB]);
  assert.equal(torrentStatus(t({ Started: true, Percent: 0, Files })), "downloading");
});

test("eta only counts the selected files still to download", () => {
  const Files = files([true, 50, 1200 * MB], [false, 0, 10000 * MB]);
  const torrent = t({ Size: 11200 * MB, Downloaded: 600 * MB, Percent: 5.35, DownloadRate: MB, Files });
  assert.equal(eta(torrent), "about 10 min left");
});

test("a complete, running torrent only reads Seeding when the engine uploads", () => {
  const done = t({ Started: true, Percent: 100, Size: 12 * MB });
  assert.equal(torrentStatus(done, { seeding: true }), "seeding");
  assert.equal(torrentStatus(done, { seeding: false }), "done");
  assert.deepEqual(statusLine(done, { seeding: false }), { main: "12 MB · complete", rate: null, note: null });
});

test("the seeding flag doesn't touch unfinished or paused torrents", () => {
  assert.equal(torrentStatus(t({ Started: true, Percent: 40 }), { seeding: false }), "downloading");
  assert.equal(torrentStatus(t({ Started: false, Percent: 40 }), { seeding: false }), "paused");
  assert.equal(torrentStatus(t({ Loaded: false }), { seeding: false }), "loading");
});

test("transferStats sums the download rate of running torrents only", () => {
  assert.deepEqual(transferStats(null), { active: 0, total: 0, rate: 0 });
  assert.deepEqual(transferStats({}), { active: 0, total: 0, rate: 0 });
  assert.deepEqual(transferStats({
    a: t({ DownloadRate: 2 * MB }),
    b: t({ DownloadRate: 0.5 * MB }),
    paused: t({ Started: false, DownloadRate: 9 * MB }),
    loading: t({ Loaded: false, DownloadRate: 9 * MB }),
    queued: t({ Queued: true, DownloadRate: 9 * MB }),
    held: t({ SpacePaused: true, DownloadRate: 9 * MB }),
    junk: t({ DownloadRate: NaN }),
  }), { active: 3, total: 7, rate: 2.5 * MB });
});

test("seeding counts as active without contributing to download speed", () => {
  const torrents = {
    a: t({ DownloadRate: MB }),
    complete: t({ Percent: 100, DownloadRate: 2 * MB }),
    paused: t({ Started: false, Percent: 100 }),
  };
  assert.deepEqual(transferStats(torrents, { seeding: true }), { active: 2, total: 3, rate: MB });
  assert.deepEqual(transferStats(torrents, { seeding: false }), { active: 1, total: 3, rate: MB });
});

test("isFinished counts done and seeding torrents, nothing else", () => {
  const picked = (pct) => ({ Started: true, Percent: pct, Size: 1 });
  assert.equal(isFinished({ Loaded: true, Started: true, Files: [picked(100)] }), true);
  assert.equal(isFinished({ Loaded: true, Started: false, Files: [picked(100)] }), true);
  assert.equal(isFinished({ Loaded: true, Started: true, Files: [picked(50)] }), false);
  assert.equal(isFinished({ Loaded: true, Started: false, Files: [picked(50)] }), false);
  assert.equal(isFinished({ Loaded: false, Percent: 100 }), false);
});

test("a torrent the low-disk guard holds reads On hold until it's complete", () => {
  const held = { Loaded: true, Started: true, SpacePaused: true, Percent: 40, Downloaded: 40, Size: 100, DownloadRate: 0 };
  assert.equal(torrentStatus(held), "held");
  assert.equal(STATUS_LABELS.held, "On hold");
  assert.deepEqual(statusLine(held), { main: "40 B of 100 B · 40%", rate: null, note: "waiting for disk space" });
  assert.equal(eta(held), null);
  assert.equal(torrentStatus({ ...held, Percent: 100 }, { seeding: false }), "done");
  assert.equal(torrentStatus({ ...held, Started: false, SpacePaused: false }), "paused");
});

test("a torrent waiting for a download slot reads Queued with its place in line", () => {
  const queued = { Loaded: true, Started: true, Queued: true, QueuePosition: 2, Percent: 40, Downloaded: 40, Size: 100, DownloadRate: 0 };
  assert.equal(torrentStatus(queued), "queued");
  assert.equal(STATUS_LABELS.queued, "Queued");
  assert.deepEqual(statusLine(queued), { main: "40 B of 100 B · 40%", rate: null, note: "2nd in line" });
  assert.equal(statusLine({ ...queued, QueuePosition: 0 }).note, "waiting for a slot");
  assert.equal(eta(queued), null);
  // queued wins over the disk hold: it won't download when space is back either
  assert.equal(torrentStatus({ ...queued, SpacePaused: true }), "queued");
  assert.equal(torrentStatus({ ...queued, Percent: 100 }), "seeding");
  assert.equal(torrentStatus({ ...queued, Started: false, Queued: false }), "paused");
  assert.equal(isFinished(queued), false);
});

test("ordinal suffixes", () => {
  const got = [1, 2, 3, 4, 10, 11, 12, 13, 21, 22, 23, 101, 111, 112].map(ordinal);
  assert.deepEqual(got, ["1st", "2nd", "3rd", "4th", "10th", "11th", "12th", "13th", "21st", "22nd", "23rd", "101st", "111th", "112th"]);
});
