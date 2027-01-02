import { html } from "../html.js";
import { Icon } from "../icons.js";
import { bytes } from "../lib/format.js";
import { transferStats } from "../lib/status.js";

function Metric({ icon, label, value, title }) {
  const [number, unit] = value.split(" ");
  return html`<div class=${"metric " + icon} title=${title}>
    <dt><${Icon} name=${icon} />${label}</dt>
    <dd>${number}${unit && html`<span> ${unit}</span>`}</dd>
  </div>`;
}

export function Overview({ torrents, seeding, system, connected }) {
  const { rate, active, total } = transferStats(torrents, { seeding });
  const disk = connected && system?.set && system.diskTotal > 0;
  return html`<dl class="overview" aria-label="Transfer overview">
    <${Metric} icon="download" label="Download speed" value=${connected ? bytes(rate) + "/s" : "—"} />
    <${Metric} icon="activity" label="Active torrents" value=${connected ? String(active) : "—"}
      title=${connected ? `${active} of ${total} downloading or seeding` : null} />
    <${Metric} icon="drive" label="Free space" value=${disk ? bytes(system.diskFree) : "—"}
      title=${disk ? `${bytes(system.diskFree)} free of ${bytes(system.diskTotal)}` : null} />
  </dl>`;
}
