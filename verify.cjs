const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const root = path.join(__dirname, "com.kiva.pixelscan");
const host = fs.readFileSync(path.join(root, "host/PixelScan.jsx"), "utf8");
const saved = new Map([["duration", "2.5"], ["mode", "2"], ["customColor", "0.12,0.3,1"]]);
const app = {
    project: { activeItem: null },
    settings: {
        haveSetting: (_, key) => saved.has(key),
        getSetting: (_, key) => saved.get(key),
        saveSetting: (_, key, value) => saved.set(key, value)
    }
};
function load(source) {
    const context = vm.createContext({ $: { global: {} }, app, PropertyValueType: {}, CompItem: class {} });
    vm.runInContext(source, context);
    const call = (method, input) => JSON.parse(vm.runInContext(
        '$.global.PixelScanCEP.' + method + '(' + (input ? JSON.stringify(input) : '') + ')', context));
    return { call, context };
}
const original = fs.readFileSync(path.join(__dirname, "../pixelscan-baseline/PixelScan.jsx"), "utf8");
const start = "    function getTargets()";
const end = "    // Alerts are routed";
assert(host.includes(original.slice(original.indexOf(start), original.indexOf(end))));
const {call} = load(host);
const initial = call("state");
assert.equal(initial.data.settings.duration, 2.5);
assert.equal(initial.data.settings.mode, 2);
assert.deepEqual(initial.data.settings.customColor, [0.12, 0.3, 1]);
assert.match(call("apply", {duration: 0}).message, /greater than 0/);
assert.match(call("apply", {duration: 1}).message, /No active composition/);
assert.match(call("diagnose").message, /Select one or more layers/);
assert.equal(call("reset").data.mode, 0);
assert.equal(saved.get("duration"), "1");
const injected = load(host.replace("function run(s) {", "function originalRun(s) {")
   .replace("    function getState()", `    function run(s) {
        $.test = s;
        notify("Example warning");
        return { created: ["test layer"] };
    }
    function getState()`));
assert.deepEqual(injected.call("apply", {duration: 1, durationUnit: 1, colorPreset: 6, customColor: [0, 0, 1]}),
  { ok: true, data: { message: "Example warning", warning: true } });
assert.equal(injected.context.$.test.phaseShift, 223);
assert.equal(injected.context.$.test.durationUnit, 1);
console.log("PASS: original effect builder, settings migration, validation, reset, diagnostics and custom hue bridge.");

const html = fs.readFileSync(path.join(root, "client/index.html"), "utf8");
const css = fs.readFileSync(path.join(root, "client/panel.css"), "utf8");
const js = fs.readFileSync(path.join(root, "client/panel.js"), "utf8");
const fixture = html
  .replace(/  <meta http-equiv="Content-Security-Policy"[^\n]+\n/, "")
  .replace('<link rel="stylesheet" href="panel.css">', '<style>' + css + '</style>')
  .replace('<script src="panel.js" defer></script>', '')
  .replace('</body>', `<script>
window.__adobe_cep__ = { evalScript(command, callback) {
  let response = ${JSON.stringify(initial)};
  if (command.startsWith("PixelScanCEP.apply(")) {
    const settings = JSON.parse(command.slice(command.indexOf("(") + 1, -1));
    response = settings.mode === 2 ? {ok: true, data: {message: "Mock apply succeeded."}} : {ok: false, message: "Unexpected mode"};
  }
  callback(JSON.stringify(response));
}};
${js}
</script></body>`);
const fixturePath = process.argv[2];
if (fixturePath) {
    fs.writeFileSync(fixturePath, `<!doctype html>
<html><meta charset="utf-8"><title>PixelScan resize test</title><body style="margin:10px;background:#282933;color:white;font:14px sans-serif">
<p id="result">Running resize and controls test…</p>
<iframe id="panel" style="border:1px solid #484a59;width:420px;height:610px" title="PixelScan test"></iframe>
<script>
const frame = document.querySelector("iframe");
frame.addEventListener("load", async () => {
    const doc = frame.contentDocument;
    const require = (condition, label) => { if (!condition) throw new Error(label); };
    if (!doc.querySelector(".cards")) return;
    try {
        for (const [width, height, columns] of [[420,610,1],[220,160,1],[760,400,2],[280,245,1],[610,160,2],[420,610,1]]) {
            frame.style.width = width + "px";
            frame.style.height = height + "px";
            const cards = doc.querySelector(".cards");
            const main = doc.querySelector("main");
            const apply = doc.querySelector("#apply").getBoundingClientRect();
            const style = frame.contentWindow.getComputedStyle(cards);
            require(style.gridTemplateColumns.split(" ").length === columns, width + ": wrong column count");
            require(main.scrollWidth <= main.clientWidth, width + ": horizontal overflow");
            require(apply.bottom <= height && apply.top > 0, width + ": Apply button clipped");
            if (height === 160) require(main.scrollHeight > main.clientHeight, width + ": no vertical scrolling");
        }
        require(!doc.querySelector("#hold-field").hidden, "Hold missing in Transition");
        doc.querySelector('[name="mode"][value="0"]').click();
        require(doc.querySelector("#hold-field").hidden, "Hold visible in Reveal");
        doc.querySelector('[name="mode"][value="2"]').click();
        doc.querySelector("#apply").click();
        await new Promise(resolve => setTimeout(resolve, 0));
        require(doc.querySelector("#status").textContent === "Mock apply succeeded.", "Apply did not reach the bridge");
        document.querySelector("#result").textContent = "PASS — six sizes, two layouts, sticky Apply, vertical scrolling, mode switching, Apply bridge.";
    } catch (error) {
        document.querySelector("#result").textContent = "FAIL — " + error.message;
    }
});
frame.srcdoc = ${JSON.stringify(fixture).replace(/<\/script/gi, "<\\/script")};
</script></body></html>`);
}
