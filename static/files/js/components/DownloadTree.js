import { useEffect, useRef, useState } from "preact/hooks";
import { html } from "../html.js";
import { Icon } from "../icons.js";
import { ago, bytes } from "../lib/format.js";
import {
  absoluteHref, childPath, downloadHref, fileIcon, finalPath, findTorrentFile, finishedFiles, hasFinishedFile,
  indexTorrentFiles, isDir, isDownloading, previewKind, startsClosed,
} from "../lib/tree.js";
import { CopyButton } from "./CopyButton.js";
import { ShareButton } from "./ShareButton.js";

// Players take focus when they open, so Space controls them rather than
// pressing the preview toggle that was just clicked.
function Preview({ kind, src }) {
  const player = useRef(null);
  useEffect(() => { if (player.current) player.current.focus(); }, []);
  if (kind === "audio") return html`<audio ref=${player} class="preview" controls src=${src}></audio>`;
  if (kind === "image") return html`<img class="preview" src=${src} alt="" />`;
  return html`<video ref=${player} class="preview" controls autoplay playsinline src=${src}></video>`;
}

function TreeNode({ node, path, files, api, onError }) {
  const dir = isDir(node);
  const [open, setOpen] = useState(() => !startsClosed(node));
  const [confirm, setConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [preview, setPreview] = useState(false);
  const armedAt = useRef(0);
  const settle = useRef(0);
  useEffect(() => () => clearTimeout(settle.current), []);
  const downloading = !dir && isDownloading(findTorrentFile(files, path));
  const linkPath = downloading ? finalPath(path) : path;
  const icon = downloading ? "loader" : fileIcon(path);
  const kind = dir ? null : previewKind(linkPath);
  const href = downloadHref(linkPath);
  const canCopy = downloading || hasFinishedFile(node, path, files);
  const linksOf = (paths) => paths.map((p) => absoluteHref(p, window.location.href)).join("\n");

  useEffect(() => {
    if (!confirm) return undefined;
    const id = setTimeout(() => setConfirm(false), 3000);
    return () => clearTimeout(id);
  }, [confirm]);

  const arm = () => {
    armedAt.current = Date.now();
    setConfirm(true);
  };
  const remove = async () => {
    // the confirm button replaces the trash button in place, so the second
    // click of a double-click would land on it; require a deliberate click
    if (Date.now() - armedAt.current < 400) return;
    setDeleting(true);
    try {
      await api.deleteDownload(path);
      // the next listing normally removes this row; if the file is back by
      // then (a torrent still writing it), show it as a file again
      settle.current = setTimeout(() => { setDeleting(false); setConfirm(false); }, 3000);
    } catch (e) {
      setDeleting(false);
      setConfirm(false);
      onError(e);
    }
  };

  return html`<li class="node">
    <div class="row">
      ${dir
        ? html`<button type="button" class="icon-btn" aria-expanded=${open}
            aria-label=${(open ? "Collapse " : "Expand ") + node.Name} onClick=${() => setOpen(!open)}>
            <${Icon} name=${open ? "folderOpen" : "folder"} />
          </button>`
        : html`<${Icon} name=${icon} class=${downloading ? "spin" : icon} />`}
      <div class="details">
        <a class="label" href=${href}>${node.Name}</a>
        <div class="meta">${node.Partial ? "over " : ""}${bytes(node.Size)} · ${ago(node.Modified)}</div>
      </div>
      <span class="controls">
        ${dir
          ? canCopy && html`<${CopyButton} title="Copy links"
              getText=${() => linksOf(finishedFiles(node, path, files))}
              label=${"Copy all links in " + node.Name}
              done=${(text) => "Copied " + text.split("\n").length} />`
          : canCopy && html`<${CopyButton} title="Copy link" getText=${() => linksOf([linkPath])}
              label=${"Copy link to " + node.Name} done="Copied" />`}
        ${canCopy && html`<${ShareButton} name=${node.Name} api=${api} onError=${onError}
          getPaths=${() => (dir ? finishedFiles(node, path, files) : [linkPath])} />`}
        ${kind && html`<button type="button" class=${"icon-btn" + (preview ? " on" : "")} aria-pressed=${preview} title=${preview ? "Hide preview" : "Preview"}
          aria-label=${(preview ? "Hide preview of " : "Preview ") + node.Name} onClick=${() => setPreview(!preview)}>
          <${Icon} name=${preview ? "x" : "play"} />
        </button>`}
        ${downloading ? null : deleting
          ? html`<${Icon} name="loader" class="spin" label="Deleting" />`
          : confirm
            ? html`<button type="button" class="icon-btn danger on" title="Confirm delete" aria-label=${"Confirm delete " + node.Name} onClick=${remove}><${Icon} name="check" /></button>`
            : html`<button type="button" class="icon-btn danger" title="Delete" aria-label=${"Delete " + node.Name} onClick=${arm}><${Icon} name="trash" /></button>`}
      </span>
    </div>
    ${preview && kind && html`<${Preview} kind=${kind} src=${href} />`}
    ${dir && open && (node.Children.length > 0 || node.Hidden > 0) && html`<ul class="tree">
      ${node.Children.map((c) => html`<${TreeNode} key=${finalPath(c.Name)} node=${c} path=${childPath(path, c.Name)}
        files=${files} api=${api} onError=${onError} />`)}
      <${NotShown} count=${node.Hidden} />
    </ul>`}
  </li>`;
}

function NotShown({ count }) {
  if (!count) return null;
  return html`<li class="not-shown">${count.toLocaleString("en")} more ${count === 1 ? "item" : "items"} not shown</li>`;
}

export function DownloadTree({ root, torrents, api, onError }) {
  const children = (root && root.Children) || [];
  const files = indexTorrentFiles(torrents);
  return html`<section class="downloads" aria-labelledby="downloads-title">
    <div class="section-header">
      <${Icon} name="folder" /><h2 id="downloads-title">Downloads</h2>
      <span class="count">${children.length + ((root && root.Hidden) || 0)}</span>
    </div>
    ${root && root.Partial && html`<p class="list-note">Too many files to list them all. Copy links and Share
      skip the ones not shown. ${root.Hidden > 0
        ? "Deleting some files makes room for the rest."
        : "Click a folder's name to download the folder as a zip."}</p>`}
    ${children.length === 0
      ? html`<div class="empty">
          <img src="empty-folder.svg" alt="" width="88" height="64" />
          <h3>No files yet</h3>
          <p>Your files will appear here as they download.</p>
        </div>`
      : html`<ul class="tree">
          ${children.map((n) => html`<${TreeNode} key=${finalPath(n.Name)} node=${n} path=${n.Name} files=${files} api=${api} onError=${onError} />`)}
          <${NotShown} count=${root.Hidden} />
        </ul>`}
  </section>`;
}
