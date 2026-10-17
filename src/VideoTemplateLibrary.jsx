import React, { useEffect, useRef } from "react";
import { Check, Lock, Search, Sparkles } from "lucide-react";

export default function VideoTemplateLibrary({
  templates,
  categories,
  category,
  onCategoryChange,
  selectedId,
  onSelect,
  search,
  onSearch,
  t,
}) {
  const visible = templates.filter((template) => {
    if (category !== "All templates" && template.category !== category) return false;
    const query = search.trim().toLowerCase();
    return !query || `${template.name} ${template.category} ${template.requirements || ""}`.toLowerCase().includes(query);
  });
  const selectedTemplate = templates.find(({ id }) => id === selectedId);
  const compatible = templates.filter((template) => template.available).length;

  return (
    <section aria-label="Video templates" style={{ marginTop: 14, padding: 12, borderRadius: 16, border: `1px solid ${t.surfaceBorder}`, background: t.surface }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <Sparkles size={16} color={t.accent} />
        <div style={{ minWidth: 0 }}>
          <div style={{ color: t.text, font: "700 13px Inter, sans-serif" }}>Video templates</div>
          <div style={{ marginTop: 3, color: t.textDim, font: "10px Inter, sans-serif" }}>
            {compatible} of {templates.length} ready · photo-based edits
          </div>
        </div>
        {selectedId && <span style={{ marginLeft: "auto", color: t.accent, font: "600 10px Inter, sans-serif" }}><Check size={12} style={{ verticalAlign: "middle" }} /> Selected</span>}
      </div>

      <div style={{ position: "relative", marginTop: 10 }}>
        <Search size={13} color={t.textDim} style={{ position: "absolute", left: 9, top: 9 }} />
        <input value={search} onChange={(event) => onSearch(event.target.value)} placeholder={`Search all ${templates.length} templates`} aria-label="Search video templates" style={{ boxSizing: "border-box", width: "100%", padding: "8px 10px 8px 28px", border: `1px solid ${t.surfaceBorder}`, borderRadius: 9, background: t.bg, color: t.text, font: "11px Inter, sans-serif" }} />
      </div>
      <div style={{ display: "flex", gap: 6, overflowX: "auto", padding: "9px 0 8px" }}>
        {["All templates", ...categories].map((name) => (
          <button key={name} type="button" onClick={() => onCategoryChange(name)} style={{ flexShrink: 0, border: `1px solid ${category === name ? t.accent : t.surfaceBorder}`, borderRadius: 20, background: category === name ? `${t.accent}20` : "transparent", color: category === name ? t.accent : t.textDim, padding: "6px 9px", font: "600 9px Inter, sans-serif", cursor: "pointer" }}>{name}</button>
        ))}
      </div>
      {selectedTemplate?.available && (
        <TemplateMotionPreview template={selectedTemplate} />
      )}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8, maxHeight: 340, overflowY: "auto" }}>
        {visible.map((template) => {
          const selected = selectedId === template.id;
          const colors = template.colors;
          return (
            <div key={template.id} aria-label={template.name} title={template.requirements || template.name} style={{ minWidth: 0, overflow: "hidden", borderRadius: 11, border: `1px solid ${selected ? t.accent : t.surfaceBorder}`, background: selected ? `${t.accent}12` : t.bg }}>
              {template.available ? (
                <button type="button" onClick={() => onSelect(template)} aria-pressed={selected} style={{ display: "block", width: "100%", padding: 0, border: 0, background: "transparent", color: t.text, textAlign: "left", cursor: "pointer" }}>
                  <TemplateArtwork template={template} colors={colors} />
                  <span style={{ display: "block", padding: "6px 7px 7px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: selected ? t.accent : t.text, font: "600 10px Inter, sans-serif" }}>{template.name}</span>
                </button>
              ) : (
                <div aria-disabled="true" style={{ opacity: 0.64 }}>
                  <TemplateArtwork template={template} colors={colors} />
                  <span style={{ display: "flex", alignItems: "center", gap: 4, padding: "6px 7px 7px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: t.textDim, font: "600 10px Inter, sans-serif" }}><Lock size={10} />{template.name}</span>
                  <span style={{ display: "block", padding: "0 7px 7px", color: t.textDim, font: "9px/1.35 Inter, sans-serif" }}>{template.requirements}</span>
                </div>
              )}
            </div>
          );
        })}
        {!visible.length && <div style={{ gridColumn: "1/-1", padding: 16, color: t.textDim, textAlign: "center", font: "11px Inter, sans-serif" }}>No templates match this search.</div>}
      </div>
      <div style={{ marginTop: 8, color: t.textDim, font: "9px/1.45 Inter, sans-serif" }}>Original preview artwork; the rendered edit uses your selected photos. Video-only, AI, beat-analysis and advanced compositing templates are marked unavailable rather than simulated.</div>
    </section>
  );
}

function TemplateMotionPreview({ template }) {
  const canvasRef = useRef(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return undefined;
    let animationFrame = 0;
    const [first, second] = template.colors;
    const draw = (now) => {
      const progress = (now % 2200) / 2200;
      const eased = progress * progress * (3 - 2 * progress);
      const width = canvas.width;
      const height = canvas.height;
      context.clearRect(0, 0, width, height);
      context.fillStyle = "#101014";
      context.fillRect(0, 0, width, height);
      const gradient = context.createLinearGradient(0, 0, width, height);
      gradient.addColorStop(0, first);
      gradient.addColorStop(1, second);
      context.fillStyle = gradient;
      context.fillRect(0, 0, width, height);
      if (template.transition === "flash" && progress < 0.2) {
        context.fillStyle = `rgba(255,255,255,${(1 - progress / 0.2) * 0.8})`;
        context.fillRect(0, 0, width, height);
      }
      if (template.transition === "swipe") {
        context.fillStyle = first;
        context.fillRect(0, 0, width * (1 - eased), height);
      }
      context.save();
      if (template.transition === "blur") context.filter = `blur(${(1 - eased) * 12}px)`;
      if (template.transition === "zoom") context.translate(width * (1 - eased) * 0.12, height * (1 - eased) * 0.12);
      if (template.transition === "spin") {
        context.translate(width / 2, height / 2);
        context.rotate((1 - eased) * 0.24);
        context.translate(-width / 2, -height / 2);
      }
      const cardWidth = width * 0.62;
      const cardHeight = height * 0.76;
      const x = (width - cardWidth) / 2;
      const y = (height - cardHeight) / 2;
      context.fillStyle = "rgba(255,255,255,.2)";
      context.fillRect(x + width * 0.12, y - height * 0.04, cardWidth * 0.8, cardHeight);
      context.fillStyle = "rgba(10,10,18,.32)";
      context.fillRect(x - width * 0.04, y + height * 0.03, cardWidth * 0.86, cardHeight * 0.9);
      context.restore();
      context.fillStyle = "rgba(0,0,0,.28)";
      context.fillRect(0, height * 0.72, width, height * 0.28);
      context.fillStyle = "#fff";
      context.textAlign = "center";
      context.font = "700 24px sans-serif";
      context.fillText(template.name.slice(0, 26), width / 2, height * 0.84, width * 0.9);
      context.font = "500 14px sans-serif";
      context.fillText("Illustrative motion preview", width / 2, height * 0.91, width * 0.9);
      animationFrame = requestAnimationFrame(draw);
    };
    animationFrame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(animationFrame);
  }, [template]);

  return (
    <div style={{ margin: "0 0 9px", borderRadius: 10, overflow: "hidden", background: template.colors[0] }}>
      <canvas ref={canvasRef} width="320" height="180" role="img" aria-label={`Illustrative motion preview for ${template.name}`} style={{ display: "block", width: "100%", height: "auto", aspectRatio: "16 / 9" }} />
      <div style={{ padding: "5px 8px", color: "#aaa", font: "9px Inter, sans-serif" }}>Illustrative original artwork · actual edit uses your photos</div>
    </div>
  );
}

function TemplateArtwork({ template, colors }) {
  return (
    <div aria-hidden="true" style={{ height: 66, padding: 6, boxSizing: "border-box", position: "relative", overflow: "hidden", background: `linear-gradient(140deg,${colors[0]},${colors[1]})` }}>
      <div style={{ position: "absolute", inset: "9px 32% 9px 9px", borderRadius: 6, background: "linear-gradient(155deg,rgba(255,255,255,.22),rgba(0,0,0,.25))", border: "1px solid rgba(255,255,255,.25)" }} />
      <div style={{ position: "absolute", inset: "15px 9px 15px 44%", borderRadius: 6, background: "linear-gradient(35deg,rgba(0,0,0,.28),rgba(255,255,255,.25))", border: "1px solid rgba(255,255,255,.3)" }} />
      <span style={{ position: "absolute", bottom: 8, left: 9, maxWidth: "85%", color: "#fff", textShadow: "0 1px 4px #000", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", font: "700 8px Inter, sans-serif" }}>{template.name}</span>
      <span style={{ position: "absolute", top: 7, right: 7, color: "#fff", textShadow: "0 1px 4px #000", font: "700 8px Inter, sans-serif", textTransform: "uppercase" }}>{template.transition}</span>
    </div>
  );
}
