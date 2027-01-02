import { bytes } from "./format.js";

export const STATUS_LABELS = {
  loading: "Loading",
  downloading: "Downloading",
  seeding: "Seeding",
  done: "Done",
  paused: "Paused",
  held: "On hold",
  queued: "Queued",
};

// torrentStatus derives a torrent's state from the fields the server already
// sends. A complete torrent that is still started is seeding only when the
// engine uploads (EnableUpload and EnableSeeding); otherwise it's done. A
// started one waiting for a download slot (Queued) is queued, and one the
// low-disk guard holds (SpacePaused) is on hold. Queued wins when both are
// set: it won't download when space comes back either, and the low-disk
// notice above the list already explains the hold.
// selection sums the files ticked for download. Percent counts unticked
// files too, so a torrent whose selected files are all complete is finished
// even though Percent never reaches 100. Null when nothing is selected.
function selection(t) {
  const picked = (t.Files || []).filter((f) => f && f.Started);
  if (picked.length === 0) return null;
  let size = 0;
  let left = 0;
  for (const f of picked) {
    size += f.Size || 0;
    left += (f.Size || 0) * (1 - Math.min(f.Percent || 0, 100) / 100);
  }
  return { size, left, complete: picked.every((f) => (f.Percent || 0) >= 100) };
}

export function torrentStatus(t, { seeding = true } = {}) {
  if (!t || !t.Loaded) return "loading";
  const picked = selection(t);
  const complete = picked ? picked.complete : (t.Percent || 0) >= 100;
  if (t.Started) {
    if (complete) return seeding ? "seeding" : "done";
    return t.Queued ? "queued" : t.SpacePaused ? "held" : "downloading";
  }
  return complete ? "done" : "paused";
}

// isFinished matches the server's Engine.ClearFinished: done or seeding.
export function isFinished(t) {
  const status = torrentStatus(t);
  return status === "done" || status === "seeding";
}

export function eta(t) {
  if (torrentStatus(t) !== "downloading") return null;
  const rate = t.DownloadRate || 0;
  const picked = selection(t);
  const left = picked ? picked.left : (t.Size || 0) - (t.Downloaded || 0);
  if (!(rate > 0) || !(left > 0)) return null;
  const seconds = left / rate;
  if (seconds < 60) return "less than a minute left";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `about ${minutes} min left`;
  if (minutes >= 1440) return "more than a day left";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h >= 10 || m === 0) return `about ${h} h left`;
  return `about ${h} h ${m} min left`;
}

// statusLine splits the card's status text so the rate can be emphasised.
// Percent is floored so an unfinished torrent never reads 100%.
export function statusLine(t, options) {
  const status = torrentStatus(t, options);
  if (status === "loading") return { main: "", rate: null, note: null };
  if (status === "seeding" || status === "done") {
    const picked = selection(t);
    return { main: `${bytes(picked ? picked.size : t.Size)} · complete`, rate: null, note: null };
  }
  const main = `${bytes(t.Downloaded)} of ${bytes(t.Size)} · ${Math.floor(t.Percent || 0)}%`;
  if (status === "paused") return { main, rate: null, note: null };
  if (status === "held") return { main, rate: null, note: "waiting for disk space" };
  if (status === "queued") return { main, rate: null, note: t.QueuePosition > 0 ? `${ordinal(t.QueuePosition)} in line` : "waiting for a slot" };
  const rate = t.DownloadRate || 0;
  return { main, rate: `${bytes(rate)}/s`, note: rate > 0 ? eta(t) : "waiting for peers" };
}

// ordinal gives 1st, 2nd, 3rd, 4th, 11th, 12th, 13th, 21st and so on.
export function ordinal(n) {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th";
  return `${n}${suffix}`;
}

// Stopped torrents can retain an old rate, and queued or held torrents
// can report a rate for data being verified locally.
export function transferStats(torrents, options) {
  const list = Object.values(torrents || {});
  let active = 0;
  let rate = 0;
  for (const t of list) {
    const status = torrentStatus(t, options);
    if (status === "downloading" || status === "seeding") active++;
    if (status === "downloading" && Number.isFinite(t.DownloadRate)) rate += t.DownloadRate;
  }
  return { active, total: list.length, rate };
}
