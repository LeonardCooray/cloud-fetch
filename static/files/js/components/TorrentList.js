import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { html } from "../html.js";
import { Icon } from "../icons.js";
import { sortTorrents } from "../lib/tree.js";
import { STATUS_LABELS, isFinished, statusLine, torrentStatus } from "../lib/status.js";
import { FileTable } from "./FileTable.js";

function TorrentCard({ t, seeding, api, onError }) {
  const [showFiles, setShowFiles] = useState(false);
  const [refocus, setRefocus] = useState(false);
  const card = useRef(null);
  const pause = useRef(null);
  const act = (action) => api.torrent(action, t.InfoHash).catch(onError);
  const status = torrentStatus(t, { seeding });
  const line = statusLine(t, { seeding });
  const pct = t.Percent || 0;
  const startNow = () => api.torrent("startnow", t.InfoHash).then(() => setRefocus(true), onError);
  // Start now is hidden while the low-disk guard holds the torrent, since
  // the server refuses it then. It goes away once the torrent leaves the
  // queue, which would drop keyboard focus on the page; Pause takes it
  // instead, unless focus has moved elsewhere in the meantime
  useLayoutEffect(() => {
    if (!refocus || status === "queued") return;
    setRefocus(false);
    const active = document.activeElement;
    if (pause.current && (!active || active === document.body || card.current.contains(active))) pause.current.focus();
  }, [refocus, status]);
  return html`<article ref=${card} class=${"torrent is-" + status} aria-label=${t.Name || t.InfoHash}>
    <div class="torrent-top">
      <div class="name">${t.Name || t.InfoHash}</div>
      <div class="buttons">
        <button type="button" class=${showFiles ? "on" : ""} aria-expanded=${showFiles} title="Files" disabled=${!t.Loaded}
          onClick=${() => setShowFiles(!showFiles)}><${Icon} name="files" /><span class="btn-label">Files</span></button>
        ${status === "queued" && !t.SpacePaused && html`<button type="button" class="go" title="Start now, over the active torrents limit"
          onClick=${startNow}><${Icon} name="play" /><span class="btn-label">Start now</span></button>`}
        ${t.Started
          ? html`<button type="button" ref=${pause} title="Pause" onClick=${() => act("stop")}><${Icon} name="pause" /><span class="btn-label">Pause</span></button>`
          : html`<button type="button" class="go" title="Resume" onClick=${() => act("start")}><${Icon} name="play" /><span class="btn-label">Resume</span></button>`}
        ${!t.Started && html`<button type="button" class="danger" title=${t.Loaded ? "Remove" : "Cancel"} onClick=${() => act("delete")}>
          <${Icon} name=${t.Loaded ? "trash" : "x"} /><span class="btn-label">${t.Loaded ? "Remove" : "Cancel"}</span>
        </button>`}
      </div>
    </div>
    <div class="torrent-detail">
      <span class=${"badge badge-" + status}>${!t.Loaded && html`<${Icon} name="loader" class="spin" />`}${STATUS_LABELS[status]}</span>
      ${line.main && html`<div class="status">
        ${line.main}${line.rate && html` · <strong>${line.rate}</strong>`}${line.note && ` · ${line.note}`}
      </div>`}
    </div>
    <div class="progress" role="progressbar" aria-label="Progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow=${t.Loaded ? pct : null}>
      <div class="bar" style=${{ width: pct + "%" }}></div>
    </div>
    ${showFiles && t.Loaded && html`<${FileTable} infohash=${t.InfoHash} files=${t.Files} size=${t.Size}
      onSelect=${(path, on) => api.file(on ? "start" : "stop", t.InfoHash, path).catch((e) => { onError(e); throw e; })} />`}
  </article>`;
}

// Clear finished only takes torrents off the list, like Remove; the files
// stay in Downloads, so it doesn't ask first.
export function TorrentList({ torrents, seeding, api, onError }) {
  const list = sortTorrents(torrents);
  const finished = list.filter(isFinished).length;
  return html`<section class="torrents" aria-labelledby="torrents-title">
    <div class="section-header">
      <${Icon} name="layers" /><h2 id="torrents-title">Torrents</h2>
      <span class="count">${list.length}</span>
      ${finished > 0 && html`<button type="button" class="clear-finished" onClick=${() => api.clearFinished().catch(onError)}
        title="Remove finished torrents from the list; their files stay in Downloads">Clear finished</button>`}
    </div>
    ${list.length === 0
      ? html`<div class="empty">
          <img src="empty-cloud.svg" alt="" width="88" height="64" />
          <h3>No torrents yet</h3>
          <p>Drop a .torrent file here or paste a magnet link above.</p>
        </div>`
      : list.map((t) => html`<${TorrentCard} key=${t.InfoHash} t=${t} seeding=${seeding} api=${api} onError=${onError} />`)}
  </section>`;
}
