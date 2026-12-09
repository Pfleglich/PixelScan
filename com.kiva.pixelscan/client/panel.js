"use strict";

const byId = id => document.getElementById(id);
const form = byId("panel");
const statusLine = byId("status");
const picker = byId("customColor");
const presetSelect = byId("colorPreset");
const actionButtons = [byId("apply"), byId("diagnose"), byId("reset")];
const sliderNames = ["blockSize", "edgeRadius", "glowIntensity"];
const bridge = window.__adobe_cep__;
let presets = [];
let customColor = [0, 1, 0.85];
let pending = false;

function hostCall(method, values) {
  return new Promise((resolve, reject) => {
    const argument = values ? JSON.stringify(values) : "";
    bridge.evalScript("PixelScanCEP." + method + "(" + argument + ")", raw => {
      let result;
      try {
        result = JSON.parse(raw);
      } catch {
        reject(new Error("Could not reach PixelScan in After Effects. Reopen the panel."));
        return;
      }
      if (result && result.ok) resolve(result.data);
      else reject(new Error((result && result.message) || "After Effects returned an unexpected response."));
    });
  });
}

function setStatus(message, kind = "") {
  statusLine.textContent = message;
  statusLine.dataset.kind = kind;
}

function setBusy(busy) {
  pending = busy;
  form.setAttribute("aria-busy", String(busy));
  actionButtons.forEach(button => { button.disabled = busy; });
}

function setOptions(select, labels) {
  labels.forEach(label => select.add(new Option(label)));
}

function updateMode() {
  const transition = form.elements.mode.value === "2";
  byId("hold-field").hidden = !transition;
  byId("hold").disabled = !transition;
}

function rgbForHue(hue) {
  const step = offset => {
    const k = (hue / 60 + offset) % 6;
    return 1 - 0.9 * Math.max(0, Math.min(k, 4 - k, 1));
  };
  return [step(5), step(3), step(1)];
}

function updateSwatch() {
  const preset = presets[presetSelect.selectedIndex];
  if (!preset) return;
  const rgb = preset.custom ? customColor : rgbForHue(preset.hue);
  picker.value = "#" + rgb.map(channel => Math.round(channel * 255).toString(16).padStart(2, "0")).join("");
}

function displaySettings(settings) {
  form.elements.mode.value = String(settings.mode);
  ["duration", "hold"].forEach(name => { byId(name).value = settings[name]; });
  ["durationUnit", "direction", "colorPreset"].forEach(name => { byId(name).selectedIndex = settings[name]; });
  ["ease", "scaleToComp"].forEach(name => { byId(name).checked = settings[name]; });
  sliderNames.forEach(name => { byId(name).value = byId(name + "Range").value = settings[name]; });
  customColor = settings.customColor;
  updateMode();
  updateSwatch();
}

function getSettings() {
  return {
    duration: byId("duration").valueAsNumber,
    durationUnit: byId("durationUnit").selectedIndex,
    hold: byId("hold").valueAsNumber,
    direction: byId("direction").selectedIndex,
    mode: Number(form.elements.mode.value),
    blockSize: byId("blockSize").valueAsNumber,
    edgeRadius: byId("edgeRadius").valueAsNumber,
    glowIntensity: byId("glowIntensity").valueAsNumber,
    colorPreset: presetSelect.selectedIndex,
    customColor,
    ease: byId("ease").checked,
    scaleToComp: byId("scaleToComp").checked
  };
}

async function action(method, settings, showResult) {
  if (!bridge || pending || byId("apply").disabled) return;
  setBusy(true);
  setStatus(method === "apply" ? "Applying Pixel Scan…" : "");
  try {
    showResult(await hostCall(method, settings));
  } catch (error) {
    setStatus(error.message, "error");
  } finally {
    setBusy(false);
  }
}

form.addEventListener("change", event => {
  if (event.target.name === "mode") updateMode();
});
presetSelect.addEventListener("change", updateSwatch);
picker.addEventListener("input", () => {
  customColor = [1, 3, 5].map(start => parseInt(picker.value.slice(start, start + 2), 16) / 255);
  presetSelect.selectedIndex = presets.length - 1;
});
sliderNames.forEach(name => {
  const number = byId(name);
  const range = byId(name + "Range");
  range.addEventListener("input", () => { number.value = range.value; });
  number.addEventListener("input", () => {
    if (number.validity.valid) range.value = number.value;
  });
});

form.addEventListener("submit", event => {
  event.preventDefault();
  const settings = getSettings();
  if (!(settings.duration > 0)) {
    setStatus("Enter a duration greater than 0.", "error");
    byId("duration").focus();
    return;
  }
  action("apply", settings, result => setStatus(result.message, result.warning ? "warning" : ""));
});
byId("reset").addEventListener("click", () => action("reset", null, settings => {
  displaySettings(settings);
  setStatus("Defaults restored.");
}));
byId("diagnose").addEventListener("click", () => action("diagnose", null, report => {
  byId("report").hidden = false;
  byId("report-text").value = report;
  byId("report-text").focus();
  byId("report").scrollIntoView({ block: "nearest" });
}));
byId("close-report").addEventListener("click", () => {
  byId("report").hidden = true;
  byId("diagnose").focus();
});

if (bridge && typeof bridge.evalScript === "function") {
  setStatus("Connecting to After Effects…");
  hostCall("state").then(state => {
    presets = state.presets;
    setOptions(byId("direction"), state.directions);
    setOptions(presetSelect, presets.map(preset => preset.name));
    displaySettings(state.settings);
    setBusy(false);
    setStatus("");
  }).catch(error => setStatus(error.message, "error"));
} else {
  setStatus("Open this panel from After Effects.");
}
