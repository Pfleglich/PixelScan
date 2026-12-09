/* PixelScan for After Effects. Original effect builder and CEP host bridge. */
(function () {

    var SCRIPT_NAME = "Pixel Scan";
    var SETTINGS_SECTION = "PixelScan_v1";
    var PREFIX = "PS_";

    // =====================================================================
    // DEFAULTS: panel values (also used by "Reset")
    // =====================================================================
    var DEFAULTS = {
        duration: 1.0,          // [READ] 2nd Position key sits at 0:00:01:00
        durationUnit: 0,        // 0 = seconds, 1 = frames
        hold: 1.0,              // [SCRIPT] seconds held between in and out (Transition mode)
        direction: 0,           // 0 L>R [READ], 1 R>L, 2 T>B, 3 B>T
        mode: 0,                // 0 Reveal [READ], 1 Hide, 2 Transition
        blockSize: 40,          // [READ-derived] Mosaic 50 x 25 blocks on 1920x1080 = 38.4 x 43.2 px
        edgeRadius: 5,          // [TUNED] video reads 11; 5 matches the finished look (AE 26.3 A/B)
        glowIntensity: 1.0,     // [READ] Glow Intensity
        colorPreset: 0,         // 0 = Cyan / Magenta (video)
        customColor: [0.0, 1.0, 0.85],
        ease: false,            // [READ] keyframes are linear (diamond) in the video
        scaleToComp: true       // [SCRIPT] scale px values by min(W,H)/1080
    };

    // =====================================================================
    // LOOK: every effect value used by the build, grouped by effect
    // =====================================================================
    var LOOK = {
        // PS_Wipe (white rectangle shape layer)
        wipe: {
            // [READ] start key at x = -977 in a 1920-wide comp: the rectangle
            // (= comp size) sits one full width + 17 px outside the frame.
            overshootRatio: 17 / 1920
        },
        turbulentDisplace: {      // [READ] all values
            amount: 200,          // px @1080p
            size: 80,             // px @1080p
            complexity: 10,
            // Displacement = Turbulent, Offset = comp centre (960,540 in video),
            // Evolution = 0, Pinning = Pin All, Antialiasing = Low:
            // all AE defaults, Offset is set explicitly to the comp centre.
            setOffsetToCompCentre: true
        },
        mosaic: {
            // [READ] Horizontal 50 / Vertical 25, Sharp Colors off.
            // The panel's "Block size" converts px -> block counts per comp.
            sharpColors: false
        },
        fill: {
            // [TUNED] The video adds white Fill to PS_Edge too, but in AE 26.3 that
            // renders a white/grey strip. Keeping the footage pixels gives the
            // tutorial's finished look: teal blocks with the content visible inside.
            onEdge: false,
            color: [1, 1, 1, 1]   // [READ] white on both edge layers (default red changed to white)
        },
        minimax: {
            operation: 1,         // [READ] Minimum          [SOURCE] menu index 1
            channel: 2,           // [READ] Alpha and Color  [SOURCE] menu index 2
            // Direction = Horizontal & Vertical, Don't Shrink Edges = off (defaults)
            edgeMatteInverted: true // [GUESS] matte icons too small to read; Alpha
                                    // Inverted is the only setting that leaves just
                                    // the edge strip that the video shows.
        },
        ccGlass: {                // [READ] all values; Light group not shown -> defaults
            property: 4,          // Alpha  [SOURCE] Red|Green|Blue|Alpha|Luminance|Lightness
            softness: 1.0,
            height: -50,
            displacement: 200,    // px-ish @1080p
            ambient: 50,
            diffuse: 50,
            specular: 50,
            roughness: 0.025,
            metal: 100
        },
        displacementMap1: {       // [READ] Red -> H 100, Green -> V 0, Center Map, Expand Output on
            maxPrimary: 100,      // px @1080p, along the scan axis
            maxSecondary: 0
        },
        displacementMap2: {       // [READ] Red -> H -200, Green -> V 0
            maxPrimary: -200,
            maxSecondary: 0
        },
        colorama: {
            // [READ] Get Phase From Intensity, Add Phase = map layer (Source),
            // Add Phase From Intensity, Add Mode Wrap, Output Cycle default hue
            // wheel, Composite Over Layer on. Only Phase Shift and Add Phase differ
            // from the defaults.
            // [TUNED] video reads 0x+223; with footage pixels on PS_Edge that
            // comes out magenta, 163 gives the video's teal/cyan.
            phaseShift: 163,
            // [READ] off. Turning it on makes the strip opaque and the
            // glows blow out into white blobs (A/B-tested in AE 26.3).
            modifyAlpha: false,
            referenceHue: 180     // dominant hue (cyan) the phase shift above produces;
                                  // other presets rotate Phase Shift relative to this.
        },
        glow: [                   // Glow 1 [READ]: Color Channels, Threshold 60%, Radius 50,
                                  // Intensity 1.0, Behind, Add, Original Colors, Triangle A>B>A
            { radius: 50, threshold: 60 },
            { radius: 50, threshold: 60 },   // [GUESS] Glow 2: only Glow 1 was shown;
            { radius: 50, threshold: 60 }    // [GUESS] Glow 3: narration says "for each one"
        ],
        labelColor: 14            // [SCRIPT] Cyan label for every PS_ layer
    };

    // Colour presets. Only the first is from the video; the others rotate
    // Colorama's Phase Shift so the dominant hue moves to `hue`. [GUESS]
    var COLOR_PRESETS = [
        { name: "Cyan / Magenta (video)", hue: 180 },
        { name: "Electric Blue",          hue: 215 },
        { name: "Violet / Pink",          hue: 280 },
        { name: "Hot Magenta",            hue: 320 },
        { name: "Toxic Green",            hue: 120 },
        { name: "Amber / Fire",           hue: 35 },
        { name: "Custom...",              custom: true }
    ];

    var DIRECTIONS = ["Left → Right", "Right → Left", "Top → Bottom", "Bottom → Top"];
    var DIR_VECTORS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    var MODES = ["Reveal (in)", "Hide (out)", "Transition (in + out)"];

    // =====================================================================
    // EFFECT + PARAMETER IDS
    // Effects are added by matchName only. Parameters are looked up by
    //   1. matchName (checked against the expected type; in English AE also
    //      against the display name, so a wrong ID can never hit the wrong control)
    //   2. English display name
    //   3. "nth parameter of this value type" (`nth`) for params whose type is
    //      unique in the effect (layer pickers, colours, points); works in any
    //      language
    //   4. non-English AE only: "nth number control" (`nthOneD`, UI order, as
    //      seen in the tutorial) for the few number controls that matter most
    // Anything still not found is skipped and listed in the summary. Use the
    // panel's "Diagnose" button to print the real IDs and paste them here.
    // =====================================================================
    var PVT = PropertyValueType;
    var FX = {
        turbulentDisplace: "ADBE Turbulent Displace",
        mosaic:            "ADBE Mosaic",
        fill:              "ADBE Fill",
        minimax:           "ADBE Minimax",
        ccGlass:           "CC Glass",
        displacementMap:   "ADBE Displacement Map",
        colorama:          "APC Colorama",
        glow:              "ADBE Glo2"
    };
    // CC Glass / Colorama / Glow / DM / Minimax / Mosaic / TD IDs below were
    // confirmed in After Effects 26.3 (via the Diagnose dump).
    var P = {
        tdAmount:      { mn: "ADBE Turbulent Displace-0002", en: "Amount",              type: [PVT.OneD] },
        tdSize:        { mn: "ADBE Turbulent Displace-0003", en: "Size",                type: [PVT.OneD] },
        tdOffset:      { mn: "ADBE Turbulent Displace-0004", en: "Offset (Turbulence)", type: [PVT.TwoD_SPATIAL, PVT.TwoD], nth: 1 },
        tdComplexity:  { mn: "ADBE Turbulent Displace-0005", en: "Complexity",          type: [PVT.OneD] },

        mosaicH:       { mn: "ADBE Mosaic-0001", en: "Horizontal Blocks", type: [PVT.OneD] },
        mosaicV:       { mn: "ADBE Mosaic-0002", en: "Vertical Blocks",   type: [PVT.OneD] },
        mosaicSharp:   { mn: "ADBE Mosaic-0003", en: "Sharp Colors",      type: [PVT.OneD] },

        fillColor:     { mn: "ADBE Fill-0002", en: "Color", type: [PVT.COLOR], nth: 1 },

        mmOperation:   { mn: "ADBE Minimax-0001", en: "Operation", type: [PVT.OneD] },
        mmRadius:      { mn: "ADBE Minimax-0002", en: "Radius",    type: [PVT.OneD] },
        mmChannel:     { mn: "ADBE Minimax-0003", en: "Channel",   type: [PVT.OneD] },

        glBumpMap:     { mn: "CC Glass-0002", en: "Bump Map",     type: [PVT.LAYER_INDEX], nth: 1 },
        glProperty:    { mn: "CC Glass-0003", en: "Property",     type: [PVT.OneD], nthOneD: 1 },
        glSoftness:    { mn: "CC Glass-0004", en: "Softness",     type: [PVT.OneD], nthOneD: 2 },
        glHeight:      { mn: "CC Glass-0005", en: "Height",       type: [PVT.OneD], nthOneD: 3 },
        glDisplace:    { mn: "CC Glass-0006", en: "Displacement", type: [PVT.OneD], nthOneD: 4 },
        glAmbient:     { mn: "CC Glass-0017", en: "Ambient",      type: [PVT.OneD] },
        glDiffuse:     { mn: "CC Glass-0018", en: "Diffuse",      type: [PVT.OneD] },
        glSpecular:    { mn: "CC Glass-0019", en: "Specular",     type: [PVT.OneD] },
        glRoughness:   { mn: "CC Glass-0020", en: "Roughness",    type: [PVT.OneD] },
        glMetal:       { mn: "CC Glass-0021", en: "Metal",        type: [PVT.OneD] },

        dmLayer:       { mn: "ADBE Displacement Map-0001", en: "Displacement Map Layer",      type: [PVT.LAYER_INDEX], nth: 1 },
        dmMaxH:        { mn: "ADBE Displacement Map-0003", en: "Max Horizontal Displacement", type: [PVT.OneD] },
        dmMaxV:        { mn: "ADBE Displacement Map-0005", en: "Max Vertical Displacement",   type: [PVT.OneD] },

        crAddPhase:    { mn: "APC Colorama-0004", en: "Add Phase",   type: [PVT.LAYER_INDEX], nth: 1 },
        // Get Phase From, Add Phase From, Add Mode, Phase Shift
        crPhaseShift:  { mn: "APC Colorama-0008", en: "Phase Shift", type: [PVT.OneD], nthOneD: 4 },
        crModifyAlpha: { mn: "APC Colorama-0018", en: "Modify Alpha", type: [PVT.OneD] },

        glowThreshold: { mn: "ADBE Glo2-0002", en: "Glow Threshold", type: [PVT.OneD] },
        glowRadius:    { mn: "ADBE Glo2-0003", en: "Glow Radius",    type: [PVT.OneD] },
        glowIntensity: { mn: "ADBE Glo2-0004", en: "Glow Intensity", type: [PVT.OneD] }
    };

    var IS_ENGLISH = (String(app.isoLanguage || "en_US").indexOf("en") === 0);

    // =====================================================================
    // SMALL HELPERS
    // =====================================================================
    function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
    function round(v, d) { var m = Math.pow(10, d || 0); return Math.round(v * m) / m; }
    function inArray(arr, v) { for (var i = 0; i < arr.length; i++) { if (arr[i] === v) { return true; } } return false; }
    function normDeg(d) { d = d % 360; return d < 0 ? d + 360 : d; }
    function shortName(s) { s = String(s); return s.length > 22 ? s.substr(0, 22) + "…" : s; }

    function rgbToHue(rgb) {
        var r = rgb[0], g = rgb[1], b = rgb[2];
        var mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, h = 0;
        if (d === 0) { return 0; }
        if (mx === r) { h = ((g - b) / d) % 6; }
        else if (mx === g) { h = (b - r) / d + 2; }
        else { h = (r - g) / d + 4; }
        return normDeg(h * 60);
    }

    // ---------------------------------------------------------------------
    // Parameter lookup (see "EFFECT + PARAMETER IDS" above)
    // ---------------------------------------------------------------------
    function typeOk(p, spec) {
        try { return p.propertyType === PropertyType.PROPERTY && inArray(spec.type, p.propertyValueType); }
        catch (e) { return false; }
    }

    // Depth-first walk over an effect's controls (handles flat lists and topic groups).
    function walkParams(group, fn) {
        for (var i = 1; i <= group.numProperties; i++) {
            var p = group.property(i);
            if (p.matchName === "ADBE Effect Built In Params") { continue; } // Compositing Options
            if (p.propertyType === PropertyType.PROPERTY) {
                if (fn(p) === true) { return true; }
            } else if (walkParams(p, fn) === true) {
                return true;
            }
        }
        return false;
    }

    function findParam(fx, spec) {
        var found = null;
        if (spec.mn) {
            try { found = fx.property(spec.mn); } catch (e1) { found = null; }
            if (found && (!typeOk(found, spec) || (IS_ENGLISH && found.name !== spec.en))) { found = null; }
        }
        if (!found && spec.en) {
            walkParams(fx, function (p) {
                if (p.name === spec.en && typeOk(p, spec)) { found = p; return true; }
                return false;
            });
        }
        var nth = spec.nth || (!IS_ENGLISH && spec.nthOneD);
        if (!found && nth) {
            var count = 0;
            walkParams(fx, function (p) {
                if (typeOk(p, spec)) { count++; if (count === nth) { found = p; return true; } }
                return false;
            });
        }
        return found;
    }

    function setParam(ctx, fx, spec, value) {
        var p = findParam(fx, spec);
        if (!p) {
            ctx.skipped.push(fx.name + " › " + spec.en + " (control not found)");
            return false;
        }
        try {
            p.setValue(value);
            return true;
        } catch (e) {
            ctx.skipped.push(fx.name + " › " + spec.en + " (" + e.message + ")");
            return false;
        }
    }

    // Adding an effect invalidates earlier references to effects on the same
    // layer, so each effect is configured right after it is added.
    function addEffect(layer, matchName, newName) {
        var parade = layer.property("ADBE Effect Parade");
        if (!parade.canAddProperty(matchName)) {
            throw new Error("The effect \"" + matchName + "\" is not available in this copy of After Effects.");
        }
        var fx = parade.addProperty(matchName);
        if (newName) { fx.name = newName; }
        return fx;
    }

    // ---------------------------------------------------------------------
    // Track matte: AE 2023+ API with fallback to the legacy property.
    // Matte is always kept directly above its target so both paths work.
    // ---------------------------------------------------------------------
    function setMatte(layer, matteLayer, inverted) {
        if (matteLayer.index !== layer.index - 1) { matteLayer.moveBefore(layer); }
        var type = inverted ? TrackMatteType.ALPHA_INVERTED : TrackMatteType.ALPHA;
        if (typeof layer.setTrackMatte === "function") {
            layer.setTrackMatte(matteLayer, type);
            matteLayer.enabled = false; // hide the matte's own pixels (UI does this automatically)
        } else {
            layer.trackMatteType = type; // legacy: uses the layer directly above
        }
    }

    function precompose(comp, indices, name, folder) {
        var newComp = comp.layers.precompose(indices, name, true);
        newComp.parentFolder = folder;
        var minIdx = indices[0];
        for (var i = 1; i < indices.length; i++) { minIdx = Math.min(minIdx, indices[i]); }
        return { comp: newComp, layer: comp.layer(minIdx) };
    }

    function tag(layer, name) {
        layer.name = name;
        try { layer.label = LOOK.labelColor; } catch (e) { /* non-fatal */ }
        return layer;
    }

    // =====================================================================
    // BUILD
    // =====================================================================
    function getTargets() {
        var comp = app.project ? app.project.activeItem : null;
        if (!(comp && comp instanceof CompItem)) {
            throw new Error("No active composition.\n\nOpen a composition, select the footage or logo layer, then click Apply Pixel Scan.");
        }
        var sel = comp.selectedLayers;
        if (!sel || sel.length === 0) {
            throw new Error("No layer selected in \"" + comp.name + "\".\n\nSelect the footage or logo layer you want to scan, then try again.");
        }
        var layers = [];
        for (var i = 0; i < sel.length; i++) {
            var l = sel[i];
            if (l instanceof CameraLayer || l instanceof LightLayer) {
                throw new Error("\"" + l.name + "\" is a camera or light. Select a footage, solid, shape, text or precomp layer.");
            }
            if (l.locked) {
                throw new Error("\"" + l.name + "\" is locked. Unlock it and try again.");
            }
            layers.push(l);
        }
        return { comp: comp, layers: layers };
    }

    function buildPixelScan(comp, layer, s, ctx) {
        var W = comp.width, H = comp.height;
        var sc = s.scaleToComp ? Math.min(W, H) / 1080 : 1;
        var dir = DIR_VECTORS[s.direction];
        var horizontal = (dir[1] === 0);
        var baseName = shortName(layer.name);
        var t0 = comp.time;
        var dur = s.durationSeconds;

        if (layer.parent) {
            ctx.warnings.push("\"" + layer.name + "\" was parented to a layer that stays outside PS_Pixel Scan; " +
                "pre-composing can drop that link, so check its position.");
        }
        if (t0 < layer.inPoint || t0 > layer.outPoint) {
            ctx.warnings.push("The time indicator is outside \"" + layer.name + "\"; the scan starts at " +
                timeToCurrentFormat(t0, comp.frameRate) + " anyway.");
        }

        var origIn = layer.inPoint, origOut = layer.outPoint;
        var folder = app.project.items.addFolder(PREFIX + "Pixel Scan - " + baseName);

        // 1. Group: everything lives in one precomp that replaces the selection. [SCRIPT]
        var master = precompose(comp, [layer.index], PREFIX + "Pixel Scan - " + baseName, folder);
        tag(master.layer, PREFIX + "Pixel Scan");
        try { master.layer.inPoint = origIn; master.layer.outPoint = origOut; } catch (eTrim) { /* keep full length */ }
        var mc = master.comp;

        // 2. Pre-comp the footage ("Place Logo Here").
        var source = precompose(mc, [1], PREFIX + "Source - " + baseName, folder);
        tag(source.layer, PREFIX + "Source");

        // 3. Reveal comp ("Logo reveal"): white rectangle wipe + track matte.
        var reveal = precompose(mc, [1], PREFIX + "Reveal - " + baseName, folder);
        tag(reveal.layer, PREFIX + "Reveal");
        var wipe = buildWipe(reveal.comp, s, sc, dir, horizontal, t0, dur, ctx);
        var srcInReveal = reveal.comp.layer(2);
        setMatte(srcInReveal, wipe, false);                    // [READ] Track Matte = Shape Layer 1 (Alpha)

        // 4. Scan comp ("Logo scan"): duplicate the reveal twice -> edge strip.
        var revealLayer = reveal.layer;
        var edge = tag(revealLayer.duplicate(), PREFIX + "Edge");             // above reveal
        var edgeMatte = tag(edge.duplicate(), PREFIX + "Edge Matte");         // above edge
        var scan = precompose(mc, [edgeMatte.index, edge.index], PREFIX + "Scan - " + baseName, folder);
        buildEdge(scan.comp, sc, s, ctx);

        // 5. Final stack: PS_Glow on top, PS_Reveal, hidden PS_Map at index 3
        //    (the tutorial's map layer reads "3. Logo scan").
        var glowLayer = tag(scan.layer, PREFIX + "Glow");
        var mapLayer = tag(glowLayer.duplicate(), PREFIX + "Map");
        mapLayer.moveAfter(revealLayer);
        mapLayer.enabled = false;
        buildFinish(glowLayer, mapLayer.index, s, sc, horizontal, ctx);

        ctx.created.push(master.comp.name);
        if (ctx.lastKeyTime > comp.duration) {
            ctx.warnings.push("The animation runs past the end of \"" + comp.name + "\".");
        }
    }

    function buildWipe(rc, s, sc, dir, horizontal, t0, dur, ctx) {
        var W = rc.width, H = rc.height;
        var wipe = rc.layers.addShape();                       // [READ] shape layer rectangle
        tag(wipe, PREFIX + "Wipe");

        var contents = wipe.property("ADBE Root Vectors Group");
        contents.addProperty("ADBE Vector Group").name = PREFIX + "Rect";
        var vectors = contents.property(1).property("ADBE Vectors Group");
        vectors.addProperty("ADBE Vector Shape - Rect");
        vectors.property(1).property("ADBE Vector Rect Size").setValue([W, H]);
        vectors.addProperty("ADBE Vector Graphic - Fill");
        vectors.property(2).property("ADBE Vector Fill Color").setValue([1, 1, 1, 1]);

        // Position keyframes. Centre = fully covering, +/- d = fully outside.
        var axis = horizontal ? W : H;
        var travel = axis * (1 + LOOK.wipe.overshootRatio);
        var C = [W / 2, H / 2];
        var off = [dir[0] * travel, dir[1] * travel];
        var before = [C[0] - off[0], C[1] - off[1]];          // [READ] -977,540 at 1080p
        var after = [C[0] + off[0], C[1] + off[1]];

        var times, values;
        if (s.mode === 0) {          // Reveal
            times = [t0, t0 + dur];               values = [before, C];
        } else if (s.mode === 1) {   // Hide
            times = [t0, t0 + dur];               values = [C, after];
        } else {                     // Transition
            times = [t0, t0 + dur, t0 + dur + s.hold, t0 + 2 * dur + s.hold];
            values = [before, C, C, after];
        }
        ctx.lastKeyTime = Math.max(ctx.lastKeyTime, times[times.length - 1]);

        var pos = wipe.property("ADBE Transform Group").property("ADBE Position");
        pos.setValuesAtTimes(times, values);
        var zero = [];
        for (var z = 0; z < pos.value.length; z++) { zero.push(0); }
        for (var k = 1; k <= pos.numKeys; k++) {
            // Straight spatial path: auto-bezier would overshoot between the
            // two identical "hold" keys in Transition mode.
            pos.setSpatialAutoBezierAtKey(k, false);
            pos.setSpatialTangentsAtKey(k, zero, zero);
            if (s.ease) {
                var e = new KeyframeEase(0, 33.33);
                pos.setTemporalEaseAtKey(k, [e], [e]);
            } else {
                pos.setInterpolationTypeAtKey(k, KeyframeInterpolationType.LINEAR);
            }
        }

        // Turbulent Displace [READ]
        var td = addEffect(wipe, FX.turbulentDisplace, PREFIX + "Turbulent Displace");
        setParam(ctx, td, P.tdAmount, LOOK.turbulentDisplace.amount * sc);
        setParam(ctx, td, P.tdSize, LOOK.turbulentDisplace.size * sc);
        if (LOOK.turbulentDisplace.setOffsetToCompCentre) { setParam(ctx, td, P.tdOffset, C); }
        setParam(ctx, td, P.tdComplexity, LOOK.turbulentDisplace.complexity);

        // Mosaic [READ 50 x 25 @1920x1080 -> block size in px]
        var block = Math.max(1, s.blockSize * sc);
        var mo = addEffect(wipe, FX.mosaic, PREFIX + "Mosaic");
        setParam(ctx, mo, P.mosaicH, clamp(Math.round(W / block), 1, 4000));
        setParam(ctx, mo, P.mosaicV, clamp(Math.round(H / block), 1, 4000));
        setParam(ctx, mo, P.mosaicSharp, LOOK.mosaic.sharpColors ? 1 : 0);
        return wipe;
    }

    function buildEdge(scanComp, sc, s, ctx) {
        var edgeMatte = scanComp.layer(1);
        var edge = scanComp.layer(2);

        var f1 = addEffect(edgeMatte, FX.fill, PREFIX + "Fill");
        setParam(ctx, f1, P.fillColor, LOOK.fill.color);

        if (LOOK.fill.onEdge) {
            var f2 = addEffect(edge, FX.fill, PREFIX + "Fill");
            setParam(ctx, f2, P.fillColor, LOOK.fill.color);
        }

        var mm = addEffect(edge, FX.minimax, PREFIX + "Minimax");
        setParam(ctx, mm, P.mmOperation, LOOK.minimax.operation);
        setParam(ctx, mm, P.mmRadius, Math.max(0, Math.round(s.edgeRadius * sc)));
        setParam(ctx, mm, P.mmChannel, LOOK.minimax.channel);

        setMatte(edge, edgeMatte, LOOK.minimax.edgeMatteInverted);
    }

    function buildFinish(layer, mapIndex, s, sc, horizontal, ctx) {
        // CC Glass [READ]
        var g = LOOK.ccGlass;
        var gl = addEffect(layer, FX.ccGlass, PREFIX + "CC Glass");
        setParam(ctx, gl, P.glBumpMap, mapIndex);
        setParam(ctx, gl, P.glProperty, g.property);
        setParam(ctx, gl, P.glSoftness, g.softness);
        setParam(ctx, gl, P.glHeight, g.height);
        setParam(ctx, gl, P.glDisplace, g.displacement * sc);
        setParam(ctx, gl, P.glAmbient, g.ambient);
        setParam(ctx, gl, P.glDiffuse, g.diffuse);
        setParam(ctx, gl, P.glSpecular, g.specular);
        setParam(ctx, gl, P.glRoughness, g.roughness);
        setParam(ctx, gl, P.glMetal, g.metal);

        // Displacement Map x2 [READ]. Red/Green channel defaults are kept; for
        // vertical scans the displacement moves to the vertical axis. [SCRIPT]
        var dms = [LOOK.displacementMap1, LOOK.displacementMap2];
        for (var i = 0; i < dms.length; i++) {
            var dm = addEffect(layer, FX.displacementMap, PREFIX + "Displacement Map " + (i + 1));
            setParam(ctx, dm, P.dmLayer, mapIndex);
            setParam(ctx, dm, P.dmMaxH, (horizontal ? dms[i].maxPrimary : dms[i].maxSecondary) * sc);
            setParam(ctx, dm, P.dmMaxV, (horizontal ? dms[i].maxSecondary : dms[i].maxPrimary) * sc);
        }

        // Colorama [READ]
        var cr = addEffect(layer, FX.colorama, PREFIX + "Colorama");
        setParam(ctx, cr, P.crAddPhase, mapIndex);
        setParam(ctx, cr, P.crPhaseShift, s.phaseShift);
        setParam(ctx, cr, P.crModifyAlpha, LOOK.colorama.modifyAlpha ? 1 : 0);

        // Glow x3 [READ Glow 1, GUESS 2 + 3]
        for (var j = 0; j < LOOK.glow.length; j++) {
            var gw = addEffect(layer, FX.glow, PREFIX + "Glow " + (j + 1));
            setParam(ctx, gw, P.glowThreshold, LOOK.glow[j].threshold);
            setParam(ctx, gw, P.glowRadius, LOOK.glow[j].radius * sc);
            setParam(ctx, gw, P.glowIntensity, s.glowIntensity);
        }
    }

    var notification;
    function notify(message) { notification = message; }

    function run(s) {
        var targets;
        try {
            targets = getTargets();
        } catch (eSel) {
            notify(eSel.message);
            return null;
        }

        var ctx = { skipped: [], warnings: [], created: [], lastKeyTime: 0 };
        s.durationSeconds = (s.durationUnit === 1) ? s.duration * targets.comp.frameDuration : s.duration;
        if (!(s.durationSeconds > 0)) { notify("Scan duration must be greater than 0."); return null; }

        app.beginUndoGroup(SCRIPT_NAME);
        try {
            for (var i = 0; i < targets.layers.length; i++) {
                buildPixelScan(targets.comp, targets.layers[i], s, ctx);
            }
        } catch (e) {
            ctx.error = e.message + (e.line ? " (line " + e.line + ")" : "");
            notify("Pixel Scan stopped:\n\n" + e.message + (e.line ? "\n(line " + e.line + ")" : "") +
                "\n\nUse Edit > Undo to remove anything that was created.");
            return ctx;
        } finally {
            app.endUndoGroup();
        }

        var msg = "Built " + ctx.created.length + " Pixel Scan" + (ctx.created.length > 1 ? "s" : "") + ":\n  " +
            ctx.created.join("\n  ");
        if (ctx.warnings.length) { msg += "\n\nNotes:\n• " + ctx.warnings.join("\n• "); }
        if (ctx.skipped.length) {
            msg += "\n\nThese controls could not be set (left at their defaults):\n• " + ctx.skipped.join("\n• ") +
                "\n\nSelect PS_Glow, click Diagnose, and paste the matchNames into the P table in host/PixelScan.jsx.";
        }
        if (ctx.warnings.length || ctx.skipped.length) { notify(msg); }
        return ctx;
    }

    // =====================================================================
    // DIAGNOSE: dump effect + parameter matchNames of the selected layer(s)
    // =====================================================================
    function diagnose() {
        var comp = app.project ? app.project.activeItem : null;
        if (!(comp && comp instanceof CompItem) || comp.selectedLayers.length === 0) {
            throw new Error("Select one or more layers with effects first.");
        }
        var lines = ["Pixel Scan diagnose  |  AE " + app.version + "  |  " + app.isoLanguage, ""];
        var sel = comp.selectedLayers;
        for (var i = 0; i < sel.length; i++) {
            var parade = sel[i].property("ADBE Effect Parade");
            lines.push("LAYER: " + sel[i].name);
            if (!parade) { continue; }
            for (var j = 1; j <= parade.numProperties; j++) {
                var fx = parade.property(j);
                lines.push("  FX " + fx.name + "   [" + fx.matchName + "]");
                walkParams(fx, function (p) {
                    var v = "";
                    try { v = (p.propertyValueType === PVT.NO_VALUE || p.propertyValueType === PVT.CUSTOM_VALUE) ? "" : String(p.value); }
                    catch (e) { v = "?"; }
                    lines.push("     " + p.name + "   [" + p.matchName + "]   = " + v);
                    return false;
                });
            }
            lines.push("");
        }
        return lines.join("\n");
    }

    // =====================================================================
    // SETTINGS PERSISTENCE
    // =====================================================================
    function loadSetting(key, fallback) {
        try {
            if (app.settings.haveSetting(SETTINGS_SECTION, key)) {
                var v = app.settings.getSetting(SETTINGS_SECTION, key);
                if (typeof fallback === "boolean") { return v === "true"; }
                if (typeof fallback === "number") { var n = parseFloat(v); return isNaN(n) ? fallback : n; }
                if (fallback instanceof Array) {
                    var parts = v.split(","), out = [];
                    for (var i = 0; i < parts.length; i++) { out.push(parseFloat(parts[i])); }
                    return out.length === fallback.length ? out : fallback;
                }
                return v;
            }
        } catch (e) { /* ignore */ }
        return fallback;
    }

    function saveSetting(key, value) {
        try { app.settings.saveSetting(SETTINGS_SECTION, key, String(value)); } catch (e) { /* ignore */ }
    }

    // ExtendScript does not guarantee a global JSON object.
    function serialize(value) {
        if (typeof value === "string") {
            return '"' + value.replace(/["\\\x00-\x1f\u2028\u2029]/g, function (ch) {
                return "\\u" + ("000" + ch.charCodeAt(0).toString(16)).slice(-4);
            }) + '"';
        }
        if (typeof value === "number") { return isFinite(value) ? String(value) : "null"; }
        if (typeof value === "boolean" || value === null) { return String(value); }
        var entries = [], i;
        if (value instanceof Array) {
            for (i = 0; i < value.length; i++) { entries.push(serialize(value[i])); }
            return "[" + entries.join(",") + "]";
        }
        for (i in value) {
            if (value.hasOwnProperty(i)) { entries.push(serialize(i) + ":" + serialize(value[i])); }
        }
        return "{" + entries.join(",") + "}";
    }

    function number(value, fallback, min, max) {
        return typeof value === "number" && isFinite(value) ? clamp(value, min, max) : fallback;
    }

    function settings(input) {
        var s = {}, key;
        for (key in DEFAULTS) {
            if (DEFAULTS.hasOwnProperty(key)) { s[key] = input[key]; }
        }
        s.duration = number(s.duration, DEFAULTS.duration, 0, Number.MAX_VALUE);
        s.hold = number(s.hold, DEFAULTS.hold, 0, Number.MAX_VALUE);
        s.durationUnit = Math.round(number(s.durationUnit, DEFAULTS.durationUnit, 0, 1));
        s.direction = Math.round(number(s.direction, DEFAULTS.direction, 0, DIRECTIONS.length - 1));
        s.mode = Math.round(number(s.mode, DEFAULTS.mode, 0, MODES.length - 1));
        s.colorPreset = Math.round(number(s.colorPreset, DEFAULTS.colorPreset, 0, COLOR_PRESETS.length - 1));
        s.blockSize = Math.round(number(s.blockSize, DEFAULTS.blockSize, 4, 200));
        s.edgeRadius = Math.round(number(s.edgeRadius, DEFAULTS.edgeRadius, 0, 60));
        s.glowIntensity = round(number(s.glowIntensity, DEFAULTS.glowIntensity, 0, 5), 2);
        s.ease = typeof s.ease === "boolean" ? s.ease : DEFAULTS.ease;
        s.scaleToComp = typeof s.scaleToComp === "boolean" ? s.scaleToComp : DEFAULTS.scaleToComp;
        var rgb = s.customColor instanceof Array ? s.customColor : [];
        s.customColor = [];
        for (var i = 0; i < 3; i++) { s.customColor.push(number(rgb[i], DEFAULTS.customColor[i], 0, 1)); }
        return s;
    }

    function persist(s) {
        for (var key in DEFAULTS) {
            if (DEFAULTS.hasOwnProperty(key)) { saveSetting(key, s[key]); }
        }
    }

    function getState() {
        var stored = {};
        for (var key in DEFAULTS) {
            if (DEFAULTS.hasOwnProperty(key)) { stored[key] = loadSetting(key, DEFAULTS[key]); }
        }
        return { settings: settings(stored), directions: DIRECTIONS, presets: COLOR_PRESETS };
    }

    function apply(input) {
        var s = settings(input);
        if (s.duration <= 0) { throw new Error("Enter a scan duration greater than 0."); }
        persist(s);
        var preset = COLOR_PRESETS[s.colorPreset];
        var hue = preset.custom ? rgbToHue(s.customColor) : preset.hue;
        s.phaseShift = normDeg(LOOK.colorama.phaseShift + (hue - LOOK.colorama.referenceHue));
        notification = "";
        var result = run(s);
        if (!result || result.error) { throw new Error(notification || "PixelScan could not apply the effect."); }
        var count = result.created.length;
        return { message: notification || ("Applied Pixel Scan to " + count + (count === 1 ? " layer." : " layers.")),
            warning: !!notification };
    }

    function reply(action) {
        return function (input) {
            try { return serialize({ ok: true, data: action(input) }); }
            catch (e) { return serialize({ ok: false, message: e.message || String(e) }); }
        };
    }

    $.global.PixelScanCEP = {
        state: reply(getState),
        apply: reply(apply),
        reset: reply(function () { persist(DEFAULTS); return DEFAULTS; }),
        diagnose: reply(diagnose)
    };
})();
