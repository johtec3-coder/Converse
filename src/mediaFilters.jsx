import React, { useEffect, useMemo, useState } from "react";
import { Download, Heart, RotateCcw, Search, Sparkles } from "lucide-react";
import { FILTER_CATEGORIES, MEDIA_FILTERS } from "./mediaFilterCatalog.js";

export function FilteredMediaExport({ media, t }) {
  const save = async () => {
    if (!media?.dataUrl) return;
    const filename = `converse-${(media.filterName || "filtered").toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
    if (!media.isVideo) {
      const image = new Image();
      image.src = media.dataUrl;
      await new Promise((resolve, reject) => {
        image.onload = resolve;
        image.onerror = () => reject(new Error("This image could not be loaded for export."));
      });
      const canvas = document.createElement("canvas");
      const scale = Math.min(1, 4096 / Math.max(image.naturalWidth, image.naturalHeight));
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Image export is not supported in this browser.");
      context.filter = media.filter || "none";
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((resolve, reject) => canvas.toBlob(
        (result) => result ? resolve(result) : reject(new Error("The filtered image could not be exported.")),
        "image/jpeg",
        0.94,
      ));
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `${filename}.jpg`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      return;
    }

    if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) {
      throw new Error("Filtered video export is not supported by this browser.");
    }
    const video = document.createElement("video");
    video.src = media.dataUrl;
    video.playsInline = true;
    video.preload = "auto";
    await new Promise((resolve, reject) => {
      video.onloadedmetadata = resolve;
      video.onerror = () => reject(new Error("This video could not be loaded for export."));
    });
    if (!Number.isFinite(video.duration) || video.duration <= 0) throw new Error("This video has no valid duration.");
    const scale = Math.min(1, 1280 / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(2, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(2, Math.round(video.videoHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Video export is not supported in this browser.");
    const stream = canvas.captureStream(24);
    let audioContext = null;
    let recorder = null;
    let frame = 0;
    try {
      const AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
      if (AudioContextConstructor) {
        audioContext = new AudioContextConstructor();
        const audioDestination = audioContext.createMediaStreamDestination();
        audioContext.createMediaElementSource(video).connect(audioDestination);
        audioDestination.stream.getAudioTracks().forEach((track) => stream.addTrack(track));
        await audioContext.resume();
      } else {
        const captureAudio = video.captureStream || video.mozCaptureStream;
        captureAudio?.call(video).getAudioTracks().forEach((track) => stream.addTrack(track));
      }
      const mimeType = [
        "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
        "video/mp4;codecs=avc1.42E01E",
        "video/mp4",
        "video/webm;codecs=vp9,opus",
        "video/webm;codecs=vp8,opus",
        "video/webm",
      ]
        .find((type) => MediaRecorder.isTypeSupported(type));
      if (!mimeType) throw new Error("This browser cannot encode a filtered video.");
      recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 2_000_000 });
      const chunks = [];
      const completed = new Promise((resolve, reject) => {
        recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
        recorder.onerror = () => reject(new Error("The filtered video export failed."));
        recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType }));
      });
      const draw = () => {
        context.filter = media.filter || "none";
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        if (!video.ended) frame = requestAnimationFrame(draw);
      };
      recorder.start(500);
      await video.play();
      draw();
      await new Promise((resolve, reject) => {
        video.onended = resolve;
        video.onerror = () => reject(new Error("Video playback stopped during export."));
      });
      recorder.stop();
      const blob = await completed;
      if (!blob.size) throw new Error("The filtered video export produced an empty file.");
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `${filename}.${mimeType.startsWith("video/mp4") ? "mp4" : "webm"}`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } finally {
      cancelAnimationFrame(frame);
      if (recorder && recorder.state !== "inactive") recorder.stop();
      stream.getTracks().forEach((track) => track.stop());
      video.pause();
      video.removeAttribute("src");
      if (audioContext && audioContext.state !== "closed") await audioContext.close();
    }
  };

  return <button type="button" onClick={() => save().catch((error) => window.alert(error.message))} style={{ display: "flex", alignItems: "center", gap: 6, padding: "8px 11px", borderRadius: 10, border: `1px solid ${t.surfaceBorder}`, background: t.surface, color: t.text, font: "600 11px Inter, sans-serif", cursor: "pointer" }}><Download size={14} /> Save filtered media</button>;
}

export default function MediaFiltersPanel({ media, t, onApply, onReset, intensity, onIntensity, onError }) {
  const [category, setCategory] = useState("Trending");
  const [search, setSearch] = useState("");
  const [favorites, setFavorites] = useState(() => {
    try { return JSON.parse(localStorage.getItem("converse.filter-favorites") || "[]"); } catch { return []; }
  });
  const [recent, setRecent] = useState(() => {
    try { return JSON.parse(localStorage.getItem("converse.filter-recent") || "[]"); } catch { return []; }
  });
  useEffect(() => {
    try {
      localStorage.setItem("converse.filter-favorites", JSON.stringify(favorites));
    } catch {
      onError?.("Your favorites could not be saved on this device.");
    }
  }, [favorites, onError]);
  useEffect(() => {
    try {
      localStorage.setItem("converse.filter-recent", JSON.stringify(recent));
    } catch {
      onError?.("Recent filters could not be saved on this device.");
    }
  }, [recent, onError]);
  const currentIds = media?.filterIds || [];
  const currentCss = media?.filter || "none";
  const visibleFilters = useMemo(() => {
    let items = MEDIA_FILTERS;
    if (category === "Favorites") items = items.filter((item) => favorites.includes(item.id));
    else if (category === "Recently used") items = items.filter((item) => recent.includes(item.id));
    else if (category === "Trending") items = ["0-1", "0-18", "1-1", "4-1", "5-3", "7-0", "8-1", "9-5"]
      .map((id) => MEDIA_FILTERS.find((item) => item.id === id)).filter(Boolean);
    else items = items.filter((item) => item.category === category);
    const query = search.trim().toLowerCase();
    return query ? MEDIA_FILTERS.filter((item) => `${item.name} ${item.category} ${item.requirement || ""}`.toLowerCase().includes(query)) : items;
  }, [category, favorites, recent, search]);

  const toggleFavorite = (item) => {
    setFavorites((current) => {
      const updated = current.includes(item.id) ? current.filter((id) => id !== item.id) : [...current, item.id];
      return updated;
    });
  };
  const select = (item) => {
    if (!item.css) return;
    const ids = item.name === "Original"
      ? [item.id]
      : currentIds.includes(item.id)
        ? currentIds.filter((id) => id !== item.id)
        : [...currentIds.filter((id) => id !== MEDIA_FILTERS[0].id), item.id].slice(-2);
    const css = ids.map((id) => MEDIA_FILTERS.find((filter) => filter.id === id)?.css).filter(Boolean).filter((value) => value !== "none").join(" ") || "none";
    const chosen = ids.length ? MEDIA_FILTERS.find((filter) => filter.id === ids[ids.length - 1]) : null;
    onApply(css, chosen?.name || "Original", ids);
    const updated = [item.id, ...recent.filter((id) => id !== item.id)].slice(0, 16);
    setRecent(updated);
  };

  return (
    <section aria-label="Filters and effects" style={{ marginTop: 14, padding: 12, borderRadius: 16, border: `1px solid ${t.surfaceBorder}`, background: t.surface }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
        <div>
          <div style={{ color: t.text, font: "700 13px Inter, sans-serif", display: "flex", alignItems: "center", gap: 6 }}><Sparkles size={15} color={t.accent} /> Filters & effects</div>
          <div style={{ marginTop: 3, color: t.textDim, font: "10px Inter, sans-serif" }}>{MEDIA_FILTERS.length} named styles · combine up to 2</div>
        </div>
        <button type="button" onClick={onReset} style={{ display: "flex", alignItems: "center", gap: 4, padding: "6px 8px", border: `1px solid ${t.surfaceBorder}`, borderRadius: 8, background: "transparent", color: t.textDim, font: "600 10px Inter, sans-serif", cursor: "pointer" }}><RotateCcw size={12} /> Reset</button>
      </div>
      <label style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 11, color: t.textDim, font: "10px Inter, sans-serif" }}>
        Intensity
        <input type="range" min="0" max="100" value={intensity} onChange={(event) => onIntensity(event.target.value)} style={{ flex: 1, accentColor: t.accent }} aria-label="Filter intensity" />
        <span style={{ minWidth: 29, textAlign: "right" }}>{intensity}%</span>
      </label>
      <div style={{ display: "flex", gap: 6, overflowX: "auto", padding: "10px 0 7px" }}>
        {["Trending", "Favorites", "Recently used", ...FILTER_CATEGORIES].map((name) => (
          <button key={name} type="button" onClick={() => setCategory(name)} style={{ flexShrink: 0, border: `1px solid ${category === name ? t.accent : t.surfaceBorder}`, borderRadius: 20, background: category === name ? `${t.accent}20` : "transparent", color: category === name ? t.accent : t.textDim, padding: "6px 9px", font: "600 9px Inter, sans-serif", cursor: "pointer" }}>{name}</button>
        ))}
      </div>
      <div style={{ position: "relative" }}>
        <Search size={13} color={t.textDim} style={{ position: "absolute", left: 9, top: 9 }} />
        <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={`Search all ${MEDIA_FILTERS.length} filters`} aria-label="Search filters and effects" style={{ boxSizing: "border-box", width: "100%", padding: "8px 10px 8px 28px", border: `1px solid ${t.surfaceBorder}`, borderRadius: 9, background: t.bg, color: t.text, font: "11px Inter, sans-serif" }} />
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 8, maxHeight: 250, overflowY: "auto", paddingTop: 10 }}>
        {visibleFilters.map((item) => {
          const active = currentIds.includes(item.id);
          return (
            <div key={item.id} style={{ minWidth: 0, position: "relative" }}>
              <button type="button" onClick={() => item.css ? select(item) : onError?.(`${item.name}: ${item.requirement}. This effect is listed for transparency but is not available on this device.`)} aria-pressed={active} title={item.requirement || item.name} style={{ width: "100%", padding: 0, border: `2px solid ${active ? t.accent : t.surfaceBorder}`, borderRadius: 10, overflow: "hidden", background: t.bg, color: t.text, cursor: "pointer", opacity: item.css ? 1 : 0.6, textAlign: "left" }}>
                <div style={{ height: 58, overflow: "hidden", position: "relative", background: "linear-gradient(135deg,#40335b,#df845b)" }}>
                  {media?.isVideo ? <video src={media.dataUrl} muted playsInline preload="metadata" style={{ width: "100%", height: "100%", objectFit: "cover", filter: item.css || "none" }} /> : <img src={media?.dataUrl} alt="" loading="lazy" style={{ width: "100%", height: "100%", objectFit: "cover", filter: item.css || "none" }} />}
                  {!item.css && <span style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", background: "#0008", color: "#fff", font: "700 8px Inter, sans-serif" }}>NEEDS TECH</span>}
                </div>
                <span style={{ display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", padding: "5px 5px 6px", color: active ? t.accent : t.text, font: "600 9px Inter, sans-serif" }}>{item.name}</span>
              </button>
              <button type="button" onClick={() => toggleFavorite(item)} aria-label={`${favorites.includes(item.id) ? "Remove" : "Add"} ${item.name} ${favorites.includes(item.id) ? "from" : "to"} favorites`} style={{ position: "absolute", top: 4, right: 4, display: "grid", placeItems: "center", width: 21, height: 21, padding: 0, border: 0, borderRadius: 20, background: "#0009", cursor: "pointer" }}><Heart size={12} color={favorites.includes(item.id) ? "#ff5385" : "#fff"} fill={favorites.includes(item.id) ? "#ff5385" : "transparent"} /></button>
            </div>
          );
        })}
        {!visibleFilters.length && <div style={{ gridColumn: "1/-1", padding: 16, color: t.textDim, textAlign: "center", font: "11px Inter, sans-serif" }}>Nothing here yet. Try another category or search.</div>}
      </div>
      <div style={{ marginTop: 8, color: t.textDim, font: "9px/1.45 Inter, sans-serif" }}>Available styles use real browser image filters. “Needs tech” options require face tracking, segmentation, motion tracking, AI, or compositing not present in this app.</div>
      {media?.dataUrl && <div style={{ marginTop: 9 }}><FilteredMediaExport media={{ ...media, filter: currentCss }} t={t} /></div>}
    </section>
  );
}
