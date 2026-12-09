# PixelScan 2.0 for After Effects

PixelScan is a dockable CEP panel for After Effects 2026 and 2027 on macOS. Its HTML interface uses a single column in narrow panels and two columns in wider panels. The settings scroll vertically while Apply stays in view.

## Install on macOS

1. Unzip the download.
2. In Finder press **Command–Shift–G** and open `~/Library/Application Support/Adobe/CEP/extensions/`.
3. Copy the entire `com.kiva.pixelscan` folder into `extensions`. Inside the installed folder, `CSXS/manifest.xml`, `client`, and `host` should be at the top level.
4. Save your work, restart After Effects, and choose **Window → Extensions → PixelScan**. The **Window → PixelScan.jsx** entry opens the older ScriptUI panel.
5. Open a composition, select a layer, and choose **Apply Pixel Scan**. The effect build is grouped into one Undo operation.

This development build is unsigned. The macOS account it was prepared for already has CEP development loading configured. Adobe documents the requirements for unsigned CEP packages in the [CEP cookbook](https://github.com/Adobe-CEP/CEP-Resources/blob/master/CEP_12.x/Documentation/CEP%2012%20HTML%20Extension%20Cookbook.md#debugging-unsigned-extensions).

The HTML and CSS are in `client`. `host/PixelScan.jsx` contains the effect engine and continues reading the original PixelScan settings. The installed panel can be removed by taking the `com.kiva.pixelscan` folder out of the CEP extensions folder and restarting After Effects.
