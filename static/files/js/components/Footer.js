import { html } from "../html.js";
import { Icon } from "../icons.js";
import { systemUsage } from "../lib/format.js";

export function Footer({ stats = {}, users }) {
  const n = users ? Object.keys(users).length : 0;
  const usage = systemUsage(stats.System);
  return html`<footer class="footer">
    <div>
      <a href="https://github.com/LeonardCooray/cloud-fetch" target="_blank" rel="noopener">
        <${Icon} name="code" />Cloud Fetch
      </a>
      ${stats.Version || ""}
      ${stats.Runtime && html` · <a href="https://go.dev" target="_blank" rel="noopener">Go</a> ${stats.Runtime}`}
    </div>
    <div class="usage">
      ${n > 1 && html`<span>${n} users connected</span>`}
      ${usage && html`<span><${Icon} name="cpu" />CPU ${usage.cpu}</span>`}
      ${usage?.memory && html`<span title=${usage.memoryDetail}><${Icon} name="memory" />Memory ${usage.memory}</span>`}
    </div>
  </footer>`;
}
