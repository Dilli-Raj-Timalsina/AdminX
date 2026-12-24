/** A screenshot with rounded corners and a thin border, so its white page stands out on a white README too. */
export const screen = (image: string) => `<!doctype html>
<style>
  body { margin: 0; }
  div {
    box-sizing: border-box; width: 100vw; height: 100vh; overflow: hidden;
    border: 1px solid #d0d7de; border-radius: 12px;
  }
  img { display: block; width: 100%; }
</style>
<div><img src="${image}"></div>`;

const escapeHtml = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");

/** JSON as HTML, with its keys, its text and its other values in different colors. */
const highlight = (json: string) =>
  escapeHtml(json).replace(
    /("(?:[^"\\]|\\.)*")(\s*:)?|\b(true|false|null|\d+(?:\.\d+)?)\b/g,
    (_match, text: string | undefined, colon: string | undefined, literal: string | undefined) =>
      literal ? `<i class="literal">${literal}</i>` : colon ? `<i class="key">${text}</i>${colon}` : `<i>${text}</i>`,
  );

/** JSON on one line, with spaces, as people write it. */
const oneLine = (value: unknown): string =>
  JSON.stringify(value, null, 1)
    .replace(/\n\s*/g, " ")
    .replace(/([[]) | (])/g, "$1$2");

type HeroParts = {
  /** The admin panel's list of products. */
  panel: string;
  definition: string;
  /** A call of an MCP tool, and what it returned. */
  call: { name: string; args: object };
  result: { groups: object[] };
};

/** The picture at the top: the definition, the panel it becomes, and an AI agent using it. */
export const hero = ({ panel, definition, call, result }: HeroParts) => `<!doctype html>
<style>
  * { box-sizing: border-box; margin: 0; }
  main {
    position: relative; width: 1600px; height: 1000px; overflow: hidden; border-radius: 28px;
    font: 15px ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
    background:
      radial-gradient(900px 620px at 88% 0%, #3b82f660, transparent 70%),
      radial-gradient(760px 620px at 0% 100%, #8b5cf650, transparent 70%),
      linear-gradient(135deg, #0b1020, #16244a);
  }
  .window {
    position: absolute; overflow: hidden; border-radius: 14px;
    box-shadow: 0 30px 80px #00000085, 0 0 0 1px #ffffff24;
  }
  .bar { display: flex; align-items: center; gap: 8px; height: 42px; padding: 0 16px; }
  .bar b { width: 12px; height: 12px; border-radius: 50%; background: #ff5f57; }
  .bar b + b { background: #febc2e; }
  .bar b + b + b { background: #28c840; }
  .bar span { margin-left: 12px; }
  .panel { top: 44px; left: 262px; width: 1290px; background: #eceff2; color: #57606a; }
  .panel .bar span { width: 420px; padding: 4px 14px; border-radius: 7px; background: #fff; }
  .panel img { display: block; width: 100%; }
  .name { position: absolute; top: 56px; left: 48px; color: #b9c6e8; font-size: 18px; line-height: 28px; }
  .name h1 { margin-bottom: 14px; color: #fff; font-size: 44px; line-height: 48px; letter-spacing: -1px; }
  .name h1 b { color: #60a5fa; }
  .dark { background: #0d1326; color: #c9d4f0; }
  .dark .bar { background: #141d38; color: #a9b8dd; }
  .code { top: 384px; left: 48px; width: 566px; height: 568px; }
  .code::after {
    content: ""; position: absolute; inset: auto 0 0; height: 72px; background: linear-gradient(#0d132600, #0d1326);
  }
  .agent { top: 660px; left: 830px; width: 722px; height: 292px; }
  pre { padding: 16px 20px; font: 15px/24px ui-monospace, "SF Mono", Menlo, Consolas, monospace; }
  .agent pre { font-size: 14px; }
  i { color: #a5d6a7; font-style: normal; }
  i.key { color: #8ab8ff; }
  i.literal { color: #ffb86c; }
  em { color: #fff; font-style: normal; font-weight: 600; }
  u { color: #7e8db3; text-decoration: none; }
</style>
<main>
<div class="name">
  <h1>Admin<b>X</b></h1>
  Define your data<br>once. Get the rest.
</div>
<div class="window panel">
  <div class="bar"><b></b><b></b><b></b><span>localhost:8080/admin/products/list</span></div>
  <img src="${panel}">
</div>
<div class="window dark code">
  <div class="bar"><b></b><b></b><b></b><span>entities/products.json</span></div>
  <pre>${highlight(definition)}</pre>
</div>
<div class="window dark agent">
  <div class="bar"><b></b><b></b><b></b><span>An AI agent, using localhost:8080/mcp</span></div>
  <pre><u>&gt;</u> <em>How much did we sell each month?</em>

<i class="key">${call.name}</i>
${highlight(oneLine(call.args))}

${result.groups.map((group) => highlight(oneLine(group))).join("\n")}</pre>
</div>
</main>`;
